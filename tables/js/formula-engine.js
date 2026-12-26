'use strict';

// ---- AST evaluator + public evaluateFormula ----

// Приведення до числа для арифметики. Як у Excel: порожня клітинка — 0, а текст, зокрема
// порожній "", — #VALUE!.
function toFormulaNumber(v) {
  if (v === null || v === undefined) return 0;
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) throw formulaError(FORMULA_ERRORS.NUM);
    return v;
  }
  if (typeof v === 'boolean') return v ? 1 : 0;
  const num = textToNumber(String(v).trim());
  if (!Number.isFinite(num)) throw formulaError(FORMULA_ERRORS.VALUE);
  return num;
}

// Умова: текст, навіть «5», — #VALUE!, крім слів TRUE і FALSE.
function isFormulaTruthy(v) {
  if (typeof v !== 'string') return toFormulaNumber(v) !== 0;
  if (!LOGICAL_TEXT_RE.test(v)) throw formulaError(FORMULA_ERRORS.VALUE);
  return v.toUpperCase() === 'TRUE';
}

// Порівняння за правилами Excel: текст — без урахування регістру; будь-який текст більший за
// будь-яке число («5» не дорівнює 5); порожня клітинка дорівнює і 0, і порожньому тексту.
function compareValues(left, right, op) {
  const a = left ?? (typeof right === 'string' ? '' : 0);
  const b = right ?? (typeof left === 'string' ? '' : 0);
  const isText = [typeof a === 'string', typeof b === 'string'];
  if (isText[0] !== isText[1]) return orderMatches(isText[0] ? 1 : -1, op);
  if (isText[0]) return orderMatches(compareTexts(a, b), op);
  // Excel порівнює 15 значущих цифр: 0,1+0,2 дорівнює 0,3.
  return orderMatches(Math.sign(clean15(a) - clean15(b)), op);
}

// Вираз, який у Excel дає логічне значення: TRUE, 5>3, AND(…). Клітинка зі словом TRUE (так
// відкриваються логічні значення з XLSX) має йому дорівнювати.
function isLogicalNode(node) {
  if (node.type === 'binary') return COMPARISON_OPERATORS.has(node.op);
  if (node.type === 'name') return node.name === 'TRUE' || node.name === 'FALSE';
  return node.type === 'call' && (EXCEL_BOOLEAN_FUNCTIONS.has(node.name) || /^(?:IS[A-Z]+|EXACT|TRUE|FALSE)$/.test(node.name));
}

function comparisonOperand(node, other) {
  const value = evalScalar(node);
  return typeof value === 'string' && LOGICAL_TEXT_RE.test(value) && isLogicalNode(other) ? Number(isFormulaTruthy(value)) : value;
}

// Книга, яку зараз експортують у XLSX: міжаркушеві посилання беремо з неї, а не з живої сітки.
let exportWorkbookSheets = null;
let exportWorkbookNames = null;
// Пам'ять експорту: аркуш → { адреса: результат }. Книга в цей час не змінюється,
// а без пам'яті довгі ланцюжки формул рахувалися б заново на кожному рівні перевірки.
let exportMemory = null;
// Експорт викликає рушій для кожної клітинки, тож пам'ять спільна для всіх викликів з тією самою
// книгою підряд. Щойно керування повернеться браузеру, вона зникає: далі книгу могли змінити.
let sharedExportMemory = null;

function exportMemoryFor(workbookSheets, names) {
  if (sharedExportMemory?.sheets !== workbookSheets || sharedExportMemory.names !== names) {
    const shared = { sheets: workbookSheets, names, memory: new Map() };
    sharedExportMemory = shared;
    Promise.resolve().then(() => { if (sharedExportMemory === shared) sharedExportMemory = null; });
  }
  return sharedExportMemory.memory;
}

function rememberForExport(kind, data, key, compute) {
  if (!exportMemory) return compute();
  let memory = exportMemory.get(data);
  if (!memory) exportMemory.set(data, memory = { value: new Map(), exact: new Map(), boolean: new Map() });
  if (memory[kind].has(key)) return memory[kind].get(key);
  const result = compute();
  memory[kind].set(key, result);
  return result;
}

function namedRangesForEvaluation() {
  return exportWorkbookSheets ? (exportWorkbookNames || []) : workbookNames;
}

function resolveNameNode(node) {
  return resolveNamedRangeNode(node.name, namedRangesForEvaluation());
}

// Контекст аркуша для міжаркушевого посилання (активний → живі глобали + його межі).
function resolveSheetContext(name) {
  if (exportWorkbookSheets) {
    const key = String(name || '').trim().toLowerCase();
    const exported = exportWorkbookSheets.find(s => String(s.name).trim().toLowerCase() === key);
    if (!exported) throw formulaError(FORMULA_ERRORS.REF);
    return { data: exported.cellData || {}, rows: exported.rows, cols: exported.cols, styles: exported.cellStyles, hiddenRows: exported.hiddenRows };
  }
  const sh = findSheetByName(name);
  if (!sh) throw formulaError(FORMULA_ERRORS.REF);
  if (sh === sheets[activeSheet]) return { data: cellData, rows: ROWS, cols: COL_COUNT, hiddenRows };
  return { data: sh.cellData, rows: sh.rows, cols: sh.cols, hiddenRows: sh.hiddenRows };
}

// Клітинка, формулу якої зараз рахують ({ col, row }): потрібна для ROW() і COLUMN() без аргументів.
let formulaOrigin = null;

// Розв'язує ім'я, IF, INDEX, OFFSET, INDIRECT і CHOOSE у вузол, який уже можна читати: посилання, діапазон
// або звичайний вираз.
function derefNode(node) {
  let current = node;
  for (let step = 0; step < MAX_CALC_DEPTH; step++) {
    if (current.type === 'name' && current.name !== 'TRUE' && current.name !== 'FALSE') current = resolveNameNode(current);
    else if (current.type === 'call' && Object.prototype.hasOwnProperty.call(REFERENCE_FUNCTIONS, current.name)) {
      current = REFERENCE_FUNCTIONS[current.name](current.args, FORMULA_CTX);
    } else return current;
  }
  throw formulaError(FORMULA_ERRORS.VALUE);
}

function collectSubtotalValues(node, skipErrors, skipHidden) {
  const start = node.type === 'range' ? node.start : node;
  const end = node.type === 'range' ? node.end : node;
  if (start.sheet) pushEvalContext(resolveSheetContext(start.sheet));
  try { return subtotalRangeValues(start.col, start.row, end.col, end.row, skipErrors, skipHidden); }
  finally { if (start.sheet) popEvalContext(); }
}

// Степінь за правилами Excel: 0^0 і корінь із від'ємного — #NUM!, 0 у від'ємному степені — #DIV/0!.
function excelPower(base, exponent) {
  if (base === 0 && exponent === 0) throw formulaError(FORMULA_ERRORS.NUM);
  if (base === 0 && exponent < 0) throw formulaError(FORMULA_ERRORS.DIV0);
  if (base < 0 && Math.abs(exponent) >= 2 ** 53) throw formulaError(FORMULA_ERRORS.NUM); // парність уже невідома
  // Непарний корінь із від'ємного числа Excel рахує: (-8)^(1/3) = -2, але (-8)^(2/3) — #NUM!.
  const root = 1 / exponent;
  const isOddRoot = base < 0 && !Number.isInteger(exponent) && Math.abs(root - Math.round(root)) < 1e-12 * Math.abs(root)
    && Math.abs(Math.round(root) % 2) === 1;
  const out = isOddRoot ? -Math.pow(-base, exponent) : Math.pow(base, exponent);
  if (!Number.isFinite(out)) throw formulaError(FORMULA_ERRORS.NUM);
  return out;
}

function getCellValueForRef(node) {
  if (node.sheet) {
    pushEvalContext(resolveSheetContext(node.sheet));
    try { return getCellValueByIndex(node.col, node.row); }
    finally { popEvalContext(); }
  }
  return getCellValueByIndex(node.col, node.row);
}

function evalScalar(node) {
  switch (node.type) {
    case 'num': return node.value;
    case 'empty': return null;
    case 'str': return node.value;
    case 'err': throw formulaError(node.value);
    case 'ref': return getCellValueForRef(node);
    case 'range': throw formulaError(FORMULA_ERRORS.VALUE); // діапазон не можна як скаляр
    case 'name':
      // Літерали TRUE/FALSE (у ПЛЮС логічні значення — числа 1/0).
      if (node.name === 'TRUE') return 1;
      if (node.name === 'FALSE') return 0;
      return evalScalar(resolveNameNode(node));
    case 'unary': {
      if (node.op === '%post') return toFormulaNumber(evalScalar(node.operand)) / 100;
      if (node.op === '+') return evalScalar(node.operand); // «+» нічого не змінює, навіть у тексту
      return -toFormulaNumber(evalScalar(node.operand)) + 0;
    }
    case 'binary': return evalBinary(node);
    case 'call': return dispatchFunction(node);
    default: throw formulaError(FORMULA_ERRORS.VALUE);
  }
}

// top — остання дія формули: Excel лише тоді зводить до нуля залишок двійкового віднімання
// (0,1+0,2-0,3 = 0), а в дужках — ні. Справжні малі числа (заряд електрона) залишаються собою.
function evalBinary(node, top = false) {
  const op = node.op;
  if (op === '&') return toText(evalScalar(node.left)) + toText(evalScalar(node.right));
  if (op === '^') {
    const base = toFormulaNumber(evalScalar(node.left));
    return excelPower(base, toFormulaNumber(evalScalar(node.right)));
  }
  if (op === '+' || op === '-' || op === '*' || op === '/') {
    const a = toFormulaNumber(evalScalar(node.left));
    const b = toFormulaNumber(evalScalar(node.right));
    if (op === '+' || op === '-') {
      const term = op === '+' ? b : -b;
      return top ? addLikeExcel(a, term) : a + term;
    }
    if (op === '*') return a * b;
    if (b === 0) throw formulaError(FORMULA_ERRORS.DIV0);
    return a / b;
  }
  return compareValues(comparisonOperand(node.left, node.right), comparisonOperand(node.right, node.left), op) ? 1 : 0;
}

function collectValues(argNodes) {
  const out = [];
  for (const argNode of argNodes) {
    const node = derefNode(argNode);
    if (node.type === 'range') {
      const sheetName = node.start.sheet;
      let pushed = false;
      if (sheetName) { pushEvalContext(resolveSheetContext(sheetName)); pushed = true; }
      try {
        const vals = rangeToValues(node.start.col, node.start.row, node.end.col, node.end.row);
        for (const v of vals) out.push(v);
      } finally {
        if (pushed) popEvalContext();
      }
    } else {
      out.push(evalScalar(node));
    }
  }
  return out;
}

// Значення клітинки або { error: код }. Цикл помилкою не вважаємо: його не можна приховати.
function cellValueOrError(col, row) {
  const depth = calcDepth;
  try { return getCellValueByIndex(col, row); } catch (error) {
    if (!isFormulaErrorCode(error?.message) || error.message === FORMULA_ERRORS.CIRC) throw error;
    calcDepth = depth;
    return { error: error.message };
  }
}

// Діапазон (або одна клітинка/значення) як двовимірна матриця [рядок][стовпець].
function collectMatrix(argNode, keepErrors = false) {
  const node = derefNode(argNode);
  if (node.type !== 'range' && !(keepErrors && node.type === 'ref')) return [[evalScalar(node)]];
  const start = node.start || node;
  const end = node.end || node;
  const read = keepErrors ? cellValueOrError : getCellValueByIndex;
  const sheetName = start.sheet;
  if (sheetName) pushEvalContext(resolveSheetContext(sheetName));
  try {
    const cMin = Math.min(start.col, end.col);
    const cMax = Math.max(start.col, end.col);
    const rMin = Math.min(start.row, end.row);
    const rMax = Math.max(start.row, end.row);
    const out = [];
    for (let r = rMin; r <= rMax; r++) {
      const line = [];
      for (let c = cMin; c <= cMax; c++) line.push(read(c, r));
      out.push(line);
    }
    return out;
  } finally {
    if (sheetName) popEvalContext();
  }
}

const FORMULA_CTX = {
  evalScalar,
  matrix: collectMatrix,
  toNumber: toFormulaNumber,
  isTruthy: isFormulaTruthy,
  num: node => toFormulaNumber(evalScalar(node)),
  collectValues,
  deref: derefNode,
  origin: () => formulaOrigin,
  subtotalValues: collectSubtotalValues
};

function dispatchFunction(node) {
  const fn = FORMULA_FUNCTIONS[node.name];
  if (typeof fn !== 'function') throw formulaError(FORMULA_ERRORS.NAME);
  return fn(node.args, FORMULA_CTX);
}

// precise — для проміжних клітинок і кешу XLSX: повна точність, як у Excel. Інакше 10 знаків
// після коми для показу; з ними час 10:20, помножений на 1440, давав би 620,000000064.
function normalizeFormulaResult(res, precise = false) {
  if (res === null || res === undefined) return 0;
  if (typeof res === 'boolean') return res ? 1 : 0;
  if (typeof res === 'number') {
    if (!Number.isFinite(res)) throw formulaError(FORMULA_ERRORS.NUM);
    if (Math.abs(res) < 2.2250738585072014e-308) return 0; // денормалізовані числа Excel зводить до нуля
    if (precise) return res;
    // 10 знаків після коми стерли б малі числа (6,67E-11), тож для них лічимо значущі цифри.
    if (Math.abs(res) < 1e-4) return Number(res.toPrecision(10));
    return Number.isInteger(res) ? res : parseFloat(Number(res).toFixed(10).replace(/\.?0+$/, ''));
  }
  return res; // рядок
}

// origin — { col, row } клітинки з формулою.
function evaluateFormula(expr, origin = null, precise = false) {
  const previousOrigin = formulaOrigin;
  formulaOrigin = origin;
  calcDepth++;
  if (calcDepth > MAX_CALC_DEPTH) {
    calcDepth = 0;
    formulaOrigin = previousOrigin;
    throw formulaError(FORMULA_ERRORS.CIRC);
  }

  try {
    const src = String(expr || '').trim();
    if (src === '') { calcDepth--; return 0; }
    if (src.length > MAX_FORMULA_LEN) throw formulaError(FORMULA_ERRORS.VALUE);

    const ast = parseFormula(src);
    const out = normalizeFormulaResult(ast.type === 'binary' && !ast.inParens ? evalBinary(ast, true) : evalScalar(ast), precise);
    calcDepth--;
    return out;
  } catch (e) {
    calcDepth = 0;
    if (e && (e.isFormulaError || isFormulaErrorCode(e.message))) throw e;
    throw formulaError(FORMULA_ERRORS.VALUE);
  } finally {
    formulaOrigin = previousOrigin;
  }
}

// ---- Кешовані значення для XLSX ----
// Кеш пишемо лише тоді, коли Excel гарантовано отримає той самий результат того самого
// типу. Функції поза цим набором (AVG, POW, CEIL, пошук, текст, TEXT) або відсутні в Excel, або
// залежать від мови системи чи не перевірені.
const EXCEL_EXACT_FUNCTIONS = new Set(['SUM', 'MAX', 'MIN', 'COUNT', 'COUNTA', 'AVERAGE', 'MEDIAN', 'PRODUCT', 'SUMPRODUCT', 'ABS', 'SIGN', 'INT', 'TRUNC',
  'ROUND', 'ROUNDUP', 'ROUNDDOWN', 'FLOOR', 'CEILING', 'MOD', 'SQRT', 'POWER', 'PI', 'EXP', 'LN', 'LOG', 'LOG10', 'DATE', 'TODAY', 'NOW', 'AND', 'OR', 'NOT', 'IF',
  'PV', 'FV', 'PMT', 'LARGE', 'SMALL', 'RANK', 'RANK.EQ', 'COUNTBLANK',
  'COUNTIF', 'SUMIF', 'AVERAGEIF', 'COUNTIFS', 'SUMIFS', 'AVERAGEIFS', 'MAXIFS', 'MINIFS']);
// Функції, які беруть діапазон у будь-якому аргументі.
const EXCEL_RANGE_FUNCTIONS = new Set(['SUM', 'MAX', 'MIN', 'COUNT', 'COUNTA', 'AVERAGE', 'MEDIAN', 'PRODUCT', 'SUMPRODUCT', 'AND', 'OR']);
// Аргумент, який має бути посиланням.
const EXCEL_REFERENCE_ARGUMENT = { COUNTIF: 0, SUMIF: 0, AVERAGEIF: 0, COUNTIFS: 0, SUMIFS: 0, AVERAGEIFS: 0, MAXIFS: 0, MINIFS: 0, COUNTBLANK: 0, RANK: 1, 'RANK.EQ': 1 };
// Номер першого критерію; далі критерії йдуть через один.
const EXCEL_CRITERIA_FUNCTIONS = { COUNTIF: 1, SUMIF: 1, AVERAGEIF: 1, COUNTIFS: 1, SUMIFS: 2, AVERAGEIFS: 2, MAXIFS: 2, MINIFS: 2 };
const EXCEL_BOOLEAN_FUNCTIONS = new Set(['AND', 'OR', 'NOT', 'ISEVEN', 'ISODD']);
const EXCEL_LOGICAL_CONSUMERS = new Set(['AND', 'OR', 'NOT', 'IF']);
const EXCEL_DATE_FUNCTIONS = new Set(['HOUR', 'MINUTE', 'SECOND', 'EDATE', 'EOMONTH', 'DAYS', 'WEEKNUM', 'NETWORKDAYS']);
const ISO_DATE_TEXT_RE = /^\d{4}-\d{2}-\d{2}(?:[ T]|$)/;
const COMPARISON_OPERATORS = new Set(['=', '<>', '<', '>', '<=', '>=']);
const EXCEL_ERROR_VALUES = new Set([FORMULA_ERRORS.DIV0, FORMULA_ERRORS.REF, FORMULA_ERRORS.NAME, FORMULA_ERRORS.VALUE, FORMULA_ERRORS.NUM, FORMULA_ERRORS.NA]);
const EXACT_CHECK_MAX_DEPTH = 40;
const EXACT_CHECK_MAX_RANGE_CELLS = 10000;
// «1,5» і «1 234,5» ПЛЮС читає як число, а в XLSX вони йдуть текстом.
const COMMA_DECIMAL_RE = /^\s*-?\d+,\d+\s*$/;
// Текст, рівність якого не залежить від мови системи.
const PLAIN_TEXT_RE = /^[A-Za-zА-Яа-яІіЇїЄєҐґ0-9 ]*$/;
// Критерій без дробів, дат, відсотків і слів, які Excel читає за мовою системи.
const PLAIN_CRITERION_RE = /^(?:(?:>=|<=|<>|>|<|=)?-?\d{1,15}|(?:<>|=)?[A-Za-zА-Яа-яІіЇїЄєҐґ *?]*)$/;
const LOGICAL_CRITERION_RE = /^(?:<>|=)?\s*(?:TRUE|FALSE|ІСТИНА|ХИБНІСТЬ|ИСТИНА|ЛОЖЬ)\s*$/i;

function cellIsExcelExact(ctx, col, row, depth) {
  if (col < 0 || col >= ctx.cols || row < 1 || row > ctx.rows) return true;
  const id = indexToCol(col) + row;
  const raw = ctx.data[id];
  if (raw === undefined || raw === null || String(raw) === '') return true;
  const text = String(raw);
  if (/^-?\d+(?:\.\d+)?$/.test(text) && !ctx.styles?.[id]) return true;
  // «0x10» у ПЛЮС — текст, але XLSX-експорт пише його числом 16.
  if (Number.isFinite(Number(normalizeNumberText(text))) && !Number.isFinite(textToNumber(text)) && text.trim() !== '') return false;
  if (COMMA_DECIMAL_RE.test(text) || isGroupedNumberText(text)) return false;
  // Дата-текст із форматом дати стає в XLSX числом, а число з текстовим форматом — текстом.
  if (ISO_DATE_TEXT_RE.test(text) || /(?:^|\s)style-nf-text(?:\s|$)/.test(ctx.styles?.[id] || '')) return false;
  if (!text.startsWith('=')) return true;
  if (depth > EXACT_CHECK_MAX_DEPTH) return false;
  return rememberForExport('exact', ctx.data, `${col},${row}`, () => {
    let ast;
    try { ast = parseFormula(text.substring(1).trim()); } catch { return false; }
    pushEvalContext(ctx);
    try { return isExcelExactNode(ast, depth + 1); } finally { popEvalContext(); }
  });
}

function contextForSheet(sheetName) {
  if (!sheetName) return currentEvalContext();
  try { return resolveSheetContext(sheetName); } catch { return null; }
}

// Формула дає логічне значення? У ПЛЮС це число 1 або 0, а Excel не рахує TRUE у діапазоні.
function yieldsBoolean(ast, depth = 0) {
  if (depth > EXACT_CHECK_MAX_DEPTH) return true;
  if (isLogicalNode(ast)) return true;
  if (ast.type === 'unary') return ast.op === '+' && yieldsBoolean(ast.operand, depth + 1);
  if (ast.type === 'ref' || ast.type === 'range') return touchesBooleanCell(ast, depth + 1);
  if (ast.type === 'name') {
    try { return yieldsBoolean(resolveNameNode(ast), depth + 1); } catch { return false; }
  }
  if (ast.type !== 'call') return false;
  // Функції, які повертають один зі своїх аргументів або значення клітинки.
  if (/^(?:IF|CHOOSE|IFERROR|IFNA|INDEX|OFFSET|INDIRECT|VLOOKUP|HLOOKUP|HYPERLINK)$/.test(ast.name)) {
    if (Object.prototype.hasOwnProperty.call(REFERENCE_FUNCTIONS, ast.name)) {
      try { return yieldsBoolean(derefNode(ast), depth + 1); } catch { return false; }
    }
    return ast.args.some(arg => yieldsBoolean(arg, depth + 1));
  }
  return false;
}

// Діапазон, ім'я діапазону або IF, INDEX, OFFSET, INDIRECT чи CHOOSE, що дали діапазон. Там, де
// потрібне одне значення, ПЛЮС дає #VALUE!, а Excel рахує масив.
function isRangeValue(node) {
  if (isLogicalNode(node)) return false;
  try { return derefNode(node).type === 'range'; } catch { return false; }
}

function touchesBooleanCell(node, depth = 0) {
  let target = node;
  try { target = derefNode(node); } catch { return false; }
  if (target.type !== 'ref' && target.type !== 'range') return yieldsBoolean(target, depth + 1);
  const start = target.start || target;
  const end = target.end || target;
  const ctx = contextForSheet(start.sheet);
  if (!ctx) return false;
  const [cMin, cMax] = [Math.min(start.col, end.col), Math.min(ctx.cols - 1, Math.max(start.col, end.col))];
  const [rMin, rMax] = [Math.min(start.row, end.row), Math.min(ctx.rows, Math.max(start.row, end.row))];
  return rememberForExport('boolean', ctx.data, `${cMin},${rMin}:${cMax},${rMax}`, () => {
    for (let c = cMin; c <= cMax; c++) {
      const column = indexToCol(c);
      for (let r = rMin; r <= rMax; r++) {
        const raw = String(ctx.data[column + r] ?? '');
        if (!raw.startsWith('=')) continue;
        const isBoolean = rememberForExport('boolean', ctx.data, `${c},${r}`, () => {
          pushEvalContext(ctx);
          try { return yieldsBoolean(parseFormula(raw.slice(1).trim()), depth + 1); } catch { return true; } finally { popEvalContext(); }
        });
        if (isBoolean) return true;
      }
    }
    return false;
  });
}

// Чи збігається виклик функції пакета Б2 з Excel. Аргументи вже перевірено.
function isExactPackageCall(node, depth) {
  const [min, max] = FORMULA_ARITY[node.name];
  if (node.args.length < min || node.args.length > max) return false;
  // Без аргументу потрібна адреса клітинки, якої експорт не знає.
  if ((node.name === 'ROW' || node.name === 'COLUMN') && !node.args.length) return false;
  // #VALUE! у ПЛЮС буває й там, де Excel бере першу клітинку діапазону: такий кеш не пишемо.
  if (!Object.prototype.hasOwnProperty.call(REFERENCE_FUNCTIONS, node.name)) {
    try { evalScalar(node); } catch (error) { if (error?.message === FORMULA_ERRORS.VALUE) return false; }
  }
  const scalar = {};
  try { scalar.value = evalScalar(node.args[0]); } catch { /* діапазон або помилка */ }
  if (node.name === 'CHAR' || node.name === 'CODE') {
    // За межами ASCII результат залежить від мови Windows.
    const { value } = scalar;
    const code = node.name === 'CHAR' ? Number(value) : toText(value).charCodeAt(0);
    return code >= 1 && code < 128;
  }
  if (node.name === 'INDIRECT' && node.args.length > 1) return false;
  if (Object.prototype.hasOwnProperty.call(REFERENCE_FUNCTIONS, node.name)) {
    let target;
    try { target = derefNode(node); } catch { return false; }
    if (touchesBooleanCell(target)) return false;
    return isExcelExactNode(target, depth + 1);
  }
  // Єдина порожня клітинка дає в Excel #VALUE!.
  if ((node.name === 'GCD' || node.name === 'LCM') && scalar.value === null) return false;
  if (node.name === 'HYPERLINK') return node.args.length > 1 || typeof scalar.value === 'string';
  // Числа, записані в лапках, Excel читає за мовою системи; пропущені аргументи — не завжди як 0.
  if (node.args.some(arg => arg.type === 'str' || arg.type === 'empty')) return false;
  // Ставку 0 Excel знаходить наближено (-1,96E-10), ПЛЮС — точно.
  if (node.name === 'RATE' || node.name === 'IRR') {
    try { if (evalScalar(node) === 0) return false; } catch { /* помилка збігається з Excel */ }
  }
  // Нумерація днів до 01.03.1900 в Excel особлива.
  if (['EDATE', 'EOMONTH', 'WEEKNUM'].includes(node.name) && scalar.value < 61) return false;
  if (EXCEL_DATE_FUNCTIONS.has(node.name)) {
    // Дату текстом Excel теж читає за мовою системи.
    try { if (collectValues(node.args).some(value => typeof value === 'string')) return false; } catch { return false; }
  }
  return true;
}

// Критерій COUNTIF та інших: число або текст, який Excel прочитає так само за будь-якої мови.
function isExactCriterion(node) {
  if (yieldsBoolean(node)) return false;
  try {
    const value = evalScalar(node);
    if (typeof value === 'string') return PLAIN_CRITERION_RE.test(value) && !LOGICAL_CRITERION_RE.test(value);
    return true;
  } catch { return false; }
}

// Чи збігається з Excel виклик функції поза пакетом Б2. Аргументи вже перевірено.
function isExactClassicCall(node) {
  const { name, args } = node;
  const [min, max, excelMin = min] = CLASSIC_ARITY[name];
  if (args.length < excelMin || args.length > max) return false;
  // Замість посилання Excel тут не приймає нічого.
  if (EXCEL_REFERENCE_ARGUMENT[name] !== undefined) {
    try { if (!isReferenceNode(derefNode(args[EXCEL_REFERENCE_ARGUMENT[name]]))) return false; } catch { return false; }
  }
  const firstCriterion = EXCEL_CRITERIA_FUNCTIONS[name];
  const takesRange = i => EXCEL_RANGE_FUNCTIONS.has(name) || EXCEL_REFERENCE_ARGUMENT[name] === i
    || firstCriterion !== undefined || ((name === 'LARGE' || name === 'SMALL') && i === 0);
  if (args.some((arg, i) => !takesRange(i) && isRangeValue(arg))) return false;
  const isCriterion = i => firstCriterion !== undefined && i >= firstCriterion && (i - firstCriterion) % 2 === 0;
  if (args.some((arg, i) => isCriterion(i) && !isExactCriterion(arg))) return false;
  if (EXCEL_LOGICAL_CONSUMERS.has(name)) {
    // Слово TRUE у клітинці для ПЛЮС — логічне значення, а в XLSX воно йде текстом.
    try {
      const conditions = name === 'IF' ? args.slice(0, 1) : args;
      return conditions.every(arg => collectValues([arg]).every(value => typeof value !== 'string' || !LOGICAL_TEXT_RE.test(value)));
    } catch { return conditionsFailAlike(args[0]); }
  }
  // Числа, записані в лапках, Excel читає за мовою системи.
  if (args.some((arg, i) => arg.type === 'str' && !isCriterion(i))) return false;
  // Текст, який дала формула в дужках (SUM(LEFT("5";1))), — так само.
  if (args.some((arg, i) => !isCriterion(i) && yieldsNumericText(arg))) return false;
  // Дні до 01.03.1900 Excel нумерує інакше, тож 1900-ті роки не кешуємо.
  if (name === 'DATE') {
    try { return evalScalar(args[0]) >= 1910 && evalScalar(node) > 60; } catch { return true; }
  }
  return true;
}

function yieldsNumericText(node) {
  // Арифметика й ці функції дають лише числа: рахувати їх зайвий раз не потрібно.
  if ((node.type === 'binary' && node.op !== '&') || (node.type === 'call' && node.name !== 'IF' && EXCEL_EXACT_FUNCTIONS.has(node.name))) return false;
  try {
    const target = derefNode(node);
    if (target.type === 'range') return false;
    const value = evalScalar(target);
    return typeof value === 'string' && /\d|\S*(?:TRUE|FALSE)/i.test(value);
  } catch { return false; }
}

// Помилка в умові: кешуємо її, лише якщо це не #VALUE! від тексту, який Excel міг би прочитати.
function conditionsFailAlike(node) {
  try { evalScalar(node); return true; } catch (error) { return error?.message !== FORMULA_ERRORS.VALUE; }
}

// Порівняння однакове за будь-якої мови системи? Рівність простого тексту — так, порядок — ні.
function isExactComparison(node) {
  if (yieldsBoolean(node.left) || yieldsBoolean(node.right)) return false;
  let sides;
  try { sides = [node.left, node.right].map(side => evalScalar(side)); } catch { return true; }
  if (sides.filter(value => typeof value === 'string').length < 2) return true;
  return (node.op === '=' || node.op === '<>') && sides.every(value => PLAIN_TEXT_RE.test(value));
}

function isExcelExactNode(node, depth = 0) {
  if (depth > EXACT_CHECK_MAX_DEPTH) return false;
  switch (node.type) {
    case 'num':
      return node.value < 1e307 && !node.extraDigits;
    case 'empty':
    case 'str':
    case 'err':
      return true;
    case 'ref': {
      const ctx = contextForSheet(node.sheet);
      return !ctx || cellIsExcelExact(ctx, node.col, node.row, depth);
    }
    case 'range': {
      const ctx = contextForSheet(node.start.sheet);
      if (!ctx) return true;
      const cMin = Math.min(node.start.col, node.end.col);
      const cMax = Math.max(node.start.col, node.end.col);
      const rMin = Math.min(node.start.row, node.end.row);
      const rMax = Math.max(node.start.row, node.end.row);
      if ((cMax - cMin + 1) * (rMax - rMin + 1) > EXACT_CHECK_MAX_RANGE_CELLS) return false;
      return rememberForExport('exact', ctx.data, `${cMin},${rMin}:${cMax},${rMax}`, () => {
        for (let c = cMin; c <= cMax; c++) {
          for (let r = rMin; r <= rMax; r++) {
            if (!cellIsExcelExact(ctx, c, r, depth)) return false;
          }
        }
        return true;
      });
    }
    case 'name': {
      // TRUE/FALSE у ПЛЮС — числа, а в Excel — логічні значення: кеш не пишемо.
      if (node.name === 'TRUE' || node.name === 'FALSE') return false;
      // Невідоме ім'я Excel теж показує як #NAME?. Зламане (#REF!) у XLSX не потрапляє,
      // тож Excel покаже #NAME? — такий результат не кешуємо.
      let resolved;
      try { resolved = resolveNameNode(node); } catch (error) { return error?.message === FORMULA_ERRORS.NAME; }
      return isExcelExactNode(resolved, depth + 1);
    }
    case 'unary':
      return !isRangeValue(node.operand) && isExcelExactNode(node.operand, depth + 1) && !yieldsNumericText(node.operand);
    case 'binary': {
      if (isRangeValue(node.left) || isRangeValue(node.right)) return false;
      if (!isExcelExactNode(node.left, depth + 1) || !isExcelExactNode(node.right, depth + 1)) return false;
      if (node.op === '&') {
        // Дроби Excel пише з десятковим знаком системи, а логічні — словами.
        if (touchesBooleanCell(node.left) || touchesBooleanCell(node.right)) return false;
        try {
          return [node.left, node.right].every((side) => {
            const value = evalScalar(side);
            return typeof value !== 'number' || (Number.isInteger(value) && Math.abs(value) < 1e10);
          });
        } catch { return false; }
      }
      if (COMPARISON_OPERATORS.has(node.op)) return isExactComparison(node);
      return ![node.left, node.right].some(yieldsNumericText);
    }
    case 'call': {
      const isPackageCall = Object.prototype.hasOwnProperty.call(FORMULA_ARITY, node.name);
      if (!isPackageCall && !EXCEL_EXACT_FUNCTIONS.has(node.name)) return false;
      if (!node.args.every(arg => isExcelExactNode(arg, depth + 1))) return false;
      if (!EXCEL_LOGICAL_CONSUMERS.has(node.name) && node.args.some(touchesBooleanCell)) return false;
      if (isPackageCall) return isExactPackageCall(node, depth);
      return isExactClassicCall(node);
    }
    default:
      return false;
  }
}

// Результат формули для кешу XLSX: { kind: number|boolean|string|error|unknown, value }.
// «unknown» означає, що кеш не пишемо взагалі, а не підставляємо 0.
function evaluateFormulaForExport(expr, workbookSheets, sheetIndex, workbookNamedRanges = []) {
  const sheet = workbookSheets?.[sheetIndex];
  if (!sheet) return { kind: 'unknown' };
  const previousSheets = exportWorkbookSheets;
  const previousNames = exportWorkbookNames;
  exportWorkbookSheets = workbookSheets;
  exportMemory = exportMemoryFor(workbookSheets, workbookNamedRanges);
  exportWorkbookNames = Array.isArray(workbookNamedRanges) ? workbookNamedRanges : [];
  pushEvalContext({ data: sheet.cellData || {}, rows: sheet.rows, cols: sheet.cols, styles: sheet.cellStyles, hiddenRows: sheet.hiddenRows });
  try {
    const src = String(expr || '').trim();
    let ast;
    try { ast = parseFormula(src); } catch { return { kind: 'unknown' }; }
    if (isRangeValue(ast) || !isExcelExactNode(ast)) return { kind: 'unknown' };
    let value;
    try {
      calcDepth = 0;
      value = evaluateFormula(src, null, true);
    } catch (error) {
      const code = error?.message;
      return EXCEL_ERROR_VALUES.has(code) ? { kind: 'error', value: code } : { kind: 'unknown' };
    }
    // Керівні символи (CHAR(1)) в XML заборонені: з ними Excel не відкрив би книгу.
    if (typeof value === 'string') return /[\u0000-\u001f]/.test(value) ? { kind: 'unknown' } : { kind: 'string', value };
    if (typeof value !== 'number' || !Number.isFinite(value)) return { kind: 'unknown' };
    const isBoolean = (ast.type === 'binary' && COMPARISON_OPERATORS.has(ast.op))
      || (ast.type === 'call' && EXCEL_BOOLEAN_FUNCTIONS.has(ast.name));
    // TRUE з іншої клітинки чи з гілки IF для Excel — логічне значення, а не число 1.
    if (!isBoolean && yieldsBoolean(ast)) return { kind: 'unknown' };
    return isBoolean ? { kind: 'boolean', value: value ? 1 : 0 } : { kind: 'number', value };
  } finally {
    popEvalContext();
    exportWorkbookSheets = previousSheets;
    exportMemory = null;
    exportWorkbookNames = previousNames;
    calcDepth = 0;
  }
}

function evaluateHyperlinkAddress(node, origin) {
  const previousOrigin = formulaOrigin;
  formulaOrigin = origin;
  calcDepth = 1;
  try { return toText(evalScalar(node)); } finally { formulaOrigin = previousOrigin; calcDepth = 0; }
}

// HYPERLINK як формула клітинки: { address, safe }. Інакше — null.
function hyperlinkOfFormula(raw, origin = null) {
  if (!/^=\s*HYPERLINK\s*\(/i.test(String(raw ?? ''))) return null;
  try {
    const ast = parseFormula(String(raw).slice(1));
    if (ast.type !== 'call' || ast.name !== 'HYPERLINK' || !ast.args.length) return null;
    const address = evaluateHyperlinkAddress(ast.args[0], origin);
    return { address, safe: safeHyperlinkAddress(address) };
  } catch {
    return null;
  }
}

window.TablesFormulaEngine = { evaluateFormula, evaluateFormulaForExport, hyperlinkOfFormula };
