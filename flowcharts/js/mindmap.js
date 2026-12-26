(function () {
  'use strict';

  // Карта знань — звичайні блоки типу topic, з'єднані лініями типу branch (від батька до дитини).
  // Окремої моделі дерева немає: ієрархію задають лише лінії, а порядок сусідів і бік
  // (ліворуч чи праворуч від центральної теми) — їхні позиції. Тому файл, чернетка, undo і
  // буфер працюють з картою так само, як з будь-якою схемою.
  const TOPIC = 'topic';
  const BRANCH = 'branch';
  const LEVEL_GAP = 56;
  const SIBLING_GAP = 14;
  const MAIN_GAP = 26;
  const MAP_GAP = 40;
  const MIN_COORD = 20;
  // Темні відтінки: білий текст на них читається (контраст понад 4,5:1).
  const BRANCH_COLORS = ['#2563eb', '#15803d', '#b45309', '#be123c', '#7c3aed', '#0f766e', '#c2410c', '#4338ca'];

  const isBranch = (conn) => conn?.type === BRANCH;

  // Ліс карт: батько, діти й рівень кожної теми.
  function buildForest(shapes, connections) {
    const nodes = new Map();
    (shapes || []).forEach((shape) => {
      if (shape.type === TOPIC) nodes.set(shape.id, { id: shape.id, parent: null, children: [], level: 0 });
    });
    (connections || []).filter(isBranch).forEach((conn) => {
      const parent = nodes.get(conn.from);
      const child = nodes.get(conn.to);
      if (!parent || !child || child.parent) return;
      child.parent = parent;
      parent.children.push(child);
    });
    const roots = [...nodes.values()].filter((node) => !node.parent);
    const queue = [...roots];
    while (queue.length) {
      const node = queue.shift();
      node.children.forEach((child) => {
        child.level = node.level + 1;
        queue.push(child);
      });
    }
    return { nodes, roots };
  }

  function branchOf(node) {
    const list = [];
    const stack = [node];
    while (stack.length) {
      const item = stack.pop();
      list.push(item);
      stack.push(...item.children);
    }
    return list;
  }

  // Чиста геометрія: box(id) -> {left, top, width, height}; повертає Map id -> {left, top}.
  // Центральна тема лишається на місці. Смуги сусідніх гілок не перетинаються по вертикалі,
  // а діти стоять за краєм батька, тож теми однієї карти не накладаються.
  function layoutTree(root, box) {
    const result = new Map();
    const centerX = (id) => box(id).left + box(id).width / 2;
    const centerY = (id) => box(id).top + box(id).height / 2;
    const ordered = (list) => [...list].sort((a, b) => centerY(a.id) - centerY(b.id));
    const gapOf = (node) => (node.level === 0 ? MAIN_GAP : SIBLING_GAP);
    const span = new Map();

    branchOf(root).reverse().forEach((node) => {
      const inner = node.children.reduce((sum, child) => sum + span.get(child.id), 0)
        + Math.max(0, node.children.length - 1) * gapOf(node);
      span.set(node.id, Math.max(box(node.id).height, inner));
    });

    const place = (parent, children, side) => {
      const own = result.get(parent.id);
      const parentBox = box(parent.id);
      const total = children.reduce((sum, child) => sum + span.get(child.id), 0)
        + Math.max(0, children.length - 1) * gapOf(parent);
      let cursor = own.top + parentBox.height / 2 - total / 2;
      ordered(children).forEach((child) => {
        const size = box(child.id);
        result.set(child.id, {
          left: side === 'left' ? own.left - LEVEL_GAP - size.width : own.left + parentBox.width + LEVEL_GAP,
          top: cursor + span.get(child.id) / 2 - size.height / 2,
        });
        cursor += span.get(child.id) + gapOf(parent);
        place(child, child.children, side);
      });
    };

    result.set(root.id, { left: box(root.id).left, top: box(root.id).top });
    const isLeft = (child) => centerX(child.id) < centerX(root.id);
    place(root, root.children.filter((child) => !isLeft(child)), 'right');
    place(root, root.children.filter(isLeft), 'left');
    return result;
  }

  // Плавна лінія гілки: ламана з коротких відрізків, щоб екран, межі схеми й експорт брали ті самі точки.
  function branchPoints(from, to) {
    const right = to.left + to.width / 2 >= from.left + from.width / 2;
    const start = { x: right ? from.left + from.width : from.left, y: from.top + from.height / 2 };
    const end = { x: right ? to.left : to.left + to.width, y: to.top + to.height / 2 };
    if (Math.abs(start.y - end.y) < 1) return [start, end];
    const middle = (start.x + end.x) / 2;
    const points = [];
    for (let step = 0; step <= 16; step++) {
      const t = step / 16;
      const u = 1 - t;
      const mix = (a, b, c, d) => u * u * u * a + 3 * u * u * t * b + 3 * u * t * t * c + t * t * t * d;
      points.push({
        x: Math.round(mix(start.x, middle, middle, end.x) * 10) / 10,
        y: Math.round(mix(start.y, start.y, end.y, end.y) * 10) / 10,
      });
    }
    return points;
  }

  function createMindMapController(options) {
    const {
      state,
      core,
      canvasContainer,
      bar,
      hiddenWithBar = [],
      createShape,
      connectShapes,
      removeConnectionDom,
      updateConnection,
      paintShape,
      selectShape,
      deselectAll,
      getSelectedShapes,
      saveSnapshot,
      discardSnapshot,
      revertSnapshot,
      scheduleRefresh,
      openTextModal,
      deleteSelected,
      showMessage,
      announce,
    } = options;
    const limits = core.PROJECT_LIMITS;
    const elOf = (id) => document.getElementById(id);
    const shapeOf = (id) => state.shapes.find((shape) => shape.id === id);
    const forest = () => buildForest(state.shapes, state.connections);
    const boxOf = (id) => {
      const el = elOf(id);
      return { left: el.offsetLeft, top: el.offsetTop, width: el.offsetWidth, height: el.offsetHeight };
    };
    const isTopic = (id) => shapeOf(id)?.type === TOPIC;
    const levelOf = (id) => forest().nodes.get(id)?.level ?? null;

    function moveTo(el, left, top) {
      el.style.left = `${left}px`;
      el.style.top = `${top}px`;
    }

    // Вигляд теми залежить від рівня, а рівень — від ліній, тож клас рахуємо, а не зберігаємо.
    function syncLevels(tree = forest()) {
      tree.nodes.forEach((node) => {
        const el = elOf(node.id);
        el?.classList.toggle('topic-root', node.level === 0);
        el?.classList.toggle('topic-main', node.level === 1);
        el?.classList.toggle('topic-sub', node.level > 1);
        if (el) paintShape(el, shapeOf(node.id).color, node.level);
      });
      return tree;
    }

    // Розставляє всі карти: спершу ту, яку змінили (anchorId), решту — нижче, якщо вона на них зайшла.
    // Щойно вставлені карти (newIds) поступаються місцем тим, що вже були.
    // Повертає false, коли карта не вміщається в межі координат файла.
    function layout(anchorId, newIds = []) {
      const { nodes, roots } = syncLevels();
      const anchor = nodes.get(anchorId);
      const anchorRoot = anchor ? roots.find((root) => branchOf(root).includes(anchor)) : null;
      const queue = roots.filter((root) => root !== anchorRoot).sort((a, b) => boxOf(a.id).top - boxOf(b.id).top);
      if (anchorRoot) queue.unshift(anchorRoot);
      const isNew = (root) => newIds.includes(root.id);
      queue.sort((a, b) => isNew(a) - isNew(b));

      const cache = new Map([...nodes.keys()].map((id) => [id, boxOf(id)]));
      const box = (id) => cache.get(id);
      const placed = [];
      const target = new Map();
      let scroll = null;
      let fits = true;
      queue.forEach((root) => {
        const positions = layoutTree(root, box);
        const area = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity, lastLeft: -Infinity, lastTop: -Infinity };
        positions.forEach((pos, id) => {
          area.minX = Math.min(area.minX, pos.left);
          area.minY = Math.min(area.minY, pos.top);
          area.maxX = Math.max(area.maxX, pos.left + box(id).width);
          area.maxY = Math.max(area.maxY, pos.top + box(id).height);
          area.lastLeft = Math.max(area.lastLeft, pos.left);
          area.lastTop = Math.max(area.lastTop, pos.top);
        });
        const limit = limits.maxCoord;
        const fit = (min, last) => {
          if (min < MIN_COORD) return Math.ceil(MIN_COORD - min);
          return last > limit ? Math.floor(Math.max(limit - last, MIN_COORD - min)) : 0;
        };
        const dx = fit(area.minX, area.lastLeft);
        let dy = fit(area.minY, area.lastTop);
        const hit = () => placed.find((other) => area.minX + dx < other.maxX + MAP_GAP && area.maxX + dx > other.minX - MAP_GAP
          && area.minY + dy < other.maxY + MAP_GAP && area.maxY + dy > other.minY - MAP_GAP);
        for (let other = hit(); other; other = hit()) dy = Math.ceil(other.maxY + MAP_GAP - area.minY);
        if (area.lastLeft + dx > limit || area.lastTop + dy > limit) fits = false;
        placed.push({ minX: area.minX + dx, minY: area.minY + dy, maxX: area.maxX + dx, maxY: area.maxY + dy });
        positions.forEach((pos, id) => target.set(id, { left: Math.round(pos.left + dx), top: Math.round(pos.top + dy) }));
        if (root === anchorRoot && !isNew(root)) scroll = { dx, dy };
      });
      if (!fits) return false;
      target.forEach((pos, id) => moveTo(elOf(id), pos.left, pos.top));
      // Карта відсунулася від краю полотна — зсуваємо й вікно, щоб вона не стрибала під рукою.
      if (scroll?.dx) canvasContainer.scrollLeft += scroll.dx * state.scale;
      if (scroll?.dy) canvasContainer.scrollTop += scroll.dy * state.scale;
      state.connections.filter(isBranch).forEach((conn) => updateConnection(conn.id));
      scheduleRefresh();
      return true;
    }

    // Завершує дію, для якої вже взято знімок: розставляє карту або повертає все, якщо вона завелика.
    // keep — для видалення й перейменування: їх не відхиляємо, теми завеликої карти лишаються на місцях.
    function settle(anchorId, { newIds, keep = false } = {}) {
      if (!state.shapes.some((shape) => shape.type === TOPIC)) return true;
      if (layout(anchorId, newIds)) return true;
      if (keep) {
        state.connections.filter(isBranch).forEach((conn) => updateConnection(conn.id));
        scheduleRefresh();
        return true;
      }
      revertSnapshot();
      showMessage('Карта завелика для полотна. Почніть нову карту для частини тем.');
      return false;
    }

    function reveal(el) {
      // Розміри з розкладки, а не з екрана: нова тема ще «виростає» в анімації.
      const pad = 24;
      const box = boxOf(el.id);
      const nudge = (scroll, size, start, length) => Math.min(start * state.scale - pad,
        Math.max(scroll, (start + length) * state.scale + pad - size));
      canvasContainer.scrollLeft = nudge(canvasContainer.scrollLeft, canvasContainer.clientWidth, box.left, box.width);
      canvasContainer.scrollTop = nudge(canvasContainer.scrollTop, canvasContainer.clientHeight, box.top, box.height);
    }

    function focusTopic(el) {
      if (!el) return;
      selectShape(el);
      el.focus({ preventScroll: true });
      reveal(el);
    }

    function selectedNode(tree = forest()) {
      const selected = getSelectedShapes();
      return selected.length === 1 ? tree.nodes.get(selected[0].id) || null : null;
    }

    function requireNode() {
      const node = selectedNode();
      if (!node) showMessage('Спочатку виберіть одну тему карти знань. Нову карту додає «Вставка → Карта знань».');
      return node;
    }

    function nextColor(root, exceptId) {
      const used = root.children.filter((child) => child.id !== exceptId).map((child) => shapeOf(child.id).color.toLowerCase());
      const count = (color) => used.filter((item) => item === color).length;
      return BRANCH_COLORS.reduce((best, color) => (count(color) < count(best) ? color : best));
    }

    function recolor(id, color) {
      const node = forest().nodes.get(id);
      branchOf(node).forEach((item) => {
        shapeOf(item.id).color = color;
        paintShape(elOf(item.id), color, item.level);
      });
    }

    // Під'єднує корінь карти id до теми parentId: колір нової гілки або колір гілки батька.
    // keepColor — гілку повертають туди, звідки вирізали.
    function attach(parentId, id, keepColor = false) {
      connectShapes(elOf(parentId), elOf(id), BRANCH);
      const { nodes } = forest();
      const parent = nodes.get(parentId);
      if (keepColor && parent.level === 0) return;
      recolor(id, parent.level === 0 ? nextColor(parent, id) : shapeOf(parentId).color);
    }

    function detach(id) {
      const conn = state.connections.find((item) => isBranch(item) && item.to === id);
      if (!conn) return;
      removeConnectionDom(conn.id);
      state.connections = state.connections.filter((item) => item !== conn);
    }

    // Бік для нової головної гілки — той, де гілок менше; спершу праворуч.
    function placeForParent(parent, el) {
      const own = boxOf(parent.id);
      const middle = own.left + own.width / 2;
      const leftCount = parent.children.filter((child) => boxOf(child.id).left + boxOf(child.id).width / 2 < middle).length;
      const left = parent.level === 0 && leftCount < parent.children.length - leftCount
        ? own.left - el.offsetWidth - LEVEL_GAP
        : own.left + own.width;
      const bottom = Math.max(own.top, ...parent.children.map((child) => boxOf(child.id).top + boxOf(child.id).height));
      moveTo(el, left, bottom + 1);
    }

    function addTopic(parent, place) {
      if (state.shapes.length >= limits.maxShapes || state.connections.length >= limits.maxConnections) {
        showMessage(`На схемі вже ${limits.maxShapes} блоків: це найбільша кількість.`);
        return null;
      }
      saveSnapshot();
      const own = boxOf(parent.id);
      const el = createShape(TOPIC, shapeOf(parent.id).color, 'Нова тема', own.left, own.top);
      attach(parent.id, el.id);
      syncLevels(); // розмір теми залежить від рівня, а місце — від розміру
      place(el);
      if (!settle(el.id)) return null;
      focusTopic(el);
      return el;
    }

    function addChild() {
      const node = requireNode();
      return node && addTopic(node, (el) => placeForParent(node, el));
    }

    function addSibling() {
      const node = requireNode();
      if (!node) return null;
      // Центральна тема сусідів не має, тож Enter додає їй гілку.
      if (!node.parent) return addTopic(node, (el) => placeForParent(node, el));
      const own = boxOf(node.id);
      return addTopic(node.parent, (el) => {
        moveTo(el, own.left + (own.width - el.offsetWidth) / 2, own.top + own.height / 2 + 1 - el.offsetHeight / 2);
      });
    }

    // Сусіди на тому самому боці згори вниз.
    function sameSide(node) {
      if (!node.parent) return [node];
      const center = (item) => boxOf(item.id).left + boxOf(item.id).width / 2;
      const middle = center(node.parent);
      const left = center(node) < middle;
      return node.parent.children
        .filter((item) => node.parent.level > 0 || (center(item) < middle) === left)
        .sort((a, b) => (boxOf(a.id).top + boxOf(a.id).height / 2) - (boxOf(b.id).top + boxOf(b.id).height / 2));
    }

    function moveSelected(step) {
      const node = requireNode();
      if (!node) return false;
      const list = sameSide(node);
      const other = list[list.indexOf(node) + step];
      if (!other) {
        announce(node.parent ? 'Гілка вже скраю.' : 'Центральну тему можна перетягнути мишею або пальцем.');
        return false;
      }
      saveSnapshot();
      const el = elOf(node.id);
      const box = boxOf(other.id);
      moveTo(el, el.offsetLeft, box.top + box.height / 2 + step - el.offsetHeight / 2);
      if (!settle(node.id)) return false;
      focusTopic(el);
      return true;
    }

    // Порядок і боки всіх дітей однієї теми — щоб відрізнити справжнє переміщення від дрижання руки.
    function orderSignature(parent) {
      const middle = boxOf(parent.id).left + boxOf(parent.id).width / 2;
      return parent.children
        .map((child) => ({ id: child.id, box: boxOf(child.id) }))
        .sort((a, b) => (a.box.top + a.box.height / 2) - (b.box.top + b.box.height / 2))
        .map(({ id, box }) => `${parent.level === 0 && box.left + box.width / 2 < middle ? 'l' : 'r'}${id}`)
        .sort((a, b) => (a[0] === b[0] ? 0 : a[0] < b[0] ? -1 : 1))
        .join();
    }

    // Перетягування гілки: тягнеться вся гілка, документ змінюється лише після відпускання.
    function beginDrag(el) {
      const tree = forest();
      const node = tree.nodes.get(el.id);
      if (!node) return null;
      const start = branchOf(node).map((item) => ({ el: elOf(item.id), ...boxOf(item.id) }));
      const own = new Set(start.map((item) => item.el.id));
      const lines = state.connections.filter((conn) => own.has(conn.from) || own.has(conn.to)).map((conn) => conn.id);
      const origin = start[0];
      let target = null;

      const shift = (dx, dy) => {
        start.forEach((item) => moveTo(item.el, item.left + dx, item.top + dy));
        lines.forEach(updateConnection);
      };
      const setTarget = (next) => {
        if (target === next) return;
        target?.classList.remove('topic-drop');
        target = next;
        target?.classList.add('topic-drop');
      };
      const topicAt = (point) => {
        const found = [...tree.nodes.keys()].find((id) => {
          if (own.has(id)) return false;
          const box = boxOf(id);
          return point.x >= box.left - 6 && point.x <= box.left + box.width + 6 && point.y >= box.top - 6 && point.y <= box.top + box.height + 6;
        });
        return found ? elOf(found) : null;
      };

      return {
        move(left, top, point) {
          shift(left - origin.left, top - origin.top);
          setTarget(topicAt(point));
        },
        finish(cancelled) {
          const parentEl = target;
          setTarget(null);
          const dx = el.offsetLeft - origin.left;
          const dy = el.offsetTop - origin.top;
          const reorder = !cancelled && !parentEl && node.parent;
          const dropped = reorder ? orderSignature(node.parent) : '';
          shift(0, 0);
          if (cancelled || (!dx && !dy)) return false;
          const newParent = parentEl && parentEl.id !== node.parent?.id ? parentEl.id : null;
          if (parentEl && !newParent) return false;
          if (reorder && dropped === orderSignature(node.parent)) return false;

          const placement = () => [...tree.nodes.keys()].map((id) => `${boxOf(id).left},${boxOf(id).top}`).join(';');
          const before = placement();
          const scroll = { left: canvasContainer.scrollLeft, top: canvasContainer.scrollTop };
          saveSnapshot();
          if (newParent) {
            detach(node.id);
            const parent = forest().nodes.get(newParent);
            const parentBox = boxOf(newParent);
            const onLeft = parent.level === 0 && origin.left + dx + origin.width / 2 < parentBox.left + parentBox.width / 2;
            placeForParent(parent, el);
            if (onLeft) moveTo(el, parentBox.left - el.offsetWidth - LEVEL_GAP, el.offsetTop);
            attach(newParent, node.id);
          } else {
            shift(dx, dy);
          }
          if (!settle(node.id)) return false;
          if (!newParent && placement() === before) {
            // Край полотна повернув карту на місце: кроку в історії не потрібно.
            discardSnapshot();
            canvasContainer.scrollLeft = scroll.left;
            canvasContainer.scrollTop = scroll.top;
            return false;
          }
          focusTopic(el);
          return true;
        },
      };
    }

    // Вибрані блоки разом з усіма підтемами вибраних тем.
    function expandBranches(elements) {
      const { nodes } = forest();
      const ids = new Set();
      (elements || []).filter(Boolean).forEach((el) => {
        const node = nodes.get(el.id);
        if (node) branchOf(node).forEach((item) => ids.add(item.id));
        else ids.add(el.id);
      });
      return [...ids].map(elOf).filter(Boolean);
    }

    // Колір гілки — для всієї гілки; колір центральної теми — лише для неї самої.
    function expandForColor(elements) {
      const { nodes } = forest();
      const roots = (elements || []).filter((el) => nodes.get(el?.id)?.level === 0);
      return [...new Set([...roots, ...expandBranches((elements || []).filter((el) => !roots.includes(el)))])];
    }

    const parentIdOf = (id) => forest().nodes.get(id)?.parent?.id || null;

    function descendantCount(id) {
      const node = forest().nodes.get(id);
      return node ? branchOf(node).length - 1 : 0;
    }

    function navigate(key) {
      const node = selectedNode();
      if (!node) return false;
      const center = (item) => boxOf(item.id).left + boxOf(item.id).width / 2;
      let next = null;
      if (key === 'ArrowUp' || key === 'ArrowDown') {
        const list = sameSide(node);
        next = list[list.indexOf(node) + (key === 'ArrowDown' ? 1 : -1)];
      } else {
        const toLeft = key === 'ArrowLeft';
        const outward = node.children.filter((child) => (center(child) < center(node)) === toLeft);
        outward.sort((a, b) => boxOf(a.id).top - boxOf(b.id).top);
        next = outward[Math.floor((outward.length - 1) / 2)];
        if (!next && node.parent && (center(node.parent) < center(node)) === toLeft) next = node.parent;
      }
      if (next) focusTopic(elOf(next.id));
      return true;
    }

    function run(action) {
      switch (action) {
        case 'topic-child': addChild(); return true;
        case 'topic-sibling': addSibling(); return true;
        case 'topic-up': moveSelected(-1); return true;
        case 'topic-down': moveSelected(1); return true;
        default: return false;
      }
    }

    // Клавіші карти діють лише тоді, коли вибрано одну тему й фокус на ній або ні на чому.
    // Esc знімає вибір — після цього Tab знову переходить між елементами сторінки.
    function onKeydown(event) {
      if (event.defaultPrevented || event.isComposing || event.ctrlKey || event.metaKey) return;
      if (document.querySelector('.modal.active, .office-storage-confirm, .menu-dropdown.open, .office-context-menu:not([hidden])')) return;
      const active = document.activeElement;
      const node = selectedNode();
      const free = !active || active === document.body || active.classList.contains('office-workspace');
      let handled = true;
      if (state.dragState?.el.isConnected && isTopic(state.dragState.el.id)) {
        // Поки гілку тягнуть, карту міняє лише вказівник; Esc повертає її на місце.
        if (event.key === 'Escape') state.dragState.cancel();
      } else if (!node || !(free || active.id === node.id)) {
        // Тему у фокусі, але не вибрану, Enter чи пробіл спершу вибирає.
        if (event.altKey || !active || !isTopic(active.id) || (event.key !== 'Enter' && event.key !== ' ')) return;
        focusTopic(active);
      } else if (event.altKey) {
        if (event.key === 'ArrowUp') moveSelected(-1);
        else if (event.key === 'ArrowDown') moveSelected(1);
        else return;
      } else if (event.key === ' ' || (event.key === 'Tab' && event.shiftKey)) {
        return; // пробіл із мишею рухає полотно
      } else if (event.repeat && !event.key.startsWith('Arrow')) {
        // Утримана клавіша не повинна додавати чи видаляти теми одну за одною.
      } else if (event.key === 'Tab') {
        addChild();
      } else if (event.key === 'Enter') {
        addSibling();
      } else if (event.key === 'F2') {
        openTextModal(elOf(node.id));
      } else if (event.key === 'Delete' || event.key === 'Backspace') {
        deleteSelected();
      } else if (event.key === 'Escape') {
        if (!document.querySelector('.help-panel:not([hidden])')) deselectAll();
        handled = false;
      } else if (event.key.startsWith('Arrow') && !event.shiftKey) {
        navigate(event.key);
      } else if ([...event.key].length === 1 && !(event.shiftKey && event.code === 'Digit1')) {
        openTextModal(elOf(node.id), event.key);
      } else {
        return;
      }
      if (!handled) return;
      event.preventDefault();
      event.stopPropagation();
    }

    function updateBar() {
      const node = selectedNode();
      hiddenWithBar.forEach((button) => { if (button) button.hidden = !!node; });
      if (!bar || bar.hidden === !node) return;
      bar.hidden = !node;
      // На вузькому екрані кнопки теми стоять за краєм панелі — показуємо їх одразу.
      const toolbar = bar.closest('.office-toolbar');
      if (node && toolbar && toolbar.scrollWidth > toolbar.clientWidth) {
        toolbar.scrollLeft += bar.getBoundingClientRect().left - toolbar.getBoundingClientRect().left - 44;
      }
    }

    function bind() {
      document.addEventListener('keydown', onKeydown, true);
      bar?.querySelectorAll('[data-topic-action]').forEach((button) => {
        button.addEventListener('click', () => run(button.dataset.topicAction));
      });
      updateBar();
    }

    return {
      attach,
      beginDrag,
      bind,
      descendantCount,
      expandBranches,
      expandForColor,
      focusTopic,
      isTopic,
      layout,
      levelOf,
      parentIdOf,
      run,
      settle,
      syncLevels,
      updateBar,
    };
  }

  window.FlowchartsMindMap = {
    BRANCH_COLORS,
    branchPoints,
    buildForest,
    createMindMapController,
    layoutTree,
  };
}());
