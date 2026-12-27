// ---- Grid build / rebuild ----
let mergeMirrors = []; // частини об'єднань за межею закріплення: [{ td, input, span }]

function selectHeaderLine(type, index, extend) {
  if (type === 'row') {
    selStart = { c: 0, r: extend ? selStart.r : index };
    selEnd = { c: COL_COUNT - 1, r: index };
    if (!extend) setActive(active.c, index, getCellId(active.c, index), { keepSelection: true });
  } else {
    selStart = { c: extend ? selStart.c : index, r: 1 };
    selEnd = { c: index, r: ROWS };
    if (!extend) setActive(index, active.r, getCellId(index, active.r), { keepSelection: true });
  }
  renderSel();
}

function createColumnHeader(c, frozen) {
  const th = document.createElement('th');
  th.classList.add('col-header');
  if (frozen) pinColumn(th, c);
  if (TablesGridViewport.isColHidden(c - 1)) th.classList.add('after-hidden');
  if (TablesGridViewport.isColHidden(c + 1)) th.classList.add('before-hidden');
  th.textContent = COLS[c];
  th.dataset.col = String(c);
  th.setAttribute('scope', 'col');
  th.setAttribute('aria-label', `Колонка ${COLS[c]}. Клацніть, щоб виділити всю колонку.`);

  const handle = document.createElement('div');
  handle.className = 'resize-handle';
  handle.addEventListener('mousedown', (e) => TablesColumnSizing.startResize(e, c));
  TablesColumnSizing.attachTouchResize(handle, c);
  th.appendChild(handle);

  th.addEventListener('mousedown', (e) => {
    if (e.target === handle || e.button !== 0) return;
    selectHeaderLine('col', c, e.shiftKey && selEnd.r === ROWS && selStart.r === 1);
  });
  return th;
}

function createRowHeader(r) {
  const th = document.createElement('th');
  th.textContent = String(r);
  th.className = 'row-header';
  if (hiddenRows.includes(r - 1)) th.classList.add('after-hidden');
  if (hiddenRows.includes(r + 1)) th.classList.add('before-hidden');
  th.title = `Виділити рядок ${r}`;
  th.setAttribute('scope', 'row');
  th.dataset.row = String(r);
  th.setAttribute('aria-label', `Рядок ${r}. Клацніть, щоб виділити весь рядок.`);
  th.addEventListener('mousedown', (e) => {
    if (e.button !== 0) return;
    selectHeaderLine('row', r, e.shiftKey && selEnd.c === COL_COUNT - 1 && selStart.c === 0);
  });
  return th;
}

function pinColumn(cell, c) {
  cell.classList.add('frozen-col');
  cell.style.left = `var(--frozen-left-${c})`;
}

let isRebuildingGrid = false;

function rebuildGrid({ layout = true, view: requestedView = null } = {}) {
  ensureCellWithinBounds();

  const hRow = document.getElementById('headRow');
  const bRows = document.getElementById('bodyRows');
  const colgroup = document.getElementById('colgroup');

  if (!hRow || !bRows || !colgroup) {
    console.error('Grid elements not found');
    return;
  }

  const focusedInput = document.activeElement?.classList?.contains('cell-input')
    ? { id: document.activeElement.closest('td[data-id]')?.dataset.id, value: document.activeElement.value, start: document.activeElement.selectionStart, end: document.activeElement.selectionEnd }
    : null;

  // Recompute COLS (in case col count changed)
  COLS = buildCols(COL_COUNT);

  // Init missing widths
  for (let c = 0; c < COL_COUNT; c++) {
    if (!colWidths[c]) colWidths[c] = 80;
  }

  if (layout) {
    updateFilteredRows();
    TablesGridViewport.refresh();
  }
  const view = {
    ...(requestedView || TablesGridViewport.range(ROWS, COL_COUNT)),
    // Рядки, сховані фільтром, лишаються в DOM (display: none), тож і в розкладці об'єднань вони є.
    isRowHidden: r => hiddenRows.includes(r),
    isColHidden: TablesGridViewport.isColHidden
  };
  TablesGridViewport.markRendered(view);
  const { frozenRows, frozenCols } = view;
  const { isColHidden, isRowHidden } = TablesGridViewport;

  // Clear. Вилучення поля у фокусі дає blur — він не має запускати вкладену перебудову.
  isRebuildingGrid = true;
  hRow.textContent = '';
  bRows.textContent = '';
  colgroup.textContent = '';
  isRebuildingGrid = false;

  // Стовпці зліва направо: закріплені, відступ, вікно, відступ. Прихованих у DOM немає.
  const columns = [];
  for (let c = 0; c < frozenCols; c++) if (!isColHidden(c)) columns.push(c);
  if (view.leftWidth) columns.push({ spacer: view.leftWidth });
  for (let c = Math.max(view.colStart, frozenCols); c <= view.colEnd; c++) if (!isColHidden(c)) columns.push(c);
  if (view.rightWidth) columns.push({ spacer: view.rightWidth });

  // Colgroup (0 = row header)
  colEls = Array(COL_COUNT + 1).fill(null);
  const colRowHeader = document.createElement('col');
  colRowHeader.style.width = `${TablesGridViewport.ROW_HEADER_WIDTH}px`;
  colgroup.appendChild(colRowHeader);
  colEls[0] = colRowHeader;
  for (const column of columns) {
    const col = document.createElement('col');
    if (column.spacer) col.style.width = `${column.spacer}px`;
    else colEls[column + 1] = col;
    colgroup.appendChild(col);
  }

  // ARIA — таблиця для скрінрідерів
  const table = document.getElementById('grid');
  if (table) {
    table.setAttribute('role', 'grid');
    table.setAttribute('aria-label', 'Таблиця даних. Використовуйте стрілки для навігації, Enter або F2 для редагування.');
  }

  // Header corner
  const thCorner = document.createElement('th');
  thCorner.className = 'row-header';
  thCorner.textContent = '#';
  thCorner.title = 'Виділити все';
  thCorner.setAttribute('scope', 'col');
  thCorner.addEventListener('mousedown', (e) => {
    if (e.button !== 0) return;
    selStart = { c: 0, r: 1 };
    selEnd = { c: COL_COUNT - 1, r: ROWS };
    setActive(active.c, active.r, activeId, { keepSelection: true });
    renderSel();
  });
  hRow.appendChild(thCorner);

  const createSpacer = tag => {
    const spacer = document.createElement(tag);
    spacer.className = 'viewport-spacer-column';
    spacer.setAttribute('aria-hidden', 'true');
    return spacer;
  };
  for (const column of columns) hRow.appendChild(column.spacer ? createSpacer('th') : createColumnHeader(column, column < frozenCols));

  // Body
  cellTd = Array.from({ length: ROWS + 1 }, () => []);
  cellInp = Array.from({ length: ROWS + 1 }, () => []);
  rowEls = [];
  mergeMirrors = [];
  const mergeLayout = mergeRenderLayout(sheetMerges, view);

  function appendRowSpacer(height, position) {
    if (!height) return;
    const tr = document.createElement('tr');
    tr.className = 'viewport-spacer-row';
    tr.dataset.spacer = position;
    const td = document.createElement('td');
    td.colSpan = columns.length + 1;
    td.style.height = `${height}px`;
    td.setAttribute('aria-hidden', 'true');
    tr.appendChild(td);
    bRows.appendChild(tr);
  }

  function appendRow(r) {
    if (hiddenRows.includes(r)) return;
    const tr = document.createElement('tr');
    rowEls[r] = tr;
    if (r <= frozenRows) tr.className = r === frozenRows ? 'frozen-row frozen-row-last' : 'frozen-row';
    if (isRowHidden(r)) tr.style.display = 'none';
    tr.appendChild(createRowHeader(r));
    for (const column of columns) {
      if (column.spacer) {
        tr.appendChild(createSpacer('td'));
        continue;
      }
      const cellKey = `${r}:${column}`;
      if (mergeLayout.skip.has(cellKey)) continue;
      const span = mergeLayout.spans.get(cellKey);
      const td = span ? createGridCell(span.col, span.row, span) : createGridCell(column, r);
      if (column < frozenCols) pinColumn(td, column);
      tr.appendChild(td);
    }
    bRows.appendChild(tr);
  }

  for (let r = 1; r <= frozenRows; r++) appendRow(r);
  appendRowSpacer(view.topHeight, 'top');
  for (let r = Math.max(view.rowStart, frozenRows + 1); r <= view.rowEnd; r++) appendRow(r);
  appendRowSpacer(view.bottomHeight, 'bottom');
  // Лінія закріплення — на останньому видимому закріпленому стовпці.
  const lastPinned = columns.filter(column => column < frozenCols).pop();
  table?.style.setProperty('--frozen-edge', lastPinned === undefined ? '0px' : `${TablesGridViewport.colLeft(frozenCols) + TablesGridViewport.ROW_HEADER_WIDTH}px`);
  table?.classList.toggle('has-frozen-cols', lastPinned !== undefined);
  if (lastPinned !== undefined) {
    hRow.querySelector(`[data-col="${lastPinned}"]`)?.classList.add('frozen-col-last');
    for (const td of bRows.querySelectorAll('td.frozen-col')) {
      const next = td.nextElementSibling;
      if (!next?.classList.contains('frozen-col')) td.classList.add('frozen-col-last');
    }
  }

  // Apply widths via colgroup
  applyColWidths();
  applyRowGeometry(view);
  metrics.headerH = Math.round(thCorner.getBoundingClientRect().height) || metrics.headerH;

  // Restore selection visuals. Undo, інший аркуш чи файл могли сховати активну клітинку.
  ensureCellWithinBounds();
  if (layout && (hiddenRows.includes(active.r) || hiddenCols.includes(active.c))) moveSelectionToVisible();
  renderSel();

  // Populate raw values (computed will be shown after recalc)
  for (const td of bRows.querySelectorAll('td[data-id]')) {
    const raw = cellData[td.dataset.id];
    td.querySelector('.cell-input').value = raw === undefined || raw === null || raw === '' ? '' : raw;
  }

  if (focusedInput?.id) {
    const parsed = parseCellId(focusedInput.id);
    const input = parsed ? cellInp[parsed.r]?.[parsed.cIdx] : null;
    if (input) {
      refocusCell(input);
      // Прокрутка не чіпає того, що людина бачить у полі; інакше формула показує результат, доки не натиснуто F2.
      if (!layout) {
        input.value = focusedInput.value;
        growEditedCell(parsed.cIdx, parsed.r);
      }
      else if (input.value.startsWith('=')) input.value = cellDisplayText(focusedInput.id);
      try { input.setSelectionRange(focusedInput.start, focusedInput.end); } catch { }
    } else if (!layout) {
      syncGridLayout(); // висота рядка за введеним текстом
      // Клітинку, яку редагували, прокрутили за межі вікна: введене стає кроком історії вже зараз.
      flushStateToStorage();
      setSaveBadge();
      saveToHistory();
    }
  }
}

// Поле перестворено, а людина його не покидала: активна клітинка й виділений діапазон ті самі.
function refocusCell(input) {
  isRebuildingGrid = true;
  input.focus({ preventScroll: true });
  isRebuildingGrid = false;
}

// Висоти намальованих рядків, відступи вікна й місця закріплених рядків.
function applyRowGeometry(view = TablesGridViewport.range(ROWS, COL_COUNT)) {
  const layout = TablesGridViewport;
  rowEls.forEach((tr, r) => {
    const height = layout.rowHeight(r);
    if (height && height !== metrics.rowH) tr.style.setProperty('--row-h', `${height}px`);
    else tr.style.removeProperty('--row-h');
    if (r <= view.frozenRows) tr.style.setProperty('--frozen-top', `${metrics.headerH + layout.rowTop(r)}px`);
  });
  const setSpacer = (position, height) => {
    const td = document.querySelector(`#bodyRows tr[data-spacer="${position}"] > td`);
    if (td) td.style.height = `${height}px`;
  };
  setSpacer('top', view.topHeight);
  setSpacer('bottom', view.bottomHeight);
}

// Після зміни тексту, формату чи масштабу: елементи клітинок, висоти рядків і все, що від них залежить.
function syncGridLayout() {
  if (!rowEls.length) return;
  // Частини об'єднання по різні боки закріплення міняють вид поля лише разом.
  if (mergeMirrors.some(({ input, span }) => (input.tagName === 'TEXTAREA') !== describeCellLayout(cellStyles[getCellId(span.col, span.row)]).wrap)) {
    rebuildGrid();
    recalculateAll({ layout: false });
    return;
  }
  rowEls.forEach((tr, r) => cellTd[r].forEach((td, c) => syncCellElement(td, c, r)));
  if (TablesGridViewport.refresh()) {
    applyRowGeometry();
    TablesGridViewport.schedule();
    layoutSheetCharts();
  }
  layoutRenderedCells();
  positionFillHandle();
}

// Перенесений текст редагує textarea, решту — input. Формат міг змінитися без перебудови сітки.
function syncCellElement(td, c, r) {
  const layout = describeCellLayout(cellStyles[td.dataset.id]);
  if (layout.size) td.style.setProperty('--cell-size', `calc(var(--cell-font) * ${layout.size} / ${TablesLayoutModel.CELL_DEFAULT_SIZE})`);
  else td.style.removeProperty('--cell-size');
  const current = cellInp[r]?.[c];
  if (!current || (current.tagName === 'TEXTAREA') === layout.wrap) return;
  const next = createCellInput(td.dataset.id, c, r, layout.wrap);
  const focused = document.activeElement === current;
  // Не з поля: input уже викинув розриви рядків, які є в моделі.
  const raw = String(cellData[td.dataset.id] ?? '');
  if (!focused) next.value = cellDisplayText(td.dataset.id);
  else next.value = raw.startsWith('=') ? current.value : raw;
  cellInp[r][c] = next;
  isRebuildingGrid = true;
  current.replaceWith(next);
  isRebuildingGrid = false;
  if (focused) refocusCell(next);
}

// Поле нижче за клітинку там, де рядок вищий за текст: тоді видно вирівнювання по вертикалі.
function layoutCellBox(td, c, r) {
  const input = cellInp[r]?.[c];
  if (!input) return;
  const layout = describeCellLayout(cellStyles[td.dataset.id]);
  const merge = td.classList.contains('merged-cell') ? mergeAt(sheetMerges, c, r) : null;
  const viewport = TablesGridViewport;
  const cellHeight = merge ? viewport.rowTop(merge[3] + 1) - viewport.rowTop(merge[1]) : viewport.rowHeight(r);
  if (cellHeight === metrics.rowH && !layout.size && !layout.wrap) {
    if (input.style.height) input.style.height = '';
    return;
  }
  const width = merge ? viewport.colLeft(merge[2] + 1) - viewport.colLeft(merge[0]) : viewport.colLeft(c + 1) - viewport.colLeft(c);
  const height = Math.min(cellHeight, TablesRowHeights.contentHeight(layout, input.value, width));
  input.style.height = height >= cellHeight ? '' : `${height - 2}px`;
}

function layoutRenderedCells() {
  rowEls.forEach((tr, r) => cellTd[r].forEach((td, c) => layoutCellBox(td, c, r)));
  // Об'єднання зареєстроване за якорем, а його рядок може бути прихований.
  for (const [c, r] of sheetMerges) if (!rowEls[r] && cellTd[r]?.[c]) {
    syncCellElement(cellTd[r][c], c, r);
    layoutCellBox(cellTd[r][c], c, r);
  }
  syncMergeMirrors();
}

// Частини об'єднання по різні боки закріплення показують один текст, зсунутий на свою відстань
// від якоря, — разом це виглядає як одна клітинка, доки аркуш не прокручено.
function syncMergeMirrors() {
  const viewport = TablesGridViewport;
  for (const { td, input, span } of mergeMirrors) {
    const main = cellTd[span.row]?.[span.col];
    const source = cellInp[span.row]?.[span.col];
    if (!main || !source) continue;
    const [cMin, rMin, cMax, rMax] = span.merge;
    const fullHeight = viewport.rowTop(rMax + 1) - viewport.rowTop(rMin);
    const boxHeight = source.style.height ? parseFloat(source.style.height) : fullHeight - 2;
    const spare = fullHeight - 2 - boxHeight;
    const valign = describeCellLayout(cellStyles[main.dataset.id]).valign || 'middle';
    const offsetTop = valign === 'top' ? 0 : valign === 'bottom' ? spare : spare / 2;
    if (input !== source) {
      td.className = `${main.className} merge-mirror`;
      td.classList.toggle('frozen-col', span.left < TablesGridViewport.frozen().cols);
      td.style.setProperty('--cell-size', main.style.getPropertyValue('--cell-size'));
      const fill = main.style.getPropertyValue('background-color');
      if (fill) td.style.setProperty('background-color', fill, 'important');
      else td.style.removeProperty('background-color');
      input.value = source.value;
    }
    Object.assign(input.style, {
      position: 'absolute',
      width: `${viewport.colLeft(cMax + 1) - viewport.colLeft(cMin) - 2}px`,
      height: `${boxHeight}px`,
      left: `${viewport.colLeft(cMin) - viewport.colLeft(span.left)}px`,
      top: `${viewport.rowTop(rMin) - viewport.rowTop(span.top) + offsetTop}px`
    });
  }
}

function createCellInput(id, c, r, wrap, span = null) {
  const inp = document.createElement(wrap ? 'textarea' : 'input');
  inp.className = 'cell-input';
  inp.autocomplete = 'off';
  if (wrap) {
    inp.rows = 1;
    inp.spellcheck = false;
  }
  if (span && !span.main) {
    inp.readOnly = true;
    inp.tabIndex = -1;
    inp.setAttribute('aria-hidden', 'true');
    inp.addEventListener('focus', () => cellInp[r]?.[c]?.focus({ preventScroll: true }));
    return inp;
  }
  inp.id = `inp_${id}`;
  inp.setAttribute('role', 'gridcell');
  inp.setAttribute('aria-label', mergeAt(sheetMerges, c, r) ? `Об'єднана клітинка ${id}` : `Клітинка ${id}`);
  inp.setAttribute('aria-colindex', String(c + 2)); // +2: col1 = row-header
  inp.setAttribute('aria-rowindex', String(r + 1)); // +1: row1 = col-headers

  // Editing
  inp.addEventListener('focus', () => {
    if (isRebuildingGrid) return;
    if (!isSelecting && !isResizing) {
      setActive(c, r, id);
      // Cell always shows computed result; formula bar shows the raw formula.
      // User can press F2 or click formula bar to edit the formula directly.
    }
  });

  // F2 switches cell to formula-edit mode (shows raw formula in cell)
  inp.addEventListener('keydown', (ev) => {
    if (ev.key === 'F2') {
      const raw = cellData[id];
      if (String(raw || '').startsWith('=')) {
        inp.value = raw;
        try { inp.setSelectionRange(inp.value.length, inp.value.length); } catch (_) { }
        growEditedCell(c, r);
      }
    }
  });

  inp.addEventListener('input', (e) => {
    const v = String(e.target.value || '');
    if (v.length > MAX_CELL_LEN) {
      e.target.value = v.substring(0, MAX_CELL_LEN);
    }
    cellData[id] = e.target.value;
    growEditedCell(c, r);
    setDirty(true);
    persistStateToStorage();

    if (activeId === id) {
      const fb = document.getElementById('formulaBar');
      if (fb) fb.value = e.target.value;
    }
  });

  inp.addEventListener('keydown', (e) => handleKey(e, c, r));
  inp.addEventListener('blur', () => {
    // commit on blur
    if (isRebuildingGrid) return;
    recalculateAll();
    flushStateToStorage();
    setSaveBadge();
    saveToHistory();
  });

  inp.addEventListener('paste', (e) => {
    // Багатоклітинкова вставка (таби/переноси) або внутрішня вставка формул.
    const text = e.clipboardData?.getData('text/plain');
    const internal = TablesClipboard.isInternalClipboardData(e.clipboardData);
    if (!text && !internal) return;
    const multiCell = text.includes('\t') || text.includes('\n') || text.includes('\r');
    if (multiCell || internal || TablesClipboard.isInternalPaste(text)) {
      e.preventDefault();
      pasteToGrid(text, active.c, active.r, { internal });
    }
  });
  return inp;
}

// Під час введення росте лише цей рядок; решту геометрії перерахує завершення редагування.
function growEditedCell(c, r) {
  const td = cellTd[r]?.[c];
  const input = cellInp[r]?.[c];
  if (mergeMirrors.length) syncMergeMirrors();
  if (input?.tagName !== 'TEXTAREA' || td.classList.contains('merged-cell')) return;
  const viewport = TablesGridViewport;
  const layout = describeCellLayout(cellStyles[td.dataset.id]);
  const needed = TablesRowHeights.contentHeight(layout, input.value, viewport.colLeft(c + 1) - viewport.colLeft(c));
  const height = Math.max(needed, viewport.rowHeight(r));
  rowEls[r]?.style.setProperty('--row-h', `${height}px`);
  input.style.height = needed >= height ? '' : `${needed - 2}px`;
}

// Клітинка сітки (c, r). Об'єднання (span) — один td на видимій частині діапазону, що показує
// й редагує свій якір, тому й реєструється за координатами якоря.
function createGridCell(c, r, span = null) {
  const td = document.createElement('td');
  const id = getCellId(c, r);
  td.dataset.id = id;
  td.dataset.c = String(c);
  td.dataset.r = String(r);
  if (span) {
    td.colSpan = span.colSpan;
    td.rowSpan = span.rowSpan;
    td.classList.add('merged-cell');
  }

  // apply saved styles
  const styleStr = cellStyles[id];
  if (styleStr) {
    styleStringToClassList(styleStr).forEach(cls => td.classList.add(cls));
  }

  // Selection
  td.addEventListener('mousedown', (e) => {
    if (isResizing) return;
    startSel(e, c, r, id);
    // Поле може бути нижчим за клітинку: натискання поруч із ним теж починає введення.
    const field = cellInp[r]?.[c];
    if (e.button === 0 && !e.defaultPrevented && field?.style.height && e.target !== field) {
      e.preventDefault();
      field.focus({ preventScroll: true });
    }
  });
  td.addEventListener('mouseenter', () => {
    if (isFilling) { updateFill(c, r); return; }
    if (!isResizing) updateSel(c, r);
  });

  const inp = createCellInput(id, c, r, describeCellLayout(styleStr).wrap, span);
  if (span?.main !== false) {
    if (span) {
      inp.setAttribute('aria-colspan', String(span.colSpan));
      inp.setAttribute('aria-rowspan', String(span.rowSpan));
    }
    cellTd[r][c] = td;
    cellInp[r][c] = inp;
  }
  td.appendChild(inp);
  if (span?.split) mergeMirrors.push({ td, input: inp, span });
  return td;
}

// ---- Selection ----
function startSel(e, c, r, id) {
  if (e.button !== 0) return;

  const bar = document.getElementById('formulaBar');
  if (bar && document.activeElement === bar && String(bar.value || '').startsWith('=')) {
    // Insert cell ref into formula bar
    e.preventDefault();
    e.stopPropagation();
    TablesFormulaBar.insertChar(id);
    return;
  }

  isSelecting = true;
  selStart = { c, r };
  selEnd = { c, r };
  setActive(c, r, id);
  renderSel();
}

function updateSel(c, r) {
  if (!isSelecting) return;
  selEnd = { c, r };
  renderSel();
}

function setActive(c, r, id, opts = {}) {
  // Прихована клітинка об'єднання активується як його якір.
  const merge = mergeAt(sheetMerges, c, r);
  if (merge) {
    c = merge[0];
    r = merge[1];
    id = getCellId(c, r);
  }
  active = { c, r };
  activeId = id;

  const ref = document.getElementById('activeCellRef');
  if (ref) ref.value = id;
  // Повідомляємо скрінрідер про активну клітинку
  const cellVal = cellData[id] || '';
  announce(`Клітинка ${id}. ${cellVal ? 'Значення: ' + cellVal : 'Порожня'}`);

  const fb = document.getElementById('formulaBar');
  if (fb) fb.value = cellData[id] || '';

  if (!opts.keepSelection && !isSelecting) {
    selStart = selEnd = { c, r };
  }
  renderSel();
}

function renderSel() {
  // clear previous marks
  for (const td of markedCells) {
    td.classList.remove('selected-cell', 'in-range');
  }
  for (const { td } of mergeMirrors) td.classList.remove('selected-cell', 'in-range');
  markedCells = [];
  document.querySelectorAll('.row-header.header-selected, .col-header.header-selected').forEach(el => el.classList.remove('header-selected'));

  const b = getBounds();

  for (let r = b.rMin; r <= b.rMax; r++) {
    const row = cellTd[r];
    if (!row) continue;
    for (let c = b.cMin; c <= b.cMax; c++) {
      const td = row[c];
      if (!td) continue;
      td.classList.add('in-range');
      markedCells.push(td);
    }
  }

  const aTd = cellTd[active.r]?.[active.c];
  if (aTd) {
    aTd.classList.add('selected-cell');
    if (!markedCells.includes(aTd)) markedCells.push(aTd);
  }
  for (const { td, span } of mergeMirrors) {
    const main = cellTd[span.row]?.[span.col];
    for (const cls of ['selected-cell', 'in-range']) td.classList.toggle(cls, !!main?.classList.contains(cls));
  }

  const wholeRows = b.cMin === 0 && b.cMax === COL_COUNT - 1;
  const wholeCols = b.rMin === 1 && b.rMax === ROWS;
  if (wholeRows) {
    for (let rr = b.rMin; rr <= b.rMax; rr++) {
      document.querySelector(`#bodyRows .row-header[data-row="${rr}"]`)?.classList.add('header-selected');
    }
  }
  if (wholeCols) {
    for (let cc = b.cMin; cc <= b.cMax; cc++) {
      document.querySelector(`th.col-header[data-col="${cc}"]`)?.classList.add('header-selected');
    }
  }

  updateSelectionStats();
  updateToolbarState();
  positionFillHandle();
}

// ---- Keyboard / clipboard ----
function commitCell() {
  recalculateAll();
  flushStateToStorage();
  setSaveBadge();
  saveToHistory();
}

// Приховані рядки й стовпці клавіатура перестрибує. Об'єднання видно, доки видно хоч одну його клітинку.
function isCellVisible(c, r) {
  const { isColHidden, isRowHidden } = TablesGridViewport;
  const [cMin, rMin, cMax, rMax] = mergeAt(sheetMerges, c, r) || [c, r, c, r];
  return rangeAsc(cMin, cMax).some(col => !isColHidden(col)) && rangeAsc(rMin, rMax).some(row => !isRowHidden(row));
}

function visibleStep(c, r, dc, dr) {
  let at = { c, r };
  for (;;) {
    const next = mergeStep(sheetMerges, at.c, at.r, dc, dr, COL_COUNT, ROWS);
    if (next.c === at.c && next.r === at.r) return { c, r };
    if (isCellVisible(next.c, next.r)) return next;
    // Приховане об'єднання веде до якоря, а рух має лишитися у своєму стовпці чи рядку.
    at = dc ? { c: next.c, r: at.r } : { c: at.c, r: next.r };
  }
}

function nearestVisibleCell(c, r) {
  const { isColHidden, isRowHidden } = TablesGridViewport;
  const nearest = (from, first, last, isHidden) => {
    for (let step = 0; step <= last - first; step++) {
      if (from + step <= last && !isHidden(from + step)) return from + step;
      if (from - step >= first && !isHidden(from - step)) return from - step;
    }
    return from;
  };
  return isCellVisible(c, r) ? { c, r } : { c: nearest(c, 0, COL_COUNT - 1, isColHidden), r: nearest(r, 1, ROWS, isRowHidden) };
}

function focusGridCell(c, r) {
  const merge = mergeAt(sheetMerges, c, r);
  if (merge) {
    c = merge[0];
    r = merge[1];
  }
  TablesGridViewport.ensureCellVisible(r, c);
  if (!cellInp[r]?.[c]) {
    rebuildGrid({ layout: false });
    recalculateAll({ layout: false });
  }
  cellInp[r]?.[c]?.focus({ preventScroll: true });
}

function handleKey(e, c, r) {
  const inp = cellInp[r]?.[c];

  if ((e.ctrlKey || e.metaKey) && (e.key === 'Home' || e.key === 'End')) {
    e.preventDefault();
    commitCell();
    const last = e.key === 'End';
    const { c: targetC, r: targetR } = nearestVisibleCell(last ? COL_COUNT - 1 : 0, last ? ROWS : 1);
    selStart = selEnd = { c: targetC, r: targetR };
    setActive(targetC, targetR, getCellId(targetC, targetR));
    focusGridCell(targetC, targetR);
    return;
  }

  // Escape — скасувати редагування, відновити попереднє значення
  if (e.key === 'Escape') {
    e.preventDefault();
    const saved = history[historyIndex];
    if (saved) {
      // Перемикання аркуша не створює кроку історії, тож беремо аркуш, відкритий зараз, а не saved.activeSheet.
      const prevData = safeParseJSON(saved.sheets, [])[activeSheet]?.cellData || {};
      const id = getCellId(c, r);
      const prev = prevData[id] ?? '';
      if (prev === '') delete cellData[id];
      else cellData[id] = prev;
      if (inp) inp.value = prev;
      const fb = document.getElementById('formulaBar');
      if (fb && activeId === id) fb.value = prev;
    }
    inp?.blur();
    return;
  }

  // Крок з урахуванням об'єднань: за межу поточного, в інше — до його якоря.
  const step = (dc, dr) => {
    const next = visibleStep(c, r, dc, dr);
    focusGridCell(next.c, next.r);
  };

  if (e.key === 'Enter') {
    e.preventDefault();
    commitCell();
    step(0, 1);
    return;
  }

  if (e.key === 'Tab') {
    e.preventDefault();
    commitCell();
    step(e.shiftKey ? -1 : 1, 0);
    return;
  }

  // Навігація стрілками (тільки якщо клітинка не редагується або курсор на краю)
  const isAtStart = !inp || inp.selectionStart === 0;
  const isAtEnd   = !inp || inp.selectionStart === inp.value.length;

  if (e.key === 'ArrowDown') {
    e.preventDefault();
    commitCell();
    step(0, 1);
    return;
  }
  if (e.key === 'ArrowUp') {
    e.preventDefault();
    commitCell();
    step(0, -1);
    return;
  }
  if (e.key === 'ArrowRight' && isAtEnd) {
    e.preventDefault();
    commitCell();
    step(1, 0);
    return;
  }
  if (e.key === 'ArrowLeft' && isAtStart) {
    e.preventDefault();
    commitCell();
    step(-1, 0);
    return;
  }
}

function ensureGridSize(minRows, minCols) {
  const needRows = Math.max(ROWS, Number(minRows) || ROWS);
  const needCols = Math.max(COL_COUNT, Number(minCols) || COL_COUNT);

  if (needRows === ROWS && needCols === COL_COUNT) return;

  setGridSize(needRows, needCols);
  rebuildGrid();
}

// ---- Autofill (маркер заповнення) ----
let fillHandleEl = null;
let fillPreviewCells = [];

function rangeAsc(a, b) { const out = []; for (let i = a; i <= b; i++) out.push(i); return out; }
function rangeDesc(a, b) { const out = []; for (let i = a; i >= b; i--) out.push(i); return out; }

function isPlainNumberRaw(raw) {
  const s = String(raw ?? '').trim();
  if (s === '' || s.startsWith('=')) return false;
  return Number.isFinite(Number(normalizeNumberText(s)));
}

function formatFillNumber(n) {
  if (!Number.isFinite(n)) return '';
  return Number.isInteger(n) ? String(n) : String(parseFloat(n.toFixed(10)));
}

// Чисте обчислення значення для позиції seqIndex у послідовності заповнення.
// seqIndex 0..len-1 — джерело; >= len — цільові клітинки.
// Числова доріжка → арифметична прогресія; інакше — повтор зразка (для формул
// зсув посилань робить уже застосунок за patternIndex).
function computeFillRaw(sourceRaws, seqIndex) {
  const src = sourceRaws.map(v => String(v ?? ''));
  const len = src.length;
  if (len === 0) return { type: 'pattern', patternIndex: 0, raw: '' };

  if (src.every(isPlainNumberRaw)) {
    const vals = src.map(s => Number(normalizeNumberText(s)));
    const step = len >= 2 ? vals[len - 1] - vals[len - 2] : 0;
    const value = vals[len - 1] + step * (seqIndex - (len - 1));
    return { type: 'num', raw: formatFillNumber(value) };
  }

  const patternIndex = ((seqIndex % len) + len) % len;
  return { type: 'pattern', patternIndex, raw: src[patternIndex] };
}

function fillLane(sourceRaws, sourceIds, targetIds, sourcePositions, targetPositions, axisRow) {
  const len = sourceRaws.length;
  for (let t = 0; t < targetIds.length; t++) {
    const seqIndex = len + t;
    const res = computeFillRaw(sourceRaws, seqIndex);
    const targetId = targetIds[t];

    let raw;
    if (res.type === 'num') {
      raw = res.raw;
    } else if (String(res.raw).startsWith('=')) {
      const delta = targetPositions[t] - sourcePositions[res.patternIndex];
      raw = axisRow ? offsetFormulaRefs(res.raw, delta, 0) : offsetFormulaRefs(res.raw, 0, delta);
    } else {
      raw = res.raw;
    }

    if (raw === '' || raw == null) delete cellData[targetId];
    else cellData[targetId] = raw;

    // Формат теж тягнемо за зразком
    const styleSrcId = sourceIds[seqIndex % len];
    const style = cellStyles[styleSrcId];
    if (style) cellStyles[targetId] = style;
    else delete cellStyles[targetId];
  }
}

// Застосовує автозаповнення з src-діапазону в розширений target (рівно один напрям).
function applyAutoFill(src, target) {
  let axis, dir;
  if (target.rMax > src.rMax) { axis = 'v'; dir = 1; }
  else if (target.rMin < src.rMin) { axis = 'v'; dir = -1; }
  else if (target.cMax > src.cMax) { axis = 'h'; dir = 1; }
  else if (target.cMin < src.cMin) { axis = 'h'; dir = -1; }
  else return false;

  if (axis === 'v') {
    const srcRows = dir === 1 ? rangeAsc(src.rMin, src.rMax) : rangeDesc(src.rMax, src.rMin);
    const tgtRows = dir === 1 ? rangeAsc(src.rMax + 1, target.rMax) : rangeDesc(src.rMin - 1, target.rMin);
    for (let c = src.cMin; c <= src.cMax; c++) {
      fillLane(
        srcRows.map(r => cellData[getCellId(c, r)]),
        srcRows.map(r => getCellId(c, r)),
        tgtRows.map(r => getCellId(c, r)),
        srcRows, tgtRows, true
      );
    }
  } else {
    const srcCols = dir === 1 ? rangeAsc(src.cMin, src.cMax) : rangeDesc(src.cMax, src.cMin);
    const tgtCols = dir === 1 ? rangeAsc(src.cMax + 1, target.cMax) : rangeDesc(src.cMin - 1, target.cMin);
    for (let r = src.rMin; r <= src.rMax; r++) {
      fillLane(
        srcCols.map(c => cellData[getCellId(c, r)]),
        srcCols.map(c => getCellId(c, r)),
        tgtCols.map(c => getCellId(c, r)),
        srcCols, tgtCols, false
      );
    }
  }
  return true;
}

function positionFillHandle() {
  if (!gridWrap) return;
  if (!fillHandleEl) {
    fillHandleEl = document.createElement('div');
    fillHandleEl.className = 'fill-handle';
    fillHandleEl.title = 'Перетягніть, щоб заповнити';
    fillHandleEl.addEventListener('mousedown', startFill);
    attachTouchFill(fillHandleEl);
    gridWrap.appendChild(fillHandleEl);
  }

  const b = getBounds();
  const corner = mergeAt(sheetMerges, b.cMax, b.rMax);
  const td = corner ? cellTd[corner[1]]?.[corner[0]] : cellTd[b.rMax]?.[b.cMax];
  if (!td) { fillHandleEl.style.display = 'none'; return; }

  const cellRect = td.getBoundingClientRect();
  const wrapRect = gridWrap.getBoundingClientRect();
  fillHandleEl.style.display = 'block';
  // Закріплена клітинка не рухається з аркушем, тож її маркер переставляє кожна прокрутка.
  fillHandleEl.classList.toggle('is-frozen', td.classList.contains('frozen-col') || !!td.closest('.frozen-row'));
  fillHandleEl.style.left = (cellRect.right - wrapRect.left + gridWrap.scrollLeft) + 'px';
  fillHandleEl.style.top = (cellRect.bottom - wrapRect.top + gridWrap.scrollTop) + 'px';
}

function startFill(e) {
  if (e.button !== 0) return;
  e.preventDefault();
  e.stopPropagation();
  const b = getBounds();
  fillSource = { cMin: b.cMin, cMax: b.cMax, rMin: b.rMin, rMax: b.rMax };
  fillTarget = { ...fillSource };
  // Порожній зразок нема чим продовжувати, тож кут клітинки просто розтягує виділення.
  fillSelectsOnly = true;
  for (let r = b.rMin; r <= b.rMax && fillSelectsOnly; r++) {
    for (let c = b.cMin; c <= b.cMax; c++) {
      const id = getCellId(c, r);
      if (cellData[id] || cellStyles[id]) { fillSelectsOnly = false; break; }
    }
  }
  isFilling = true;
}

function cancelFill() {
  fillTarget = null;
  renderFillPreview();
  fillSource = null;
  isFilling = false;
}

// Заповнення пальцем: біля краю аркуш прокручується сам, бо другої руки на колесі немає.
function attachTouchFill(handle) {
  const EDGE_PX = 36;
  const STEP_PX = 12;
  let point = null;
  let start = null;
  let moved = false;
  let frame = 0;

  function cellUnder({ x, y }) {
    handle.style.pointerEvents = 'none';
    const td = document.elementFromPoint(x, y)?.closest('#grid td[data-id]');
    handle.style.pointerEvents = '';
    return td ? { c: Number(td.dataset.c), r: Number(td.dataset.r) } : null;
  }

  function edgeStep(value, from, to) {
    if (value < from + EDGE_PX) return -STEP_PX;
    return value > to - EDGE_PX ? STEP_PX : 0;
  }

  function follow() {
    const cell = cellUnder(point);
    if (cell) updateFill(cell.c, cell.r);
  }

  function tick() {
    frame = 0;
    if (!isFilling || !point) return;
    const rect = gridWrap.getBoundingClientRect();
    const left = gridWrap.scrollLeft;
    const top = gridWrap.scrollTop;
    gridWrap.scrollLeft += edgeStep(point.x, rect.left, rect.right);
    gridWrap.scrollTop += edgeStep(point.y, rect.top, rect.bottom);
    if (gridWrap.scrollLeft === left && gridWrap.scrollTop === top) return;
    follow();
    frame = requestAnimationFrame(tick);
  }

  function stop() {
    cancelAnimationFrame(frame);
    frame = 0;
    point = null;
  }

  handle.addEventListener('touchstart', (e) => {
    if (e.touches.length !== 1) return;
    e.preventDefault();
    start = { x: e.touches[0].clientX, y: e.touches[0].clientY };
    moved = false;
    startFill({ button: 0, preventDefault() {}, stopPropagation: () => e.stopPropagation() });
  }, { passive: false });
  handle.addEventListener('touchmove', (e) => {
    if (!isFilling) return;
    e.preventDefault();
    point = { x: e.touches[0].clientX, y: e.touches[0].clientY };
    if (!moved && Math.hypot(point.x - start.x, point.y - start.y) < 6) return;
    moved = true;
    follow();
    if (!frame) frame = requestAnimationFrame(tick);
  }, { passive: false });
  handle.addEventListener('touchend', (e) => {
    if (!isFilling) return;
    e.preventDefault();
    stop();
    if (moved) { finishFill(); return; }
    cancelFill();
    // Торкання без руху призначалося клітинці під маркером.
    const cell = cellUnder(start);
    if (cell) focusGridCell(cell.c, cell.r);
  });
  handle.addEventListener('touchcancel', () => { stop(); if (isFilling) cancelFill(); });
}

function updateFill(c, r) {
  if (!isFilling || !fillSource) return;
  const s = fillSource;
  if (fillSelectsOnly) {
    selStart = { c: c < s.cMin ? s.cMax : s.cMin, r: r < s.rMin ? s.rMax : s.rMin };
    selEnd = { c, r };
    renderSel();
    return;
  }
  const vOver = r > s.rMax ? r - s.rMax : (r < s.rMin ? s.rMin - r : 0);
  const hOver = c > s.cMax ? c - s.cMax : (c < s.cMin ? s.cMin - c : 0);

  if (vOver === 0 && hOver === 0) {
    fillTarget = { ...s };
  } else if (vOver >= hOver) {
    fillTarget = {
      cMin: s.cMin, cMax: s.cMax,
      rMin: r < s.rMin ? r : s.rMin,
      rMax: r > s.rMax ? r : s.rMax
    };
  } else {
    fillTarget = {
      rMin: s.rMin, rMax: s.rMax,
      cMin: c < s.cMin ? c : s.cMin,
      cMax: c > s.cMax ? c : s.cMax
    };
  }
  renderFillPreview();
}

function renderFillPreview() {
  for (const td of fillPreviewCells) td.classList.remove('fill-preview');
  fillPreviewCells = [];
  if (!fillTarget || !fillSource) return;

  const t = fillTarget;
  const s = fillSource;
  for (let r = t.rMin; r <= t.rMax; r++) {
    for (let c = t.cMin; c <= t.cMax; c++) {
      if (r >= s.rMin && r <= s.rMax && c >= s.cMin && c <= s.cMax) continue;
      const td = cellTd[r]?.[c];
      if (td) { td.classList.add('fill-preview'); fillPreviewCells.push(td); }
    }
  }
}

function finishFill() {
  if (!isFilling) return;
  isFilling = false;
  if (fillSelectsOnly) {
    fillSource = null;
    fillTarget = null;
    return;
  }

  for (const td of fillPreviewCells) td.classList.remove('fill-preview');
  fillPreviewCells = [];

  const target = fillTarget && [fillTarget.cMin, fillTarget.rMin, fillTarget.cMax, fillTarget.rMax];
  if (target && sheetMerges.some(merge => mergesIntersect(merge, target))) {
    fillSource = null;
    fillTarget = null;
    showInfoModal("Автозаповнення через об'єднані клітинки не підтримується. Спершу роз'єднайте клітинки.");
    return;
  }
  const did = fillTarget && applyAutoFill(fillSource, fillTarget);
  if (did) {
    selStart = { c: fillTarget.cMin, r: fillTarget.rMin };
    selEnd = { c: fillTarget.cMax, r: fillTarget.rMax };
    setActive(active.c, active.r, activeId, { keepSelection: true });
    rebuildGrid(); // разом зі значеннями заповнюється формат
    recalculateAll();
    persistStateToStorage();
    setDirty(true);
    saveToHistory();
  }

  fillSource = null;
  fillTarget = null;
}
