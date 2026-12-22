const n = (x) => x.toLocaleString('en-US');
const NAMES = { ',': 'comma', ';': 'semicolon', '\t': 'tab', '|': 'pipe' };
const plural = (x, what) => `${n(x)} ${what}${x === 1 ? '' : 's'}`;
const MAX_CELL = 60;

/** Report -> text for a person or a prompt. */
export function format(report, name) {
  const { columns, rows, delimiter, header, encoding, bom, quotedNewlines, blankLines, problems, sample, masked } = report;
  if (!columns.length) return `${name}: empty, no rows`;
  const facts = [`${plural(rows, 'row')} x ${plural(columns.length, 'column')}`, `delimiter: ${NAMES[delimiter] ?? JSON.stringify(delimiter)}`, `${encoding.toUpperCase()}${bom ? ' with BOM' : ''}`];
  if (!header) facts.push('no header row (columns are numbered)');
  if (quotedNewlines) facts.push(`${plural(quotedNewlines, 'line break')} inside quotes`);
  if (blankLines) facts.push(`${plural(blankLines, 'blank line')} skipped`);
  const out = [`${name}: ${facts.join(', ')}`, '', ...table(columns.map((c) => describe(c, rows)))];
  out.push('', problems.length ? `Problems (${problems.length}):` : 'Problems: none found');
  for (const p of problems) out.push(`  [${p.rule}] ${oneLine(p.message, 300)}`);
  if (sample.length) {
    out.push('', `Sample rows${masked ? ' (e-mails, phones and long numbers hidden)' : ''}:`);
    for (const { line, cells } of sample) out.push(`  line ${n(line)}: ${cells.map((c) => cell(c, delimiter)).join(delimiter)}`);
  }
  return out.join('\n');
}

function describe({ name, type, missing, distinct, min, max, dateFormats, length, top }, rows) {
  const isUnique = distinct.exact && distinct.count > 1 && distinct.count === rows - missing;
  const about = distinct.exact ? '' : '~';
  const all = top.length > 0 && top.length === distinct.count && distinct.exact;
  let values = '';
  if (min !== undefined && !all) values = min === max ? min : `${min} .. ${max}`;
  else if (length && type !== 'boolean' && type !== 'uuid' && !top.length) values = length.min === length.max ? `${n(length.min)} chars` : `${n(length.min)}..${n(length.max)} chars`;
  if (type === 'date') values += ` (${dateFormats.slice(0, 2).join(', ')}${dateFormats.length > 2 ? ', ...' : ''})`;
  // For numbers and dates a most frequent value only means something when it really repeats.
  const frequent = top.filter((t) => t.count >= (rows - missing) / 100);
  if (frequent.length) values += `${values ? '; ' : ''}${all ? '' : 'top: '}${frequent.map((t) => `${oneLine(t.value, 30)} (${n(t.count)})`).join(', ')}`;
  return [oneLine(name, 30) || '(no name)', type, missing ? percent(missing, rows) : '-', isUnique ? 'all unique' : `${about}${n(distinct.count)}`, values];
}

function percent(part, whole) {
  const p = (100 * part) / whole;
  if (p < 0.1) return '<0.1%';
  return `${p < 10 ? Number(p.toFixed(1)) : part < whole ? Math.min(99, Math.round(p)) : 100}%`;
}

function table(rows) {
  const all = [['column', 'type', 'missing', 'distinct', 'values'], ...rows];
  const widths = all[0].map((_, i) => Math.max(...all.map((r) => r[i].length)));
  return all.map((r) => r.map((c, i) => c.padEnd(widths[i])).join('  ').trimEnd());
}

// Line breaks and control characters in the data must not break the layout or the terminal.
function oneLine(text, max) {
  const flat = text.replace(/[\u0000-\u001f\u007f-\u009f]/g, (c) => (c === '\n' ? '\\n' : c === '\t' ? '\\t' : c === '\r' ? '' : '?'));
  return flat.length > max ? `${flat.slice(0, max - 1).toWellFormed()}…` : flat;
}

function cell(text, delimiter) {
  const flat = oneLine(text, MAX_CELL);
  return flat.includes(delimiter) || flat.includes('"') ? `"${flat.replaceAll('"', '""')}"` : flat;
}
