import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CsvReader, Decoder, detectDelimiter, parseCsv } from '../src/index.js';
import { SEED, pieces, randomizer } from './random.js';

const PARTS = ['a', 'Ann', ' ', ',', ';', '"', '""', '\n', '\r\n', '\r', '\t', 'Привет', '日本', '👍', '1,5', "'"];

function read(chunks, delimiter = ',') {
  const rows = [];
  const lines = [];
  const reader = new CsvReader(delimiter, (cells, line) => { rows.push(cells); lines.push(line); });
  chunks.forEach((c) => reader.write(c));
  reader.end();
  return { rows, lines, reader };
}

test('reads back what was written, however the text is cut into chunks', () => {
  const r = randomizer(SEED);
  for (let i = 0; i < 4000; i++) {
    const delimiter = r.pick([',', ';', '\t']);
    const eol = r.pick(['\n', '\r\n', '\r']);
    const width = 1 + r.int(4);
    const rows = Array.from({ length: 1 + r.int(5) }, () => Array.from({ length: width }, () => Array.from({ length: r.int(4) }, () => r.pick(PARTS)).join('')))
      .filter((row) => row.length > 1 || row[0].trim());
    const quote = (v) => (/["\r\n]/.test(v) || v.includes(delimiter) || r.chance(0.2) ? `"${v.replaceAll('"', '""')}"` : v);
    const text = rows.map((row) => row.map(quote).join(delimiter)).join(eol) + (r.chance(0.5) ? eol : '');
    const info = `SEED=${SEED} text: ${JSON.stringify(text)}`;
    const { rows: got, reader } = read(pieces(r, text), delimiter);
    assert.deepEqual(got, rows, info);
    assert.equal(reader.strayQuotes.count, 0, info);
    assert.equal(reader.unclosedQuote, 0, info);
  }
});

test('chunk borders never change the result, even for broken input', () => {
  const r = randomizer(SEED + 1);
  for (let i = 0; i < 8000; i++) {
    const text = Array.from({ length: r.int(12) }, () => r.pick(PARTS)).join('');
    const whole = read([text]);
    const cut = read(pieces(r, text));
    const facts = ({ rows, lines, reader: { strayQuotes, unclosedQuote, quotedNewlines, blankLines, line } }) => ({ rows, lines, strayQuotes, unclosedQuote, quotedNewlines, blankLines, line });
    assert.deepEqual(facts(cut), facts(whole), `SEED=${SEED} text: ${JSON.stringify(text)}`);
  }
});

test('line numbers count physical lines, also inside quotes', () => {
  const { lines, reader } = read(['a,b\r\n"x\r\ny",1\r\n\r\nz,2\r\n']);
  assert.deepEqual(lines, [1, 2, 5]);
  assert.equal(reader.quotedNewlines, 1);
  assert.equal(reader.blankLines, 1);
});

test('broken quotes are kept as text and reported', () => {
  const stray = read(['a,b\n5" pipe,x\n"a"b,y\n']);
  assert.deepEqual(stray.rows.slice(1), [['5" pipe', 'x'], ['ab', 'y']]);
  assert.deepEqual(stray.reader.strayQuotes, { count: 2, line: 2 });
  assert.equal(read(['a,b\n1,"x\n2,y\n']).reader.unclosedQuote, 2);
});

test('delimiter detection', () => {
  assert.equal(detectDelimiter('price;qty\n1,5;2\n2,5;3\n3,1;4\n'), ';');
  assert.equal(detectDelimiter('a\tb\n"x, y, z"\t1\n'), '\t');
  assert.equal(detectDelimiter('name,note\nAnn,"a;b;c"\nBob,"d;e;f"\n'), ',');
  assert.equal(detectDelimiter('a|b|c\n1|2|3\n'), '|');
  assert.equal(detectDelimiter('word\nother\n'), ',');
  assert.deepEqual(parseCsv('a,b', ','), [['a', 'b']]);
});

test('decoder gives the same text for any byte chunks and any Unicode encoding', () => {
  const r = randomizer(SEED + 2);
  for (let i = 0; i < 1500; i++) {
    const text = Array.from({ length: r.int(60) }, () => r.pick(PARTS)).join('');
    const utf16 = Buffer.from(`\ufeff${text}`, 'utf16le');
    for (const [bytes, name] of [[Buffer.from(text), 'utf-8'], [Buffer.from(`\ufeff${text}`), 'utf-8'], [utf16, 'utf-16le'], [Buffer.from(utf16).swap16(), 'utf-16be']]) {
      const decoder = new Decoder();
      const got = pieces(r, bytes).map((p) => decoder.write(p)).join('') + decoder.end();
      const info = `SEED=${SEED} ${name} text: ${JSON.stringify(text)}`;
      assert.equal(got, text, info);
      assert.equal(decoder.info.encoding, name, info);
      assert.equal(decoder.info.invalid, null, info);
    }
  }
});

test('invalid UTF-8 is located and a likely encoding suggested', () => {
  const check = (bytes) => { const d = new Decoder(); d.write(Buffer.from(bytes)); d.end(); return d.info.invalid; };
  const cp1251 = [...'id;name\n1;'].map((c) => c.charCodeAt(0)).concat([0xcf, 0xe5, 0xf2, 0xf0, 0xee, 0xe2, 10]);
  assert.deepEqual(check(cp1251), { line: 2, guess: 'windows-1251' });
  assert.deepEqual(check([...Buffer.from('a\nb\ncaf'), 0xe9, 32, 97]), { line: 3, guess: 'windows-1252' });
  assert.equal(check([...Buffer.from('cut at the end '), 0xd0]).line, 1);
  assert.equal(check([...Buffer.from('a real \ufffd is fine')]), null);
});
