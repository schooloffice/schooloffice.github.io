import { STAGE_HEIGHT, STAGE_WIDTH, TEXT_SHAPE_TYPES } from './constants.js';
import { appendShapeGraphic, applyTextVisualStyles } from './element-rendering.js';
import { getCropGeometry } from './image-geometry.js';
import { createTextContainer, setTextContainerContent } from './text-list.js';
import { createChartNode } from './chart-element.js';
import { createTableNode } from './table-element.js';

function appendShape(svg, element, forThumb = false) {
  appendShapeGraphic(svg, element, {
    rectRadius: forThumb ? 6 : 12,
    shapeStrokeWidth: forThumb ? 8 : 10
  });
}

function applyTextSnapshotStyles(node, element, { showPlaceholder = false } = {}) {
  const isVisiblePlaceholder = !!element.isPlaceholder && showPlaceholder;
  node.style.margin = '0';
  node.style.padding = element.style.listType === 'none' ? '8px' : '8px 8px 8px 1.55em';
  node.style.whiteSpace = 'pre-wrap';
  node.style.wordBreak = 'break-word';
  applyTextVisualStyles(node, element, { visiblePlaceholder: isVisiblePlaceholder });
  setTextContainerContent(node, element.isPlaceholder && !showPlaceholder ? '' : element.content, element.style.listType, element.scripts);
}

function buildElementNode(element, forThumb = false) {
  const node = element.type === 'text' ? createTextContainer(element.style.listType) : document.createElement('div');
  node.style.position = 'absolute';
  node.style.left = `${element.x}px`;
  node.style.top = `${element.y}px`;
  node.style.width = `${element.w}px`;
  node.style.height = `${element.h}px`;
  node.style.zIndex = String(element.z || 1);
  node.style.overflow = 'visible';
  node.style.boxSizing = 'border-box';
  node.style.transform = `rotate(${element.rotation || 0}deg)`;
  node.style.transformOrigin = 'center center';

  if (element.type === 'text') {
    node.classList.add('slide-text-snapshot');
    applyTextSnapshotStyles(node, element, { showPlaceholder: forThumb });
  }

  // Порожній image-placeholder: у мініатюрі — легка рамка-підказка, у PDF/print
  // (forThumb=false) — нічого (службовий слот не потрапляє у показ/друк).
  if (element.type === 'image' && (element.isPlaceholder || !element.content)) {
    if (forThumb) {
      node.style.border = '2px dashed #cbd5e1';
      node.style.borderRadius = '8px';
      node.style.boxSizing = 'border-box';
    }
    return node;
  }

  if (element.type === 'image') {
    // Кадрування: вікно з overflow:hidden показує підпрямокутник, а зображення
    // лишається розміром у повну рамку й зсувається (однаково зі сценою).
    const crop = getCropGeometry(element.crop);
    const win = document.createElement('div');
    win.style.position = 'absolute';
    win.style.overflow = 'hidden';
    win.style.left = `${crop.l * 100}%`;
    win.style.top = `${crop.t * 100}%`;
    win.style.width = `${crop.visibleWidth * 100}%`;
    win.style.height = `${crop.visibleHeight * 100}%`;
    const img = document.createElement('img');
    img.src = element.content;
    img.alt = element.alt || '';
    img.style.position = 'absolute';
    img.style.width = `${crop.imageWidth * 100}%`;
    img.style.height = `${crop.imageHeight * 100}%`;
    img.style.left = `${crop.imageLeft * 100}%`;
    img.style.top = `${crop.imageTop * 100}%`;
    img.style.objectFit = element.style?.objectFit || 'cover';
    img.style.opacity = String(element.style?.opacity ?? 1);
    win.appendChild(img);
    node.appendChild(win);
  }

  if (element.type === 'shape') {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('width', '100%');
    svg.setAttribute('height', '100%');
    svg.setAttribute('viewBox', '0 0 100 100');
    appendShape(svg, element, forThumb);
    node.appendChild(svg);
    if (TEXT_SHAPE_TYPES.includes(element.shape) && element.content && (!element.isPlaceholder || forThumb)) {
      const text = createTextContainer(element.style.listType);
      text.className = 'shape-text-element';
      text.style.position = 'absolute';
      text.style.inset = '12%';
      text.style.width = '76%';
      text.style.height = '76%';
      text.style.display = element.style.listType === 'none' ? 'flex' : 'block';
      text.style.flexDirection = 'column';
      text.style.alignItems = 'stretch';
      text.style.justifyContent = 'center';
      text.style.overflow = 'hidden';
      applyTextSnapshotStyles(text, element, { showPlaceholder: forThumb });
      node.appendChild(text);
    }
  }

  if (element.type === 'table') {
    node.appendChild(createTableNode(element));
  }

  if (element.type === 'chart') {
    node.appendChild(createChartNode(element));
  }

  // Дані гіперпосилання для режиму показу (клік обробляє present-overlay).
  if (element.link && !forThumb) {
    node.dataset.linkKind = element.link.kind;
    if (element.link.kind === 'url') node.dataset.linkHref = element.link.href;
    else node.dataset.linkSlide = element.link.slideId;
    node.style.cursor = 'pointer';
  }

  return node;
}

const ACTION_LABELS = {
  show: 'Показати об’єкт',
  hide: 'Сховати об’єкт',
  toggle: 'Показати або сховати об’єкт'
};

// Прихованість об'єкта в показі живе лише в DOM знімка (ефемерно, модель не змінюється).
export function setSnapshotElementHidden(node, hidden) {
  node.style.visibility = hidden ? 'hidden' : '';
  if (hidden) node.setAttribute('aria-hidden', 'true');
  else node.removeAttribute('aria-hidden');
}

// Режим показу: ID об'єкта, початкова прихованість цілі й доступний з клавіатури
// тригер дії. PDF і друк беруть знімок без presentation — усі об'єкти видимі.
function applyPresentationBehavior(node, element) {
  node.dataset.elementId = element.id;
  if (element.startHidden) setSnapshotElementHidden(node, true);
  const kind = element.action?.kind;
  if (!Object.hasOwn(ACTION_LABELS, kind)) return;
  const text = node.textContent.replace(/\s+/g, ' ').trim().slice(0, 80);
  node.dataset.actionKind = kind;
  node.dataset.actionTarget = element.action.targetId;
  node.tabIndex = 0;
  node.setAttribute('role', 'button');
  node.setAttribute('aria-label', text ? `${text}. ${ACTION_LABELS[kind]}` : ACTION_LABELS[kind]);
  node.style.cursor = 'pointer';
}

export function createSlideSnapshot(slide, { presentation = false } = {}) {
  const wrap = document.createElement('div');
  wrap.style.width = `${STAGE_WIDTH}px`;
  wrap.style.height = `${STAGE_HEIGHT}px`;
  wrap.style.position = 'relative';
  wrap.style.background = slide.background || '#ffffff';
  wrap.style.overflow = 'hidden';
  const elements = [...slide.elements].sort((a, b) => (a.z || 1) - (b.z || 1));
  elements.forEach(element => {
    const node = buildElementNode(element, false);
    if (presentation) applyPresentationBehavior(node, element);
    wrap.appendChild(node);
  });
  return wrap;
}

export function createThumbSnapshot(slide) {
  const mini = document.createElement('div');
  mini.className = 'slide-thumb-mini';
  mini.style.background = slide.background || '#ffffff';
  const elements = [...slide.elements].sort((a, b) => (a.z || 1) - (b.z || 1));
  elements.forEach(element => {
    const node = buildElementNode(element, true);
    node.classList.add('slide-thumb-element');
    mini.appendChild(node);
  });
  return mini;
}

// Друк і PDF — один шлях: друк браузера. Колода лежить у самій сторінці редактора,
// тож діють ті самі стилі, що й на сцені, а текст і фігури лишаються векторними.
// Розмір аркуша (@page) і приховування редактора — у style.css.
let printDeck = null;
let titleBeforePrint = '';
let deckPreparedForPrint = false;

function mountPrintDeck(fileName, slides) {
  unmountPrintDeck();
  printDeck = document.createElement('div');
  printDeck.className = 'print-deck';
  slides.forEach(slide => {
    const page = createSlideSnapshot(slide);
    page.classList.add('print-slide');
    printDeck.appendChild(page);
  });
  document.body.appendChild(printDeck);
  document.body.classList.add('is-printing-slides');
  // Браузер пропонує назву сторінки як ім'я PDF-файла.
  titleBeforePrint = document.title;
  document.title = fileName || 'presentation';
}

function unmountPrintDeck() {
  deckPreparedForPrint = false;
  if (!printDeck) return;
  printDeck.remove();
  printDeck = null;
  document.body.classList.remove('is-printing-slides');
  document.title = titleBeforePrint;
}

export async function printPresentation(fileName, slides) {
  mountPrintDeck(fileName, slides);
  const deck = printDeck;
  // Недекодоване зображення лишило б на аркуші порожнє місце; пошкоджене не блокує друк.
  await Promise.all([...deck.querySelectorAll('img')].map(img => img.decode().catch(() => {})));
  if (deck !== printDeck) return;
  deckPreparedForPrint = true;
  window.print();
}

// Друк із меню самого браузера теж має друкувати слайди, а не вікно редактора.
export function bindBrowserPrint(getPresentation) {
  window.addEventListener('beforeprint', () => {
    if (deckPreparedForPrint) {
      deckPreparedForPrint = false;
      return;
    }
    const { fileName, slides } = getPresentation();
    mountPrintDeck(fileName, slides);
  });
  window.addEventListener('afterprint', unmountPrintDeck);
}
