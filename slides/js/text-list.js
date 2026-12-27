import { SCRIPT_TYPES, normalizeScripts, scriptRuns } from './text-scripts.js';

const BLOCK_TAGS = new Set(['DIV', 'P', 'LI', 'UL', 'OL', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'BLOCKQUOTE', 'PRE', 'TR']);
const SCRIPT_TAGS = { SUP: 'super', SUB: 'sub' };

export function createTextContainer(listType = 'none') {
  if (listType === 'bullet') return document.createElement('ul');
  if (listType === 'number') return document.createElement('ol');
  return document.createElement('div');
}

function appendRuns(host, content, scripts, from, to) {
  scriptRuns(content, scripts, from, to).forEach(run => {
    if (!run.type) {
      host.appendChild(document.createTextNode(run.text));
      return;
    }
    const node = document.createElement(run.type === 'super' ? 'sup' : 'sub');
    node.textContent = run.text;
    host.appendChild(node);
  });
}

export function setTextContainerContent(node, content, listType = 'none', scripts = []) {
  const value = String(content || '');
  node.textContent = '';
  if (listType === 'none') {
    let host = node;
    // Напис фігури — flex-контейнер: без спільної обгортки кожен індекс став би окремим його елементом.
    if (node.classList.contains('shape-text-element')) {
      host = node.appendChild(document.createElement('div'));
      if (!value) host.appendChild(document.createElement('br'));
    }
    appendRuns(host, value, scripts, 0, value.length);
    return;
  }

  let position = 0;
  value.split('\n').forEach(line => {
    const item = document.createElement('li');
    appendRuns(item, value, scripts, position, position + line.length);
    node.appendChild(item);
    position += line.length + 1;
  });
}

// Текст і індекси з редагованого DOM. Браузер на Enter створює вкладені блоки або <br>:
// textContent їх губить, тому рядки збираємо самі.
export function readTextContainer(node, listType = 'none') {
  let content = '';
  const scripts = [];
  const isBlock = item => item?.nodeType === Node.ELEMENT_NODE && BLOCK_TAGS.has(item.tagName);
  const walk = (parent, script) => {
    parent.childNodes.forEach(item => {
      // Розрив наприкінці тексту перед блоком не дає окремого рядка й на екрані.
      const broken = isBlock(item) && item.previousSibling?.nodeType === Node.TEXT_NODE && item.previousSibling.data.endsWith('\n');
      if (item.previousSibling && !broken && (isBlock(item) || isBlock(item.previousSibling))) content += '\n';
      if (item.nodeType === Node.TEXT_NODE) {
        const text = item.data.replace(/\r/g, '');
        if (script && text) scripts.push({ start: content.length, end: content.length + text.length, type: script });
        content += text;
      } else if (item.nodeType === Node.ELEMENT_NODE) {
        // Останній <br> блока лише тримає висоту порожнього рядка.
        if (item.tagName === 'BR') content += item.nextSibling ? '\n' : '';
        else walk(item, SCRIPT_TAGS[item.tagName] || (SCRIPT_TYPES.includes(item.style?.verticalAlign) ? item.style.verticalAlign : script));
      }
    });
  };
  const items = listType === 'none' ? [] : Array.from(node?.children || []).filter(child => child.tagName === 'LI');
  if (items.length) {
    items.forEach((item, index) => {
      if (index) content += '\n';
      walk(item, null);
    });
  } else if (node) {
    walk(node, null);
  }
  return { content, scripts: normalizeScripts(scripts, content) };
}

// DOM-діапазон для позицій [start, end) у content. Працює лише з вузлом, який щойно намалював
// setTextContainerContent: після ручного редагування позиції вже можуть не збігатися.
export function rangeFromOffsets(node, start, end, listType = 'none') {
  const blocks = listType === 'none' ? [node] : Array.from(node.children);
  const range = document.createRange();
  let position = 0;
  let started = false;
  for (const block of blocks) {
    const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
    let text;
    while ((text = walker.nextNode())) {
      const stop = position + text.length;
      if (!started && start < stop) {
        range.setStart(text, Math.max(0, start - position));
        started = true;
      }
      if (started && end <= stop) {
        range.setEnd(text, end - position);
        return range;
      }
      position = stop;
    }
    if (listType !== 'none') position += 1;
  }
  return null;
}

export function splitListItemAtSelection(listNode) {
  const selection = window.getSelection();
  const range = selection?.rangeCount ? selection.getRangeAt(0) : null;
  const anchor = range?.startContainer?.nodeType === Node.ELEMENT_NODE
    ? range.startContainer
    : range?.startContainer?.parentElement;
  const item = anchor?.closest?.('li');
  if (!range || !item || item.parentElement !== listNode || !range.collapsed) return false;

  // Переносимо самі вузли, а не їхній текст: індекси в обох пунктах лишаються.
  const tail = document.createRange();
  tail.selectNodeContents(item);
  tail.setStart(range.startContainer, range.startOffset);
  const nextItem = document.createElement('li');
  nextItem.appendChild(tail.extractContents());
  [item, nextItem].forEach(node => {
    node.querySelectorAll('sup, sub').forEach(script => { if (!script.textContent) script.remove(); });
    if (!node.textContent) node.replaceChildren(document.createElement('br'));
  });
  item.after(nextItem);

  const caret = document.createRange();
  caret.selectNodeContents(nextItem);
  caret.collapse(true);
  selection.removeAllRanges();
  selection.addRange(caret);
  return true;
}
