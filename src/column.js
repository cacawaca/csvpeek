import { classify } from './values.js';

export const EXACT_DISTINCT = 10000;
const REGISTERS = 4096;
const NUMERIC = ['int', 'number', 'decimalComma', 'commaThree', 'grouped', 'unit', 'excel'];

// Substrings of a chunk keep the whole chunk alive in V8; a kept value must be a real copy.
const copy = (s) => (s.length < 13 ? s : Buffer.from(s, 'utf16le').toString('utf16le'));

/** Everything csvpeek remembers about one column. Memory stays bounded however long the file is. */
export class Column {
  constructor(name) {
    this.name = name;
    this.count = 0;
    this.empty = 0;
    this.nullWords = new Map(); // "N/A", "null", ... -> { count, line }
    this.codes = 0; // short upper-case values such as EU or LHR
    this.keptWords = new Map(); // null words that turned out to be codes
    this.kinds = new Map(); // kind -> { count, value, line, min, max }
    this.formats = new Map(); // date format -> { count, value, line }
    this.dates = { dmy: null, mdy: null };
    this.padded = { count: 0, line: 0 };
    this.unsafe = { count: 0, line: 0 };
    this.minLength = Infinity;
    this.maxLength = 0;
    this.values = new Map();
    this.registers = null;
  }

  add(raw, line) {
    this.count++;
    const value = raw.trim();
    if (value === '') { this.empty++; return; }
    if (value.length !== raw.length && !this.padded.count++) this.padded.line = line;
    const info = classify(value);
    if (info.kind === 'nullWord') { tally(this.nullWords, value, value, line); return; }
    if (value.length <= 4 && /^[A-Z][A-Z\d]*$/.test(value)) this.codes++;
    this.#remember(value, 1);
    const seen = tally(this.kinds, info.kind, value, line);
    if (info.number !== undefined) {
      if (!seen.min || lessThan(info.number, value, seen.min)) seen.min = { number: info.number, text: copy(value) };
      if (!seen.max || lessThan(seen.max.number, seen.max.text, { number: info.number, text: value })) seen.max = { number: info.number, text: copy(value) };
      if (info.kind === 'int' && !Number.isSafeInteger(info.number) && !this.unsafe.count++) this.unsafe.line = line;
    }
    if (info.kind === 'date') {
      tally(this.formats, info.format, value, line);
      for (const order of ['dmy', 'mdy']) this.#dateRange(order, info[order], value);
    }
  }

  /**
   * Call once after the last row. Among codes like EU, SA, LHR the words NA and NAN are codes too (North America,
   * Namibia, Nadi airport), and treating them as missing is a classic way to lose data.
   */
  finish() {
    if (this.codes < 2 || this.codes < this.filled * 0.9) return;
    for (const [word, info] of [...this.nullWords]) {
      if (!/^(NA|NAN|NIL)$/.test(word)) continue;
      this.nullWords.delete(word);
      this.keptWords.set(word, info);
      this.#remember(word, info.count);
      const text = this.kinds.get('text');
      if (text) text.count += info.count;
      else this.kinds.set('text', { ...info });
    }
  }

  #dateRange(order, key, value) {
    if (!key) return;
    const range = (this.dates[order] ??= { min: null, max: null });
    if (!range.min || key < range.min.key) range.min = { key, text: copy(value) };
    if (!range.max || key > range.max.key) range.max = { key, text: copy(value) };
  }

  #remember(value, count) {
    this.minLength = Math.min(this.minLength, value.length);
    this.maxLength = Math.max(this.maxLength, value.length);
    const times = this.values.get(value);
    if (times !== undefined) this.values.set(value, times + count);
    else if (this.values.size < EXACT_DISTINCT && !this.registers) this.values.set(copy(value), count);
    else {
      if (!this.registers) {
        this.registers = new Uint8Array(REGISTERS);
        for (const known of this.values.keys()) this.#hash(known);
      }
      this.#hash(value);
    }
  }

  // HyperLogLog: a 4 KB estimate of the number of distinct values, usually within 3%.
  #hash(value) {
    let a = 0xdeadbeef;
    let b = 0x41c6ce57;
    for (let i = 0; i < value.length; i++) {
      const c = value.charCodeAt(i);
      a = Math.imul(a ^ c, 2654435761);
      b = Math.imul(b ^ c, 1597334677);
    }
    a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
    b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
    const rank = Math.clz32(b >>> 0) + 1;
    const slot = a & (REGISTERS - 1);
    if (rank > this.registers[slot]) this.registers[slot] = rank;
  }

  get filled() { return [...this.kinds.values()].reduce((sum, k) => sum + k.count, 0); }

  get distinct() {
    if (!this.registers) return { count: this.values.size, exact: true };
    let sum = 0;
    for (const r of this.registers) sum += 2 ** -r;
    return { count: Math.round((0.7213 / (1 + 1.079 / REGISTERS)) * REGISTERS * REGISTERS / sum), exact: false };
  }

  top(n) {
    return [...this.values].filter(([, times]) => times > 1).sort((a, b) => b[1] - a[1]).slice(0, n);
  }

  /** The kind of the column: one that nearly all values agree with, else text. */
  get type() {
    const { filled } = this;
    if (!filled) return 'empty';
    const has = (...kinds) => kinds.reduce((sum, k) => sum + (this.kinds.get(k)?.count ?? 0), 0);
    // At least 90%, or all but one in a short column.
    const mostly = (n) => n === filled || (filled >= 4 && n >= Math.min(filled * 0.9, filled - 1));
    if (has('code') && mostly(has('code', 'int'))) return 'code';
    if (mostly(has(...NUMERIC))) return has('int') === has(...NUMERIC) ? 'int' : 'number';
    if (mostly(has('date'))) return 'date';
    for (const kind of ['boolean', 'email', 'url', 'uuid']) if (has(kind) === filled) return kind;
    return 'text';
  }

  /** Smallest and largest value as they are written in the file, or null when that makes no sense. */
  get range() {
    const { type } = this;
    if (type === 'date') {
      const { dmy, mdy } = this.dates;
      const range = this.dateOrder === 'mdy' ? mdy : dmy;
      return range && { min: range.min.text, max: range.max.text };
    }
    if (type !== 'int' && type !== 'number') return null;
    // Next to 1,5 a value such as 1,234 is a decimal too, not one thousand two hundred.
    const scale = (kind) => (kind === 'commaThree' && this.kinds.has('decimalComma') ? 1000 : 1);
    const stats = NUMERIC.filter((k) => this.kinds.get(k)?.min).map((k) => {
      const { min, max } = this.kinds.get(k);
      return { min: { ...min, number: min.number / scale(k) }, max: { ...max, number: max.number / scale(k) } };
    });
    if (!stats.length) return null;
    return {
      min: stats.map((s) => s.min).reduce((a, b) => (lessThan(b.number, b.text, a) ? b : a)).text,
      max: stats.map((s) => s.max).reduce((a, b) => (lessThan(a.number, a.text, b) ? b : a)).text,
    };
  }

  /** 'dmy' or 'mdy' when some value proves it, 'both' when values contradict each other, otherwise 'unknown'. */
  get dateOrder() {
    const starts = (order) => [...this.formats.keys()].some((f) => /^(DD|MM)[/-]/.test(f) && f.startsWith(order));
    if (starts('DD') && starts('MM')) return 'both';
    if (starts('MM')) return 'mdy';
    return starts('DD') || ![...this.formats.keys()].some((f) => f.startsWith('??')) ? 'dmy' : 'unknown';
  }
}

function tally(map, key, value, line) {
  let entry = map.get(key);
  if (!entry) map.set(key, entry = { count: 0, value: copy(value), line });
  entry.count++;
  return entry;
}

// Equal as doubles does not mean equal: long integers are compared digit by digit.
function lessThan(number, text, other) {
  if (number !== other.number || Math.abs(number) <= Number.MAX_SAFE_INTEGER) return number < other.number;
  return /^[+-]?\d+$/.test(text) && /^[+-]?\d+$/.test(other.text) && BigInt(text) < BigInt(other.text);
}
