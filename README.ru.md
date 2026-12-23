# csvpeek

![csvpeek: что на самом деле внутри CSV](docs/cover.svg)

**CSV отдан нейросети или pandas, и только потом выясняется, что цены записаны через запятую, даты в двух форматах, а регион «NA» пропал.**

[English version](README.md)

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

Данные в примере сгенерированы. Такой отчёт занимает около 1,4 КБ, а модель узнаёт из него о файле больше, чем из первой сотни строк.

## Запуск

```bash
npx github:cacawaca/csvpeek data.csv
npx github:cacawaca/csvpeek --mask customers.csv
cat export.tsv | npx github:cacawaca/csvpeek -
```

Нужен Node.js 20 или новее. Зависимостей нет, в сеть программа не ходит, файл не меняет. Чтение потоковое, поэтому память почти не зависит от размера: файл на 100 МБ с миллионом строк обработался на настольном компьютере примерно за 12 секунд.

## Что в отчёте

По каждому столбцу: тип, доля пропусков, число разных значений, минимум и максимум, самые частые значения. По файлу: разделитель, кодировка, переносы строк внутри кавычек, примеры строк с номерами. И список проблем:

| Правило | Что значит |
| :- | :- |
| `encoding` | файл не в UTF-8; подсказывает вероятную кодировку, например `windows-1251` |
| `ragged-rows` | в строке лишние ячейки или их не хватает |
| `unclosed-quote`, `stray-quote` | сломанные кавычки и строка, где это началось |
| `duplicate-header`, `empty-header`, `header-spaces` | неудачные имена столбцов |
| `one-column` | похоже, разделитель необычный |
| `decimal-comma`, `number-as-text` | `1,5`, `1 234`, `$5`, `12%` |
| `leading-zeros`, `long-integers`, `excel-rounded` | коды и номера, которые потеряют цифры, если читать их как числа |
| `mixed-dates`, `ambiguous-dates` | разные форматы в одном столбце; `03/04/2024`, где не понять, март это или апрель |
| `odd-values` | несколько слов в столбце с числами или датами |
| `mixed-missing`, `na-is-a-code` | рядом пустые ячейки, `N/A` и `null`; `NA`, которое означает Северную Америку |
| `spaces` | лишние пробелы вокруг значений |

## Параметры

| Параметр | Что делает |
| :- | :- |
| `--mask` | прячет во всём отчёте почту, телефоны, номера карт и любые последовательности от 9 цифр |
| `-d, --delimiter <c>` | задать разделитель, можно словом `tab` |
| `--encoding <name>` | например, `windows-1251` |
| `--header`, `--no-header` | если программа неверно поняла, есть ли в файле заголовок |
| `-r, --rows`, `-t, --top` | сколько показать строк и частых значений (по умолчанию 3) |
| `--json` | отчёт для скриптов |
| `--strict` | код возврата 1, если есть проблемы (удобно в CI) |

Коды возврата: 0 всё в порядке, 1 найдены проблемы (только с `--strict`), 2 неверные параметры или файл не читается.

## Ограничения

- Типы и проблемы определяются по написанию значений, то есть это догадки. Столбец считается числовым, если чисел в нём не меньше 90%.
- До 10 000 разных значений счёт точный, дальше это оценка (со знаком `~`, ошибка обычно до 3%). Частые значения в таких столбцах выбираются из первых 10 000 разных.
- `--mask` не прячет имена, адреса и короткие номера. Это не обезличивание: прочитайте отчёт, прежде чем им делиться.
- Разделитель определяется по первым 64 КБ. Кодировку программа только подсказывает, сама не переключает.

## Похожие инструменты

[qsv](https://github.com/dathere/qsv) и [csvkit](https://github.com/wireservice/csvkit) (`csvstat`) это полноценные наборы с фильтрами, соединениями и точной статистикой. Для работы с данными берите их, а csvpeek нужен для первого взгляда.

<!-- family -->
## Другие инструменты

Маленькие, без зависимостей, каждый делает одно дело.

| | |
| :- | :- |
| **Экономия токенов** | [bigreads](https://github.com/cacawaca/bigreads) · [cachebreak](https://github.com/cacawaca/cachebreak) · [codeskim](https://github.com/cacawaca/codeskim) · [ctxbill](https://github.com/cacawaca/ctxbill) · [jsonslim](https://github.com/cacawaca/jsonslim) · [schemabrief](https://github.com/cacawaca/schemabrief) · [abbench](https://github.com/cacawaca/abbench) |
| **Дизайн** | [a11ypeek](https://github.com/cacawaca/a11ypeek) · [contrastfix](https://github.com/cacawaca/contrastfix) · [darkgap](https://github.com/cacawaca/darkgap) · [design-direction](https://github.com/cacawaca/design-direction) · [huekit](https://github.com/cacawaca/huekit) · [offgrid](https://github.com/cacawaca/offgrid) · [sloplook](https://github.com/cacawaca/sloplook) · [spriteproof](https://github.com/cacawaca/spriteproof) |
| **Безопасность** | [hiddenink](https://github.com/cacawaca/hiddenink) · [redactpipe](https://github.com/cacawaca/redactpipe) · [skillguard](https://github.com/cacawaca/skillguard) · [staylane](https://github.com/cacawaca/staylane) |
| **Код и агенты** | [shiftbook](https://github.com/cacawaca/shiftbook) · [agentsync](https://github.com/cacawaca/agentsync) · [diffdesk](https://github.com/cacawaca/diffdesk) · [envgap](https://github.com/cacawaca/envgap) · [ghostimport](https://github.com/cacawaca/ghostimport) · [handoff](https://github.com/cacawaca/handoff) · [lazyscan](https://github.com/cacawaca/lazyscan) · [realapi](https://github.com/cacawaca/realapi) · [truexit](https://github.com/cacawaca/truexit) · [winwise](https://github.com/cacawaca/winwise) |
| **Разработка ИИ-приложений** | [anytoken](https://github.com/cacawaca/anytoken) · [fakellm](https://github.com/cacawaca/fakellm) · [jsonmend](https://github.com/cacawaca/jsonmend) · [mcpcheck](https://github.com/cacawaca/mcpcheck) · [mdchunk](https://github.com/cacawaca/mdchunk) · [minieval](https://github.com/cacawaca/minieval) · [sturdyfetch](https://github.com/cacawaca/sturdyfetch) |
| **Тексты и данные** | [deslop](https://github.com/cacawaca/deslop) · [i18ngap](https://github.com/cacawaca/i18ngap) · [keepaccents](https://github.com/cacawaca/keepaccents) · [readmeproof](https://github.com/cacawaca/readmeproof) · [texttraps](https://github.com/cacawaca/texttraps) · [srtcheck](https://github.com/cacawaca/srtcheck) |
<!-- /family -->

Лицензия: MIT
