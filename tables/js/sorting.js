// ---- Sorting ----
function compareSortValues(a, b, desc = false) {
  const na = Number(normalizeNumberText(a));
  const nb = Number(normalizeNumberText(b));
  let result;
  if (Number.isFinite(na) && Number.isFinite(nb)) result = na - nb;
  else result = String(a).localeCompare(String(b), 'uk', { numeric: true, sensitivity: 'base' });
  return desc ? -result : result;
}

function sortSelection(desc = false) {
  const b = getBounds();
  if (b.rMin === b.rMax) {
    showInfoModal('Для сортування виділіть кілька рядків.');
    return;
  }
  // Переставлені рядки розірвали б об'єднання, тож такий діапазон не сортуємо.
  if (sheetMerges.some(merge => mergesIntersect(merge, [b.cMin, b.rMin, b.cMax, b.rMax]))) {
    showInfoModal("Діапазон з об'єднаними клітинками не можна сортувати. Спершу роз'єднайте клітинки.");
    return;
  }

  // Приховані рядки лишаються на місці разом зі своїми даними.
  const rows = [];
  const places = [];
  for (let r = b.rMin; r <= b.rMax; r++) {
    if (TablesGridViewport.isRowHidden(r)) continue;
    places.push(r);
    const rowData = [];
    const rowStyles = [];
    for (let c = b.cMin; c <= b.cMax; c++) {
      const id = getCellId(c, r);
      rowData.push(cellData[id] ?? '');
      rowStyles.push(cellStyles[id] ?? '');
    }
    const keyValue = getCalculatedCellValue(getCellId(b.cMin, r));
    rows.push({ keyValue, rowData, rowStyles });
  }

  rows.sort((a, b2) => compareSortValues(a.keyValue, b2.keyValue, desc));

  rows.forEach((row, rowOffset) => {
    const r = places[rowOffset];
    for (let c = b.cMin; c <= b.cMax; c++) {
      const id = getCellId(c, r);
      const idx = c - b.cMin;
      const value = row.rowData[idx];
      const style = row.rowStyles[idx];
      if (value === '') delete cellData[id];
      else cellData[id] = value;
      if (style) cellStyles[id] = style;
      else delete cellStyles[id];
    }
  });

  rebuildGrid();
  recalculateAll();
  persistStateToStorage();
  setSaveBadge();
  saveToHistory();
}

window.TablesSorting = {
  compareSortValues,
  sortSelection
};
