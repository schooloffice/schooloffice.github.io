'use strict';

// ---- Resolving cell / range values for the AST evaluator ----
// Контекст обчислення: стек { data, rows, cols } для міжаркушевих посилань
// (кожен аркуш має власний розмір, тож межі беремо з контексту, а не з активного).
let __evalCtxStack = [];
function pushEvalContext(ctx) { __evalCtxStack.push(ctx); }
function popEvalContext() { __evalCtxStack.pop(); }
function currentEvalContext() {
  return __evalCtxStack.length
    ? __evalCtxStack[__evalCtxStack.length - 1]
    : { data: cellData, rows: ROWS, cols: COL_COUNT, hiddenRows };
}

// Число, записане текстом, або NaN. Лише десятковий запис: «0x10» і «0b11», які Number()
// прочитав би як 16 і 3, для Excel — звичайний текст.
function textToNumber(text) {
  const s = normalizeNumberText(text);
  return /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[Ee][+-]?\d+)?$/.test(s) ? Number(s) : NaN;
}

// Пам'ять обчислення: дані аркуша → { «стовпець,рядок»: { value } | { error } | CELL_IN_PROGRESS }.
// Діє, поки книга не змінюється: одну формулу, один перерахунок аркуша або один експорт.
let calcMemory = null;
const CELL_IN_PROGRESS = {};
// Клітинка, до якої не дійшли через глибину ланцюжка: її порахує окремим кроком calculateCell.
let deferredCell = null;
let isCalculatingCell = false;

function withCalcMemory(run) {
  if (calcMemory) return run();
  calcMemory = new Map();
  try { return run(); } finally { calcMemory = null; }
}

function runCell(cell) {
  const { cells, key, col, row, source, ctx } = cell;
  cells.set(key, CELL_IN_PROGRESS);
  let result;
  pushEvalContext(ctx);
  try {
    result = { value: evaluateFormula(source.substring(1), { col, row }, true) };
  } catch (error) {
    result = { error };
  } finally { popEvalContext(); }
  // Обчислення перервано (навіть якщо IFERROR сховав помилку) — результат ще не справжній.
  if (deferredCell) cells.delete(key);
  else cells.set(key, result);
}

// Рахує клітинку разом з усім ланцюжком, від якого вона залежить. Рекурсія йде не глибше за
// MAX_CALC_DEPTH: далеку клітинку рахуємо окремо, а потім повторюємо ту, що на неї чекала.
// Якщо клітинка знову чекає сама на себе, це справжній цикл.
function calculateCell(cell) {
  const waiting = [cell];
  const previousDepth = calcDepth;
  isCalculatingCell = true;
  try {
    while (waiting.length) {
      calcDepth = 0;
      const current = waiting[waiting.length - 1];
      if (!current.cells.has(current.key)) runCell(current);
      const next = deferredCell;
      deferredCell = null;
      if (!next) waiting.pop();
      else if (waiting.some(item => item.cells === next.cells && item.key === next.key)) next.cells.set(next.key, { error: formulaError(FORMULA_ERRORS.CIRC) });
      else waiting.push(next);
    }
  } finally {
    isCalculatingCell = false;
    deferredCell = null;
    calcDepth = previousDepth;
  }
}

function formulaCellValue(ctx, col, row, source) {
  return withCalcMemory(() => {
    if (deferredCell) throw formulaError(FORMULA_ERRORS.CIRC);
    let cells = calcMemory.get(ctx.data);
    if (!cells) calcMemory.set(ctx.data, cells = new Map());
    const cell = { cells, key: `${col},${row}`, col, row, source, ctx };
    if (!cells.has(cell.key)) {
      if (!isCalculatingCell) calculateCell(cell);
      else if (calcDepth >= MAX_CALC_DEPTH) deferredCell = cell;
      else runCell(cell);
      if (deferredCell) throw formulaError(FORMULA_ERRORS.CIRC);
    }
    const result = cells.get(cell.key);
    if (result === CELL_IN_PROGRESS) throw formulaError(FORMULA_ERRORS.CIRC);
    if (result.error) throw result.error;
    return result.value;
  });
}

// Повертає типізоване значення клітинки: number | string | null(порожня).
function getCellValueByIndex(col, row) {
  const ctx = currentEvalContext();
  if (col < 0 || col >= ctx.cols || row < 1 || row > ctx.rows) return null;

  const data = ctx.data;
  const key = indexToCol(col) + row;
  const raw = data[key];
  if (raw === undefined || raw === null || String(raw) === '') return null;

  const s = String(raw);
  if (s.startsWith('=')) {
    return formulaCellValue(ctx, col, row, s);
  }

  const number = textToNumber(s);
  return Number.isFinite(number) ? number : s;
}

// Значення діапазону для SUBTOTAL: без рядків, схованих фільтром, і без клітинок, де вже є
// SUBTOTAL (інакше проміжні підсумки порахувалися б двічі). skipHidden — коди 101–111: без рядків,
// прихованих вручну.
function subtotalRangeValues(startCol, startRow, endCol, endRow, skipErrors, skipHidden = false) {
  const ctx = currentEvalContext();
  const hidden = ctx.data === cellData && typeof filteredRows !== 'undefined' ? filteredRows : null;
  const out = [];
  for (let r = Math.min(startRow, endRow); r <= Math.max(startRow, endRow); r++) {
    if (hidden?.has(r) || (skipHidden && ctx.hiddenRows?.includes(r))) continue;
    for (let c = Math.min(startCol, endCol); c <= Math.max(startCol, endCol); c++) {
      const raw = String(ctx.data[indexToCol(c) + r] ?? '');
      if (raw.startsWith('=') && /\bSUBTOTAL\s*\(/i.test(raw.replace(/"[^"]*"/g, ''))) continue;
      const depth = calcDepth;
      try {
        out.push(getCellValueByIndex(c, r));
      } catch (error) {
        if (!skipErrors || error?.message === FORMULA_ERRORS.CIRC) throw error;
        calcDepth = depth;
        out.push(error.message);
      }
    }
  }
  return out;
}

// Розгортає діапазон у плоский масив значень клітинок: за рядками, як Excel (важливо для CONCAT).
function rangeToValues(startCol, startRow, endCol, endRow) {
  const out = [];
  const cMin = Math.min(startCol, endCol);
  const cMax = Math.max(startCol, endCol);
  const rMin = Math.min(startRow, endRow);
  const rMax = Math.max(startRow, endRow);

  for (let r = rMin; r <= rMax; r++) {
    for (let c = cMin; c <= cMax; c++) {
      out.push(getCellValueByIndex(c, r));
    }
  }
  return out;
}

window.TablesFormulaReferences = { getCellValueByIndex, rangeToValues };
