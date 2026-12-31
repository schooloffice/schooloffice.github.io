'use strict';

window.ArtVector = window.ArtVector || {};

(() => {
  const { utils, constants, state } = window.ArtVector;

  const ui = {
    elements: {},
    openMenuName: null,
    panelMode: 'properties',
    objectsListKey: '',
    // Згорнуті в панелі шари: лише вигляд списку, у файл не потрапляє.
    collapsedLayers: new Set(),

    init() {
      const grid = document.querySelector('#propShape .chip-grid');
      for (const [key, preset] of Object.entries(window.OfficeShapes)) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'prop-chip';
        button.dataset.tool = key;
        button.title = preset.label;
        const svg = new DOMParser().parseFromString(preset.svg, 'text/html').querySelector('svg');
        const label = document.createElement('span');
        label.className = 'chip-label';
        label.textContent = preset.label;
        button.append(svg, label);
        grid.append(button);
      }
      this.cacheElements();
      this.renderPalette();
      this.bindMenus();
      this.updateAll();
      this.panelMedia = window.matchMedia('(max-width: 760px)');
      this.applyPanelState(this.panelMedia.matches || this.isPanelCollapsed(), { persist: false });
      this.panelMedia.addEventListener?.('change', event => {
        this.applyPanelState(event.matches ? true : this.isPanelCollapsed(), { persist: false });
      });
      return this.elements;
    },

    cacheElements() {
      this.elements = {
        modalOverlay: utils.$('modalOverlay'),
        modalIcon: utils.$('modalIcon'),
        modalTitle: utils.$('modalTitle'),
        modalText: utils.$('modalText'),
        modalInputWrap: utils.$('modalInputWrap'),
        modalInput: utils.$('modalInput'),
        modalCancel: utils.$('modalCancel'),
        modalConfirm: utils.$('modalConfirm'),

        fileName: utils.$('fileName'),
        dirtyDot: utils.$('dirtyDot'),
        projectFileInput: utils.$('projectFileInput'),
        svgFileInput: utils.$('svgFileInput'),

        drawingSvg: utils.$('drawingSvg'),
        guideLayer: utils.$('guideLayer'),
        contentLayer: utils.$('contentLayer'),
        selectionLayer: utils.$('selectionLayer'),
        artboardWrap: utils.$('artboardWrap'),

        colorPalette: utils.$('colorPalette'),
        strokeTargetBtn: utils.$('strokeTargetBtn'),
        fillTargetBtn: utils.$('fillTargetBtn'),
        strokePreview: utils.$('strokePreview'),
        fillPreview: utils.$('fillPreview'),
        noFillBtn: utils.$('noFillBtn'),
        nativeColorPicker: utils.$('nativeColorPicker'),

        strokeWidthSlider: utils.$('strokeWidthSlider'),
        strokeWidthValue: utils.$('strokeWidthValue'),
        opacitySlider: utils.$('opacitySlider'),
        opacityValue: utils.$('opacityValue'),
        fontSizeSlider: utils.$('fontSizeSlider'),
        fontSizeValue: utils.$('fontSizeValue'),

        snapToggleBtn: utils.$('snapToggleBtn'),
        snapStateLabel: utils.$('snapStateLabel'),
        zoomValueBtn: utils.$('zoomValueBtn'),
        zoomValueButtons: utils.$$('.zoom-value'),
        selectionState: utils.$('selectionState'),

        canvasScroller: utils.$('canvasScroller'),

        railLineBtn: utils.$('railLineBtn'),
        railLineIcon: utils.$('railLineIcon'),
        railShapeBtn: utils.$('railShapeBtn'),
        railShapeIcon: utils.$('railShapeIcon'),
        panelToggleBtn: utils.$('panelToggleBtn'),
        panelToggleIcon: utils.$('panelToggleIcon'),
        propertiesPanel: utils.$('propertiesPanel'),
        propLine: utils.$('propLine'),
        propShape: utils.$('propShape'),
        lineToolName: utils.$('lineToolName'),
        shapeToolName: utils.$('shapeToolName'),
        propText: utils.$('propText'),
        propObject: utils.$('propObject'),
        objectsPanel: utils.$('objectsPanel'),
        objectsList: utils.$('objectsList'),
        objectsEmpty: utils.$('objectsEmpty'),
        objectActionsSection: utils.$('objectActionsSection'),
        moveToLayerField: utils.$('moveToLayerField'),
        moveToLayerSelect: utils.$('moveToLayerSelect'),
        layerAddBtn: utils.$('layerAddBtn'),
        layerUpBtn: utils.$('layerUpBtn'),
        layerDownBtn: utils.$('layerDownBtn'),
        layerDeleteBtn: utils.$('layerDeleteBtn'),
        objectsToggleBtn: utils.$('objectsToggleBtn'),
        objectUpBtn: document.querySelector('.objects-actions [data-action="object-up"]'),
        objectDownBtn: document.querySelector('.objects-actions [data-action="object-down"]'),
        objectRenameBtn: document.querySelector('.objects-actions [data-action="object-rename"]'),

        statusCoords: utils.$('statusCoords'),
        statusTool: utils.$('statusTool'),
        statusSelection: utils.$('statusSelection'),
        statusStyle: utils.$('statusStyle'),
        statusZoom: utils.$('statusZoom'),
        statusCanvas: utils.$('statusCanvas'),

        menuTitles: utils.$$('.menu-title'),
        menuDropdowns: utils.$$('.menu-dropdown'),
        railTools: utils.$$('.rail-tool'),
        toolChips: utils.$$('.prop-chip[data-tool]'),
        guideButtons: utils.$$('.segmented-btn[data-guide]'),
        guideMenuItems: utils.$$('[data-action^="guide-"]'),
        snapMenuItem: document.querySelector('[data-action="toggle-snap"]')
      };
    },

    bindMenus() {
      this.elements.menuTitles.forEach((button) => {
        button.addEventListener('click', (event) => {
          event.stopPropagation();
          const name = button.dataset.menu;
          if (this.openMenuName === name) this.closeMenus();
          else this.openMenu(name);
        });
      });

      document.addEventListener('click', (event) => {
        if (!event.target.closest('.menu-item-wrap')) this.closeMenus();
      });

      document.addEventListener('office:overlayclose', (event) => {
        if (event.detail?.type === 'menu') this.openMenuName = null;
        // Escape і клік повз вікно закривають його через OfficeUI: це теж «Скасувати».
        if (event.detail?.modal === this.elements.modalOverlay) this.settleDialog?.(false);
      });
    },

    openMenu(name) {
      this.closeMenus();
      this.openMenuName = name;
      const title = document.querySelector(`.menu-title[data-menu="${name}"]`);
      const dropdown = document.querySelector(`.menu-dropdown[data-menu="${name}"]`);
      if (!title || !dropdown) return;
      title.setAttribute('aria-expanded', 'true');
      dropdown.classList.add('open');
    },

    closeMenus() {
      this.openMenuName = null;
      this.elements.menuTitles.forEach((item) => item.setAttribute('aria-expanded', 'false'));
      this.elements.menuDropdowns.forEach((item) => item.classList.remove('open'));
    },

    // Згорнутість панелі параметрів — дрібне UI-налаштування, тож localStorage
    // (не чернетка): воно має пережити «новий проєкт» і не залежати від документа.
    isPanelCollapsed() {
      try {
        return localStorage.getItem(constants.PANEL_STATE_KEY) === '1';
      } catch {
        return false;
      }
    },

    applyPanelState(collapsed, { persist = true } = {}) {
      document.body.classList.toggle('panel-collapsed', collapsed);
      this.elements.propertiesPanel?.setAttribute('aria-hidden', String(collapsed));
      const button = this.elements.panelToggleBtn;
      if (button) {
        button.setAttribute('aria-expanded', String(!collapsed));
        button.title = collapsed
          ? 'Показати панель параметрів (Ctrl+\\)'
          : 'Згорнути панель параметрів (Ctrl+\\)';
      }
      if (this.elements.panelToggleIcon) {
        this.elements.panelToggleIcon.className = collapsed
          ? 'oi oi-chevron-right'
          : 'oi oi-chevron-left';
      }
      if (!persist) return;
      try {
        localStorage.setItem(constants.PANEL_STATE_KEY, collapsed ? '1' : '0');
      } catch {
        // Налаштування необов'язкове: недоступне сховище не має ламати редактор.
      }
    },

    togglePanel() {
      const collapsed = !document.body.classList.contains('panel-collapsed');
      this.applyPanelState(collapsed, { persist: !this.panelMedia?.matches });
      return collapsed;
    },

    // Панель має два режими: параметри інструмента й «Шари» з об'єктами. Список живе в тій
    // самій панелі, тож на вузькому екрані він так само відкривається як drawer.
    setPanelMode(mode) {
      this.panelMode = mode === 'objects' ? 'objects' : 'properties';
      const objects = this.panelMode === 'objects';
      document.body.classList.toggle('panel-objects', objects);
      if (this.elements.objectsPanel) this.elements.objectsPanel.hidden = !objects;
      this.elements.propertiesPanel?.setAttribute('aria-label', objects ? 'Шари' : 'Параметри інструмента');
      const button = this.elements.objectsToggleBtn;
      if (button) {
        button.classList.toggle('active', objects);
        button.setAttribute('aria-pressed', String(objects));
      }
      if (objects) this.renderObjectsList({ force: true });
    },

    showObjectsPanel() {
      if (this.panelMode !== 'objects') this.setPanelMode('objects');
      if (document.body.classList.contains('panel-collapsed')) {
        this.applyPanelState(false, { persist: !this.panelMedia?.matches });
      }
    },

    toggleObjectsPanel() {
      if (this.panelMode === 'objects' && !document.body.classList.contains('panel-collapsed')) this.setPanelMode('properties');
      else this.showObjectsPanel();
      return this.panelMode;
    },

    toggleLayerExpanded(id) {
      if (!this.collapsedLayers.delete(id)) this.collapsedLayers.add(id);
      this.renderObjectsList({ force: true });
    },

    // Шари від переднього плану до заднього, під кожним — його об'єкти в тому самому порядку.
    // Вузли будуються DOM API: назва з файла потрапляє лише в textContent/атрибути.
    renderObjectsList({ force = false } = {}) {
      const list = this.elements.objectsList;
      if (!list || this.panelMode !== 'objects') return;
      const { editor } = window.ArtVector;
      const key = JSON.stringify([
        state.selectedIds,
        state.activeLayerId,
        state.layers,
        state.objects.map((obj) => [obj.id, obj.type, obj.name || '', !!obj.hidden, !!obj.locked, obj.layerId])
      ]);
      if (!force && key === this.objectsListKey) return;
      this.objectsListKey = key;

      // Перебудова не має збивати фокус клавіатури з кнопки рядка.
      const active = document.activeElement;
      const focusRow = list.contains(active) ? active.closest('li') : null;
      const focusAction = focusRow ? active.dataset.objectAction || active.dataset.layerAction : null;

      const rows = [...state.layers].reverse().flatMap((layer) => {
        const objects = editor.objectsOf(layer).reverse();
        const header = this.layerRow(layer, objects.length);
        return this.collapsedLayers.has(layer.id)
          ? [header]
          : [header, ...objects.map((obj) => this.objectRow(obj, editor.objectLabel(obj)))];
      });
      list.replaceChildren(...rows);
      const rowOf = (key, id) => rows.find((row) => row.dataset[key] === id);
      const focusIn = (row, action) => row
        ?.querySelector(`[data-object-action="${action}"]:enabled, [data-layer-action="${action}"]:enabled`)?.focus();

      if (this.elements.objectsEmpty) this.elements.objectsEmpty.hidden = state.objects.length > 0;

      const { objectUpBtn: up, objectDownBtn: down, objectRenameBtn: rename } = this.elements;
      const { layerAddBtn, layerUpBtn, layerDownBtn, layerDeleteBtn } = this.elements;
      const focusedAction = [up, down].includes(active) ? active : null;
      const focusedLayerAction = [layerAddBtn, layerUpBtn, layerDownBtn, layerDeleteBtn].includes(active) ? active : null;
      const activeLayer = editor.activeLayer();
      if (layerAddBtn) layerAddBtn.disabled = state.layers.length >= window.ArtVector.projectIo.LIMITS.MAX_LAYERS;
      if (layerUpBtn) layerUpBtn.disabled = !editor.canMoveLayer(activeLayer, 1);
      if (layerDownBtn) layerDownBtn.disabled = !editor.canMoveLayer(activeLayer, -1);
      if (layerDeleteBtn) layerDeleteBtn.disabled = state.layers.length < 2 || activeLayer.locked;
      this.renderMoveToLayer();
      if (up) up.disabled = !editor.reordered(state.selectedIds, 'up');
      if (down) down.disabled = !editor.reordered(state.selectedIds, 'down');
      if (rename) rename.disabled = editor.getSelection().length !== 1;

      if (focusRow) {
        const { objectId, layerId } = focusRow.dataset;
        focusIn(objectId ? rowOf('objectId', objectId) : rowOf('layerId', layerId), focusAction);
      } else if (focusedAction?.disabled) {
        // Кнопка «Вище» на верхньому об'єкті вимикається — фокус переходить на рядок.
        focusIn(rowOf('objectId', state.selectedObjectId), 'select');
      } else if (focusedLayerAction?.disabled) {
        focusIn(rowOf('layerId', activeLayer.id), 'select');
      }
    },

    // Дії з об'єктом видно лише за наявності вибору: на телефоні вони забирали б місце в списку.
    renderMoveToLayer() {
      const { editor } = window.ArtVector;
      const { objectActionsSection: section, moveToLayerField: field, moveToLayerSelect: select } = this.elements;
      const selection = editor.getSelection();
      if (section) section.hidden = !selection.length;
      if (!select || !field) return;
      field.hidden = state.layers.length < 2;
      select.replaceChildren(...[...state.layers].reverse().map((layer) => {
        const option = document.createElement('option');
        option.value = layer.id;
        option.disabled = !editor.isLayerOpen(layer);
        option.textContent = layer.name + (layer.locked ? ' (заблоковано)' : layer.hidden ? ' (приховано)' : '');
        return option;
      }));
      const used = new Set(selection.map((obj) => editor.layerOf(obj).id));
      if (used.size === 1) select.value = [...used][0];
      else select.selectedIndex = -1;
      select.disabled = !selection.some((obj) => !obj.locked);
    },

    layerRow(layer, count) {
      const isActive = layer.id === state.activeLayerId;
      const expanded = !this.collapsedLayers.has(layer.id);
      const row = document.createElement('li');
      row.className = 'layer-row';
      row.dataset.layerId = layer.id;
      row.classList.toggle('active', isActive);
      row.classList.toggle('is-hidden', layer.hidden);
      row.classList.toggle('is-locked', layer.locked);

      const button = (action, className, title) => {
        const node = document.createElement('button');
        node.type = 'button';
        node.className = className;
        node.dataset.layerAction = action;
        node.title = title;
        return node;
      };
      const icon = (className) => {
        const node = document.createElement('i');
        node.className = className;
        node.setAttribute('aria-hidden', 'true');
        return node;
      };

      const expand = button('expand', 'object-toggle layer-expand', expanded ? 'Згорнути список об’єктів' : 'Розгорнути список об’єктів');
      expand.setAttribute('aria-expanded', String(expanded));
      expand.setAttribute('aria-label', `Об’єкти шару «${layer.name}»`);
      expand.appendChild(icon(expanded ? 'oi oi-chevron-down' : 'oi oi-chevron-right'));

      const select = button('select', 'layer-name', isActive ? `${layer.name} — активний шар` : `Малювати в «${layer.name}»`);
      select.setAttribute('aria-pressed', String(isActive));
      const name = document.createElement('span');
      name.textContent = layer.name;
      const total = document.createElement('span');
      total.className = 'layer-count';
      total.textContent = String(count);
      total.setAttribute('aria-label', `об’єктів: ${count}`);
      select.append(icon('oi oi-layers'), name, total);

      const visibility = button('toggle-hidden', 'object-toggle', layer.hidden ? 'Показати шар' : 'Сховати шар');
      visibility.setAttribute('aria-pressed', String(!layer.hidden));
      visibility.setAttribute('aria-label', `Показувати шар «${layer.name}»`);
      visibility.appendChild(icon(layer.hidden ? 'oi oi-eye-off' : 'oi oi-eye'));

      const lock = button('toggle-lock', 'object-toggle', layer.locked ? 'Розблокувати шар' : 'Заблокувати шар');
      lock.setAttribute('aria-pressed', String(layer.locked));
      lock.setAttribute('aria-label', `Заблокувати шар «${layer.name}»`);
      lock.appendChild(icon(layer.locked ? 'oi oi-lock' : 'oi oi-lock-open'));

      row.append(expand, select, visibility, lock);
      return row;
    },

    objectRow(obj, label) {
      const selected = state.selectedIds.includes(obj.id);
      const row = document.createElement('li');
      row.className = 'object-row';
      row.dataset.objectId = obj.id;
      row.classList.toggle('selected', selected);
      row.classList.toggle('is-hidden', !!obj.hidden);
      row.classList.toggle('is-locked', !!obj.locked);

      const name = document.createElement('button');
      name.type = 'button';
      name.className = 'object-name';
      name.dataset.objectAction = 'select';
      name.title = label;
      if (selected) name.setAttribute('aria-current', 'true');
      const icon = document.createElement('i');
      icon.className = constants.TOOLS[obj.type]?.icon || constants.OBJECT_ICONS[obj.type] || 'oi oi-shapes';
      icon.setAttribute('aria-hidden', 'true');
      const text = document.createElement('span');
      text.textContent = label;
      name.append(icon, text);

      row.append(
        this.objectToggle('toggle-hidden', !obj.hidden, `Показувати «${label}»`,
          obj.hidden ? 'Показати' : 'Сховати', obj.hidden ? 'oi oi-eye-off' : 'oi oi-eye'),
        name,
        this.objectToggle('toggle-lock', !!obj.locked, `Заблокувати «${label}»`,
          obj.locked ? 'Розблокувати' : 'Заблокувати', obj.locked ? 'oi oi-lock' : 'oi oi-lock-open')
      );
      // Об'єкт прихованого чи заблокованого шару лишається в списку, але недоступний.
      if (!window.ArtVector.editor.isSelectable(obj)) {
        row.classList.add('in-closed-layer');
        row.querySelectorAll('button').forEach((control) => { control.disabled = true; });
      }
      return row;
    },

    objectToggle(action, pressed, ariaLabel, title, iconClass) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'object-toggle';
      button.dataset.objectAction = action;
      button.setAttribute('aria-pressed', String(pressed));
      button.setAttribute('aria-label', ariaLabel);
      button.title = title;
      const icon = document.createElement('i');
      icon.className = iconClass;
      icon.setAttribute('aria-hidden', 'true');
      button.appendChild(icon);
      return button;
    },

    renderPalette() {
      this.elements.colorPalette.replaceChildren();
      constants.COLOR_PALETTE.forEach((hex) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'color-swatch';
        button.dataset.hex = hex;
        button.style.background = hex;
        button.title = hex.toUpperCase();
        if (hex.toLowerCase() === '#ffffff') button.style.borderColor = '#cbd5e1';
        this.elements.colorPalette.appendChild(button);
      });
    },

    updateAll() {
      this.updateFileNameUI();
      this.updateDirtyUI();
      this.updateToolUI();
      this.updateColorUI();
      this.updateStrokeWidthUI();
      this.updateOpacityUI();
      this.updateFontSizeUI();
      this.updateGuideUI();
      this.updateSnapUI();
      this.updateZoomUI();
      this.updateCanvasInfo();
      this.updateSelectionStatus();
      this.renderObjectsList();
    },

    // Rail показує п'ять груп; конкретний підінструмент групи (яка саме фігура,
    // лінія чи стрілка) вибирається чипами в панелі параметрів. Іконка кнопки
    // групи повторює активний підінструмент, щоб вибір було видно і згорнутою панеллю.
    updateToolUI() {
      const activeGroup = constants.getToolGroup(state.currentTool);
      this.updateIntro();
      const multi = utils.$('multiSelect');
      multi.setAttribute('aria-pressed', String(!!state.multiSelect));
      multi.classList.toggle('active', !!state.multiSelect);

      this.elements.railTools.forEach((button) => {
        const groupName = button.dataset.toolGroup;
        const isActive = groupName
          ? groupName === activeGroup
          : button.dataset.tool === state.currentTool;
        button.classList.toggle('active', isActive && !state.multiSelect);
      });

      this.elements.toolChips.forEach((chip) => {
        chip.classList.toggle('active', chip.dataset.tool === state.currentTool);
      });

      this.updateGroupDisplay('line', this.elements.railLineIcon, this.elements.lineToolName);
      this.updateGroupDisplay('shape', this.elements.railShapeIcon, this.elements.shapeToolName);

      // Секція параметрів показується лише для активної групи.
      this.elements.propLine?.classList.toggle('hidden', activeGroup !== 'line');
      this.elements.propShape?.classList.toggle('hidden', activeGroup !== 'shape');
      this.elements.propText?.classList.toggle('hidden', state.currentTool !== 'text');

      this.elements.statusTool.textContent = `Інструмент: ${constants.TOOLS[state.currentTool]?.label || '—'}`;
    },

    // Іконка кнопки групи в rail і назва в заголовку секції показують той самий
    // активний підінструмент — вибір видно і зі згорнутою панеллю.
    updateGroupDisplay(groupName, iconNode, nameNode) {
      const members = constants.TOOL_GROUPS[groupName] || [];
      const toolName = members.includes(state.currentTool) ? state.currentTool : members[0];
      const tool = constants.TOOLS[toolName];
      if (iconNode) iconNode.className = tool?.icon || 'oi oi-shapes';
      if (nameNode) nameNode.textContent = tool?.label || '';
    },

    updateColorUI() {
      this.elements.strokeTargetBtn.classList.toggle('active', state.currentColorTarget === 'stroke');
      this.elements.fillTargetBtn.classList.toggle('active', state.currentColorTarget === 'fill');
      this.elements.strokePreview.style.background = state.currentStroke;
      if (state.currentFill === 'none') {
        this.elements.fillPreview.classList.add('no-fill');
        this.elements.fillPreview.style.background = '';
      } else {
        this.elements.fillPreview.classList.remove('no-fill');
        this.elements.fillPreview.style.background = state.currentFill;
      }
      this.elements.nativeColorPicker.value = state.currentColorTarget === 'stroke'
        ? state.currentStroke
        : (state.currentFill === 'none' ? '#ffffff' : state.currentFill);
      utils.$$('.color-swatch', this.elements.colorPalette).forEach((button) => {
        const activeColor = state.currentColorTarget === 'stroke' ? state.currentStroke : state.currentFill;
        button.classList.toggle('active', button.dataset.hex.toLowerCase() === String(activeColor).toLowerCase());
      });
      this.elements.statusStyle.textContent = `Контур: ${state.currentStroke.toUpperCase()} · Заливка: ${state.currentFill === 'none' ? 'немає' : state.currentFill.toUpperCase()}`;
    },

    updateStrokeWidthUI() {
      this.elements.strokeWidthSlider.value = String(state.currentStrokeWidth);
      this.elements.strokeWidthValue.textContent = `${state.currentStrokeWidth} px`;
    },

    updateOpacityUI() {
      this.elements.opacitySlider.value = String(state.currentOpacity);
      this.elements.opacityValue.textContent = `${state.currentOpacity}%`;
    },

    updateFontSizeUI() {
      this.elements.fontSizeSlider.value = String(state.currentFontSize);
      this.elements.fontSizeValue.textContent = `${state.currentFontSize} px`;
    },

    updateGuideUI() {
      this.elements.guideButtons.forEach((button) => {
        button.classList.toggle('active', button.dataset.guide === state.guideMode);
      });
      const guideAction = `guide-${state.guideMode}`;
      this.elements.guideMenuItems.forEach((button) => {
        button.classList.toggle('checked', button.dataset.action === guideAction);
      });
    },

    updateSnapUI() {
      if (this.elements.snapToggleBtn) {
        this.elements.snapToggleBtn.classList.toggle('active', state.snapToGrid);
      }
      if (this.elements.snapStateLabel) this.elements.snapStateLabel.textContent = state.snapToGrid ? 'Увімкнено' : 'Вимкнено';
      if (this.elements.snapMenuItem) {
        this.elements.snapMenuItem.classList.toggle('checked', state.snapToGrid);
      }
    },

    updateZoomUI() {
      const value = `${Math.round(state.zoom * 100)}%`;
      this.elements.zoomValueButtons.forEach((button) => {
        button.querySelector("span").textContent = value;
      });
      this.elements.statusZoom.textContent = `Масштаб: ${value}`;
      window.OfficeUI?.syncZoom();
    },

    updateCanvasInfo() {
      this.elements.statusCanvas.textContent = `Полотно: ${state.canvasWidth} × ${state.canvasHeight}`;
      this.elements.artboardWrap.style.setProperty('--zoom', String(state.zoom));
      this.elements.artboardWrap.style.setProperty('--canvas-width', `${state.canvasWidth}px`);
    },

    updateCoords(x = 0, y = 0) {
      this.elements.statusCoords.textContent = `X: ${Math.round(x)}, Y: ${Math.round(y)}`;
    },

    updateIntro() {
      const group = constants.getToolGroup(state.currentTool);
      const mode = group || state.currentTool;
      const hints = {
        select: 'Натисніть на об’єкт або обведіть кілька об’єктів рамкою.',
        shape: 'Виберіть фігуру й протягніть по полотну.',
        line: 'Протягніть від початку лінії до її кінця.',
        pen: 'Ведіть олівцем, щоб намалювати лінію.',
        text: 'Натисніть на місце для напису.'
      };
      let title = ({ shape: 'Фігури', line: 'Лінії' })[mode] || constants.TOOLS[mode]?.label;
      let hint = hints[mode];
      if (mode === 'select') {
        const items = window.ArtVector.editor.getSelection();
        if (items.length === 1) {
          const [obj] = items;
          const box = window.ArtVector.geometry.bounds(obj);
          title = obj.name || constants.OBJECT_LABELS[obj.type];
          hint = Math.round(box.w) + ' × ' + Math.round(box.h) + ' px. Тягніть за кути, щоб змінити розмір.';
        } else if (items.length > 1) {
          title = 'Вибрано об’єктів: ' + items.length;
          hint = 'Пересуньте їх разом або об’єднайте в групу.';
        }
      }
      utils.$('activeToolLabel').textContent = title;
      utils.$('activeToolHint').textContent = state.multiSelect
        ? 'Торкайтеся об’єктів по черзі. Щоб пересунути вибране, вимкніть «Кілька».'
        : hint;
    },

    updateSelectionStatus() {
      this.updateIntro();
      const { editor } = window.ArtVector;
      const selection = editor.getSelection();
      const [selected] = selection;
      // Дії над об'єктом мають сенс лише при виділенні — інакше секція просто
      // витісняє «Підкладку» за нижній край панелі на ноутбуці.
      this.elements.propObject?.classList.toggle('hidden', !selected);
      utils.$('groupSelection').hidden = selection.filter(obj => editor.isEditable(obj)).length < 2;
      utils.$('ungroupSelection').hidden = !selection.some(obj => obj.type === 'group' && editor.isEditable(obj));
      let label = '';
      if (selection.length > 1) label = `Об’єктів: ${selection.length}`;
      else if (selected?.type === 'group') label = `${constants.OBJECT_LABELS.group} (${selected.objects.length})`;
      else if (selected) label = constants.TOOLS[selected.type]?.label || constants.OBJECT_LABELS[selected.type] || selected.type;
      this.elements.statusSelection.textContent = `Вибрано: ${label || 'нічого'}`;
      // Тип вибраного об'єкта живе в заголовку секції — окрема рамка з тим самим
      // текстом лише дублювала рядок стану й забирала висоту панелі.
      if (this.elements.selectionState) this.elements.selectionState.textContent = label;
    },

    updateFileNameUI() {
      this.elements.fileName.textContent = state.fileName;
    },

    updateDirtyUI() {
      this.elements.dirtyDot.style.opacity = state.unsavedChanges ? '1' : '0';
      window.OfficeUI?.setSaveState(state.unsavedChanges);
    },

    flashSavedBadge() {
      window.OfficeUI?.setSaveState(false, { saved: true });
    },

    // Завершує відкрите вікно; null, коли вікна немає.
    settleDialog: null,

    isDialogOpen() {
      return this.elements.modalOverlay.classList.contains('active');
    },

    showDialog({ title, text, icon = '✏️', withCancel = true, confirmText = 'Гаразд', inputValue = null, multiline = true }) {
      // Нове вікно скасовує попереднє: інакше його «Гаразд» виконав би й стару дію.
      this.settleDialog?.(false);
      this.elements.modalIcon.textContent = icon;
      this.elements.modalTitle.textContent = title;
      this.elements.modalText.textContent = text;
      this.elements.modalConfirm.replaceChildren(Object.assign(document.createElement('i'), { className: 'oi oi-check', ariaHidden: 'true' }), confirmText);
      this.elements.modalCancel.classList.toggle('hidden', !withCancel);
      const hasInput = inputValue !== null;
      this.elements.modalInputWrap.classList.toggle('hidden', !hasInput);
      this.elements.modalInput.value = hasInput ? inputValue : '';
      this.elements.modalInput.rows = multiline ? 5 : 1;
      this.elements.modalOverlay.classList.remove('hidden');
      this.elements.modalOverlay.classList.add('active');
      this.elements.modalOverlay.setAttribute('aria-hidden', 'false');
      if (hasInput) setTimeout(() => this.elements.modalInput.focus(), 10);

      return new Promise((resolve) => {
        const confirm = () => cleanup(hasInput ? this.elements.modalInput.value : true);
        const cancel = () => cleanup(false);
        const cleanup = (result) => {
          this.settleDialog = null;
          this.elements.modalConfirm.removeEventListener('click', confirm);
          this.elements.modalCancel.removeEventListener('click', cancel);
          this.elements.modalOverlay.classList.add('hidden');
          this.elements.modalOverlay.classList.remove('active');
          this.elements.modalOverlay.setAttribute('aria-hidden', 'true');
          resolve(result);
        };

        this.settleDialog = cleanup;
        this.elements.modalConfirm.addEventListener('click', confirm);
        this.elements.modalCancel.addEventListener('click', cancel);
      });
    },

    showInfoModal(title, text, icon = 'ℹ️') {
      return this.showDialog({ title, text, icon, withCancel: false, confirmText: 'Гаразд', inputValue: null });
    },

    showConfirmModal(title, text, icon = '❓', confirmText = 'Продовжити') {
      return this.showDialog({ title, text, icon, withCancel: true, confirmText, inputValue: null });
    },

    showPromptModal(title, text, initialValue = '') {
      return this.showDialog({ title, text, icon: '✏️', withCancel: true, confirmText: 'Застосувати', inputValue: initialValue, multiline: true });
    },

    beginRename(onCommit) {
      const current = state.fileName;
      const input = document.createElement('input');
      input.className = 'filename-input';
      input.value = current;
      input.maxLength = 80;
      this.elements.fileName.replaceWith(input);
      input.focus();
      input.select();

      // Enter/Escape прибирають поле з DOM, а видалення сфокусованого поля запускає
      // blur: без прапорця другий finish(true) зберігав би назву навіть після Escape.
      let finished = false;
      const finish = (commit) => {
        if (finished) return;
        finished = true;
        const next = commit ? (input.value.trim() || constants.DEFAULT_FILE_NAME) : current;
        state.fileName = next;
        const span = document.createElement('span');
        span.id = 'fileName';
        span.setAttribute('role', 'button');
        span.setAttribute('tabindex', '0');
        span.setAttribute('title', 'Перейменувати файл');
        span.textContent = next;
        input.replaceWith(span);
        this.elements.fileName = span;
        if (commit && typeof onCommit === 'function') onCommit(next);
      };

      input.addEventListener('keydown', (event) => {
        if (event.key === 'Enter') finish(true);
        if (event.key === 'Escape') finish(false);
      });
      input.addEventListener('blur', () => finish(true), { once: true });
    }
  };

  window.ArtVector.ui = ui;
})();
