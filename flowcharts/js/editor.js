/* ===== РОЗШИРЕНИЙ РЕДАКТОР БЛОК-СХЕМ — script.js (повна виправлена версія) ===== */

window.initFlowchartsEditor = function initFlowchartsEditor() {
  'use strict';

  const UI = window.ArtSchemesUI || {};
  const editorUtils = window.FlowchartsEditorUtils || {};
  const autosaveApi = window.FlowchartsAutosave || {};
  const modalsApi = window.FlowchartsModals || {};
  const titleApi = window.FlowchartsTitle || {};
  const routingApi = window.FlowchartsRouting || {};
  const connectionsDomApi = window.FlowchartsConnectionsDom || {};
  const shapeGeometryApi = window.FlowchartsShapeGeometry || {};
  const handlesApi = window.FlowchartsHandles || {};
  const shapePlacementApi = window.FlowchartsShapePlacement || {};
  const statusApi = window.FlowchartsStatus || {};
  const colorsApi = window.FlowchartsColors || {};
  const connectionSelectionApi = window.FlowchartsConnectionSelection || {};
  const shapeSelectionApi = window.FlowchartsShapeSelection || {};
  const shapeArrangeApi = window.FlowchartsShapeArrange || {};
  const shapeDeletionApi = window.FlowchartsShapeDeletion || {};
  const shapeTextApi = window.FlowchartsShapeText || {};
  const shapeInteractionsApi = window.FlowchartsShapeInteractions || {};
  const shapeFactoryApi = window.FlowchartsShapeFactory || {};
  const viewportApi = window.FlowchartsViewport || {};
  const keyboardApi = window.FlowchartsKeyboardShortcuts || {};
  const historyApi = window.FlowchartsHistory || {};
  const menuActionsApi = window.FlowchartsMenuActions || {};
  const mindMapApi = window.FlowchartsMindMap;
  const flowActionsApi = window.FlowchartsFlowActions || {};

  const core = window.FlowchartCore || null;
  const projectIo = window.FlowchartsProjectIO || null;
  const svgExporter = window.FlowchartsSvgExport || null;

  // ================= DOM =================
  const canvas = document.getElementById('flowchart-canvas');
  const canvasContainer = document.getElementById('canvas-container');
  const svgLayer = document.getElementById('connectors-layer');
  const headerEl = document.querySelector('header');

  const clearButton = document.getElementById('clear-button');
  const saveButton = document.getElementById('save-button');
  const newProjectButton = document.getElementById('new-project-button');
  const openProjectButton = document.getElementById('open-project-button');
  const saveProjectButton = document.getElementById('save-project-button');
  const snapToggleButton = document.getElementById('snap-toggle-button');
  const undoButton = document.getElementById('undo-button');
  let redoButton = document.getElementById('redo-button');

  const textModal = document.getElementById('text-modal');
  const shapeTextArea = document.getElementById('shape-text');
  const cancelText = document.getElementById('cancel-text');
  const saveText = document.getElementById('save-text');

  const helpButton = document.getElementById('help-button');
  const selectionStateEl = document.getElementById('selection-state');
  const toolbarEditBtn = document.getElementById('toolbar-edit-button');
  const toggleTypeBtn = document.getElementById('toggle-connection-type');
  const reverseBtn = document.getElementById('reverse-connection');
  const toolbarRouteBtn = document.getElementById('toolbar-route-button');
  const toolbarLabelBtn = document.getElementById('toolbar-label-button');
  const toolbarDeleteBtn = document.getElementById('toolbar-delete-button');
  const helpPanel = document.getElementById('help-panel');
  const helpClose = document.getElementById('help-close');

  const fitButton = document.getElementById('fit-button');
  const validationPanel = document.getElementById('validation-panel');
  const validationList = document.getElementById('validation-list');
  const validationSummary = document.getElementById('validation-summary');
  const validationClose = document.getElementById('validation-close');
  const templatesModal = document.getElementById('templates-modal');
  const templatesGrid = document.getElementById('templates-grid');
  const closeTemplatesBtn = document.getElementById('close-templates');

  // topUndoBtn / topSaveBtn are now the main undo/save buttons — no delegation needed

  const zoomInBtn = document.getElementById('zoom-in');
  const zoomOutBtn = document.getElementById('zoom-out');
  const zoomResetBtn = document.getElementById('zoom-reset');
  const zoomLevelText = document.getElementById('zoom-level');

  const connectionModal = document.getElementById('connection-modal');
  const connectionYesBtn = document.getElementById('connection-yes');
  const connectionNoBtn = document.getElementById('connection-no');
  const cancelConnBtn = document.getElementById('cancel-connection');

  const connectionBar = null;
  let shapeBar = null;
  const deleteConnBtn = null;
  const routeConnBtn = toolbarRouteBtn;
  let editShapeBtn = toolbarEditBtn;
  let deleteShapeBtn = toolbarDeleteBtn;
  let editConnLabelBtn = toolbarLabelBtn;
  const saveTitleModal = document.getElementById('save-title-modal');
  const saveTitleInput = document.getElementById('save-title-input');
  const saveWithTitleBtn = document.getElementById('save-with-title');
  const saveWithoutTitleBtn = document.getElementById('save-without-title');
  const closeSaveTitleBtn = document.getElementById('close-save-title');

  const titleInput = document.getElementById('diagram-title-input');
  const titleDisplay = document.getElementById('diagram-title-display');
  const fileNameEl = document.getElementById('fileName');
  const dirtyDotEl = document.getElementById('dirtyDot');

  if (!canvas || !canvasContainer || !svgLayer) {
    console.error('Flowchart editor: required DOM nodes are missing.');
    return;
  }

  function updateFloatingBarOffset() {
    /* floating bars removed in toolbar refactor */
  }

  const legacyDeleteButton = document.getElementById('delete-button');
  legacyDeleteButton?.remove();

  if (undoButton) {
    undoButton.innerHTML = '<i class="oi oi-undo-2"></i>';
    undoButton.setAttribute('aria-label', 'Скасувати');
    undoButton.title = 'Скасувати (Ctrl+Z)';
  }

  if (saveButton) {
    saveButton.setAttribute('aria-label', 'Експортувати PNG');
    saveButton.title = 'Експортувати PNG';
  }

  let updateSnapButton = () => {};

  const projectFileInput = document.createElement('input');
  projectFileInput.id = 'project-file-input';
  projectFileInput.type = 'file';
  projectFileInput.accept = projectIo?.PROJECT_ACCEPT || '.artflow,.json,application/json';
  projectFileInput.hidden = true;
  document.body.appendChild(projectFileInput);

  document.querySelectorAll('.title-hint, .color-hint').forEach((el) => el.remove());

  // ================= STATE =================
  const DEFAULT_BASE_COLORS = core?.DEFAULT_BASE_COLORS
    ? { ...core.DEFAULT_BASE_COLORS }
    : {
      'start-end': '#4caf50',
      'process': '#03a9f4',
      'decision': '#ff9800',
      'input-output': '#3f51b5',
    };
  let mindMap = null; // контролер карти знань; створюється, коли готові вибір і видалення

  const state = {
    shapes: [],           // {id,type,color,textRaw}
    connections: [],      // {id,from,to,type,routeMode}
    selectedShape: null,
    selectedShapes: [],   // усі вибрані блоки; selectedShape — основний з них
    selectedConnId: null,

    baseColors: { ...DEFAULT_BASE_COLORS },
    currentColor: '#3f51b5',
    lastShapeType: 'process',
    snapEnabled: true,

    diagramTitle: '',

    shapeCounter: 0,

    // Zoom
    scale: 1,
    minScale: 0.2,
    maxScale: 3.5,
    scaleStep: 0.1,

    // Drag states
    activeShape: null,
    dragState: null,
    connDrag: null,
    pendingConn: null,

    // Undo
    undoStack: [],
    redoStack: [],
    MAX_UNDO: 30,

    // schedulers
    _refreshRaf: 0,
  };

  const ROUTE_MODES = core?.ROUTE_MODES ? [...core.ROUTE_MODES] : ['auto', 'vertical', 'horizontal'];
  const ROUTE_MODE_LABELS = {
    auto: 'Авто',
    vertical: 'Вертикально',
    horizontal: 'Горизонтально',
  };
  ROUTE_MODE_LABELS['bypass-left'] = ROUTE_MODE_LABELS['bypass-left'] || 'Обхід ліворуч';
  ROUTE_MODE_LABELS['bypass-right'] = ROUTE_MODE_LABELS['bypass-right'] || 'Обхід праворуч';
  ROUTE_MODE_LABELS['smart'] = ROUTE_MODE_LABELS['smart'] || 'Розумний обхід';
  const MERGE_LEAD = 34;
  const GRID_SIZE = 20;
  const AUTOSAVE_STORAGE_KEY = 'flowchart-designer-2-autosave';

  const statusController = statusApi.createStatusController?.({ dirtyDotEl }) || {};
  const setDirty = statusController.setDirty || (() => {});
  const isDirty = statusController.isDirty || (() => false);
  const flashSavedBadge = statusController.flashSavedBadge || (() => {});
  let saveSnapshot = () => {};
  let restoreSnapshot = () => {};
  let revertSnapshot = () => {};
  let flushPendingRestore = () => {};
  let undo = () => {};
  let redo = () => {};
  let updateHistoryButtons = () => {};
  // Set once the viewport exists; lets arrows/handles/waypoints yield a
  // middle-button or Space-drag to the container so panning works over them.
  let panGestureCheck = () => false;
  const warnedSmartRouteIds = new Set();


  const openModal = UI.openModal || ((modal) => modal?.classList.add('active'));
  const closeModal = UI.closeModal || ((modal) => modal?.classList.remove('active'));

  const modalHelpers = modalsApi.createModalHelpers?.({ openModal, closeModal }) || {};
  const showMessageModal = modalHelpers.showMessageModal || (() => {});
  const showConfirmModal = modalHelpers.showConfirmModal || (() => {});
  modalHelpers.bindBackdropClose?.();

  const rgbToHex = editorUtils.rgbToHex || (() => '#ffffff');
  const sanitizeFilename = editorUtils.sanitizeFilename || ((name) => (name || 'блок-схема').trim() || 'блок-схема');

  // ================= TITLE =================
  function findStartElement() {
    const startShape = state.shapes.find(s => s.type === 'start-end' && (s.textRaw || '').trim().toLowerCase() === 'початок');
    return startShape ? document.getElementById(startShape.id) : null;
  }

  const titleController = titleApi.createTitleController?.({
    titleInput,
    titleDisplay,
    fileNameEl,
    getTitle: () => state.diagramTitle,
    setTitle: (value) => { state.diagramTitle = value; },
    onChange: () => {
      setDirty(true);
      scheduleAutosave();
    },
  }) || {};
  const renderTitle = titleController.render || (() => {});
  const scheduleTitleUpdate = titleController.schedule || (() => {});
  titleController.bindInput?.();

  const autosave = autosaveApi.createAutosaveController?.({
    storageKey: AUTOSAVE_STORAGE_KEY,
    collectProjectData,
    parseProject: core?.parseProject,
    onRestoreDraft: (project) => {
      restoreSnapshot(project);
      // Чернетка — ще не файл: до збереження закриття вкладки попереджає.
      setDirty(true);
    },
  }) || {};
  const persistAutosave = autosave.persist || (() => {});
  const scheduleAutosave = autosave.schedule || (() => {});
  const restoreAutosave = autosave.restore || (() => {});

  // ================= TEXT WRAP =================
  const smartWrapText = (raw, type) => editorUtils.smartWrapText?.(raw, type, core) || '';

  function hasStartBlock() {
    return state.shapes.some(s => s.type === 'start-end' && (s.textRaw || '').trim().toLowerCase() === 'початок');
  }

  function getDefaultText(type) {
    if (core?.getDefaultText) return core.getDefaultText(type, state.shapes);
    switch (type) {
      case 'start-end': return hasStartBlock() ? 'Кінець' : 'Початок';
      case 'process': return 'Дія';
      case 'decision': return 'Умова?';
      case 'input-output': return 'Ввід / Вивід';
      default: return '';
    }
  }

  const colorController = colorsApi.createColorController?.({
    state,
    defaultBaseColors: DEFAULT_BASE_COLORS,
    colorButtons: Array.from(document.querySelectorAll('.color-option')),
    saveSnapshot: (...args) => saveSnapshot(...args),
    scheduleRefresh,
    getSelectedShapes: () => mindMap.expandForColor(getSelectedShapes()),
    onApplied: () => mindMap.syncLevels(),
  }) || {};
  const getBaseColor = colorController.getBaseColor || ((type) => state.baseColors[type] || DEFAULT_BASE_COLORS[type] || '#3f51b5');
  const syncColorPickerToCurrent = colorController.syncColorPickerToCurrent || (() => {});
  const applyColor = colorController.applyColor || (() => {});
  colorController.bind?.();

  const shapeText = shapeTextApi.createShapeTextController?.({
    state,
    textModal,
    shapeTextArea,
    cancelButton: cancelText,
    saveButton: saveText,
    openModal,
    closeModal,
    saveSnapshot: (...args) => saveSnapshot(...args),
    scheduleRefresh,
    smartWrapText,
    getDefaultText,
    onChanged: (el) => {
      mindMap.settle(el.id, { keep: true });
      updateConnectionBar();
    },
  }) || {};
  const setShapeText = shapeText.setShapeText || (() => {});
  const openTextModal = shapeText.openTextModal || (() => {});
  shapeText.bind?.();

  // ================= COORDINATES =================
  function clientToCanvas(clientX, clientY) {
    const r = canvas.getBoundingClientRect();
    return { x: (clientX - r.left) / state.scale, y: (clientY - r.top) / state.scale };
  }

  function snapToGrid(value) {
    if (!state.snapEnabled) return value;
    return Math.round(value / GRID_SIZE) * GRID_SIZE;
  }

  // ================= HANDLES (SVG) =================
  const DECISION_HANDLE_OUTSET = 8; // px: handles sit slightly outside the diamond
  const DECISION_CONN_OUTSET = 2; // px: keep endpoints close to diamond border

  const shapeGeometry = shapeGeometryApi.createShapeGeometry?.({
    core,
    state,
    decisionHandleOutset: DECISION_HANDLE_OUTSET,
    decisionConnOutset: DECISION_CONN_OUTSET,
  }) || {};
  const decisionVertexDistance = shapeGeometry.decisionVertexDistance || (() => 0);
  const domShapeToBox = shapeGeometry.domShapeToBox || (() => ({ left: 0, top: 0, width: 0, height: 0, type: 'process' }));
  const findShapeAt = shapeGeometry.findShapeAt || (() => null);
  const getHandlePositions = shapeGeometry.getHandlePositions || (() => ({}));

  const handles = handlesApi.createHandlesController?.({
    svgLayer,
    state,
    getHandlePositions,
    clientToCanvas,
    findShapeAt,
    getShapeData: (shapeId) => state.shapes.find(shape => shape.id === shapeId),
    isPanGesture: (event) => panGestureCheck(event),
    onDecisionConnect: ({ fromEl, toEl }) => {
      state.pendingConn = { fromEl, toEl };
      openModal(connectionModal);
    },
    onDirectConnect: ({ fromEl, toEl, type = null }) => addConnection(fromEl, toEl, type),
    onContinue: (fromEl, nextType, mode) => {
      if (mode === 'line') return continueFrom(fromEl, nextType, 'line');
      if (fromEl.classList.contains('decision')) {
        state.pendingConn = { fromEl, nextType };
        openModal(connectionModal);
      } else {
        continueFrom(fromEl, nextType, null);
      }
    },
  }) || {};
  const createHandleGroup = handles.createHandleGroup || (() => null);
  const hideAllHandles = handles.hideAllHandles || (() => {});
  const removeHandleGroup = handles.removeHandleGroup || (() => {});
  const showHandlesForShape = handles.showHandlesForShape || (() => {});
  const updateAllHandleGroups = handles.updateAllHandleGroups || (() => {});
  const updateHandleGroup = handles.updateHandleGroup || (() => {});

  // ================= CONNECTIONS (orthogonal) =================
  const routing = routingApi.createRouting?.({
    core,
    state,
    routeModes: ROUTE_MODES,
    mergeLead: MERGE_LEAD,
    decisionConnOutset: DECISION_CONN_OUTSET,
    domShapeToBox,
    decisionVertexDistance,
    obstacleRouter: window.FlowchartsObstacleRouting || null,
    onSmartRouteFailure: (conn) => {
      if (!conn?.id || warnedSmartRouteIds.has(conn.id)) return;
      warnedSmartRouteIds.add(conn.id);
      window.OfficeUI?.updateStatus?.('Розумний обхід не знайдено: використано звичайний маршрут.', 'secondary');
    },
  }) || {};
  const buildMergeContext = routing.buildMergeContext || (() => ({}));
  const computeConnectionGeometry = routing.computeConnectionGeometry || (() => ({ d: '', pts: [] }));
  const pointAlongPolyline = routing.pointAlongPolyline || ((points) => points?.[0] || { x: 0, y: 0 });

  const connectionsDom = connectionsDomApi.createConnectionsDom?.({
    core,
    state,
    svgLayer,
    routeModes: ROUTE_MODES,
    buildMergeContext,
    computeConnectionGeometry,
    pointAlongPolyline,
    onSelectConnection: (connId) => selectConnection(connId),
    onDuplicateConnection: () => showMessageModal('Ці фігури вже з\'єднані.'),
    isPanGesture: (event) => panGestureCheck(event),
  }) || {};
  const removeConnectionDom = connectionsDom.removeConnectionDom || (() => {});
  const updateConnection = connectionsDom.updateConnection || (() => {});
  const updateConnectionsForShape = connectionsDom.updateConnectionsForShape || (() => {});
  const connectShapes = connectionsDom.connectShapes || (() => null);
  function addConnection(fromEl, toEl, type, converting = null) {
    if (!fromEl?.isConnected || !toEl?.isConnected || fromEl === toEl) return;
    if (converting && !state.connections.includes(converting)) return;
    const id = `conn-${fromEl.id}-${toEl.id}${type ? '-' + type : ''}`;
    const duplicate = state.connections.some(c => c !== converting && (
      c.id === id || (c.type === type && c.from === fromEl.id && c.to === toEl.id) ||
      (type === 'line' && c.type === 'line' && c.from === toEl.id && c.to === fromEl.id)
    ));
    if (duplicate) {
      showMessageModal(type === 'line' ? 'Ці блоки вже з’єднані лінією.' : 'Така стрілка вже є.');
      return;
    }
    if (converting && (type === 'yes' || type === 'no') &&
        state.connections.some(c => c.from === fromEl.id && c.type === type)) {
      showMessageModal('Ця умова вже має гілку «' + (type === 'yes' ? 'Так' : 'Ні') + '». Виберіть іншу гілку.');
      return;
    }
    saveSnapshot();
    if (converting) {
      // Зберігаємо підпис і точки маршруту. Обробник натискання на SVG прив’язаний до id.
      clearConnectionSelection(false);
      removeConnectionDom(converting.id);
      if (converting.from !== fromEl.id) {
        converting.from = fromEl.id;
        converting.to = toEl.id;
        converting.waypoints?.reverse();
      }
      converting.id = id;
      converting.type = type;
      connectShapes(fromEl, toEl, type, id, true, converting.routeMode);
      selectConnection(id);
    } else {
      connectShapes(fromEl, toEl, type, id);
    }
    scheduleRefresh();
  }

  function changeConnection(reverse = false) {
    const conn = state.connections.find(c => c.id === state.selectedConnId);
    if (!conn || conn.type === 'branch' || (reverse && conn.type === 'line')) return;
    handles.stopLinking();
    const fromEl = document.getElementById(reverse ? conn.to : conn.from);
    const toEl = document.getElementById(reverse ? conn.from : conn.to);
    const makeArrow = reverse || conn.type === 'line';
    if (makeArrow && fromEl?.classList.contains('decision')) {
      state.pendingConn = { fromEl, toEl, converting: conn };
      openModal(connectionModal);
      return;
    }
    addConnection(fromEl, toEl, makeArrow ? null : 'line', conn);
  }
  toggleTypeBtn.addEventListener('click', () => changeConnection());
  reverseBtn.addEventListener('click', () => changeConnection(true));

  let clearConnectionSelection = (updateBar = true) => {
    state.selectedConnId = null;
    if (updateBar) updateConnectionBar();
  };
  let selectConnection = () => {};
  let updateConnectionBar = () => {};
  let cycleSelectedConnectionRouteMode = () => {};
  let selectShape = () => {};
  let toggleShapeSelection = () => {};
  let selectShapes = () => {};
  let getSelectedShapes = () => (state.selectedShape ? [state.selectedShape] : []);
  let deselectAll = () => {};

  // ================= MANUAL WAYPOINTS =================
  function getConnectionPath(connId, mergeContext) {
    const conn = state.connections.find((c) => c.id === connId);
    if (!conn) return [];
    const fromEl = document.getElementById(conn.from);
    const toEl = document.getElementById(conn.to);
    if (!fromEl || !toEl) return [];
    const ctx = mergeContext || buildMergeContext();
    return computeConnectionGeometry(fromEl, toEl, conn, ctx).pts || [];
  }

  const waypointsApi = window.FlowchartsConnectionWaypoints || {};
  const connectionWaypoints = waypointsApi.createConnectionWaypointsController?.({
    svgLayer,
    state,
    clientToCanvas,
    snapToGrid,
    getConnectionPath,
    updateConnection,
    saveSnapshot: (...args) => saveSnapshot(...args),
    scheduleRefresh,
    isPanGesture: (event) => panGestureCheck(event),
  }) || {};
  const showWaypointHandles = connectionWaypoints.showForConnection || (() => {});
  const clearWaypointHandles = connectionWaypoints.clear || (() => {});
  const refreshWaypointHandles = connectionWaypoints.refresh || (() => {});

  // ================= SELECT CONNECTION =================
  const connectionSelection = connectionSelectionApi.createConnectionSelectionController?.({
    state,
    routeModes: ROUTE_MODES,
    routeModeLabels: ROUTE_MODE_LABELS,
    selectionStateEl,
    routeButton: routeConnBtn,
    toggleTypeBtn,
    reverseBtn,
    labelButton: editConnLabelBtn,
    editShapeButton: editShapeBtn,
    deleteButton: toolbarDeleteBtn,
    saveSnapshot: (...args) => saveSnapshot(...args),
    updateConnection,
    deselectAll: (...args) => deselectAll(...args),
    hideAllHandles,
    openModal,
    closeModal,
    onSelect: (connId) => showWaypointHandles(connId),
    onClear: () => clearWaypointHandles(),
    onRouteChange: (connId) => showWaypointHandles(connId),
    onSelectionChange: () => mindMap?.updateBar(),
    getSelectedShapes: () => getSelectedShapes(),
  }) || {};
  clearConnectionSelection = connectionSelection.clearConnectionSelection || clearConnectionSelection;
  selectConnection = connectionSelection.selectConnection || selectConnection;
  updateConnectionBar = connectionSelection.updateConnectionBar || updateConnectionBar;
  cycleSelectedConnectionRouteMode = connectionSelection.cycleSelectedConnectionRouteMode || cycleSelectedConnectionRouteMode;

  function deleteConnection(connId) {
    const conn = state.connections.find(c => c.id === connId);
    if (!conn) return;
    saveSnapshot();
    removeConnectionDom(connId);
    state.connections = state.connections.filter(c => c.id !== connId);
    clearConnectionSelection();
  }

  // ================= SHAPES =================
  const shapePlacement = shapePlacementApi.createShapePlacement?.({ state, snapToGrid }) || {};
  const getShapeSizeHint = shapePlacement.getShapeSizeHint || (() => ({ w: 150, h: 84 }));
  const resolveShapePosition = shapePlacement.resolveShapePosition || (() => ({ left: 20, top: 20 }));

  const shapeInteractions = shapeInteractionsApi.createShapeInteractionsController?.({
    state,
    isPanGesture: event => panGestureCheck(event),
    onShapePointerDown,
    openTextModal,
    clearConnectionSelection: (...args) => clearConnectionSelection(...args),
    selectShape: (...args) => selectShape(...args),
    showHandlesForShape,
    hideAllHandles,
    deleteSelected: (...args) => deleteSelected(...args),
  }) || {};
  const bindShapeInteractions = shapeInteractions.bindShape || ((shape) => {
    shape?.addEventListener('pointerdown', onShapePointerDown);
  });

  const shapeFactory = shapeFactoryApi.createShapeFactory?.({
    state,
    canvas,
    canvasContainer,
    getBaseColor,
    getDefaultText,
    resolveShapePosition,
    setShapeText,
    bindShapeInteractions,
    createHandleGroup,
    scheduleRefresh,
  }) || {};
  const createShape = shapeFactory.createShape || (() => null);

  const history = historyApi.createHistoryController?.({
    state,
    undoButton,
    redoButton,
    defaultBaseColors: DEFAULT_BASE_COLORS,
    removeHandleGroup,
    removeConnectionDom,
    createShape,
    connectShapes,
    scheduleRefresh,
    updateConnectionBar: (...args) => updateConnectionBar(...args),
    syncColorPickerToCurrent,
    scheduleAutosave,
    setDirty,
    isDirty,
    cancelTitleUpdate: () => titleController.cancel?.(),
    syncTitleInput: () => titleController.syncInput?.(),
    renderTitle,
    updateSnapButton,
    onConnectionsRestored: () => mindMap.syncLevels(),
  }) || {};
  saveSnapshot = history.saveSnapshot || saveSnapshot;
  restoreSnapshot = history.restoreSnapshot || restoreSnapshot;
  revertSnapshot = history.revertSnapshot || revertSnapshot;
  flushPendingRestore = history.flushPendingRestore || flushPendingRestore;
  undo = history.undo || undo;
  redo = history.redo || redo;
  updateHistoryButtons = history.updateHistoryButtons || updateHistoryButtons;
  history.bind?.();

  const shapeSelection = shapeSelectionApi.createShapeSelectionController?.({
    state,
    clearConnectionSelection: (...args) => clearConnectionSelection(...args),
    showHandlesForShape,
    hideAllHandles,
    rgbToHex,
    syncColorPickerToCurrent,
    updateConnectionBar: (...args) => updateConnectionBar(...args),
  }) || {};
  selectShape = shapeSelection.selectShape || selectShape;
  toggleShapeSelection = shapeSelection.toggleShapeSelection || toggleShapeSelection;
  selectShapes = shapeSelection.selectShapes || selectShapes;
  getSelectedShapes = shapeSelection.getSelectedShapes || getSelectedShapes;
  deselectAll = shapeSelection.deselectAll || deselectAll;

  function selectAllShapes() {
    const elements = state.shapes.map((shape) => document.getElementById(shape.id)).filter(Boolean);
    if (!elements.length) {
      showMessageModal('Спочатку додайте хоча б один блок.');
      return;
    }
    clearConnectionSelection(false);
    selectShapes(elements);
  }

  // ================= ALIGN / DISTRIBUTE =================
  const shapeArrange = shapeArrangeApi.createShapeArrangeController?.({
    getSelectedShapes: () => getSelectedShapes(),
    getShapeType: shapeGeometry.getShapeType,
    decisionVertexDistance: core?.decisionVertexDistance,
    saveSnapshot: (...args) => saveSnapshot(...args),
    updateConnectionsForShape,
    updateHandleGroup,
    scheduleRefresh,
    // Замалий вибір пояснюємо діалогом, результат дії — рядком стану.
    announce: (message, kind) => {
      if (kind === 'selection') showMessageModal(message);
      else window.OfficeUI?.updateStatus?.(message, 'secondary');
    },
  }) || {};
  // Теми карти розставляє сама карта, тож вирівнюються лише інші блоки.
  function arrangeSelected(mode) {
    if (getSelectedShapes().some((el) => mindMap.isTopic(el.id))) {
      showMessageModal('Теми карти знань розташовуються самі. Для вирівнювання виберіть інші блоки.');
      return;
    }
    shapeArrange.arrangeSelected?.(mode);
  }

  // ================= DRAG SHAPES =================
  function onShapePointerDown(e) {
    if (e.target.classList.contains('conn-handle')) return;
    if (e.button === 2) return;
    if (state.dragState?.el.isConnected) {
      // Другий палець не починає ще одного перетягування.
      if (state.dragState.pointerId !== e.pointerId) { e.stopPropagation(); return; }
      state.dragState.cancel();
    }
    // Yield middle-button / Space-drag to the container so panning works even
    // when the press starts on a shape.
    if (viewport.isPanGesture?.(e)) return;
    e.stopPropagation();

    // Shift/Ctrl/Cmd+клік додає блок до вибору або прибирає з нього, без перетягування.
    if (e.shiftKey || e.ctrlKey || e.metaKey) {
      clearConnectionSelection();
      toggleShapeSelection(this);
      e.preventDefault();
      return;
    }

    clearConnectionSelection();
    const selected = getSelectedShapes();
    const asGroup = selected.length > 1 && selected.includes(this);
    if (!asGroup) selectShape(this);

    if (e.detail >= 2) return;

    const el = this;
    const pt = clientToCanvas(e.clientX, e.clientY);
    let moved = false;
    let snapshotTaken = false;
    const groupDrag = asGroup ? shapeInteractionsApi.beginGroupMove({
      elements: mindMap.expandBranches(selected),
      canvas, connections: state.connections, toBox: domShapeToBox,
      visualBox: shapeArrangeApi.visualBox, snap: snapToGrid, saveSnapshot, scheduleRefresh
    }) : null;
    const branchDrag = !asGroup && mindMap.isTopic(el.id) ? mindMap.beginDrag(el) : null;
    if (branchDrag) el.focus({ preventScroll: true }); // клавіші карти чекають фокус на темі

    state.dragState = { el, pointerId: e.pointerId, cancel: () => onUp({ type: 'pointercancel', pointerId: e.pointerId }), offsetX: pt.x - el.offsetLeft, offsetY: pt.y - el.offsetTop };
    try { el.setPointerCapture(e.pointerId); } catch { /* pointer вже неактивний */ }
    el.style.cursor = 'grabbing';

    const onMove = (ev) => {
      if (!state.dragState || ev.pointerId !== e.pointerId) return;
      const pt2 = clientToCanvas(ev.clientX, ev.clientY);
      if (!moved) {
        const delta = Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY);
        if (delta < 3) return;
        moved = true;
      }
      if (groupDrag) {
        groupDrag.move(pt2.x - pt.x, pt2.y - pt.y);
        return;
      }
      const rawX = Math.max(0, pt2.x - state.dragState.offsetX);
      const rawY = Math.max(0, pt2.y - state.dragState.offsetY);
      if (branchDrag) {
        branchDrag.move(Math.round(rawX), Math.round(rawY), pt2);
        return;
      }
      if (!snapshotTaken) {
        saveSnapshot();
        snapshotTaken = true;
      }
      const newX = snapToGrid(rawX);
      const newY = snapToGrid(rawY);
      el.style.left = newX + 'px';
      el.style.top = newY + 'px';
      updateConnectionsForShape(el.id);
      updateHandleGroup(el.id);
      scheduleTitleUpdate();
    };

    const cancelDrag = () => state.dragState?.cancel();
    const onGroupKey = event => {
      event.stopImmediatePropagation();
      if (event.key === 'Escape') {
        event.preventDefault();
        cancelDrag();
      }
    };
    const onUp = (ev) => {
      if (ev.pointerId !== e.pointerId) return;
      el.style.cursor = 'move';
      state.dragState = null;
      el.removeEventListener('pointermove', onMove);
      el.removeEventListener('pointerup', onUp);
      el.removeEventListener('pointercancel', onUp);
      if (groupDrag) {
        window.removeEventListener('keydown', onGroupKey, true);
        window.removeEventListener('blur', cancelDrag);
        el.removeEventListener('lostpointercapture', onUp);
        if (el.hasPointerCapture?.(e.pointerId)) el.releasePointerCapture(e.pointerId);
        if (moved) {
          groupDrag.finish(ev.type !== 'pointerup');
          // Браузер генерує click одразу після pointerup. Він не повинен
          // перетворити групове виділення на вибір одного блока.
          const skipClick = click => click.stopImmediatePropagation();
          el.addEventListener('click', skipClick, { capture: true, once: true });
          setTimeout(() => el.removeEventListener('click', skipClick, true), 0);
        }
      }
      if (branchDrag && moved) branchDrag.finish(ev.type === 'pointercancel');
      scheduleRefresh();
    };

    el.addEventListener('pointermove', onMove);
    el.addEventListener('pointerup', onUp);
    el.addEventListener('pointercancel', onUp);
    if (groupDrag) {
      window.addEventListener('keydown', onGroupKey, true);
      window.addEventListener('blur', cancelDrag);
      el.addEventListener('lostpointercapture', onUp);
    }
    e.preventDefault();
  }

  // ================= VIEWPORT =================
  const viewport = viewportApi.createViewportController?.({
    state,
    canvas,
    canvasContainer,
    svgLayer,
    panButton: document.getElementById('pan-mode'),
    selectButton: document.getElementById('marquee-mode'),
    stopLinking: handles.stopLinking,
    zoomInBtn,
    zoomOutBtn,
    zoomResetBtn,
    zoomLevelText,
    scheduleRefresh,
    deselectAll,
    clearConnectionSelection,
    updateConnectionBar,
  }) || {};
  const setZoom = viewport.setZoom || (() => {});
  window.OfficeUI?.bindZoom({ get: () => state.scale * 100, set: percent => setZoom(percent / 100) });
  const fitToBounds = viewport.fitToBounds || (() => false);
  const isOnBackground = viewport.isOnBackground || ((target) => target === canvas || target === canvasContainer || target === svgLayer);
  panGestureCheck = viewport.isPanGesture || panGestureCheck;
  viewport.bind?.();
  shapeSelection.bindMarquee({ canvas, canvasContainer, clientToCanvas, isOnBackground, isPanGesture: panGestureCheck });

  // ================= FIT / FOCUS =================
  function fitDiagram() {
    if (state.shapes.length === 0) {
      showMessageModal('Спочатку додайте хоча б один блок.');
      return;
    }
    const bounds = computeShapesBounds();
    if (bounds.empty) return;
    fitToBounds(bounds);
  }

  function focusShape(shapeId) {
    const el = document.getElementById(shapeId);
    if (!el) return;
    clearConnectionSelection();
    selectShape(el);
    const rect = canvasContainer.getBoundingClientRect();
    const cx = (el.offsetLeft + el.offsetWidth / 2) * state.scale;
    const cy = (el.offsetTop + el.offsetHeight / 2) * state.scale;
    canvasContainer.scrollLeft = cx - rect.width / 2;
    canvasContainer.scrollTop = cy - rect.height / 2;
    el.classList.remove('shape-flash');
    void el.offsetWidth; // restart the CSS animation
    el.classList.add('shape-flash');
    setTimeout(() => el.classList.remove('shape-flash'), 1500);
  }

  // ================= FLOW ACTIONS =================
  const flowActions = flowActionsApi.createFlowActionsController?.({
    state,
    snapToggleButton,
    shapeButtons: document.querySelectorAll('.shape-button'),
    connectionModal,
    connectionYesBtn,
    connectionNoBtn,
    cancelConnBtn,
    addArrow: addConnection,
    continueFrom,
    saveSnapshot: (...args) => saveSnapshot(...args),
    createShape,
    getBaseColor,
    selectShape: (...args) => selectShape(...args),
    connectShapes,
    scheduleRefresh,
    closeModal,
    onShapeAdded: (el) => !mindMap.isTopic(el.id) || mindMap.settle(el.id, { newIds: [el.id] }),
  }) || {};
  updateSnapButton = flowActions.updateSnapButton || updateSnapButton;
  const addShapeAt = flowActions.addShapeAt || (() => null);
  function continueFrom(fromEl, nextType, branch) {
    if (!fromEl?.isConnected) return;
    const { w } = getShapeSizeHint(nextType);
    const offset = branch === 'yes' ? -190 : branch === 'no' ? 190 : 0;
    const position = resolveShapePosition(nextType, {
      defaultLeft: fromEl.offsetLeft + (fromEl.offsetWidth - w) / 2 + offset,
      defaultTop: fromEl.offsetTop + fromEl.offsetHeight + 96
    });
    // addShapeAt зберігає один знімок перед обома змінами.
    const next = addShapeAt(nextType, position.left, position.top);
    if (!next) return;
    connectShapes(fromEl, next, branch);
    scheduleRefresh();
    next.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
  flowActions.bind?.();

  // ================= PALETTE DRAG-AND-DROP =================
  const paletteDndApi = window.FlowchartsPaletteDnd || {};
  paletteDndApi.createPaletteDragController?.({
    shapeButtons: document.querySelectorAll('.shape-button'),
    canvas,
    canvasContainer,
    clientToCanvas,
    snapToGrid,
    getShapeSizeHint,
    addShapeAt,
    getBaseColor,
  })?.bind?.();

  // ================= DELETE / CLEAR =================
  const shapeDeletion = shapeDeletionApi.createShapeDeletionController?.({
    state,
    clearButton,
    saveSnapshot,
    removeConnectionDom,
    removeHandleGroup,
    deselectAll,
    clearConnectionSelection,
    updateConnectionBar,
    scheduleRefresh,
    getDefaultText,
    showConfirmModal,
    hideAllHandles,
    updateHistoryButtons,
    deleteConnection,
    getSelectedShapes: () => getSelectedShapes(),
    expandBranches: (els) => mindMap.expandBranches(els),
    descendantCount: (id) => mindMap.descendantCount(id),
    parentIdOf: (id) => mindMap.parentIdOf(id),
    onDeleted: (parentId, hadTopics) => {
      if (hadTopics) mindMap.settle(parentId, { keep: true });
      const parentEl = parentId && document.getElementById(parentId);
      if (parentEl) mindMap.focusTopic(parentEl);
    },
  }) || {};
  const deleteSelected = shapeDeletion.deleteSelected || (() => {});

  // ================= MIND MAP =================
  mindMap = mindMapApi.createMindMapController({
    state,
    core,
    canvasContainer,
    bar: document.getElementById('topic-bar'),
    hiddenWithBar: [toolbarRouteBtn, toolbarLabelBtn],
    createShape,
    connectShapes,
    removeConnectionDom,
    updateConnection,
    paintShape: editorUtils.paintShape,
    selectShape: (...args) => selectShape(...args),
    deselectAll: (...args) => deselectAll(...args),
    getSelectedShapes: () => getSelectedShapes(),
    saveSnapshot: (...args) => saveSnapshot(...args),
    revertSnapshot: () => revertSnapshot(),
    discardSnapshot: () => history.discardSnapshot?.(),
    scheduleRefresh,
    openTextModal,
    deleteSelected,
    showMessage: showMessageModal,
    announce: (message) => window.OfficeUI?.updateStatus?.(message, 'secondary'),
  });
  mindMap.bind();

  editShapeBtn?.addEventListener('click', () => {
    if (state.selectedShape) openTextModal(state.selectedShape);
  });
  toolbarDeleteBtn?.addEventListener('click', deleteSelected);

  // ================= SAVE AS IMAGE =================
  function computeShapesBounds() {
    if (state.shapes.length === 0) {
      return { minX: 0, minY: 0, maxX: 0, maxY: 0, empty: true };
    }
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;

    state.shapes.forEach(s => {
      const el = document.getElementById(s.id);
      if (!el) return;
      const left = el.offsetLeft;
      const top = el.offsetTop;
      const w = el.offsetWidth;
      const h = el.offsetHeight;
      const cx = left + w / 2;
      const cy = top + h / 2;

      if (s.type === 'decision') {
        const d = decisionVertexDistance(el);
        minX = Math.min(minX, cx - d);
        minY = Math.min(minY, cy - d);
        maxX = Math.max(maxX, cx + d);
        maxY = Math.max(maxY, cy + d);
      } else if (s.type === 'input-output') {
        const skewOffset = Math.abs(Math.tan(20 * Math.PI / 180) * h / 2);
        minX = Math.min(minX, left - skewOffset);
        minY = Math.min(minY, top);
        maxX = Math.max(maxX, left + w + skewOffset);
        maxY = Math.max(maxY, top + h);
      } else {
        minX = Math.min(minX, left);
        minY = Math.min(minY, top);
        maxX = Math.max(maxX, left + w);
        maxY = Math.max(maxY, top + h);
      }
    });

    if (titleDisplay && titleDisplay.style.display !== 'none' && titleDisplay.textContent.trim()) {
      const tLeft = titleDisplay.offsetLeft - titleDisplay.offsetWidth / 2;
      const tTop = titleDisplay.offsetTop;
      minX = Math.min(minX, tLeft);
      minY = Math.min(minY, tTop);
      maxX = Math.max(maxX, tLeft + titleDisplay.offsetWidth);
      maxY = Math.max(maxY, tTop + titleDisplay.offsetHeight);
    }

    // Include arrow routes (manual waypoints, smart detours, bypass loops) so
    // they are never clipped when fitting or exporting. The merge context is
    // built once here rather than per connection to keep this O(n) on big
    // diagrams.
    if (core?.expandBoundsWithPoints) {
      let box = { minX, minY, maxX, maxY };
      const mergeContext = buildMergeContext();
      state.connections.forEach((conn) => {
        box = core.expandBoundsWithPoints(box, getConnectionPath(conn.id, mergeContext));
      });
      minX = box.minX; minY = box.minY; maxX = box.maxX; maxY = box.maxY;
    }

    return { minX, minY, maxX, maxY, empty: false };
  }

  function collectProjectData() {
    flushPendingRestore();
    const positionsById = {};
    state.shapes.forEach((shape) => {
      const el = document.getElementById(shape.id);
      positionsById[shape.id] = {
        left: el ? el.offsetLeft : 0,
        top: el ? el.offsetTop : 0,
      };
    });

    if (core?.serializeProject) {
      return core.serializeProject(state, positionsById);
    }

    return {
      version: 2,
      diagramTitle: state.diagramTitle,
      shapeCounter: state.shapeCounter,
      lastShapeType: state.lastShapeType,
      baseColors: { ...state.baseColors },
      shapes: state.shapes.map((shape) => ({ ...shape, ...positionsById[shape.id] })),
      connections: state.connections.map((conn) => ({ ...conn, label: conn.label ?? null })),
    };
  }

  function collectSvgExportData() {
    const project = collectProjectData();
    const mergeContext = buildMergeContext();
    return {
      diagramTitle: project.diagramTitle,
      shapes: project.shapes.map(shape => {
        const el = document.getElementById(shape.id);
        // Рядки з екрана, крім скорочених «…»: такий текст експорт переносить сам і повністю.
        const shown = el?.querySelector('.content')?.textContent || '';
        const lines = shown.endsWith('…') ? null : shown.split('\n');
        return { ...shape, level: mindMap.levelOf(shape.id), lines, width: el?.offsetWidth || 0, height: el?.offsetHeight || 0 };
      }),
      connections: state.connections.map(conn => {
        const labelText = document.querySelector(`#label-${conn.id} text`);
        const merge = mergeContext[conn.id];
        return {
          ...conn,
          color: conn.type === 'branch' ? state.shapes.find(shape => shape.id === conn.to)?.color : null,
          points: getConnectionPath(conn.id, mergeContext),
          arrow: conn.type !== 'line' && !(merge?.isMerged && !merge.isPrimary),
          labelPoint: labelText ? { x: Number(labelText.getAttribute('x')), y: Number(labelText.getAttribute('y')) } : null,
        };
      })
    };
  }

  function exportSvg() {
    if (!svgExporter?.download) {
      showMessageModal('SVG-експортер не завантажився.');
      return;
    }
    if (!state.shapes.length) {
      showMessageModal('Спочатку додайте хоча б один блок.');
      return;
    }
    try {
      svgExporter.download(collectSvgExportData(), sanitizeFilename(state.diagramTitle || 'блок-схема'));
      flashSavedBadge();
    } catch (error) {
      console.error(error);
      showMessageModal('Не вдалося експортувати SVG.');
    }
  }

  const projectBridge = projectIo?.createProjectBridge?.({
    core,
    state,
    projectFileInput,
    svgExporter,
    saveTitleModal,
    saveTitleInput,
    saveWithTitleBtn,
    saveWithoutTitleBtn,
    closeSaveTitleBtn,
    titleInput,
    saveButton,
    newProjectButton,
    saveProjectButton,
    openProjectButton,
    clearButton,
    collectProjectData,
    collectExportData: collectSvgExportData,
    saveSnapshot,
    restoreSnapshot,
    setDirty,
    isDirty,
    flashSavedBadge,
    showMessageModal,
    sanitizeFilename,
    openModal,
    closeModal,
    renderTitle,
  });

  const downloadProjectJson = projectBridge?.downloadProjectJson || function noopDownloadProjectJson() {};
  const saveProjectAs = projectBridge?.saveProjectAs || (() => {});
  const getImportErrorMessage = projectBridge?.getImportErrorMessage || function defaultGetImportErrorMessage() {
    return 'Не вдалося відкрити проєкт. Перевірте файл .artflow.';
  };
  const importProjectData = projectBridge?.importProjectData || function noopImportProjectData() {};
  const openProjectFilePicker = projectBridge?.openProjectFilePicker || function fallbackOpenProjectFilePicker() {
    if (window.OfficeShell?.openFilePicker?.(projectFileInput)) return;
    projectFileInput.value = '';
    projectFileInput.click();
  };
  const runOfficeCommand = projectBridge?.runOfficeCommand || function fallbackRunOfficeCommand(command) {
    return window.OfficeShell?.runCommand?.(command) || false;
  };
  const registerShellCommands = projectBridge?.registerShellCommands || function fallbackRegisterShellCommands(commandMap) {
    return window.OfficeShell?.registerCommands?.('flowcharts', commandMap) ||
      window.OfficeUI?.registerCommands?.(commandMap, { source: 'flowcharts' });
  };
  projectBridge?.bindProjectControls?.();

  // Стартовий документ (E2): JSON-проєкт із прекешу проходить ті самі межі й parseProject, що й файл
  // користувача, і замінює схему одним кроком undo. Непорожню схему спершу підтверджуємо.
  function openStarter() {
    const open = async () => {
      let text;
      try {
        const file = await window.OfficeShell.loadStarterFile('starters/chy-braty-parasolku.json', 'Чи брати парасольку.artflow', 'application/json');
        text = await file.text();
      } catch {
        showMessageModal('Не вдалося відкрити приклад. Перевірте мережу або дочекайтеся статусу «Працює офлайн».');
        return;
      }
      try {
        importProjectData(text);
        fitDiagram();
      } catch (error) {
        console.error(error);
        showMessageModal(getImportErrorMessage(error));
      }
    };
    if (state.shapes.length) showConfirmModal('Відкрити приклад «Чи брати парасольку?»? Поточну схему буде замінено (Ctrl+Z поверне її).', open, 'Відкрити приклад');
    else open();
  }

  // ================= VALIDATION =================
  const validationApi = window.FlowchartsValidation || {};
  const validation = validationApi.createValidationController?.({
    core,
    panel: validationPanel,
    listEl: validationList,
    summaryEl: validationSummary,
    closeButton: validationClose,
    getDiagram: () => ({ shapes: state.shapes, connections: state.connections }),
    focusShape,
    openPanel: () => { if (validationPanel) validationPanel.hidden = false; },
    closePanel: () => { if (validationPanel) validationPanel.hidden = true; },
  }) || {};
  validation.bind?.();
  const validateDiagram = validation.runValidation || (() => {});
  window.FlowchartsWalkthrough.createWalkthrough({
    state, core, canvas, canvasContainer, showMessageModal, focusShape, stopLinking: handles.stopLinking
  });

  function layoutPlan() {
    const boxes = state.shapes.map(shape => {
      const el = document.getElementById(shape.id);
      return { ...shape, left: el.offsetLeft, top: el.offsetTop, width: el.offsetWidth, height: el.offsetHeight };
    });
    return shapeArrangeApi.planLayout(boxes, state.connections);
  }

  function placeBlocks(moves) {
    for (const c of state.connections) {
      if (c.type !== 'branch') c.routeMode = 'smart';
    }
    for (const { id, left, top } of moves) {
      const el = document.getElementById(id);
      el.style.left = left + 'px';
      el.style.top = top + 'px';
    }
    scheduleRefresh();
  }

  function autoLayout() {
    flushPendingRestore();
    if (state.shapes.length < 2) return showMessageModal('Додайте принаймні два блоки.');
    const topics = state.shapes.filter(s => s.type === 'topic');
    if (topics.length && topics.length !== state.shapes.length) {
      return showMessageModal('Упорядковуйте карту знань і блок-схему в окремих документах.');
    }
    const moves = topics.length ? [] : layoutPlan();
    if (!topics.length && !moves.length) return showMessageModal('Блоки не вміщаються на полотні. Розділіть схему на частини.');
    const manual = state.connections.filter(c => c.isCustom);
    if (!topics.length && !manual.length && state.connections.every(c => c.routeMode === 'smart') && moves.every(({ id, left, top }) => {
      const el = document.getElementById(id);
      return el.offsetLeft === left && el.offsetTop === top;
    })) return fitDiagram();
    const apply = () => {
      saveSnapshot();
      clearConnectionSelection();
      for (const c of manual) {
        c.isCustom = false;
        c.waypoints = [];
      }
      if (topics.length) {
        if (!mindMap.settle()) return;
      } else placeBlocks(moves);
      fitDiagram();
    };
    if (manual.length) {
      showConfirmModal('Під час упорядкування ручні маршрути буде прокладено заново. Продовжити?', apply, 'Впорядкувати');
    } else apply();
  }

  // ================= TEMPLATES =================
  function replaceDiagram(data, fromMermaid = false) {
    const apply = () => {
      try {
        const parsed = core.parseProject(data);
        saveSnapshot();
        restoreSnapshot(parsed);
        flushPendingRestore();
        if (fromMermaid) placeBlocks(layoutPlan());
        else mindMap.layout();
        window.OfficeShell?.fileOpened?.();
        setDirty(true);
        fitDiagram();
      } catch (error) {
        console.error(error);
        showMessageModal(getImportErrorMessage(error));
      }
    };
    const action = fromMermaid ? 'Побудувати схему' : 'Відкрити шаблон';
    if (state.shapes.length) showConfirmModal(action + '? Поточну схему буде замінено (Ctrl+Z поверне її).', apply, action);
    else apply();
  }

  const openMermaid = UI.bindMermaidDialog(collectProjectData, data => replaceDiagram(data, true));
  const templatesApi = window.FlowchartsTemplates || {};
  const templatesDataApi = window.FlowchartsTemplatesData || {};
  const templates = templatesApi.createTemplatesController?.({
    openStarter,
    templates: templatesDataApi.TEMPLATES || [],
    gridEl: templatesGrid,
    modal: templatesModal,
    closeButton: closeTemplatesBtn,
    openModal,
    closeModal,
    loadTemplate: replaceDiagram,
  }) || {};
  templates.bind?.();
  const openTemplates = templates.open || (() => {});

  fitButton?.addEventListener('click', fitDiagram);

  // ================= MENUS / HELP =================
  const menuActions = menuActionsApi.createMenuActionsController?.({
    UI,
    helpPanel,
    helpButton,
    helpClose,
    clearButton,
    openProjectButton,
    saveProjectButton,
    saveProjectAs,
    saveButton,
    snapToggleButton,
    runOfficeCommand,
    undo,
    redo,
    deleteSelected,
    setZoom,
    showMessageModal,
    validateDiagram,
    fitDiagram,
    openTemplates,
    exportSvg,
    autoLayout,
    openMermaid,
    selectAllShapes,
    arrangeSelected,
    openStarter,
    copyBlocks: copySelectedBlocks,
    cutBlocks: cutSelectedBlocks,
    pasteBlocks: pasteClipboardBlocks,
    duplicateBlocks: duplicateSelectedBlocks,
    runTopicAction: (action) => mindMap.run(action),
  }) || {};
  const toggleHelp = menuActions.toggleHelp || (() => {});
  const menuApi = menuActions.bind?.() || null;
  document.getElementById('check-structure').addEventListener('click', validateDiagram);
  document.querySelectorAll('.diagram-start [data-start]').forEach(button => {
    button.addEventListener('click', () => menuActions.dispatchMenuAction(button.dataset.start));
  });
  updateSnapButton();
  updateFloatingBarOffset();
  titleController.bindHeaderFocus?.();

  // ================= GLOBAL SHORTCUTS =================
  keyboardApi.createKeyboardShortcutsController?.({
    state,
    runOfficeCommand,
    undo,
    redo,
    downloadProjectJson,
    saveProjectAs,
    openProjectFilePicker,
    cycleSelectedConnectionRouteMode,
    snapToggleButton,
    // Контролер меню повертає UI.initMenus(...); локального closeMenus тут немає,
    // і посилання на нього кидало ReferenceError, обриваючи решту ініціалізації.
    closeMenus: menuApi?.closeMenus,
    helpPanel,
    toggleHelp,
    closeModal,
    textModal,
    connectionModal,
    saveTitleModal,
    deleteSelected,
    fitDiagram,
    closeValidationPanel: () => validation.close?.(),
    templatesModal,
    selectAllShapes,
    duplicateBlocks: duplicateSelectedBlocks,
  })?.bind?.();

  // ================= CLIPBOARD (copy / cut / paste / duplicate) =================
  // Внутрішній буфер лише в пам'яті: navigator.clipboard не потрібен. Блоки зберігаються за індексами,
  // тож вставка дає нові id; стрілки беруться лише ті, обидва кінці яких у наборі.
  const PASTE_OFFSET = 24;
  const CLIPBOARD_MAX_SHAPES = 500;
  let blockClipboard = null; // { shapes, connections, nextOffset }

  function buildClipboardData(shapeEls) {
    const records = shapeEls.map((el) => state.shapes.find((shape) => shape.id === el.id)).filter(Boolean);
    if (!records.length) return null;
    const known = records.map((shape) => shape.id);
    const shapes = records.map((shape) => {
      const el = document.getElementById(shape.id);
      return { type: shape.type, color: shape.color, textRaw: shape.textRaw, left: el ? el.offsetLeft : 0, top: el ? el.offsetTop : 0, parentId: mindMap.parentIdOf(shape.id) };
    });
    const connections = state.connections
      .filter((conn) => known.includes(conn.from) && known.includes(conn.to))
      .map((conn) => ({
        from: known.indexOf(conn.from),
        to: known.indexOf(conn.to),
        type: conn.type || null,
        routeMode: conn.routeMode || 'auto',
        label: conn.label ?? null,
        isCustom: !!conn.isCustom,
        waypoints: Array.isArray(conn.waypoints) ? conn.waypoints.map((point) => ({ x: point.x, y: point.y })) : [],
      }));
    return { shapes, connections, nextOffset: PASTE_OFFSET };
  }

  function clipboardSelection() {
    return state.selectedConnId ? [] : mindMap.expandBranches(getSelectedShapes());
  }

  function clipboardPlainText(data) {
    return (data?.shapes || []).map((shape) => String(shape.textRaw || '').replace(/\s*\n\s*/g, ' ').trim()).join('\n');
  }

  // parentFor(shape) — тема, до якої приєднати вставлену гілку; без неї гілка стає окремою картою.
  // returning — «Вирізати» й одразу «Вставити»: гілка тієї самої теми зберігає колір.
  function pasteBlocks(data, offset, parentFor, returning = false) {
    if (!data || !Array.isArray(data.shapes) || !data.shapes.length) return [];
    if (state.shapes.length + data.shapes.length > CLIPBOARD_MAX_SHAPES) {
      showMessageModal('Забагато блоків: вставка перевищила б ліміт схеми.');
      return [];
    }
    const ids = [];
    let counter = state.shapeCounter;
    data.shapes.forEach(() => {
      do { counter++; } while (document.getElementById(`shape-${counter}`) || state.shapes.some((s) => s.id === `shape-${counter}`));
      ids.push(`shape-${counter}`);
    });
    // Той самий розбір і обмеження (типи, кольори, довжини, координати), що й під час відкриття проєкту.
    let parsed;
    try {
      parsed = core.parseProject({
        shapes: data.shapes.map((shape, index) => ({
          id: ids[index],
          type: shape.type,
          color: shape.color,
          textRaw: shape.textRaw,
          left: Number(shape.left) + offset,
          top: Number(shape.top) + offset,
        })),
        connections: (data.connections || []).filter((c) => ids[c.from] && ids[c.to] && c.from !== c.to).map((conn) => ({
          id: `conn-${ids[conn.from]}-${ids[conn.to]}${conn.type ? `-${conn.type}` : ''}`,
          from: ids[conn.from],
          to: ids[conn.to],
          type: conn.type,
          routeMode: conn.routeMode,
          label: conn.label,
          isCustom: conn.isCustom,
          waypoints: (conn.waypoints || []).map((point) => ({ x: Number(point.x) + offset, y: Number(point.y) + offset })),
        })),
      });
    } catch (error) {
      showMessageModal('Не вдалося вставити блоки.');
      return [];
    }
    if (!parsed.shapes.length) return [];

    saveSnapshot();
    state.shapeCounter = counter;
    const created = parsed.shapes.map((shape) => createShape(shape.type, shape.color, shape.textRaw, shape.left, shape.top, shape.id)).filter(Boolean);
    parsed.connections.forEach((conn) => {
      const fromEl = document.getElementById(conn.from);
      const toEl = document.getElementById(conn.to);
      if (!fromEl || !toEl) return;
      connectShapes(fromEl, toEl, conn.type, undefined, true, conn.routeMode);
      const added = state.connections.find((item) => item.id === conn.id);
      if (!added) return;
      added.label = conn.label;
      added.isCustom = conn.isCustom;
      added.waypoints = conn.waypoints;
      updateConnection(added.id);
    });
    const tops = parsed.shapes
      .map((shape, index) => ({ id: shape.id, parentId: parentFor?.(data.shapes[index]), from: data.shapes[index].parentId }))
      .filter(({ id }) => mindMap.isTopic(id) && !mindMap.parentIdOf(id));
    mindMap.syncLevels();
    tops.filter(({ parentId }) => parentId && document.getElementById(parentId)).forEach(({ id, parentId, from }) => mindMap.attach(parentId, id, returning && from === parentId));
    const newIds = tops.map(({ id }) => id).filter((id) => !mindMap.parentIdOf(id));
    if (tops.length && !mindMap.settle(tops[0].id, { newIds })) return [];
    clearConnectionSelection(false);
    if (tops.length === 1 && created.every((el) => mindMap.isTopic(el.id))) mindMap.focusTopic(document.getElementById(tops[0].id));
    else selectShapes(created);
    scheduleRefresh();
    return created;
  }

  function copySelectedBlocks() {
    const data = buildClipboardData(clipboardSelection());
    if (!data) return null;
    blockClipboard = data;
    window.OfficeUI?.updateStatus?.(`Скопійовано блоків: ${data.shapes.length}.`, 'secondary');
    return data;
  }

  function cutSelectedBlocks() {
    const els = clipboardSelection();
    const data = copySelectedBlocks();
    if (!data) return null;
    blockClipboard.nextOffset = 0; // вставка після «Вирізати» повертає блоки на місце
    // Без підтвердження: блоки лишаються в буфері, а один Ctrl+Z повертає їх.
    shapeDeletion.performShapesDeletion(els);
    return data;
  }

  function pasteClipboardBlocks() {
    if (!blockClipboard) return [];
    const offset = blockClipboard.nextOffset;
    const selected = getSelectedShapes();
    const targetId = selected.length === 1 && mindMap.isTopic(selected[0].id) ? selected[0].id : null;
    const created = pasteBlocks(blockClipboard, offset, () => targetId, offset === 0);
    if (created.length) blockClipboard.nextOffset = offset + PASTE_OFFSET;
    return created;
  }

  function duplicateSelectedBlocks() {
    const data = buildClipboardData(clipboardSelection());
    return data ? pasteBlocks(data, PASTE_OFFSET, (shape) => shape.parentId) : [];
  }

  function clipboardEventBlocked(event) {
    const active = document.activeElement;
    if (active && /^(input|textarea|select)$/i.test(active.tagName || '')) return true;
    if (active?.isContentEditable) return true;
    if (document.querySelector('.modal.active')) return true;
    const target = event.target instanceof Element ? event.target : null;
    if (target?.closest('input, textarea, select, [contenteditable="true"]')) return true;
    // Виділений мишею текст (панель перевірки, довідка) копіюється звичайним способом браузера.
    const selection = window.getSelection?.();
    return !!selection && !selection.isCollapsed && selection.toString().trim() !== '';
  }

  function writeClipboardText(event, data) {
    if (!event.clipboardData) return;
    event.clipboardData.setData('text/plain', clipboardPlainText(data));
    event.preventDefault();
  }

  document.addEventListener('copy', (event) => {
    if (clipboardEventBlocked(event)) return;
    const data = copySelectedBlocks();
    if (data) writeClipboardText(event, data);
  });
  document.addEventListener('cut', (event) => {
    if (clipboardEventBlocked(event)) return;
    const data = cutSelectedBlocks();
    if (data) writeClipboardText(event, data);
  });
  document.addEventListener('paste', (event) => {
    if (clipboardEventBlocked(event) || !blockClipboard) return;
    event.preventDefault();
    pasteClipboardBlocks();
  });

  // ================= CONTEXT MENU =================
  // Ті самі дії, що в головному меню, на панелі вибору й гарячих клавішах: нової логіки редагування тут немає.
  window.OfficeUI?.bindContextMenu?.({
    surface: canvasContainer,
    menu: 'diagramContextMenu',
    resolve(event) {
      const active = document.activeElement;
      if (active && canvas.contains(active) && /^(input|textarea|select)$/i.test(active.tagName || '')) return null;
      if (active?.isContentEditable) return null;
      const target = event.target instanceof Element ? event.target : null;
      const shapeEl = target?.closest('.shape');
      if (shapeEl && canvas.contains(shapeEl)) {
        if (!getSelectedShapes().includes(shapeEl)) selectShape(shapeEl);
        else if (state.selectedConnId) clearConnectionSelection();
        return { kind: 'shape' };
      }
      const connId = target?.closest('.conn-hit')?.dataset.connId;
      if (connId) {
        if (state.selectedConnId !== connId) selectConnection(connId);
        return { kind: 'connection' };
      }
      if (event.button === 2 && !isOnBackground(target)) return null;
      deselectAll(false);
      clearConnectionSelection();
      return { kind: 'canvas' };
    },
    anchor() {
      const el = state.selectedShape;
      const rect = (el || canvasContainer).getBoundingClientRect();
      return { x: rect.left + Math.min(rect.width / 2, 160), y: rect.top + Math.min(rect.height / 2, 120) };
    },
    prepare(menu, context) {
      const count = getSelectedShapes().length;
      const visible = {
        'edit-text': context.kind === 'shape' && count === 1,
        'toggle-connection-type': context.kind === 'connection',
        'reverse-connection': context.kind === 'connection' && !reverseBtn.hidden,
        'edit-label': context.kind === 'connection',
        route: context.kind === 'connection',
        cut: context.kind === 'shape',
        copy: context.kind === 'shape',
        duplicate: context.kind === 'shape',
        paste: context.kind === 'canvas',
        delete: context.kind !== 'canvas',
        'select-all': context.kind === 'canvas',
        fit: context.kind === 'canvas',
      };
      const onTopic = context.kind === 'shape' && count === 1 && mindMap.isTopic(state.selectedShape?.id);
      ['topic-child', 'topic-sibling', 'topic-up', 'topic-down'].forEach((action) => { visible[action] = onTopic; });
      menu.querySelectorAll('[data-context-action]').forEach((item) => {
        const action = item.dataset.contextAction;
        if (action === 'toggle-connection-type' && context.kind === 'connection') {
          item.firstElementChild.replaceChildren(toggleTypeBtn.firstElementChild.cloneNode(true), ' ' + toggleTypeBtn.textContent.trim());
        }
        item.hidden = action in visible ? !visible[action] : !(context.kind === 'shape' && count >= 2);
      });
      const pasteItem = menu.querySelector('[data-context-action="paste"]');
      if (pasteItem) pasteItem.disabled = !blockClipboard;
    },
    onAction(action) {
      switch (action) {
        case 'cut':
          cutSelectedBlocks();
          break;
        case 'copy':
          copySelectedBlocks();
          break;
        case 'paste':
          pasteClipboardBlocks();
          break;
        case 'duplicate':
          duplicateSelectedBlocks();
          break;
        case 'edit-text':
          if (state.selectedShape) openTextModal(state.selectedShape);
          break;
        case 'toggle-connection-type':
          changeConnection();
          break;
        case 'reverse-connection':
          changeConnection(true);
          break;
        case 'edit-label':
          toolbarLabelBtn?.click();
          break;
        case 'route':
          cycleSelectedConnectionRouteMode();
          break;
        case 'delete':
          deleteSelected();
          break;
        case 'select-all':
          selectAllShapes();
          break;
        case 'fit':
          fitDiagram();
          break;
        default:
          if (action?.startsWith('topic-')) mindMap.run(action);
          if (action?.startsWith('align-') || action?.startsWith('distribute-')) menuActions.dispatchMenuAction?.(action);
      }
    },
  });

  // ================= REFRESH LAYOUT =================
  function refreshAll() {
    state._refreshRaf = 0;
    state.connections.forEach(c => updateConnection(c.id));
    updateAllHandleGroups();
    refreshWaypointHandles();
    scheduleTitleUpdate();
  }
  function scheduleRefresh() {
    if (state._refreshRaf) return;
    state._refreshRaf = requestAnimationFrame(refreshAll);
  }
  window.addEventListener('resize', () => {
    updateFloatingBarOffset();
    scheduleRefresh();
  });

  // ================= INIT UI =================
  syncColorPickerToCurrent(state.currentColor);
  renderTitle();
  setDirty(false);
  window.addEventListener('beforeunload', persistAutosave);
  window.OfficeShell?.warnUnsaved?.(isDirty);
  registerShellCommands({
    new: () => clearButton?.click(),
    open: openProjectFilePicker,
    save: downloadProjectJson,
    undo: undo,
    redo: redo
  });
  restoreAutosave();

};
