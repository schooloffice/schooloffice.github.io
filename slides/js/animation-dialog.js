import { ANIMATION_EFFECT_LABELS, ANIMATION_START_LABELS, DEFAULT_ANIMATION, animatedElements } from './animations.js';
import { createNode } from './utils.js';

// Вікно «Анімація об'єктів»: список у порядку появи. До «Застосувати» слайд не змінюється.
export function createAnimationForm(slide, selected, describe) {
  const items = animatedElements(slide).map(element => ({ element, effect: element.animation.effect, start: element.animation.start }));
  const add = element => {
    items.push({ element, ...DEFAULT_ANIMATION, start: 'click' });
  };
  // Вибрані разом об'єкти (зокрема група) з'являються одним клацанням.
  selected.filter(element => !element.animation).forEach((element, index) => {
    add(element);
    if (index) items[items.length - 1].start = 'with';
  });

  const list = createNode('ol', { className: 'animation-list' });
  const empty = createNode('p', { className: 'animation-empty', text: 'На слайді ще немає анімації. Додайте об’єкт зі списку нижче.' });
  const picker = createNode('select', { className: 'input-like', attributes: { 'aria-label': 'Об’єкт для анімації' } });
  const addButton = createNode('button', { className: 'modal-btn', text: 'Додати', attributes: { type: 'button', 'data-animation-add': '' } });
  const adder = createNode('div', { className: 'animation-add' }, picker, addButton);

  const choice = (item, field, labels, name) => {
    const select = createNode('select', { className: 'input-like', attributes: { [`data-animation-${field}`]: '', 'aria-label': `${name}: ${describe(item.element)}` } },
      ...Object.entries(labels).map(([value, text]) => createNode('option', { text, properties: { value, selected: item[field] === value } })));
    select.addEventListener('change', () => { item[field] = select.value; });
    return select;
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
  });

  // Після перебудови фокус лишається на тій самій дії, щоб кілька натискань поспіль працювали з клавіатури.
  function render(focusIndex = -1, focusName = '') {
    list.replaceChildren(...items.map((item, index) => {
      const move = offset => {
        readRows();
        items.splice(index, 1);
        items.splice(index + offset, 0, item);
        render(index + offset, offset < 0 ? 'up' : 'down');
      };
      return createNode('li', { className: `animation-row${selected.includes(item.element) ? ' is-selected' : ''}` },
        createNode('span', { className: 'animation-name', text: `${index + 1}. ${describe(item.element)}` }),
        choice(item, 'effect', ANIMATION_EFFECT_LABELS, 'Ефект'),
        choice(item, 'start', ANIMATION_START_LABELS, 'Початок'),
        createNode('span', { className: 'animation-buttons' },
          iconButton('up', 'oi-arrow-up', 'Раніше', index === 0, () => move(-1)),
          iconButton('down', 'oi-arrow-down', 'Пізніше', index === items.length - 1, () => move(1)),
          iconButton('remove', 'oi-trash-2', 'Прибрати анімацію', false, () => {
            readRows();
            items.splice(items.indexOf(item), 1);
            render(Math.min(index, items.length - 1), 'remove');
          }))
      );
    }));
    empty.hidden = items.length > 0;
    const free = slide.elements.filter(element => !items.some(item => item.element === element));
    picker.replaceChildren(...free.map(element => createNode('option', { text: describe(element), properties: { value: element.id } })));
    adder.hidden = !free.length;
    const row = list.children[focusIndex];
    const button = row?.querySelector(`[data-animation-${focusName}]`);
    (button?.disabled ? row.querySelector('.animation-btn:not(:disabled)') : button)?.focus();
  }

  addButton.addEventListener('click', () => {
    const element = slide.elements.find(item => item.id === picker.value);
    if (!element) return;
    readRows();
    add(element);
    render();
  });
  render();

  return {
    node: createNode('div', { className: 'animation-form' }, list, empty, adder),
    read() {
      readRows();
      return new Map(items.map((item, index) => [item.element.id, { effect: item.effect, start: item.start, order: index + 1 }]));
    }
  };
}
