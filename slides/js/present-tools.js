import { STAGE_HEIGHT, STAGE_WIDTH } from './constants.js';
import { createNode } from './utils.js';

// Засоби доповідача в показі: лазерна вказівка, перо й гумка. Малюнки лежать лише тут, окремо для
// кожного слайда, і зникають із кінцем показу: презентація, історія й чернетка про них не знають.

export const PEN_COLORS = [
  { value: '#dc2626', name: 'червоний' },
  { value: '#facc15', name: 'жовтий' },
  { value: '#16a34a', name: 'зелений' },
  { value: '#2563eb', name: 'синій' },
  { value: '#111827', name: 'чорний' }
];
const TOOL_KEYS = { l: 'laser', d: 'pen', e: 'eraser' };
const SVG = 'http://www.w3.org/2000/svg';
const PEN_WIDTH = 4;
const ERASER_RADIUS = 12;
// Клацання після протягування вказівкою — кінець руху, а не команда «далі».
const DRAG_THRESHOLD = 6;

function distanceToSegment(point, a, b) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const length = dx * dx + dy * dy;
  const t = length ? Math.min(1, Math.max(0, ((point.x - a.x) * dx + (point.y - a.y) * dy) / length)) : 0;
  return Math.hypot(point.x - a.x - t * dx, point.y - a.y - t * dy);
}

// Гумка стирає лінію цілою, щойно її торкнеться.
function strokeTouches(stroke, point, radius) {
  const reach = radius + stroke.width / 2;
  return stroke.points.some((current, index) => distanceToSegment(point, stroke.points[Math.max(0, index - 1)], current) <= reach);
}

const strokePath = points => points.map((point, index) => `${index ? 'L' : 'M'}${point.x.toFixed(1)} ${point.y.toFixed(1)}`).join('')
  + (points.length === 1 ? 'h.01' : '');

export function createPresentTools({ overlay, wrap }) {
  const strokes = new Map();
  let tool = null;
  let color = PEN_COLORS[0].value;
  let slideId = null;
  let stage = null;
  let layer = null;
  // Поточний рух: { pointerId, stroke } для пера або { pointerId, last } для гумки.
  let gesture = null;
  let press = null;
  let dragged = false;
  // Рух почато пером чи гумкою: клацання після нього не гортає, навіть якщо засіб уже вимкнули клавішею.
  let ownedPress = false;

  const button = (name, icon, title, onClick) => {
    const node = createNode('button', { className: 'present-tool', attributes: { type: 'button', 'data-present-tool': name, title, 'aria-label': title } },
      createNode('i', { className: `oi ${icon}`, attributes: { 'aria-hidden': 'true' } }));
    // Після миші фокус не лишається на кнопці, інакше Enter повторював би її замість показу.
    node.addEventListener('click', event => { onClick(); if (event.detail) node.blur(); });
    return node;
  };
  const toolButtons = {
    laser: button('laser', 'oi-circle-dot', 'Лазерна вказівка (L)', () => toggle('laser')),
    pen: button('pen', 'oi-pen', 'Перо (D)', () => toggle('pen')),
    eraser: button('eraser', 'oi-eraser', 'Гумка (E)', () => toggle('eraser'))
  };
  const clearButton = button('clear', 'oi-trash-2', 'Стерти все на слайді (Shift+E)', () => clearSlide());
  const colorButtons = PEN_COLORS.map(({ value, name }, index) => {
    const title = `Колір пера: ${name} (${index + 1})`;
    const node = createNode('button', { className: 'present-color', attributes: { type: 'button', 'data-pen-color': value, title, 'aria-label': title } });
    node.style.setProperty('--pen-color', value);
    node.addEventListener('click', event => { setColor(value); if (event.detail) node.blur(); });
    return node;
  });
  const palette = createNode('div', { className: 'present-colors', attributes: { role: 'group', 'aria-label': 'Колір пера' } }, ...colorButtons);
  const bar = createNode('div', { className: 'present-tools', attributes: { role: 'toolbar', 'aria-label': 'Засоби показу' } },
    toolButtons.laser, toolButtons.pen, palette, toolButtons.eraser, clearButton);
  const dot = createNode('div', { className: 'present-laser', attributes: { 'aria-hidden': 'true' } });
  dot.hidden = true;
  overlay.append(bar, dot);

  const slideStrokes = () => strokes.get(slideId) || [];

  function refresh() {
    Object.entries(toolButtons).forEach(([name, node]) => node.setAttribute('aria-pressed', String(tool === name)));
    colorButtons.forEach(node => node.setAttribute('aria-pressed', String(node.dataset.penColor === color)));
    palette.hidden = tool !== 'pen';
    clearButton.disabled = !slideStrokes().length;
    if (tool) overlay.dataset.activeTool = tool;
    else delete overlay.dataset.activeTool;
    if (tool !== 'laser') dot.hidden = true;
  }

  function endGesture() {
    gesture = null;
    press = null;
  }

  function setTool(name) {
    endGesture();
    tool = name;
    refresh();
  }

  const toggle = name => setTool(tool === name ? null : name);

  function setColor(value) {
    color = value;
    refresh();
  }

  function draw() {
    layer?.replaceChildren(...slideStrokes().map(stroke => stroke.node));
    refresh();
  }

  function clearSlide() {
    endGesture();
    strokes.delete(slideId);
    draw();
  }

  const scale = () => (stage?.getBoundingClientRect().width || STAGE_WIDTH) / STAGE_WIDTH;

  // Екранні координати → координати слайда: малюнок лишається на місці після зміни розміру вікна.
  function toSlide(event) {
    const box = stage.getBoundingClientRect();
    return { x: (event.clientX - box.left) / box.width * STAGE_WIDTH, y: (event.clientY - box.top) / box.height * STAGE_HEIGHT };
  }

  function erase(from, to) {
    const radius = ERASER_RADIUS / scale();
    const steps = Math.max(1, Math.ceil(Math.hypot(to.x - from.x, to.y - from.y) / radius));
    const path = Array.from({ length: steps + 1 }, (_, index) => ({
      x: from.x + (to.x - from.x) * index / steps,
      y: from.y + (to.y - from.y) * index / steps
    }));
    const left = slideStrokes().filter(stroke => !path.some(point => strokeTouches(stroke, point, radius)));
    if (left.length === slideStrokes().length) return;
    strokes.set(slideId, left);
    draw();
  }

  function moveLaser(event) {
    const box = stage?.getBoundingClientRect();
    const inside = box && event.clientX >= box.left && event.clientX <= box.right && event.clientY >= box.top && event.clientY <= box.bottom;
    dot.hidden = !inside;
    dot.style.left = `${event.clientX}px`;
    dot.style.top = `${event.clientY}px`;
  }

  wrap.addEventListener('pointerdown', event => {
    if (gesture) return;
    dragged = false;
    ownedPress = tool === 'pen' || tool === 'eraser';
    if (!tool || !stage || event.button) return;
    press = { x: event.clientX, y: event.clientY };
    if (tool === 'laser') {
      moveLaser(event);
      return;
    }
    event.preventDefault();
    wrap.setPointerCapture(event.pointerId);
    const point = toSlide(event);
    if (tool === 'eraser') {
      gesture = { pointerId: event.pointerId, last: point };
      erase(point, point);
      return;
    }
    const node = document.createElementNS(SVG, 'path');
    const stroke = { points: [point], width: Math.min(12, PEN_WIDTH / scale()), node };
    node.setAttribute('fill', 'none');
    node.setAttribute('stroke', color);
    node.setAttribute('stroke-width', String(stroke.width));
    node.setAttribute('stroke-linecap', 'round');
    node.setAttribute('stroke-linejoin', 'round');
    node.setAttribute('d', strokePath(stroke.points));
    strokes.set(slideId, [...slideStrokes(), stroke]);
    gesture = { pointerId: event.pointerId, stroke };
    draw();
  });

  wrap.addEventListener('pointermove', event => {
    if (!tool || !stage) return;
    if (press && Math.hypot(event.clientX - press.x, event.clientY - press.y) > DRAG_THRESHOLD) dragged = true;
    if (tool === 'laser') {
      moveLaser(event);
      return;
    }
    if (gesture?.pointerId !== event.pointerId) return;
    if (gesture.stroke) {
      const batch = event.getCoalescedEvents?.() || [];
      gesture.stroke.points.push(...(batch.length ? batch : [event]).map(toSlide));
      gesture.stroke.node.setAttribute('d', strokePath(gesture.stroke.points));
    } else {
      const point = toSlide(event);
      erase(gesture.last, point);
      gesture.last = point;
    }
  });

  const release = event => {
    press = null;
    if (gesture?.pointerId === event.pointerId) gesture = null;
    if (tool === 'laser' && event.pointerType !== 'mouse') dot.hidden = true;
  };
  wrap.addEventListener('pointerup', release);
  wrap.addEventListener('pointercancel', release);
  // Інакше протягування вказівки по зображенню починало б перенесення картинки браузером.
  wrap.addEventListener('dragstart', event => event.preventDefault());
  wrap.addEventListener('pointerleave', () => { dot.hidden = true; });

  refresh();

  return {
    // Викликається після кожного перемальовування слайда показу.
    attach(stageNode, id) {
      endGesture();
      stage = stageNode;
      slideId = id;
      layer = document.createElementNS(SVG, 'svg');
      layer.setAttribute('class', 'present-ink');
      layer.setAttribute('viewBox', `0 0 ${STAGE_WIDTH} ${STAGE_HEIGHT}`);
      layer.setAttribute('aria-hidden', 'true');
      stage.appendChild(layer);
      draw();
    },
    reset() {
      strokes.clear();
      stage = null;
      layer = null;
      slideId = null;
      color = PEN_COLORS[0].value;
      setTool(null);
    },
    // Пером і гумкою клацання не гортає показ і не відкриває посилань.
    ownsClick() {
      const owned = ownedPress || tool === 'pen' || tool === 'eraser' || (tool === 'laser' && dragged);
      ownedPress = false;
      return owned;
    },
    handleKey(event) {
      if (event.ctrlKey || event.metaKey || event.altKey) return false;
      if (event.key === 'Escape') {
        if (!tool) return false;
        setTool(null);
        return true;
      }
      const digit = PEN_COLORS[Number(event.key) - 1];
      if (digit && tool === 'pen') {
        setColor(digit.value);
        return true;
      }
      const key = window.OfficeUI.shortcutKey(event);
      if (!Object.hasOwn(TOOL_KEYS, key)) return false;
      // Утримана клавіша не має вмикати й вимикати засіб по колу.
      if (event.repeat) return true;
      if (key === 'e' && event.shiftKey) clearSlide();
      else toggle(TOOL_KEYS[key]);
      return true;
    }
  };
}
