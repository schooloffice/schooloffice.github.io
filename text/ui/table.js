'use strict';
/* ui/table.js — виділення клітинок, команди таблиці, вікно «Межі й заливка» */

// Виділення клітинок не має власного стану: це звичайне виділення браузера, що починається в
// одній клітинці, а закінчується в іншій клітинці тієї самої таблиці. Тож миша, Shift+клацання,
// маркери телефона й скасування працюють однаково, а тут воно лише стає прямокутником.
const ArtTableUi = (() => {
  const COLUMN_WIDTH_STEP = 24;
  const SELECTED = 'data-art-cell-selected';
  const ACTIVE = 'data-art-table-active';
  const SELECTING = 'data-art-table-cells';
  const LINE_COLORS = [['#000000', 'чорний'], ['#94a3b8', 'сірий'], ['#dc2626', 'червоний'], ['#16a34a', 'зелений'], ['#2563eb', 'синій'], ['#7c3aed', 'фіолетовий']];
  const LINE_WIDTHS = [['1', 'тонка'], ['2', 'середня'], ['3', 'товста']];
  const FILL_COLORS = [['#ffffff', 'білий'], ['#e5e7eb', 'сірий'], ['#fef08a', 'жовтий'], ['#fed7aa', 'помаранчевий'], ['#fecaca', 'червоний'], ['#bbf7d0', 'зелений'], ['#bfdbfe', 'блакитний'], ['#ddd6fe', 'фіолетовий']];

  let _editor = null;
  let _announce = () => {};
  let _cleanupPage = () => {};
  let _menu = null;
  let _handle = null;
  let _handleDrag = null;
  let _touch = false;
  let _dialog = null;

  const elementOf = node => (node?.nodeType === 1 ? node : node?.parentElement);
  const byId = id => document.getElementById(id);

  function init(editor, { announce, cleanupPage }) {
    _editor = editor;
    _announce = announce;
    _cleanupPage = cleanupPage;
    _bindMenu();
    _bindPointer();
    _bindDialog();
    _editor.addEventListener('beforeinput', _handleBeforeInput);
    // Введення складеного слова (екранна клавіатура) не можна скасувати, лише підготувати йому місце.
    _editor.addEventListener('compositionstart', () => leaveSelection({ replace: true }));
    // Перетягування виділених клітинок браузером розірвало б таблицю.
    _editor.addEventListener('dragstart', event => { if (selectedCells()) event.preventDefault(); });
  }

  // ── Логічна таблиця ──
  // Маркери каретки, які пагінатор тимчасово ставить поруч із таблицею, пропускаємо.
  function _sibling(table, step) {
    const [next, first] = step > 0 ? ['nextElementSibling', 'firstElementChild'] : ['previousElementSibling', 'lastElementChild'];
    const real = node => {
      while (node?.classList.contains('art-sel-marker')) node = node[next];
      return node || null;
    };
    const page = table.closest('.page');
    return real(table[next]) || real(real(page?.[next])?.querySelector('.page-content')?.[first]);
  }

  // Частини таблиці на всіх аркушах. Вкладена таблиця між аркушами не ділиться.
  function partsOf(table) {
    const parts = [table];
    if (!table.parentElement?.classList.contains('page-content')) return parts;
    const continued = node => node?.tagName === 'TABLE' && node.dataset.artTablePart === 'continued';
    while (continued(parts[0])) {
      const previous = _sibling(parts[0], -1);
      if (previous?.tagName !== 'TABLE') break;
      parts.unshift(previous);
    }
    for (let next = _sibling(table, 1); continued(next); next = _sibling(next, 1)) parts.push(next);
    return parts;
  }

  // Повторений заголовок і продовження розрізаної клітинки — лише вигляд: беремо справжню клітинку.
  function realCell(cell) {
    if (!cell) return null;
    const row = cell.closest('tr');
    const table = cell.closest('table');
    if (row.hasAttribute('data-art-table-repeat')) {
      const index = [...table.rows].indexOf(row);
      return partsOf(table)[0].rows[index]?.cells[cell.cellIndex] || null;
    }
    if (cell.hasAttribute(ArtTable.CONTINUED)) return ArtTable.grid(partsOf(table)).byCell.get(cell)?.cell || cell;
    return cell;
  }

  function _cellAround(node) {
    const cell = elementOf(node)?.closest('td,th');
    return cell && _editor.contains(cell) ? cell : null;
  }

  function caretCell() {
    const range = ArtSelection.getRange(_editor);
    return range ? realCell(_cellAround(range.startContainer)) : null;
  }

  // Клітинка точки виділення; браузер інколи ставить межу на рівні рядка.
  function _cellAtPoint(node, offset, end) {
    if (/^(?:TR|TBODY|THEAD|TFOOT|TABLE)$/.test(node.nodeName)) {
      const child = node.childNodes[end ? offset - 1 : offset];
      const cells = child?.nodeType === 1 ? (child.matches('td,th') ? [child] : [...child.querySelectorAll('td,th')]) : [];
      if (cells.length) return end ? cells[cells.length - 1] : cells[0];
    }
    return _cellAround(node);
  }

  // Дві крайні клітинки виділення однієї логічної таблиці; null — виділення не між клітинками.
  function _ends() {
    const range = ArtSelection.getRange(_editor);
    if (!range || range.collapsed) return null;
    const last = _cellAtPoint(range.endContainer, range.endOffset, true);
    for (let first = _cellAtPoint(range.startContainer, range.startOffset, false); first; first = _cellAround(first.parentElement.closest('table').parentElement)) {
      const parts = partsOf(first.closest('table'));
      let to = last;
      while (to && !parts.includes(to.closest('table'))) to = _cellAround(to.closest('table').parentElement);
      if (!to) continue;
      const from = realCell(first);
      to = realCell(to);
      return from && to && from !== to ? { parts, from, to } : null;
    }
    return null;
  }

  // Виділений прямокутник клітинок або null.
  function selection() {
    const ends = _ends();
    if (!ends) return null;
    const map = ArtTable.grid(ends.parts);
    const rect = ArtTable.rectOf(map, ends.from, ends.to);
    return rect && { ...ends, map, rect, cells: ArtTable.itemsIn(map, rect).map(item => item.cell) };
  }

  const selectedCells = () => selection()?.cells || null;

  function select(from, to = from) {
    const native = window.getSelection();
    if (from === to) native.selectAllChildren(from);
    else if (from.compareDocumentPosition(to) & Node.DOCUMENT_POSITION_FOLLOWING) native.setBaseAndExtent(from, 0, to, to.childNodes.length);
    else native.setBaseAndExtent(from, from.childNodes.length, to, 0);
    ArtSelection.remember(_editor);
    update();
  }

  function placeCaret(cell) {
    if (!cell) return;
    const range = document.createRange();
    range.selectNodeContents(cell);
    range.collapse(true);
    ArtSelection.restore(range);
    ArtSelection.remember(_editor);
    cell.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
    update();
  }

  // Перед введенням або вставленням: далі працює лише перша клітинка. replace — її вміст буде замінено.
  function leaveSelection({ replace = false } = {}) {
    const cells = selectedCells();
    if (!cells) return false;
    if (replace && !ArtTable.isEmptyCell(cells[0])) select(cells[0]);
    else {
      placeCaret(cells[0]);
      if (!ArtTable.isEmptyCell(cells[0])) window.getSelection().collapse(cells[0], cells[0].childNodes.length);
    }
    ArtSelection.remember(_editor);
    return true;
  }

  // Виконує команду оформлення в кожній виділеній клітинці. command — що саме змінюють: block — кожен
  // абзац, text — текст кожного абзацу; інакше це стан, який вмикають: якщо він є не скрізь, спершу
  // вмикаємо його решті.
  function eachCell(action, command = '') {
    const picked = selection();
    if (!picked) return false;
    let targets = picked.cells.map(_contents);
    if (command === 'block') targets = picked.cells.flatMap(ArtSelection.cellBlocks).map(_contents);
    else if (/List$/.test(command)) {
      const filled = picked.cells.filter(cell => !ArtTable.isEmptyCell(cell));
      if (filled.length) targets = filled.map(_contents);
      targets = _missing(targets, () => _allInList(command === 'insertUnorderedList' ? 'UL' : 'OL'));
    } else if (command) {
      targets = picked.cells.flatMap(_paragraphTexts);
      if (command !== 'text') targets = _missing(targets, () => ArtSelection.queryState(_editor, command));
    }
    targets.forEach(range => {
      ArtSelection.restore(range);
      action();
    });
    select(picked.from, picked.to);
    return true;
  }

  // Місця, де стану ще немає; якщо він є скрізь — усі.
  function _missing(targets, isOn) {
    const off = targets.filter(range => {
      ArtSelection.restore(range);
      return !isOn();
    });
    return off.length ? off : targets;
  }

  function _allInList(tag) {
    const blocks = ArtLists.selectedBlocks(_editor);
    return blocks.length > 0 && blocks.every(block => block.nodeName === 'LI' && block.parentElement.nodeName === tag);
  }

  function _contents(cell) {
    const range = document.createRange();
    range.selectNodeContents(cell);
    return range;
  }

  // Текст кожного абзацу, пункту чи голої клітинки — окремим діапазоном.
  function _paragraphTexts(cell) {
    const groups = new Map();
    const walker = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const node = walker.currentNode;
      if (!node.data.replace(/\u200B/g, '').trim()) continue;
      const block = node.parentElement.closest('p,div,h1,h2,h3,h4,blockquote,li,td,th');
      groups.set(block, [...(groups.get(block) || []), node]);
    }
    return [...groups.values()].map(nodes => {
      const range = document.createRange();
      const last = nodes[nodes.length - 1];
      range.setStart(nodes[0], 0);
      range.setEnd(last, last.length);
      return range;
    });
  }

  // ── Вигляд виділення ──
  function _mark(selector, attribute, wanted) {
    _editor.querySelectorAll(selector).forEach(node => { if (!wanted.includes(node)) node.removeAttribute(attribute); });
    wanted.forEach(node => { if (!node.hasAttribute(attribute)) node.setAttribute(attribute, ''); });
  }

  function update() {
    const entry = byId('tableToolbarEntry');
    if (!entry || !_editor) return;
    const cell = caretCell();
    const picked = cell && selection();
    const parts = cell ? partsOf(cell.closest('table')) : [];
    const pieces = picked ? [...picked.map.byCell].filter(([, item]) => picked.cells.includes(item.cell)).map(([piece]) => piece) : [];
    _mark(`[${SELECTED}]`, SELECTED, pieces);
    _mark(`[${ACTIVE}]`, ACTIVE, parts);
    _mark(`[${SELECTING}]`, SELECTING, picked ? parts : []);
    entry.hidden = !cell;
    if (!cell) hideMenu();
    _placeHandle(cell, picked);
  }

  // ── Маркер для виділення дотиком ──
  // Стоїть у правому нижньому куті виділення, поза вмістом аркуша, тож у документ не потрапляє.
  function _placeHandle(cell, picked) {
    if (!_touch || !cell) {
      _handle?.remove();
      return;
    }
    const last = picked ? picked.map.slots[picked.rect.bottom - 1][picked.rect.right - 1]?.cell || cell : cell;
    const page = last.closest('.page');
    if (!_handle) {
      _handle = document.createElement('div');
      _handle.className = 'art-cell-handle';
      _handle.contentEditable = 'false';
      _handle.setAttribute('aria-hidden', 'true');
    }
    // Під час жесту вузол не переставляємо: перенесений вузол губить дотик.
    if (_handle.parentElement !== page && !_handleDrag) page.append(_handle);
    const base = _handle.parentElement?.getBoundingClientRect();
    if (!base) return;
    const scale = base.width / _handle.parentElement.offsetWidth || 1;
    const box = last.getBoundingClientRect();
    _handle.style.left = `${(box.right - base.left) / scale}px`;
    _handle.style.top = `${(box.bottom - base.top) / scale}px`;
  }

  function _bindPointer() {
    _editor.addEventListener('pointerdown', event => {
      _touch = event.pointerType === 'touch' || event.pointerType === 'pen';
      if (event.target === _handle) {
        _startHandleDrag(event);
        return;
      }
      // Нове перетягування з уже виділених клітинок має починати нове виділення, а не переносити текст.
      const cell = event.pointerType === 'mouse' && event.button === 0 && !event.shiftKey && _cellAround(event.target);
      if (cell && selectedCells()) window.getSelection().collapse(cell, 0);
    });
    // Потрійне клацання виділяє абзац до початку наступної клітинки: зайву клітинку відкидаємо.
    _editor.addEventListener('mouseup', event => {
      const ends = event.detail >= 3 && _ends();
      if (!ends || realCell(_cellAround(event.target)) !== ends.from) return;
      const { startContainer, startOffset } = ArtSelection.getRange(_editor);
      window.getSelection().setBaseAndExtent(startContainer, startOffset, ends.from, ends.from.childNodes.length);
      ArtSelection.remember(_editor);
      update();
    });
  }

  function _startHandleDrag(event) {
    const picked = selection();
    const cell = caretCell();
    if (!cell) return;
    event.preventDefault();
    event.stopPropagation();
    const anchor = picked ? picked.map.slots[picked.rect.top][picked.rect.left]?.cell || cell : cell;
    const last = picked ? picked.map.slots[picked.rect.bottom - 1][picked.rect.right - 1]?.cell || cell : cell;
    const box = last.getBoundingClientRect();
    // Палець стоїть на куті клітинки: рахуємо від точки трохи всередині неї.
    _handleDrag = { id: event.pointerId, anchor, x: event.clientX, y: event.clientY, dx: box.right - 6 - event.clientX, dy: box.bottom - 6 - event.clientY };
    const move = next => {
      if (next.pointerId !== _handleDrag.id) return;
      _handleDrag.x = next.clientX;
      _handleDrag.y = next.clientY;
      _followHandle();
    };
    const stop = next => {
      if (next.pointerId !== _handleDrag.id) return;
      clearInterval(timer);
      document.removeEventListener('pointermove', move);
      document.removeEventListener('pointerup', stop);
      document.removeEventListener('pointercancel', stop);
      _handleDrag = null;
      update();
      ArtToolbar.updateState();
    };
    const timer = setInterval(_scrollNearEdge, 40);
    document.addEventListener('pointermove', move);
    document.addEventListener('pointerup', stop);
    document.addEventListener('pointercancel', stop);
  }

  function _followHandle() {
    const { anchor, x, y, dx, dy } = _handleDrag;
    const parts = partsOf(anchor.closest('table'));
    const over = document.elementsFromPoint(x + dx, y + dy).map(node => node.closest('td,th')).find(cell => cell && parts.includes(cell.closest('table')));
    const cell = realCell(over);
    if (!cell) return;
    if (cell !== anchor) select(anchor, cell);
    else if (selectedCells()) placeCaret(anchor);
  }

  function _scrollNearEdge() {
    const scroller = document.querySelector('.editor-scroll');
    const box = scroller?.getBoundingClientRect();
    if (!box) return;
    const step = _handleDrag.y > box.bottom - 40 ? 12 : _handleDrag.y < box.top + 40 ? -12 : 0;
    if (!step) return;
    scroller.scrollTop += step;
    _followHandle();
  }

  // ── Клавіатура ──
  const ARROWS = { ArrowRight: 'Right', ArrowLeft: 'Left', ArrowDown: 'Down', ArrowUp: 'Up' };

  function handleKeydown(event) {
    if (event.key === 'Tab') return _handleTab(event);
    const plain = !event.ctrlKey && !event.metaKey && !event.altKey;
    if (event.shiftKey && plain && ARROWS[event.key]) return _extend(event, ARROWS[event.key]);
    if (!plain) return false;
    // Друк замінює вміст першої клітинки, як у Word; решта лишається. Екранна клавіатура назви клавіші
    // не дає: її введення розбирає _handleBeforeInput.
    if ((event.key.length === 1 || event.key === 'Process') && selectedCells()) leaveSelection({ replace: true });
    else if (event.key === 'Enter' && leaveSelection()) {
      event.preventDefault();
      return true;
    } else if ((event.key === 'Delete' || event.key === 'Backspace') && selectedCells()) {
      event.preventDefault();
      clearCells();
      return true;
    }
    return false;
  }

  function _handleBeforeInput(event) {
    if (!selectedCells() || !event.cancelable || /^(?:history|format)/.test(event.inputType)) return;
    event.preventDefault();
    if (event.inputType.startsWith('delete')) clearCells();
    else if (/^insert(?:Paragraph|LineBreak)$/.test(event.inputType)) leaveSelection();
    else if (event.data) {
      leaveSelection({ replace: true });
      ArtSelection.insertText(_editor, event.data);
      _editor.dispatchEvent(new Event('input', { bubbles: true }));
    }
  }

  // Чи стоїть кінець виділення біля того краю тексту клітинки, за яким уже сусідня клітинка.
  function _atEdge(cell, node, offset, direction) {
    const rest = _contents(cell);
    const forward = direction === 'Right' || direction === 'Down';
    if (forward) rest.setStart(node, offset);
    else rest.setEnd(node, offset);
    const blank = !rest.toString().replace(/\u200B/g, '').trim();
    if (blank && rest.cloneContents().querySelectorAll('br,img').length < 2) return true;
    if (direction === 'Right' || direction === 'Left') return false;
    const point = document.createRange();
    point.setStart(node, offset);
    const caret = point.getClientRects()[0];
    if (!caret?.height) return false;
    const text = _contents(cell).getBoundingClientRect();
    return direction === 'Down' ? caret.bottom > text.bottom - caret.height / 2 : caret.top < text.top + caret.height / 2;
  }

  function _extend(event, direction) {
    const native = window.getSelection();
    const cell = realCell(_cellAround(native.focusNode));
    if (!cell) return false;
    const picked = selection();
    if (!picked && !_atEdge(cell, native.focusNode, native.focusOffset, direction)) return false;
    const map = picked?.map || ArtTable.grid(partsOf(cell.closest('table')));
    // Вкладена таблиця: рухаємося клітинками тієї таблиці, де йде виділення.
    let focus = map.byCell.get(cell);
    for (let outer = cell; !focus && outer;) {
      outer = _cellAround(outer.closest('table').parentElement);
      focus = map.byCell.get(outer);
    }
    if (!focus) return false;
    const next = {
      Right: map.slots[focus.row][focus.col + focus.colSpan],
      Left: map.slots[focus.row][focus.col - 1],
      Down: map.slots[focus.row + focus.rowSpan]?.[focus.col],
      Up: map.slots[focus.row - 1]?.[focus.col]
    }[direction];
    // З крайнього рядка Shift+стрілка виділяє далі звичайний текст, якщо клітинок ще не вибрано.
    if (!next && !picked && (direction === 'Up' || direction === 'Down')) return false;
    event.preventDefault();
    if (!next) return true;
    let anchor = _cellAround(native.anchorNode);
    while (anchor && !map.byCell.has(anchor)) anchor = _cellAround(anchor.closest('table').parentElement);
    select(map.byCell.get(anchor)?.cell || focus.cell, next.cell);
    next.cell.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
    const count = selectedCells()?.length || 1;
    _announce(`Виділено клітинок: ${count}`);
    return true;
  }

  // Tab ходить по клітинках, як у Word: в останній клітинці додається новий рядок.
  function _handleTab(event) {
    const cell = caretCell();
    if (!cell) return false;
    event.preventDefault();
    const parts = partsOf(cell.closest('table'));
    const cells = ArtTable.grid(parts).items.map(item => item.cell);
    const index = cells.indexOf(cell);
    if (event.shiftKey) placeCaret(cells[Math.max(0, index - 1)]);
    else if (index < cells.length - 1) placeCaret(cells[index + 1]);
    else {
      _change(({ table, map }) => ArtTable.insertRow(table, map.rows.length, map.rows.length - 1).cells[0]);
    }
    return true;
  }

  // ── Буфер обміну ──
  // Текст виділених клітинок: стовпці розділяє табуляція, рядки — новий рядок.
  function clipboardText() {
    const picked = selection();
    if (!picked) return null;
    const { map, rect } = picked;
    return map.slots.slice(rect.top, rect.bottom).map((row, r) => row.slice(rect.left, rect.right)
      .map((item, c) => (item.row === rect.top + r && item.col === rect.left + c ? _plainText(item.cell) : '')).join('\t')).join('\n');
  }

  const _plainText = cell => cell.innerText.replace(/\u200B/g, '').replace(/\s*[\t\n]\s*/g, ' ').trim();

  function clearCells() {
    const picked = selection();
    if (!picked) return false;
    ArtHistory.pushNow();
    picked.cells.forEach(cell => cell.replaceChildren(document.createElement('br')));
    select(picked.from, picked.to);
    _finish();
    return true;
  }

  // ── Команди ──
  function _finish() {
    _editor.dispatchEvent(new Event('input', { bubbles: true }));
    requestAnimationFrame(() => {
      ArtHistory.pushNow();
      update();
      ArtToolbar.updateState();
    });
  }

  // Зміна сітки: зшиває частини таблиці з усіх аркушів, виконує одну зміну й лишає один крок історії.
  // change повертає клітинку для курсора, false — нічого не змінилося, null — таблиці більше немає.
  function _change(change, from = caretCell(), to = from) {
    if (!from) return false;
    // Щойно набраний текст — окремий крок: скасування команди не повинно його забрати.
    ArtHistory.pushNow();
    // Перенесені рядки скидають виділення браузера: пам'ятаємо, де стояв курсор.
    const { startContainer, startOffset } = ArtSelection.getRange(_editor) || {};
    const parts = partsOf(from.closest('table'));
    const pages = parts.slice(1).map(part => part.closest('.page-content'));
    const table = ArtTable.join(parts);
    // Аркуш, де була лише частина таблиці, зникає: порожній абзац на ньому став би зайвим у документі.
    pages.forEach(content => { if (content && !content.firstElementChild) content.closest('.page').remove(); });
    const map = ArtTable.grid(table);
    const target = change({ table, map, rect: ArtTable.rectOf(map, from, to), from, to });
    if (target === null) _deleteTable([table]);
    else if (target?.nodeType) placeCaret(target);
    else if (from !== to) select(from, to);
    else {
      placeCaret(from);
      if (startContainer && from.contains(startContainer)) window.getSelection().collapse(startContainer, startOffset);
    }
    ArtSelection.remember(_editor);
    _finish();
    return target !== false;
  }

  const COMMANDS = {
    'row-above': ({ table, rect }) => {
      const row = ArtTable.insertRow(table, rect.top, rect.top);
      _announce('Рядок додано вище');
      return _slot(table, rect.top, rect.left) || row.cells[0];
    },
    'row-below': ({ table, rect }) => {
      const row = ArtTable.insertRow(table, rect.bottom, rect.bottom - 1);
      _announce('Рядок додано нижче');
      return _slot(table, rect.bottom, rect.left) || row.cells[0];
    },
    'row-delete': ({ table, rect }) => {
      const count = rect.bottom - rect.top;
      const cell = ArtTable.deleteRows(table, rect.top, rect.bottom);
      _announce(count > 1 ? `Видалено рядків: ${count}` : 'Рядок видалено');
      return cell;
    },
    'column-left': context => _insertColumn(context, context.rect.left, context.rect.left),
    'column-right': context => _insertColumn(context, context.rect.right, context.rect.right - 1),
    'column-delete': ({ table, rect }) => {
      const count = rect.right - rect.left;
      const cell = ArtTable.deleteColumns(table, rect.left, rect.right, rect.top);
      _announce(count > 1 ? `Видалено колонок: ${count}` : 'Колонку видалено');
      return cell;
    },
    'column-wider': context => _resize(context, COLUMN_WIDTH_STEP),
    'column-narrower': context => _resize(context, -COLUMN_WIDTH_STEP),
    'column-auto': context => _resize(context, null),
    'cells-merge': ({ table, rect }) => {
      const cell = ArtTable.merge(table, rect);
      if (cell) _announce('Клітинки об’єднано');
      return cell || false;
    },
    'cells-split': ({ table, map, rect }) => {
      if (!ArtTable.split(table, ArtTable.itemsIn(map, rect).map(item => item.cell))) return false;
      _announce('Клітинки роз’єднано');
      return undefined;
    }
  };

  const _slot = (table, row, col) => ArtTable.grid(table).slots[row]?.[col]?.cell;

  function _insertColumn({ table, rect }, index, from) {
    if (!ArtTable.insertColumn(table, index, from)) {
      _announce('Більше колонок додати не можна');
      return false;
    }
    _announce('Колонку додано');
    return _slot(table, rect.top, index);
  }

  function _resize({ table, rect }, delta) {
    if (!ArtTable.resizeColumns(table, rect.left, rect.right, delta)) return false;
    _announce(delta === null ? 'Ширину колонки скинуто' : 'Ширину колонки змінено');
    return undefined;
  }

  // Клітинки, з якими працює команда: виділені або та, де стоїть курсор.
  function _target() {
    if (!caretCell()) ArtSelection.restoreLast(_editor);
    const picked = selection();
    const cell = caretCell();
    return picked ? { from: picked.from, to: picked.to, cells: picked.cells } : cell ? { from: cell, to: cell, cells: [cell] } : null;
  }

  function run(action) {
    const target = _target();
    hideMenu();
    if (!target) return false;
    if (action === 'cells-format') return openDialog();
    if (action === 'table-delete') {
      ArtModals.confirm('Видалити всю таблицю?', () => {
        ArtHistory.pushNow();
        _deleteTable(partsOf(target.from.closest('table')));
        _finish();
      }, null, { yesText: 'Видалити таблицю' });
      return true;
    }
    if (!COMMANDS[action]) return false;
    if (action === 'cells-merge' && target.cells.length < 2) return false;
    if (action === 'cells-split' && !target.cells.some(_isMerged)) return false;
    return _change(COMMANDS[action], target.from, target.to);
  }

  const _isMerged = cell => cell.colSpan > 1 || cell.rowSpan > 1 || ArtTable.grid(partsOf(cell.closest('table'))).byCell.get(cell)?.rowSpan > 1;

  function _deleteTable(parts) {
    const page = parts[0].closest('.page-content');
    const outer = _cellAround(parts[0].parentElement);
    const fallback = parts[0].previousElementSibling || parts[parts.length - 1].nextElementSibling;
    parts.forEach(part => {
      const content = part.closest('.page-content');
      part.remove();
      if (content !== page && content && !content.firstElementChild) content.closest('.page').remove();
    });
    if (outer && !outer.childNodes.length) outer.append(document.createElement('br'));
    if (page) _cleanupPage(page);
    const target = fallback && _editor.contains(fallback) ? fallback : outer || page?.firstElementChild;
    if (target) {
      const range = _contents(target);
      range.collapse(true);
      ArtSelection.restore(range);
      ArtSelection.remember(_editor);
    }
    _announce('Таблицю видалено');
  }

  // ── Меню таблиці ──
  // Спільне контекстне меню OfficeUI: правий клік у клітинці, Shift+F10 або клавіша меню, кнопка
  // «Дії з таблицею» на панелі. Позиціювання, клавіатуру й закриття веде OfficeUI.
  function _bindMenu() {
    const button = byId('tableMenuButton');
    _menu = window.OfficeUI?.bindContextMenu?.({
      surface: _editor,
      menu: 'tableContextMenu',
      resolve: event => {
        const cell = _cellAround(event.target);
        if (!cell) return null;
        const real = realCell(cell);
        if (caretCell() !== real && !selectedCells()?.includes(real)) placeCaret(real);
        ArtSelection.remember(_editor);
        return { cell: real };
      },
      prepare: () => {
        update();
        _syncMenu();
        button?.setAttribute('aria-expanded', 'true');
      },
      anchor: () => {
        const cell = caretCell();
        return cell ? _menuPoint(cell) : null;
      },
      onAction: action => run(action),
      onClose: () => button?.setAttribute('aria-expanded', 'false')
    }) || null;
  }

  function _syncMenu() {
    const cells = selectedCells();
    const cell = caretCell();
    const map = cell && ArtTable.grid(partsOf(cell.closest('table')));
    const rect = selection()?.rect || (cell && ArtTable.rectOf(map, cell));
    const whole = rect && rect.right - rect.left >= map.cols ? 'Колонка займає всю ширину таблиці' : '';
    const reasons = {
      'column-wider': whole,
      'column-narrower': whole,
      'column-auto': whole,
      'cells-merge': cells?.length > 1 ? '' : 'Спершу виділіть кілька клітинок',
      'cells-split': (cells || [cell]).some(item => item && _isMerged(item)) ? '' : 'Тут немає об’єднаних клітинок'
    };
    Object.entries(reasons).forEach(([action, reason]) => {
      const item = byId('tableContextMenu').querySelector(`[data-context-action="${action}"]`);
      item.disabled = !!reason;
      item.setAttribute('aria-disabled', String(!!reason));
      item.title = reason;
    });
  }

  function _menuPoint(cell) {
    const rect = cell.getBoundingClientRect();
    return { x: rect.left + Math.min(32, rect.width / 2), y: rect.bottom + 4 };
  }

  function openMenuForKeyboard() {
    const cell = caretCell();
    if (!cell) return false;
    _menu?.openForKeyboard({ cell });
    return true;
  }

  function toggleMenu(anchor, { focusFirst = false } = {}) {
    if (!_menu) return false;
    if (_menu.isOpen()) {
      _menu.close();
      return true;
    }
    ArtSelection.restoreLast(_editor);
    const cell = caretCell();
    const rect = anchor?.getBoundingClientRect?.();
    if (!cell || !rect) return false;
    return _menu.open({ cell }, rect.left, rect.bottom + 6, { focusFirst });
  }

  function hideMenu({ restoreEditorFocus = false } = {}) {
    _menu?.close();
    if (restoreEditorFocus) ArtSelection.focusEditor(_editor);
  }

  // ── Вікно «Межі й заливка» ──
  function _swatches(host, name, colors) {
    colors.forEach(([color, title]) => {
      const label = document.createElement('label');
      label.className = 'table-swatch';
      label.title = title;
      const input = document.createElement('input');
      input.type = 'radio';
      input.name = name;
      input.value = color;
      input.setAttribute('aria-label', title);
      const dot = document.createElement('span');
      dot.style.setProperty('--swatch', color);
      label.append(input, dot);
      host.append(label);
    });
  }

  function _bindDialog() {
    const form = byId('tableFormatForm');
    if (!form) return;
    _swatches(byId('tableLineColors'), 'tableLineColor', LINE_COLORS);
    _swatches(byId('tableFillColors'), 'tableFill', FILL_COLORS);
    LINE_WIDTHS.forEach(([value, title]) => byId('tableLineWidth').add(new Option(title, value)));
    // Колір чи товщину обирають для ліній, тож вибір «Не змінювати» тут був би пасткою.
    form.addEventListener('change', event => {
      if (!/^(?:tableLineColor|tableLineWidth)$/.test(event.target.name)) return;
      if (/^(?:keep|none)$/.test(form.elements.tableBorders.value)) form.elements.tableBorders.value = 'all';
    });
    form.addEventListener('submit', event => {
      event.preventDefault();
      _applyDialog();
    });
  }

  function openDialog() {
    const target = _target();
    if (!target) return false;
    ArtSelection.remember(_editor);
    _dialog = target;
    const form = byId('tableFormatForm');
    form.reset();
    const many = target.cells.length > 1;
    const scope = form.elements.tableScope;
    scope.options[0].textContent = many ? `Виділені клітинки (${target.cells.length})` : 'Клітинка з курсором';
    scope.value = many ? 'cells' : 'table';
    form.elements.tableLineColor.value = LINE_COLORS[0][0];
    ArtModals.open('modalTableFormat');
    return true;
  }

  function _applyDialog() {
    const { elements } = byId('tableFormatForm');
    const borders = elements.tableBorders.value;
    const fill = elements.tableFill.value;
    const target = _dialog;
    _dialog = null;
    ArtModals.close('modalTableFormat');
    if (!target || !_editor.contains(target.from) || !_editor.contains(target.to) || (borders === 'keep' && fill === 'keep')) return;
    ArtSelection.focusEditor(_editor);
    _change(({ table, map, rect }) => {
      const area = elements.tableScope.value === 'table' ? { top: 0, left: 0, bottom: map.rows.length, right: map.cols } : rect;
      if (borders !== 'keep') ArtTable.setBorders(table, area, borders, `${elements.tableLineWidth.value}px solid ${elements.tableLineColor.value}`);
      if (fill !== 'keep') ArtTable.setFill(table, area, fill === 'none' ? '' : fill);
      _announce('Вигляд таблиці змінено');
      return undefined;
    }, target.from, target.to);
  }

  return {
    init, update, run, partsOf, realCell, caretCell, selection, selectedCells, select, placeCaret, leaveSelection, eachCell,
    handleKeydown, clipboardText, clearCells, openMenuForKeyboard, toggleMenu, hideMenu, openDialog
  };
})();
