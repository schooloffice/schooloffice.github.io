'use strict';

// ---- Пошук і заміна в аркуші або книзі ----
// Шукаємо в моделі, а не в DOM: віртуалізована сітка малює лише видиме вікно.
// Один збіг — одна клітинка.

const TablesFind = (() => {
  const MATCH_CLASS = 'find-match';
  const LIVE_DELAY_MS = 150;

  const modal = document.getElementById('findModal');
  const findInput = document.getElementById('findInput');
  const replaceInput = document.getElementById('replaceInput');
  const statusEl = document.getElementById('findStatus');

  let cache = null;  // { key, stamp, matches, idsBySheet }
  let shown = null;  // збіг, показаний останнім: { key, sheet, id }
  let painted = [];
  let busy = false;
  let liveTimer = 0;

  function isOpen() {
    return !!modal?.classList.contains('active');
  }

  function dialogOptions() {
    return {
      matchCase: !!document.getElementById('findMatchCase')?.checked,
      scope: document.getElementById('findScope')?.value === 'book' ? 'book' : 'sheet'
    };
  }

  // Аргументи API необов'язкові: без них беремо поля діалогу.
  function makeRequest(query = findInput?.value, options = dialogOptions()) {
    const request = { query: String(query ?? ''), matchCase: !!options.matchCase, scope: options.scope === 'book' ? 'book' : 'sheet' };
    request.key = JSON.stringify([request.query, request.matchCase, request.scope]);
    return request;
  }

  // ---- Пошук у моделі ----
  // Позиції в згорнутому й сирому тексті мають збігатися, тож рядок, довжина якого змінилася
  // (İ → i̇) або де регістр залежить від сусідів (Σ), згортаємо посимвольно.
  function foldText(text, matchCase) {
    if (matchCase) return text;
    const lower = text.toLocaleLowerCase('uk');
    if (lower.length === text.length && !text.includes('Σ')) return lower;
    let out = '';
    for (const ch of text.split('')) {
      const folded = ch.toLocaleLowerCase('uk');
      out += folded.length === 1 ? folded : ch;
    }
    return out;
  }

  // formatDisplayValue читає лише td.classList, тож вистачає одного елемента на рядок стилів;
  // null — стиль без числового формату.
  function formatCarrier(style, carriers) {
    if (!style) return null;
    if (!carriers.has(style)) {
      const classes = styleStringToClassList(style);
      const formatted = classes.some(cls => NUMBER_FORMAT_CLASSES.includes(cls) || window.TablesNumberFormat?.isToken(cls));
      const carrier = formatted ? document.createElement('span') : null;
      if (carrier) carrier.className = classes.join(' ');
      carriers.set(style, carrier);
    }
    return carriers.get(style);
  }

  function formulaResult(raw) {
    try {
      calcDepth = 0;
      return { value: evaluateFormula(raw.substring(1)), error: false };
    } catch (error) {
      return { value: error?.message || '#VALUE!', error: true };
    }
  }

  function collectSheet(index, needle, matchCase, carriers, out) {
    const sheet = sheets[index];
    if (!sheet) return;
    const data = sheet.cellData || {};
    const styles = sheet.cellStyles || {};
    const cols = buildCols(sheet.cols);
    const has = text => foldText(text, matchCase).includes(needle);

    pushEvalContext({ data, rows: sheet.rows, cols: sheet.cols });
    try {
      for (let r = 1; r <= sheet.rows; r++) {
        for (let c = 0; c < sheet.cols; c++) {
          const id = cols[c] + r;
          const value = data[id];
          if (value === undefined || value === null || value === '') continue;
          const raw = String(value);
          let replaceable = false;
          if (raw.startsWith('=')) {
            const result = formulaResult(raw);
            const carrier = result.error ? null : formatCarrier(styles[id], carriers);
            if (!has(carrier ? formatDisplayValue(result.value, carrier) : String(result.value ?? ''))) continue;
          } else if (has(raw)) {
            replaceable = true;
          } else {
            const carrier = formatCarrier(styles[id], carriers);
            if (!carrier || !has(formatDisplayValue(raw, carrier))) continue;
          }
          // Значення під об'єднанням не видно, тож і не шукаємо.
          if (isMergeCovered(sheet.merges, c, r)) continue;
          out.push({ sheet: index, id, c, r, replaceable });
        }
      }
    } finally {
      popEvalContext();
      calcDepth = 0;
    }
  }

  function collect(query, { matchCase = false, scope = 'sheet' } = {}) {
    query = String(query ?? '');
    if (!query) return [];
    syncActiveSheetFromGlobals();
    const needle = foldText(query, matchCase);
    const carriers = new Map();
    const out = [];
    if (scope === 'book') sheets.forEach((_, index) => collectSheet(index, needle, matchCase, carriers, out));
    else collectSheet(activeSheet, needle, matchCase, carriers, out);
    return out;
  }

  // Поки діалог відкритий, дані змінюють лише заміна й undo/redo — обидва міняють крок історії.
  function currentStamp(request) {
    return [sheets, history[historyIndex], request.scope === 'sheet' ? activeSheet : -1];
  }

  function cacheIsFresh(request) {
    return !!cache && cache.key === request.key && currentStamp(request).every((part, i) => part === cache.stamp[i]);
  }

  function matchesFor(request, { fresh = false } = {}) {
    if (fresh || !isOpen() || !cacheIsFresh(request)) {
      const matches = collect(request.query, request);
      const idsBySheet = new Map();
      for (const match of matches) {
        if (!idsBySheet.has(match.sheet)) idsBySheet.set(match.sheet, new Set());
        idsBySheet.get(match.sheet).add(match.id);
      }
      cache = { key: request.key, stamp: currentStamp(request), matches, idsBySheet };
    }
    return cache.matches;
  }

  // ---- Підсвітка ----
  function unpaint() {
    for (const td of painted) td.classList.remove(MATCH_CLASS);
    painted = [];
  }

  function highlight() {
    unpaint();
    const ids = isOpen() ? cache?.idsBySheet.get(activeSheet) : null;
    if (!ids) return;
    for (const row of cellTd) {
      row?.forEach(td => {
        if (!ids.has(td.dataset.id)) return;
        td.classList.add(MATCH_CLASS);
        painted.push(td);
      });
    }
  }

  // Викликається після кожної перебудови сітки й перерахунку.
  function paint() {
    if (busy || !isOpen()) return;
    const request = makeRequest();
    if (request.query && !cacheIsFresh(request)) refresh();
    else highlight();
  }

  // Проміжні перебудови сітки під час операції не мають запускати пошук наново.
  function runBusy(action) {
    const outer = busy;
    busy = true;
    try { return action(); }
    finally { busy = outer; }
  }

  // ---- Стан і повідомлення ----
  function setStatus(text) {
    if (statusEl) statusEl.textContent = text;
  }

  function report({ empty = false, total = 0, current = -1, replaced, skipped = 0, hidden = false, all = false }) {
    const parts = [];
    if (empty) parts.push('Введіть текст для пошуку.');
    else {
      if (replaced !== undefined) parts.push(`Замінено: ${replaced}.`);
      if (skipped) parts.push(`Не змінено формул і відформатованих значень: ${skipped}.`);
      if (current >= 0) parts.push(`Збіг ${current + 1} з ${total}.`);
      else if (!total) parts.push(replaced ? 'Більше збігів немає.' : 'Нічого не знайдено.');
      else if (!(all && skipped)) parts.push(`Збігів: ${total}.`);
      if (hidden) parts.push('Клітинка в прихованому рядку або стовпці.');
    }
    setStatus(parts.join(' '));
    return { total, current, ...(replaced === undefined ? {} : { replaced, skipped }) };
  }

  function reportEmpty() {
    shown = null;
    cache = null;
    unpaint();
    return report({ empty: true });
  }

  function shownIndex(request, matches) {
    if (!shown || shown.key !== request.key || shown.sheet !== activeSheet || shown.id !== activeId) return -1;
    return matches.findIndex(match => match.sheet === shown.sheet && match.id === shown.id);
  }

  function isHiddenCell(match) {
    return hiddenRows.includes(match.r) || hiddenCols.includes(match.c)
      || (!!rowFilter && !filterMatches(rowFilter, filterCellValue(rowFilter.col, match.r)));
  }

  // ---- Перехід до збігу ----
  // Як focusGridCell, але фокус лишається в діалозі.
  function showMatch(match, request) {
    runBusy(() => {
      if (match.sheet !== activeSheet) switchToSheet(match.sheet);
      const { c, r, id } = match;
      setActive(c, r, id);
      TablesGridViewport.ensureCellVisible(r, c);
      if (!cellInp[r]?.[c] && TablesGridViewport.isVirtualized()) {
        rebuildGrid(TablesGridViewport.range(ROWS, COL_COUNT));
        recalculateAll();
      }
      // Модельні розміри наближені: справжня клітинка може трохи виступати за край вікна.
      cellTd[r]?.[c]?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    });
    shown = { key: request.key, sheet: match.sheet, id: match.id };
    highlight();
  }

  function comparePosition(match, from) {
    return (match.sheet - from.sheet) || (match.r - from.r) || (match.c - from.c);
  }

  // Наступний збіг за напрямом; за краєм пошук продовжується з іншого боку.
  function neighbourIndex(matches, from, direction, inclusive) {
    const fits = match => {
      const order = comparePosition(match, from) * direction;
      return order > 0 || (inclusive && order === 0);
    };
    if (direction > 0) return Math.max(0, matches.findIndex(fits));
    // Збіги впорядковано, тож останній придатний стоїть під номером «кількість придатних − 1».
    return (matches.filter(fits).length || matches.length) - 1;
  }

  function step(request, direction, { inclusive, ...details } = {}) {
    const matches = matchesFor(request);
    if (!matches.length) {
      shown = null;
      highlight();
      return report({ ...details });
    }
    const from = { sheet: activeSheet, r: active.r, c: active.c };
    // Активну клітинку пропускаємо, лише коли її вже показано як збіг.
    const index = neighbourIndex(matches, from, direction, inclusive ?? shownIndex(request, matches) < 0);
    showMatch(matches[index], request);
    return report({ ...details, total: matches.length, current: index, hidden: isHiddenCell(matches[index]) });
  }

  function find(direction, query, options) {
    clearTimeout(liveTimer);
    const request = makeRequest(query, options);
    return request.query ? step(request, direction) : reportEmpty();
  }

  function findNext(query, options) {
    return find(1, query, options);
  }

  function findPrevious(query, options) {
    return find(-1, query, options);
  }

  function refresh(query, options) {
    clearTimeout(liveTimer);
    const request = makeRequest(query, options);
    if (!request.query) {
      shown = null;
      cache = null;
      unpaint();
      setStatus('');
      return { total: 0, current: -1 };
    }
    const matches = matchesFor(request, { fresh: true });
    const current = shownIndex(request, matches);
    if (current < 0) shown = null;
    highlight();
    return report({ total: matches.length, current, hidden: current >= 0 && isHiddenCell(matches[current]) });
  }

  // ---- Заміна ----
  function replaceInCell(match, request, replacement) {
    if (!match.replaceable) return false;
    const data = sheets[match.sheet].cellData;
    const raw = String(data[match.id]);
    const haystack = foldText(raw, request.matchCase);
    const needle = foldText(request.query, request.matchCase);
    let result = '';
    let from = 0;
    for (let at = haystack.indexOf(needle); at !== -1; at = haystack.indexOf(needle, from)) {
      result += raw.slice(from, at) + replacement;
      from = at + needle.length;
    }
    result += raw.slice(from);
    if (result.length > MAX_CELL_LEN) return false;
    if (result === '') delete data[match.id];
    else data[match.id] = result;
    return true;
  }

  // Уся операція — один крок undo.
  function replaceMatches(matches, request, replacement) {
    if (!matches.some(match => match.replaceable)) return 0;
    let replaced = 0;
    runBusy(() => {
      // Скасовані кроки відкидаємо одразу, інакше saveToHistory() додав би дублікат поточного стану.
      if (historyIndex < history.length - 1) history = history.slice(0, historyIndex + 1);
      saveToHistory();
      for (const match of matches) {
        if (replaceInCell(match, request, replacement)) replaced++;
      }
      if (!replaced) return;
      recalculateAll();
      persistStateToStorage();
      setSaveBadge();
      saveToHistory();
    });
    cache = null;
    return replaced;
  }

  function replaceCurrent(query, replacement = replaceInput?.value, options) {
    clearTimeout(liveTimer);
    const request = makeRequest(query, options);
    if (!request.query) return reportEmpty();
    const matches = matchesFor(request, { fresh: true });
    const match = matches[shownIndex(request, matches)];
    // Як у Word: перше натискання лише показує збіг, який буде замінено.
    if (!match) return step(request, 1);
    const replaced = replaceMatches([match], request, String(replacement ?? ''));
    return step(request, 1, { inclusive: false, replaced, skipped: 1 - replaced });
  }

  function replaceAll(query, replacement = replaceInput?.value, options) {
    clearTimeout(liveTimer);
    const request = makeRequest(query, options);
    if (!request.query) return reportEmpty();
    const matches = matchesFor(request, { fresh: true });
    const replaced = replaceMatches(matches, request, String(replacement ?? ''));
    shown = null;
    const rest = matchesFor(request);
    highlight();
    return report({ total: rest.length, replaced, skipped: matches.length - replaced, all: true });
  }

  // ---- Діалог ----
  function focusField(mode) {
    const field = mode === 'replace' && findInput.value ? replaceInput : findInput;
    field.focus();
    field.select();
  }

  function open(mode = 'find') {
    if (!modal) return;
    if (isOpen()) { focusField(mode); return; }
    openModal('findModal');
    // Фокус переносимо одразу: blur клітинки фіксує незавершене редагування до пошуку.
    focusField(mode);
    // Після закриття фокус іде в активну клітинку (див. onClose), а не туди, звідки відкрили діалог.
    delete modal.dataset.officeReturnFocus;
    shown = null;
    refresh();
  }

  function clear() {
    clearTimeout(liveTimer);
    shown = null;
    cache = null;
    unpaint();
    setStatus('');
  }

  function onClose() {
    clear();
    const range = [selStart, selEnd];
    focusGridCell(active.c, active.r);
    // Фокус клітинки звужує виділення до неї — повертаємо діапазон, виділений до пошуку.
    [selStart, selEnd] = range;
    renderSel();
    // Клітинка в прихованому рядку фокуса не приймає.
    if (document.activeElement !== cellInp[active.r]?.[active.c]) document.getElementById('activeCellRef')?.focus();
  }

  function bindDialog() {
    if (!modal) return;
    const live = () => {
      clearTimeout(liveTimer);
      liveTimer = setTimeout(() => {
        shown = null;
        refresh();
      }, LIVE_DELAY_MS);
    };
    const onEnter = (input, action) => input?.addEventListener('keydown', event => {
      if (event.key !== 'Enter' || event.isComposing) return;
      event.preventDefault();
      action(event);
    });
    findInput?.addEventListener('input', live);
    document.getElementById('findMatchCase')?.addEventListener('change', live);
    document.getElementById('findScope')?.addEventListener('change', live);
    onEnter(findInput, event => (event.shiftKey ? findPrevious() : findNext()));
    onEnter(replaceInput, () => replaceCurrent());
    document.getElementById('findNext')?.addEventListener('click', () => findNext());
    document.getElementById('findPrev')?.addEventListener('click', () => findPrevious());
    document.getElementById('findReplaceOne')?.addEventListener('click', () => replaceCurrent());
    document.getElementById('findReplaceAll')?.addEventListener('click', () => replaceAll());

    modal.addEventListener('keydown', event => {
      // Глобальний обробник Delete/Backspace очищає виділені клітинки.
      if (event.key === 'Delete' || event.key === 'Backspace') { event.stopPropagation(); return; }
      if (!(event.ctrlKey || event.metaKey) || event.shiftKey || event.altKey) return;
      const key = window.OfficeUI?.shortcutKey(event);
      if (key !== 'f' && key !== 'h') return;
      event.preventDefault();
      event.stopPropagation();
      focusField(key === 'h' ? 'replace' : 'find');
    });
    document.addEventListener('office:overlayclose', event => {
      if (event.detail?.modal === modal) onClose();
    });
  }

  bindDialog();

  return { open, collect, findNext, findPrevious, replaceCurrent, replaceAll, refresh, paint, clear };
})();

window.TablesFind = TablesFind;
