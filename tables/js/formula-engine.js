'use strict';

// ---- AST evaluator + public evaluateFormula ----

// Приведення до числа для арифметики: порожнє → 0, текст → #VALUE!.
function toFormulaNumber(v) {
  if (v === null || v === undefined) return 0;
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) throw formulaError(FORMULA_ERRORS.NUM);
    return v;
  }
  if (typeof v === 'boolean') return v ? 1 : 0;
  const s = String(v).trim();
  if (s === '') return 0;
  const num = Number(normalizeNumberText(s));
  if (!Number.isFinite(num)) throw formulaError(FORMULA_ERRORS.VALUE);
  return num;
}

// Як у Excel: порожня клітинка — 0, а порожній рядок "" — #VALUE!.
function toStrictNumber(v) {
  if (typeof v === 'string' && v.trim() === '') throw formulaError(FORMULA_ERRORS.VALUE);
  return toFormulaNumber(v);
}

// М'яке приведення для порівнянь: повертає число або null (якщо не число).
function toNumberOrNull(v) {
  if (v === null || v === undefined) return 0;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'boolean') return v ? 1 : 0;
  const s = String(v).trim();
  if (s === '') return 0;
  const num = Number(normalizeNumberText(s));
  return Number.isFinite(num) ? num : null;
}

function formulaToString(v) {
  return v === null || v === undefined ? '' : String(v);
}

function isFormulaTruthy(v) {
  return toFormulaNumber(v) !== 0;
}

function compareValues(left, right, op) {
  let a, b;
  const ln = toNumberOrNull(left);
  const rn = toNumberOrNull(right);
  // Excel порівнює 15 значущих цифр: 0,1+0,2 дорівнює 0,3.
  if (ln !== null && rn !== null) { a = Number(ln.toPrecision(15)); b = Number(rn.toPrecision(15)); }
  else { a = formulaToString(left); b = formulaToString(right); }

  switch (op) {
    case '=': return a === b;
    case '<>': return a !== b;
    case '<': return a < b;
    case '>': return a > b;
    case '<=': return a <= b;
    case '>=': return a >= b;
    default: return false;
  }
}

// Книга, яку зараз експортують у XLSX: міжаркушеві посилання беремо з неї, а не з живої сітки.
let exportWorkbookSheets = null;
let exportWorkbookNames = null;
// Пам'ять одного виклику експорту: аркуш → { адреса: результат }. Книга в цей час не змінюється,
// а без пам'яті довгі ланцюжки формул рахувалися б заново на кожному рівні перевірки.
let exportMemory = null;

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

// Розв'язує ім'я, OFFSET, INDIRECT і CHOOSE у вузол, який уже можна читати: посилання, діапазон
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
      const v = toFormulaNumber(evalScalar(node.operand));
      return node.op === '-' ? -v : v;
    }
    case 'binary': return evalBinary(node);
    case 'call': return dispatchFunction(node);
    default: throw formulaError(FORMULA_ERRORS.VALUE);
  }
}

// top — остання дія формули: Excel лише тоді зводить до нуля залишок двійкового віднімання
// (0,1+0,2-0,3 = 0). Справжні малі числа (заряд електрона) залишаються собою.
function evalBinary(node, top = false) {
  const op = node.op;
  if (op === '&') return toText(evalScalar(node.left)) + toText(evalScalar(node.right));
  if (op === '^') {
    const base = toStrictNumber(evalScalar(node.left));
    return excelPower(base, toStrictNumber(evalScalar(node.right)));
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
  return compareValues(evalScalar(node.left), evalScalar(node.right), op) ? 1 : 0;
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

// Діапазон (або одна клітинка/значення) як двовимірна матриця [рядок][стовпець].
function collectMatrix(argNode) {
  const node = derefNode(argNode);
  if (node.type !== 'range') return [[evalScalar(node)]];
  const sheetName = node.start.sheet;
  if (sheetName) pushEvalContext(resolveSheetContext(sheetName));
  try {
    const cMin = Math.min(node.start.col, node.end.col);
    const cMax = Math.max(node.start.col, node.end.col);
    const rMin = Math.min(node.start.row, node.end.row);
    const rMax = Math.max(node.start.row, node.end.row);
    const out = [];
    for (let r = rMin; r <= rMax; r++) {
      const line = [];
      for (let c = cMin; c <= cMax; c++) line.push(getCellValueByIndex(c, r));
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

// Функції пакета Б2 читають числа суворо (див. toStrictNumber).
const STRICT_FORMULA_CTX = { ...FORMULA_CTX, toNumber: toStrictNumber, num: node => toStrictNumber(evalScalar(node)) };

function dispatchFunction(node) {
  const fn = FORMULA_FUNCTIONS[node.name];
  if (typeof fn !== 'function') throw formulaError(FORMULA_ERRORS.NAME);
  return fn(node.args, FORMULA_CTX);
}

// precise — для проміжних клітинок і кешу XLSX: 15 значущих цифр, як у Excel. Інакше 10 знаків
// після коми для показу; з ними час 10:20, помножений на 1440, давав би 620,000000064.
function normalizeFormulaResult(res, precise = false) {
  if (res === null || res === undefined) return 0;
  if (typeof res === 'boolean') return res ? 1 : 0;
  if (typeof res === 'number') {
    if (!Number.isFinite(res)) throw formulaError(FORMULA_ERRORS.NUM);
    if (Math.abs(res) < 2.2250738585072014e-308) return 0; // денормалізовані числа Excel зводить до нуля
    if (precise) return Number(res.toPrecision(15));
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
    const out = normalizeFormulaResult(ast.type === 'binary' ? evalBinary(ast, true) : evalScalar(ast), precise);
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
// типу. Функції поза цим набором (AVG, POW, CEIL, ROUND, MOD, FLOOR/CEILING з одним
// аргументом, критерії *IF) у ПЛЮС рахуються інакше або відсутні в Excel.
const EXCEL_EXACT_FUNCTIONS = new Set(['SUM', 'MAX', 'MIN', 'COUNT', 'COUNTA', 'AVERAGE', 'MEDIAN', 'ABS', 'INT', 'SQRT', 'POWER', 'DATE', 'TODAY', 'NOW', 'AND', 'OR', 'NOT', 'IF', 'PV', 'FV', 'PMT']);
// PV/FV/PMT збігаються з Excel лише за 3–5 аргументів: іншу кількість Excel не приймає.
const EXCEL_FINANCE_FUNCTIONS = new Set(['PV', 'FV', 'PMT']);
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

function cellIsExcelExact(ctx, col, row, depth) {
  if (col < 0 || col >= ctx.cols || row < 1 || row > ctx.rows) return true;
  const id = indexToCol(col) + row;
  const raw = ctx.data[id];
  if (raw === undefined || raw === null || String(raw) === '') return true;
  const text = String(raw);
  if (/^-?\d+(?:\.\d+)?$/.test(text) && !ctx.styles?.[id]) return true;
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
function yieldsBoolean(ast) {
  if (ast.type === 'binary') return COMPARISON_OPERATORS.has(ast.op);
  if (ast.type === 'name') return ast.name === 'TRUE' || ast.name === 'FALSE';
  if (ast.type !== 'call') return false;
  return EXCEL_BOOLEAN_FUNCTIONS.has(ast.name) || /^(?:IS[A-Z]+|EXACT|TRUE|FALSE)$/.test(ast.name)
    || (['IF', 'CHOOSE', 'IFERROR', 'IFNA'].includes(ast.name) && ast.args.slice(ast.name === 'IF' || ast.name === 'CHOOSE' ? 1 : 0).some(yieldsBoolean));
}

// OFFSET, INDIRECT чи CHOOSE дали діапазон там, де потрібне одне значення.
function isComputedRange(node) {
  if (node.type !== 'call' || !Object.prototype.hasOwnProperty.call(REFERENCE_FUNCTIONS, node.name)) return false;
  try { return derefNode(node).type === 'range'; } catch { return false; }
}

function touchesBooleanCell(node) {
  let target = node;
  try { target = derefNode(node); } catch { return false; }
  if (target.type !== 'ref' && target.type !== 'range') return yieldsBoolean(target);
  const start = target.start || target;
  const end = target.end || target;
  const ctx = contextForSheet(start.sheet);
  if (!ctx) return false;
  for (let c = Math.min(start.col, end.col); c <= Math.min(ctx.cols - 1, Math.max(start.col, end.col)); c++) {
    for (let r = Math.min(start.row, end.row); r <= Math.min(ctx.rows, Math.max(start.row, end.row)); r++) {
      const raw = String(ctx.data[indexToCol(c) + r] ?? '');
      if (!raw.startsWith('=')) continue;
      const isBoolean = rememberForExport('boolean', ctx.data, `${c},${r}`, () => {
        try { return yieldsBoolean(parseFormula(raw.slice(1).trim())); } catch { return true; }
      });
      if (isBoolean) return true;
    }
  }
  return false;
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

function isExcelExactNode(node, depth = 0) {
  if (depth > EXACT_CHECK_MAX_DEPTH) return false;
  switch (node.type) {
    case 'num':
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
      for (let c = cMin; c <= cMax; c++) {
        for (let r = rMin; r <= rMax; r++) {
          if (!cellIsExcelExact(ctx, c, r, depth)) return false;
        }
      }
      return true;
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
      return !isComputedRange(node.operand) && isExcelExactNode(node.operand, depth + 1);
    case 'binary': {
      if (isComputedRange(node.left) || isComputedRange(node.right)) return false;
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
      if (!COMPARISON_OPERATORS.has(node.op)) return true;
      // ПЛЮС порівнює текст із урахуванням регістру, Excel — без; текстовий літерал Excel
      // вважає текстом навіть «12». Тож кешуємо лише порівняння двох чисел.
      if (node.left.type === 'str' || node.right.type === 'str') return false;
      try {
        return [node.left, node.right].every(side => typeof evalScalar(side) !== 'string');
      } catch {
        return false;
      }
    }
    case 'call': {
      const isPackageCall = Object.prototype.hasOwnProperty.call(FORMULA_ARITY, node.name);
      if (!isPackageCall && !EXCEL_EXACT_FUNCTIONS.has(node.name)) return false;
      if (node.name === 'IF' && node.args.length !== 3) return false;
      if (EXCEL_FINANCE_FUNCTIONS.has(node.name) && (node.args.length < 3 || node.args.length > 5)) return false;
      if (!node.args.every(arg => isExcelExactNode(arg, depth + 1))) return false;
      if (!EXCEL_LOGICAL_CONSUMERS.has(node.name) && node.args.some(touchesBooleanCell)) return false;
      if (isPackageCall) return isExactPackageCall(node, depth);
      if (node.name === 'AVERAGE' || node.name === 'MEDIAN') {
        // Без чисел ПЛЮС повертає 0, а Excel — #DIV/0! або #NUM!.
        try { return numericValues(node.args, FORMULA_CTX).length > 0; } catch { return false; }
      }
      return true;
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
  exportMemory = new Map();
  exportWorkbookNames = Array.isArray(workbookNamedRanges) ? workbookNamedRanges : [];
  pushEvalContext({ data: sheet.cellData || {}, rows: sheet.rows, cols: sheet.cols, styles: sheet.cellStyles, hiddenRows: sheet.hiddenRows });
  try {
    const src = String(expr || '').trim();
    let ast;
    try { ast = parseFormula(src); } catch { return { kind: 'unknown' }; }
    if (isComputedRange(ast) || !isExcelExactNode(ast)) return { kind: 'unknown' };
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
