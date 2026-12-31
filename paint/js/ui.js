'use strict';

window.ArtMalyunky = window.ArtMalyunky || {};

(() => {
  const { utils, constants, state } = window.ArtMalyunky;

  // Escape і клік на тлі обробляє OfficeUI ще до обробників самого вікна.
  function bindDialogActions(overlay, confirm, cancel, onConfirm, onCancel) {
    const controller = new AbortController();
    const options = { signal: controller.signal };
    confirm.addEventListener('click', onConfirm, options);
    cancel?.addEventListener('click', onCancel, options);
    document.addEventListener('office:overlayclose', (event) => {
      if (event.detail?.modal === overlay) onCancel();
    }, options);
    return () => controller.abort();
  }

  const ui = {
    elements: {},
    openMenuName: null,

    init() {
      this.cacheElements();
      this.renderBrushes();
      this.renderShapes();
      this.renderPalette();
      this.renderStamps();
      this.renderFontFamilies();
      this.bindMenus();
      this.bindAdvancedColorPanel();
      this.updateToolUI();
      this.updateShapeUI();
      this.updateStampUI();
      this.updateColorUI();
      this.updateSizeUI();
      this.updateOpacityUI();
      this.updateTextUI();
      this.updateGuideUI();
      this.updateZoomUI();
      this.updateFileNameUI();
      this.updateDirtyUI();
      this.panelMedia = window.matchMedia('(max-width: 760px)');
      this.applyPanelState(this.panelMedia.matches || this.isPanelCollapsed(), { persist: false });
      this.panelMedia.addEventListener?.('change', event => {
        this.applyPanelState(event.matches ? true : this.isPanelCollapsed(), { persist: false });
      });
      return this.elements;
    },

    // Згорнутість панелі параметрів — дрібне UI-налаштування, тож localStorage
    // (не чернетка): воно має пережити «новий малюнок» і не залежати від документа.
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

    cacheElements() {
      this.elements = {
        modalOverlay: utils.$('modalOverlay'),
        modalIcon: utils.$('modalIcon'),
        modalTitle: utils.$('modalTitle'),
        modalText: utils.$('modalText'),
        modalCancel: utils.$('modalCancel'),
        modalConfirm: utils.$('modalConfirm'),

        fileName: utils.$('fileName'),
        dirtyDot: utils.$('dirtyDot'),
        importFileInput: utils.$('importFileInput'),
        photoFileInput: utils.$('photoFileInput'),
        projectFileInput: utils.$('projectFileInput'),

        layersPanel: utils.$('layersPanel'),
        layersToggleBtn: utils.$('layersToggleBtn'),
        propertiesPanel: utils.$('propertiesPanel'),
        layerList: utils.$('layerList'),
        layerAddBtn: utils.$('layerAddBtn'),
        layerUpBtn: utils.$('layerUpBtn'),
        layerDownBtn: utils.$('layerDownBtn'),
        layerRenameBtn: utils.$('layerRenameBtn'),
        layerDeleteBtn: utils.$('layerDeleteBtn'),

        drawingCanvas: utils.$('drawingCanvas'),
        guideCanvas: utils.$('guideCanvas'),
        objectLayer: utils.$('objectLayer'),
        selectionCanvas: utils.$('selectionCanvas'),
        canvasStage: utils.$('canvasStage'),
        canvasStageWrap: utils.$('canvasStageWrap'),

        docDialogOverlay: utils.$('docDialogOverlay'),
        docDialogTitle: utils.$('docDialogTitle'),
        docPresetGrid: utils.$('docPresetGrid'),
        docWidthInput: utils.$('docWidthInput'),
        docHeightInput: utils.$('docHeightInput'),
        scaleOptions: utils.$('scaleOptions'),
        preserveAspectInput: utils.$('preserveAspectInput'),
        scaleSmoothingSelect: utils.$('scaleSmoothingSelect'),
        docDialogCancel: utils.$('docDialogCancel'),
        docDialogConfirm: utils.$('docDialogConfirm'),

        zoomLevelLabel: utils.$('zoomLevelLabel'),
        statusZoom: utils.$('statusZoom'),

        panelToggleBtn: utils.$('panelToggleBtn'),
        panelToggleIcon: utils.$('panelToggleIcon'),
        propertiesPanel: utils.$('propertiesPanel'),

        brushGrid: utils.$('brushGrid'),
        shapeGrid: utils.$('shapeGrid'),
        stampGrid: utils.$('stampGrid'),
        colorPalette: utils.$('colorPalette'),
        nativeColorPicker: utils.$('nativeColorPicker'),
        foregroundChip: utils.$('foregroundChip'),
        backgroundChip: utils.$('backgroundChip'),
        swapColorsBtn: utils.$('swapColorsBtn'),
        shuffleStampsBtn: utils.$('shuffleStampsBtn'),
        propSections: utils.$$('.prop-section[data-tool-section]'),

        sizeSlider: utils.$('sizeSlider'),
        opacitySlider: utils.$('opacitySlider'),
        sizeValue: utils.$('sizeValue'),
        opacityValue: utils.$('opacityValue'),

        fontFamilySelect: utils.$('fontFamilySelect'),
        fontSizeInput: utils.$('fontSizeInput'),
        fontSizeValue: utils.$('fontSizeValue'),
        boldBtn: utils.$('boldBtn'),
        italicBtn: utils.$('italicBtn'),

        advancedColorBtn: utils.$('advancedColorBtn'),
        advancedColorPanel: utils.$('advancedColorPanel'),
        colorPreview: utils.$('colorPreview'),
        hexValue: utils.$('hexValue'),
        rgbValue: utils.$('rgbValue'),
        binValue: utils.$('binValue'),
        redSlider: utils.$('redSlider'),
        greenSlider: utils.$('greenSlider'),
        blueSlider: utils.$('blueSlider'),
        redValue: utils.$('redValue'),
        greenValue: utils.$('greenValue'),
        blueValue: utils.$('blueValue'),
        applyMixerBtn: utils.$('applyMixerBtn'),

        menuTitles: utils.$$('.menu-title'),
        menuDropdowns: utils.$$('.menu-dropdown'),
        guideButtons: utils.$$('.segmented-btn[data-guide]'),
        toolSwitches: utils.$$('[data-tool]'),

        statusCoords: utils.$('statusCoords'),
        statusTool: utils.$('statusTool'),
        statusDetail: utils.$('statusDetail'),
        statusColor: utils.$('statusColor'),
        statusSize: utils.$('statusSize'),
        statusOpacity: utils.$('statusOpacity'),
        statusGuide: utils.$('statusGuide'),
        statusCanvas: utils.$('statusCanvas')
      };
    },

    bindMenus() {
      this.elements.menuTitles.forEach((button) => {
        button.addEventListener('click', (event) => {
          event.stopPropagation();
          this.closePickers();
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
      });

      window.addEventListener('resize', () => {
        this.closeMenus();
        this.closePickers();
      });
      window.addEventListener('scroll', () => {
        this.closeMenus();
        this.closePickers();
      }, true);
    },

    bindAdvancedColorPanel() {
      const togglePanel = (force) => {
        const nextState = typeof force === 'boolean'
          ? force
          : this.elements.advancedColorPanel.classList.contains('hidden');
        this.elements.advancedColorPanel.classList.toggle('hidden', !nextState);
        this.elements.advancedColorBtn.classList.toggle('active', nextState);
        if (nextState) this.previewMixerColor();
      };

      this.elements.advancedColorBtn.addEventListener('click', (event) => {
        event.stopPropagation();
        this.closeMenus();
        this.closePickers();
        togglePanel();
      });

      this.elements.closeAdvancedColorBtn?.addEventListener('click', (event) => {
        event.stopPropagation();
        togglePanel(false);
      });

      this.elements.advancedColorPanel.addEventListener('click', (event) => {
        event.stopPropagation();
      });

      document.addEventListener('click', (event) => {
        if (this.elements.advancedColorPanel.classList.contains('hidden')) return;
        if (event.target.closest('#advancedColorBtn')) return;
        if (event.target.closest('#advancedColorPanel')) return;
        togglePanel(false);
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

    // Параметри інструментів тепер живуть інлайн у боковій панелі (без дропдаунів-пікерів).
    // Метод лишається як no-op, щоб не чіпати наявні виклики closePickers().
    closePickers() {},

    // Показує лише ті prop-секції, що стосуються активного інструмента.
    updateToolSections() {
      this.elements.propSections.forEach((section) => {
        const tools = (section.dataset.toolSection || '').split(/\s+/).filter(Boolean);
        section.classList.toggle('hidden', tools.length > 0 && !tools.includes(state.currentTool));
      });
    },

    renderBrushes() {
      this.elements.brushGrid.innerHTML = Object.entries(constants.BRUSHES).map(([key, brush]) => `
        <button type="button" class="brush-option ${state.currentBrush === key ? 'active' : ''}" data-brush="${key}">
          <i class="oi ${brush.icon}"></i>
          <span>${brush.label}</span>
        </button>`).join('');
    },

    renderShapes() {
      this.elements.shapeGrid.innerHTML = Object.entries(constants.SHAPES).map(([key, shape]) => `
        <button type="button" class="shape-option ${state.currentShape === key ? 'active' : ''}" data-shape="${key}" title="${shape.label}">
          ${shape.svg || `<i class="${shape.icon}" aria-hidden="true"></i>`}
          <span class="option-label">${shape.label}</span>
        </button>`).join('');
    },

    renderPalette() {
      this.elements.colorPalette.innerHTML = '';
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

    renderStamps() {
      const stamps = [...new Set(utils.shuffle(constants.STAMP_POOL))].slice(0, 16);
      if (!stamps.includes(state.currentStamp)) stamps[0] = state.currentStamp;
      this.elements.stampGrid.innerHTML = stamps.map((stamp) => `
        <button type="button" class="stamp-option ${stamp === state.currentStamp ? 'active' : ''}" data-stamp="${stamp}" title="${stamp}">${stamp}</button>`).join('');
    },

    updateToolUI() {
      const toolInfo = constants.TOOLS[state.currentTool];
      const hints = {
        select: 'Обведіть частину малюнка, яку хочете пересунути.',
        brush: 'Виберіть пензлик і проведіть ним по полотну.',
        eraser: 'Проведіть по тому, що треба стерти на цьому шарі.',
        fill: 'Натисніть усередині замкненого контуру.',
        eyedropper: 'Торкніться кольору на малюнку, щоб узяти його.',
        shapes: 'Виберіть фігуру й протягніть по полотну.',
        text: 'Натисніть на місце для напису.',
        stamps: 'Виберіть штамп і поставте його на малюнок.'
      };
      utils.$('activeToolLabel').textContent = toolInfo.label;
      utils.$('activeToolHint').textContent = hints[state.currentTool];
      this.elements.toolSwitches.forEach((button) => {
        button.classList.toggle('active', button.dataset.tool === state.currentTool);
      });
      this.elements.statusTool.textContent = `Інструмент: ${toolInfo.label}`;
      this.updateToolSections();
      this.updateDetailStatus();
      this.elements.canvasStage.style.cursor = toolInfo.cursor;
    },

    updateShapeUI() {
      utils.$$('.shape-option', this.elements.shapeGrid).forEach((button) => {
        button.classList.toggle('active', button.dataset.shape === state.currentShape);
      });
      this.updateDetailStatus();
    },

    updateStampUI() {
      utils.$$('.stamp-option', this.elements.stampGrid).forEach((button) => {
        button.classList.toggle('active', button.dataset.stamp === state.currentStamp);
      });
      this.updateDetailStatus();
    },

    updateColorUI() {
      utils.$$('.color-swatch', this.elements.colorPalette).forEach((button) => {
        button.classList.toggle('active', button.dataset.hex.toLowerCase() === state.currentColor.toLowerCase());
      });
      this.elements.nativeColorPicker.value = state.currentColor;
      if (this.elements.foregroundChip) this.elements.foregroundChip.style.background = state.currentColor;
      if (this.elements.backgroundChip) this.elements.backgroundChip.style.background = state.backgroundColor;
      const { r, g, b } = utils.hexToRgb(state.currentColor);
      const binary = `${utils.byteToBinary(r)} ${utils.byteToBinary(g)} ${utils.byteToBinary(b)}`;
      this.elements.colorPreview.style.background = state.currentColor;
      this.elements.hexValue.textContent = state.currentColor.toUpperCase();
      this.elements.rgbValue.textContent = `${r}, ${g}, ${b}`;
      this.elements.binValue.textContent = binary;
      this.elements.redSlider.value = String(r);
      this.elements.greenSlider.value = String(g);
      this.elements.blueSlider.value = String(b);
      this.elements.redValue.textContent = String(r);
      this.elements.greenValue.textContent = String(g);
      this.elements.blueValue.textContent = String(b);
      this.elements.statusColor.textContent = `Колір: ${state.currentColor.toUpperCase()}`;
    },

    updateSizeUI() {
      this.elements.sizeSlider.value = String(state.currentSize);
      this.elements.sizeValue.textContent = String(state.currentSize);
      this.elements.statusSize.textContent = `Товщина: ${state.currentSize}`;
    },

    renderFontFamilies() {
      const select = this.elements.fontFamilySelect;
      if (!select) return;
      select.innerHTML = constants.FONT_FAMILIES
        .map((font) => `<option value="${utils.escapeHtml(font.value)}">${utils.escapeHtml(font.label)}</option>`)
        .join('');
    },

    updateTextUI() {
      if (this.elements.fontSizeInput) this.elements.fontSizeInput.value = String(state.currentFontSize);
      if (this.elements.fontSizeValue) this.elements.fontSizeValue.textContent = String(state.currentFontSize);
      if (this.elements.fontFamilySelect) this.elements.fontFamilySelect.value = state.currentFontFamily;
      if (this.elements.boldBtn) {
        this.elements.boldBtn.classList.toggle('active', state.currentBold);
        this.elements.boldBtn.setAttribute('aria-pressed', state.currentBold ? 'true' : 'false');
      }
      if (this.elements.italicBtn) {
        this.elements.italicBtn.classList.toggle('active', state.currentItalic);
        this.elements.italicBtn.setAttribute('aria-pressed', state.currentItalic ? 'true' : 'false');
      }
    },

    updateOpacityUI() {
      this.elements.opacitySlider.value = String(state.currentOpacity);
      this.elements.opacityValue.textContent = `${state.currentOpacity}%`;
      this.elements.statusOpacity.textContent = `Непрозорість: ${state.currentOpacity}%`;
    },

    updateGuideUI() {
      this.elements.guideButtons.forEach((button) => {
        button.classList.toggle('active', button.dataset.guide === state.guideMode);
      });
      this.elements.statusGuide.textContent = `Підкладка: ${constants.GUIDE_LABELS[state.guideMode]}`;
    },

    updateCoords(x, y) {
      this.elements.statusCoords.textContent = `X: ${Math.round(x)}, Y: ${Math.round(y)}`;
    },

    updateCanvasInfo(width, height) {
      this.elements.statusCanvas.textContent = `Полотно: ${width} × ${height}`;
    },

    updateZoomUI() {
      const percent = `${Math.round(state.viewport.zoom * 100)}%`;
      if (this.elements.zoomLevelLabel) this.elements.zoomLevelLabel.textContent = percent;
      if (this.elements.statusZoom) this.elements.statusZoom.textContent = percent;
      window.OfficeUI?.syncZoom();
    },

    renderDocPresets(onPick) {
      const grid = this.elements.docPresetGrid;
      if (!grid) return;
      grid.innerHTML = constants.DOC_PRESETS
        .map((preset, index) => {
          const height = 16 * preset.height / Math.max(preset.width, preset.height);
          const width = 16 * preset.width / Math.max(preset.width, preset.height);
          return `<button type="button" class="doc-preset-btn" data-preset="${index}"><svg aria-hidden="true" width="20" height="20" viewBox="0 0 20 20"><rect x="${10-width/2}" y="${10-height/2}" width="${width}" height="${height}" stroke="currentColor" stroke-width="1.5" fill="none"/></svg> ${preset.label}</button>`;
        })
        .join('');
      grid.querySelectorAll('.doc-preset-btn').forEach((button) => {
        button.addEventListener('click', () => {
          const preset = constants.DOC_PRESETS[Number(button.dataset.preset)];
          if (!preset) return;
          this.elements.docWidthInput.value = String(preset.width);
          this.elements.docHeightInput.value = String(preset.height);
          grid.querySelectorAll('.doc-preset-btn').forEach((item) => item.classList.toggle('active', item === button));
          if (typeof onPick === 'function') onPick(preset);
        });
      });
    },

    // Діалог нового документа / зміни розміру полотна.
    // Повертає Promise<{ width, height, background, transparent } | null>.
    showDocumentDialog({
      title = 'Новий малюнок',
      width,
      height,
      confirmText = 'Створити',
      transparent = false,
      showScaleOptions = false,
      preserveAspect = true,
      smoothScale = true
    } = {}) {
      return new Promise((resolve) => {
        const overlay = this.elements.docDialogOverlay;
        const baseWidth = Number(width ?? state.document.width) || state.document.width;
        const baseHeight = Number(height ?? state.document.height) || state.document.height;
        const aspect = baseHeight ? baseWidth / baseHeight : 1;
        this.elements.docDialogTitle.textContent = title;
        this.elements.docDialogConfirm.replaceChildren(Object.assign(document.createElement('i'), { className: 'oi oi-check', ariaHidden: 'true' }), confirmText);
        this.elements.docWidthInput.value = String(baseWidth);
        this.elements.docHeightInput.value = String(baseHeight);
        this.elements.scaleOptions?.classList.toggle('hidden', !showScaleOptions);
        if (this.elements.preserveAspectInput) this.elements.preserveAspectInput.checked = !!preserveAspect;
        if (this.elements.scaleSmoothingSelect) this.elements.scaleSmoothingSelect.value = smoothScale ? 'smooth' : 'pixel';
        this.renderDocPresets();
        const bgValue = transparent ? 'transparent' : 'white';
        overlay.querySelectorAll('input[name="docBackground"]').forEach((radio) => {
          radio.checked = radio.value === bgValue;
        });

        overlay.classList.remove('hidden');
        overlay.classList.add('active');
        overlay.setAttribute('aria-hidden', 'false');
        this.elements.docWidthInput.focus();
        this.elements.docWidthInput.select();

        const cleanup = (result) => {
          overlay.classList.add('hidden');
          overlay.classList.remove('active');
          overlay.setAttribute('aria-hidden', 'true');
          unbind();
          overlay.removeEventListener('keydown', onKey);
          this.elements.docWidthInput.removeEventListener('input', onWidthInput);
          this.elements.docHeightInput.removeEventListener('input', onHeightInput);
          resolve(result);
        };

        const aspectLocked = () => showScaleOptions && this.elements.preserveAspectInput?.checked;
        const onWidthInput = () => {
          if (!aspectLocked()) return;
          const nextWidth = Math.round(Number(this.elements.docWidthInput.value) || 0);
          if (!nextWidth) return;
          this.elements.docHeightInput.value = String(utils.clamp(Math.round(nextWidth / aspect), constants.MIN_DOC_DIMENSION, constants.MAX_DOC_DIMENSION));
        };
        const onHeightInput = () => {
          if (!aspectLocked()) return;
          const nextHeight = Math.round(Number(this.elements.docHeightInput.value) || 0);
          if (!nextHeight) return;
          this.elements.docWidthInput.value = String(utils.clamp(Math.round(nextHeight * aspect), constants.MIN_DOC_DIMENSION, constants.MAX_DOC_DIMENSION));
        };

        const onConfirm = () => {
          const w = utils.clamp(Math.round(Number(this.elements.docWidthInput.value) || 0), constants.MIN_DOC_DIMENSION, constants.MAX_DOC_DIMENSION);
          const h = utils.clamp(Math.round(Number(this.elements.docHeightInput.value) || 0), constants.MIN_DOC_DIMENSION, constants.MAX_DOC_DIMENSION);
          const isTransparent = overlay.querySelector('input[name="docBackground"]:checked')?.value === 'transparent';
          cleanup({
            width: w,
            height: h,
            transparent: isTransparent,
            background: isTransparent ? state.document.background : constants.DEFAULT_BACKGROUND,
            preserveAspect: showScaleOptions ? !!this.elements.preserveAspectInput?.checked : false,
            smoothScale: showScaleOptions ? this.elements.scaleSmoothingSelect?.value !== 'pixel' : true
          });
        };
        const onCancel = () => cleanup(null);
        const onKey = (event) => {
          if (event.key === 'Escape') onCancel();
          if (event.key === 'Enter' && event.target.tagName !== 'BUTTON') onConfirm();
        };

        const unbind = bindDialogActions(overlay, this.elements.docDialogConfirm, this.elements.docDialogCancel, onConfirm, onCancel);
        this.elements.docWidthInput.addEventListener('input', onWidthInput);
        this.elements.docHeightInput.addEventListener('input', onHeightInput);
        overlay.addEventListener('keydown', onKey);
      });
    },

    // Панель має два режими: параметри інструмента й «Шари». Список живе в тій самій
    // панелі, тож на вузькому екрані він так само відкривається як drawer.
    setCanvasMode(active) {
      document.body.classList.toggle('panel-canvas', active);
      const button = utils.$('canvasPanelBtn');
      button.classList.toggle('active', active);
      button.setAttribute('aria-pressed', String(active));
      this.elements.propertiesPanel.setAttribute('aria-label', active ? 'Полотно' : 'Параметри інструмента');
      this.elements.propertiesPanel.scrollTop = 0;
    },

    setLayersMode(on) {
      this.setCanvasMode(false);
      const active = !!on;
      document.body.classList.toggle('panel-layers', active);
      if (this.elements.layersPanel) this.elements.layersPanel.hidden = !active;
      this.elements.propertiesPanel?.setAttribute('aria-label', active ? 'Шари малюнка' : 'Параметри інструмента');
      const button = this.elements.layersToggleBtn;
      if (button) {
        button.classList.toggle('active', active);
        button.setAttribute('aria-pressed', String(active));
      }
      if (active) this.renderLayerList();
    },

    layersMode() {
      return document.body.classList.contains('panel-layers');
    },

    // Список шарів: зверху — те, що лежить зверху на малюнку. Назва йде лише в textContent,
    // бо її може задати учень або чужий файл.
    renderLayerList() {
      const list = this.elements.layerList;
      const canvasApi = window.ArtMalyunky.canvasApi;
      if (!list || !canvasApi) return;
      const layers = canvasApi.layerList();
      const activeId = state.activeLayerId;
      const focused = document.activeElement;
      const focusId = list.contains(focused) ? focused.closest('[data-layer-id]')?.dataset.layerId : null;
      const focusAction = focusId ? focused.dataset.layerAction : null;

      const rows = [];
      for (let index = layers.length - 1; index >= 0; index -= 1) {
        rows.push(this.layerRow(layers[index], index, activeId));
      }
      list.replaceChildren(...rows);

      const activeIndex = layers.findIndex((layer) => layer.id === activeId);
      const { layerAddBtn, layerUpBtn, layerDownBtn, layerDeleteBtn } = this.elements;
      if (layerAddBtn) layerAddBtn.disabled = layers.length >= constants.MAX_LAYERS;
      if (layerUpBtn) layerUpBtn.disabled = activeIndex < 0 || activeIndex === layers.length - 1;
      if (layerDownBtn) layerDownBtn.disabled = activeIndex <= 0;
      if (layerDeleteBtn) layerDeleteBtn.disabled = layers.length <= 1;

      if (focusId) {
        rows.find((row) => row.dataset.layerId === focusId)
          ?.querySelector(`[data-layer-action="${focusAction}"]`)?.focus();
      }
    },

    layerRow(layer, index, activeId) {
      const row = document.createElement('li');
      row.className = 'layer-row';
      row.dataset.layerId = layer.id;
      row.classList.toggle('active', layer.id === activeId);
      row.classList.toggle('is-hidden', !layer.visible);

      const select = document.createElement('button');
      select.type = 'button';
      select.className = 'layer-name';
      select.dataset.layerAction = 'select';
      select.dataset.layerId = layer.id;
      select.textContent = layer.name;
      const layerIcon = document.createElement('i');
      layerIcon.className = 'oi oi-layers';
      layerIcon.setAttribute('aria-hidden', 'true');
      select.prepend(layerIcon);
      select.title = layer.id === activeId ? `${layer.name} — активний шар` : `Малювати в «${layer.name}»`;
      select.setAttribute('aria-pressed', layer.id === activeId ? 'true' : 'false');

      const visibility = document.createElement('button');
      visibility.type = 'button';
      visibility.className = 'layer-visibility';
      visibility.dataset.layerAction = 'visibility';
      visibility.dataset.layerId = layer.id;
      visibility.setAttribute('aria-pressed', layer.visible ? 'true' : 'false');
      visibility.title = layer.visible ? `Сховати «${layer.name}»` : `Показати «${layer.name}»`;
      visibility.setAttribute('aria-label', visibility.title);
      const icon = document.createElement('i');
      icon.className = layer.visible ? 'oi oi-eye' : 'oi oi-eye-off';
      visibility.appendChild(icon);

      row.append(visibility, select);
      return row;
    },

    updateDetailStatus(selectedObject = null) {
      if (!selectedObject && state.selectedObjectId && window.ArtMalyunky.canvasApi?.getObjectById) {
        selectedObject = window.ArtMalyunky.canvasApi.getObjectById(state.selectedObjectId);
      }
      if (selectedObject) {
        if (selectedObject.kind === 'stamp') {
          this.elements.statusDetail.textContent = `Штамп ${selectedObject.stamp} — рухайте/змінюйте розмір, Enter застосує`;
          return;
        }
        const shapeName = constants.SHAPES[selectedObject.shape]?.label || 'Фігура';
        this.elements.statusDetail.textContent = `${shapeName} — рухайте/змінюйте розмір, Enter застосує`;
        return;
      }

      if (state.currentTool === 'brush') {
        this.elements.statusDetail.textContent = `Режим: ${constants.BRUSHES[state.currentBrush].label}`;
      } else if (state.currentTool === 'shapes') {
        this.elements.statusDetail.textContent = `Фігура: ${constants.SHAPES[state.currentShape].label}`;
      } else if (state.currentTool === 'stamps') {
        this.elements.statusDetail.textContent = `Штамп: ${state.currentStamp}`;
      } else if (state.currentTool === 'eraser') {
        this.elements.statusDetail.textContent = 'Режим: стирання';
      } else if (state.currentTool === 'fill') {
        this.elements.statusDetail.textContent = 'Режим: заливка області';
      } else if (state.currentTool === 'eyedropper') {
        this.elements.statusDetail.textContent = 'Режим: піпетка (клік бере колір)';
      } else if (state.currentTool === 'select') {
        this.elements.statusDetail.textContent = 'Перетягніть виділення, щоб перемістити, або потягніть за синій кут, щоб змінити розмір.';
      } else if (state.currentTool === 'text') {
        this.elements.statusDetail.textContent = 'Режим: текст (клацніть на полотні й введіть текст)';
      }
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

    previewMixerColor() {
      const hex = utils.rgbToHex(this.elements.redSlider.value, this.elements.greenSlider.value, this.elements.blueSlider.value);
      const { r, g, b } = utils.hexToRgb(hex);
      this.elements.colorPreview.style.background = hex;
      this.elements.hexValue.textContent = hex.toUpperCase();
      this.elements.rgbValue.textContent = `${r}, ${g}, ${b}`;
      this.elements.binValue.textContent = `${utils.byteToBinary(r)} ${utils.byteToBinary(g)} ${utils.byteToBinary(b)}`;
      this.elements.redValue.textContent = String(r);
      this.elements.greenValue.textContent = String(g);
      this.elements.blueValue.textContent = String(b);
    },

    showInfoModal(title, text, icon = 'ℹ️') {
      return new Promise((resolve) => {
        this.elements.modalIcon.textContent = icon;
        this.elements.modalTitle.textContent = title;
        this.elements.modalText.textContent = text;
        this.elements.modalCancel.classList.add('hidden');
        this.elements.modalConfirm.replaceChildren(Object.assign(document.createElement('i'), { className: 'oi oi-check', ariaHidden: 'true' }), 'Гаразд');
        this.elements.modalOverlay.classList.remove('hidden');
        this.elements.modalOverlay.classList.add('active');
        this.elements.modalOverlay.setAttribute('aria-hidden', 'false');
        const close = () => {
          unbind();
          this.elements.modalOverlay.classList.add('hidden');
          this.elements.modalOverlay.classList.remove('active');
          this.elements.modalOverlay.setAttribute('aria-hidden', 'true');
          resolve(true);
        };
        const unbind = bindDialogActions(this.elements.modalOverlay, this.elements.modalConfirm, null, close, close);
      });
    },

    showConfirmModal(title, text, icon = '❓', confirmText = 'Продовжити') {
      return new Promise((resolve) => {
        this.elements.modalIcon.textContent = icon;
        this.elements.modalTitle.textContent = title;
        this.elements.modalText.textContent = text;
        this.elements.modalCancel.classList.remove('hidden');
        this.elements.modalConfirm.replaceChildren(Object.assign(document.createElement('i'), { className: 'oi oi-check', ariaHidden: 'true' }), confirmText);
        this.elements.modalOverlay.classList.remove('hidden');
        this.elements.modalOverlay.classList.add('active');
        this.elements.modalOverlay.setAttribute('aria-hidden', 'false');
        const cleanup = (result) => {
          unbind();
          this.elements.modalOverlay.classList.add('hidden');
          this.elements.modalOverlay.classList.remove('active');
          this.elements.modalOverlay.setAttribute('aria-hidden', 'true');
          resolve(result);
        };
        const unbind = bindDialogActions(this.elements.modalOverlay, this.elements.modalConfirm, this.elements.modalCancel,
          () => cleanup(true), () => cleanup(false));
      });
    },

    // Коротке поле для назви шару: те саме вікно, що й підтвердження, плюс один <input>.
    showPromptModal(title, text, value = '', { confirmText = 'Застосувати', maxLength = 40 } = {}) {
      return new Promise((resolve) => {
        const { modalIcon, modalTitle, modalText, modalCancel, modalConfirm, modalOverlay } = this.elements;
        modalIcon.textContent = '✏️';
        modalTitle.textContent = title;
        modalText.textContent = text;
        const input = document.createElement('input');
        input.type = 'text';
        input.className = 'modal-input';
        input.value = value;
        input.maxLength = maxLength;
        input.setAttribute('aria-label', text || title);
        modalText.after(input);
        modalCancel.classList.remove('hidden');
        modalConfirm.replaceChildren(Object.assign(document.createElement('i'), { className: 'oi oi-check', ariaHidden: 'true' }), confirmText);
        modalOverlay.classList.remove('hidden');
        modalOverlay.classList.add('active');
        modalOverlay.setAttribute('aria-hidden', 'false');
        const cleanup = (result) => {
          unbind();
          input.remove();
          modalOverlay.classList.add('hidden');
          modalOverlay.classList.remove('active');
          modalOverlay.setAttribute('aria-hidden', 'true');
          resolve(result);
        };
        const unbind = bindDialogActions(modalOverlay, modalConfirm, modalCancel,
          () => cleanup(input.value.trim()), () => cleanup(null));
        input.addEventListener('keydown', (event) => {
          if (event.key === 'Enter') {
            event.preventDefault();
            modalConfirm.click();
          }
        });
        input.focus();
        input.select();
      });
    },

    beginRename(onCommit) {
      const current = state.fileName;
      const input = document.createElement('input');
      input.className = 'filename-input';
      input.value = current;
      input.maxLength = 60;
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

  window.ArtMalyunky.ui = ui;
})();
