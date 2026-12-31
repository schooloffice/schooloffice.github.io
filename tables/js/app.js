window.TablesApp = window.TablesApp || {};

function runOfficeCommand(command) {
  return window.OfficeShell?.runCommand?.(command) || false;
}

function createShellCommands() {
  return {
    new: () => askConfirm('Створити нову таблицю? Поточні дані буде очищено.', clearAll, 'Створити'),
    open: triggerWorkbookImport,
    save: () => exportWorkbook(),
    undo: undo,
    redo: redo
  };
}

// Поле, де Delete і Backspace редагують текст. Перемикачі, повзунки й кнопки сюди не входять.
function isTextEditingTarget(el) {
  if (!el) return false;
  if (el.isContentEditable || el.tagName === 'TEXTAREA') return true;
  return el.tagName === 'INPUT' && !/^(button|checkbox|color|file|image|radio|range|reset|submit)$/.test(el.type);
}

// ---- Init ----
async function initTablesEditor() {
  const draftRestored = await loadStateFromStorage();

  // bigger default grid (але без втрати даних)
  if (ROWS < 60 || COL_COUNT < 30) {
    setGridSize(Math.max(ROWS, 60), Math.max(COL_COUNT, 30));
  }


  gridWrap = document.getElementById('gridWrap');
  insertColBtn = document.getElementById('insertColBtn');
  insertRowBtn = document.getElementById('insertRowBtn');

  TablesGridViewport.configure({
    container: gridWrap,
    onChange: view => {
      rebuildGrid({ layout: false, view });
      recalculateAll({ layout: false });
    },
    onScroll: () => {
      if (fillHandleEl?.classList.contains('is-frozen')) positionFillHandle();
    }
  });

  rebuildGrid();
  recalculateAll();
  renderSheetTabs();
  persistStateToStorage();
  initFileNameUi();
  initMenusAndToolbar();
  restoreUiState();
  window.OfficeShell?.registerCommands?.('tables', createShellCommands()) ||
    window.OfficeUI?.registerCommands?.(createShellCommands(), { source: 'tables' });

  // formula bar
  const fb = document.getElementById('formulaBar');
  if (fb) {
    fb.addEventListener('focus', () => { fb.placeholder = 'Наприклад, =SUM(A1:A5)'; });
    fb.addEventListener('blur', () => { fb.removeAttribute('placeholder'); });
    fb.addEventListener('input', (e) => {
      const v = String(e.target.value || '');
      if (v.length > MAX_CELL_LEN) e.target.value = v.substring(0, MAX_CELL_LEN);
      cellData[activeId] = e.target.value;
      setDirty(true);
      persistStateToStorage();
      // mirror to cell if currently editing
      const inp = cellInp[active.r]?.[active.c];
      if (inp && document.activeElement === inp) inp.value = e.target.value;
    });

    fb.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        recalculateAll();
        flushStateToStorage();
        setSaveBadge();
        saveToHistory();
        const inp = cellInp[active.r]?.[active.c];
        if (inp) inp.focus();
      }
    });
  }

  const nameBox = document.getElementById('activeCellRef');
  nameBox?.addEventListener('keydown', event => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    const parsed = parseCellId(nameBox.value);
    if (!parsed || parsed.r < 1 || parsed.r > ROWS || parsed.cIdx < 0 || parsed.cIdx >= COL_COUNT || !isCellVisible(parsed.cIdx, parsed.r)) {
      const hidden = parsed && parsed.r >= 1 && parsed.r <= ROWS && parsed.cIdx < COL_COUNT;
      nameBox.value = activeId;
      announce(hidden ? 'Ця клітинка в прихованому рядку або стовпці' : 'Адреса клітинки поза межами аркуша');
      return;
    }
    selStart = selEnd = { c: parsed.cIdx, r: parsed.r };
    setActive(parsed.cIdx, parsed.r, getCellId(parsed.cIdx, parsed.r));
    focusGridCell(parsed.cIdx, parsed.r);
  });

  // global mouse
  document.addEventListener('mouseup', () => {
    isSelecting = false;
    if (isFilling) finishFill();
    if (isResizing) TablesColumnSizing.finishResize();
  });

  document.addEventListener('mousemove', (e) => {
    if (isResizing && resizeCol !== null) TablesColumnSizing.resizeColumn(e);
  });

  // insert hover
  if (gridWrap) {
    gridWrap.addEventListener('mousemove', TablesStructure.updateInsertHover);
    gridWrap.addEventListener('mouseleave', TablesStructure.hideInsertButtons);
    gridWrap.addEventListener('scroll', TablesStructure.hideInsertButtons);
  }

  // Виділений у клітинці текст браузер тягнув би сам, і діапазон не виділявся б.
  document.getElementById('grid')?.addEventListener('dragstart', (e) => e.preventDefault());

  if (insertColBtn) {
    insertColBtn.addEventListener('mousedown', (e) => e.preventDefault());
    insertColBtn.addEventListener('click', (e) => {
      e.preventDefault();
      if (hoverInsertColAt === null) return;
      TablesStructure.insertColumn(hoverInsertColAt);
      TablesStructure.hideInsertButtons();
    });
  }

  if (insertRowBtn) {
    insertRowBtn.addEventListener('mousedown', (e) => e.preventDefault());
    insertRowBtn.addEventListener('click', (e) => {
      e.preventDefault();
      if (hoverInsertRowAt === null) return;
      TablesStructure.insertRow(hoverInsertRowAt);
      TablesStructure.hideInsertButtons();
    });
  }

  document.addEventListener('focusin', (e) => {
    const inp = e.target;
    if (!inp.classList?.contains('cell-input')) return;
    const td = inp.closest('td[data-id]');
    const id = td?.dataset.id;
    if (!id) return;
    const raw = cellData[id];
    if (raw !== undefined && raw !== null && raw !== '' && !String(raw).startsWith('=')) {
      inp.value = raw;
    }
  });

  TablesClipboard.initNativeClipboard();

  // keyboard shortcuts
  document.addEventListener('keydown', (e) => {
    // F4 — перемкнути тип посилання (A1 → $A$1 → A$1 → $A1) у формулі
    if (e.key === 'F4') {
      const activeEl = document.activeElement;
      if (activeEl && (activeEl.id === 'formulaBar' || activeEl.classList?.contains('cell-input'))) {
        if (TablesFormulaBar.cycleReferenceType(activeEl)) {
          e.preventDefault();
          return;
        }
      }
    }

    // Undo/redo
    if (e.ctrlKey || e.metaKey) {
      const key = window.OfficeUI.shortcutKey(e);
      if (key === 'z' && !e.shiftKey) {
        e.preventDefault();
        runOfficeCommand('undo') || undo();
        return;
      }
      if (key === 'y' || (key === 'z' && e.shiftKey)) {
        e.preventDefault();
        runOfficeCommand('redo') || redo();
        return;
      }
      if (key === 's') {
        e.preventDefault();
        if (e.shiftKey) exportWorkbook({ saveAs: true });
        else runOfficeCommand('save') || exportWorkbook();
        return;
      }
      if (key === 'n') {
        e.preventDefault();
        if (runOfficeCommand('new')) return;
        askConfirm('Створити нову таблицю? Поточні дані буде очищено.', clearAll, 'Створити');
        return;
      }
      if (key === 'o') {
        e.preventDefault();
        runOfficeCommand('open') || triggerWorkbookImport();
        return;
      }
      if (key === 'p') {
        e.preventDefault();
        window.print();
        return;
      }
      if ((key === 'f' || key === 'h') && !e.shiftKey && !e.altKey && !document.querySelector('.modal-overlay.active')) {
        e.preventDefault();
        TablesFind.open(key === 'h' ? 'replace' : 'find');
        return;
      }
      const toggle = { b: 'style-text-bold', i: 'style-text-italic', u: 'style-text-underline' }[key];
      if (toggle && !e.shiftKey && !e.altKey && !document.activeElement?.closest('[role="dialog"], .modal')) {
        e.preventDefault();
        applyToggleClass(toggle);
        return;
      }
      // Ctrl+C / Ctrl+X / Ctrl+V не скасовуємо: їх виконують нативні події copy/cut/paste
      // (див. initNativeClipboard), яким не потрібен дозвіл на буфер обміну.
    }

    // Delete / Backspace очищають клітинки, лише коли не редагують текст і не відкрито діалог.
    if (e.key === 'Delete' || e.key === 'Backspace') {
      if (isTextEditingTarget(document.activeElement) || document.querySelector('.modal-overlay.active')) return;
      e.preventDefault();
      deleteSelection();
    }
  });

  // CSV import
  const csvInput = document.getElementById('csvFileInput');
  if (csvInput) {
    csvInput.addEventListener('change', () => {
      const file = csvInput.files?.[0];
      if (!file) return;

      // Обмеження розміру файлу: 2 МБ
      if (file.size > 2 * 1024 * 1024) {
        showInfoModal('❌ Файл CSV завеликий (максимум 2 МБ). Будь ласка, оберіть менший файл.');
        csvInput.value = '';
        return;
      }

      const reader = new FileReader();
      reader.onload = () => {
        const text = String(reader.result || '');
        const rows = parseCSV(text);

        // Обмеження рядків/колонок
        if (rows.length > 500) {
          showInfoModal(`❌ Файл CSV має ${rows.length} рядків — це забагато (максимум 500).`);
          csvInput.value = '';
          return;
        }
        const cCount = rows.reduce((m, r) => Math.max(m, r.length), 0);
        if (cCount > 200) {
          showInfoModal(`❌ Файл CSV має ${cCount} колонок — це забагато (максимум 200).`);
          csvInput.value = '';
          return;
        }

        askConfirm(`Імпортувати CSV і перезаписати таблицю?\nРозмір: ${rows.length}×${cCount}`, () => {
          importCSVText(text);
        }, 'Замінити таблицю');
      };
      reader.readAsText(file);
    });
  }

  const workbookInput = document.getElementById('workbookFileInput');
  if (workbookInput) {
    workbookInput.addEventListener('change', () => {
      const file = workbookInput.files?.[0];
      if (!file) return;

      // Обмеження розміру файлу: 5 МБ
      if (file.size > 5 * 1024 * 1024) {
        showInfoModal('❌ Файл .arttab завеликий (максимум 5 МБ).');
        workbookInput.value = '';
        return;
      }

      const reader = new FileReader();
      reader.onload = () => importWorkbookText(String(reader.result || ''), file);
      reader.readAsText(file);
    });
  }

  const xlsxInput = document.getElementById('xlsxFileInput');
  if (xlsxInput) {
    xlsxInput.addEventListener('change', async () => {
      const file = xlsxInput.files?.[0];
      if (file) await window.TablesXlsxFile?.importFile?.(file);
      xlsxInput.value = '';
    });
  }

  // Confirm modal YES
  const yesBtn = document.getElementById('confirmBtnYes');
  if (yesBtn) {
    yesBtn.addEventListener('click', () => {
      if (typeof confirmFn === 'function') confirmFn();
      closeModal('confirmModal');
    });
  }

  // Initial selection
  ensureCellWithinBounds();
  setActive(active.c, active.r, activeId);

  // Initial history
  saveToHistory();
  // Відновлена чернетка — ще не файл, тож лишається незбереженою.
  if (draftRestored) setSaveBadge();
  else markWorkbookSaved();
  window.OfficeShell?.warnUnsaved?.(hasUnsavedWorkbook);
  updateSelectionStats();

  // ---- Storage overflow/warning events ----
  window.addEventListener('storage-overflow', (e) => {
    const mb = (e.detail.bytes / 1024 / 1024).toFixed(1);
    showInfoModal(`Таблиця завелика (${mb} МБ) — автозбереження вимкнено.
Збережіть дані вручну командою «Файл → Зберегти».`);
  });

  window.addEventListener('storage-warning', (e) => {
    const mb = (e.detail.bytes / 1024 / 1024).toFixed(1);
    announce(`Багато даних (${mb} МБ). Збережіть таблицю у файл.`);
  });

  // ---- Touch support (планшети / телефони) ----
  initTouchSupport();
}

function initTouchSupport() {
  const tableEl = document.getElementById('grid');
  if (!tableEl) return;

  // Рух пальцем прокручує аркуш (це робить браузер), утримання починає виділення діапазону.
  const LONG_PRESS_MS = 400;
  const MOVE_THRESHOLD_PX = 10;
  const hint = document.getElementById('rangeTouchHint');
  const hintKey = 'tables.rangeTouchHintSeen';
  let showHint = hint && !safeGetItem(hintKey);
  let press = null;      // дотик, що ще може стати натисканням або утриманням
  let selecting = null;  // виділення після утримання: { c, r, moved, x, y }
  let tapTimer = null;
  let lastTapId = null;

  function tdFromPoint(x, y) {
    return document.elementFromPoint(x, y)?.closest('td[data-id]') || null;
  }

  function cancelPress() {
    clearTimeout(press?.timer);
    press = null;
  }

  function startLongPress() {
    if (hint) hint.hidden = true;
    const { c, r, id, x, y } = press;
    press = null;
    selecting = { c, r, moved: false, x, y };
    if (document.activeElement?.classList.contains('cell-input')) document.activeElement.blur();
    // Утримання всередині вже виділеного діапазону зберігає його: меню стосується всіх клітинок.
    const b = getBounds();
    if (c >= b.cMin && c <= b.cMax && r >= b.rMin && r <= b.rMax) return;
    selStart = selEnd = { c, r };
    setActive(c, r, id, { keepSelection: true });
  }

  tableEl.addEventListener('touchstart', (e) => {
    cancelPress();
    selecting = null;
    if (e.touches.length !== 1) return;
    const touch = e.touches[0];
    const td = tdFromPoint(touch.clientX, touch.clientY);
    if (!td) return;
    press = {
      c: Number(td.dataset.c), r: Number(td.dataset.r), id: td.dataset.id,
      x: touch.clientX, y: touch.clientY, timer: null
    };
    // У клітинці, яку вже редагують, утримання лишається за браузером: курсор, вставка, лупа.
    if (!td.contains(document.activeElement)) {
      press.timer = setTimeout(startLongPress, LONG_PRESS_MS);
      if (showHint) {
        showHint = false;
        hint.hidden = false;
        announce(hint.textContent);
        safeSetItem(hintKey, '1');
        setTimeout(() => { hint.hidden = true; }, 6000);
      }
    }
  }, { passive: true });

  tableEl.addEventListener('touchmove', (e) => {
    const touch = e.touches[0];
    if (press && (e.touches.length > 1 || Math.hypot(touch.clientX - press.x, touch.clientY - press.y) > MOVE_THRESHOLD_PX)) cancelPress();
    if (e.touches.length > 1) {
      // Pinch-zoom — блокуємо тільки на таблиці
      e.preventDefault();
      return;
    }
    if (!selecting) return;

    e.preventDefault();
    const td = tdFromPoint(touch.clientX, touch.clientY);
    if (!td) return;
    const c = Number(td.dataset.c);
    const r = Number(td.dataset.r);
    if (!selecting.moved) {
      if (c === selecting.c && r === selecting.r) return;
      selecting.moved = true;
      selStart = { c: selecting.c, r: selecting.r };
      setActive(selecting.c, selecting.r, getCellId(selecting.c, selecting.r), { keepSelection: true });
    }
    if (selEnd.c === c && selEnd.r === r) return;
    selEnd = { c, r };
    renderSel();
  }, { passive: false });

  tableEl.addEventListener('touchcancel', () => {
    cancelPress();
    selecting = null;
  });

  // Android під час утримання відкриває власне меню й виділяє текст клітинки — це завадило б виділенню.
  tableEl.addEventListener('contextmenu', (e) => {
    if (selecting || press?.timer) e.preventDefault();
  });

  tableEl.addEventListener('touchend', (e) => {
    if (selecting) {
      const { c, r, moved, x, y } = selecting;
      selecting = null;
      e.preventDefault();
      if (!moved) window.TablesCellContextMenu?.open({ c, r }, x, y);
      return;
    }
    const tapped = !!press;
    cancelPress();
    if (!tapped) return;

    // Простий tap — фокус на клітинку + відкрити клавіатуру
    const touch = e.changedTouches[0];
    const td = tdFromPoint(touch.clientX, touch.clientY);
    if (!td) return;

    const c   = parseInt(td.dataset.c, 10);
    const r   = parseInt(td.dataset.r, 10);
    const id  = td.dataset.id;

    // Подвійний tap — редагування (якщо та сама клітинка)
    if (lastTapId === id) {
      clearTimeout(tapTimer);
      lastTapId = null;
      const inp = cellInp[r]?.[c];
      if (inp) {
        e.preventDefault();
        inp.focus();
        // Показуємо сиру формулу в режимі редагування
        const raw = cellData[id];
        if (raw !== undefined) inp.value = raw;
      }
      return;
    }

    lastTapId = id;
    tapTimer = setTimeout(() => { lastTapId = null; }, 400);

    selStart = { c, r };
    selEnd   = { c, r };
    setActive(c, r, id);
    renderSel();

    // На мобільному одним tapом відкриваємо клавіатуру
    const inp = cellInp[r]?.[c];
    if (inp) {
      e.preventDefault();
      inp.focus();
    }
  }, { passive: false });
}

window.TablesApp.boot = initTablesEditor;
window.initTablesApp = initTablesEditor;
