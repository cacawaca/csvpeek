#!/usr/bin/env node
import { createReadStream, readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { parseArgs } from 'node:util';
import { format, profile } from '../src/index.js';

const USAGE = `csvpeek - see what is inside a CSV before you analyse it or paste it into a prompt

Usage:
  csvpeek <file>     profile a CSV or TSV file
  csvpeek -          the same, reading stdin

Options:
  -d, --delimiter <c>   one character, or "tab" (default: detected from , ; tab |)
  --encoding <name>     for example windows-1251 (default: UTF-8, or UTF-16 when it looks like it)
  --header, --no-header the first row is, or is not, a header (default: guessed)
  -r, --rows <n>        sample rows to show (default 3)
  -t, --top <n>         most frequent values per column (default 3)
  --mask                hide e-mails, phone numbers, card numbers and other long numbers
  --json                machine-readable output
  --strict              exit with 1 when problems are found
  -v, --version, -h, --help

Exit codes: 0 ok, 1 problems found (only with --strict), 2 bad usage or unreadable file.
`;

class UsageError extends Error {}

function options() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      delimiter: { type: 'string', short: 'd' }, encoding: { type: 'string' }, header: { type: 'boolean' }, 'no-header': { type: 'boolean' },
      rows: { type: 'string', short: 'r', default: '3' }, top: { type: 'string', short: 't', default: '3' },
      mask: { type: 'boolean' }, json: { type: 'boolean' }, strict: { type: 'boolean' },
      help: { type: 'boolean', short: 'h' }, version: { type: 'boolean', short: 'v' },
    },
  });
  if (values.help || values.version) return values;
  if (positionals.length !== 1) throw new UsageError(positionals.length ? 'Give one file at a time.' : 'No file given.');
  if (values.header && values['no-header']) throw new UsageError('--header and --no-header exclude each other.');
  for (const name of ['rows', 'top']) if (!/^\d{1,4}$/.test(values[name])) throw new UsageError(`--${name} must be a whole number up to 9999.`);
  const delimiter = { tab: '\t', '\\t': '\t' }[values.delimiter] ?? values.delimiter;
  if (delimiter !== undefined && (delimiter.length !== 1 || /["\r\n]/.test(delimiter))) throw new UsageError('--delimiter must be one character, or "tab".');
  if (values.encoding !== undefined) {
    try { new TextDecoder(values.encoding); } catch { throw new UsageError(`Unknown encoding "${values.encoding}".`); }
  }
  return {
    ...values, file: positionals[0], delimiter, rows: Number(values.rows), top: Number(values.top),
    header: values.header ? true : values['no-header'] ? false : undefined,
  };
}

async function main() {
  const o = options();
  if (o.version) { console.log(JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version); return 0; }
  if (o.help) { process.stdout.write(USAGE); return 0; }
  const report = await profile(o.file === '-' ? process.stdin : createReadStream(o.file, { highWaterMark: 256 * 1024 }), o);
  const name = o.file === '-' ? 'stdin' : basename(o.file);
  process.stdout.write(`${o.json ? JSON.stringify({ file: name, ...report }, null, 2) : format(report, name)}\n`);
  return o.strict && report.problems.length ? 1 : 0;
}

// `csvpeek big.csv | head` closes the pipe early; that is not an error.
process.stdout.on('error', (error) => { if (error.code === 'EPIPE') process.exit(0); throw error; });

try {
  process.exitCode = await main();
} catch (error) {
  if (error.code?.startsWith('ERR_PARSE_ARGS') || error instanceof UsageError) console.error(`${error.message}\n\n${USAGE}`);
  else if (error.syscall) console.error(`Cannot read ${error.path ?? 'stdin'}: ${error.code === 'ENOENT' ? 'no such file' : error.code}`);
  else console.error(error.message);
  process.exitCode = 2;
}
