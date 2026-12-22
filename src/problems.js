const n = (x) => x.toLocaleString('en-US');
const times = (count, what) => `${n(count)} ${what}${count === 1 ? '' : 's'}`;

/** Turn collected facts into findings: { rule, column?, line?, count?, message }. `show` masks a value if needed. */
export function findProblems(state, show) {
  const problems = [];
  const add = (rule, message, extra = {}) => problems.push({ rule, ...extra, message });
  fileProblems(state, add);
  headerProblems(state, add, show);
  for (const column of state.columns) columnProblems(column, add, show);
  return problems;
}

function fileProblems({ encoding, reader, ragged, columns, delimiter }, add) {
  if (encoding.invalid) {
    const { line, guess } = encoding.invalid;
    add('encoding', `not valid ${encoding.encoding.toUpperCase()}, first near line ${n(line)}; broken characters are shown as U+FFFD${guess ? `. Try --encoding ${guess}` : ''}`, { line });
  }
  if (reader.unclosedQuote) add('unclosed-quote', `the quote opened on line ${n(reader.unclosedQuote)} is never closed, so everything after it was read as one value`, { line: reader.unclosedQuote });
  if (reader.strayQuotes.count) add('stray-quote', `${times(reader.strayQuotes.count, 'quote')} inside a value not written as "", first on line ${n(reader.strayQuotes.line)}`, { line: reader.strayQuotes.line, count: reader.strayQuotes.count });
  if (ragged.count) {
    const widths = [...ragged.widths].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([width, rows]) => `${n(rows)} with ${width}`).join(', ');
    add('ragged-rows', `${times(ragged.count, 'row')} not ${columns.length} columns wide (${widths}), first on line ${ragged.lines.map(n).join(', ')}`, { line: ragged.lines[0], count: ragged.count });
  }
  if (columns.length === 1 && delimiter === ',' && reader.rows > 1) add('one-column', 'only one column found; if that is wrong, set --delimiter');
}

function headerProblems({ columns, header }, add, show) {
  if (!header) return;
  const seen = new Map();
  columns.forEach(({ name }, i) => {
    const key = name.trim().toLowerCase();
    if (!key) add('empty-header', `column ${i + 1} has no name`, { column: i + 1 });
    else if (name.includes('\ufffd')) return; // unreadable names would all look alike
    else if (seen.has(key)) {
      const first = columns[seen.get(key)].name;
      add('duplicate-header', `columns ${seen.get(key) + 1} and ${i + 1} are both called "${show(name.trim())}"${first === name ? '' : ' (apart from case or spaces)'}`, { column: i + 1 });
    } else seen.set(key, i);
    if (key && name !== name.trim()) add('header-spaces', `the name of column ${i + 1}, "${show(name)}", has spaces around it`, { column: i + 1 });
  });
}

function columnProblems(column, add, show) {
  const { kinds, type, name, filled } = column;
  const at = (rule, message, info) => add(rule, `${show(name.trim()) || '(no name)'}: ${message}`, { column: name, line: info?.line, count: info?.count });
  const example = (info) => `e.g. "${show(info.value)}" on line ${n(info.line)}`;
  const numeric = type === 'int' || type === 'number';

  if (numeric) {
    const decimal = kinds.get('decimalComma');
    if (decimal) at('decimal-comma', `${times(decimal.count, 'number')} with a decimal comma, ${example(decimal)}${kinds.has('number') ? `; others use a point, e.g. "${show(kinds.get('number').value)}"` : ''}`, decimal);
    const grouped = kinds.get('grouped') ?? (decimal ? null : kinds.get('commaThree'));
    if (grouped) at('number-as-text', `${times(grouped.count, 'number')} with thousands separators, ${example(grouped)}`, grouped);
    if (kinds.has('unit')) at('number-as-text', `${times(kinds.get('unit').count, 'number')} with a currency or percent sign, ${example(kinds.get('unit'))}`, kinds.get('unit'));
  }
  if (kinds.has('excel')) at('excel-rounded', `${times(kinds.get('excel').count, 'value')} written like "${show(kinds.get('excel').value)}" (line ${n(kinds.get('excel').line)}); a spreadsheet has probably shortened long numbers, and the digits are lost`, kinds.get('excel'));
  if (type === 'code' && kinds.has('int')) at('leading-zeros', `some values start with 0, ${example(kinds.get('code'))}; read this column as text, or the zeros disappear`, kinds.get('code'));
  if (column.unsafe.count) at('long-integers', `${times(column.unsafe.count, 'integer')} beyond 2^53, first on line ${n(column.unsafe.line)}; JavaScript, Excel and floats change the last digits`, column.unsafe);
  if (numeric || type === 'date') oddValues(column, numeric, at, show);
  if (column.formats.size && type === 'date') dateProblems(column, at, show);
  if (column.nullWords.size && (column.nullWords.size > 1 || column.empty)) {
    const words = [...column.nullWords].map(([word, { count }]) => `"${word}" ${n(count)}`);
    if (column.empty) words.push(`empty ${n(column.empty)}`);
    at('mixed-missing', `missing values are written in ${words.length} ways: ${words.join(', ')}`);
  }
  for (const [word, info] of column.keptWords) at('na-is-a-code', `"${word}" (${times(info.count, 'row')}) looks like a real code here and is counted as a value; pandas and R read it as missing by default`, info);
  if (column.padded.count && filled) at('spaces', `${times(column.padded.count, 'value')} with spaces around, first on line ${n(column.padded.line)}`, column.padded);
}

function oddValues({ kinds }, numeric, at, show) {
  const expected = numeric ? ['int', 'number', 'decimalComma', 'commaThree', 'grouped', 'unit', 'excel', 'code'] : ['date'];
  const odd = [...kinds].filter(([kind]) => !expected.includes(kind)).map(([, info]) => info);
  if (!odd.length) return;
  const count = odd.reduce((sum, o) => sum + o.count, 0);
  const first = odd.reduce((a, b) => (a.line < b.line ? a : b));
  at('odd-values', `${times(count, 'value')} not a ${numeric ? 'number' : 'date'}, e.g. "${show(first.value)}" on line ${n(first.line)}`, { count, line: first.line });
}

function dateProblems(column, at, show) {
  const formats = [...column.formats].sort((a, b) => b[1].count - a[1].count);
  // ??/?? is an undecided DD/MM or MM/DD, so together with one of them it is still one format.
  const known = new Set(formats.map(([f]) => f.replace(/^\?\?(.)\?\?/, (_, sep) => {
    const { dateOrder } = column;
    return dateOrder === 'mdy' ? `MM${sep}DD` : `DD${sep}MM`;
  })));
  if (known.size > 1) at('mixed-dates', `${known.size} date formats: ${formats.slice(0, 4).map(([f, info]) => `${f} ${n(info.count)} (line ${n(info.line)})`).join(', ')}`, formats[1]?.[1]);
  const unclear = formats.find(([f]) => f.startsWith('??'));
  if (unclear && column.dateOrder === 'unknown') at('ambiguous-dates', `"${show(unclear[1].value)}" can be day/month or month/day, and no value in the column decides it`, unclear[1]);
}
