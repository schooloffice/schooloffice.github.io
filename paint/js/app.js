'use strict';

window.ArtMalyunky = window.ArtMalyunky || {};
window.PaintApp = window.PaintApp || {};

(() => {
  const { constants, state, utils, canvasApi, ui } = window.ArtMalyunky;
  // paintDocument і paintText залежать одне від одного (import потребує
  // discardActiveText; текст потребує autosaveDraft), тож зв'язуємо їх через
  // lazy-обгортки — фактичні виклики відбуваються вже після ініціалізації.
  const paintText = window.ArtMalyunky.paintText.createPaintText({
    pushUndo,
    markDirty,
    autosaveDraft: () => paintDocument.autosaveDraft()
  });
  const paintDocument = window.ArtMalyunky.paintDocument.createPaintDocument({
    markDirty,
    markSaved,
    pushUndo,
    insertPhoto,
    discardActiveText: () => paintText.discardActiveText()
  });
  const objectInteractions = window.ArtMalyunky.objectInteractions.createPaintObjectInteractions({ markDirty, pushUndo });
  const tools = window.ArtMalyunky.paintTools.createPaintTools({
    pushUndo,
    markDirty,
    objectInteractions,
    setColor,
    createTextBox: (x, y) => paintText.createTextBox(x, y)
  });
  // Test seam: дає behavior-тестам доступ до файлових операцій документа.
  window.ArtMalyunky.paintDocumentApi = paintDocument;

  function markDirty() {
    state.unsavedChanges = true;
    ui.updateDirtyUI();
    paintDocument.autosaveDraft();
  }

  function markSaved() {
    state.unsavedChanges = false;
    ui.updateDirtyUI();
    ui.flashSavedBadge();
    paintDocument.autosaveDraft();
  }

  // Крок історії пам'ятає й файл: скасування «Відкрити зображення» повертає попередній малюнок.
  function takeSnapshot() {
    return Object.assign(canvasApi.snapshot(), { file: window.OfficeShell?.currentFile?.() });
  }

  function pushUndo() {
    state.undoStack.push(takeSnapshot());
    state.redoStack.length = 0;
    enforceHistoryBudget();
  }

  // Обмежуємо історію і за кількістю, і за пам'яттю (canvas-снапшоти важать width*height*4).
  function enforceHistoryBudget() {
    let total = state.undoStack.reduce((sum, snap) => sum + (snap.bytes || 0), 0);
    while (state.undoStack.length > 1
      && (state.undoStack.length > constants.MAX_UNDO || total > constants.HISTORY_MAX_BYTES)) {
      const removed = state.undoStack.shift();
      total -= (removed.bytes || 0);
    }
  }

  // Відновлення синхронне: растр зберігається як offscreen-canvas, без async Image-декоду.
  function applyHistorySnapshot(snapshot) {
    paintText.discardActiveText();
    state.suppressAutosave = true;
    canvasApi.restoreSnapshot(snapshot);
    window.OfficeShell?.useFile?.(snapshot.file);
    state.suppressAutosave = false;
    ui.renderLayerList();
    ui.updateCanvasInfo(state.document.width, state.document.height);
    ui.updateZoomUI();
    ui.updateDetailStatus();
    paintDocument.autosaveDraft();
  }

  function undo() {
    if (!state.undoStack.length) return;
    state.redoStack.push(takeSnapshot());
    applyHistorySnapshot(state.undoStack.pop());
    markDirty();
  }

  function redo() {
    if (!state.redoStack.length) return;
    state.undoStack.push(takeSnapshot());
    applyHistorySnapshot(state.redoStack.pop());
    markDirty();
  }

  // === Шари ===================================================================================
  // Кожна дія, що змінює зображення або стопку, йде через pushUndo: знімок історії тримає
  // всі шари, їхній порядок і видимість.
  function refreshLayers() {
    ui.renderLayerList();
    ui.updateDetailStatus();
  }

  // Відкриття режиму «Шари» має саме показати панель, якщо вона згорнута.
  function toggleLayersPanel() {
    const next = !ui.layersMode();
    if (next && document.body.classList.contains('panel-collapsed')) togglePropertiesPanel();
    ui.setLayersMode(next);
  }

  function addLayer() {
    if (!ui.layersMode()) ui.setLayersMode(true);
    if (!canvasApi.addLayer()) {
      ui.showInfoModal('Більше шарів не можна', `У малюнку може бути не більше ${constants.MAX_LAYERS} шарів, бо всі вони зберігаються в пам'яті.`, '🗂️');
      return;
    }
    pushUndo();
    refreshLayers();
    markDirty();
  }

  function insertPhoto(image, fileName) {
    if (state.layers.length >= constants.MAX_LAYERS) {
      ui.showInfoModal('Більше шарів не можна', `У малюнку може бути не більше ${constants.MAX_LAYERS} шарів.`, '🗂️');
      return;
    }
    commitPending();
    pushUndo();
    canvasApi.addLayer(fileName.replace(/\.[^.]+$/, '') || 'Фото');
    const { naturalW, naturalH } = canvasApi.planImageImport(image);
    const { width, height } = state.document;
    const scale = Math.min(1, width / naturalW, height / naturalH);
    const w = Math.max(1, Math.round(naturalW * scale));
    const h = Math.max(1, Math.round(naturalH * scale));
    const x = Math.floor((width - w) / 2);
    const y = Math.floor((height - h) / 2);
    canvasApi.ctx.drawImage(image, x, y, w, h);
    state.selection = { x, y, w, h, floating: null };
    setTool('select');
    canvasApi.drawSelectionOverlay();
    refreshLayers();
    markDirty();
  }

  async function deleteLayer() {
    const layers = canvasApi.layerList();
    if (layers.length <= 1) {
      ui.showInfoModal('Останній шар', 'Малюнок не може лишитися зовсім без шарів.', '🗂️');
      return;
    }
    const active = canvasApi.activeLayer();
    const okay = await ui.showConfirmModal('Видалити шар?', `Шар «${active.name}» і все намальоване в ньому буде видалено.`, '🗑️', 'Видалити');
    if (!okay) return;
    pushUndo();
    canvasApi.removeLayer(active.id);
    refreshLayers();
    markDirty();
  }

  async function renameLayer() {
    const active = canvasApi.activeLayer();
    if (!active) return;
    const name = await ui.showPromptModal('Назва шару', 'Як назвати цей шар?', active.name, { maxLength: constants.MAX_LAYER_NAME });
    if (name === null) return;
    pushUndo();
    canvasApi.renameLayer(active.id, name);
    refreshLayers();
    markDirty();
  }

  function moveLayer(delta) {
    const active = canvasApi.activeLayer();
    if (!active) return;
    pushUndo();
    if (!canvasApi.moveLayer(active.id, delta)) {
      state.undoStack.pop();
      return;
    }
    refreshLayers();
    markDirty();
  }

  function toggleLayerVisibility(id) {
    const layer = canvasApi.layerList().find((item) => item.id === id);
    if (!layer) return;
    pushUndo();
    canvasApi.setLayerVisible(id, !layer.visible);
    refreshLayers();
    markDirty();
  }

  function selectLayer(id) {
    if (!canvasApi.setActiveLayer(id)) return;
    refreshLayers();
  }

  async function flattenLayers() {
    if (canvasApi.layerList().length <= 1) return;
    const okay = await ui.showConfirmModal('Звести шари?', 'Усі видимі шари стануть одним. Приховані шари буде втрачено.', '🗂️', 'Звести');
    if (!okay) return;
    pushUndo();
    canvasApi.flattenLayers();
    refreshLayers();
    markDirty();
  }

  function setTool(toolName) {
    if (ui.layersMode() || document.body.classList.contains('panel-canvas')) ui.setLayersMode(false);
    // Вихід з інструмента виділення фіксує плаваюче виділення в растрі.
    if (toolName !== 'select' && state.selection) {
      if (canvasApi.flattenSelection()) markDirty();
    }
    // Вихід з текстового інструмента запікає активний текст у растр.
    if (toolName !== 'text' && state.textEdit) {
      paintText.commitActiveText();
    }
    // Зміна інструмента запікає активну фігуру/штамп.
    flattenActiveObjects();
    state.currentTool = toolName;
    ui.updateToolUI();
    paintDocument.autosaveDraft();
  }

  function commitSelection() {
    if (state.selection && canvasApi.flattenSelection()) markDirty();
  }

  // Raster-first: розміщена фігура/штамп лишається редагованою, але запікається
  // в растр щойно користувач починає нову дію, змінює інструмент чи тисне Enter.
  function flattenActiveObjects() {
    if (state.objects.length) {
      canvasApi.flattenObjects();
      markDirty();
    }
  }

  // Єдина точка: запікає ВЕСЬ незавершений редагований стан (текст, плаваюче
  // виділення, активну фігуру/штамп) у растр. Кликати на будь-якій межі, де
  // потрібен WYSIWYG-результат: експорт, збереження, друк, трансформації.
  function commitPending() {
    flattenActiveObjects();
    if (state.selection && canvasApi.flattenSelection()) markDirty();
    paintText.commitActiveText();
  }

  function commitProjectTransientState() {
    if (state.selection && canvasApi.flattenSelection()) markDirty();
    paintText.commitActiveText();
  }

  function copySelection() {
    const buffer = canvasApi.copySelectionToBuffer();
    if (buffer) state.clipboard = buffer;
    return !!buffer;
  }

  function cutSelection() {
    if (!state.selection || !copySelection()) return;
    if (!state.selection.floating) pushUndo();
    canvasApi.deleteSelection();
    markDirty();
  }

  function pasteClipboard() {
    if (!state.clipboard) return;
    pushUndo();
    canvasApi.pasteBuffer(state.clipboard);
    setTool('select');
    ui.updateDetailStatus();
    markDirty();
  }

  function deleteSelectionOrObject() {
    if (state.selection) {
      if (!state.selection.floating) pushUndo();
      canvasApi.deleteSelection();
      markDirty();
      return;
    }
    if (state.selectedObjectId) {
      objectInteractions.deleteSelectedObject();
    }
  }

  function setBrush(brushName) {
    state.currentBrush = brushName;
    state.currentTool = 'brush';
    ui.renderBrushes();
    ui.updateToolUI();
    paintDocument.autosaveDraft();
  }

  function setShape(shapeName) {
    state.currentShape = shapeName;
    state.currentTool = 'shapes';
    ui.updateShapeUI();
    ui.updateToolUI();
    paintDocument.autosaveDraft();
  }

  function setStamp(stamp) {
    state.currentStamp = stamp;
    state.currentTool = 'stamps';
    ui.updateStampUI();
    ui.updateToolUI();
    paintDocument.autosaveDraft();
  }

  function setGuide(mode) {
    state.guideMode = mode;
    ui.updateGuideUI();
    canvasApi.drawGuides();
    paintDocument.autosaveDraft();
  }

  function setColor(hex) {
    state.currentColor = hex;
    ui.updateColorUI();
    paintText.syncTextBoxStyle();
    paintDocument.autosaveDraft();
  }

  function setBackgroundColor(hex) {
    state.backgroundColor = hex;
    ui.updateColorUI();
    paintDocument.autosaveDraft();
  }

  function swapColors() {
    const fg = state.currentColor;
    state.currentColor = state.backgroundColor;
    state.backgroundColor = fg;
    ui.updateColorUI();
    paintText.syncTextBoxStyle();
    paintDocument.autosaveDraft();
  }

  function setSize(value) {
    state.currentSize = utils.clamp(Number(value), 1, 48);
    ui.updateSizeUI();
    paintDocument.autosaveDraft();
  }

  function setOpacity(value) {
    state.currentOpacity = utils.clamp(Number(value), 1, 100);
    ui.updateOpacityUI();
    paintDocument.autosaveDraft();
  }

  async function clearCanvasWithConfirm() {
    const single = canvasApi.layerList().length <= 1;
    const text = single
      ? 'Усі мазки, фігури та штампи буде видалено.'
      : `Буде очищено активний шар «${canvasApi.activeLayer().name}». Інші шари лишаться.`;
    const okay = await ui.showConfirmModal('Очистити полотно?', text, '🧹', 'Очистити');
    if (!okay) return;
    paintText.discardActiveText();
    pushUndo();
    canvasApi.clearAll();
    ui.updateDetailStatus();
    markDirty();
  }

  async function newDrawing() {
    if (state.unsavedChanges) {
      const proceed = await ui.showConfirmModal('Створити новий малюнок?', 'Незбережені зміни буде втрачено.', '🖼️', 'Створити');
      if (!proceed) return;
    }
    const choice = await ui.showDocumentDialog({
      title: 'Новий малюнок',
      confirmText: 'Створити',
      width: constants.DEFAULT_DOC_WIDTH,
      height: constants.DEFAULT_DOC_HEIGHT
    });
    if (!choice) return;
    paintText.discardActiveText();
    state.undoStack.length = 0;
    state.redoStack.length = 0;
    // Новий малюнок починається з одного шару, інакше від попереднього лишилася б уся стопка.
    canvasApi.resetToSingleLayer();
    canvasApi.setDocumentSize(choice.width, choice.height, {
      clear: true,
      background: choice.background,
      transparent: choice.transparent
    });
    canvasApi.clearAll();
    canvasApi.fitDocumentToViewport();
    state.fileName = constants.DEFAULT_FILE_NAME;
    state.hasWork = false;
    window.OfficeShell?.fileOpened?.();
    ui.updateFileNameUI();
    ui.renderLayerList();
    ui.updateCanvasInfo(state.document.width, state.document.height);
    ui.updateZoomUI();
    state.unsavedChanges = false;
    ui.updateDirtyUI();
    ui.updateDetailStatus();
    paintDocument.autosaveDraft();
  }

  function applyZoomChange() {
    ui.updateZoomUI();
    paintText.syncTextBoxStyle();
    paintDocument.autosaveDraft();
  }

  function zoomIn() {
    canvasApi.zoomIn();
    applyZoomChange();
  }

  function zoomOut() {
    canvasApi.zoomOut();
    applyZoomChange();
  }

  function zoomTo100() {
    canvasApi.zoomTo100();
    applyZoomChange();
  }

  function fitToWindow() {
    canvasApi.fitDocumentToViewport();
    ui.updateCanvasInfo(state.document.width, state.document.height);
    applyZoomChange();
  }

  async function resizeCanvasDialog() {
    const choice = await ui.showDocumentDialog({
      title: 'Розмір полотна',
      confirmText: 'Застосувати',
      width: state.document.width,
      height: state.document.height,
      transparent: state.document.transparent
    });
    if (!choice) return;
    commitPending();
    pushUndo();
    state.document.transparent = choice.transparent;
    state.document.background = choice.background;
    canvasApi.resizeDocument(choice.width, choice.height, { scale: false });
    canvasApi.fitDocumentToViewport();
    ui.updateCanvasInfo(state.document.width, state.document.height);
    ui.updateZoomUI();
    markDirty();
  }

  async function scaleImageDialog() {
    const choice = await ui.showDocumentDialog({
      title: 'Масштабувати зображення',
      confirmText: 'Масштабувати',
      width: state.document.width,
      height: state.document.height,
      transparent: state.document.transparent,
      showScaleOptions: true,
      preserveAspect: true,
      smoothScale: true
    });
    if (!choice) return;
    commitPending();
    pushUndo();
    state.document.transparent = choice.transparent;
    state.document.background = choice.background;
    canvasApi.resizeDocument(choice.width, choice.height, { scale: true, smooth: choice.smoothScale });
    canvasApi.fitDocumentToViewport();
    ui.updateCanvasInfo(state.document.width, state.document.height);
    ui.updateZoomUI();
    markDirty();
  }

  function cropToSelectionAction() {
    if (!state.selection) {
      ui.showInfoModal('Обрізання', 'Спершу виділіть прямокутну ділянку інструментом «Виділення» (S).', 'ℹ️');
      return;
    }
    paintText.commitActiveText();
    pushUndo();
    if (canvasApi.cropToSelection()) {
      ui.updateCanvasInfo(state.document.width, state.document.height);
      ui.updateZoomUI();
      ui.updateDetailStatus();
      markDirty();
    }
  }

  function runOfficeCommand(command) {
    return window.OfficeShell?.runCommand?.(command) || false;
  }

  function createShellCommands() {
    return {
      new: newDrawing,
      open: paintDocument.openProject,
      save: () => { commitProjectTransientState(); paintDocument.saveProject(); },
      undo: undo,
      redo: redo
    };
  }

  // Робоча область змінила розмір (вікно або згортання панелі): документ у пікселях
  // лишається тим самим, перераховується лише fit-zoom і накладені overlay.
  function reflowWorkspace() {
    canvasApi.refit();
    ui.updateCanvasInfo(state.document.width, state.document.height);
    ui.updateZoomUI();
    paintText.syncTextBoxStyle();
  }

  function togglePropertiesPanel() {
    ui.togglePanel();
    reflowWorkspace();
  }

  function handleMenuAction(action) {
    switch (action) {
      case 'new-drawing':
        runOfficeCommand('new') || newDrawing();
        break;
      case 'open-project':
        runOfficeCommand('open') || paintDocument.openProject();
        break;
      case 'open-starter':
        paintDocument.openStarter();
        break;
      case 'import-image':
        paintDocument.importImage();
        break;
      case 'insert-photo':
        window.OfficeShell?.openFilePicker?.(ui.elements.photoFileInput) || ui.elements.photoFileInput.click();
        break;
      case 'save-project':
        commitProjectTransientState();
        runOfficeCommand('save') || paintDocument.saveProject();
        break;
      case 'save-project-as':
        commitProjectTransientState();
        paintDocument.saveProject({ saveAs: true });
        break;
      case 'save-png':
        commitPending();
        paintDocument.saveImage('png');
        break;
      case 'save-jpg':
        commitPending();
        paintDocument.saveImage('jpg');
        break;
      case 'print':
        commitPending();
        paintDocument.printImage();
        break;
      case 'undo':
        runOfficeCommand('undo') || undo();
        break;
      case 'redo':
        runOfficeCommand('redo') || redo();
        break;
      case 'delete-selected':
        deleteSelectionOrObject();
        break;
      case 'clear-canvas':
        clearCanvasWithConfirm();
        break;
      case 'toggle-layers':
        toggleLayersPanel();
        break;
      case 'layer-add':
        addLayer();
        break;
      case 'layer-delete':
        deleteLayer();
        break;
      case 'layer-rename':
        renameLayer();
        break;
      case 'layer-up':
        moveLayer(1);
        break;
      case 'layer-down':
        moveLayer(-1);
        break;
      case 'layer-flatten':
        flattenLayers();
        break;
      case 'guide-none':
        setGuide('none');
        break;
      case 'guide-grid':
        setGuide('grid');
        break;
      case 'guide-lines':
        setGuide('lines');
        break;
      case 'fit-canvas':
        fitToWindow();
        break;
      case 'toggle-panel':
        togglePropertiesPanel();
        break;
      case 'toggle-large-tools':
        // Налаштування пристрою в спільному shell: малюнок, історію й чернетку не змінює.
        window.OfficeUI?.toggleLargeTools?.();
        break;
      case 'zoom-in':
        zoomIn();
        break;
      case 'zoom-out':
        zoomOut();
        break;
      case 'zoom-100':
        zoomTo100();
        break;
      case 'resize-canvas':
        resizeCanvasDialog();
        break;
      case 'scale-image':
        scaleImageDialog();
        break;
      case 'crop-selection':
        cropToSelectionAction();
        break;
      case 'rotate-cw':
        rotateCanvas('cw');
        break;
      case 'rotate-ccw':
        rotateCanvas('ccw');
        break;
      case 'rotate-180':
        rotateCanvas180();
        break;
      case 'flip-h':
        flipCanvas('horizontal');
        break;
      case 'flip-v':
        flipCanvas('vertical');
        break;
      case 'show-shortcuts':
        ui.showInfoModal('Клавіатурні скорочення', 'B — пензлик\nE — гумка\nF — заливка\nI — піпетка\nG — фігури\nT — штампи\nDelete / Backspace — видалити вибране\n[ / ] — менша або більша товщина\nCtrl + колесо — масштаб\nПробіл + перетягування — панорамування\nCtrl+0 / Ctrl+± — масштаб\nCtrl+Z — скасувати\nCtrl+Y — повернути\nCtrl+S — зберегти проєкт\nCtrl+Shift+S — зберегти як…\nCtrl+N — новий малюнок\nCtrl+\\ — згорнути панель параметрів\nEsc — закрити меню або зняти виділення', '⌨️');
        break;
      case 'show-about':
        ui.showInfoModal('Про ПЛЮС Малюнки', 'ПЛЮС Малюнки — графічний редактор у стилі вашого офісного набору. Основна палітра завжди видима, пензлик має кілька режимів, а фігури й штампи можна пересувати та змінювати за розміром.', '🎨');
        break;
      default:
        break;
    }
    ui.closeMenus();
  }

  function rotateCanvas(direction) {
    commitPending();
    pushUndo();
    canvasApi.rotate90(direction);
    ui.updateCanvasInfo(state.document.width, state.document.height);
    ui.updateZoomUI();
    ui.updateDetailStatus();
    markDirty();
  }

  function rotateCanvas180() {
    commitPending();
    pushUndo();
    canvasApi.rotate180();
    ui.updateDetailStatus();
    markDirty();
  }

  function flipCanvas(axis) {
    commitPending();
    pushUndo();
    canvasApi.flip(axis);
    ui.updateDetailStatus();
    markDirty();
  }

  function bindCanvas() {
    // Вказівник потрапляє на верхній видимий шар, який змінюється під час роботи.
    const canvas = ui.elements.canvasStage;
    const objectLayer = ui.elements.objectLayer;
    const stageWrap = ui.elements.canvasStageWrap;
    let spacePanning = false;
    let panOrigin = null;

    canvas.addEventListener('contextmenu', (event) => event.preventDefault());

    canvas.addEventListener('pointerdown', (event) => {
      if (!event.target.matches('.drawing-canvas')) return;
      if (event.button === 1) return; // середня кнопка — панорамування
      if (event.button !== 0 && event.button !== 2) return;
      if (spacePanning) return;
      // Початок нової дії на полотні запікає попередню активну фігуру/штамп.
      flattenActiveObjects();
      // Ліва кнопка малює основним кольором, права — додатковим.
      state.activeColor = event.button === 2 ? state.backgroundColor : state.currentColor;
      const point = canvasApi.getPointerPosition(event);
      state.pointerId = event.pointerId ?? null;
      state.lastPointer = point;
      ui.updateCoords(point.x, point.y);
      objectInteractions.deselectObject();
      tools.getActive().begin(point, event);
    });

    canvas.addEventListener('pointermove', (event) => {
      if (!event.target.matches('.drawing-canvas')) return;
      const point = canvasApi.getPointerPosition(event);
      state.lastPointer = point;
      ui.updateCoords(point.x, point.y);
      tools.getActive().update(point, event);
    });

    document.addEventListener('pointermove', (event) => {
      if (state.objectInteraction) {
        const point = canvasApi.getPointerPosition(event);
        state.lastPointer = point;
        ui.updateCoords(point.x, point.y);
        objectInteractions.updateObjectInteraction(point);
      }
    });

    document.addEventListener('pointerup', (event) => {
      const point = canvasApi.getPointerPosition(event);
      state.lastPointer = point;
      ui.updateCoords(point.x, point.y);
      tools.getActive().commit(point, event);
      objectInteractions.finishObjectInteraction();
    });

    document.addEventListener('pointercancel', () => {
      tools.getActive().cancel?.();
      objectInteractions.finishObjectInteraction();
    });

    objectLayer.addEventListener('pointerdown', (event) => {
      if (event.button !== undefined && event.button !== 0) return;
      const handle = event.target.closest('.resize-handle');
      const objectNode = event.target.closest('.art-object');
      if (!objectNode) return;
      event.preventDefault();
      event.stopPropagation();
      const point = canvasApi.getPointerPosition(event);
      if (handle) {
        objectInteractions.startObjectResize(objectNode.dataset.id, handle.dataset.handle, point);
      } else {
        objectInteractions.startObjectMove(objectNode.dataset.id, point);
      }
    });

    objectLayer.addEventListener('click', (event) => {
      const objectNode = event.target.closest('.art-object');
      if (!objectNode) return;
      event.stopPropagation();
      objectInteractions.selectObject(objectNode.dataset.id);
    });

    // Ctrl + колесо → зум із прив'язкою до курсора; просто колесо → нативний скрол (pan).
    stageWrap.addEventListener('wheel', (event) => {
      if (!(event.ctrlKey || event.metaKey)) return;
      event.preventDefault();
      const factor = event.deltaY < 0 ? 1.1 : 1 / 1.1;
      canvasApi.zoomAtPoint(factor, event.clientX, event.clientY);
      applyZoomChange();
    }, { passive: false });

    // Тимчасовий pan: утримання Space або середня кнопка миші.
    const isTextField = (target) => !!target && target.matches?.('input, textarea, [contenteditable="true"]');
    document.addEventListener('keydown', (event) => {
      if (event.code === 'Space' && !event.repeat && !isTextField(event.target)) {
        spacePanning = true;
        stageWrap.classList.add('panning');
      }
    });
    document.addEventListener('keyup', (event) => {
      if (event.code === 'Space') {
        spacePanning = false;
        panOrigin = null;
        stageWrap.classList.remove('panning');
      }
    });
    stageWrap.addEventListener('pointerdown', (event) => {
      if (!spacePanning && event.button !== 1) return;
      event.preventDefault();
      panOrigin = { x: event.clientX, y: event.clientY, left: stageWrap.scrollLeft, top: stageWrap.scrollTop };
      try { stageWrap.setPointerCapture?.(event.pointerId); } catch { /* pointer вже неактивний */ }
    });
    stageWrap.addEventListener('pointermove', (event) => {
      if (!panOrigin) return;
      stageWrap.scrollLeft = panOrigin.left - (event.clientX - panOrigin.x);
      stageWrap.scrollTop = panOrigin.top - (event.clientY - panOrigin.y);
    });
    const endPan = (event) => {
      if (!panOrigin) return;
      panOrigin = null;
      stageWrap.releasePointerCapture?.(event.pointerId);
    };
    stageWrap.addEventListener('pointerup', endPan);
    stageWrap.addEventListener('pointercancel', endPan);
  }

  function bindUi() {
    window.OfficeUI?.bindZoom({
      get: () => state.viewport.zoom * 100,
      set: percent => {
        canvasApi.setZoom(percent / 100);
        applyZoomChange();
      }
    });
    document.getElementById('canvasPanelBtn').addEventListener('click', () => {
      const collapsed = document.body.classList.contains('panel-collapsed');
      const show = collapsed || !document.body.classList.contains('panel-canvas');
      ui.setLayersMode(false);
      if (collapsed) togglePropertiesPanel();
      ui.setCanvasMode(show);
    });
    ui.elements.toolSwitches.forEach((button) => {
      button.addEventListener('click', () => {
        setTool(button.dataset.tool);
      });
    });

    ui.elements.brushGrid.addEventListener('click', (event) => {
      const option = event.target.closest('.brush-option[data-brush]');
      if (!option) return;
      event.preventDefault();
      event.stopPropagation();
      setBrush(option.dataset.brush);
      ui.closePickers();
    });

    ui.elements.shapeGrid.addEventListener('click', (event) => {
      const option = event.target.closest('.shape-option[data-shape]');
      if (!option) return;
      event.preventDefault();
      event.stopPropagation();
      setShape(option.dataset.shape);
      ui.closePickers();
    });

    ui.elements.stampGrid.addEventListener('click', (event) => {
      const option = event.target.closest('.stamp-option[data-stamp]');
      if (!option) return;
      event.preventDefault();
      event.stopPropagation();
      setStamp(option.dataset.stamp);
      ui.closePickers();
    });

    ui.elements.colorPalette.addEventListener('pointerdown', (event) => {
      const swatch = event.target.closest('.color-swatch[data-hex]');
      if (!swatch) return;
      event.preventDefault();
      // Ліва кнопка — основний колір, права — додатковий.
      if (event.button === 2) setBackgroundColor(swatch.dataset.hex);
      else setColor(swatch.dataset.hex);
    });
    ui.elements.colorPalette.addEventListener('contextmenu', (event) => event.preventDefault());
    ui.elements.swapColorsBtn?.addEventListener('click', () => swapColors());

    document.addEventListener('click', (event) => {
      const menuItem = event.target.closest('.menu-item[data-action]');
      if (menuItem) {
        handleMenuAction(menuItem.dataset.action);
        return;
      }

      const toolbarAction = event.target.closest('.rail-btn[data-action], .header-btn[data-action], .panel-action[data-action], .zoom-btn[data-action]');
      if (toolbarAction) {
        handleMenuAction(toolbarAction.dataset.action);
        return;
      }

      const layerBtn = event.target.closest('#layerList [data-layer-action]');
      if (layerBtn) {
        if (layerBtn.dataset.layerAction === 'visibility') toggleLayerVisibility(layerBtn.dataset.layerId);
        else selectLayer(layerBtn.dataset.layerId);
        return;
      }

      const guideBtn = event.target.closest('.segmented-btn[data-guide]');
      if (guideBtn) {
        setGuide(guideBtn.dataset.guide);
      }
    });

    ui.elements.shuffleStampsBtn.addEventListener('click', () => {
      ui.renderStamps();
      ui.updateStampUI();
      paintDocument.autosaveDraft();
    });

    ui.elements.nativeColorPicker.addEventListener('input', (event) => {
      setColor(event.target.value);
    });

    ['redSlider', 'greenSlider', 'blueSlider'].forEach((key) => {
      ui.elements[key].addEventListener('input', () => ui.previewMixerColor());
    });

    ui.elements.applyMixerBtn.addEventListener('click', () => {
      setColor(ui.elements.hexValue.textContent);
    });

    ui.elements.sizeSlider.addEventListener('input', (event) => setSize(event.target.value));
    ui.elements.opacitySlider.addEventListener('input', (event) => setOpacity(event.target.value));

    ui.elements.fontSizeInput?.addEventListener('input', (event) => paintText.setFontSize(event.target.value));
    ui.elements.fontFamilySelect?.addEventListener('change', (event) => paintText.setFontFamily(event.target.value));
    ui.elements.boldBtn?.addEventListener('click', () => paintText.toggleBold());
    ui.elements.italicBtn?.addEventListener('click', () => paintText.toggleItalic());

    ui.elements.importFileInput.addEventListener('change', (event) => {
      paintDocument.handleImportedFile(event.target.files[0]);
      event.target.value = '';
    });

    ui.elements.photoFileInput.addEventListener('change', (event) => {
      paintDocument.handleImportedFile(event.target.files[0], { asLayer: true });
      event.target.value = '';
    });

    ui.elements.projectFileInput.addEventListener('change', (event) => {
      paintDocument.handleProjectFile(event.target.files[0]);
      event.target.value = '';
    });

    document.addEventListener('click', (event) => {
      if (event.target.id === 'fileName') {
        ui.beginRename(() => {
          ui.updateFileNameUI();
          paintDocument.autosaveDraft();
        });
      }
    });

    document.addEventListener('keydown', (event) => {
      if (!ui.elements.modalOverlay.classList.contains('hidden')) return;
      if (event.target.matches?.('input[type="text"], input[type="number"], input[type="range"], input[type="color"], textarea, select')) return;

      if (event.ctrlKey || event.metaKey) {
        switch (window.OfficeUI.shortcutKey(event)) {
          case 'z':
            event.preventDefault();
            runOfficeCommand('undo') || undo();
            return;
          case 'y':
            event.preventDefault();
            runOfficeCommand('redo') || redo();
            return;
          case 's':
            event.preventDefault();
            commitProjectTransientState();
            if (event.shiftKey) paintDocument.saveProject({ saveAs: true });
            else runOfficeCommand('save') || paintDocument.saveProject();
            return;
          case 'n':
            event.preventDefault();
            runOfficeCommand('new') || newDrawing();
            return;
          case '\\':
            event.preventDefault();
            togglePropertiesPanel();
            return;
          case 'p':
            event.preventDefault();
            commitPending();
            paintDocument.printImage();
            return;
          case '0':
            event.preventDefault();
            zoomTo100();
            return;
          case '=':
          case '+':
            event.preventDefault();
            zoomIn();
            return;
          case '-':
          case '_':
            event.preventDefault();
            zoomOut();
            return;
          case 'c':
            if (state.selection) {
              event.preventDefault();
              copySelection();
            }
            return;
          case 'x':
            if (state.selection) {
              event.preventDefault();
              cutSelection();
            }
            return;
          case 'v':
            if (state.clipboard) {
              event.preventDefault();
              pasteClipboard();
            }
            return;
          default:
            break;
        }
      }

      switch (window.OfficeUI.shortcutKey(event)) {
        case 's':
          setTool('select');
          break;
        case 'b':
          setTool('brush');
          break;
        case 'e':
          setTool('eraser');
          break;
        case 'f':
          setTool('fill');
          break;
        case 'i':
          setTool('eyedropper');
          break;
        case 'g':
          setTool('shapes');
          break;
        case 't':
          setTool('stamps');
          break;
        case '[':
          setSize(state.currentSize - 1);
          break;
        case ']':
          setSize(state.currentSize + 1);
          break;
        case 'x':
          swapColors();
          break;
        case 'enter':
          if (state.selection || state.objects.length) {
            event.preventDefault();
            commitSelection();
            flattenActiveObjects();
          }
          break;
        case 'escape':
          ui.closeMenus();
          ui.closePickers();
          ui.elements.advancedColorPanel?.classList.add('hidden');
          ui.elements.advancedColorBtn?.classList.remove('active');
          canvasApi.cancelPendingObject();
          commitSelection();
          paintText.commitActiveText();
          flattenActiveObjects();
          objectInteractions.deselectObject();
          state.isDrawing = false;
          break;
        case 'backspace':
        case 'delete':
          if (state.selection || state.selectedObjectId) {
            event.preventDefault();
            deleteSelectionOrObject();
          }
          break;
        default:
          break;
      }
    });

    window.addEventListener('resize', utils.debounce(() => {
      // Resize вікна НЕ змінює пікселі документа — лише перераховує fit-zoom.
      reflowWorkspace();
    }, 120));

    window.addEventListener('beforeunload', () => paintDocument.autosaveDraft());
    window.OfficeShell?.warnUnsaved?.(() => state.unsavedChanges);
  }

  async function initPaintEditor() {
    ui.init();
    canvasApi.init({
      canvas: ui.elements.drawingCanvas,
      guideCanvas: ui.elements.guideCanvas,
      objectLayer: ui.elements.objectLayer,
      selectionCanvas: ui.elements.selectionCanvas,
      stage: ui.elements.canvasStage,
      stageWrap: ui.elements.canvasStageWrap
    });
    ui.renderLayerList();
    ui.updateCanvasInfo(state.document.width, state.document.height);
    ui.updateZoomUI();
    bindCanvas();
    bindUi();
    await paintDocument.restoreDraftIfAny();
    canvasApi.fitDocumentToViewport();
    ui.updateZoomUI();
    ui.updateCanvasInfo(state.document.width, state.document.height);
    canvasApi.drawGuides();
  }

  // Boot має відбутися РІВНО один раз. Тут `bootEditor(...) ?? fallback` не давав
  // подвійної ініціалізації лише випадково — бо async initPaintEditor повертає
  // Promise. Не покладаємося на це: перевіряємо наявність shell явно.
  window.PaintApp.boot = () => {
    if (window.OfficeShell?.bootEditor) {
      window.OfficeShell.bootEditor({
        source: 'paint',
        commands: createShellCommands,
        boot: initPaintEditor
      });
      return;
    }
    window.OfficeUI?.registerCommands?.(createShellCommands(), { source: 'paint' });
    initPaintEditor();
  };
})();
