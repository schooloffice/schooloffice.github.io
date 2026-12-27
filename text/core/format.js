'use strict';
/* core/format.js — оформлення абзаців, індекси, очищення форматування й регістр */

// Абзац, розрізаний межею аркуша, має кілька частин зі спільним data-art-split: оформлення абзацу
// отримують усі частини, інакше після перекомпонування воно залежало б від місця розрізу.
const ArtFormat = (() => {
  const ZWSP = '\u200B';
  const FORMAT_TAGS = 'b,strong,i,em,u,s,strike,span:not(.art-sel-marker)';
  const PARAGRAPH_PROPS = ['textAlign', 'marginLeft', 'marginRight', 'textIndent', 'marginTop', 'marginBottom', 'lineHeight'];
  const INDENT_PROPS = ['marginLeft', 'marginRight', 'textIndent'];
  const BLOCKS = 'p,div,h1,h2,h3,h4,blockquote,li,td,th';
  const LOCKED = '[contenteditable="false"],[data-art-toc],[data-art-table-repeat]';

  const elementOf = node => (node.nodeType === 1 ? node : node.parentElement);
  const isCell = node => /^T[DH]$/.test(node.nodeName);
  const blank = text => !text.replace(/\u200B/g, '').trim();

  // ── Абзаци виділення ──
  function selectedBlocks(editor) {
    const blocks = ArtLists.selectedBlocks(editor);
    if (blocks.length) return blocks;
    const block = ArtSelection.getCurrentBlock(editor);
    return block?.matches('div:not(.page-content)') && !block.closest(LOCKED) ? [block] : [];
  }

  function _parts(editor, block) {
    const id = block.dataset.artSplit;
    if (!id || block.nodeName === 'LI') return [block];
    return [...editor.querySelectorAll(`[data-art-split="${CSS.escape(id)}"]`)].filter(part => part.nodeName === block.nodeName);
  }

  function _logicalBlocks(editor) {
    const seen = new Set();
    return selectedBlocks(editor).map(block => _parts(editor, block)).filter(parts => {
      if (seen.has(parts[0])) return false;
      seen.add(parts[0]);
      return true;
    });
  }

  // Власне значення абзацу (px, pt), інакше — те, що дає вигляд аркуша. Поле «на ширину екрана» й
  // продовження абзацу змінюють лише вигляд, тому власне значення має перевагу.
  function _pixels(block, prop, computed) {
    const own = /^(-?[\d.]+)(px|pt)$/.exec(block.style[prop]);
    return own ? parseFloat(own[1]) * (own[2] === 'pt' ? 96 / 72 : 1) : parseFloat(computed[prop]) || 0;
  }

  // Міжрядковий інтервал у тих самих одиницях, що й у Word: 1 — одинарний.
  function _lineOf(block, computed = getComputedStyle(block)) {
    const own = Number(/^[\d.]+$/.exec(block.style.lineHeight)?.[0]);
    return (own || parseFloat(computed.lineHeight) / parseFloat(computed.fontSize) || 0) / ArtDocxImport.SINGLE_LINE_HEIGHT;
  }

  // Для панелі: викликається після кожного натискання, тож без виділення дивимося лише свій абзац.
  function readLines(editor) {
    const range = ArtSelection.getRange(editor);
    if (!range) return [];
    const block = range.collapsed ? elementOf(range.startContainer).closest(BLOCKS) : null;
    const blocks = range.collapsed ? (block && !block.matches('.page-content') ? [block] : []) : selectedBlocks(editor);
    return [...new Set(blocks.map(item => _lineOf(item)))];
  }

  function _readParagraph([block]) {
    const computed = getComputedStyle(block);
    const px = prop => _pixels(block, prop, computed);
    const list = block.nodeName === 'LI';
    const cell = isCell(block);
    const align = block.style.textAlign || computed.textAlign;
    // Місце для тексту між відступами: для клітинки — її вміст, для абзацу — він сам із полями.
    const room = parseFloat(computed.width) + (cell ? 0 : (parseFloat(computed.marginLeft) || 0) + (parseFloat(computed.marginRight) || 0));
    return {
      list,
      align: { center: 'center', right: 'right', end: 'right', justify: 'justify' }[align] || 'left',
      left: cell || list ? 0 : px('marginLeft'),
      right: cell || list ? 0 : px('marginRight'),
      first: list ? 0 : px('textIndent'),
      before: cell ? 0 : px('marginTop') * 0.75,
      after: cell ? 0 : px('marginBottom') * 0.75,
      line: _lineOf(block, computed),
      room
    };
  }

  // Оформлення кожного виділеного абзацу: відступи в px, інтервали в pt, міжрядковий — як у Word.
  function readParagraphs(editor) {
    return _logicalBlocks(editor).map(_readParagraph);
  }

  // Текст клітинки без власного абзацу: поля й відступ першого рядка має лише абзац.
  function _wrapCell(cell) {
    const p = document.createElement('p');
    p.style.marginTop = '0pt';
    p.style.marginBottom = '0pt';
    if (cell.style.textAlign) p.style.textAlign = cell.style.textAlign;
    cell.style.textAlign = '';
    p.append(...cell.childNodes);
    cell.append(p);
    return p;
  }

  function _dropEmptyStyle(node) {
    if (node.getAttribute('style') === '') node.removeAttribute('style');
  }

  // changes — готові значення CSS; порожній рядок прибирає властивість. Відступи пункту списку
  // визначає його рівень, тож їх тут не чіпаємо.
  function applyParagraph(editor, changes) {
    const props = PARAGRAPH_PROPS.filter(prop => prop in changes);
    const groups = _logicalBlocks(editor);
    if (!groups.length || !props.length) return false;
    return ArtLists.keepSelection(editor, moved => {
      groups.forEach(parts => parts.forEach(part => {
        const wrap = isCell(part) && props.some(prop => prop !== 'textAlign');
        const block = wrap ? _wrapCell(part) : part;
        // Курсор стояв у самій клітинці: тепер його місце в її абзаці.
        if (wrap) moved(part, block);
        props.forEach(prop => {
          if (block.nodeName === 'LI' && INDENT_PROPS.includes(prop)) return;
          block.style[prop] = changes[prop];
        });
        // Клітинка чи батьківський пункт можуть мати інше вирівнювання: тоді «ліворуч» треба записати явно.
        if (changes.textAlign === '' && !/^(?:left|start|-webkit-auto)$/.test(getComputedStyle(block).textAlign)) block.style.textAlign = 'left';
        _dropEmptyStyle(block);
        if (wrap) _dropEmptyStyle(part);
      }));
      return true;
    });
  }

  function shiftIndent(editor, delta) {
    const groups = _logicalBlocks(editor).filter(([block]) => block.nodeName !== 'LI' && !isCell(block));
    if (!groups.length) return false;
    groups.forEach(parts => {
      const left = Math.round(_pixels(parts[0], 'marginLeft', { marginLeft: '0' }));
      // Виступ першого рядка не може вийти за поле.
      const hanging = Math.max(0, -Math.round(_pixels(parts[0], 'textIndent', { textIndent: '0' })));
      const next = Math.max(delta < 0 ? Math.min(left, hanging) : 0, left + delta);
      parts.forEach(part => {
        part.style.marginLeft = next ? `${next}px` : '';
        _dropEmptyStyle(part);
      });
    });
    return true;
  }

  // ── Текст виділення ──
  function _block(node) {
    return elementOf(node)?.closest(BLOCKS) || null;
  }

  function _textNodes(editor, range) {
    const root = elementOf(range.commonAncestorContainer);
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const nodes = [];
    while (walker.nextNode()) {
      const node = walker.currentNode;
      if (!range.intersectsNode(node) || !editor.contains(node) || !node.length || node.parentElement.closest(LOCKED)) continue;
      // Пробіли між клітинками чи пунктами — розмітка, а не текст.
      const block = _block(node);
      if (!block || /^(?:UL|OL|TR|TBODY|THEAD|TABLE)$/.test(node.parentElement.nodeName)) continue;
      nodes.push(node);
    }
    return nodes;
  }

  // Вузли, що містять рівно виділений текст: крайні розрізаємо.
  function _splitSelection(editor, range) {
    const { startContainer, startOffset, endContainer, endOffset } = range;
    return _textNodes(editor, range).map(node => {
      const end = node === endContainer ? endOffset : node.length;
      const start = node === startContainer ? startOffset : 0;
      if (end <= start) return null;
      if (end < node.length) node.splitText(end);
      return start ? node.splitText(start) : node;
    }).filter(Boolean);
  }

  function _selectNodes(editor, nodes) {
    const range = document.createRange();
    const last = nodes[nodes.length - 1];
    range.setStart(nodes[0], 0);
    range.setEnd(last, last.length);
    ArtSelection.restore(range);
    ArtSelection.remember(editor);
  }

  function _caret(editor, node, offset) {
    const range = document.createRange();
    range.setStart(node, offset);
    range.collapse(true);
    ArtSelection.restore(range);
    ArtSelection.remember(editor);
  }

  // Лишає в host тільки node: решта вмісту переходить у такі самі елементи до й після нього.
  function _isolate(host, node) {
    [[false, 'before'], [true, 'after']].forEach(([tail, side]) => {
      const range = document.createRange();
      range.selectNodeContents(host);
      if (tail) range.setStartAfter(node);
      else range.setEndBefore(node);
      const rest = range.extractContents();
      if (!rest.textContent && !rest.querySelector('br,img')) return;
      const copy = host.cloneNode(false);
      copy.append(rest);
      host[side](copy);
    });
  }

  function _hostsOf(node, selector) {
    const hosts = [];
    for (let el = node.parentElement; el && !el.matches(BLOCKS); el = el.parentElement) {
      if (el.matches(selector)) hosts.push(el);
    }
    return hosts;
  }

  // ── Верхній і нижній індекс ──
  // Та сама розмітка, яку читає й пише DOCX: vertical-align і менший кегль від сусіднього тексту.
  const scriptOf = el => (el.nodeName === 'SPAN' && /^(?:super|sub)$/.test(el.style.verticalAlign) ? el.style.verticalAlign : '');
  const scriptHost = node => _hostsOf(node, 'span').find(scriptOf) || null;

  function scriptAt(editor) {
    const range = ArtSelection.getRange(editor);
    if (!range) return '';
    let node = range.startContainer;
    // Виділення може починатися в кінці попереднього вузла або на межі елементів.
    if (!range.collapsed) node = _textNodes(editor, range).find(item => item !== range.startContainer || range.startOffset < item.length) || node;
    else if (node.nodeType === 1) node = node.childNodes[Math.max(0, range.startOffset - 1)]?.firstChild || node.firstChild || node;
    const host = node.parentElement && scriptHost(node);
    return host ? scriptOf(host) : '';
  }

  function _dropScript(node) {
    _hostsOf(node, 'span').filter(scriptOf).forEach(host => {
      _isolate(host, node);
      host.style.verticalAlign = '';
      if (/em$/.test(host.style.fontSize)) host.style.fontSize = '';
      if (!host.getAttribute('style')) ArtSelection.unwrap(host);
    });
  }

  function _scriptSpan(kind) {
    const span = document.createElement('span');
    span.style.verticalAlign = kind;
    span.style.fontSize = '.7em';
    return span;
  }

  // Після Tab курсор стоїть у самій клітинці, а текст має йти в її абзац.
  function _enterCellBlock(range) {
    if (!range?.collapsed || !isCell(range.startContainer)) return;
    const { childNodes } = range.startContainer;
    const atStart = range.startOffset < childNodes.length;
    const child = childNodes[Math.min(range.startOffset, childNodes.length - 1)];
    if (child?.nodeType !== 1 || !child.matches('p,h1,h2,h3,h4,blockquote')) return;
    range.selectNodeContents(child);
    range.collapse(atStart);
  }

  function toggleScript(editor, kind) {
    const range = ArtSelection.getRange(editor);
    _enterCellBlock(range);
    if (!range || elementOf(range.startContainer).closest(LOCKED)) return false;
    if (range.collapsed) {
      const current = scriptAt(editor);
      // Нульовий пробіл тримає курсор поза індексом: інакше браузер друкував би далі в ньому.
      const mark = document.createTextNode(ZWSP);
      range.insertNode(mark);
      _dropScript(mark);
      if (current !== kind) {
        const span = _scriptSpan(kind);
        mark.replaceWith(span);
        span.append(mark);
      }
      _caret(editor, mark, 1);
      return true;
    }
    const nodes = _splitSelection(editor, range);
    if (!nodes.length) return false;
    const all = nodes.filter(node => !blank(node.data)).every(node => scriptHost(node) && scriptOf(scriptHost(node)) === kind);
    nodes.forEach(node => {
      _dropScript(node);
      if (all) return;
      const span = _scriptSpan(kind);
      node.replaceWith(span);
      span.append(node);
    });
    _selectNodes(editor, nodes);
    return true;
  }

  // Новий кегль, застосований до тексту індексу, має стояти зовні: усередині він скасував би .7em.
  function keepScriptInside(wrapper) {
    const host = scriptHost(wrapper);
    if (!host || scriptOf(wrapper)) return;
    _isolate(host, wrapper);
    if (host.textContent !== wrapper.textContent || host.querySelectorAll('br,img').length !== wrapper.querySelectorAll('br,img').length) return;
    // Між індексом і новою обгорткою може бути накреслення: воно лишається всередині індексу.
    wrapper.replaceWith(...wrapper.childNodes);
    host.before(wrapper);
    wrapper.append(host);
  }

  // ── Очистити форматування ──
  // Табуляція з DOCX тримається на white-space: це текст, а не оформлення.
  function _strip(el) {
    const keep = el.nodeName === 'SPAN' ? el.style.whiteSpace : '';
    el.removeAttribute('style');
    if (keep) el.style.whiteSpace = keep;
    else ArtSelection.unwrap(el);
  }

  function _coversBlock(range, block) {
    const rest = document.createRange();
    rest.selectNodeContents(block);
    if (block.contains(range.startContainer)) {
      rest.setEnd(range.startContainer, range.startOffset);
      if (!blank(rest.toString())) return false;
      rest.selectNodeContents(block);
    }
    if (block.contains(range.endContainer)) {
      rest.setStart(range.endContainer, range.endOffset);
      if (!blank(rest.toString())) return false;
    }
    return range.intersectsNode(block);
  }

  function _clearBlock(block, moved) {
    const inner = [...block.querySelectorAll(FORMAT_TAGS)].filter(el => el.closest(BLOCKS) === block && !el.closest('figure'));
    inner.forEach(_strip);
    block.querySelectorAll('a[style]').forEach(link => { if (link.closest(BLOCKS) === block) link.removeAttribute('style'); });
    PARAGRAPH_PROPS.forEach(prop => { block.style[prop] = ''; });
    _dropEmptyStyle(block);
    if (!/^(?:H[1-4]|BLOCKQUOTE)$/.test(block.nodeName)) return;
    const p = document.createElement('p');
    [...block.attributes].forEach(attr => p.setAttribute(attr.name, attr.value));
    p.append(...block.childNodes);
    block.replaceWith(p);
    moved(block, p);
  }

  // Без виділення очищає весь абзац. Частину абзацу — лише накреслення, шрифт і кольори; повністю
  // виділені абзаци стають звичайними. Списки, таблиці, посилання й зображення лишаються.
  function clearFormatting(editor) {
    const range = ArtSelection.getRange(editor);
    if (!range) return false;
    const collapsed = range.collapsed;
    const groups = _logicalBlocks(editor).filter(parts => collapsed || parts.every(part => _coversBlock(range, part)));
    const whole = new Set(groups.flat());
    const nodes = collapsed ? [] : _splitSelection(editor, range);
    if (!groups.length && !nodes.length) return false;
    const change = moved => {
      nodes.filter(node => !whole.has(_block(node))).forEach(node => {
        _hostsOf(node, FORMAT_TAGS).forEach(host => {
          _isolate(host, node);
          _strip(host);
        });
      });
      whole.forEach(block => _clearBlock(block, moved));
      return true;
    };
    if (!nodes.length) return ArtLists.keepSelection(editor, change);
    change(() => {});
    _selectNodes(editor, nodes);
    return true;
  }

  // ── Регістр ──
  const WORD = /[\p{L}\p{M}\p{N}'’ʼ\u00AD-]/u;
  const LETTER = /[\p{L}\p{N}]/u;
  const upper = text => text.toLocaleUpperCase('uk');
  const lower = text => text.toLocaleLowerCase('uk');

  // Стан читача переходить між вузлами одного абзацу: «сло<b>во</b>» — одне слово.
  function _caseReader(mode) {
    let inWord = false;
    let sentence = true;
    let ended = false;
    return char => {
      if (char === ZWSP) return char;
      const first = !inWord && LETTER.test(char);
      inWord = WORD.test(char) && (inWord || first);
      if (mode === 'title') return first ? upper(char) : lower(char);
      const capital = sentence && LETTER.test(char);
      if (capital) sentence = false;
      if (/[.!?…]/.test(char)) ended = true;
      else if (/\s/.test(char)) sentence = sentence || ended;
      else if (!/["'»”’)\]]/.test(char)) ended = false;
      return capital ? upper(char) : lower(char);
    };
  }

  // Текст логічного абзацу по вузлах: разом із його продовженням на інших аркушах, <br> — новий рядок.
  function _runs(editor, block) {
    const id = block.dataset.artSplit;
    const parts = id ? [...editor.querySelectorAll(`[data-art-split="${CSS.escape(id)}"]`)].filter(part => part.nodeName === block.nodeName) : [block];
    return parts.flatMap(part => {
      const walker = document.createTreeWalker(part, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
      const runs = [];
      while (walker.nextNode()) {
        const node = walker.currentNode;
        if (_block(node) !== part || elementOf(node).closest(LOCKED)) continue;
        if (node.nodeType === 3) runs.push({ node, text: node.data });
        else if (node.nodeName === 'BR') runs.push({ node, text: '\n' });
      }
      return runs;
    });
  }

  // Слово біля курсора. Курсор може стояти між вузлами, а слово — складатися з кількох.
  function _wordAt(editor, caret) {
    const block = _block(caret.startContainer);
    if (!block) return null;
    const runs = _runs(editor, block);
    const text = runs.map(run => run.text).join('');
    let position = 0;
    for (const { node, text: part } of runs) {
      if (node === caret.startContainer) position += caret.startOffset;
      else if (caret.comparePoint(node, node.nodeType === 3 ? node.length : 0) < 0) position += part.length;
    }
    const inWord = char => char === ZWSP || WORD.test(char);
    let start = position;
    let end = position;
    while (start > 0 && inWord(text[start - 1])) start -= 1;
    while (end < text.length && inWord(text[end])) end += 1;
    if (!LETTER.test(text.slice(start, end))) return null;
    const word = document.createRange();
    let offset = 0;
    let begun = false;
    runs.forEach(({ node, text: part }) => {
      const next = offset + part.length;
      if (node.nodeType === 3 && next > start && offset < end) {
        if (!begun) word.setStart(node, Math.max(0, start - offset));
        begun = true;
        word.setEnd(node, Math.min(part.length, end - offset));
      }
      offset = next;
    });
    return { range: word, shift: position - start };
  }

  // mode: upper, lower, sentence або title. Без виділення змінює слово, у якому стоїть курсор.
  function changeCase(editor, mode) {
    const selection = ArtSelection.getRange(editor);
    if (!selection) return false;
    const word = selection.collapsed ? _wordAt(editor, selection) : null;
    if (selection.collapsed && !word) return false;
    const nodes = _splitSelection(editor, word ? word.range : selection);
    if (!nodes.length) return false;
    if (mode === 'upper' || mode === 'lower') {
      nodes.forEach(node => { node.data = (mode === 'upper' ? upper : lower)(node.data); });
    } else {
      // Абзац читаємо від початку, навіть якщо виділено лише його частину: так видно межі слів і речень.
      const pending = new Set(nodes);
      nodes.forEach(node => {
        if (!pending.has(node)) return;
        const read = _caseReader(mode);
        _runs(editor, _block(node)).forEach(run => {
          const next = [...run.text].map(read).join('');
          if (pending.delete(run.node)) run.node.data = next;
        });
        pending.delete(node);
      });
    }
    if (!word) {
      _selectNodes(editor, nodes);
      return true;
    }
    let rest = word.shift;
    const last = nodes[nodes.length - 1];
    const home = nodes.find(node => {
      if (rest <= node.length) return true;
      rest -= node.length;
      return false;
    });
    _caret(editor, home || last, home ? rest : last.length);
    return true;
  }

  return {
    PARAGRAPH_PROPS, selectedBlocks, readParagraphs, readLines, applyParagraph, shiftIndent,
    toggleScript, scriptAt, keepScriptInside, clearFormatting, changeCase
  };
})();
