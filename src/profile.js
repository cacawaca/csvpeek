import { CsvReader, detectDelimiter } from './csv.js';
import { Column } from './column.js';
import { Decoder } from './decode.js';
import { classify, mask } from './values.js';
import { findProblems } from './problems.js';

const PREFIX = 64 * 1024;

/**
 * Read a CSV as a stream of byte chunks and describe it.
 * @param {AsyncIterable<Uint8Array> | Iterable<Uint8Array>} source
 * @param {{ delimiter?: string, encoding?: string, header?: boolean, rows?: number, top?: number, mask?: boolean }} [options]
 */
export async function profile(source, options = {}) {
  const decoder = new Decoder(options.encoding);
  const collector = new Collector(options);
  for await (const chunk of source) collector.write(decoder.write(chunk));
  collector.write(decoder.end());
  collector.end();
  return report(collector, decoder.info, options);
}

class Collector {
  constructor(options) {
    this.options = options;
    this.prefix = '';
    this.reader = null;
    this.columns = [];
    this.rows = 0;
    this.header = false;
    this.first = null;
    this.ragged = { count: 0, lines: [], widths: new Map() };
    this.sample = new Sampler(options.rows ?? 3);
  }

  write(text) {
    if (this.reader) { this.reader.write(text); return; }
    this.prefix += text;
    if (this.prefix.length >= PREFIX) this.start(false);
  }

  start(complete) {
    // Excel's own hint: a first line that only says "sep=;"
    const hint = /^sep=(.)\r?\n/.exec(this.prefix);
    const text = hint ? this.prefix.slice(hint[0].length) : this.prefix;
    this.delimiter = this.options.delimiter ?? hint?.[1] ?? detectDelimiter(text.slice(0, PREFIX), complete);
    this.reader = new CsvReader(this.delimiter, (cells, line) => this.row(cells, line));
    if (hint) this.reader.line = this.reader.rowLine = 2;
    this.prefix = '';
    this.reader.write(text);
  }

  end() {
    if (!this.reader) this.start(true);
    this.reader.end();
    if (this.first) this.settleHeader();
    this.reader.rows = this.rows;
    this.columns.forEach((column) => column.finish());
  }

  row(cells, line) {
    if (this.first) this.settleHeader();
    else if (!this.columns.length) { this.first = { cells, line }; return; }
    this.add(cells, line);
  }

  settleHeader() {
    const { cells, line } = this.first;
    this.first = null;
    this.header = this.options.header ?? looksLikeHeader(cells);
    this.columns = cells.map((name, i) => new Column(this.header ? name : `col${i + 1}`));
    if (!this.header) this.add(cells, line);
  }

  add(cells, line) {
    this.rows++;
    const { columns, ragged } = this;
    if (cells.length !== columns.length) {
      ragged.count++;
      if (ragged.lines.length < 3) ragged.lines.push(line);
      ragged.widths.set(cells.length, (ragged.widths.get(cells.length) ?? 0) + 1);
    }
    const width = Math.min(cells.length, columns.length);
    for (let i = 0; i < width; i++) columns[i].add(cells[i], line);
    for (let i = width; i < columns.length; i++) columns[i].add('', line);
    this.sample.offer(cells, line);
  }
}

// Data in the first row gives itself away through numbers, dates or addresses. Years are fine as names: country,2023,2024.
function looksLikeHeader(cells) {
  return !cells.some((cell) => {
    const { kind, number } = classify(cell.trim() || 'x');
    if (kind === 'int' && number >= 1900 && number <= 2100) return false;
    return ['int', 'number', 'decimalComma', 'commaThree', 'grouped', 'code', 'date', 'email', 'url', 'uuid'].includes(kind);
  });
}

/** The first row plus an even random choice from the rest (reservoir with a fixed seed: same file, same rows). */
class Sampler {
  constructor(size) {
    this.size = size;
    this.seen = 0;
    this.kept = [];
    this.random = 1;
  }

  offer(cells, line) {
    const index = this.seen++;
    if (this.kept.length < this.size) { this.kept.push({ line, cells: copyRow(cells) }); return; }
    if (this.size < 2) return;
    this.random = (Math.imul(this.random, 1664525) + 1013904223) >>> 0;
    const slot = 1 + Math.floor((this.random / 4294967296) * index);
    if (slot < this.size) this.kept[slot] = { line, cells: copyRow(cells) };
  }
}

// Detach the cells from the big chunk they were cut from.
const copyRow = (cells) => JSON.parse(JSON.stringify(cells.map((c) => c.toWellFormed())));

function report(state, encoding, options) {
  const show = options.mask ? mask : (v) => v;
  const { columns, reader, delimiter, header, rows, ragged } = state;
  const range = (column) => {
    const r = column.range;
    return r && { min: show(r.min), max: show(r.max) };
  };
  return {
    rows,
    delimiter,
    header,
    encoding: encoding.encoding,
    bom: encoding.bom,
    quotedNewlines: reader.quotedNewlines,
    blankLines: reader.blankLines,
    masked: Boolean(options.mask),
    columns: columns.map((column) => ({
      name: show(column.name.trim()),
      type: column.type,
      missing: column.count - column.filled,
      distinct: column.distinct,
      ...range(column),
      dateFormats: [...column.formats.keys()],
      length: column.filled ? { min: column.minLength, max: column.maxLength } : null,
      top: topValues(column, options.top ?? 3, show),
    })),
    problems: findProblems({ encoding, reader, ragged, columns, delimiter, header }, show),
    sample: state.sample.kept.sort((a, b) => a.line - b.line).map(({ line, cells }) => ({ line, cells: cells.map(show) })),
  };
}

// A column with a handful of values is best shown whole.
function topValues(column, limit, show) {
  const wanted = limit && column.distinct.count <= 6 ? Math.max(limit, 6) : limit;
  return mergeMasked(column.top(1000), show).slice(0, wanted);
}

function mergeMasked(top, show) {
  const merged = new Map();
  for (const [value, count] of top) merged.set(show(value), (merged.get(show(value)) ?? 0) + count);
  return [...merged].map(([value, count]) => ({ value, count })).sort((a, b) => b.count - a.count);
}
