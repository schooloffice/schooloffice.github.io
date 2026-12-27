import { LIMITS } from './constants.js';

// Верхній і нижній індекс — єдине оформлення частини текстового блока. Модель: element.scripts,
// список { start, end, type } за позиціями символів у element.content, без перетинів і порожніх проміжків.
export const SCRIPT_TYPES = ['super', 'sub'];

function toMarks(content, scripts) {
  const marks = new Array(content.length).fill(null);
  // За порядком початку й одним проходом: файл із тисячами перекритих ділянок не має гальмувати редактор.
  let position = 0;
  (Array.isArray(scripts) ? scripts : []).slice(0, LIMITS.MAX_TEXT_LENGTH)
    .filter(item => SCRIPT_TYPES.includes(item?.type) && Number.isInteger(item.start) && Number.isInteger(item.end))
    .sort((a, b) => a.start - b.start)
    .forEach(item => {
      for (position = Math.max(position, item.start); position < Math.min(content.length, item.end); position += 1) {
        marks[position] = item.type;
      }
    });
  return marks;
}

function toRanges(content, marks) {
  const ranges = [];
  marks.forEach((type, index) => {
    // Розрив рядка не несе індексу: кожен рядок — окремий пункт списку чи абзац PPTX.
    if (!type || content[index] === '\n') return;
    const last = ranges[ranges.length - 1];
    if (last && last.end === index && last.type === type) last.end = index + 1;
    else ranges.push({ start: index, end: index + 1, type });
  });
  return ranges;
}

export function normalizeScripts(scripts, content) {
  if (!Array.isArray(scripts) || !scripts.length || !content) return [];
  return toRanges(content, toMarks(content, scripts));
}

// Рядок content, розбитий на частини з однаковим індексом: [{ text, type }].
export function scriptRuns(content, scripts, from = 0, to = content.length) {
  const runs = [];
  let position = from;
  (scripts || []).forEach(({ start, end, type }) => {
    const left = Math.max(start, position);
    const right = Math.min(end, to);
    if (left >= right) return;
    if (left > position) runs.push({ text: content.slice(position, left), type: null });
    runs.push({ text: content.slice(left, right), type });
    position = right;
  });
  if (position < to) runs.push({ text: content.slice(position, to), type: null });
  return runs;
}

// Замінює ділянку тексту елемента; вставлене успадковує індекс першого заміненого символу.
export function spliceElementText(element, start, end, replacement) {
  const marks = toMarks(element.content, element.scripts);
  const inherited = marks[start] || null;
  marks.splice(start, end - start, ...new Array(replacement.length).fill(inherited));
  element.content = `${element.content.slice(0, start)}${replacement}${element.content.slice(end)}`;
  element.scripts = toRanges(element.content, marks);
}

export function hasWholeScript(element, type) {
  const visible = element.content.replace(/\n/g, '').length;
  const covered = (element.scripts || []).reduce((sum, item) => sum + (item.type === type ? item.end - item.start : 0), 0);
  return visible > 0 && covered === visible;
}

export function setWholeScript(element, type) {
  element.scripts = type ? normalizeScripts([{ start: 0, end: element.content.length, type }], element.content) : [];
}
