import { createThumbSnapshot } from './export.js';
import { pushHistory } from './history.js';
import { state } from './state.js';
import { $$ } from './utils.js';

let draggedSlideId = null;
let revealedSlide = '';

export function renderSlideList({
  host,
  closeColorPopover,
  confirmDeleteSlide,
  duplicateSlide,
  markDirty,
  moveSlide,
  renderWorkspace,
  setStatusRight
}) {
  const { scrollLeft, scrollTop } = host;
  host.innerHTML = '';
  state.slides.forEach((slide, index) => {
    const card = document.createElement('div');
    card.className = `slide-card${slide.id === state.currentSlideId ? ' active' : ''}`;
    card.draggable = true;
    card.dataset.slideId = slide.id;

    card.addEventListener('click', () => {
      state.currentSlideId = slide.id;
      state.selectedElementIds = [];
      closeColorPopover();
      renderWorkspace();
      setStatusRight('Слайд вибрано');
    });

    const startDrag = event => {
      draggedSlideId = slide.id;
      event.dataTransfer.effectAllowed = 'move';
      event.dataTransfer.setData('text/plain', slide.id);
      requestAnimationFrame(() => card.classList.add('dragging-card'));
    };
    card.addEventListener('dragstart', startDrag);
    card.addEventListener('dragend', () => {
      draggedSlideId = null;
      card.classList.remove('dragging-card');
      $$('.slide-card.drag-over').forEach(node => node.classList.remove('drag-over'));
    });
    card.addEventListener('dragover', event => {
      event.preventDefault();
      if (draggedSlideId && draggedSlideId !== slide.id) card.classList.add('drag-over');
    });
    card.addEventListener('dragleave', () => card.classList.remove('drag-over'));
    card.addEventListener('drop', event => {
      event.preventDefault();
      card.classList.remove('drag-over');
      const fromId = draggedSlideId || event.dataTransfer.getData('text/plain');
      if (fromId && fromId !== slide.id) reorderSlides(fromId, slide.id, { markDirty, renderWorkspace });
    });

    const head = document.createElement('div');
    head.className = 'slide-card-head';

    const titleWrap = document.createElement('div');
    titleWrap.className = 'slide-card-title-wrap';

    const dragHandle = document.createElement('button');
    dragHandle.type = 'button';
    dragHandle.className = 'slide-drag-handle';
    dragHandle.title = 'Перетягніть, щоб змінити порядок';
    dragHandle.innerHTML = '<i class="oi oi-grip-vertical"></i>';
    dragHandle.draggable = true;
    dragHandle.addEventListener('dragstart', startDrag);
    dragHandle.addEventListener('click', event => event.stopPropagation());

    const title = document.createElement('div');
    title.className = 'slide-card-title';
    const titleWord = document.createElement('span');
    titleWord.className = 'slide-card-title-word';
    titleWord.textContent = 'Слайд ';
    title.append(titleWord, String(index + 1));
    titleWrap.append(dragHandle, title);

    const cardActions = document.createElement('div');
    cardActions.className = 'slide-card-actions';
    cardActions.appendChild(makeMiniAction('oi oi-arrow-up', 'Перемістити вгору', () => moveSlideById(slide.id, -1, moveSlide)));
    cardActions.appendChild(makeMiniAction('oi oi-arrow-down', 'Перемістити вниз', () => moveSlideById(slide.id, 1, moveSlide)));
    cardActions.appendChild(makeMiniAction('oi oi-copy', 'Дублювати слайд', () => duplicateSlide(slide.id)));
    cardActions.appendChild(makeMiniAction('oi oi-trash-2', 'Видалити слайд', () => confirmDeleteSlide(slide.id)));

    head.append(titleWrap, cardActions);

    const thumbButton = document.createElement('button');
    thumbButton.type = 'button';
    thumbButton.className = 'slide-thumb-button';
    thumbButton.draggable = false;
    thumbButton.setAttribute('aria-label', `Слайд ${index + 1}`);
    thumbButton.setAttribute('aria-current', slide.id === state.currentSlideId ? 'true' : 'false');

    const thumb = document.createElement('div');
    thumb.className = 'slide-thumb';
    thumb.appendChild(createThumbSnapshot(slide));
    thumbButton.appendChild(thumb);

    card.append(head, thumbButton);
    host.appendChild(card);
  });
  revealActiveInStrip(host, scrollLeft);
  revealActiveInColumn(host, scrollTop);
}

// У стовпці прокручуємо лише після переходу чи переміщення, щоб не смикати список під час редагування.
function revealActiveInColumn(host, scrollTop) {
  if (host.scrollHeight <= host.clientHeight) return;
  host.scrollTop = scrollTop;
  const current = `${state.slides.findIndex(slide => slide.id === state.currentSlideId)}:${state.currentSlideId}`;
  if (current === revealedSlide) return;
  const card = host.querySelector('.slide-card.active');
  if (!card) return;
  revealedSlide = current;
  const area = host.getBoundingClientRect();
  const box = card.getBoundingClientRect();
  if (box.bottom > area.bottom) host.scrollTop += box.bottom - area.bottom + 6;
  else if (box.top < area.top) host.scrollTop += box.top - area.top - 6;
}

// На телефоні список — горизонтальна смуга: вибраний слайд разом із кнопками має бути видно.
function revealActiveInStrip(host, scrollLeft) {
  if (host.scrollWidth <= host.clientWidth) return;
  host.scrollLeft = scrollLeft;
  const card = host.querySelector('.slide-card.active');
  if (!card) return;
  const area = host.getBoundingClientRect();
  const box = card.getBoundingClientRect();
  if (box.right > area.right) host.scrollLeft += box.right - area.right + 6;
  else if (box.left < area.left) host.scrollLeft += box.left - area.left - 6;
}

export function renderSlideThumbnail(host, slideId = state.currentSlideId) {
  const slide = state.slides.find(item => item.id === slideId);
  const card = Array.from(host.querySelectorAll('.slide-card')).find(item => item.dataset.slideId === slideId);
  const thumb = card?.querySelector('.slide-thumb');
  if (!slide || !thumb) return false;
  thumb.replaceChildren(createThumbSnapshot(slide));
  return true;
}

function reorderSlides(fromId, toId, { markDirty, renderWorkspace }) {
  const fromIndex = state.slides.findIndex(slide => slide.id === fromId);
  const toIndex = state.slides.findIndex(slide => slide.id === toId);
  if (fromIndex === -1 || toIndex === -1 || fromIndex === toIndex) return;
  pushHistory();
  const [slide] = state.slides.splice(fromIndex, 1);
  state.slides.splice(toIndex, 0, slide);
  state.currentSlideId = slide.id;
  renderWorkspace();
  markDirty('Порядок слайдів змінено');
}

function moveSlideById(slideId, direction, moveSlide) {
  const index = state.slides.findIndex(slide => slide.id === slideId);
  if (index === -1) return;
  state.currentSlideId = slideId;
  moveSlide(direction);
}

function makeMiniAction(iconClass, title, handler) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'mini-btn';
  button.title = title;
  button.innerHTML = `<i class="${iconClass}"></i>`;
  button.addEventListener('click', event => {
    event.stopPropagation();
    handler();
  });
  return button;
}
