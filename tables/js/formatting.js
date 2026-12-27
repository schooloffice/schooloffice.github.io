// ---- Formatting ----
function applyStyleToSelection(fn) {
  const b = getBounds();
  for (let r = b.rMin; r <= b.rMax; r++) {
    for (let c = b.cMin; c <= b.cMax; c++) {
      const id = getCellId(c, r);
      const td = cellTd[r]?.[c] || document.createElement('td');
      if (!cellTd[r]?.[c]) styleStringToClassList(cellStyles[id]).forEach(cls => td.classList.add(cls));
      fn(td);
      const styleStr = extractStyleStringFromTd(td);
      if (styleStr) cellStyles[id] = styleStr;
      else delete cellStyles[id];
    }
  }

  syncGridLayout();
  persistStateToStorage();
  setSaveBadge();
  saveToHistory();
}

function toggleStyle(cls) {
  applyStyleToSelection(td => td.classList.toggle(cls));
}

function cycleColor() {
  const colors = ['style-bg-yellow', 'style-bg-green', 'style-bg-red', ''];
  applyStyleToSelection(td => {
    let curr = -1;
    colors.forEach((c, i) => { if (c && td.classList.contains(c)) curr = i; });
    colors.forEach(c => { if (c) td.classList.remove(c); });
    const next = colors[(curr + 1) % colors.length];
    if (next) td.classList.add(next);
  });
}

function autoFitColumns() {
  const b = getBounds();
  const colsToFit = [];
  for (let c = b.cMin; c <= b.cMax; c++) colsToFit.push(c);
  if (colsToFit.length === 0) return;

  const { cssFont, measure } = TablesRowHeights;
  colsToFit.forEach(cIdx => {
    let maxWidth = measure(COLS[cIdx], cssFont(describeCellLayout('')));

    for (let r = 1; r <= ROWS; r++) {
      const cellId = getCellId(cIdx, r);
      const merge = mergeAt(sheetMerges, cIdx, r);
      if (merge && merge[2] > merge[0]) continue;
      // Ширина за показаним текстом (з урахуванням формату числа), а не за збереженим значенням.
      const text = String(cellData[cellId] ?? '') === '' ? '' : cellDisplayText(cellId);
      if (!text) continue;
      const layout = describeCellLayout(cellStyles[cellId]);
      // Перенесений текст підлаштується сам: стовпець має вмістити лише найдовше слово.
      const parts = layout.wrap ? text.split(/\s+/) : [text];
      for (const part of parts) maxWidth = Math.max(maxWidth, measure(part, cssFont(layout)));
    }

    const padding = 32;
    const finalWidth = Math.min(Math.max(80, Math.ceil(maxWidth + padding)), 420);
    colWidths[cIdx] = finalWidth;
  });

  rebuildGrid();
  recalculateAll();
  persistStateToStorage();
  setSaveBadge();
  saveToHistory();
}

window.TablesFormatting = {
  applyStyleToSelection,
  autoFitColumns,
  cycleColor,
  toggleStyle
};
