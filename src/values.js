// What kind of thing is one cell? Everything in a CSV is text, so this is a guess from the spelling alone.

const NULL_WORDS = new Set(['na', 'n/a', '#n/a', 'null', 'none', 'nan', 'nil', '-', '--', '\\n', 'no data', 'н/д', '#н/д', 'нет данных']);
const BOOLEANS = new Set(['true', 'false', 'yes', 'no', 'да', 'нет']);
const MONTHS = 'jan feb mar apr may jun jul aug sep oct nov dec'.split(' ');
const TIME = String.raw`(?:[T ](\d{1,2}):(\d\d)(?::(\d\d)(?:[.,]\d+)?)?(?: ?(?:Z|[AP]M|[+-]\d\d:?\d\d))?)?`;
const ISO_DATE = new RegExp(String.raw`^(\d{4})([-/])(\d{1,2})\2(\d{1,2})${TIME}$`, 'i');
const NUMERIC_DATE = new RegExp(String.raw`^(\d{1,2})([./-])(\d{1,2})\2(\d{4}|\d\d),?${TIME}$`, 'i');
const DAY_MONTH_NAME = new RegExp(String.raw`^(\d{1,2})[ -]([a-z]{3})[a-z]*\.?[ ,-]+(\d{4})${TIME}$`, 'i');
const MONTH_NAME_DAY = new RegExp(String.raw`^([a-z]{3})[a-z]*\.? (\d{1,2}),? (\d{4})${TIME}$`, 'i');

const INTEGER = /^[+-]?\d+$/;
const DECIMAL = /^[+-]?(?:\d+\.\d*|\.\d+|\d+(?=[eE]))(?:[eE][+-]?\d+)?$/;
const EXCEL_ROUNDED = /^\d[.,]\d+E\+(?:1[0-9]|0?9)$/;
const COMMA_THREE = /^[+-]?[1-9]\d{0,2},\d{3}$/;
const GROUPED = /^[+-]?[1-9]\d{0,2}(?:(?:,\d{3})+|(?:[ \u00a0\u202f]\d{3})+)(?:\.\d+)?$/;
const DECIMAL_COMMA = /^[+-]?(?:\d+|\d{1,3}(?:[ .\u00a0\u202f]\d{3})+),\d+$/;
const WITH_UNIT = /^([$€£¥₽₴]\s?[+-]?[\d., \u00a0\u202f]*\d|[+-]?[\d., \u00a0\u202f]*\d\s?(?:[%$€£¥₽₴]|руб\.?|USD|EUR|RUB))$/i;

const EMAIL = /^[^\s@,;]+@[^\s@,;]+\.[a-z\u0400-\u04ff]{2,}$/i;
const URL_TEXT = /^https?:\/\/\S+$/i;
const UUID = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i;

/**
 * @param {string} v trimmed, not empty
 * @returns {{ kind: string, number?: number, format?: string, dmy?: string, mdy?: string }}
 */
export function classify(v) {
  if (v.length > 80) return { kind: URL_TEXT.test(v) ? 'url' : 'text' };
  const c = v.charCodeAt(0);
  const numeric = (c >= 48 && c <= 57) || c === 45 || c === 43 || c === 46;
  if (numeric) {
    if (INTEGER.test(v)) return /^0\d/.test(v) ? { kind: 'code' } : { kind: 'int', number: Number(v) };
    if (EXCEL_ROUNDED.test(v)) return { kind: 'excel', number: Number(v.replace(',', '.')) };
    if (DECIMAL.test(v)) return { kind: 'number', number: Number(v) };
    const date = parseDate(v);
    if (date) return date;
    if (COMMA_THREE.test(v)) return { kind: 'commaThree', number: Number(v.replace(',', '')) };
    if (GROUPED.test(v)) return { kind: 'grouped', number: Number(v.replace(/[, \u00a0\u202f]/g, '')) };
    if (DECIMAL_COMMA.test(v)) return { kind: 'decimalComma', number: Number(v.replace(/[ .\u00a0\u202f]/g, '').replace(',', '.')) };
  }
  const lower = v.toLowerCase();
  if (NULL_WORDS.has(lower)) return { kind: 'nullWord' };
  if (BOOLEANS.has(lower)) return { kind: 'boolean' };
  if (WITH_UNIT.test(v)) return { kind: 'unit' };
  if (!numeric) {
    const date = parseDate(v);
    if (date) return date;
  }
  if (EMAIL.test(v)) return { kind: 'email' };
  if (URL_TEXT.test(v)) return { kind: 'url' };
  if (UUID.test(v)) return { kind: 'uuid' };
  return { kind: 'text' };
}

function parseDate(v) {
  let m = ISO_DATE.exec(v);
  if (m) {
    const key = dateKey(m[1], m[3], m[4], m.slice(5));
    return key && { kind: 'date', format: `YYYY${m[2]}MM${m[2]}DD${m[5] ? ' hh:mm' : ''}`, dmy: key, mdy: key };
  }
  m = NUMERIC_DATE.exec(v);
  if (m) return numericDate(m);
  m = DAY_MONTH_NAME.exec(v);
  if (m) return namedDate(m[3], m[2], m[1], m.slice(4), 'D Mon YYYY');
  m = MONTH_NAME_DAY.exec(v);
  if (m) return namedDate(m[3], m[1], m[2], m.slice(4), 'Mon D, YYYY');
  return null;
}

// 03/04/2024 is April or March depending on the country; both readings are kept until the column decides.
function numericDate([, a, sep, b, y, ...time]) {
  // 10-11-12 and 1.2.10 are more often part numbers and versions than dates.
  if (y.length === 2 && (sep === '-' || (sep === '.' && a.length + b.length < 4))) return null;
  const year = y.length === 2 ? `${Number(y) < 70 ? 20 : 19}${y}` : y;
  const dmy = dateKey(year, b, a, time);
  const mdy = dateKey(year, a, b, time);
  if (!dmy && !mdy) return null;
  const order = sep === '.' || !mdy ? ['DD', 'MM'] : !dmy ? ['MM', 'DD'] : ['??', '??'];
  if (sep === '.' && !dmy) return null;
  const format = `${order.join(sep)}${sep}${y.length === 2 ? 'YY' : 'YYYY'}${time[0] ? ' hh:mm' : ''}`;
  return { kind: 'date', format, dmy: dmy || undefined, mdy: sep === '.' ? dmy : mdy || undefined };
}

function namedDate(year, name, day, time, format) {
  const month = MONTHS.indexOf(name.toLowerCase()) + 1;
  const key = month && dateKey(year, month, day, time);
  return key ? { kind: 'date', format: format + (time[0] ? ' hh:mm' : ''), dmy: key, mdy: key } : null;
}

const pad = (n) => String(n).padStart(2, '0');

function dateKey(year, month, day, [h, m, s]) {
  const days = new Date(Date.UTC(Number(year), Number(month), 0)).getUTCDate();
  if (month < 1 || month > 12 || day < 1 || day > days || h > 24) return null;
  return `${year}${pad(month)}${pad(day)}${pad(h ?? 0)}${m ?? '00'}${s ?? '00'}`;
}

// --- Masking ----------------------------------------------------------------------------------------------------

const EMAILS = /[^\s@<>,;:"'()]+@[^\s@<>,;:"'()]+/g;
const LONG_DIGITS = /(?:\+|\b)\d(?:[\s().\u00a0-]{0,2}\d){8,}\b/g;

function luhn(digits) {
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let d = Number(digits[digits.length - 1 - i]);
    if (i % 2 && (d *= 2) > 9) d -= 9;
    sum += d;
  }
  return sum % 10 === 0;
}

/**
 * Replace e-mails, phone numbers and card numbers. Errs on the side of hiding: any run of 9 or more digits goes,
 * unless the whole value is a date or a decimal number.
 */
export function mask(value) {
  const { kind } = classify(value.trim() || 'x');
  if (kind === 'date' || (kind === 'number' && !/\d{9}/.test(value))) return value;
  return value.replace(EMAILS, '<email>').replace(LONG_DIGITS, (match) => {
    const digits = match.replace(/\D/g, '');
    return digits.length >= 13 && digits.length <= 19 && luhn(digits) ? '<card>' : '<phone or id>';
  });
}
