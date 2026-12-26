import { LIMITS, TEXT_SHAPE_TYPES } from './constants.js';
import { TABLE_LIMITS, setTableCellText } from './table-element.js';
import { spliceElementText } from './text-scripts.js';

const MAX_CELL_LENGTH = Math.min(LIMITS.MAX_TEXT_LENGTH, TABLE_LIMITS.MAX_CELL_LENGTH);

// Регістр згортаємо посимвольно, щоб позиції в згорнутому й сирому тексті збігалися.
function fold(text, matchCase) {
  if (matchCase) return text;
  let folded = '';
  for (let index = 0; index < text.length; index += 1) {
    const lower = text[index].toLocaleLowerCase('uk');
    folded += lower.length === 1 ? lower : text[index];
  }
  return folded;
}

function hasOwnText(element) {
  if (element.isPlaceholder) return false;
  return element.type === 'text' || (element.type === 'shape' && TEXT_SHAPE_TYPES.includes(element.shape));
}

function isCovered(table, row, col) {
  return (table.merges || []).some(merge =>
    row >= merge.top && row <= merge.bottom && col >= merge.left && col <= merge.right &&
    (row !== merge.top || col !== merge.left));
}

function slideTexts(slide) {
  const texts = [];
  const add = (place, text) => {
    if (typeof text === 'string' && text) texts.push({ place: { slideId: slide.id, row: null, col: null, ...place }, text });
  };
  // Той самий порядок, у якому об'єкти малює полотно.
  [...(slide.elements || [])].sort((a, b) => (a.z || 1) - (b.z || 1)).forEach(element => {
    if (hasOwnText(element)) add({ elementId: element.id, target: 'text' }, element.content);
    if (element.type !== 'table') return;
    (element.table?.cells || []).forEach((cells, row) => cells.forEach((text, col) => {
      if (!isCovered(element.table, row, col)) add({ elementId: element.id, target: 'cell', row, col }, text);
    }));
  });
  add({ elementId: null, target: 'notes' }, slide.notes);
  return texts;
}

export function findMatches(slides, query, { matchCase = false } = {}) {
  const wanted = String(query ?? '');
  if (!wanted || /[\r\n]/.test(wanted)) return [];
  const needle = fold(wanted, matchCase);
  const matches = [];
  (slides || []).flatMap(slideTexts).forEach(({ place, text }) => {
    const haystack = fold(text, matchCase);
    let start = haystack.indexOf(needle);
    while (start !== -1) {
      const end = start + needle.length;
      matches.push({ ...place, start, end });
      start = haystack.indexOf(needle, end);
    }
  });
  return matches;
}

export function samePlace(a, b) {
  return !!a && !!b && a.slideId === b.slideId && a.target === b.target &&
    a.elementId === b.elementId && a.row === b.row && a.col === b.col;
}

function locate(slides, match) {
  const slide = slides.find(item => item.id === match.slideId);
  if (!slide) return null;
  if (match.target === 'notes') {
    return {
      text: String(slide.notes || ''),
      limit: LIMITS.MAX_TEXT_LENGTH,
      splice(start, end, value) { slide.notes = `${slide.notes.slice(0, start)}${value}${slide.notes.slice(end)}`; }
    };
  }
  const element = slide.elements.find(item => item.id === match.elementId);
  if (match.target === 'cell') {
    const text = element?.table?.cells?.[match.row]?.[match.col];
    if (typeof text !== 'string') return null;
    return {
      text,
      limit: MAX_CELL_LENGTH,
      splice(start, end, value) {
        const current = element.table.cells[match.row][match.col];
        setTableCellText(element.table, match.row, match.col, `${current.slice(0, start)}${value}${current.slice(end)}`);
      }
    };
  }
  if (!element || !hasOwnText(element)) return null;
  return {
    text: element.content,
    limit: LIMITS.MAX_TEXT_LENGTH,
    splice(start, end, value) { spliceElementText(element, start, end, value); },
    // Порожнє поле макета знову показує підказку, як після ручного очищення.
    finish() {
      if (element.content.trim() || !element.placeholder) return;
      element.content = element.placeholder;
      element.scripts = [];
      element.isPlaceholder = true;
    }
  };
}

function cleanReplacement(replacement) {
  return String(replacement ?? '').replace(/\r/g, '');
}

// Що саме зміниться, без зміни моделі: від цього залежить, чи потрібен крок історії.
export function planReplacement(slides, matches, replacement) {
  const value = cleanReplacement(replacement);
  const groups = [];
  let replaced = 0;
  let skipped = 0;
  let unchanged = 0;
  matches.forEach(match => {
    let group = groups[groups.length - 1];
    if (!group || !samePlace(group.match, match)) {
      const place = locate(slides, match);
      group = { match, place, length: place?.text.length || 0, accepted: [] };
      groups.push(group);
    }
    const { place, accepted } = group;
    const delta = value.length - (match.end - match.start);
    if (!place || match.start < 0 || match.end > place.text.length || match.start >= match.end) skipped += 1;
    else if (place.text.slice(match.start, match.end) === value) unchanged += 1;
    else if (delta > 0 && group.length + delta > place.limit) skipped += 1;
    else {
      group.length += delta;
      accepted.push(match);
      replaced += 1;
    }
  });
  return { value, groups, replaced, skipped, unchanged };
}

export function replaceMatches(slides, matches, replacement) {
  const { value, groups, replaced, skipped, unchanged } = planReplacement(slides, matches, replacement);
  groups.forEach(({ place, accepted }) => {
    // Від кінця тексту: позиції попередніх збігів лишаються дійсними.
    for (let index = accepted.length - 1; index >= 0; index -= 1) {
      place.splice(accepted[index].start, accepted[index].end, value);
    }
    if (accepted.length) place.finish?.();
  });
  return { replaced, skipped, unchanged };
}

export function replaceMatch(slides, match, replacement) {
  return replaceMatches(slides, [match], replacement).replaced === 1;
}
