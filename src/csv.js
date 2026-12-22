const QUOTE = 34;
const LF = 10;
const CR = 13;
// A quote that is never closed would otherwise swallow the rest of a huge file into one string.
const MAX_FIELD = 16 * 1024 * 1024;

export class CsvError extends Error {}

/**
 * Streaming CSV reader (RFC 4180, forgiving). Feed it text in any pieces; `onRow(cells, line)` gets every record
 * and the line it starts on. `line` counts physical lines, so it matches what an editor shows.
 */
export class CsvReader {
  constructor(delimiter, onRow) {
    this.delimiter = delimiter.charCodeAt(0);
    this.onRow = onRow;
    this.row = [];
    this.field = '';
    this.state = 'start'; // start | plain | quoted | closed (just after a quote inside or at the end of a quoted field)
    this.line = 1;
    this.rowLine = 1;
    this.quoteLine = 0;
    this.skipLf = false;
    this.strayQuotes = { count: 0, line: 0 };
    this.unclosedQuote = 0;
    this.quotedNewlines = 0;
    this.blankLines = 0;
  }

  write(text) {
    let from = 0; // start of the part of `text` that belongs to the current field and is not stored yet
    const { delimiter } = this;
    for (let i = 0; i < text.length; i++) {
      const c = text.charCodeAt(i);
      if (this.skipLf) {
        this.skipLf = false;
        if (c === LF) { from = i + 1; continue; }
      }
      if (this.state === 'quoted') {
        if (c === QUOTE) {
          this.field += text.slice(from, i);
          from = i + 1;
          this.state = 'closed';
        } else if (c === LF || c === CR) {
          // A CRLF inside quotes is one line break, also when it is split between two pieces.
          if (c === CR || !this.lastWasCr) { this.line++; this.quotedNewlines++; }
        }
        this.lastWasCr = c === CR;
        continue;
      }
      if (this.state === 'closed') {
        if (c === QUOTE) { this.state = 'quoted'; this.lastWasCr = false; continue; } // "" is a quote; `from` keeps it
        if (c !== delimiter && c !== LF && c !== CR) { this.stray(); this.state = 'plain'; continue; }
      } else if (c === QUOTE) {
        if (this.state === 'start') {
          this.state = 'quoted';
          this.quoteLine = this.line;
          this.lastWasCr = false;
          from = i + 1;
          continue;
        }
        this.stray();
      }
      if (c === delimiter) {
        this.endField(text.slice(from, i));
        from = i + 1;
      } else if (c === LF || c === CR) {
        this.endField(text.slice(from, i));
        this.endRow();
        this.line++;
        this.rowLine = this.line;
        this.skipLf = c === CR;
        from = i + 1;
      } else this.state = 'plain';
    }
    this.field += text.slice(from);
    if (this.field.length > MAX_FIELD) throw new CsvError(`The value starting on line ${this.quoteLine || this.rowLine} is longer than 16 MB. A quote (") is probably not closed there.`);
  }

  end() {
    if (this.state === 'quoted') this.unclosedQuote = this.quoteLine;
    if (this.state !== 'start' || this.field || this.row.length) {
      this.endField('');
      this.endRow();
    }
  }

  stray() {
    if (!this.strayQuotes.count++) this.strayQuotes.line = this.line;
  }

  endField(rest) {
    this.row.push(this.field + rest);
    this.field = '';
    this.state = 'start';
  }

  endRow() {
    if (this.row.length === 1 && this.row[0].trim() === '') this.blankLines++;
    else this.onRow(this.row, this.rowLine);
    this.row = [];
  }
}

export function parseCsv(text, delimiter) {
  const rows = [];
  const reader = new CsvReader(delimiter, (cells) => rows.push(cells));
  reader.write(text);
  reader.end();
  return rows;
}

const CANDIDATES = [',', ';', '\t', '|'];

/** Pick the delimiter that splits the beginning of the file into the most regular rows of more than one column. */
export function detectDelimiter(text, complete = true) {
  let best = { delimiter: ',', score: 0 };
  for (const delimiter of CANDIDATES) {
    const rows = parseCsv(text, delimiter);
    if (!complete && rows.length > 1) rows.pop();
    const counts = new Map();
    for (const row of rows) counts.set(row.length, (counts.get(row.length) ?? 0) + 1);
    const [width, times] = [...counts].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0] ?? [1, 0];
    if (width < 2) continue;
    // `price;qty\n1,5;2` : commas are regular in the data, but the header has none.
    const headerFits = rows[0].length === width ? 1 : 0.3;
    const score = (times / rows.length) * headerFits + Math.min(width, 50) / 10000;
    if (score > best.score) best = { delimiter, score };
  }
  return best.delimiter;
}
