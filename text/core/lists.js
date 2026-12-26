'use strict';
/* core/lists.js — списки: перемикання, рівні вкладеності й Enter у пункті */

// Вузли переносимо, а не перебираємо через innerHTML: так виділення лишається на своєму тексті.
const ArtLists = (() => {
  const MAX_LEVEL = 9; // стільки рівнів має список Word
  const TEXT_BLOCKS = 'p,h1,h2,h3,h4,blockquote';
  const INNER_BLOCKS = 'p,div,h1,h2,h3,h4,blockquote,ul,ol,table,figure,hr';

  const isList = node => node?.nodeName === 'UL' || node?.nodeName === 'OL';
  const ownNodes = li => [...li.childNodes].filter(node => !isList(node));
  const subLists = li => [...li.children].filter(isList);
  const isBlank = nodes => nodes.every(node => !(node.textContent || '').replace(/\u200B/g, '').trim()
    && !(node.nodeType === 1 && (node.matches('img,table,figure,hr') || node.querySelector('img,table,figure,hr'))));

  function _create(tag, nodes = []) {
    const node = document.createElement(tag);
    node.append(...nodes);
    return node;
  }

  // Пункт і абзац мають спільні вирівнювання й інтервали; відступи пункту дає його рівень.
  function _copySpacing(from, to) {
    ['textAlign', 'marginTop', 'marginBottom', 'lineHeight'].forEach(prop => {
      if (from.style[prop]) to.style[prop] = from.style[prop];
    });
  }

  // Порожній рядок має <br>, інакше в нього не можна поставити курсор.
  function _fillBlank(block) {
    const own = ownNodes(block);
    if (!isBlank(own)) return;
    if (own.some(node => node.nodeName === 'BR' || node.querySelector?.('br'))) return;
    own.forEach(node => node.remove());
    block.prepend(document.createElement('br'));
  }

  function _overlaps(range, node) {
    const own = document.createRange();
    own.selectNodeContents(node);
    return range.compareBoundaryPoints(Range.START_TO_END, own) > 0 && range.compareBoundaryPoints(Range.END_TO_START, own) < 0;
  }

  function _startElement(range) {
    return range.startContainer.nodeType === 1 ? range.startContainer : range.startContainer.parentElement;
  }

  function _caretItem(editor) {
    const range = ArtSelection.getRange(editor);
    const li = range && _startElement(range)?.closest('li');
    return li && editor.contains(li) ? li : null;
  }

  function _selectedItems(editor) {
    const range = ArtSelection.getRange(editor);
    if (!range) return [];
    const first = _caretItem(editor);
    if (range.collapsed) return first ? [first] : [];
    return [...editor.querySelectorAll('li')].filter(li => li === first || ownNodes(li).some(node => _overlaps(range, node)));
  }

  // Абзаци, пункти й клітинки з голим текстом, яких торкається виділення, у порядку документа.
  function _selectedBlocks(editor) {
    const range = ArtSelection.getRange(editor);
    if (!range) return [];
    const items = _selectedItems(editor);
    const start = _startElement(range);
    let caretBlock = start?.closest(`${TEXT_BLOCKS},td,th`);
    // Після Tab курсор стоїть у самій клітинці, а не в її абзаці.
    if (caretBlock && caretBlock === range.startContainer && /^T[DH]$/.test(caretBlock.nodeName)) {
      const child = caretBlock.childNodes[Math.min(range.startOffset, caretBlock.childNodes.length - 1)];
      if (child?.nodeType === 1 && child.matches(TEXT_BLOCKS)) caretBlock = child;
    }
    return [...editor.querySelectorAll(`li,${TEXT_BLOCKS},td,th`)].filter(block => {
      if (block.nodeName === 'LI') return items.includes(block);
      if (block.closest('li,[data-art-toc],[contenteditable="false"],[data-art-table-repeat]')) return false;
      if (/^T[DH]$/.test(block.nodeName) && [...block.children].some(child => child.matches(INNER_BLOCKS))) return false;
      return block === caretBlock || (!range.collapsed && _overlaps(range, block));
    });
  }

  // Виконує зміну й повертає виділення: замінені елементи позначає moved(старий, новий).
  function _keepSelection(editor, change) {
    const range = ArtSelection.getRange(editor);
    const points = range && [[range.startContainer, range.startOffset], [range.endContainer, range.endOffset]];
    const replaced = new Map();
    const result = change((from, to) => replaced.set(from, to));
    if (!points) return result;
    const place = ([node, offset]) => {
      const target = replaced.get(node) || node;
      if (!editor.contains(target)) return null;
      return [target, Math.min(offset, target.nodeType === 3 ? target.length : target.childNodes.length)];
    };
    const [start, end] = points.map(place);
    if (start) {
      const next = document.createRange();
      next.setStart(...start);
      if (end) next.setEnd(...end); else next.collapse(true);
      ArtSelection.restore(next);
      ArtSelection.remember(editor);
    }
    return result;
  }

  function _dropEmptyList(list) {
    if (list && !list.querySelector(':scope > li')) list.remove();
  }

  // Попередній пункт того самого списку; перший пункт на аркуші продовжує список попереднього аркуша.
  function _previousItem(li) {
    if (li.previousElementSibling) return li.previousElementSibling;
    const list = li.parentElement;
    if (!list.dataset.artSplit || list.previousElementSibling) return null;
    const before = list.closest('.page')?.previousElementSibling?.querySelector('.page-content')?.lastElementChild;
    return isList(before) && before.dataset.artSplit === list.dataset.artSplit ? before.lastElementChild : null;
  }

  function _depth(li) {
    let depth = 0;
    for (let node = li; node; node = node.parentElement?.closest('li')) depth += 1;
    return depth;
  }

  function _height(li) {
    return 1 + Math.max(0, ...subLists(li).flatMap(list => [...list.children].map(_height)));
  }

  function _nest(li) {
    const previous = _previousItem(li);
    const list = li.parentElement;
    if (!previous || _depth(li) + _height(li) > MAX_LEVEL) return false;
    let target = subLists(previous).pop();
    if (!target) {
      target = _create(list.nodeName);
      previous.append(target);
    }
    target.append(li);
    _dropEmptyList(list);
    return true;
  }

  // Наступні пункти того самого рівня лишаються під піднятим пунктом, як у Word.
  function _lift(li) {
    const list = li.parentElement;
    const parent = list.parentElement;
    if (parent?.nodeName !== 'LI') return false;
    const following = [];
    for (let node = li.nextElementSibling; node; node = node.nextElementSibling) following.push(node);
    if (following.length) {
      let target = subLists(li).pop();
      if (!target) {
        target = _create(list.nodeName);
        li.append(target);
      }
      target.append(...following);
    }
    parent.after(li);
    _dropEmptyList(list);
    return true;
  }

  // true — курсор стоїть у списку й рівень змінено; false — тут діє звичайний відступ.
  function shift(editor, deeper) {
    const items = _selectedItems(editor);
    // Разом із пунктом рухаються його вкладені, тому їх окремо не чіпаємо.
    const roots = items.filter(li => !items.some(other => other !== li && other.contains(li)));
    if (!roots.length) return false;
    return _keepSelection(editor, () => roots.map(deeper ? _nest : _lift).some(Boolean));
  }

  // Пункт верхнього рівня стає абзацом на своєму місці; вкладені списки йдуть одразу за ним.
  function _toText(li, moved) {
    while (_lift(li)) { /* піднімаємо до верхнього рівня */ }
    const list = li.parentElement;
    const own = ownNodes(li);
    const hasBlocks = own.some(node => node.nodeType === 1 && node.matches(INNER_BLOCKS));
    const blocks = hasBlocks ? own : [_create('p', own)];
    if (!hasBlocks) {
      _copySpacing(li, blocks[0]);
      _fillBlank(blocks[0]);
    }
    const rest = list.cloneNode(false);
    while (li.nextSibling) rest.append(li.nextSibling);
    list.after(...blocks, ...subLists(li), ...(rest.children.length ? [rest] : []));
    moved(li, blocks[0]);
    li.remove();
    _dropEmptyList(list);
  }

  // Абзац, розрізаний межею аркуша, стає одним пунктом.
  function _joinParts(editor, block) {
    const id = block.dataset.artSplit;
    if (!id) return;
    editor.querySelectorAll(`[data-art-split="${CSS.escape(id)}"]`).forEach(part => {
      if (part === block || part.nodeName !== block.nodeName) return;
      block.append(...part.childNodes);
      part.remove();
    });
  }

  function _toItem(editor, block, tag, moved) {
    _joinParts(editor, block);
    const li = _create('li', [...block.childNodes]);
    _copySpacing(block, li);
    _fillBlank(li);
    if (/^T[DH]$/.test(block.nodeName)) block.append(_create(tag, [li]));
    else if (block.previousElementSibling?.nodeName === tag.toUpperCase()) {
      block.previousElementSibling.append(li);
      block.remove();
    } else block.replaceWith(_create(tag, [li]));
    moved(block, li);
  }

  function _retag(editor, list, tag) {
    const id = list.dataset.artSplit;
    const parts = id ? [...editor.querySelectorAll(`[data-art-split="${CSS.escape(id)}"]`)].filter(part => part.nodeName === list.nodeName) : [list];
    parts.forEach(part => {
      const next = _create(tag, [...part.childNodes]);
      [...part.attributes].forEach(attr => next.setAttribute(attr.name, attr.value));
      part.replaceWith(next);
    });
  }

  function toggle(editor, tag) {
    const blocks = _selectedBlocks(editor);
    if (!blocks.length) return false;
    const name = tag.toUpperCase();
    return _keepSelection(editor, moved => {
      if (blocks.every(block => block.nodeName === 'LI' && block.parentElement.nodeName === name)) {
        blocks.forEach(li => _toText(li, moved));
        return true;
      }
      blocks.forEach(block => {
        if (block.nodeName !== 'LI') _toItem(editor, block, tag, moved);
        else if (block.parentElement.nodeName !== name) _retag(editor, block.parentElement, tag);
      });
      return true;
    });
  }

  // Enter: порожній пункт піднімається на рівень або закінчує список, інший ділиться біля курсора.
  function enter(editor) {
    const range = ArtSelection.getRange(editor);
    const li = _caretItem(editor);
    if (!li || !range.collapsed) return false;
    if (isBlank(ownNodes(li))) {
      return _keepSelection(editor, moved => _lift(li) || (_toText(li, moved), true));
    }
    const tail = range.cloneRange();
    tail.setEnd(li, li.childNodes.length);
    const next = _create('li', [tail.extractContents()]);
    _copySpacing(li, next);
    _fillBlank(li);
    _fillBlank(next);
    li.after(next);
    const caret = document.createRange();
    caret.setStart(next, 0);
    ArtSelection.restore(caret);
    ArtSelection.remember(editor);
    return true;
  }

  // Курсор перед першим знаком пункту: там Tab змінює рівень, а не вставляє відступ.
  function atItemStart(editor) {
    const range = ArtSelection.getRange(editor);
    const li = _caretItem(editor);
    if (!li) return false;
    if (!range.collapsed) return true;
    const before = document.createRange();
    before.setStart(li, 0);
    before.setEnd(range.startContainer, range.startOffset);
    return !before.toString().replace(/\u200B/g, '').trim() && !before.cloneContents().querySelector('img,br');
  }

  const inList = editor => !!_caretItem(editor);
  const inNestedList = editor => !!_caretItem(editor)?.parentElement.closest('li');

  return { toggle, shift, enter, atItemStart, inList, inNestedList, selectedBlocks: _selectedBlocks, keepSelection: _keepSelection };
})();
