'use strict';

// ---- Table model config and shared state ----
const DEFAULT_ROWS = 60;
const DEFAULT_COL_COUNT = 30; // A..AD
const MAX_CALC_DEPTH = 60; // глибше рекурсія не йде: довші ланцюжки рахуються частинами
// Межі Excel: текст клітинки й формула. Коротші межі мовчки обрізали б дані з XLSX.
const MAX_CELL_LEN = 32767;
const MAX_FORMULA_LEN = 8192;

let ROWS = DEFAULT_ROWS;
let COL_COUNT = DEFAULT_COL_COUNT;
let COLS = buildCols(COL_COUNT);

// Глобали = «активний аркуш». Усі аркуші зберігаються в sheets[].
let cellData = {};
let colWidths = {};
let cellStyles = {};
let condRules = []; // умовне форматування: [{ range:[cMin,rMin,cMax,rMax], op, v1, v2, fill }]
let sheetCharts = []; // діаграми активного аркуша (chart-model.js)
let sheetMerges = []; // об'єднані клітинки активного аркуша: [[cMin,rMin,cMax,rMax]] (merge-model.js)

let freezePanes = { rows: 0, cols: 0 }; // закріплені верхні рядки й ліві стовпці (layout-model.js)
let hiddenRows = []; // приховані рядки, від 1
let hiddenCols = []; // приховані стовпці, від 0

let sheets = [];      // [{ name, cellData, cellStyles, colWidths, condRules, charts, merges, freeze, hiddenRows, hiddenCols, rows, cols }]
let activeSheet = 0;
// Іменовані діапазони книги (named-ranges.js): [{ name, sheet, range:[cMin,rMin,cMax,rMax] | null }]
let workbookNames = [];

function makeSheet(name) {
  return {
    name: name || 'Аркуш',
    cellData: {},
    cellStyles: {},
    colWidths: {},
    condRules: [],
    charts: [],
    merges: [],
    freeze: { rows: 0, cols: 0 },
    hiddenRows: [],
    hiddenCols: [],
    rows: DEFAULT_ROWS,
    cols: DEFAULT_COL_COUNT
  };
}

function normalizeSheetFeature(value, rows, cols, namespace, methodName) {
  const normalize = namespace?.[methodName];
  if (typeof normalize === 'function') return normalize(value, rows, cols);
  // Keep workbook data intact if an optional feature module has not loaded yet.
  return Array.isArray(value) ? value : [];
}

function normalizeSheet(s) {
  const rows = Math.max(1, Math.min(500, Number(s?.rows) || DEFAULT_ROWS));
  const cols = Math.max(1, Math.min(200, Number(s?.cols) || DEFAULT_COL_COUNT));
  return {
    name: String(s?.name || 'Аркуш'),
    cellData: s?.cellData && typeof s.cellData === 'object' ? s.cellData : {},
    cellStyles: s?.cellStyles && typeof s.cellStyles === 'object' ? s.cellStyles : {},
    colWidths: s?.colWidths && typeof s.colWidths === 'object' ? s.colWidths : {},
    condRules: Array.isArray(s?.condRules) ? s.condRules : [],
    charts: normalizeSheetFeature(s?.charts, rows, cols, window.TablesChartModel, 'normalizeSheetCharts'),
    merges: normalizeSheetFeature(s?.merges, rows, cols, window.TablesMergeModel, 'normalizeSheetMerges'),
    freeze: window.TablesLayoutModel.normalizeSheetFreeze(s?.freeze, rows, cols),
    hiddenRows: window.TablesLayoutModel.normalizeHiddenList(s?.hiddenRows, 1, rows),
    hiddenCols: window.TablesLayoutModel.normalizeHiddenList(s?.hiddenCols, 0, cols - 1),
    rows,
    cols
  };
}

// Записати поточні глобали в активний аркуш (перед перемиканням/збереженням).
function syncActiveSheetFromGlobals() {
  const s = sheets[activeSheet];
  if (!s) return;
  s.cellData = cellData;
  s.cellStyles = cellStyles;
  s.colWidths = colWidths;
  s.condRules = condRules;
  s.charts = sheetCharts;
  s.merges = sheetMerges;
  s.freeze = freezePanes;
  s.hiddenRows = hiddenRows;
  s.hiddenCols = hiddenCols;
  s.rows = ROWS;
  s.cols = COL_COUNT;
}

// Завантажити аркуш i в глобали (без перебудови сітки — це робить UI-шар).
function loadGlobalsFromSheet(i) {
  const s = sheets[i];
  if (!s) return;
  activeSheet = i;
  cellData = s.cellData || {};
  cellStyles = s.cellStyles || {};
  colWidths = s.colWidths || {};
  condRules = Array.isArray(s.condRules) ? s.condRules : [];
  sheetCharts = Array.isArray(s.charts) ? s.charts : [];
  sheetMerges = Array.isArray(s.merges) ? s.merges : [];
  freezePanes = s.freeze || { rows: 0, cols: 0 };
  hiddenRows = Array.isArray(s.hiddenRows) ? s.hiddenRows : [];
  hiddenCols = Array.isArray(s.hiddenCols) ? s.hiddenCols : [];
  setGridSize(s.rows || DEFAULT_ROWS, s.cols || DEFAULT_COL_COUNT);
}

function findSheetByName(name) {
  const n = String(name || '').trim().toLowerCase();
  return sheets.find(s => String(s.name).trim().toLowerCase() === n) || null;
}

let calcDepth = 0;
let history = [];
let historyIndex = -1;

// ---- Standard formula error codes (Excel/Sheets-сумісні) ----
// Учень має впізнавати ці коди так само, як у «дорослих» табличних процесорах.
const FORMULA_ERRORS = {
  DIV0: '#DIV/0!',  // ділення на нуль
  REF: '#REF!',     // хибне посилання (активується у Хвилі 1)
  NAME: '#NAME?',   // невідома назва функції
  VALUE: '#VALUE!', // невідповідний тип даних
  NUM: '#NUM!',     // некоректне число
  NA: '#N/A',       // значення недоступне (VLOOKUP, MATCH, NA())
  CIRC: '#CIRC!'    // циклічне посилання
};

const FORMULA_ERROR_HINTS = {
  '#DIV/0!': 'Ділення на нуль. Перевірте, щоб дільник не був 0 чи порожнім.',
  '#REF!': 'Хибне посилання на клітинку (поза межами таблиці або видалене) чи ім\'я, чий діапазон видалено.',
  '#NAME?': 'Невідома назва функції або діапазону. Перевірте правопис, напр. SUM, або ім\'я в «Дані → Іменовані діапазони».',
  '#VALUE!': 'Невідповідний тип даних — у формулі очікувалося число.',
  '#NUM!': 'Некоректне число: завелике значення або недопустима операція.',
  '#N/A': 'Значення не знайдено: перевірте, чи є шуканий елемент у таблиці пошуку.',
  '#CIRC!': 'Циклічне посилання: формула прямо чи опосередковано вказує сама на себе.'
};

const FORMULA_ERROR_CODES = Object.values(FORMULA_ERRORS);

// Кидаємо Error, повідомлення якого і є кодом — так клітинка показує сам код,
// а підказку (title) формуємо з FORMULA_ERROR_HINTS.
function formulaError(code) {
  const err = new Error(code);
  err.isFormulaError = true;
  return err;
}

function isFormulaErrorCode(value) {
  return FORMULA_ERROR_CODES.includes(String(value));
}

function formulaErrorHint(code) {
  return FORMULA_ERROR_HINTS[String(code)] || '';
}

// ---- Числа, введені текстом ----
// «1 234,5»: пропуск (звичайний, нерозривний або вузький нерозривний) розділяє тисячі, лише коли
// всі групи після першої мають рівно три цифри, а пропуск усюди однаковий. Перша група не
// починається з нуля й не має «+», тож «044 123 456», «12 34» і «25 12 2026» лишаються текстом.
const GROUPED_NUMBER_RE = /^-?[1-9]\d{0,2}([ \u00a0\u202f])\d{3}(?:\1\d{3})*(?:[.,]\d+)?$/;

function isGroupedNumberText(value) {
  return GROUPED_NUMBER_RE.test(String(value ?? '').trim());
}

// Текст клітинки для Number(): десяткова кома → крапка, без пропусків між тисячами.
// Єдине правило для формул, показу, сортування, фільтра, діаграм і автозаповнення.
function normalizeNumberText(value) {
  const text = String(value ?? '').trim();
  return (GROUPED_NUMBER_RE.test(text) ? text.replace(/[ \u00a0\u202f]/g, '') : text).replace(',', '.');
}

function setGridSize(rows, colCount) {
  ROWS = Math.max(1, Math.min(500, Number(rows) || 1));
  COL_COUNT = Math.max(1, Math.min(200, Number(colCount) || 1));
  COLS = buildCols(COL_COUNT);
}

window.TablesModel = {
  setGridSize,
  isGroupedNumberText,
  normalizeNumberText,
  formulaError,
  formulaErrorHint,
  isFormulaErrorCode,
  FORMULA_ERRORS
};
