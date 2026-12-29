(function () {
  'use strict';

  const ALIGN_MODES = ['left', 'center', 'right', 'top', 'middle', 'bottom'];
  const DISTRIBUTE_MODES = ['distribute-horizontal', 'distribute-vertical'];
  const HORIZONTAL_MODES = new Set(['left', 'center', 'right', 'distribute-horizontal']);
  const INPUT_OUTPUT_SKEW = Math.tan(20 * Math.PI / 180);

  const MODE_MESSAGES = {
    left: 'Блоки вирівняно ліворуч.',
    center: 'Блоки вирівняно по центру.',
    right: 'Блоки вирівняно праворуч.',
    top: 'Блоки вирівняно вгору.',
    middle: 'Блоки вирівняно посередині.',
    bottom: 'Блоки вирівняно вниз.',
    'distribute-horizontal': 'Блоки розподілено по горизонталі.',
    'distribute-vertical': 'Блоки розподілено по вертикалі.',
  };

  // Видимі межі блока. Ромб — повернутий на 45° квадрат, тож виходить за DOM-прямокутник;
  // паралелограм скошено на 20°. Вирівнювання йде за тим, що бачить учень, як і fit-to-view.
  function visualBox(box, decisionVertexDistance) {
    const cx = box.left + box.width / 2;
    const cy = box.top + box.height / 2;
    if (box.type === 'decision') {
      const d = decisionVertexDistance ? decisionVertexDistance(box) : box.width / Math.SQRT2;
      return { minX: cx - d, maxX: cx + d, minY: cy - d, maxY: cy + d };
    }
    if (box.type === 'input-output') {
      const skew = Math.abs(INPUT_OUTPUT_SKEW * box.height / 2);
      return { minX: box.left - skew, maxX: box.left + box.width + skew, minY: box.top, maxY: box.top + box.height };
    }
    return { minX: box.left, maxX: box.left + box.width, minY: box.top, maxY: box.top + box.height };
  }

  function minimumCount(mode) {
    return DISTRIBUTE_MODES.includes(mode) ? 3 : 2;
  }

  // Нові позиції {id, left, top} лише для блоків, що зсуваються; null — невідомий режим або
  // замалий вибір. Кожен режим змінює одну вісь. Вирівнювання — до спільного краю чи центру
  // рамки вибору; розподіл лишає крайні блоки на місці й робить рівні проміжки між краями.
  // Позиції округлено до пікселя й не менші за 0; прив'язка до сітки не застосовується.
  function computeArrangement(boxes, mode, decisionVertexDistance) {
    if (!ALIGN_MODES.includes(mode) && !DISTRIBUTE_MODES.includes(mode)) return null;
    const items = (boxes || [])
      .filter((box) => box && box.id && Number.isFinite(box.left) && Number.isFinite(box.top))
      .map((box) => ({ box, visual: visualBox(box, decisionVertexDistance) }));
    if (items.length < minimumCount(mode)) return null;

    const horizontal = HORIZONTAL_MODES.has(mode);
    const lo = horizontal ? 'minX' : 'minY';
    const hi = horizontal ? 'maxX' : 'maxY';
    const deltas = new Map();

    if (ALIGN_MODES.includes(mode)) {
      const min = Math.min(...items.map((item) => item.visual[lo]));
      const max = Math.max(...items.map((item) => item.visual[hi]));
      items.forEach(({ box, visual }) => {
        let delta;
        if (mode === 'left' || mode === 'top') delta = min - visual[lo];
        else if (mode === 'right' || mode === 'bottom') delta = max - visual[hi];
        else delta = (min + max) / 2 - (visual[lo] + visual[hi]) / 2;
        deltas.set(box.id, delta);
      });
    } else {
      const sorted = [...items].sort((a, b) => ((a.visual[lo] + a.visual[hi]) - (b.visual[lo] + b.visual[hi]))
        || String(a.box.id).localeCompare(String(b.box.id)));
      const first = sorted[0].visual;
      const last = sorted[sorted.length - 1].visual;
      const sizes = sorted.reduce((sum, item) => sum + (item.visual[hi] - item.visual[lo]), 0);
      const gap = ((last[hi] - first[lo]) - sizes) / (sorted.length - 1);
      let cursor = first[lo];
      sorted.forEach((item) => {
        deltas.set(item.box.id, cursor - item.visual[lo]);
        cursor += (item.visual[hi] - item.visual[lo]) + gap;
      });
    }

    const moves = [];
    items.forEach(({ box }) => {
      const delta = deltas.get(box.id) || 0;
      const left = horizontal ? Math.max(0, Math.round(box.left + delta)) : box.left;
      const top = horizontal ? box.top : Math.max(0, Math.round(box.top + delta));
      if (left !== box.left || top !== box.top) moves.push({ id: box.id, left, top });
    });
    return moves;
  }

  // Розклад усього графа. Позиції обчислюємо окремо, щоб завелика схема
  // або скасована дія не залишили на полотні частково пересунуті блоки.
  function planLayout(shapes, connections) {
    const size = 2400;
    const margin = 40;
    const available = size - 2 * margin;
    const nodes = new Map();
    for (const shape of shapes) {
      if (!shape.id || nodes.has(shape.id) || shape.type === 'topic' ||
          ![shape.width, shape.height].every(n => Number.isFinite(n) && n > 0)) return [];
      const box = visualBox(shape, s => (s.width + s.height) / (2 * Math.SQRT2));
      nodes.set(shape.id, {
        shape, w: Math.ceil(box.maxX - box.minX), h: Math.ceil(box.maxY - box.minY),
        edges: [], incoming: 0, level: 0, neighbors: new Set(), before: new Set()
      });
    }
    if (!nodes.size) return [];
    for (const edge of connections) {
      const from = nodes.get(edge.from);
      const to = nodes.get(edge.to);
      if (!from || !to || from === to || edge.type === 'branch') continue;
      from.edges.push({ to, type: edge.type });
      from.neighbors.add(to);
      to.neighbors.add(from);
      if (edge.type === 'line') to.edges.push({ to: from, type: 'line' });
      else to.incoming++;
    }

    // У кожній класифікації з лініями без стрілок починаємо з верхнього
    // блока. Порядок незалежних груп фіксуємо за порядком у документі,
    // бо після вирівнювання верхні координати залежать від висоти блока.
    const roots = [];
    const grouped = new Set();
    for (const node of nodes.values()) {
      if (grouped.has(node)) continue;
      const group = new Set([node]);
      let top = node;
      let onlyLines = true;
      for (const n of group) {
        grouped.add(n);
        if (n.shape.top < top.shape.top) top = n;
        if (n.incoming) onlyLines = false;
        for (const next of n.neighbors) group.add(next);
      }
      if (onlyLines) roots.push(top);
    }
    const priority = node => {
      if (node.shape.type === 'start-end' && /^початок$/i.test(node.shape.textRaw?.trim())) return 0;
      if (!node.incoming && node.edges.some(e => e.type !== 'line')) return 1;
      return node.incoming ? 3 : 2;
    };
    roots.push(...nodes.values());
    roots.sort((a, b) => priority(a) - priority(b));
    const order = type => type === 'yes' ? -1 : type === 'no' ? 1 : 0;
    const rows = [];
    const finished = [];
    function visit(node) {
      if (node.visited) return;
      node.visited = true;
      node.order = sequence++;
      node.edges.sort((a, b) => order(a.type) - order(b.type));
      for (const edge of node.edges) visit(edge.to);
      finished.push(node);
    }
    let sequence = 0;
    roots.forEach(visit);
    // Найдовший шлях без зворотних ребер ставить спільний вихід
    // нижче обох гілок, навіть коли одна з них довша.
    for (const node of finished.reverse()) {
      node.placed = true;
      (rows[node.level] ||= []).push(node);
      for (const { to } of node.edges) {
        if (!to.placed) to.level = Math.max(to.level, node.level + 1);
      }
    }

    const heights = rows.map(row => Math.max(...row.map(node => node.h)));
    const height = heights.reduce((sum, h) => sum + h, 0);
    const gap = (total, count) => Math.min(88, Math.floor((available - total) / Math.max(1, count - 1)));
    const dy = gap(height, rows.length);
    if (height > available || (rows.length > 1 && dy < 24)) return [];
    for (const row of rows) {
      if (row.reduce((sum, n) => sum + n.w, 0) + 24 * (row.length - 1) > available) return [];
      row.sort((a, b) => a.order - b.order);
      row.forEach((n, i) => { n.index = i; });
    }
    function swap(row, a, b) {
      row[a.index] = b;
      row[b.index] = a;
      [a.index, b.index] = [b.index, a.index];
    }
    // Спільний вихід міг бути відвіданий раніше за свою пару.
    for (const node of nodes.values()) {
      const yes = node.edges.find(e => e.type === 'yes')?.to;
      const no = node.edges.find(e => e.type === 'no')?.to;
      if (!yes || !no || yes.level !== no.level || yes === no) continue;
      yes.before.add(no);
      if (yes.index > no.index) swap(rows[yes.level], yes, no);
    }
    // Два зв’язки між тими самими рядами перетинаються, якщо порядок
    // їхніх кінців протилежний. Для сусідніх блоків достатньо порівняти
    // тільки їхні зв’язки. Спільні кінці та зворотні лінії не дублюємо.
    function improves(a, b) {
      if (a.before.has(b)) return false;
      let gain = 0;
      for (const u of a.neighbors) {
        for (const v of b.neighbors) {
          if (u.level === v.level && u.level !== a.level) gain += Math.sign(u.index - v.index);
        }
      }
      return gain > 0;
    }
    for (let pass = 0; pass < 12; pass++) {
      let changed = false;
      for (let r = 0; r < rows.length; r++) {
        const row = rows[pass % 2 ? rows.length - 1 - r : r];
        for (let i = 1; i < row.length; i++) {
          const j = pass % 2 ? row.length - i : i;
          if (improves(row[j - 1], row[j])) {
            swap(row, row[j - 1], row[j]);
            changed = true;
          }
        }
      }
      if (!changed) break;
    }
    let widest = 0;
    let y = margin;
    for (const [i, row] of rows.entries()) {
      const width = row.reduce((sum, n) => sum + n.w, 0);
      const dx = gap(width, row.length);
      const span = width + dx * (row.length - 1);
      widest = Math.max(widest, span);
      let x = -span / 2;
      for (const node of row) {
        node.cx = x + node.w / 2;
        node.cy = y + heights[i] / 2;
        x += node.w + dx;
      }
      y += heights[i] + dy;
    }
    // Центруємо групи над їхніми прикладами, не зачіпаючи сусідів.
    for (const row of rows.reverse()) {
      row.forEach((node, i) => {
        const children = node.edges.filter(e => e.to.level === node.level + 1).map(e => e.to.cx);
        if (children.length < 2) return;
        const prev = row[i - 1], next = row[i + 1];
        const min = (prev ? prev.cx + prev.w / 2 + 24 : -widest / 2) + node.w / 2;
        const max = (next ? next.cx - next.w / 2 - 24 : widest / 2) - node.w / 2;
        node.cx = Math.max(min, Math.min(max, (Math.min(...children) + Math.max(...children)) / 2));
      });
    }
    return [...nodes.values()].map(({ shape, cx, cy }) => ({
      id: shape.id,
      left: Math.round(margin + widest / 2 + cx - shape.width / 2),
      top: Math.round(cy - shape.height / 2)
    }));
  }

  function createShapeArrangeController(options) {
    const {
      getSelectedShapes,
      getShapeType,
      decisionVertexDistance,
      saveSnapshot,
      updateConnectionsForShape,
      updateHandleGroup,
      scheduleRefresh,
      announce,
    } = options || {};

    function toBox(el) {
      return {
        id: el.id,
        type: getShapeType ? getShapeType(el) : 'process',
        left: el.offsetLeft,
        top: el.offsetTop,
        width: el.offsetWidth,
        height: el.offsetHeight,
      };
    }

    // Одна дія — один крок undo: знімок береться лише тоді, коли хоч один блок справді зсувається.
    function arrangeSelected(mode) {
      const selected = (getSelectedShapes?.() || []).filter((el) => el && el.isConnected);
      const needed = minimumCount(mode);
      if (selected.length < needed) {
        announce?.(needed === 3
          ? 'Для розподілу виберіть щонайменше 3 блоки (Shift+клік або Ctrl+A).'
          : 'Для вирівнювання виберіть щонайменше 2 блоки (Shift+клік або Ctrl+A).', 'selection');
        return { moved: 0, reason: 'selection' };
      }
      const moves = computeArrangement(selected.map(toBox), mode, decisionVertexDistance);
      if (!moves) return { moved: 0, reason: 'mode' };
      if (!moves.length) {
        announce?.('Вибрані блоки вже розташовані так.');
        return { moved: 0, reason: 'unchanged' };
      }

      saveSnapshot?.();
      const byId = new Map(selected.map((el) => [el.id, el]));
      moves.forEach((move) => {
        const el = byId.get(move.id);
        el.style.left = `${move.left}px`;
        el.style.top = `${move.top}px`;
      });
      moves.forEach((move) => {
        updateConnectionsForShape?.(move.id);
        updateHandleGroup?.(move.id);
      });
      scheduleRefresh?.();
      announce?.(MODE_MESSAGES[mode]);
      return { moved: moves.length, reason: null };
    }

    return {
      arrangeSelected,
    };
  }

  window.FlowchartsShapeArrange = {
    ALIGN_MODES,
    DISTRIBUTE_MODES,
    visualBox,
    minimumCount,
    computeArrangement,
    planLayout,
    createShapeArrangeController,
  };
})();
