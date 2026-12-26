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
    // Вкладена формула: рахуємо через спільний рушій (calcDepth ловить цикли).
    return rememberForExport('value', data, `${col},${row}`, () => evaluateFormula(s.substring(1), { col, row }, true));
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
