import { findMatches, planReplacement, replaceMatches, samePlace } from './text-find.js';
import { rangeFromOffsets } from './text-list.js';
import { createNode, debounce } from './utils.js';

const MODAL_ID = 'modalFind';
const HIGHLIGHT_ALL = 'art-find';
const HIGHLIGHT_CURRENT = 'art-find-current';
const NOTES_CURRENT_CLASS = 'find-notes-current';
const MAX_PAINTED = 2000;

function buildDialog() {
  const button = (className, text, dataset) =>
    createNode('button', { className, text, attributes: { type: 'button' }, dataset });
  const input = (id, type, placeholder) =>
    createNode('input', { id, attributes: { type, placeholder, autocomplete: 'off', spellcheck: 'false' } });

  return createNode('div', {
    id: MODAL_ID,
    className: 'modal-overlay find-overlay hidden',
    attributes: { role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'modalFindTitle', 'aria-hidden': 'true' }
  }, createNode('div', { className: 'modal-box find-box' },
    createNode('div', { id: 'modalFindTitle', className: 'modal-title' },
      createNode('i', { className: 'oi oi-search', attributes: { 'aria-hidden': 'true' } }),
      'Знайти й замінити'),
    createNode('div', { className: 'find-fields' },
      createNode('label', { className: 'find-field', attributes: { for: 'findInput' } },
        'Знайти', input('findInput', 'search', 'Слово або фраза')),
      createNode('label', { className: 'find-field', attributes: { for: 'replaceInput' } },
        'Замінити на', input('replaceInput', 'text', 'Новий текст')),
      createNode('label', { className: 'find-option' },
        createNode('input', { id: 'findMatchCase', attributes: { type: 'checkbox' } }),
        ' Враховувати регістр')),
    createNode('p', { id: 'findStatus', className: 'find-status', attributes: { role: 'status', 'aria-live': 'polite' } }),
    createNode('div', { className: 'modal-actions find-actions' },
      button('btn-secondary', 'Закрити', { closeModal: MODAL_ID }),
      button('btn-secondary', 'Замінити всі', { replaceAll: '' }),
      button('btn-secondary', 'Замінити', { replaceOne: '' }),
      button('btn-primary', 'Знайти далі', { findNext: '' }))));
}

function highlightSupported() {
  return typeof CSS !== 'undefined' && !!CSS.highlights && typeof Highlight === 'function';
}

export function createFindDialog({ getSlides, getCurrentSlideId, showMatch, pushHistory, onReplaced }) {
  const modal = document.body.appendChild(buildDialog());
  const findInput = modal.querySelector('#findInput');
  const replaceInput = modal.querySelector('#replaceInput');
  const matchCaseInput = modal.querySelector('#findMatchCase');
  const status = modal.querySelector('#findStatus');

  let matches = [];
  let current = -1;
  // Перемальовування з наших же викликів не має скидати щойно знайдений збіг.
  let busy = false;

  const isOpen = () => modal.classList.contains('active');
  const collect = () => findMatches(getSlides(), findInput.value, { matchCase: matchCaseInput.checked });

  // ---------- Підсвітка ----------
  function matchRange(match) {
    const node = Array.from(document.querySelectorAll('#stage .stage-element')).find(item => item.dataset.id === match.elementId);
    if (!node) return null;
    const element = getSlides().find(slide => slide.id === match.slideId)?.elements.find(item => item.id === match.elementId);
    let range = null;
    let expected = '';
    if (match.target === 'cell') {
      const cell = node.querySelector(`.slide-table-cell[data-row="${match.row}"][data-col="${match.col}"]`);
      if (cell) range = rangeFromOffsets(cell, match.start, match.end);
      expected = element?.table?.cells?.[match.row]?.[match.col] || '';
    } else {
      const text = node.querySelector('.text-element');
      if (text) range = rangeFromOffsets(text, match.start, match.end, element?.style?.listType || 'none');
      expected = element?.content || '';
    }
    // Після ручного редагування DOM може мати інші вузли, ніж модель: краще без підсвітки, ніж не те слово.
    return range && range.toString() === expected.slice(match.start, match.end) ? range : null;
  }

  function clearHighlights() {
    document.getElementById('notesField')?.classList.remove(NOTES_CURRENT_CLASS);
    if (!highlightSupported()) return;
    CSS.highlights.delete(HIGHLIGHT_ALL);
    CSS.highlights.delete(HIGHLIGHT_CURRENT);
  }

  function paint() {
    clearHighlights();
    if (!isOpen() || !highlightSupported()) return;
    const slideId = getCurrentSlideId();
    const all = new Highlight();
    matches.filter(match => match.slideId === slideId && match.target !== 'notes').slice(0, MAX_PAINTED).forEach(match => {
      const range = match === matches[current] ? null : matchRange(match);
      if (range) all.add(range);
    });
    if (all.size) CSS.highlights.set(HIGHLIGHT_ALL, all);
    const match = matches[current];
    const range = match && match.slideId === slideId && match.target !== 'notes' ? matchRange(match) : null;
    if (!range) return;
    const active = new Highlight(range);
    active.priority = 1;
    CSS.highlights.set(HIGHLIGHT_CURRENT, active);
  }

  // Вікно не має закривати знайдене: якщо закриває, переставляємо його до іншого краю.
  function uncover(match) {
    const box = modal.querySelector('.find-box');
    const target = match.target === 'notes' ? document.getElementById('notesField') : matchRange(match);
    const covers = () => {
      const a = box.getBoundingClientRect();
      const b = target.getBoundingClientRect();
      return a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
    };
    if (!target || !covers()) return;
    modal.classList.toggle('find-away');
    if (covers()) modal.classList.toggle('find-away');
  }

  // setSelectionRange не прокручує поле без фокуса, тож висоту тексту до збігу міряємо на копії.
  function revealNotes(match) {
    const field = document.getElementById('notesField');
    if (!field) return;
    field.classList.add(NOTES_CURRENT_CLASS);
    field.setSelectionRange(match.start, match.end);
    field.scrollIntoView({ block: 'nearest' });
    const mirror = field.cloneNode(false);
    mirror.removeAttribute('id');
    mirror.setAttribute('aria-hidden', 'true');
    mirror.tabIndex = -1;
    mirror.value = field.value.slice(0, match.end);
    mirror.style.cssText = `position:absolute;visibility:hidden;flex:none;height:0;min-height:0;width:${field.offsetWidth}px`;
    field.parentElement.appendChild(mirror);
    field.scrollTop = Math.max(0, mirror.scrollHeight - field.clientHeight / 2);
    mirror.remove();
  }

  function show(index) {
    current = index;
    const match = matches[index];
    const focused = document.activeElement;
    busy = true;
    try {
      showMatch(match, matches, index);
    } finally {
      busy = false;
    }
    paint();
    if (match.target === 'notes') revealNotes(match);
    uncover(match);
    if (modal.contains(focused) && document.activeElement !== focused) focused.focus({ preventScroll: true });
  }

  // ---------- Стан рядка статусу ----------
  function report(...before) {
    const parts = before.filter(Boolean);
    const match = matches[current];
    if (match) {
      const number = getSlides().findIndex(slide => slide.id === match.slideId) + 1;
      parts.push(`Збіг ${current + 1} з ${matches.length}.`, `Слайд ${number}${match.target === 'notes' ? ', нотатки' : ''}.`);
    } else if (matches.length) {
      parts.push(`Збігів: ${matches.length}.`);
    } else {
      parts.push(before.length ? 'Більше збігів немає.' : 'Нічого не знайдено.');
    }
    status.textContent = parts.join(' ');
  }

  function reset() {
    matches = [];
    current = -1;
    clearHighlights();
  }

  function refresh() {
    if (busy) return;
    liveRefresh.cancel();
    if (!isOpen()) {
      reset();
      return;
    }
    current = -1;
    matches = collect();
    paint();
    if (findInput.value) report();
    else status.textContent = '';
  }

  const liveRefresh = debounce(refresh, 150);

  // Пошук заново щоразу: текст міг змінитися, а номер збігу дійсний лише для того самого місця.
  function update() {
    liveRefresh.cancel();
    const previous = matches[current];
    matches = collect();
    const same = matches[current];
    if (!same || !samePlace(previous, same) || previous.start !== same.start || previous.end !== same.end) current = -1;
    if (matches.length) return true;
    reset();
    if (findInput.value) report();
    else status.textContent = 'Введіть текст для пошуку.';
    return false;
  }

  function firstFromCurrentSlide() {
    const slides = getSlides();
    const order = new Map(slides.map((slide, index) => [slide.id, index]));
    const from = order.get(getCurrentSlideId()) ?? 0;
    return Math.max(0, matches.findIndex(match => order.get(match.slideId) >= from));
  }

  function findNext() {
    if (!update()) return;
    show(current >= 0 ? (current + 1) % matches.length : firstFromCurrentSlide());
    report();
  }

  function applyReplacement(targets) {
    const plan = planReplacement(getSlides(), targets, replaceInput.value);
    if (!plan.replaced) return { ...plan, slideIds: [] };
    pushHistory();
    const { replaced, skipped, unchanged } = replaceMatches(getSlides(), targets, replaceInput.value);
    const changed = plan.groups.filter(group => group.accepted.length).map(group => group.match.slideId);
    const result = { replaced, skipped, slideIds: [...new Set(changed)] };
    busy = true;
    try {
      onReplaced(result);
    } finally {
      busy = false;
    }
    return { ...result, unchanged };
  }

  function replaceOne() {
    if (!update()) return;
    // Як у Word: перше натискання лише показує збіг, який буде замінено.
    if (current < 0) {
      findNext();
      return;
    }
    const match = matches[current];
    const groupStart = matches.findIndex(item => samePlace(item, match));
    const result = applyReplacement([match]);
    if (!result.replaced) {
      show((current + 1) % matches.length);
      report(result.skipped ? 'Збіг не замінено: текст став би задовгим.' : 'Збіг уже має такий текст.');
      return;
    }
    matches = collect();
    if (!matches.length) {
      reset();
    } else {
      // Далі — від місця після вставленого: інакше заміна, що містить шукане, зациклилася б.
      const after = match.start + replaceInput.value.length;
      let next = groupStart;
      while (samePlace(matches[next], match) && matches[next].start < after) next += 1;
      show(next < matches.length ? next : 0);
    }
    report('Замінено: 1.');
  }

  function replaceAll() {
    if (!update()) return;
    const result = applyReplacement(matches);
    matches = collect();
    current = -1;
    paint();
    if (!result.replaced && !result.skipped) {
      report('Усі збіги вже мають такий текст.');
      return;
    }
    report(`Замінено: ${result.replaced}.`, result.skipped ? `Не замінено, бо текст став би задовгим: ${result.skipped}.` : '');
  }

  // ---------- Вікно ----------
  function open(mode = 'find') {
    const target = mode === 'replace' ? replaceInput : findInput;
    [findInput, replaceInput].forEach(input => input.toggleAttribute('data-autofocus', input === target));
    if (!isOpen()) {
      modal.classList.remove('find-away');
      // Пункт закритого меню фокуса не прийме, тож повертаємо його на назву меню.
      const active = document.activeElement;
      const menu = active?.closest?.('.menu-dropdown')?.dataset.menu;
      const returnFocus = menu ? document.querySelector(`.menu-title[data-menu="${CSS.escape(menu)}"]`) : active;
      delete modal.dataset.officeReturnFocus;
      window.OfficeUI.openModal(modal, { focus: false, returnFocus: returnFocus === document.body ? null : returnFocus });
      refresh();
    }
    target.focus();
    target.select();
  }

  function close() {
    if (isOpen()) window.OfficeUI.closeModal(modal);
  }

  // Escape і клік повз вікно закривають його через OfficeUI, тож прибираємо за собою тут.
  document.addEventListener('office:overlayclose', event => {
    if (event.detail?.modal !== modal) return;
    liveRefresh.cancel();
    reset();
    status.textContent = '';
    // Попереднього місця вже може не бути: фокус у схованому полі перехоплював би скорочення редактора.
    if (modal.contains(document.activeElement)) document.activeElement.blur();
  });

  findInput.addEventListener('input', liveRefresh);
  matchCaseInput.addEventListener('change', liveRefresh);
  const onEnter = (input, action) => input.addEventListener('keydown', event => {
    if (event.key !== 'Enter' || event.isComposing) return;
    event.preventDefault();
    action();
  });
  onEnter(findInput, findNext);
  onEnter(replaceInput, replaceOne);
  modal.querySelector('[data-find-next]').addEventListener('click', findNext);
  modal.querySelector('[data-replace-one]').addEventListener('click', replaceOne);
  modal.querySelector('[data-replace-all]').addEventListener('click', replaceAll);
  modal.querySelector('[data-close-modal]').addEventListener('click', close);

  return { open, close, isOpen, refresh, getMatches: () => matches, getCurrentIndex: () => current };
}
