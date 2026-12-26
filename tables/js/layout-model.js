'use strict';

// ---- Розкладка аркуша: модель без DOM ----
// Закріплення { rows, cols } — скільки верхніх рядків і лівих стовпців лишаються на місці.
// Приховані рядки (від 1) і стовпці (від 0) — відсортовані списки індексів.
// Перенесення, вертикальне вирівнювання, шрифт і розмір — класи в cellStyles, як решта формату.

// Стандартний шрифт клітинки класу не має; у XLSX він іде як Calibri 11.
const CELL_FONTS = {
  arial: { label: 'Arial', css: 'Arial, sans-serif' },
  times: { label: 'Times New Roman', css: '"Times New Roman", serif' },
  georgia: { label: 'Georgia', css: 'Georgia, serif' },
  verdana: { label: 'Verdana', css: 'Verdana, sans-serif' },
  trebuchet: { label: 'Trebuchet MS', css: '"Trebuchet MS", sans-serif' },
  courier: { label: 'Courier New', css: '"Courier New", monospace' }
};
const CELL_DEFAULT_SIZE = 11;
const CELL_SIZE_MIN = 6;
const CELL_SIZE_MAX = 72;
const CELL_SIZES = [8, 9, 10, 11, 12, 14, 16, 18, 20, 24, 28, 36, 48, 72];
const CELL_WRAP_CLASS = 'style-wrap';
const CELL_VALIGN_CLASSES = ['style-valign-top', 'style-valign-middle', 'style-valign-bottom'];
const CELL_SIZE_RE = /^style-size-(\d{1,2}(?:\.5)?)$/;
const CELL_FONT_RE = /^style-font-([a-z]+)$/;

function cellSizeFromToken(token) {
  const size = Number(CELL_SIZE_RE.exec(token)?.[1]);
  return size >= CELL_SIZE_MIN && size <= CELL_SIZE_MAX ? size : 0;
}

function cellFontFromToken(token) {
  const key = CELL_FONT_RE.exec(token)?.[1] || '';
  return Object.hasOwn(CELL_FONTS, key) ? key : '';
}

function isLayoutStyleToken(token) {
  return token === CELL_WRAP_CLASS || CELL_VALIGN_CLASSES.includes(token) || !!cellSizeFromToken(token) || !!cellFontFromToken(token);
}

// Рядок стилів → { wrap, valign, font, size }; порожні значення означають стандартні.
const cellLayoutCache = new Map();
function describeCellLayout(styleString) {
  const source = String(styleString || '');
  let out = cellLayoutCache.get(source);
  if (out) return out;
  out = { wrap: false, valign: '', font: '', size: 0, bold: false, italic: false };
  for (const token of source.split(/\s+/)) {
    if (token === CELL_WRAP_CLASS) out.wrap = true;
    else if (CELL_VALIGN_CLASSES.includes(token)) out.valign = token.slice('style-valign-'.length);
    else if (token === 'style-text-bold') out.bold = true;
    else if (token === 'style-text-italic') out.italic = true;
    else {
      out.font = cellFontFromToken(token) || out.font;
      out.size = cellSizeFromToken(token) || out.size;
    }
  }
  if (cellLayoutCache.size > 5000) cellLayoutCache.clear();
  cellLayoutCache.set(source, Object.freeze(out));
  return out;
}

// strict — для файлів .arttab (помилка зупиняє відкриття); інакше некоректне відкидається.
function normalizeSheetFreeze(value, rows, cols, { strict = false } = {}) {
  if (value == null) return { rows: 0, cols: 0 };
  const valid = (count, limit) => Number.isInteger(count) && count >= 0 && count < limit;
  const frozenRows = typeof value === 'object' ? value.rows ?? 0 : NaN;
  const frozenCols = typeof value === 'object' ? value.cols ?? 0 : NaN;
  if (strict && (!valid(frozenRows, rows) || !valid(frozenCols, cols))) throw new Error('Некоректне закріплення рядків або стовпців');
  return { rows: valid(frozenRows, rows) ? frozenRows : 0, cols: valid(frozenCols, cols) ? frozenCols : 0 };
}

// Список індексів first..last без повторів; хоч один рядок чи стовпець має лишитися видимим.
function normalizeHiddenList(value, first, last, { strict = false } = {}) {
  if (value == null) return [];
  const valid = index => Number.isInteger(index) && index >= first && index <= last;
  if (strict && (!Array.isArray(value) || value.length > last - first + 1 || !value.every(valid))) {
    throw new Error('Некоректний список прихованих рядків або стовпців');
  }
  if (!Array.isArray(value)) return [];
  const out = [...new Set(value.filter(valid))].sort((a, b) => a - b);
  if (out.length <= last - first) return out;
  if (strict) throw new Error('На аркуші приховано всі рядки або стовпці');
  return [];
}

// Вставлення (delta > 0) перед at або видалення |delta| позицій від at.
function shiftHiddenList(list, at, delta) {
  return (list || []).flatMap(index => {
    if (index < at) return [index];
    if (delta < 0 && index < at - delta) return [];
    return [index + delta];
  });
}

// first — індекс першого рядка (1) чи стовпця (0). Вставлене всередині закріпленої частини закріплюється теж.
function shiftFrozenCount(count, first, at, delta) {
  if (!count || at >= first + count) return count;
  return delta > 0 ? count + delta : count - Math.min(-delta, first + count - at);
}

window.TablesLayoutModel = {
  CELL_DEFAULT_SIZE,
  CELL_FONTS,
  CELL_SIZES,
  CELL_SIZE_MAX,
  CELL_SIZE_MIN,
  CELL_VALIGN_CLASSES,
  CELL_WRAP_CLASS,
  cellFontFromToken,
  cellSizeFromToken,
  describeCellLayout,
  isLayoutStyleToken,
  normalizeHiddenList,
  normalizeSheetFreeze,
  shiftFrozenCount,
  shiftHiddenList
};
