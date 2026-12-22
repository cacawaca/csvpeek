import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classify, mask } from '../src/index.js';

const kinds = (expected) => { for (const [value, kind] of Object.entries(expected)) assert.equal(classify(value).kind, kind, value); };

test('numbers in their many spellings', () => {
  kinds({
    '-5': 'int', '+7': 'int', 0: 'int', '0.5': 'number', '.5': 'number', '1e-7': 'number', '5.': 'number', '007': 'code',
    '1,5': 'decimalComma', '1 234,56': 'decimalComma', '1.234,56': 'decimalComma', '0,125': 'decimalComma',
    '1,234': 'commaThree', '1,234,567': 'grouped', '1,234.56': 'grouped', '1 234': 'grouped', '1\u00a0234': 'grouped',
    $5: 'unit', '€1.234,50': 'unit', '12%': 'unit', '100 руб.': 'unit', '1.23E+15': 'excel',
  });
  assert.equal(classify('1 234,56').number, 1234.56);
  assert.equal(classify('1,234,567.5').number, 1234567.5);
});

test('text that only resembles numbers and dates stays text', () => {
  kinds({ '1.2.3': 'text', '192.168.0.1': 'text', '10-11-12': 'text', '1.2.10': 'text', '12 pcs': 'text', '2024-13-01': 'text', '30.02.2024': 'text', '5-7': 'text', 'May be': 'text', 'user@host': 'text', 'nan bread': 'text', '+7 (912) 345-67-89': 'text' });
});

test('dates', () => {
  const format = (v) => classify(v).format;
  assert.equal(format('2024-02-29'), 'YYYY-MM-DD');
  assert.equal(format('2024-02-29T10:00:00Z'), 'YYYY-MM-DD hh:mm');
  assert.equal(format('31.12.2024'), 'DD.MM.YYYY');
  assert.equal(format('31/12/2024'), 'DD/MM/YYYY');
  assert.equal(format('12/31/24'), 'MM/DD/YY');
  assert.equal(format('03/04/2024'), '??/??/YYYY');
  assert.equal(format('5 March 2024'), 'D Mon YYYY');
  assert.equal(format('Mar 5, 2024'), 'Mon D, YYYY');
  assert.deepEqual([classify('03/04/2024').dmy, classify('03/04/2024').mdy], ['20240403000000', '20240304000000']);
});

test('mask hides contacts and long numbers, and nothing else', () => {
  const card = ['4111', '1111', '1111', '1111'].join(' ');
  assert.equal(mask('write to a.b+c@example.com, please'), 'write to <email>, please');
  assert.equal(mask(card), '<card>');
  assert.equal(mask(card.replace(/1$/, '2')), '<phone or id>');
  for (const phone of ['+7 (912) 345-67-89', '89123456789', '+1 415 555 0100', '(415) 555-0100']) assert.doesNotMatch(mask(phone), /\d{2}/, phone);
  assert.equal(mask('12345678901234567890123'), '<phone or id>');
  for (const plain of ['2024-01-02 10:20:30', '01.02.2024', '1 234 567', '12.5', 'SKU-1234567', '3.14159']) assert.equal(mask(plain), plain);
});
