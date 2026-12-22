import { test } from 'node:test';
import assert from 'node:assert/strict';
import { format, profile } from '../src/index.js';
import { SEED, pieces, randomizer } from './random.js';

const run = (text, options) => profile([Buffer.from(text)], options);
const column = async (values, options) => (await run(`v,other\n${values.map((v) => `"${v}",x`).join('\n')}\n`, options));
const rules = (report) => report.problems.map((p) => p.rule);

test('basic facts', async () => {
  const r = await run('id,city\n1,Riga\n2,\n3,Riga\n');
  assert.deepEqual([r.rows, r.delimiter, r.header, r.encoding], [3, ',', true, 'utf-8']);
  assert.deepEqual(r.columns[0], { name: 'id', type: 'int', missing: 0, distinct: { count: 3, exact: true }, min: '1', max: '3', dateFormats: [], length: { min: 1, max: 1 }, top: [] });
  assert.equal(r.columns[1].missing, 1);
  assert.deepEqual(r.columns[1].top, [{ value: 'Riga', count: 2 }]);
  assert.deepEqual(r.problems, []);
});

test('the report does not depend on how the bytes are cut', async () => {
  const r = randomizer(SEED);
  const text = `sep=;\r\nid;имя;note\r\n${Array.from({ length: 2500 }, (_, i) => `${i};Имя ${i % 7};"строка\r\n${i % 3} ""q"" 👍"`).join('\r\n')}`;
  assert.ok(Buffer.byteLength(text) > 100000, 'longer than the buffer used for detection');
  const whole = await run(text);
  assert.equal(whole.rows, 2500);
  assert.equal(whole.columns[1].name, 'имя');
  assert.deepEqual(whole.problems, []);
  for (let i = 0; i < 5; i++) assert.deepEqual(await profile(pieces(r, Buffer.from(text))), whole, `SEED=${SEED}`);
});

test('ragged rows, duplicate and empty headers', async () => {
  const r = await run('a,b,A,\n1,2,3,4\n1,2\n1,2,3,4,5\n');
  assert.deepEqual(rules(r), ['ragged-rows', 'duplicate-header', 'empty-header']);
  assert.match(r.problems[0].message, /2 rows not 4 columns wide .* first on line 3, 4/);
  assert.equal(r.columns[2].missing, 1);
});

test('header guess', async () => {
  assert.equal((await run('1,Ann\n2,Bob\n')).header, false);
  assert.equal((await run('1,Ann\n2,Bob\n')).rows, 2);
  assert.equal((await run('country,2023,2024\nLV,1,2\n')).header, true);
  assert.equal((await run('name,city\nAnn,Riga\n')).header, true);
  assert.equal((await run('name,city\nAnn,Riga\n', { header: false })).rows, 2);
});

test('decimal commas: 1,234 next to 1,5 is a decimal', async () => {
  const r = await column(['1,5', '1,234', '2,75', '0,5']);
  assert.deepEqual(rules(r), ['decimal-comma']);
  assert.deepEqual([r.columns[0].min, r.columns[0].max], ['0,5', '2,75']);
  const en = await column(['1,234', '900', '2,500']);
  assert.deepEqual(rules(en), ['number-as-text']);
  assert.equal(en.columns[0].max, '2,500');
});

test('dates: mixed formats, undecided order, and no alarm for a consistent column', async () => {
  assert.deepEqual(rules(await column(['2024-01-02', '03.04.2024'])), ['mixed-dates']);
  assert.deepEqual(rules(await column(['13/01/2024', '01/13/2024'])), ['mixed-dates']);
  assert.deepEqual(rules(await column(['03/04/2024', '05/06/2024'])), ['ambiguous-dates']);
  const us = await column(['03/04/2024', '12/31/2023', '01/02/2025']);
  assert.deepEqual(rules(us), []);
  assert.deepEqual([us.columns[0].min, us.columns[0].max], ['12/31/2023', '01/02/2025']);
});

test('odd values in a numeric column are located; a text column with some numbers is not a problem', async () => {
  const r = await column(['1', '2', '3', 'oops', '5']);
  assert.equal(r.columns[0].type, 'int');
  assert.match(r.problems[0].message, /1 value not a number, e\.g\. "oops" on line 5/);
  assert.deepEqual(rules(await column(['1', 'a', '3', 'b', '5'])), []);
});

test('leading zeros, long integers and numbers shortened by a spreadsheet', async () => {
  assert.deepEqual(rules(await column(['007', '123'])), ['leading-zeros']);
  const long = await column(['9007199254740993', '9007199254740992', '5']);
  assert.deepEqual(rules(long), ['long-integers']);
  assert.equal(long.columns[0].max, '9007199254740993');
  assert.deepEqual(rules(await column(['1.23457E+19', '12'])), ['excel-rounded']);
  assert.deepEqual(rules(await column(['9007199254740991', '0', '1.5e3'])), []);
});

test('NA is a value among region codes and missing among names', async () => {
  const codes = await column(['EU', 'NA', 'AS', 'NA', 'SA', 'AF']);
  assert.equal(codes.columns[0].missing, 0);
  assert.deepEqual(codes.columns[0].top, [{ value: 'NA', count: 2 }]);
  assert.deepEqual(rules(codes), ['na-is-a-code']);
  const names = await column(['Riga', 'NA', 'Oslo', '']);
  assert.equal(names.columns[0].missing, 2);
  assert.deepEqual(rules(names), ['mixed-missing']);
  assert.deepEqual(rules(await column(['Riga', 'NA', 'Oslo'])), []);
});

test('distinct count is exact while small and close when large', async () => {
  const count = async (n) => (await run(`v\n${Array.from({ length: n * 2 }, (_, i) => `k${i % n}`).join('\n')}\n`)).columns[0].distinct;
  assert.deepEqual(await count(9999), { count: 9999, exact: true });
  const large = await count(60000);
  assert.equal(large.exact, false);
  assert.ok(Math.abs(large.count - 60000) < 60000 * 0.07, `${large.count}`);
});

test('--mask leaves no contact in any part of the report', async () => {
  const phone = (i) => `+7912345${String(1000 + i)}`;
  const text = `user@example.com,phone,note\n${Array.from({ length: 30 }, (_, i) => `u${i % 3}@example.com,${phone(i % 4)},"call ${phone(i)}, or mail x${i}@example.com"`).join('\n')}\nwrong,8 912 345 67 89,  y@example.com \n`;
  const r = await run(text, { mask: true, header: true, rows: 50, top: 50 });
  for (const out of [JSON.stringify(r), format(r, 'f.csv')]) assert.doesNotMatch(out, /@example|\d{7}|345 67/);
  assert.match(JSON.stringify(await run(text, { header: true })), /@example/);
});

test('empty input and header only', async () => {
  assert.equal(format(await run(''), 'x.csv'), 'x.csv: empty, no rows');
  const r = await run('a,b\n');
  assert.deepEqual([r.rows, r.columns.length, r.problems.length], [0, 2, 0]);
  assert.match(format(r, 'x.csv'), /0 rows x 2 columns/);
});

test('control characters from the data do not reach the terminal', async () => {
  const out = format(await run('a,b\n\u001b[31mred,"x\ny"\n'), 'x.csv');
  assert.doesNotMatch(out, /\u001b/);
  assert.match(out, /x\\ny/);
});
