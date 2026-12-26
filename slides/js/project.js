import { DEFAULT_IMAGE_STYLE, DEFAULT_LAYOUT, DEFAULT_SHAPE_STYLE, DEFAULT_TEXT_STYLE, DEFAULT_THEME, DEFAULT_TRANSITION, ELEMENT_ACTION_KINDS, FONT_FAMILY_KEYS, IMAGE_FIT_MODES, LAYOUT_KEYS, LIMITS, LIST_TYPES, SCHEMA_VERSION, SHAPE_TYPES, TEXT_ALIGNMENTS, TEXT_MODEL_VERSION, TEXT_SHAPE_TYPES, THEME_KEYS, TRANSITION_DURATIONS, TRANSITION_TYPES } from './constants.js';
import { clamp } from './utils.js';
import { normalizeAnimation, normalizeSlideAnimations } from './animations.js';
import { normalizeChart } from './chart-element.js';
import { normalizeTable, TABLE_LIMITS } from './table-element.js';
import { normalizeScripts } from './text-scripts.js';

const DEFAULT_PRESENTATION_NAME = 'моя презентація';

function clampCoord(value, fallback) {
  if (!Number.isFinite(value)) return fallback;
  return clamp(value, -LIMITS.MAX_COORD, LIMITS.MAX_COORD);
}

function clampSize(value, fallback) {
  if (!Number.isFinite(value)) return fallback;
  return clamp(value, LIMITS.MIN_SIZE, LIMITS.MAX_SIZE);
}

function clampText(value) {
  return typeof value === 'string' ? value.slice(0, LIMITS.MAX_TEXT_LENGTH) : '';
}

// Кадрування зберігаємо як частки рамки (l/t/r/b у [0..0.9]); протилежні разом
// не більш як 0.9, щоб лишалося хоча б 10% видимого вікна.
function normalizeCrop(crop) {
  const c = crop && typeof crop === 'object' ? crop : {};
  const f = value => (Number.isFinite(value) ? clamp(value, 0, 0.9) : 0);
  let l = f(c.l); let t = f(c.t); let r = f(c.r); let b = f(c.b);
  if (l + r > 0.9) r = Math.max(0, 0.9 - l);
  if (t + b > 0.9) b = Math.max(0, 0.9 - t);
  return { l, t, r, b };
}

// Джерело зображення приймаємо лише як локально створений data:image обмеженого
// розміру. Зовнішні URL нейтралізуємо і для файлів, і для старих чернеток: вони
// розкривають IP/метадані та ламають офлайн.
function sanitizeImageSrc(src) {
  if (typeof src !== 'string' || !src) return '';
  if (src.startsWith('data:image/') && src.length <= LIMITS.MAX_DATA_URL_LENGTH) return src;
  return '';
}

// Кольори (текст/фон/заливка/контур) приймаємо ЛИШЕ з безпечного allowlist:
// hex, rg[b]/hsl[a]() з самих чисел, або відоме ім'я. Це блокує `url(https://…)`
// у фоні чи fill/stroke, який інакше створив би зовнішній запит (P0).
const SAFE_HEX_COLOR = /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const SAFE_FUNC_COLOR = /^(?:rgb|rgba|hsl|hsla)\(\s*[0-9.,%\s/]+\)$/i;
const SAFE_NAMED_COLORS = new Set([
  'transparent', 'currentcolor', 'white', 'black', 'red', 'green', 'blue', 'yellow',
  'orange', 'purple', 'pink', 'gray', 'grey', 'brown', 'cyan', 'magenta', 'navy',
  'teal', 'lime', 'maroon', 'olive', 'silver', 'gold', 'beige', 'ivory', 'coral',
  'salmon', 'khaki', 'violet', 'indigo', 'turquoise', 'crimson', 'tomato', 'wheat',
  'aqua', 'fuchsia'
]);

function sanitizeColor(value, fallback) {
  if (typeof value !== 'string') return fallback;
  const v = value.trim().slice(0, 64);
  if (SAFE_HEX_COLOR.test(v) || SAFE_FUNC_COLOR.test(v)) return v;
  if (SAFE_NAMED_COLORS.has(v.toLowerCase())) return v;
  return fallback;
}

export function normalizePresentation(raw, { trusted = false } = {}) {
  if (!raw || typeof raw !== 'object') return null;
  if (!Array.isArray(raw.slides) || raw.slides.length === 0) return null;
  if (raw.slides.length > LIMITS.MAX_SLIDES) return null;

  let totalElements = 0;
  let totalTableCells = 0;
  for (const slide of raw.slides) {
    if (slide && Array.isArray(slide.elements)) {
      if (slide.elements.length > LIMITS.MAX_ELEMENTS_PER_SLIDE) return null;
      totalElements += slide.elements.length;
      let slideTableCells = 0;
      slide.elements.forEach(element => {
        if (element?.type !== 'table') return;
        if (Array.isArray(element.table?.merges) && element.table.merges.length > TABLE_LIMITS.MAX_MERGES) {
          slideTableCells = LIMITS.MAX_TABLE_CELLS_PER_SLIDE + 1;
          return;
        }
        const rows = clamp(Number.isInteger(element.table?.rows) ? element.table.rows : 3, TABLE_LIMITS.MIN_ROWS, TABLE_LIMITS.MAX_ROWS);
        const cols = clamp(Number.isInteger(element.table?.cols) ? element.table.cols : 4, TABLE_LIMITS.MIN_COLS, TABLE_LIMITS.MAX_COLS);
        slideTableCells += rows * cols;
      });
      if (slideTableCells > LIMITS.MAX_TABLE_CELLS_PER_SLIDE) return null;
      totalTableCells += slideTableCells;
    }
  }
  if (totalElements > LIMITS.MAX_TOTAL_ELEMENTS) return null;
  if (totalTableCells > LIMITS.MAX_TOTAL_TABLE_CELLS) return null;

  const slides = raw.slides.map((rawSlide, slideIndex) => {
    const slide = rawSlide && typeof rawSlide === 'object' ? rawSlide : {};
    return {
      id: typeof slide.id === 'string' ? slide.id.slice(0, 64) : `slide_${slideIndex}`,
      background: sanitizeColor(slide.background, '#ffffff'),
      layout: LAYOUT_KEYS.includes(slide.layout) ? slide.layout : DEFAULT_LAYOUT,
      transition: normalizeTransition(slide.transition),
      notes: clampText(slide.notes),
      elements: Array.isArray(slide.elements)
        ? slide.elements.slice(0, LIMITS.MAX_ELEMENTS_PER_SLIDE).map((element, elementIndex) => normalizeElement(element, elementIndex, { trusted }))
        : []
    };
  });

  // Гарантуємо унікальність ID слайдів і об'єктів. Дублікати (зокрема через
  // обрізання до 64 символів) ламають lookup, вибір, drag, delete, reorder та
  // elementDomMap. Перше входження зберігає свій ID, наступні отримують новий.
  const usedSlideIds = new Set();
  let slideSeq = 0;
  const usedElementIds = new Set();
  let elementSeq = 0;
  for (const slide of slides) {
    while (!slide.id || usedSlideIds.has(slide.id)) slide.id = `slide_${slideSeq++}`;
    usedSlideIds.add(slide.id);
    for (const element of slide.elements) {
      while (!element.id || usedElementIds.has(element.id)) element.id = `el_${elementSeq++}`;
      usedElementIds.add(element.id);
    }
  }

  // Посилання на слайд лишаємо лише якщо ціль існує (інакше «битий» перехід).
  for (const slide of slides) {
    for (const element of slide.elements) {
      if (element.link?.kind === 'slide' && !usedSlideIds.has(element.link.slideId)) element.link = null;
    }
  }
  // Дії при кліку перевіряємо вже після унікалізації ID об'єктів.
  slides.forEach(slide => normalizeSlideActions(slide));

  return {
    fileName: typeof raw.fileName === 'string' && raw.fileName.trim() ? raw.fileName.trim().slice(0, 200) : DEFAULT_PRESENTATION_NAME,
    theme: THEME_KEYS.includes(raw.theme) ? raw.theme : DEFAULT_THEME,
    slides,
    currentSlideId: slides.some(slide => slide.id === raw.currentSlideId) ? raw.currentSlideId : slides[0].id,
    selectedElementIds: []
  };
}

export function normalizeElement(element, index, { trusted = false } = {}) {
  const type = ['text', 'image', 'shape', 'table', 'chart'].includes(element?.type) ? element.type : 'text';
  const shape = SHAPE_TYPES.includes(element?.shape) ? element.shape : 'rect';
  const supportsText = type === 'text' || (type === 'shape' && TEXT_SHAPE_TYPES.includes(shape));
  const placeholder = typeof element?.placeholder === 'string' && element.placeholder.trim()
    ? clampText(element.placeholder)
    : (type === 'text' ? 'Введіть текст...' : '');
  const hasTextContent = typeof element?.content === 'string' && element.content.length > 0;
  // Явний isPlaceholder поважаємо для будь-якого типу (зокрема image-placeholder
  // макета); для тексту без явного прапорця — за наявністю вмісту.
  const isPlaceholder = typeof element?.isPlaceholder === 'boolean'
    ? element.isPlaceholder
    : (supportsText ? !hasTextContent : false);
  let content;
  if (supportsText) {
    content = hasTextContent ? clampText(element.content) : (placeholder || '');
  } else if (type === 'image') {
    content = sanitizeImageSrc(element?.content);
  } else {
    content = '';
  }

  return {
    id: typeof element?.id === 'string' ? element.id.slice(0, 64) : `el_${index}_${Math.random().toString(36).slice(2, 7)}`,
    type,
    shape,
    x: clampCoord(element?.x, 120),
    y: clampCoord(element?.y, 120),
    w: clampSize(element?.w, 240),
    h: clampSize(element?.h, 120),
    z: Number.isFinite(element?.z) ? clamp(element.z, 0, LIMITS.MAX_ELEMENTS_PER_SLIDE + 1) : index + 1,
    rotation: Number.isFinite(element?.rotation) ? ((element.rotation % 360) + 360) % 360 : 0,
    content,
    scripts: supportsText && !isPlaceholder ? normalizeScripts(element?.scripts, content) : [],
    placeholder,
    isPlaceholder,
    placeholderType: normalizePlaceholderType(element?.placeholderType, type),
    link: normalizeLink(element?.link),
    action: normalizeAction(element?.action),
    startHidden: element?.startHidden === true,
    animation: normalizeAnimation(element?.animation),
    groupId: typeof element?.groupId === 'string' && element.groupId ? element.groupId.slice(0, 64) : null,
    alt: type === 'image' && typeof element?.alt === 'string' ? clampText(element.alt) : '',
    crop: type === 'image' ? normalizeCrop(element?.crop) : null,
    table: type === 'table' ? normalizeTable(element?.table) : null,
    chart: type === 'chart' ? normalizeChart(element?.chart) : null,
    style: normalizeStyle(element?.style)
  };
}

// placeholderType має відповідати типу елемента: title/subtitle/body — лише для
// тексту, image — лише для зображення. Інакше зловмисний/пошкоджений файл міг би
// «закрити» слот макета невідповідним елементом.
// Гіперпосилання: лише https-URL (блокує javascript:/data:/http — безпека) або
// перехід на слайд за id (валідність slideId перевіряється у normalizePresentation).
function isValidHttpsUrl(value) {
  if (typeof value !== 'string' || value.length > 2000) return false;
  const trimmed = value.trim();
  // Пробіли в URL недопустимі (мали б бути %20); відхиляємо «https://x bad».
  // Браузерний і node-парсери трактують такі рядки по-різному, тож блокуємо явно.
  if (/\s/.test(trimmed)) return false;
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return false;
  }
  // Лише https і реальний хост — блокує javascript:/http:/data: та порожні
  // адреси на кшталт «https://?», «https://#».
  return parsed.protocol === 'https:' && !!parsed.hostname;
}

export function normalizeLink(link) {
  if (!link || typeof link !== 'object') return null;
  if (link.kind === 'url' && isValidHttpsUrl(link.href)) {
    return { kind: 'url', href: link.href.trim().slice(0, 2000) };
  }
  if (link.kind === 'slide' && typeof link.slideId === 'string' && link.slideId) {
    return { kind: 'slide', slideId: link.slideId.slice(0, 64) };
  }
  return null;
}

// Дія при кліку — лише kind з allowlist і ID цілі (без URL, коду чи інших полів).
// Чи є ціль на тому ж слайді, перевіряє normalizeSlideActions.
export function normalizeAction(action) {
  if (!action || typeof action !== 'object') return null;
  if (!ELEMENT_ACTION_KINDS.includes(action.kind)) return null;
  if (typeof action.targetId !== 'string' || !action.targetId) return null;
  return { kind: action.kind, targetId: action.targetId.slice(0, 64) };
}

// Дія діє лише на інший об'єкт того ж слайда; дію без цілі чи поряд із посиланням
// прибираємо. «Прихований на початку показу» лишається тільки в цілі чинної дії,
// інакше об'єкт зник би з показу без способу його показати. Мутує й повертає слайд.
export function normalizeSlideActions(slide) {
  const elements = Array.isArray(slide?.elements) ? slide.elements : [];
  const ids = new Set(elements.map(element => element.id));
  const targets = new Set();
  elements.forEach(element => {
    const action = element.action;
    if (action && (element.link || action.targetId === element.id || !ids.has(action.targetId))) element.action = null;
    if (element.action) targets.add(element.action.targetId);
  });
  elements.forEach(element => {
    element.startHidden = element.startHidden === true && targets.has(element.id);
  });
  return normalizeSlideAnimations(slide);
}

export function normalizeTransition(value) {
  const transition = value && typeof value === 'object' ? value : {};
  return {
    type: TRANSITION_TYPES.includes(transition.type) ? transition.type : DEFAULT_TRANSITION.type,
    duration: TRANSITION_DURATIONS.includes(transition.duration) ? transition.duration : DEFAULT_TRANSITION.duration
  };
}

function normalizePlaceholderType(value, type) {
  if (type === 'text' && ['title', 'subtitle', 'body'].includes(value)) return value;
  if (type === 'image' && value === 'image') return 'image';
  return null;
}

function normalizeStyle(style) {
  const src = style && typeof style === 'object' ? style : {};
  const merged = { ...DEFAULT_TEXT_STYLE, ...DEFAULT_SHAPE_STYLE, ...DEFAULT_IMAGE_STYLE, ...src };
  merged.color = sanitizeColor(merged.color, DEFAULT_TEXT_STYLE.color);
  merged.fill = sanitizeColor(merged.fill, DEFAULT_SHAPE_STYLE.fill);
  merged.stroke = sanitizeColor(merged.stroke, DEFAULT_SHAPE_STYLE.stroke);
  // align вставляється у CSS-селектор у renderToolbarState — суворий allowlist.
  merged.align = TEXT_ALIGNMENTS.includes(merged.align) ? merged.align : 'left';
  merged.bold = !!merged.bold;
  merged.italic = !!merged.italic;
  merged.underline = !!merged.underline;
  merged.strike = !!merged.strike;
  merged.fontSize = Number.isFinite(merged.fontSize) ? clamp(merged.fontSize, 4, 400) : DEFAULT_TEXT_STYLE.fontSize;
  merged.fontFamily = FONT_FAMILY_KEYS.includes(merged.fontFamily) ? merged.fontFamily : DEFAULT_TEXT_STYLE.fontFamily;
  // Інтервал — будь-яке число у діапазоні поля (0.8–3), не лише старі пресети,
  // інакше довільні значення (напр. 1.2) мовчки втрачаються при відкритті/відновленні.
  merged.lineHeight = Number.isFinite(merged.lineHeight) ? clamp(merged.lineHeight, 0.8, 3) : DEFAULT_TEXT_STYLE.lineHeight;
  merged.listType = LIST_TYPES.includes(merged.listType) ? merged.listType : DEFAULT_TEXT_STYLE.listType;
  // Зображення: режим вписування — суворий allowlist (йде в CSS object-fit),
  // прозорість — число 0..1.
  merged.objectFit = IMAGE_FIT_MODES.includes(merged.objectFit) ? merged.objectFit : DEFAULT_IMAGE_STYLE.objectFit;
  merged.opacity = Number.isFinite(merged.opacity) ? clamp(merged.opacity, 0, 1) : DEFAULT_IMAGE_STYLE.opacity;
  return merged;
}

export function slugify(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '') || 'presentation';
}

// getPresentation викликається після вибору місця: у файл потрапляє останній вміст і назва.
export function savePresentationFile(getPresentation, { fileName, saveAs = false, rename } = {}) {
  return window.OfficeShell.saveFile({
    name: slugify(fileName),
    extension: 'artslides.json',
    mime: 'application/json',
    description: 'Презентація ПЛЮС',
    saveAs,
    rename,
    create: () => new Blob(
      [JSON.stringify({ ...getPresentation(), schemaVersion: SCHEMA_VERSION, textModelVersion: TEXT_MODEL_VERSION }, null, 2)],
      { type: 'application/json' }
    )
  });
}

// Імпорт з файла — НЕдовірений: зовнішні URL та надмірні значення нейтралізуються.
export function parsePresentationText(text) {
  const parsed = JSON.parse(text);
  // Файли без версії — legacy v1. Явно невідому версію не відкриваємо
  // мовчки, бо майбутній формат може мати іншу семантику або втрачати дані.
  if (Object.prototype.hasOwnProperty.call(parsed || {}, 'schemaVersion') &&
      parsed.schemaVersion !== SCHEMA_VERSION) {
    return null;
  }
  if (Object.prototype.hasOwnProperty.call(parsed || {}, 'textModelVersion') &&
      (!Number.isInteger(parsed.textModelVersion) || parsed.textModelVersion < 1 || parsed.textModelVersion > TEXT_MODEL_VERSION)) {
    return null;
  }
  return normalizePresentation(parsed, { trusted: false });
}
