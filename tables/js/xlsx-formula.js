// ---- Формули у файлі XLSX ----
// Excel відмовляється відкривати всю книгу через одну формулу, якої не приймає: ROUND(5.5),
// COUNTIF(5;1), незакрита дужка. Тому кожну формулу перевіряємо за правилами Excel до запису.
// Перевірка працює з текстом, а не з нашим деревом розбору: відкриті з XLSX формули, яких рушій
// ПЛЮС не знає (A:A, {1,2;3,4}, XLOOKUP), Excel приймає, і вони мають повернутися у файл.
(() => {
  'use strict';

  // Функції, які Excel зберігає у файлі з префіксом _xlfn. (додані після Excel 2007).
  // Без префікса Excel показує #NAME? до повторного введення формули.
  const XLFN_FUNCTIONS = /(^|[^A-Za-z0-9_.])(?:_xlfn\.)?(IFNA|CONCAT|TEXTJOIN|MAXIFS|MINIFS|RANK\.EQ|STDEV\.S|STDEV\.P|VAR\.S|VAR\.P|MODE\.SNGL|QUARTILE\.INC|PERCENTILE\.INC|DAYS)(?=\s*\()/gi;

  const MANY = 255;
  // Кількість аргументів, яку приймає Excel 16: [найменше, найбільше, які аргументи мають бути посиланнями, крок].
  // Знято з самого Excel. Функцій, яких тут немає, не перевіряємо: Excel покаже #NAME?, але книгу відкриє.
  const EXCEL_SIGNATURES = {};
  const define = (names, ...signature) => names.split(' ').forEach(name => { EXCEL_SIGNATURES[name] = signature; });
  const first = i => i === 0;
  define('SUM AVERAGE MAX MIN MEDIAN COUNT COUNTA AND OR PRODUCT SUMPRODUCT CONCAT CONCATENATE STDEV STDEVP VAR VARP MODE GCD LCM SUMSQ STDEV.S STDEV.P VAR.S VAR.P MODE.SNGL', 1, MANY);
  define('NOT ABS INT SQRT ISBLANK ISNUMBER ISTEXT ISERROR ISNA SIGN EXP LN LOG10 LEN UPPER LOWER PROPER TRIM YEAR MONTH DAY SIN COS TAN ASIN ACOS ATAN RADIANS DEGREES FACT EVEN ODD ISEVEN ISODD ROWS COLUMNS HOUR MINUTE SECOND CHAR CODE', 1, 1);
  define('FLOOR CEILING ROUND ROUNDUP ROUNDDOWN POWER MOD IFERROR IFNA LARGE SMALL RANDBETWEEN REPT EXACT TEXT CORREL QUARTILE PERCENTILE QUARTILE.INC PERCENTILE.INC ATAN2 QUOTIENT COMBIN EDATE EOMONTH DAYS', 2, 2);
  define('TRUNC LOG LEFT RIGHT WEEKDAY ROMAN HYPERLINK WEEKNUM IRR INDIRECT', 1, 2);
  define('MATCH FIND SEARCH NETWORKDAYS IF', 2, 3);
  define('VLOOKUP HLOOKUP SUBSTITUTE', 3, 4);
  define('DATE MID DATEDIF TIME', 3, 3);
  define('PV FV PMT NPER', 3, 5);
  define('TODAY NOW NA TRUE FALSE RAND PI', 0, 0);
  define('REPLACE', 4, 4);
  define('INDEX', 2, 4);
  define('RATE', 3, 6);
  define('TEXTJOIN', 3, MANY);
  define('CHOOSE NPV', 2, MANY);
  define('COUNTIF', 2, 2, first);
  define('SUMIF AVERAGEIF', 2, 3, i => i !== 1);
  define('COUNTIFS', 2, 254, i => i % 2 === 0, 2);
  define('SUMIFS AVERAGEIFS MAXIFS MINIFS', 3, MANY, i => i === 0 || i % 2 === 1, 2);
  define('RANK RANK.EQ', 2, 3, i => i === 1);
  define('SUBTOTAL', 2, MANY, i => i > 0);
  define('COUNTBLANK', 1, 1, first);
  define('ROW COLUMN', 0, 1, first);
  define('OFFSET', 3, 5, first);

  // Другий аргумент, який ПЛЮС дозволяє пропустити, а Excel — ні. Результат від дописування не змінюється.
  const DEFAULT_SECOND_ARGUMENT = { ROUND: '0', ROUNDUP: '0', ROUNDDOWN: '0', FLOOR: '1', CEILING: '1' };
  // Відомі функції, що можуть повернути посилання: ROW(INDEX(…)) Excel приймає, а ROW(LEFT(…)) — ні.
  const REFERENCE_RESULTS = new Set(['IF', 'CHOOSE', 'INDEX', 'OFFSET', 'INDIRECT']);
  const MAX_TEXT_LENGTH = 255;
  const MAX_FUNCTION_NESTING = 65;
  const MAX_NUMBER = 9.99999999999999e307;

  const SPACE = /\s*/y;
  const TEXT = /"((?:[^"]|"")*)"/y;
  const NUMBER = /(?:\d+\.?\d*|\.\d+)(?:[Ee][+-]?\d+)?/y;
  const ERROR = /#(?:DIV\/0!|REF!|NAME\?|VALUE!|NUM!|N\/A|NULL!|SPILL!|CALC!)/y;
  const ARRAY = /\{([^{}]*)\}/y;
  const OPERATOR = /<>|<=|>=|[-+*\/^&=<>]/y;
  // Адреса, ім'я чи назва функції, можливо з аркушем ('Мій аркуш'!A1, Січень:Березень!A1) і частиною таблиці (Т[Сума]).
  const NAME = /(?:(?:'(?:[^']|'')+'|[\[\]\p{L}\p{N}_.\\:]+)!)?(?:#REF!|\$\d+|\$?[\p{L}_\\][\p{L}\p{N}_.\\?]*(?:\$\d+)?)(?:\[(?:[^\[\]]|\[[^\[\]]*\])*\])?/yu;
  const ARRAY_ITEM = /^\s*(?:"(?:[^"]|"")*"|[+-]?(?:\d+\.?\d*|\.\d+)(?:[Ee][+-]?\d+)?|TRUE|FALSE|#[A-Z\/0]+[!?]?)\s*$/i;

  // R, C, R1C1 — адреси у стилі «рядок-стовпець»: як імена у файлі Excel їх не приймає. RC1 і R9 — звичайні клітинки.
  function isRowColumnName(name) {
    const local = name.slice(name.lastIndexOf('!') + 1);
    return !/^[A-Z]{1,3}\d+$/.test(local) && (/^(?:R|C|RC)$/.test(local) || (/\d/.test(local) && /^(?:[RC]\d*)+$/.test(local)));
  }

  function isArrayConstant(body) {
    const rows = [[]];
    let item = '';
    for (const part of body.match(/"(?:[^"]|"")*"|[^"]/g) || []) {
      if (part === ',' || part === ';') {
        rows[rows.length - 1].push(item);
        item = '';
        if (part === ';') rows.push([]);
      } else item += part;
    }
    rows[rows.length - 1].push(item);
    return rows.every(row => row.length === rows[0].length && row.every(value => ARRAY_ITEM.test(value)));
  }

  // Розбирає формулу так, як її записано у файлі. Повертає місця, де треба дописати аргумент,
  // або кидає помилку, якщо Excel такої формули не прийме.
  function checkFileFormula(source) {
    const insertions = [];
    let pos = 0;
    const read = (pattern) => {
      pattern.lastIndex = pos;
      const match = pattern.exec(source);
      if (match) pos = pattern.lastIndex;
      return match;
    };
    const skipSpace = () => read(SPACE)[0].length > 0;
    const take = (ch) => {
      if (source[pos] !== ch) return false;
      pos += 1;
      return true;
    };
    const reject = () => { throw new Error('Excel rejects this formula'); };

    // Вираз повертає true, якщо він може бути посиланням на клітинки.
    function expression(depth) {
      let isReference = operand(depth);
      for (;;) {
        const spaced = skipSpace();
        if (read(OPERATOR)) {
          operand(depth);
          isReference = false;
        } else if (spaced && isReference && pos < source.length && !',)'.includes(source[pos])) {
          if (!operand(depth)) reject(); // пробіл між посиланнями — їхній перетин
        } else return isReference;
      }
    }

    function operand(depth) {
      let signed = false;
      for (skipSpace(); source[pos] === '+' || source[pos] === '-'; skipSpace()) { pos += 1; signed = true; }
      const start = pos;
      let isReference = primary(depth);
      let isRow = /^\$?\d+$/.test(source.slice(start, pos));
      let isRange = false;
      for (;;) {
        const before = pos;
        skipSpace();
        if (!take(':')) { pos = before; break; }
        skipSpace();
        const next = pos;
        const isNextReference = primary(depth);
        const isNextRow = /^\$?\d+$/.test(source.slice(next, pos));
        if (!(isReference && isNextReference) && !(isRow && isNextRow)) reject();
        isReference = true;
        isRow = false;
        isRange = true;
      }
      // $A і $1 без діапазону (на відміну від $A:$B) — не адреса.
      if (!isRange && /^\$(?:[A-Z]+|\d+)$/i.test(source.slice(start, pos))) reject();
      const before = pos;
      skipSpace();
      if (source[pos] !== '%') pos = before;
      while (take('%')) { signed = true; skipSpace(); }
      return isReference && !signed;
    }

    function primary(depth) {
      const text = read(TEXT);
      if (text) return text[1].replace(/""/g, '"').length > MAX_TEXT_LENGTH ? reject() : false;
      const array = read(ARRAY);
      if (array) return isArrayConstant(array[1]) ? false : reject();
      if (take('(')) return parenthesized(depth);
      const number = read(NUMBER);
      if (number) return Number(number[0]) <= MAX_NUMBER ? false : reject();
      const error = read(ERROR);
      if (error) return error[0] === '#REF!';
      const name = read(NAME)?.[0].toUpperCase();
      if (!name || isRowColumnName(name)) return reject();
      const before = pos;
      skipSpace();
      if (take('(')) return call(name, depth + 1);
      pos = before;
      return name !== 'TRUE' && name !== 'FALSE';
    }

    // Кома в дужках без функції об'єднує посилання; між іншими значеннями вона неприпустима.
    function parenthesized(depth) {
      let isReference = expression(depth);
      while (take(',')) {
        if (!expression(depth) || !isReference) reject();
        isReference = true;
      }
      return take(')') ? isReference : reject();
    }

    function call(name, depth) {
      if (depth > MAX_FUNCTION_NESTING) reject();
      const [min = 0, max = MANY, needsReference, step = 1] = EXCEL_SIGNATURES[name] || [];
      let count = 0;
      skipSpace();
      if (!take(')')) {
        do {
          skipSpace();
          const isEmpty = source[pos] === ',' || source[pos] === ')';
          const isReference = !isEmpty && expression(depth);
          if (needsReference?.(count) && !isReference) reject();
          count += 1;
        } while (take(','));
        if (!take(')')) reject();
      }
      if (count === 1 && DEFAULT_SECOND_ARGUMENT[name]) {
        insertions.push({ at: pos - 1, text: `,${DEFAULT_SECOND_ARGUMENT[name]}` });
        count = 2;
      }
      if (count < min || count > max || (count - min) % step !== 0) reject();
      return !EXCEL_SIGNATURES[name] || REFERENCE_RESULTS.has(name);
    }

    expression(0);
    if (pos < source.length) reject();
    return insertions;
  }

  // У файлі аргументи завжди розділяє кома, дріб записано з крапкою, а «не дорівнює» — це <>.
  // Назви аркушів у лапках і масиви {1;2} не змінюємо.
  function toFileSyntax(formula) {
    return window.TablesFormulaParser.withDecimalPoints(String(formula)).split(/("[^"]*"|'[^']*'|\{[^}]*\})/)
      .map((part, i) => (i % 2 ? part : part.replace(/;/g, ',').replace(/!=/g, '<>'))).join('');
  }

  // Формула для файлу або null, якщо Excel її не прийме.
  function toFileFormula(formula) {
    let source = toFileSyntax(fromFileFormula(formula));
    try {
      for (const { at, text } of checkFileFormula(source).sort((a, b) => b.at - a.at)) source = source.slice(0, at) + text + source.slice(at);
    } catch { return null; }
    return source.split(/("[^"]*"|'[^']*')/).map((part, i) => (i % 2 ? part
      : part.replace(XLFN_FUNCTIONS, (m, before, name) => `${before}_xlfn.${name.toUpperCase()}`))).join('');
  }

  function fromFileFormula(formula) {
    // Знімаємо лише ті префікси, які зможемо відновити під час експорту.
    return String(formula).split(/("[^"]*"|'[^']*')/).map((part, i) => (i % 2 ? part
      : part.replace(XLFN_FUNCTIONS, '$1$2'))).join('');
  }

  window.TablesXlsxFormula = { toFileFormula, fromFileFormula };
})();
