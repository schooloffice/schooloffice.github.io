// ---- Calculation ----
// Тип даних клітинки для вирівнювання за замовчуванням (число → праворуч).
function applyCellType(td, value) {
  td.classList.remove('cell-type-number', 'cell-type-text');
  const s = String(value ?? '').trim();
  if (s === '') return;
  // Текстовий формат (@) вирівнює значення як текст, навіть якщо воно схоже на число.
  const isNumber = !td.classList.contains('style-nf-text') && Number.isFinite(Number(normalizeNumberText(s)));
  td.classList.add(isNumber ? 'cell-type-number' : 'cell-type-text');
}

// A1 → { col, row }: де стоїть формула (для ROW() і COLUMN() без аргументів).
function cellCoordinates(id) {
  const match = /^([A-Z]+)(\d+)$/i.exec(String(id));
  return match ? { col: colToIndex(match[1]), row: Number(match[2]) } : null;
}

function getCalculatedCellValue(id) {
  const raw = cellData[id];
  if (raw === undefined || raw === null || raw === '') return '';
  if (!String(raw).startsWith('=')) return raw;
  try {
    calcDepth = 0;
    return evaluateFormula(String(raw).substring(1), cellCoordinates(id));
  } catch (error) {
    return error?.message || '#VALUE!';
  }
}

// Клітинка з HYPERLINK: підкреслений напис і підказка, як відкрити адресу.
function markHyperlinkCell(td, input, raw, origin) {
  const link = window.TablesFormulaEngine.hyperlinkOfFormula(raw, origin);
  if (!link) return;
  input.style.textDecoration = 'underline';
  td.title = link.safe
    ? `${link.safe}\nCtrl+клацання або контекстне меню — відкрити посилання`
    : 'Це посилання не відкривається: дозволено лише адреси http, https і mailto.';
}

function hyperlinkOfCell(id) {
  return window.TablesFormulaEngine.hyperlinkOfFormula(cellData[id], cellCoordinates(id))?.safe || '';
}

// Відкриває адресу HYPERLINK у новій вкладці. Повертає false, якщо безпечної адреси немає.
function openCellHyperlink(id) {
  const address = hyperlinkOfCell(id);
  if (!address) return false;
  window.open(address, '_blank', 'noopener,noreferrer');
  return true;
}

// Текст, який показує клітинка. Потрібен і для клітинок поза DOM.
function cellDisplayText(id) {
  const tokens = String(cellStyles[id] || '').split(/\s+/).filter(Boolean);
  const classList = { contains: cls => tokens.includes(cls), [Symbol.iterator]: () => tokens[Symbol.iterator]() };
  return formatDisplayValue(getCalculatedCellValue(id), { classList });
}

// layout: false — прокрутка: дані й формат не змінилися, тож висоти рядків ті самі.
function recalculateAll({ layout = true } = {}) {
  if (layout) updateFilteredRows(); // до обчислення: SUBTOTAL пропускає сховані рядки
  withCalcMemory(calculateVisibleCells); // кожну клітинку рахуємо один раз за перерахунок
  applyConditionalFormatting();
  if (layout) applyRowFilter();
  if (layout) syncGridLayout();
  else layoutRenderedCells();

  const fb = document.getElementById('formulaBar');
  if (fb && activeId) fb.value = cellData[activeId] || '';
  updateSelectionStats();
  renderSheetCharts();
  window.TablesFind?.paint();
}

function calculateVisibleCells() {
  for (let r = 1; r <= ROWS; r++) {
    for (let c = 0; c < COL_COUNT; c++) {
      const id = getCellId(c, r);
      const raw = cellData[id];
      const input = cellInp[r]?.[c];
      const td = cellTd[r]?.[c];
      if (!input || !td) continue;

      td.classList.remove('error-cell');
      input.style.textDecoration = '';
      td.removeAttribute('title');

      const isEditingThisCell = (document.activeElement === input);

      if (raw === undefined || raw === null || raw === '') {
        if (!isEditingThisCell) input.value = '';
        applyCellType(td, '');
        continue;
      }

      if (String(raw).startsWith('=')) {
        if (isEditingThisCell) continue;
        try {
          calcDepth = 0;
          const val = evaluateFormula(String(raw).substring(1), { col: c, row: r });
          input.value = formatDisplayValue(val, td);
          input.removeAttribute('aria-invalid');
          markHyperlinkCell(td, input, raw, { col: c, row: r });
          applyCellType(td, val);
        } catch (e) {
          const code = e?.message || '#VALUE!';
          const hint = (window.TablesModel?.formulaErrorHint?.(code)) ||
            'Перевірте формулу. Приклад: =A1+B1 або =SUM(A1:A5)';
          input.value = code;
          td.classList.add('error-cell');
          announce(`Помилка у клітинці ${id}: ${code} — ${hint}`);
          input.setAttribute('aria-invalid', 'true');
          td.title = `${code} — ${hint}`;
          applyCellType(td, '');
        }
      } else {
        if (!isEditingThisCell) input.value = formatDisplayValue(raw, td);
        applyCellType(td, raw);
      }
    }
  }
}

window.TablesCalculation = {
  cellDisplayText,
  getCalculatedCellValue,
  hyperlinkOfCell,
  openCellHyperlink,
  recalculateAll
};
