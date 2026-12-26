// ---- Insert rows/cols ----
function getWholeRowSelectionRange() {
  const b = getBounds();
  return (b.cMin === 0 && b.cMax === COL_COUNT - 1) ? { start: b.rMin, end: b.rMax } : null;
}

function getWholeColSelectionRange() {
  const b = getBounds();
  return (b.rMin === 1 && b.rMax === ROWS) ? { start: b.cMin, end: b.cMax } : null;
}

function finishStructureChange() {
  rowFilter = null;
  updateFilteredRows();
  normalizeSheetLines();
  moveSelectionToVisible();
  rebuildGrid();
  recalculateAll();
  persistStateToStorage();
  initFileNameUi();
  initMenusAndToolbar();
  restoreUiState();
  setSaveBadge();
  saveToHistory();
}

function shiftConditionalRules(opts) {
  condRules = condRules.flatMap(rule => {
    if (!rule || !Array.isArray(rule.range) || rule.range.length !== 4) return [];
    const [cMin, rMin, cMax, rMax] = rule.range;
    const rows = structuralShiftInterval(rMin, rMax, opts.rowAt ?? null, opts.rowDelta ?? 0);
    const cols = structuralShiftInterval(cMin, cMax, opts.colAt ?? null, opts.colDelta ?? 0);
    if (rows.deleted || cols.deleted) return [];
    return [Object.assign({}, rule, { range: [cols.a, rows.a, cols.b, rows.b] })];
  });
}

// Оновлює міжаркушеві посилання на змінений (активний) аркуш в УСІХ інших аркушах
// та діапазони імен книги на цьому аркуші.
function applyStructureToOtherSheets(opts) {
  const modName = sheets[activeSheet]?.name;
  if (!modName) return;
  for (let i = 0; i < sheets.length; i++) {
    if (i === activeSheet) continue;
    const data = sheets[i].cellData;
    for (const k of Object.keys(data)) {
      const v = data[k];
      if (String(v || '').startsWith('=')) {
        data[k] = shiftFormulaRefs(v, Object.assign({ sheet: modName, local: false }, opts));
      }
    }
  }
  shiftNamedRanges(modName, opts);
}

function shiftSheetLines(axis, at, delta) {
  if (axis === 'row') {
    hiddenRows = shiftHiddenList(hiddenRows, at, delta);
    freezePanes = { ...freezePanes, rows: shiftFrozenCount(freezePanes.rows, 1, at, delta) };
  } else {
    hiddenCols = shiftHiddenList(hiddenCols, at, delta);
    freezePanes = { ...freezePanes, cols: shiftFrozenCount(freezePanes.cols, 0, at, delta) };
  }
}

// Межі 500×200, а також «хоч один рядок видимий» перевіряє та сама нормалізація, що й для файлів.
function normalizeSheetLines() {
  freezePanes = normalizeSheetFreeze(freezePanes, ROWS, COL_COUNT);
  hiddenRows = normalizeHiddenList(hiddenRows, 1, ROWS);
  hiddenCols = normalizeHiddenList(hiddenCols, 0, COL_COUNT - 1);
}

function activeShiftOpts(opts) {
  return Object.assign({ sheet: sheets[activeSheet]?.name, local: true }, opts);
}

function insertRow(atRow, count = 1) {
  const rowAt = clamp(atRow, 1, ROWS + 1);
  const amount = Math.max(1, Number(count) || 1);

  const newData = {};
  const newStyles = {};

  for (const key of Object.keys(cellData)) {
    const p = parseCellId(key);
    if (!p) continue;
    const newR = (p.r >= rowAt) ? (p.r + amount) : p.r;
    newData[`${p.col}${newR}`] = cellData[key];
  }

  for (const key of Object.keys(cellStyles)) {
    const p = parseCellId(key);
    if (!p) continue;
    const newR = (p.r >= rowAt) ? (p.r + amount) : p.r;
    newStyles[`${p.col}${newR}`] = cellStyles[key];
  }

  for (const k of Object.keys(newData)) {
    const v = newData[k];
    if (String(v || '').startsWith('=')) newData[k] = shiftFormulaRefs(v, activeShiftOpts({ rowAt, rowDelta: amount }));
  }
  applyStructureToOtherSheets({ rowAt, rowDelta: amount });
  shiftConditionalRules({ rowAt, rowDelta: amount });
  sheetCharts = shiftSheetCharts(sheetCharts, { rowAt, rowDelta: amount }, { rows: Math.min(500, ROWS + amount), cols: COL_COUNT });
  sheetMerges = shiftSheetMerges(sheetMerges, { rowAt, rowDelta: amount }, { rows: Math.min(500, ROWS + amount), cols: COL_COUNT });
  shiftSheetLines('row', rowAt, amount);

  if (active.r >= rowAt) active.r += amount;
  if (selStart.r >= rowAt) selStart.r += amount;
  if (selEnd.r >= rowAt) selEnd.r += amount;

  cellData = newData;
  cellStyles = newStyles;
  setGridSize(ROWS + amount, COL_COUNT);
  finishStructureChange();
}

function deleteRow(atRow, count = 1) {
  if (ROWS <= 1) {
    showInfoModal('Не можна видалити останній рядок.');
    return;
  }

  const rowAt = clamp(atRow, 1, ROWS);
  const amount = Math.max(1, Math.min(Number(count) || 1, ROWS - rowAt + 1));
  if (amount >= ROWS) {
    showInfoModal('Не можна видалити всі рядки.');
    return;
  }

  const deleteFrom = rowAt;
  const deleteTo = rowAt + amount - 1;
  const newData = {};
  const newStyles = {};

  for (const key of Object.keys(cellData)) {
    const p = parseCellId(key);
    if (!p) continue;
    if (p.r >= deleteFrom && p.r <= deleteTo) continue;
    const newR = p.r > deleteTo ? (p.r - amount) : p.r;
    newData[`${p.col}${newR}`] = cellData[key];
  }

  for (const key of Object.keys(cellStyles)) {
    const p = parseCellId(key);
    if (!p) continue;
    if (p.r >= deleteFrom && p.r <= deleteTo) continue;
    const newR = p.r > deleteTo ? (p.r - amount) : p.r;
    newStyles[`${p.col}${newR}`] = cellStyles[key];
  }

  for (const k of Object.keys(newData)) {
    const v = newData[k];
    if (String(v || '').startsWith('=')) newData[k] = shiftFormulaRefs(v, activeShiftOpts({ rowAt: deleteFrom, rowDelta: -amount }));
  }
  applyStructureToOtherSheets({ rowAt: deleteFrom, rowDelta: -amount });
  shiftConditionalRules({ rowAt: deleteFrom, rowDelta: -amount });
  sheetCharts = shiftSheetCharts(sheetCharts, { rowAt: deleteFrom, rowDelta: -amount }, { rows: ROWS - amount, cols: COL_COUNT });
  sheetMerges = shiftSheetMerges(sheetMerges, { rowAt: deleteFrom, rowDelta: -amount }, { rows: ROWS - amount, cols: COL_COUNT });
  shiftSheetLines('row', deleteFrom, -amount);

  active.r = clamp(active.r > deleteTo ? active.r - amount : active.r, 1, ROWS - amount);
  selStart.r = clamp(selStart.r > deleteTo ? selStart.r - amount : selStart.r, 1, ROWS - amount);
  selEnd.r = clamp(selEnd.r > deleteTo ? selEnd.r - amount : selEnd.r, 1, ROWS - amount);

  cellData = newData;
  cellStyles = newStyles;
  setGridSize(ROWS - amount, COL_COUNT);
  finishStructureChange();
}

function insertColumn(atCol, count = 1) {
  const colAt = clamp(atCol, 0, COL_COUNT);
  const amount = Math.max(1, Number(count) || 1);

  const newData = {};
  const newStyles = {};

  for (const key of Object.keys(cellData)) {
    const p = parseCellId(key);
    if (!p) continue;
    const newC = (p.cIdx >= colAt) ? (p.cIdx + amount) : p.cIdx;
    newData[`${indexToCol(newC)}${p.r}`] = cellData[key];
  }

  for (const key of Object.keys(cellStyles)) {
    const p = parseCellId(key);
    if (!p) continue;
    const newC = (p.cIdx >= colAt) ? (p.cIdx + amount) : p.cIdx;
    newStyles[`${indexToCol(newC)}${p.r}`] = cellStyles[key];
  }

  const newWidths = {};
  for (const k of Object.keys(colWidths)) {
    const idx = parseInt(k, 10);
    if (!Number.isFinite(idx)) continue;
    const newIdx = (idx >= colAt) ? (idx + amount) : idx;
    newWidths[newIdx] = colWidths[k];
  }
  for (let i = 0; i < amount; i++) newWidths[colAt + i] = newWidths[colAt + i] || 80;
  colWidths = newWidths;

  for (const k of Object.keys(newData)) {
    const v = newData[k];
    if (String(v || '').startsWith('=')) newData[k] = shiftFormulaRefs(v, activeShiftOpts({ colAt, colDelta: amount }));
  }
  applyStructureToOtherSheets({ colAt, colDelta: amount });
  shiftConditionalRules({ colAt, colDelta: amount });
  sheetCharts = shiftSheetCharts(sheetCharts, { colAt, colDelta: amount }, { rows: ROWS, cols: Math.min(200, COL_COUNT + amount) });
  sheetMerges = shiftSheetMerges(sheetMerges, { colAt, colDelta: amount }, { rows: ROWS, cols: Math.min(200, COL_COUNT + amount) });
  shiftSheetLines('col', colAt, amount);

  if (active.c >= colAt) active.c += amount;
  if (selStart.c >= colAt) selStart.c += amount;
  if (selEnd.c >= colAt) selEnd.c += amount;

  cellData = newData;
  cellStyles = newStyles;
  setGridSize(ROWS, COL_COUNT + amount);
  finishStructureChange();
}

function deleteColumn(atCol, count = 1) {
  if (COL_COUNT <= 1) {
    showInfoModal('Не можна видалити останню колонку.');
    return;
  }

  const colAt = clamp(atCol, 0, COL_COUNT - 1);
  const amount = Math.max(1, Math.min(Number(count) || 1, COL_COUNT - colAt));
  if (amount >= COL_COUNT) {
    showInfoModal('Не можна видалити всі колонки.');
    return;
  }

  const deleteFrom = colAt;
  const deleteTo = colAt + amount - 1;
  const newData = {};
  const newStyles = {};

  for (const key of Object.keys(cellData)) {
    const p = parseCellId(key);
    if (!p) continue;
    if (p.cIdx >= deleteFrom && p.cIdx <= deleteTo) continue;
    const newC = p.cIdx > deleteTo ? (p.cIdx - amount) : p.cIdx;
    newData[`${indexToCol(newC)}${p.r}`] = cellData[key];
  }

  for (const key of Object.keys(cellStyles)) {
    const p = parseCellId(key);
    if (!p) continue;
    if (p.cIdx >= deleteFrom && p.cIdx <= deleteTo) continue;
    const newC = p.cIdx > deleteTo ? (p.cIdx - amount) : p.cIdx;
    newStyles[`${indexToCol(newC)}${p.r}`] = cellStyles[key];
  }

  const newWidths = {};
  for (const k of Object.keys(colWidths)) {
    const idx = parseInt(k, 10);
    if (!Number.isFinite(idx)) continue;
    if (idx >= deleteFrom && idx <= deleteTo) continue;
    const newIdx = idx > deleteTo ? (idx - amount) : idx;
    newWidths[newIdx] = colWidths[k];
  }
  colWidths = newWidths;

  for (const k of Object.keys(newData)) {
    const v = newData[k];
    if (String(v || '').startsWith('=')) newData[k] = shiftFormulaRefs(v, activeShiftOpts({ colAt: deleteFrom, colDelta: -amount }));
  }
  applyStructureToOtherSheets({ colAt: deleteFrom, colDelta: -amount });
  shiftConditionalRules({ colAt: deleteFrom, colDelta: -amount });
  sheetCharts = shiftSheetCharts(sheetCharts, { colAt: deleteFrom, colDelta: -amount }, { rows: ROWS, cols: COL_COUNT - amount });
  sheetMerges = shiftSheetMerges(sheetMerges, { colAt: deleteFrom, colDelta: -amount }, { rows: ROWS, cols: COL_COUNT - amount });
  shiftSheetLines('col', deleteFrom, -amount);

  active.c = clamp(active.c > deleteTo ? active.c - amount : active.c, 0, COL_COUNT - amount - 1);
  selStart.c = clamp(selStart.c > deleteTo ? selStart.c - amount : selStart.c, 0, COL_COUNT - amount - 1);
  selEnd.c = clamp(selEnd.c > deleteTo ? selEnd.c - amount : selEnd.c, 0, COL_COUNT - amount - 1);

  cellData = newData;
  cellStyles = newStyles;
  setGridSize(ROWS, COL_COUNT - amount);
  finishStructureChange();
}

// ---- Приховати, показати, закріпити ----
function commitSheetLines(message) {
  moveSelectionToVisible();
  rebuildGrid();
  recalculateAll();
  persistStateToStorage();
  setSaveBadge();
  saveToHistory();
  announce(message);
}

function moveSelectionToVisible() {
  ensureCellWithinBounds();
  if (!isCellVisible(active.c, active.r)) {
    active = nearestVisibleCell(active.c, active.r);
    activeId = getCellId(active.c, active.r);
    selStart = { ...active };
    selEnd = { ...active };
    setActive(active.c, active.r, activeId);
  }
}

const LINE_WORDS = {
  row: { all: 'Не можна приховати всі рядки аркуша.', none: 'На аркуші немає прихованих рядків.', hidden: 'Рядки приховано', shown: 'Рядки показано' },
  col: { all: 'Не можна приховати всі стовпці аркуша.', none: 'На аркуші немає прихованих стовпців.', hidden: 'Стовпці приховано', shown: 'Стовпці показано' }
};

function selectedLines(axis) {
  const b = getBounds();
  return axis === 'row' ? rangeAsc(b.rMin, b.rMax) : rangeAsc(b.cMin, b.cMax);
}

function hideSelectedLines(axis) {
  const hidden = axis === 'row' ? hiddenRows : hiddenCols;
  const next = [...new Set([...hidden, ...selectedLines(axis)])].sort((a, b) => a - b);
  if (next.length >= (axis === 'row' ? ROWS : COL_COUNT)) {
    showInfoModal(LINE_WORDS[axis].all);
    return false;
  }
  if (axis === 'row') hiddenRows = next;
  else hiddenCols = next;
  commitSheetLines(LINE_WORDS[axis].hidden);
  return true;
}

// Приховане всередині виділення (або поруч із ним); якщо там нічого немає — усе приховане на аркуші.
function showHiddenLines(axis) {
  const hidden = axis === 'row' ? hiddenRows : hiddenCols;
  if (!hidden.length) {
    showInfoModal(LINE_WORDS[axis].none);
    return false;
  }
  const lines = selectedLines(axis);
  let from = lines[0];
  let to = lines[lines.length - 1];
  while (hidden.includes(from - 1)) from--;
  while (hidden.includes(to + 1)) to++;
  const near = hidden.some(index => index >= from && index <= to);
  const next = near ? hidden.filter(index => index < from || index > to) : [];
  if (axis === 'row') hiddenRows = next;
  else hiddenCols = next;
  commitSheetLines(LINE_WORDS[axis].shown);
  return true;
}

function setFreezePanes(rows, cols) {
  freezePanes = normalizeSheetFreeze({ rows, cols }, ROWS, COL_COUNT);
  if (gridWrap) gridWrap.scrollTo(0, 0);
  const wanted = freezePanes;
  commitSheetLines(wanted.rows || wanted.cols ? 'Закріплено' : 'Закріплення знято');
  const pinned = TablesGridViewport.frozen();
  if (pinned.rows !== wanted.rows || pinned.cols !== wanted.cols) {
    showInfoModal('Закріплена частина зайняла б майже весь екран, тож тут вона прокручується разом з аркушем. У файлі закріплення збережено: на більшому екрані воно запрацює.');
  }
}

// Як в Excel: закріплюється все вище й лівіше активної клітинки.
function freezeAtActiveCell() {
  if (active.r === 1 && active.c === 0) {
    showInfoModal('Виберіть клітинку: рядки над нею та стовпці ліворуч від неї буде закріплено. Наприклад, B2 закріплює перший рядок і перший стовпець.');
    return;
  }
  setFreezePanes(active.r - 1, active.c);
}

// ---- Кнопки швидкої вставки на межі рядків і стовпців ----
const INSERT_BUTTON_SIZE = 20;

function updateInsertHover(e) {
  if (!gridWrap || !insertColBtn || !insertRowBtn) return;
  if (isResizing || isSelecting) return hideInsertButtons();

  const viewport = TablesGridViewport;
  const wrapRect = gridWrap.getBoundingClientRect();
  const x = e.clientX - wrapRect.left;
  const y = e.clientY - wrapRect.top;
  const tol = 6;
  const btnSize = INSERT_BUTTON_SIZE;
  const pinned = viewport.frozen();
  // Місце у вікні → місце на аркуші: закріплена частина не прокручується.
  const toSheet = (offset, pinnedSize, scroll) => (offset <= pinnedSize ? offset : offset + scroll);
  const sheetX = toSheet(x - viewport.ROW_HEADER_WIDTH, viewport.colLeft(pinned.cols), gridWrap.scrollLeft);
  const sheetY = toSheet(y - metrics.headerH, viewport.rowTop(pinned.rows + 1), gridWrap.scrollTop);

  hoverInsertColAt = null;
  hoverInsertRowAt = null;

  if (y <= metrics.headerH + 2 && x > viewport.ROW_HEADER_WIDTH + 6) {
    const col = viewport.colAt(sheetX);
    const before = sheetX - viewport.colLeft(col);
    const after = viewport.colLeft(col + 1) - sheetX;
    const distance = Math.min(before, after);
    if (Math.abs(distance) <= tol) {
      hoverInsertColAt = before <= after ? col : col + 1;
      insertColBtn.style.left = `${gridWrap.scrollLeft + x + (before <= after ? -before : after) - btnSize / 2}px`;
      insertColBtn.style.top = `${gridWrap.scrollTop + Math.max(4, Math.round((metrics.headerH - btnSize) / 2))}px`;
    }
  }

  if (x <= viewport.ROW_HEADER_WIDTH + 8 && y > metrics.headerH + 2) {
    const row = viewport.rowAt(sheetY);
    const before = sheetY - viewport.rowTop(row);
    const after = viewport.rowTop(row + 1) - sheetY;
    const distance = Math.min(before, after);
    if (Math.abs(distance) <= tol) {
      hoverInsertRowAt = before <= after ? row : row + 1;
      insertRowBtn.style.left = `${gridWrap.scrollLeft + Math.round((viewport.ROW_HEADER_WIDTH - btnSize) / 2)}px`;
      insertRowBtn.style.top = `${gridWrap.scrollTop + y + (before <= after ? -before : after) - btnSize / 2}px`;
    }
  }

  insertColBtn.classList.toggle('hidden', hoverInsertColAt === null);
  insertRowBtn.classList.toggle('hidden', hoverInsertRowAt === null);
}

function hideInsertButtons() {
  hoverInsertColAt = null;
  hoverInsertRowAt = null;
  if (insertColBtn) insertColBtn.classList.add('hidden');
  if (insertRowBtn) insertRowBtn.classList.add('hidden');
}

window.TablesStructure = {
  deleteColumn,
  deleteRow,
  finishStructureChange,
  freezeAtActiveCell,
  hideSelectedLines,
  setFreezePanes,
  showHiddenLines,
  getWholeColSelectionRange,
  getWholeRowSelectionRange,
  hideInsertButtons,
  insertColumn,
  insertRow,
  updateInsertHover
};
