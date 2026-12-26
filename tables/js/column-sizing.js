// ---- Column sizing ----
const COL_WIDTH_MIN = 50;
const COL_WIDTH_MAX = 500; // ширші файл .arttab не зберігає

function startResize(e, colIdx) {
  e.preventDefault();
  e.stopPropagation();
  isResizing = true;
  resizeCol = {
    idx: colIdx,
    startX: e.clientX,
    startWidth: colWidths[colIdx] || 80
  };
}

// Дотик лишається за маркером до кінця жесту, навіть якщо сітку тим часом перебудовано.
function attachTouchResize(handle, colIdx) {
  handle.addEventListener('touchstart', (e) => {
    if (e.touches.length !== 1) return;
    const touch = e.touches[0];
    startResize({
      clientX: touch.clientX,
      preventDefault: () => e.preventDefault(),
      stopPropagation: () => e.stopPropagation()
    }, colIdx);
  }, { passive: false });
  handle.addEventListener('touchmove', (e) => {
    if (!isResizing) return;
    e.preventDefault();
    e.stopPropagation();
    if (Math.abs(e.touches[0].clientX - resizeCol.startX) > 4) resizeCol.moved = true;
    if (resizeCol.moved) resizeColumn(e.touches[0]);
  }, { passive: false });
  handle.addEventListener('touchend', (e) => {
    if (!isResizing) return;
    e.preventDefault();
    const { moved } = resizeCol;
    finishResize();
    // Торкання без руху — звичайний вибір стовпця: маркер займає помітну частину заголовка.
    if (!moved) selectHeaderLine('col', colIdx, false);
  });
  handle.addEventListener('touchcancel', () => { if (isResizing) finishResize(); });
}

function resizeColumn(e) {
  if (!resizeCol) return;
  const diff = e.clientX - resizeCol.startX;
  const newWidth = Math.max(COL_WIDTH_MIN, Math.min(COL_WIDTH_MAX, Math.round(resizeCol.startWidth + diff)));
  if (colWidths[resizeCol.idx] === newWidth) return;
  colWidths[resizeCol.idx] = newWidth;
  TablesGridViewport.refresh();
  applyColWidths();
  layoutSheetCharts();
  positionFillHandle();
  persistStateToStorage();
  setSaveBadge();
}

function finishResize() {
  const changed = resizeCol && colWidths[resizeCol.idx] !== resizeCol.startWidth;
  isResizing = false;
  resizeCol = null;
  if (!changed) return;
  rebuildGrid();
  recalculateAll();
  flushStateToStorage();
  setSaveBadge();
  saveToHistory();
}

function applyColWidths() {
  const viewport = TablesGridViewport;
  for (let c = 0; c < COL_COUNT; c++) {
    const colEl = colEls[c + 1];
    if (colEl) colEl.style.width = `${viewport.colLeft(c + 1) - viewport.colLeft(c)}px`;
  }
  const table = document.getElementById('grid');
  if (!table) return;
  // Явна ширина вмикає table-layout: fixed, і стовпці мають рівно ту ширину, що в моделі.
  table.style.width = `${viewport.ROW_HEADER_WIDTH + viewport.colLeft(COL_COUNT)}px`;
  for (let c = 0; c < viewport.frozen().cols; c++) {
    table.style.setProperty(`--frozen-left-${c}`, `${viewport.ROW_HEADER_WIDTH + viewport.colLeft(c)}px`);
  }
}

window.TablesColumnSizing = {
  applyColWidths,
  attachTouchResize,
  finishResize,
  resizeColumn,
  startResize
};
