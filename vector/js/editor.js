'use strict';

window.ArtVector = window.ArtVector || {};

(() => {
  const { state, utils, constants, geometry } = window.ArtVector;

  const SVG_NS = 'http://www.w3.org/2000/svg';

  // Сцена будується вузлами DOM, а не рядковими шаблонами: значення з project-файлу
  // потрапляють у setAttribute/textContent, тож жоден рядок не може «вийти» з
  // атрибута й стати розміткою. Той самий шлях використовує й SVG-експорт.
  function svgEl(tag, attrs = {}) {
    const node = document.createElementNS(SVG_NS, tag);
    Object.entries(attrs).forEach(([key, value]) => {
      if (value === undefined || value === null || value === false) return;
      node.setAttribute(key, String(value));
    });
    return node;
  }

  function fragmentOf(nodes) {
    const fragment = document.createDocumentFragment();
    nodes.forEach((node) => { if (node) fragment.appendChild(node); });
    return fragment;
  }

  const editor = {
    elements: {},
    // Викликається після кожного рендеру: панель «Шари» звіряє свій список зі сценою.
    onRender: null,

    init(elements) {
      this.elements = elements;
      geometry.measureText = (obj) => this.measureText(obj);
      // Після завантаження шрифту сайту текст має інший розмір.
      document.fonts?.addEventListener?.('loadingdone', () => this.textSizes.clear());
      this.renderAll();
    },

    getObjectById(id) {
      return state.objects.find((item) => item.id === id) || null;
    },

    getSelection() {
      return state.objects.filter((obj) => state.selectedIds.includes(obj.id) && this.isSelectable(obj));
    },

    // === Шари ===
    getLayer(id) {
      return state.layers.find((layer) => layer.id === id) || null;
    },

    activeLayer() {
      return this.getLayer(state.activeLayerId) || state.layers[state.layers.length - 1];
    },

    // Об'єкт без шару належить найнижчому — так само, як у project-io.js.
    layerOf(obj) {
      return this.getLayer(obj.layerId) || state.layers[0];
    },

    objectsOf(layer) {
      return state.objects.filter((obj) => this.layerOf(obj) === layer);
    },

    // У прихованому чи заблокованому шарі нічого не вибирається й не змінюється.
    isLayerOpen(layer) {
      return !!layer && !layer.hidden && !layer.locked;
    },

    isSelectable(obj) {
      return !!obj && this.isLayerOpen(this.layerOf(obj));
    },

    isHidden(obj) {
      return !!obj.hidden || this.layerOf(obj).hidden;
    },

    isLocked(obj) {
      return !!obj.locked || this.layerOf(obj).locked;
    },

    // Скільки об'єктів зі списку лежить у цьому шарі й під ним: місце для нового зверху шару.
    countUpTo(objects, layer) {
      const rank = state.layers.indexOf(layer);
      return objects.filter((obj) => state.layers.indexOf(this.layerOf(obj)) <= rank).length;
    },

    // Кладе об'єкти на верх шару, не порушуючи порядку шарів у state.objects.
    placeOnLayer(objects, layer) {
      objects.forEach((obj) => { obj.layerId = layer.id; });
      state.objects.splice(this.countUpTo(state.objects, layer), 0, ...objects);
    },

    // Після зміни шарів: порядок об'єктів — за шарами, недоступне знімається з вибору.
    syncLayers() {
      const known = state.objects;
      state.objects = state.layers.flatMap((layer) => known.filter((obj) => this.layerOf(obj) === layer));
      state.selectedIds = this.getSelection().map((obj) => obj.id);
      this.renderAll();
    },

    nextLayerName() {
      const prefix = `${constants.LAYER_LABEL} `;
      const used = state.layers.map(({ name }) => (name.startsWith(prefix) ? Number(name.slice(prefix.length)) || 0 : 0));
      return `${prefix}${Math.max(state.layers.length, ...used) + 1}`;
    },

    // Новий шар стає над активним і сам стає активним.
    addLayer() {
      const layer = { id: utils.uid('layer'), name: this.nextLayerName(), hidden: false, locked: false };
      state.layers.splice(state.layers.indexOf(this.activeLayer()) + 1, 0, layer);
      state.activeLayerId = layer.id;
      this.syncLayers();
      return layer;
    },

    // Видаляє шар разом з об'єктами; активним стає сусід знизу, а для найнижчого — зверху.
    deleteLayer(layer) {
      if (state.layers.length < 2) return;
      const index = state.layers.indexOf(layer);
      const content = this.objectsOf(layer);
      state.objects = state.objects.filter((obj) => !content.includes(obj));
      state.layers.splice(index, 1);
      if (!this.getLayer(state.activeLayerId)) state.activeLayerId = state.layers[Math.max(0, index - 1)].id;
      this.syncLayers();
    },

    canMoveLayer(layer, delta) {
      return !!state.layers[state.layers.indexOf(layer) + delta];
    },

    moveLayer(layer, delta) {
      const index = state.layers.indexOf(layer);
      state.layers.splice(index, 1);
      state.layers.splice(index + delta, 0, layer);
      this.syncLayers();
    },

    // Об'єкти вибору, які можна перенести в інший шар: заблоковані лишаються на місці.
    movableTo(layer) {
      if (!this.isLayerOpen(layer)) return [];
      return this.getSelection().filter((obj) => !obj.locked && this.layerOf(obj) !== layer);
    },

    moveToLayer(objects, layer) {
      state.objects = state.objects.filter((obj) => !objects.includes(obj));
      this.placeOnLayer(objects, layer);
      this.renderAll();
    },

    // Рамка тексту відносно його точки (x, y), без повороту.
    textSizes: new Map(),
    measureText(obj) {
      const key = `${obj.fontSize}|${obj.text}`;
      const known = this.textSizes.get(key);
      if (known) return known;
      const node = this.textNode({ ...obj, x: 0, y: 0, rotation: 0 });
      this.elements.drawingSvg.appendChild(node);
      const box = node.getBBox();
      node.remove();
      const size = { x: box.x, y: box.y, w: box.width, h: box.height };
      if (this.textSizes.size > 500) this.textSizes.clear();
      this.textSizes.set(key, size);
      return size;
    },

    setObjects(objects) {
      state.objects = utils.deepClone(objects || []);
      state.selectedObjectId = null;
      state.draftObject = null;
      this.renderAll();
    },

    resetLayers() {
      state.layers = [constants.defaultLayer()];
      state.activeLayerId = constants.DEFAULT_LAYER_ID;
    },

    // Нові об'єкти отримують назву на кшталт «Прямокутник 3»; старі файли без
    // назви показуються з типовою назвою за порядком, нічого не дописуючи у файл.
    objectLabel(obj) {
      if (!obj) return '';
      if (obj.name) return obj.name;
      const label = constants.OBJECT_LABELS[obj.type] || obj.type;
      const sameType = state.objects.filter((item) => item.type === obj.type);
      const ordinal = sameType.indexOf(obj);
      return `${label} ${ordinal === -1 ? sameType.length + 1 : ordinal + 1}`;
    },

    nextObjectName(type) {
      const label = constants.OBJECT_LABELS[type] || window.OfficeShapes[type]?.label || type;
      const prefix = `${label} `;
      // Разом із членами груп: після розгрупування назви не мають повторюватися.
      const all = geometry.flatten(state.objects);
      const used = all.map((item) => {
        const name = item.name || '';
        return name.startsWith(prefix) ? Number(name.slice(prefix.length)) || 0 : 0;
      });
      const count = all.filter((item) => item.type === type).length;
      return `${label} ${Math.max(count, ...used) + 1}`;
    },

    // Прихований об'єкт не видно, заблокований — захищений: обидва не змінюються
    // з полотна чи панелі параметрів, лише з панелі «Шари».
    isEditable(obj) {
      return this.isSelectable(obj) && !obj.hidden && !obj.locked;
    },

    // Копія (дублювання, вставлення) — окремий новий об'єкт: видимий і незаблокований.
    withFreshIdentity(obj) {
      const copy = utils.deepClone(obj);
      geometry.flatten([copy]).forEach((item) => { item.id = utils.uid(item.type); });
      copy.name = this.nextObjectName(copy.type);
      copy.hidden = false;
      copy.locked = false;
      return copy;
    },

    addObject(obj) {
      const next = utils.deepClone(obj);
      if (!next.name) next.name = this.nextObjectName(next.type);
      this.placeOnLayer([next], this.activeLayer());
      this.renderAll();
    },

    updateObject(id, patch) {
      const obj = this.getObjectById(id);
      if (!obj) return null;
      Object.assign(obj, patch);
      this.renderAll();
      return obj;
    },

    replaceObject(id, nextObject) {
      const index = state.objects.findIndex((item) => item.id === id);
      if (index === -1) return null;
      state.objects[index] = utils.deepClone(nextObject);
      this.renderAll();
      return state.objects[index];
    },

    deleteObjects(ids) {
      const before = state.objects.length;
      state.objects = state.objects.filter((item) => !ids.includes(item.id));
      state.selectedIds = state.selectedIds.filter((id) => !ids.includes(id));
      this.renderAll();
      return state.objects.length !== before;
    },

    // Чи вміститься додане в межі файла: інакше збережений проєкт не відкрився б.
    fitsLimits(added) {
      const { LIMITS } = window.ArtVector.projectIo;
      const all = geometry.flatten([...state.objects, ...added]);
      const points = all.reduce((sum, obj) => sum + (obj.points?.length || 0), 0);
      return all.length <= LIMITS.MAX_OBJECTS && points <= LIMITS.MAX_TOTAL_PEN_POINTS;
    },

    // Незалежні копії зі зсувом (дублювання, вставлення) лягають в активний шар і стають новим вибором.
    addCopies(objects) {
      const copies = objects.map((obj) => {
        const copy = geometry.translate(this.withFreshIdentity(obj), 20, 20);
        this.placeOnLayer([copy], this.activeLayer());
        return copy;
      });
      state.selectedIds = copies.map((copy) => copy.id);
      this.renderAll();
      return copies;
    },

    // Новий z-порядок для вибраних об'єктів або null, якщо рухати нікуди.
    // Кожен рухається лише у своєму шарі; взаємний порядок вибраних зберігається.
    reordered(ids, mode) {
      const picked = (obj) => ids.includes(obj.id) && this.isSelectable(obj);
      const next = state.layers.flatMap((layer) => this.reorderedWithin(this.objectsOf(layer), picked, mode));
      return next.some((obj, index) => obj !== state.objects[index]) ? next : null;
    },

    reorderedWithin(objects, picked, mode) {
      let next;
      if (mode === 'front') next = [...objects.filter((obj) => !picked(obj)), ...objects.filter(picked)];
      else if (mode === 'back') next = [...objects.filter(picked), ...objects.filter((obj) => !picked(obj))];
      else {
        next = mode === 'up' ? [...objects].reverse() : [...objects];
        for (let index = 1; index < next.length; index += 1) {
          if (picked(next[index]) && !picked(next[index - 1])) {
            [next[index - 1], next[index]] = [next[index], next[index - 1]];
          }
        }
        if (mode === 'up') next.reverse();
      }
      return next;
    },

    // Група стає на місце найвищого зі своїх членів і живе в його шарі, навіть якщо інші були в нижчих.
    groupObjects(ids) {
      const members = state.objects.filter((obj) => ids.includes(obj.id));
      if (members.length < 2) return null;
      const group = {
        id: utils.uid('group'),
        type: 'group',
        name: this.nextObjectName('group'),
        hidden: false,
        locked: false,
        objects: members
      };
      const top = members[members.length - 1];
      group.layerId = this.layerOf(top).id;
      members.forEach((member) => { delete member.layerId; });
      state.objects = state.objects
        .map((obj) => (obj === top ? group : obj))
        .filter((obj) => obj === group || !members.includes(obj));
      state.selectedIds = [group.id];
      this.renderAll();
      return group;
    },

    // Знімає один рівень групування: вкладені групи лишаються групами.
    ungroupObjects(ids) {
      const released = [];
      state.objects = state.objects.flatMap((obj) => {
        if (!ids.includes(obj.id) || !geometry.isGroup(obj)) return [obj];
        const members = geometry.releaseMembers(obj).map((member) => ({ ...member, layerId: this.layerOf(obj).id }));
        released.push(...members.map((member) => member.id));
        return members;
      });
      state.selectedIds = released;
      this.renderAll();
      return released;
    },

    setDraft(obj) {
      state.draftObject = obj ? utils.deepClone(obj) : null;
      this.renderAll();
    },

    clearDraft() {
      state.draftObject = null;
      this.renderAll();
    },

    commitDraft() {
      if (!state.draftObject) return null;
      const obj = utils.deepClone(state.draftObject);
      const preset = window.OfficeShapes[obj.type];
      if (preset) {
        obj.points = preset.points(obj);
        obj.name = this.nextObjectName(obj.type);
        obj.type = 'polygon';
        for (const key of ['x', 'y', 'w', 'h']) delete obj[key];
      }
      if (!obj.name) obj.name = this.nextObjectName(obj.type);
      this.placeOnLayer([obj], this.activeLayer());
      state.selectedObjectId = obj.id;
      state.draftObject = null;
      this.renderAll();
      return obj;
    },

    renderAll() {
      this.renderGuides();
      this.renderContent();
      this.renderSelection();
      this.onRender?.();
    },

    renderGuides() {
      const { canvasWidth, canvasHeight, guideMode } = state;
      const layer = this.elements.guideLayer;
      if (guideMode === 'grid') {
        const lines = [];
        for (let x = constants.GRID_SIZE; x < canvasWidth; x += constants.GRID_SIZE) {
          lines.push(svgEl('line', { x1: x, y1: 0, x2: x, y2: canvasHeight, class: 'guide-line' }));
        }
        for (let y = constants.GRID_SIZE; y < canvasHeight; y += constants.GRID_SIZE) {
          lines.push(svgEl('line', { x1: 0, y1: y, x2: canvasWidth, y2: y, class: 'guide-line' }));
        }
        const group = svgEl('g', { class: 'guide-grid' });
        group.appendChild(fragmentOf(lines));
        layer.replaceChildren(group);
        return;
      }
      if (guideMode === 'lines') {
        const lines = [];
        for (let y = 32; y < canvasHeight; y += 28) {
          lines.push(svgEl('line', { x1: 0, y1: y, x2: canvasWidth, y2: y, class: 'guide-line notebook-line' }));
        }
        const group = svgEl('g', { class: 'guide-lines' });
        group.appendChild(fragmentOf(lines));
        layer.replaceChildren(group);
        return;
      }
      layer.replaceChildren();
    },

    renderContent() {
      // Прихований об'єкт не малюється, тож і не ловить кліків на полотні.
      const all = state.objects.filter((obj) => !this.isHidden(obj));
      if (state.draftObject) {
        // Незакінчена фігура вже видна на своєму місці: зверху активного шару, під вищими.
        const layer = this.activeLayer();
        all.splice(this.countUpTo(all, layer), 0, { ...state.draftObject, layerId: layer.id });
      }
      this.elements.contentLayer.replaceChildren(fragmentOf(all.map((obj) => this.objectNode(obj))));
    },

    // Пошук вузла обходом дітей замість CSS-селектора: id з файла не мусить
    // бути валідним селектором, щоб виділення працювало.
    findObjectNode(id) {
      if (!id) return null;
      return Array.from(this.elements.contentLayer.children).find((node) => node.dataset.id === id) || null;
    },

    // Рамка кожного вибраного об'єкта; ручки — лише коли вибрано один незаблокований.
    renderSelection() {
      const selected = this.getSelection().filter((obj) => !obj.hidden);
      const single = selected.length === 1;
      this.elements.selectionLayer.replaceChildren(fragmentOf(selected.map((obj) => (
        constants.LINE_TYPES.includes(obj.type)
          ? this.lineSelectionNode(obj, single)
          : this.boxSelectionNode(obj, single)
      ))));
    },

    boxSelectionNode(obj, withHandles) {
      const isGroup = geometry.isGroup(obj);
      const box = isGroup ? geometry.bounds(obj) : geometry.localBox(obj);
      const rotation = obj.rotation || 0;
      const pivot = rotation ? geometry.anchor(obj) : null;
      const pad = 8;
      const x = rotation ? box.x - pad : Math.max(0, box.x - pad);
      const y = rotation ? box.y - pad : Math.max(0, box.y - pad);
      const w = box.w + pad * 2;
      const h = box.h + pad * 2;
      const group = svgEl('g', { transform: rotation ? `rotate(${rotation} ${pivot.x} ${pivot.y})` : undefined });
      group.appendChild(svgEl('rect', { class: 'selection-box', x, y, width: w, height: h, rx: 4 }));
      // Заблокований об'єкт показуємо рамкою без ручок: змінити його не можна.
      if (!withHandles || obj.locked) return group;

      if (obj.type !== 'text') {
        const corners = [['nw', x, y], ['ne', x + w, y], ['se', x + w, y + h], ['sw', x, y + h]];
        const sides = [['n', x + w / 2, y], ['e', x + w, y + h / 2], ['s', x + w / 2, y + h], ['w', x, y + h / 2]];
        // Група змінює розмір лише пропорційно, тож бічних ручок не має.
        group.appendChild(fragmentOf((isGroup ? corners : [...corners, ...sides]).map(([handle, cx, cy]) => svgEl('rect', {
          class: 'selection-handle',
          'data-handle': handle,
          x: cx - 5,
          y: cy - 5,
          width: 10,
          height: 10,
          rx: 2
        }))));
      }

      // Ручка повороту стоїть над рамкою, а біля верхнього краю полотна — під нею чи всередині.
      const cx = x + w / 2;
      const inCanvas = (cy) => {
        const point = rotation ? geometry.rotatePoint({ x: cx, y: cy }, pivot, rotation) : { x: cx, y: cy };
        return point.x >= 8 && point.y >= 8 && point.x <= state.canvasWidth - 8 && point.y <= state.canvasHeight - 8;
      };
      const [edge, cy] = [[y, y - 24], [y + h, y + h + 24]].find((option) => inCanvas(option[1])) || [y, y + 24];
      group.appendChild(svgEl('line', { class: 'selection-line', x1: cx, y1: edge, x2: cx, y2: cy }));
      group.appendChild(svgEl('circle', { class: 'selection-rotate', 'data-handle': 'rotate', cx, cy, r: 7 }));
      return group;
    },

    lineSelectionNode(obj, withHandles) {
      const group = svgEl('g');
      group.appendChild(svgEl('line', { class: 'selection-line', x1: obj.x1, y1: obj.y1, x2: obj.x2, y2: obj.y2 }));
      if (!withHandles || obj.locked) return group;
      group.appendChild(svgEl('circle', { class: 'selection-endpoint', 'data-handle': 'line-start', cx: obj.x1, cy: obj.y1, r: 6 }));
      group.appendChild(svgEl('circle', { class: 'selection-endpoint', 'data-handle': 'line-end', cx: obj.x2, cy: obj.y2, r: 6 }));
      return group;
    },

    renderMarquee(box) {
      this.renderSelection();
      this.elements.selectionLayer.appendChild(svgEl('rect', {
        class: 'selection-box selection-marquee', x: box.x, y: box.y, width: box.w, height: box.h
      }));
    },

    // forExport: у файл ідуть лише геометрія й стиль, без редакторських
    // data-id/класів виділення.
    // Члени групи на полотні теж без data-id: клік по будь-якому вибирає всю групу.
    objectNode(obj, { forExport = false, member = false } = {}) {
      if (!obj || typeof obj !== 'object') return null;
      const isGroup = geometry.isGroup(obj);
      const content = isGroup
        ? fragmentOf(obj.objects.filter((item) => !item.hidden).map((item) => this.objectNode(item, { forExport, member: true })))
        : this.shapeNode(obj);
      if (!content) return null;
      // Позначка відрізняє групу учня від зовнішньої обгортки, яку пишуть інші програми.
      const group = forExport || member
        ? svgEl('g', { 'data-vector-group': forExport && isGroup ? '1' : undefined })
        : svgEl('g', {
          'data-id': obj.id,
          class: ['vector-object', state.selectedIds.includes(obj.id) ? 'selected' : '', this.isLocked(obj) ? 'locked' : '']
            .filter(Boolean).join(' '),
          // Заблокований об'єкт пропускає клік до того, що лежить під ним.
          'pointer-events': this.isLocked(obj) ? 'none' : undefined
        });
      group.appendChild(content);
      return group;
    },

    shapeNode(obj) {
      const node = this.plainShapeNode(obj);
      if (node && obj.rotation) {
        const pivot = geometry.anchor(obj);
        node.setAttribute('transform', `rotate(${obj.rotation} ${pivot.x} ${pivot.y})`);
      }
      return node;
    },

    plainShapeNode(obj) {
      const preset = window.OfficeShapes[obj.type];
      if (preset) return this.polygonNode(obj, preset.points(obj).map(p => p.x + ',' + p.y).join(' '));
      switch (obj.type) {
        case 'rect':
          return this.rectNode(obj);
        case 'ellipse':
          return this.ellipseNode(obj);
        case 'triangle':
          return this.polygonNode(obj, this.trianglePoints(obj));
        case 'diamond':
          return this.polygonNode(obj, this.diamondPoints(obj));
        case 'star':
          return this.polygonNode(obj, this.starPoints(obj));
        case 'line':
          return this.lineNode(obj, false);
        case 'arrow':
          return this.lineNode(obj, true);
        case 'pen':
          return this.penNode(obj);
        case 'polygon':
          return this.polygonNode(obj, (obj.points || []).map((point) => `${point.x},${point.y}`).join(' '));
        case 'text':
          return this.textNode(obj);
        default:
          return null;
      }
    },

    commonShapeAttrs(obj) {
      return {
        stroke: obj.stroke || '#1f2937',
        'stroke-width': obj.strokeWidth || 3,
        fill: obj.fill && obj.fill !== 'none' ? obj.fill : 'none',
        opacity: (obj.opacity ?? 100) / 100,
        'stroke-linecap': 'round',
        'stroke-linejoin': 'round'
      };
    },

    rectNode(obj) {
      return svgEl('rect', { x: obj.x, y: obj.y, width: obj.w, height: obj.h, rx: 4, ...this.commonShapeAttrs(obj) });
    },

    ellipseNode(obj) {
      return svgEl('ellipse', {
        cx: obj.x + obj.w / 2,
        cy: obj.y + obj.h / 2,
        rx: obj.w / 2,
        ry: obj.h / 2,
        ...this.commonShapeAttrs(obj)
      });
    },

    polygonNode(obj, points) {
      return svgEl('polygon', { points, ...this.commonShapeAttrs(obj) });
    },

    lineNode(obj, withArrow) {
      const stroke = obj.stroke || '#1f2937';
      const node = svgEl('line', {
        x1: obj.x1,
        y1: obj.y1,
        x2: obj.x2,
        y2: obj.y2,
        stroke,
        'stroke-width': obj.strokeWidth || 3,
        opacity: (obj.opacity ?? 100) / 100,
        'stroke-linecap': 'round',
        'marker-end': withArrow ? 'url(#arrowHead)' : undefined
      });
      // Маркер стрілки успадковує колір через currentColor.
      node.style.setProperty('color', stroke);
      return node;
    },

    penNode(obj) {
      const d = (obj.points || []).map((point, index) => `${index === 0 ? 'M' : 'L'} ${point.x} ${point.y}`).join(' ');
      return svgEl('path', {
        d,
        stroke: obj.stroke || '#1f2937',
        'stroke-width': obj.strokeWidth || 3,
        fill: 'none',
        opacity: (obj.opacity ?? 100) / 100,
        'stroke-linecap': 'round',
        'stroke-linejoin': 'round'
      });
    },

    textNode(obj) {
      const fontSize = obj.fontSize || 32;
      const node = svgEl('text', {
        x: obj.x,
        y: obj.y,
        fill: obj.fill && obj.fill !== 'none' ? obj.fill : (obj.stroke || '#1f2937'),
        'font-size': fontSize,
        'font-family': "'Nunito Sans', 'Nunito', sans-serif",
        'font-weight': 800,
        opacity: (obj.opacity ?? 100) / 100
      });
      utils.serializeLines(obj.text).forEach((line, index) => {
        const tspan = svgEl('tspan', { x: obj.x, dy: index === 0 ? 0 : fontSize * 1.25 });
        tspan.textContent = line || ' ';
        node.appendChild(tspan);
      });
      return node;
    },

    trianglePoints(obj) {
      return `${obj.x + obj.w / 2},${obj.y} ${obj.x + obj.w},${obj.y + obj.h} ${obj.x},${obj.y + obj.h}`;
    },

    diamondPoints(obj) {
      return `${obj.x + obj.w / 2},${obj.y} ${obj.x + obj.w},${obj.y + obj.h / 2} ${obj.x + obj.w / 2},${obj.y + obj.h} ${obj.x},${obj.y + obj.h / 2}`;
    },

    starPoints(obj) {
      const cx = obj.x + obj.w / 2;
      const cy = obj.y + obj.h / 2;
      const outer = Math.min(obj.w, obj.h) / 2;
      const inner = outer * 0.45;
      const points = [];
      for (let i = 0; i < 10; i += 1) {
        const angle = (-90 + i * 36) * Math.PI / 180;
        const radius = i % 2 === 0 ? outer : inner;
        const px = cx + radius * Math.cos(angle);
        const py = cy + radius * Math.sin(angle);
        points.push(`${px},${py}`);
      }
      return points.join(' ');
    },

    buildProjectPayload() {
      const { projectIo } = window.ArtVector;
      return {
        format: projectIo.PROJECT_FORMAT,
        version: projectIo.PROJECT_VERSION,
        fileName: state.fileName,
        canvasWidth: state.canvasWidth,
        canvasHeight: state.canvasHeight,
        guideMode: state.guideMode,
        snapToGrid: state.snapToGrid,
        currentTool: state.currentTool,
        currentStroke: state.currentStroke,
        currentFill: state.currentFill,
        currentStrokeWidth: state.currentStrokeWidth,
        currentOpacity: state.currentOpacity,
        currentFontSize: state.currentFontSize,
        layers: utils.deepClone(state.layers),
        activeLayerId: this.activeLayer().id,
        objects: utils.deepClone(state.objects)
      };
    },

    restoreProject(payload) {
      state.fileName = payload.fileName || constants.DEFAULT_FILE_NAME;
      state.canvasWidth = Number(payload.canvasWidth) || constants.DEFAULT_CANVAS_WIDTH;
      state.canvasHeight = Number(payload.canvasHeight) || constants.DEFAULT_CANVAS_HEIGHT;
      state.guideMode = payload.guideMode || 'grid';
      state.snapToGrid = typeof payload.snapToGrid === 'boolean' ? payload.snapToGrid : true;
      state.currentTool = payload.currentTool || 'select';
      state.multiSelect = false;
      state.currentStroke = payload.currentStroke || '#1f2937';
      state.currentFill = payload.currentFill || 'none';
      state.currentStrokeWidth = Number(payload.currentStrokeWidth) || 3;
      state.currentOpacity = Number(payload.currentOpacity) || 100;
      state.currentFontSize = Number(payload.currentFontSize) || 32;
      state.layers = payload.layers?.length ? utils.deepClone(payload.layers) : [constants.defaultLayer()];
      state.activeLayerId = payload.activeLayerId;
      state.activeLayerId = this.activeLayer().id;
      state.objects = utils.deepClone(payload.objects || []);
      state.selectedObjectId = null;
      state.draftObject = null;
      this.resizeArtboard(state.canvasWidth, state.canvasHeight);
      this.renderAll();
    },

    resizeArtboard(width, height) {
      this.elements.drawingSvg.setAttribute('width', width);
      this.elements.drawingSvg.setAttribute('height', height);
      this.elements.drawingSvg.setAttribute('viewBox', `0 0 ${width} ${height}`);
      const bg = this.elements.drawingSvg.querySelector('.board-bg');
      if (bg) {
        bg.setAttribute('width', width);
        bg.setAttribute('height', height);
      }
    },

    // Дерево будується тими самими вузлами, що й сцена, і серіалізується
    // XMLSerializer — екранування атрибутів і тексту робить браузер.
    exportSvgNode() {
      const width = state.canvasWidth;
      const height = state.canvasHeight;
      const svg = svgEl('svg', { width, height, viewBox: `0 0 ${width} ${height}` });

      const marker = svgEl('marker', {
        id: 'arrowHead',
        markerWidth: 12,
        markerHeight: 12,
        refX: 10,
        refY: 6,
        orient: 'auto',
        markerUnits: 'strokeWidth'
      });
      marker.appendChild(svgEl('path', { d: 'M0,0 L12,6 L0,12 z', fill: 'currentColor' }));
      const defs = svgEl('defs');
      defs.appendChild(marker);

      svg.appendChild(defs);
      svg.appendChild(svgEl('rect', { width: '100%', height: '100%', fill: '#ffffff' }));
      // Експорт відповідає видимому результату: приховане (саме чи разом із шаром) не потрапляє,
      // заблоковане — так. Шари в SVG не записуються, лишається тільки порядок об'єктів.
      svg.appendChild(fragmentOf(state.objects
        .filter((obj) => !this.isHidden(obj))
        .map((obj) => this.objectNode(obj, { forExport: true }))));
      return svg;
    },

    exportSvgMarkup() {
      const markup = new XMLSerializer().serializeToString(this.exportSvgNode());
      return `<?xml version="1.0" encoding="UTF-8"?>\n${markup}`;
    },

    async exportPngBlob() {
      const svgMarkup = this.exportSvgMarkup();
      const blob = new Blob([svgMarkup], { type: 'image/svg+xml;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      try {
        const image = await new Promise((resolve, reject) => {
          const img = new Image();
          img.onload = () => resolve(img);
          img.onerror = reject;
          img.src = url;
        });
        const canvas = document.createElement('canvas');
        canvas.width = state.canvasWidth;
        canvas.height = state.canvasHeight;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(image, 0, 0);
        const pngBlob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png', 1));
        return pngBlob;
      } finally {
        URL.revokeObjectURL(url);
      }
    }
  };

  window.ArtVector.editor = editor;
})();
