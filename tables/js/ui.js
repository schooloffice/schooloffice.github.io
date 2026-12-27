// ---- Modals ----
function showInfoModal(titleOrText, maybeText) {
  const titleEl = document.getElementById('msgTitle');
  const msgEl = document.getElementById('msgText');
  if (typeof maybeText === 'string') {
    if (titleEl) titleEl.innerText = titleOrText;
    if (msgEl) msgEl.innerText = maybeText;
  } else {
    if (titleEl) titleEl.innerText = 'Інформація';
    if (msgEl) msgEl.innerText = titleOrText;
  }
  openModal('msgModal');
}

function askConfirm(txt, cb, confirmText) {
  const el = document.getElementById('confirmText');
  const yesBtn = document.getElementById('confirmBtnYes');
  if (el) el.innerText = txt;
  if (yesBtn) yesBtn.innerText = confirmText;
  confirmFn = cb;
  openModal('confirmModal');
}

function openModal(id) {
  const el = document.getElementById(id);
  if (!el) return;
  if (window.OfficeUI?.openModal?.(el)) return;
  el.classList.remove('hidden');
  el.classList.add('active');
  el.setAttribute('aria-hidden', 'false');
}

function closeModal(id) {
  const el = document.getElementById(id);
  if (!el) return;
  if (window.OfficeUI?.closeModal?.(el)) return;
  el.classList.remove('active');
  el.classList.remove('hidden');
  el.setAttribute('aria-hidden', 'true');
}

// ---- Контекстне меню клітинок ----
function pasteFromContextMenu() {
  const hint = 'Браузер не дозволив вставлення з меню. Натисніть Ctrl+V.';
  if (!navigator.clipboard?.readText) { announce(hint); return; }
  navigator.clipboard.readText()
    .then(text => { if (text) pasteToGrid(text, active.c, active.r); })
    .catch(() => announce(hint));
}

// Контекстні меню заголовків рядків і колонок. Правий клік спершу виділяє весь рядок/колонку;
// з клавіатури (клавіша меню, Shift+F10) меню відкривається, коли виділено рядки чи колонки повністю.
function initHeaderContextMenus() {
  const surface = document.getElementById('gridWrap');
  if (!surface || !window.OfficeUI?.bindContextMenu) return;
  const selectedHeaderEl = type => document.querySelector(type === 'row'
    ? '#bodyRows .row-header.header-selected'
    : 'th.col-header.header-selected');
  const bind = (type, menuId) => window.OfficeUI.bindContextMenu({
    surface,
    menu: document.getElementById(menuId),
    resolve(event) {
      const th = event.target.closest?.(type === 'row' ? '#bodyRows .row-header[data-row]' : 'th.col-header[data-col]');
      if (th && surface.contains(th)) {
        const index = Number(type === 'row' ? th.dataset.row : th.dataset.col);
        // Правий клік по одному з кількох виділених заголовків: дія стосується їх усіх.
        const range = type === 'row' ? TablesStructure.getWholeRowSelectionRange() : TablesStructure.getWholeColSelectionRange();
        if (range && range.end > range.start && index >= range.start && index <= range.end) return { type, index: null };
        if (type === 'row') { selStart = { c: 0, r: index }; selEnd = { c: COL_COUNT - 1, r: index }; setActive(active.c, index, getCellId(active.c, index), { keepSelection: true }); }
        else { selStart = { c: index, r: 1 }; selEnd = { c: index, r: ROWS }; setActive(index, active.r, getCellId(index, active.r), { keepSelection: true }); }
        renderSel();
        return { type, index };
      }
      // Клавіатура: контекст береться з уже виділених заголовків.
      const fromKeyboard = event.button !== 2;
      if (!fromKeyboard || !selectedHeaderEl(type)) return null;
      if (type === 'col' && !TablesStructure.getWholeColSelectionRange()) return null;
      if (type === 'row' && (!TablesStructure.getWholeRowSelectionRange() || TablesStructure.getWholeColSelectionRange())) return null;
      return { type, index: null };
    },
    anchor(ctx) {
      const el = ctx && selectedHeaderEl(ctx.type);
      const rect = el?.getBoundingClientRect();
      return rect ? { x: rect.left + 8, y: rect.bottom - 4 } : null;
    },
    onAction(action, ctx) {
      // index === null: діємо по поточному виділенню (див. dispatchUiAction).
      headerMenuState = ctx?.index == null ? null : ctx;
      try { dispatchUiAction(action); } finally { headerMenuState = null; }
    }
  });
  bind('col', 'colHeaderMenu');
  bind('row', 'rowHeaderMenu');
}

function initCellContextMenu() {
  const surface = document.getElementById('gridWrap');
  const menu = document.getElementById('cellContextMenu');
  if (!surface || !menu || !window.OfficeUI?.bindContextMenu) return;
  const inSelection = (c, r) => {
    const b = getBounds();
    return c >= b.cMin && c <= b.cMax && r >= b.rMin && r <= b.rMax;
  };
  // Права кнопка всередині виділеного діапазону не фокусує клітинку і не скидає виділення.
  surface.addEventListener('mousedown', (e) => {
    if (e.button !== 2) return;
    const td = e.target.closest?.('td[data-id]');
    if (td && inSelection(Number(td.dataset.c), Number(td.dataset.r))) e.preventDefault();
  }, true);
  // Ctrl+клацання відкриває адресу HYPERLINK; звичайне, як завжди, лише виділяє клітинку.
  surface.addEventListener('click', (e) => {
    if (e.button !== 0 || !(e.ctrlKey || e.metaKey)) return;
    const td = e.target.closest?.('td[data-id]');
    if (td && TablesCalculation.openCellHyperlink(td.dataset.id)) e.preventDefault();
  });
  window.TablesCellContextMenu = window.OfficeUI.bindContextMenu({
    surface,
    menu,
    resolve(event) {
      const td = event.target.closest?.('td[data-id]');
      if (!td || !surface.contains(td)) return null;
      // Редагування тексту в клітинці (виділено частину тексту) лишає меню браузера.
      const input = td.querySelector('.cell-input');
      if (input && document.activeElement === input && input.selectionStart !== input.selectionEnd) return null;
      const c = Number(td.dataset.c);
      const r = Number(td.dataset.r);
      if (!inSelection(c, r)) {
        selStart = selEnd = { c, r };
        setActive(c, r, td.dataset.id);
      }
      return { c, r };
    },
    prepare(el) {
      const b = getBounds();
      const range = [b.cMin, b.rMin, b.cMax, b.rMax];
      const multi = b.cMin !== b.cMax || b.rMin !== b.rMax;
      const exact = sheetMerges.some(m => m[0] === b.cMin && m[1] === b.rMin && m[2] === b.cMax && m[3] === b.rMax);
      const hasMerge = sheetMerges.some(m => mergesIntersect(m, range));
      const hide = (action, hidden) => { const item = el.querySelector(`[data-context-action="${action}"]`); if (item) item.hidden = hidden; };
      hide('merge-toggle', !multi || exact);
      hide('unmerge-cells', !hasMerge);
      hide('open-hyperlink', !TablesCalculation.hyperlinkOfCell(getCellId(active.c, active.r)));
      hide('sort-asc', b.rMin === b.rMax);
      hide('sort-desc', b.rMin === b.rMax);
    },
    anchor() {
      const rect = cellTd[active.r]?.[active.c]?.getBoundingClientRect();
      return rect ? { x: rect.left + 8, y: rect.bottom - 4 } : null;
    },
    onAction(action) {
      if (action === 'paste') pasteFromContextMenu();
      else dispatchUiAction(action);
    }
  });
}

// ---- Themes ----
const themes = {
  blue: { headerCls: 'bg-blue-600', th: '#e2e8f0', text: '#334155' },
  green: { headerCls: 'bg-green-600', th: '#dcfce7', text: '#14532d' },
  pink: { headerCls: 'bg-pink-500', th: '#fce7f3', text: '#831843' }
};
let currentTheme = 'blue';


function normalizeFileName(value) {
  return String(value || DEFAULT_WORKBOOK_NAME).trim().replace(/[\/:*?"<>|]+/g, '_').slice(0, 80) || DEFAULT_WORKBOOK_NAME;
}

function updateFileNameUi() {
  const el = document.getElementById('fileName');
  if (el) el.textContent = workbookName;
}

function persistUiState() {
  safeSetItem(UI_STORAGE_KEY, JSON.stringify({ zoom: currentZoom }));
}

function restoreUiState() {
  updateFileNameUi();

  const ui = safeParseJSON(safeGetItem(UI_STORAGE_KEY), {});
  if (ui && ui.zoom) setZoom(Number(ui.zoom));
  else setZoom(100);
  window.OfficeUI?.bindZoom({ get: () => currentZoom, set: setZoom });
}

function initFileNameUi() {
  const el = document.getElementById('fileName');
  if (!el) return;
  el.addEventListener('click', editWorkbookName);
  el.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      editWorkbookName();
    }
  });
}

async function editWorkbookName() {
  const next = await window.OfficeStorage.confirmAction({
    title: 'Назва таблиці',
    message: 'Так називатиметься файл під час збереження.',
    confirmText: 'Перейменувати',
    danger: false,
    input: workbookName
  });
  if (next === false) return;
  workbookName = normalizeFileName(next);
  updateFileNameUi();
  persistStateToStorage();
  setDirty(true);
}

function initMenusAndToolbar() {
  if (!menusInitialized) {
    document.querySelectorAll('.menu-title').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const menuName = btn.dataset.menu;
        const expanded = btn.getAttribute('aria-expanded') === 'true';
        closeAllMenus();
        if (!expanded) openMenu(menuName);
      });
    });

    document.addEventListener('click', (e) => {
      if (!e.target.closest('.menu-item-wrap')) closeAllMenus();
      if (!e.target.closest('.palette-wrap')) closeAllPalettes();
    });

    document.querySelectorAll('[data-action]').forEach(btn => {
      btn.addEventListener('click', (e) => {
        const action = btn.dataset.action;
        if (!action) return;
        if (!btn.closest('.statusbar')) closeAllMenus();
        dispatchUiAction(action);
      });
    });

    document.querySelectorAll('.palette-toggle').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        togglePalette(btn.dataset.palette);
      });
    });

    buildPalettes();
    document.getElementById('textNoColor')?.addEventListener('click', clearTextColorStyles);
    document.getElementById('fillNoColor')?.addEventListener('click', clearFillStyles);
    document.getElementById('numberFormatSelect')?.addEventListener('change', (e) => applyNumberFormat(String(e.target.value || '')));
    document.querySelectorAll('[data-close-modal]').forEach(btn => {
      btn.addEventListener('click', () => closeModal(btn.dataset.closeModal));
    });

    initHeaderContextMenus();
    initCellContextMenu();
    menusInitialized = true;
  }
  updateToolbarState();
}

function openMenu(name) {
  document.querySelector(`.menu-dropdown[data-menu="${name}"]`)?.classList.add('open');
  document.querySelector(`.menu-title[data-menu="${name}"]`)?.setAttribute('aria-expanded', 'true');
}

function closeAllMenus() {
  document.querySelectorAll('.menu-dropdown').forEach(el => el.classList.remove('open'));
  document.querySelectorAll('.menu-title').forEach(el => el.setAttribute('aria-expanded', 'false'));
}

function togglePalette(name) {
  document.querySelectorAll('.palette-popover').forEach(pop => {
    const isTarget = pop.id === `${name}Palette`;
    if (isTarget) pop.toggleAttribute('hidden', !pop.hasAttribute('hidden') ? true : false);
    else pop.setAttribute('hidden', '');
  });
  document.querySelectorAll('.palette-toggle').forEach(btn => {
    const expanded = btn.dataset.palette === name && !document.getElementById(`${name}Palette`)?.hasAttribute('hidden');
    btn.setAttribute('aria-expanded', expanded ? 'true' : 'false');
  });
}

function closeAllPalettes() {
  document.querySelectorAll('.palette-popover').forEach(pop => pop.setAttribute('hidden', ''));
  document.querySelectorAll('.palette-toggle').forEach(btn => btn.setAttribute('aria-expanded', 'false'));
}

function buildPalettes() {
  mountPalette('textSwatches', [
    ['style-text-slate', '#334155'], ['style-text-red', '#dc2626'], ['style-text-orange', '#ea580c'], ['style-text-amber', '#d97706'],
    ['style-text-green', '#16a34a'], ['style-text-teal', '#0f766e'], ['style-text-blue', '#2563eb'], ['style-text-indigo', '#4f46e5'],
    ['style-text-purple', '#7c3aed'], ['style-text-pink', '#db2777'], ['style-text-brown', '#92400e']
  ], applyTextColorClass);

  mountPalette('fillSwatches', [
    ['style-bg-yellow', '#fef9c3'], ['style-bg-green', '#dcfce7'], ['style-bg-red', '#fee2e2'], ['style-bg-blue', '#dbeafe'],
    ['style-bg-indigo', '#e0e7ff'], ['style-bg-purple', '#ede9fe'], ['style-bg-pink', '#fce7f3'], ['style-bg-orange', '#ffedd5'],
    ['style-bg-gray', '#f1f5f9'], ['style-bg-teal', '#ccfbf1']
  ], applyFillColorClass);
}

function mountPalette(id, items, handler) {
  const host = document.getElementById(id);
  if (!host) return;
  host.innerHTML = '';
  items.forEach(([cls, color]) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'palette-swatch';
    btn.style.setProperty('--swatch', color);
    btn.setAttribute('aria-label', color);
    btn.addEventListener('click', () => handler(cls));
    host.appendChild(btn);
  });
}

function dispatchUiAction(action) {
  const runOfficeCommand = command => window.OfficeUI?.runCommand?.(command);
  if (action === 'new' && runOfficeCommand('new')) return;
  switch (action) {
    case 'new': askConfirm('Створити нову таблицю? Поточні дані буде очищено.', clearAll, 'Створити'); break;
    case 'open-workbook': runOfficeCommand('open') || triggerWorkbookImport(); break;
    case 'save-workbook': runOfficeCommand('save') || exportWorkbook(); break;
    case 'save-workbook-as': exportWorkbook({ saveAs: true }); break;
    case 'import-xlsx': window.TablesXlsxFile?.triggerImport?.(); break;
    case 'export-xlsx': window.TablesXlsxFile?.exportWorkbook?.(); break;
    case 'import-csv': triggerCSVImport(); break;
    case 'export-csv': exportCSV(); break;
    case 'print': window.print(); break;
    case 'undo': runOfficeCommand('undo') || undo(); break;
    case 'redo': runOfficeCommand('redo') || redo(); break;
    case 'cut': TablesClipboard.runClipboardCommand('cut'); break;
    case 'copy': TablesClipboard.runClipboardCommand('copy'); break;
    case 'paste': navigator.clipboard?.readText().then(text => { if (text) pasteToGrid(text, active.c, active.r); }).catch(() => showInfoModal('Браузер не дозволив вставлення з буфера обміну.')); break;
    case 'clear-selection': deleteSelection(); break;
    case 'find': TablesFind.open('find'); break;
    case 'replace': TablesFind.open('replace'); break;
    case 'insert-row-above': {
      const target = headerMenuState?.type === 'row' ? headerMenuState.index : (TablesStructure.getWholeRowSelectionRange()?.start || active.r);
      TablesStructure.insertRow(target);
      break;
    }
    case 'insert-row-below': {
      const range = TablesStructure.getWholeRowSelectionRange();
      const target = headerMenuState?.type === 'row' ? headerMenuState.index + 1 : ((range?.end || active.r) + 1);
      TablesStructure.insertRow(target);
      break;
    }
    case 'delete-row': {
      const range = headerMenuState?.type === 'row' ? { start: headerMenuState.index, end: headerMenuState.index } : (TablesStructure.getWholeRowSelectionRange() || { start: active.r, end: active.r });
      TablesStructure.deleteRow(range.start, range.end - range.start + 1);
      break;
    }
    case 'insert-col-left': {
      const target = headerMenuState?.type === 'col' ? headerMenuState.index : (TablesStructure.getWholeColSelectionRange()?.start ?? active.c);
      TablesStructure.insertColumn(target);
      break;
    }
    case 'insert-col-right': {
      const range = TablesStructure.getWholeColSelectionRange();
      const target = headerMenuState?.type === 'col' ? headerMenuState.index + 1 : ((range?.end ?? active.c) + 1);
      TablesStructure.insertColumn(target);
      break;
    }
    case 'delete-col': {
      const range = headerMenuState?.type === 'col' ? { start: headerMenuState.index, end: headerMenuState.index } : (TablesStructure.getWholeColSelectionRange() || { start: active.c, end: active.c });
      TablesStructure.deleteColumn(range.start, range.end - range.start + 1);
      break;
    }
    case 'chart': TablesCharts.makeChart(); break;
    case 'style-bold': applyToggleClass('style-text-bold'); break;
    case 'style-italic': applyToggleClass('style-text-italic'); break;
    case 'style-underline': applyToggleClass('style-text-underline'); break;
    case 'style-strike': applyToggleClass('style-text-strike'); break;
    case 'align-left': applyAlignmentClass('style-align-left'); break;
    case 'align-center': applyAlignmentClass('style-align-center'); break;
    case 'align-right': applyAlignmentClass('style-align-right'); break;
    case 'valign-top': applyVerticalAlign('style-valign-top'); break;
    case 'valign-middle': applyVerticalAlign('style-valign-middle'); break;
    case 'valign-bottom': applyVerticalAlign('style-valign-bottom'); break;
    case 'wrap-text': toggleWrapText(); break;
    case 'hide-rows': TablesStructure.hideSelectedLines('row'); break;
    case 'show-rows': TablesStructure.showHiddenLines('row'); break;
    case 'hide-cols': TablesStructure.hideSelectedLines('col'); break;
    case 'show-cols': TablesStructure.showHiddenLines('col'); break;
    case 'freeze-at-cell': TablesStructure.freezeAtActiveCell(); break;
    case 'freeze-row': TablesStructure.setFreezePanes(1, freezePanes.cols); break;
    case 'freeze-col': TablesStructure.setFreezePanes(freezePanes.rows, 1); break;
    case 'unfreeze': TablesStructure.setFreezePanes(0, 0); break;
    case 'toggle-border': toggleStyle('style-border-all'); break;
    case 'merge-toggle': toggleMergeSelection(); break;
    case 'unmerge-cells': unmergeSelection(); break;
    case 'clear-fill': clearFillStyles(); break;
    case 'clear-text-color': clearTextColorStyles(); break;
    case 'cell-format': openCellFormatDialog(); break;
    case 'cond-format': TablesConditionalFormatting.openCondFormatModal(); break;
    case 'filter': TablesFilter.openFilterModal(); break;
    case 'clear-filter': TablesFilter.clearRowFilter(); break;
    case 'named-ranges': TablesNamedRanges.openDialog(); break;
    case 'open-hyperlink': TablesCalculation.openCellHyperlink(getCellId(active.c, active.r)); break;
    case 'functions': TablesFormulaHelp.openDialog(); break;
    case 'func-sum': applyFunc('SUM'); break;
    case 'func-avg': applyFunc('AVERAGE'); break;
    case 'func-max': applyFunc('MAX'); break;
    case 'func-min': applyFunc('MIN'); break;
    case 'func-count': applyFunc('COUNT'); break;
    case 'sort-asc': sortSelection(false); break;
    case 'sort-desc': sortSelection(true); break;
    case 'autofit': autoFitColumns(); break;
    case 'zoom-90': setZoom(90); break;
    case 'zoom-100': setZoom(100); break;
    case 'zoom-115': setZoom(115); break;
    case 'zoom-130': setZoom(130); break;
    case 'open-starter': TablesWorkbookFile.openStarterWorkbook(); break;
    case 'shortcuts': showInfoModal('Клавіатурні скорочення', `Ctrl+S — зберегти .arttab
Ctrl+Shift+S — зберегти як…
Ctrl+O — відкрити .arttab
Ctrl+N — нова таблиця
Ctrl+P — друк
Ctrl+Z / Ctrl+Y — скасувати / повернути
Ctrl+F / Ctrl+H — знайти / знайти й замінити
Delete — очистити виділені клітинки
Enter / Tab — перехід між клітинками
F2 — редагувати формулу в клітинці
F4 — тип посилання у формулі: A1 → $A$1 → A$1 → $A1`); break;
    case 'about': showInfoModal('Про ПЛЮС Таблиці', `ПЛЮС Таблиці — шкільний табличний редактор у стилі Офіс ПЛЮС.

У цій версії додано:
• кілька аркушів і міжаркушеві посилання (Аркуш2!A1)
• абсолютні посилання ($A$1) і клавішу F4
• іменовані діапазони: =SUM(Витрати)
• копіювання формул та автозаповнення (маркер)
• умовні функції COUNTIF, SUMIF, AVERAGEIF, COUNTIFS, SUMIFS, AVERAGEIFS, MAXIFS, MINIFS (у критеріях: ">5", "<>а", "а*", "?б")
• пошук: VLOOKUP, HLOOKUP, INDEX, MATCH; помилки й перевірки: IFERROR, IFNA, ISBLANK, ISNUMBER, ISTEXT, ISERROR
• рейтинг: RANK, LARGE, SMALL, COUNTBLANK; математика: ROUNDUP, ROUNDDOWN, TRUNC, SIGN, PRODUCT, SUMPRODUCT, RAND, RANDBETWEEN, PI, EXP, LN, LOG, LOG10
• текст: LEN, LEFT, RIGHT, MID, CONCAT, CONCATENATE, TEXTJOIN, UPPER, LOWER, PROPER, TRIM, SUBSTITUTE, REPLACE, FIND, SEARCH, REPT, EXACT, TEXT ("0", "0.00", "#,##0", "0%", "dd.mm.yyyy")
• дати: YEAR, MONTH, DAY, WEEKDAY, DATEDIF ("y", "m", "d")
• статистика: STDEV, VAR, MODE, CORREL, QUARTILE, PERCENTILE, SUBTOTAL
• тригонометрія й арифметика: SIN, COS, TAN, RADIANS, DEGREES, FACT, GCD, LCM, COMBIN, ROMAN та інші; степінь ^, з'єднання тексту &
• посилання: ROW, COLUMN, CHOOSE, OFFSET, INDIRECT, HYPERLINK (http, https, mailto)
• час і дата: TIME, HOUR, MINUTE, SECOND, EDATE, EOMONTH, DAYS, WEEKNUM, NETWORKDAYS
• фінансові функції PV, FV, PMT, NPV, IRR, NPER, RATE: сплачене — від'ємне, ставка — за період
• усі функції з описом: «Допомога → Довідка функцій…»
• дати TODAY, NOW, DATE і формат дати
• умовне форматування за правилом
• вирівнювання за типом даних
• сортування діапазону, формати чисел
• кольори тексту й заливки, діаграми
• збереження у формат .arttab
• імпорт та експорт XLSX: аркуші, дані, базові формули й оформлення`); break;
  }
}
