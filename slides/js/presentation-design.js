import { DEFAULT_TEXT_STYLE, LAYOUTS, LAYOUT_KEYS, THEMES, THEME_KEYS } from './constants.js';
import { createPlaceholderElement } from './templates.js';

export function getTheme(themeKey) {
  return THEMES.find(theme => theme.key === themeKey) || THEMES[0];
}

export function applyThemeToPresentation(presentation, themeKey) {
  if (!presentation || !Array.isArray(presentation.slides)) return false;
  if (!THEME_KEYS.includes(themeKey) || themeKey === presentation.theme) return false;

  const theme = getTheme(themeKey);
  presentation.theme = themeKey;
  presentation.slides.forEach(slide => { slide.background = theme.background; });
  return true;
}

const sameBox = (element, slot) => ['x', 'y', 'w', 'h'].every(key => element[key] === slot[key]);

// Заповнене поле, яке стоїть точно на місці попереднього макета, переходить на місце нового
// разом із типовим оформленням. Що користувач пересунув чи оформив сам, лишається його.
function overlaps(a, b) {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

function moveToSlot(element, from, to) {
  ['x', 'y', 'w', 'h'].forEach(key => { element[key] = to[key]; });
  if (element.type !== 'text') return;
  const previous = { ...DEFAULT_TEXT_STYLE, ...from.style };
  const next = { ...DEFAULT_TEXT_STYLE, ...to.style };
  Object.keys(next).forEach(key => {
    if (element.style[key] === previous[key]) element.style[key] = next[key];
  });
}

export function applyLayoutToSlide(slide, layoutKey) {
  if (!slide || !Array.isArray(slide.elements) || !LAYOUT_KEYS.includes(layoutKey)) return false;

  const layout = LAYOUTS.find(item => item.key === layoutKey);
  const previous = LAYOUTS.find(item => item.key === slide.layout);
  // Замінюємо лише порожні поля макета. Заповнені поля, власні написи й фігури лишаються.
  const kept = slide.elements.filter(element => !(element.isPlaceholder && element.placeholderType));
  const filled = kept.filter(element => element.placeholderType);
  // Місця попереднього макета визначаємо до будь-яких переміщень. Поле з другої колонки
  // спершу шукає другу колонку нового макета, і лише решта займає вільні місця по черзі.
  const slotsOf = (source, type) => (source?.slots || []).filter(slot => slot.type === type);
  const origins = new Map(filled.map(element => [element, slotsOf(previous, element.placeholderType).find(slot => sameBox(element, slot))]));
  const occupied = new Map();
  filled.forEach(element => {
    const type = element.placeholderType;
    const target = slotsOf(layout, type)[slotsOf(previous, type).indexOf(origins.get(element))];
    if (target && !occupied.has(target)) occupied.set(target, element);
  });
  const placed = new Set(occupied.values());
  filled.filter(element => !placed.has(element)).forEach(element => {
    const target = slotsOf(layout, element.placeholderType).find(slot => !occupied.has(slot));
    if (target) occupied.set(target, element);
  });

  // Заповнене поле без місця в новому макеті лишається, де було. Інші не насуваємо на нього:
  // хто накрив би нерухоме поле, теж не рухається.
  const slotOf = new Map([...occupied].map(([slot, element]) => [element, slot]));
  const staying = filled.filter(element => !slotOf.has(element) || !origins.get(element) || element.rotation);
  for (let index = 0; index < staying.length; index += 1) {
    filled.forEach(element => {
      if (!staying.includes(element) && overlaps(slotOf.get(element), staying[index])) staying.push(element);
    });
  }

  let z = kept.reduce((max, element) => Math.max(max, element.z || 1), 0) + 1;
  const placeholders = [];
  layout.slots.forEach(slot => {
    const element = occupied.get(slot);
    if (element) {
      if (!staying.includes(element)) moveToSlot(element, origins.get(element), slot);
      return;
    }
    placeholders.push(createPlaceholderElement(slot, z++));
  });

  slide.elements = [...kept, ...placeholders];
  slide.layout = layoutKey;
  return true;
}
