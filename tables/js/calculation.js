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

function getCalculatedCellValue(id) {
  const raw = cellData[id];
  if (raw === undefined || raw === null || raw === '') return '';
  if (!String(raw).startsWith('=')) return raw;
  try {
    calcDepth = 0;
    return evaluateFormula(String(raw).substring(1));
  } catch (error) {
    return error?.message || '#VALUE!';
  }
}

function recalculateAll() {
  for (let r = 1; r <= ROWS; r++) {
    for (let c = 0; c < COL_COUNT; c++) {
      const id = getCellId(c, r);
      const raw = cellData[id];
      const input = cellInp[r]?.[c];
      const td = cellTd[r]?.[c];
      if (!input || !td) continue;

      td.classList.remove('error-cell');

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
          const val = evaluateFormula(String(raw).substring(1));
          input.value = formatDisplayValue(val, td);
          input.removeAttribute('aria-invalid');
          td.removeAttribute('title');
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

  applyConditionalFormatting();
  if (typeof applyRowFilter === 'function') applyRowFilter();

  const fb = document.getElementById('formulaBar');
  if (fb && activeId) fb.value = cellData[activeId] || '';
  updateSelectionStats();
  renderSheetCharts();
}

window.TablesCalculation = {
  getCalculatedCellValue,
  recalculateAll
};
