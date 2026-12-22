# csvpeek

**You hand a CSV to an AI or to pandas, and only later notice that prices use commas, dates come in two formats and region "NA" has vanished.**

[Русская версия](README.ru.md)

```console
$ csvpeek accounts.csv
accounts.csv: 1,200 rows x 7 columns, delimiter: semicolon, UTF-8

column   type    missing  distinct    values
account  int     -        all unique  10000 .. 13597
email    email   2.5%     all unique  17..20 chars
region   text    -        4           EU (300), SA (300), AS (300), NA (300)
plan     text    -        3           basic (400), team (400), pro (400)
price    number  -        90          9.50 .. 98,50; top: 9.50 (14), 46,50 (14), 83,50 (14)
signup   date    -        561         2023-11-14 .. 2025-05-23 (YYYY-MM-DD, DD.MM.YYYY)
tax_id   code    -        all unique  10 chars

Problems (5):
  [ragged-rows] 1 row not 7 columns wide (1 with 8), first on line 642
  [na-is-a-code] region: "NA" (300 rows) looks like a real code here and is counted as a value; pandas and R read it as missing by default
  [decimal-comma] price: 960 numbers with a decimal comma, e.g. "46,50" on line 3; others use a point, e.g. "9.50"
  [mixed-dates] signup: 2 date formats: YYYY-MM-DD 1,196 (line 2), DD.MM.YYYY 4 (line 152)
  [leading-zeros] tax_id: some values start with 0, e.g. "0000030868" on line 6; read this column as text, or the zeros disappear

Sample rows:
  line 2: 10000;user0@example.com;EU;basic;9.50;2023-11-14;4000000000
  line 673: 12013;user671@example.com;EU;basic;86,50;2024-09-20;4005178107
  line 839: 12511;user837@example.com;EU;team;18,50;2024-12-06;4006459129
```

(Generated test data.) That output is about 1.4 KB and tells a model more about the file than the first hundred rows would.

## Use

```bash
npx github:cacawaca/csvpeek data.csv
npx github:cacawaca/csvpeek --mask customers.csv
cat export.tsv | npx github:cacawaca/csvpeek -
```

Needs Node.js 20 or newer. No dependencies, no network, and your file is never changed. The file is read as a stream, so its size hardly affects memory; a 100 MB file with a million rows took about 12 seconds on a desktop PC.

## What it reports

For each column: type, share of missing values, number of distinct values, smallest and largest value, most frequent values. For the file: delimiter, encoding, line breaks inside quotes, sample rows with their line numbers. And these problems:

| Rule | Meaning |
| :- | :- |
| `encoding` | bytes that are not valid UTF-8, with a guess such as `windows-1251` |
| `ragged-rows` | rows with too many or too few cells |
| `unclosed-quote`, `stray-quote` | broken quoting, with the line where it starts |
| `duplicate-header`, `empty-header`, `header-spaces` | column names that will cause trouble |
| `one-column` | the delimiter is probably something unusual |
| `decimal-comma`, `number-as-text` | `1,5`, `1 234`, `$5`, `12%` |
| `leading-zeros`, `long-integers`, `excel-rounded` | codes and ids that lose digits when read as numbers |
| `mixed-dates`, `ambiguous-dates` | several formats in one column; `03/04/2024` that could be March or April |
| `odd-values` | a few words in a column of numbers or dates |
| `mixed-missing`, `na-is-a-code` | `""`, `N/A` and `null` side by side; `NA` that means North America |
| `spaces` | values with spaces around them |

## Options

| Option | Effect |
| :- | :- |
| `--mask` | replace e-mails, phones, cards and any run of 9 or more digits in the whole report |
| `-d, --delimiter <c>` | set the delimiter; `tab` works too |
| `--encoding <name>` | for example `windows-1251` |
| `--header`, `--no-header` | when the guess about the first row is wrong |
| `-r, --rows`, `-t, --top` | number of sample rows and of frequent values (default 3) |
| `--json` | machine-readable report |
| `--strict` | exit with 1 when problems are found, for CI |

Exit codes: 0 ok, 1 problems found (only with `--strict`), 2 bad usage or unreadable file.

From JavaScript: `import { profile, format } from 'csvpeek'`; `profile` takes any iterable of byte chunks.

## Limits

- Types and problems are guesses from spelling. A column counts as numeric when at least 90% of its values are numbers.
- Distinct counts are exact up to 10,000 values and estimated after that (marked `~`, usually within 3%). In such columns the frequent values come from the first 10,000 distinct ones.
- `--mask` does not hide names, addresses or short ids. It is not anonymisation; read the output before you share it.
- The delimiter is detected from the first 64 KB. The encoding is only suggested, never switched for you.

## Related

[qsv](https://github.com/dathere/qsv) and [csvkit](https://github.com/wireservice/csvkit) (`csvstat`) are complete toolkits with filters, joins and exact statistics. Use them to work with the data; csvpeek is for the first look.

## License

MIT
