import { ANIMATION_DURATIONS, ANIMATION_EFFECT_LABELS, ANIMATION_KINDS, ANIMATION_KIND_LABELS, ANIMATION_START_LABELS, DEFAULT_ANIMATION, slideAnimations } from './animations.js';
import { createNode } from './utils.js';

const secondsLabel = ms => `${(ms / 1000).toLocaleString('uk-UA', { maximumFractionDigits: 2 })} с`;

// Вікно «Анімація об'єктів»: ефекти слайда в порядку показу, кожен окремим рядком.
// До «Застосувати» слайд не змінюється.
export function createAnimationForm(slide, selected, describe) {
  const items = slideAnimations(slide).map(({ element, animation }) => ({ ...animation, element }));
  // Однакові об'єкти слайда розрізняємо номером, інакше рядки не відрізнити.
  const seen = new Map();
  const total = new Map();
  slide.elements.forEach(element => total.set(describe(element), (total.get(describe(element)) || 0) + 1));
  const names = new Map(slide.elements.map(element => {
    const name = describe(element);
    seen.set(name, (seen.get(name) || 0) + 1);
    return [element, total.get(name) > 1 ? `${name} (${seen.get(name)})` : name];
  }));
  const freeKinds = element => ANIMATION_KINDS.filter(kind => !items.some(item => item.element === element && item.kind === kind));
  const add = (element, kind, start = 'click') => items.push({ element, kind, ...DEFAULT_ANIMATION[kind], start });
  // Вибрані разом об'єкти (зокрема група) з'являються одним клацанням.
  selected.filter(element => !element.animations?.length).forEach((element, index) => add(element, 'in', index ? 'with' : 'click'));

  const list = createNode('ol', { className: 'animation-list' });
  const empty = createNode('p', { className: 'animation-empty', text: 'На слайді ще немає анімації. Додайте об’єкт зі списку нижче.' });
  const picker = createNode('select', { className: 'input-like', attributes: { 'data-animation-object': '', 'aria-label': 'Об’єкт для анімації' } });
  const kindPicker = createNode('select', { className: 'input-like', attributes: { 'data-animation-kind': '', 'aria-label': 'Вид анімації' } });
  const addButton = createNode('button', { className: 'modal-btn', text: 'Додати', attributes: { type: 'button', 'data-animation-add': '' } });
  const adder = createNode('div', { className: 'animation-add' }, picker, kindPicker, addButton);

  const options = (entries, current) => entries.map(([value, text]) => createNode('option', { text, properties: { value, selected: value === current } }));
  const choice = (item, field, entries, name) => {
    const select = createNode('select', { className: 'input-like', attributes: { [`data-animation-${field}`]: '', 'aria-label': `${name}: ${names.get(item.element)}, ${ANIMATION_KIND_LABELS[item.kind].toLowerCase()}` } },
      ...options(entries, String(item[field])));
    return createNode('label', { className: 'animation-field' }, createNode('span', { text: name }), select);
  };
  const iconButton = (name, icon, title, disabled, onClick) => {
    const button = createNode('button', { className: 'animation-btn', attributes: { type: 'button', [`data-animation-${name}`]: '', title, 'aria-label': title }, properties: { disabled } },
      createNode('i', { className: `oi ${icon}`, attributes: { 'aria-hidden': 'true' } }));
    button.addEventListener('click', onClick);
    return button;
  };
  const readRows = () => list.querySelectorAll('.animation-row').forEach((row, index) => {
    items[index].effect = row.querySelector('[data-animation-effect]').value;
    items[index].start = row.querySelector('[data-animation-start]').value;
    items[index].duration = Number(row.querySelector('[data-animation-duration]').value);
  });
  // Миттєвий ефект тривалості не має.
  const syncDuration = row => {
    row.querySelector('[data-animation-duration]').disabled = row.querySelector('[data-animation-effect]').value === 'appear';
  };

  function renderKinds() {
    const element = slide.elements.find(item => item.id === picker.value);
    const kinds = element ? freeKinds(element) : [];
    kindPicker.replaceChildren(...options(kinds.map(kind => [kind, ANIMATION_KIND_LABELS[kind]]), kinds[0]));
  }

  // Після перебудови фокус лишається на тій самій дії, щоб кілька натискань поспіль працювали з клавіатури.
  function render(focusIndex = -1, focusName = '') {
    const picked = picker.value || selected[0]?.id;
    list.replaceChildren(...items.map((item, index) => {
      const move = offset => {
        readRows();
        items.splice(index, 1);
        items.splice(index + offset, 0, item);
        render(index + offset, offset < 0 ? 'up' : 'down');
      };
      // Тривалість з імпортованого файла може не збігатися з жодною зі списку.
      const durations = [...new Set([...ANIMATION_DURATIONS, item.duration])].sort((a, b) => a - b).map(ms => [String(ms), secondsLabel(ms)]);
      const row = createNode('li', { className: `animation-row${selected.includes(item.element) ? ' is-selected' : ''}` },
        createNode('span', { className: 'animation-name', attributes: { title: names.get(item.element) } },
          createNode('span', { className: 'animation-number', text: `${index + 1}.` }),
          createNode('span', { className: `animation-kind is-${item.kind}`, text: ANIMATION_KIND_LABELS[item.kind] }),
          createNode('span', { className: 'animation-object', text: names.get(item.element) })),
        createNode('span', { className: 'animation-buttons' },
          iconButton('up', 'oi-arrow-up', 'Раніше', index === 0, () => move(-1)),
          iconButton('down', 'oi-arrow-down', 'Пізніше', index === items.length - 1, () => move(1)),
          iconButton('remove', 'oi-trash-2', 'Прибрати анімацію', false, () => {
            readRows();
            items.splice(items.indexOf(item), 1);
            render(Math.min(index, items.length - 1), 'remove');
          })),
        choice(item, 'effect', Object.entries(ANIMATION_EFFECT_LABELS[item.kind]), 'Ефект'),
        choice(item, 'start', Object.entries(ANIMATION_START_LABELS), 'Початок'),
        choice(item, 'duration', durations, 'Тривалість')
      );
      row.querySelector('[data-animation-effect]').addEventListener('change', () => syncDuration(row));
      syncDuration(row);
      return row;
    }));
    empty.hidden = items.length > 0;
    const free = slide.elements.filter(element => freeKinds(element).length);
    picker.replaceChildren(...options(free.map(element => [element.id, names.get(element)]), free.some(element => element.id === picked) ? picked : free[0]?.id));
    renderKinds();
    adder.hidden = !free.length;
    const row = list.children[focusIndex];
    const button = row?.querySelector(`[data-animation-${focusName}]`);
    (button?.disabled ? row.querySelector('.animation-btn:not(:disabled)') : button)?.focus();
  }

  picker.addEventListener('change', renderKinds);
  addButton.addEventListener('click', () => {
    const element = slide.elements.find(item => item.id === picker.value);
    if (!element || !freeKinds(element).includes(kindPicker.value)) return;
    readRows();
    add(element, kindPicker.value);
    render();
    list.lastElementChild.scrollIntoView({ block: 'nearest' });
  });
  render();

  return {
    node: createNode('div', { className: 'animation-form' }, list, empty, adder),
    // ID об'єкта → його анімації з порядком показу.
    read() {
      readRows();
      const result = new Map();
      items.forEach(({ element, kind, effect, start, duration }, index) => {
        if (!result.has(element.id)) result.set(element.id, []);
        result.get(element.id).push({ kind, effect, start, duration, order: index + 1 });
      });
      return result;
    }
  };
}
