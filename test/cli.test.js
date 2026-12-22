import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const BIN = fileURLToPath(new URL('../bin/csvpeek.js', import.meta.url));
const dir = mkdtempSync(join(tmpdir(), 'csvpeek-'));
after(() => rmSync(dir, { recursive: true, force: true }));
const run = (args, input = '') => spawnSync(process.execPath, [BIN, ...args], { input, encoding: 'utf8' });
const file = (name, content) => { const path = join(dir, name); writeFileSync(path, content); return path; };

test('exit codes', () => {
  assert.equal(run(['--help']).status, 0);
  assert.match(run(['--version']).stdout, /^\d+\.\d+\.\d+\n$/);
  for (const args of [[], ['--nope'], ['a', 'b'], ['-', '-d', 'ab'], ['-', '--encoding', 'klingon'], ['-', '--rows', '-1'], ['-', '--header', '--no-header']]) {
    assert.equal(run(args, 'a,b\n').status, 2, args.join(' '));
  }
  const missing = run([join(dir, 'missing.csv')]);
  assert.equal(missing.status, 2);
  assert.match(missing.stderr, /^Cannot read .*missing\.csv: no such file\n$/);
  assert.equal(run(['-'], 'a,a\n1,2\n').status, 0);
  assert.equal(run(['-', '--strict'], 'a,a\n1,2\n').status, 1);
  assert.equal(run(['-', '--strict'], 'a,b\n1,2\n').status, 0);
});

test('files with legacy encoding, tab option and --json', () => {
  const path = file('таблица.csv', Buffer.from([0xc8, 0xec, 0xff, 9, 0x62, 10, 0x78, 9, 0x31, 10])); // "Имя\tb\nx\t1" in windows-1251
  assert.match(run([path]).stdout, /Try --encoding windows-1251/);
  const report = JSON.parse(run([path, '--encoding', 'cp1251', '-d', 'tab', '--json']).stdout);
  assert.equal(report.file, 'таблица.csv');
  assert.deepEqual(report.columns.map((c) => c.name), ['Имя', 'b']);
  assert.deepEqual(report.problems, []);
});
