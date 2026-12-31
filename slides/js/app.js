import { DEFAULT_SHAPE_STYLE, DEFAULT_TEXT_STYLE, FONT_FAMILIES, FONT_SIZES, LAYOUTS, LAYOUT_KEYS, LIMITS, LINE_SHAPE_TYPES, STAGE_HEIGHT, STAGE_WIDTH, TEXT_SHAPE_TYPES, THEMES, THEME_KEYS, TRANSITION_DURATIONS, TRANSITION_LABELS, TRANSITION_TYPES } from './constants.js';
import { bindBrowserPrint, printPresentation, createSlideSnapshot, createThumbSnapshot, setSnapshotElementHidden } from './export.js';
import { preparePptxExport, writePptxPresentation } from './pptx-export.js';
import { captureState, commitState, pushHistory, redo, resetHistory, undo } from './history.js';
import {
  closeModal as closeModalUi,
  showConfirmModal as showConfirmModalUi,
  showInfoModal as showInfoModalUi,
  showModal as showModalUi
} from './modal-ui.js';
import { alignSelectionUnits, createSelectionUnits, distributeSelectionUnits, groupElements, remapActionTargets, remapGroupIds, ungroupElements } from './object-commands.js';
import { normalizeAction, normalizeElement, normalizeLink, normalizePresentation, normalizeSlideActions, parsePresentationText, savePresentationFile } from './project.js';
import { buildAnimationTimeline, hiddenAtStep, playEffects } from './animations.js';
import { createAnimationForm } from './animation-dialog.js';
import { createPresentTools } from './present-tools.js';
import { createFindDialog } from './find-dialog.js';
import { applyLayoutToSlide, applyThemeToPresentation, getTheme } from './presentation-design.js';
import { activeScript, applyImageCropToNode, getActiveTextEditor, renderStage as renderStageView, syncSelectionUi as syncStageSelectionUi, toggleEditorScript } from './stage-renderer.js';
import { hasWholeScript, setWholeScript } from './text-scripts.js';
import { renderSlideList as renderSlideListView, renderSlideThumbnail as renderSlideThumbnailView } from './slide-list.js';
import {
  bindStage as bindStageInteractions,
  elementBounds,
  getStagePoint,
  normalizeZIndexes,
  onElementPointerDown as handleElementPointerDown,
  onHandlePointerDown as handleHandlePointerDown,
  onRotateHandlePointerDown as handleRotateHandlePointerDown,
  onStageBackgroundPointerDown as handleStageBackgroundPointerDown,
  onStagePointerMove as handleStagePointerMove,
  onStagePointerUp as handleStagePointerUp
} from './stage-interactions.js';
import { state, applyPresentationData, getCurrentSlide, getCurrentSlideIndex, getSelectedElement, getSelectedElements, isSelected, serializePresentation } from './state.js';
import { clearDraft, loadDraft, saveDraft, startNewDraft } from './storage.js';
import { createChartController } from './chart-controller.js';
import { createTableController } from './table-controller.js';
import { createBasicSlideElements, createDefaultPresentation, createImageElement, createShapeElement, createSlide, createTemplateDefinition, createTextElement } from './templates.js';
import { $, $$, clamp, createNode, debounce, deepClone, readFileAsDataURL, readFileAsText, uid } from './utils.js';

window.SlidesApp = window.SlidesApp || {};

const dom = {};
const elementDomMap = new Map();

let colorAnchorButton = null;
let pendingImageOperation = { mode: 'insert', elementId: null, alt: '' };
let notesEditSession = false;
let presentNotesVisible = false;
let presenterModeActive = false;
let presentationStartedAt = 0;
let presentationTimerId = 0;
let pptxExportInProgress = false;

// Масштаб полотна — лише вигляд (координати моделі лишаються логічними 960×540).
// `autoFitZoom` тримає слайд вписаним у вікно, доки користувач не задасть масштаб вручну.
let stageZoom = 1;
let autoFitZoom = true;
let autosaveGeneration = 0;
const ZOOM_MIN = 0.25;
const ZOOM_MAX = 3;
const ZOOM_STEP = 0.1;
// Поки true — запізніле читання чернетки з IndexedDB ще може відновити її.
// Скидається, щойно користувач створив/відкрив документ або почав редагувати,
// щоб async-hydration не перезаписала нову чи відкриту презентацію.
let draftHydrationActive = true;

function cancelDraftHydration() {
  draftHydrationActive = false;
}

// Автозбереження оновлює лише браузерну ЧЕРНЕТКУ — це не збереження файла.
// Тому воно не чіпає `unsavedChanges` і бейдж збереження файла: незбережені
// зміни лишаються незбереженими, доки користувач не завантажить файл.
const autosave = debounce(generation => {
  const time = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  saveDraft(serializePresentation())
    .then(() => {
      if (generation === autosaveGeneration) setStatusRight(`Чернетку збережено • ${time}`);
    })
    .catch(() => {
      if (generation === autosaveGeneration) setStatusRight('Чернетку не збережено: бракує локального місця');
    });
}, 260);

const tableController = createTableController({
  elementDomMap,
  findElementById,
  markDirty,
  pushHistory,
  renderCurrentSlideWorkspace,
  renderSlideList,
  renderSlideThumbnail: slideId => renderSlideThumbnailView(dom.slideList, slideId),
  setStatusRight,
  showConfirmModal,
  showInfoModal,
  showModal
});
const chartController = createChartController({
  elementDomMap,
  markDirty,
  pushHistory,
  renderCurrentSlideWorkspace,
  showInfoModal,
  showModal
});

const findDialog = createFindDialog({
  getSlides: () => state.slides,
  getCurrentSlideId: () => state.currentSlideId,
  showMatch: showFindMatch,
  pushHistory,
  onReplaced({ replaced }) {
    notesEditSession = false;
    renderWorkspace();
    markDirty(replaced === 1 ? 'Текст замінено' : `Замінено збігів: ${replaced}`);
  }
});

function showFindMatch(match) {
  if (match.slideId !== state.currentSlideId) {
    state.currentSlideId = match.slideId;
    state.cropElementId = null;
    state.selectedElementIds = [];
    renderWorkspace();
  }
  selectElement(match.elementId);
  if (match.target !== 'notes') return;
  if (dom.notesPanel.classList.contains('hidden')) {
    dom.notesPanel.classList.remove('hidden');
    dom.notesToggleItem?.classList.add('snap-on');
    if (autoFitZoom) fitStageToWorkspace();
  }
  renderNotes();
}

function openFindDialog(mode) {
  // Поверх іншого вікна пошук не відкриваємо: два модальні вікна сперечалися б за фокус.
  if (!findDialog.isOpen() && document.querySelector('.modal-overlay.active, .office-storage-confirm.active')) return;
  closeMenus();
  closeColorPopover();
  findDialog.open(mode);
}

function invalidateAutosave({ cancelPending = false } = {}) {
  autosaveGeneration += 1;
  if (cancelPending) autosave.cancel();
}

let statusFreshTimer = 0;

function setStatusRight(text) {
  dom.statusRight.textContent = text;
  // На низькому екрані місця для рядка стану немає: повідомлення лише спливає.
  dom.statusRight.classList.add('fresh');
  clearTimeout(statusFreshTimer);
  statusFreshTimer = setTimeout(() => dom.statusRight.classList.remove('fresh'), 4000);
}

function updateDirtyUi() {
  dom.dirtyDot.style.display = state.unsavedChanges ? 'inline-block' : 'none';
  window.OfficeUI?.setSaveState(state.unsavedChanges);
}

function markDirty(statusText = 'Є незбережені зміни') {
  cancelDraftHydration();
  state.unsavedChanges = true;
  updateDirtyUi();
  setStatusRight(statusText);
  autosaveGeneration += 1;
  autosave(autosaveGeneration);
}

function applyZoom() {
  // Змінна успадковується від sizer до .stage (transform) — встановлюємо один раз.
  dom.stageSizer?.style.setProperty('--stage-zoom', String(stageZoom));
  if (dom.zoomLevel) dom.zoomLevel.textContent = `${Math.round(stageZoom * 100)}%`;
  window.OfficeUI?.syncZoom();
}

function setZoom(value, { auto = false } = {}) {
  stageZoom = clamp(value, ZOOM_MIN, ZOOM_MAX);
  autoFitZoom = auto;
  applyZoom();
}

function zoomIn() { setZoom(stageZoom + ZOOM_STEP); }
function zoomOut() { setZoom(stageZoom - ZOOM_STEP); }
function zoomTo100() { setZoom(1); }

function updateSnapUi() {
  dom.snapToggleItem?.classList.toggle('snap-on', state.snapToGrid);
}

function toggleSnapToGrid() {
  state.snapToGrid = !state.snapToGrid;
  updateSnapUi();
  setStatusRight(state.snapToGrid ? 'Прив’язку до сітки увімкнено' : 'Прив’язку до сітки вимкнено');
}

// Вписує слайд у робочу область, не збільшуючи понад 100%.
function fitStageToWorkspace() {
  const ws = dom.workspace;
  if (!ws || !ws.clientWidth) { setZoom(1, { auto: true }); return; }
  // На низькому екрані (телефон горизонтально) кожен піксель поля — менший слайд.
  const margin = window.matchMedia('(max-height: 420px) and (min-width: 480px)').matches ? 16 : 48;
  const availW = ws.clientWidth - margin;
  const availH = ws.clientHeight - margin;
  const fit = Math.min(availW / STAGE_WIDTH, availH / STAGE_HEIGHT);
  setZoom(clamp(fit, ZOOM_MIN, 1), { auto: true });
}

function initDom() {
  dom.fileName = $('#fileName');
  dom.dirtyDot = $('#dirtyDot');
  dom.projectFileInput = $('#projectFileInput');
  dom.pptxFileInput = $('#pptxFileInput');
  dom.imageFileInput = $('#imageFileInput');
  dom.stage = $('#stage');
  dom.stageSizer = $('#stageSizer');
  dom.zoomLevel = $('#zoomLevel');
  dom.snapToggleItem = $('#snapToggleItem');
  dom.contextMenu = $('#contextMenu');
  dom.slideList = $('#slideList');
  dom.workspace = $('#workspace');
  dom.statusLeft = $('#statusLeft');
  dom.statusRight = $('#statusRight');
  dom.fontSizeSelect = $('#fontSizeSelect');
  dom.fontFamilySelect = $('#fontFamilySelect');
  dom.lineHeightSelect = $('#lineHeightSelect');
  dom.imageToolGroup = $('#imageToolGroup');
  dom.imageToolSep = $('#imageToolSep');
  dom.imageOpacityInput = $('#imageOpacityInput');
  dom.alignToolGroup = $('#alignToolGroup');
  dom.alignToolSep = $('#alignToolSep');
  dom.colorPanelBtn = $('#colorPanelBtn');
  dom.modalOverlay = $('#modalOverlay');
  dom.modalIcon = $('#modalIcon');
  dom.modalTitle = $('#modalTitle');
  dom.modalText = $('#modalText');
  dom.modalBody = $('#modalBody');
  dom.modalCancel = $('#modalCancel');
  dom.modalConfirm = $('#modalConfirm');
  dom.colorPopover = $('#colorPopover');
  dom.colorPalette = $('#colorPalette');
  dom.colorPopoverHint = $('#colorPopoverHint');
  dom.colorModeButtons = $('#colorModeButtons');
  dom.customColorInput = $('#customColorInput');
  dom.presentOverlay = $('#presentOverlay');
  dom.presentStageWrap = $('#presentStageWrap');
  dom.presentClose = $('#presentClose');
  dom.presentPrev = $('#presentPrev');
  dom.presentNext = $('#presentNext');
  dom.presentNotes = $('#presentNotes');
  dom.presenterPanel = $('#presenterPanel');
  dom.presenterNotes = $('#presenterNotes');
  dom.presentNextPreview = $('#presentNextPreview');
  dom.presentTimer = $('#presentTimer');
  dom.presentSlideCounter = $('#presentSlideCounter');
  dom.presentModeToggle = $('#presentModeToggle');
  dom.notesPanel = $('#notesPanel');
  dom.notesField = $('#notesField');
  dom.notesToggleItem = $('#notesToggleItem');
}

function initSlidesEditor() {
  initDom();
  bindBrowserPrint(() => ({ fileName: state.fileName, slides: state.slides }));
  registerOfficeCommands();
  renderColorPalette();
  renderTextControls();
  loadInitialState();
  bindMenus();
  bindToolbar();
  bindInputs();
  bindStage();
  bindContextMenu();
  bindPresentation();
  renderAll();
  applyZoom();
  updateSnapUi();
  // Вписуємо слайд після того, як робоча область отримала розміри.
  requestAnimationFrame(fitStageToWorkspace);
}

function registerOfficeCommands() {
  const commandMap = {
    new: () => confirmNewProject(),
    open: () => openProjectPicker(),
    save: () => saveProjectFile(),
    undo: () => handleUndo(),
    redo: () => handleRedo()
  };
  window.OfficeShell?.warnUnsaved?.(() => state.unsavedChanges);
  window.OfficeShell?.registerCommands?.('slides', commandMap) ||
    window.OfficeUI?.registerCommands?.(commandMap, { source: 'slides' });
}

function runOfficeCommand(command) {
  return window.OfficeShell?.runCommand?.(command) || false;
}

function openProjectPicker() {
  window.OfficeShell?.openFile?.(dom.projectFileInput) || dom.projectFileInput.click();
}

function openPptxPicker() {
  window.OfficeShell?.openFilePicker?.(dom.pptxFileInput) || dom.pptxFileInput.click();
}

function openImagePicker({ keepOperation = false } = {}) {
  if (!keepOperation) pendingImageOperation = { mode: 'insert', elementId: null, alt: '' };
  window.OfficeShell?.openFilePicker?.(dom.imageFileInput) || dom.imageFileInput.click();
}

function loadInitialState() {
  // Дефолт показуємо синхронно (щоб UI не блимав порожнім), а чернетку з
  // IndexedDB підвантажуємо асинхронно й заміщаємо нею, якщо вона є.
  applyPresentationData(createDefaultPresentation());
  resetHistory();
  state.unsavedChanges = false;
  updateDirtyUi();
  setStatusRight('Готово');
  hydrateFromDraft();
}

async function hydrateFromDraft() {
  let raw = null;
  try {
    raw = await loadDraft();
  } catch {
    draftHydrationActive = false;
    return;
  }
  // Скасовуємо, якщо користувач за цей час створив/відкрив документ чи почав
  // редагувати — інакше чернетка перезаписала б нову/відкриту презентацію.
  if (!draftHydrationActive || !raw || state.unsavedChanges) {
    draftHydrationActive = false;
    if (raw) {
      await startNewDraft();
      autosave(autosaveGeneration);
    }
    return;
  }
  // Старі чернетки проходять ту саму allowlist-нормалізацію зображень, що й файли.
  const saved = normalizePresentation(raw, { trusted: true });
  draftHydrationActive = false;
  if (!saved) return;
  applyPresentationData(saved);
  resetHistory();
  // Чернетка — ще не файл: до збереження закриття вкладки попереджає.
  state.unsavedChanges = true;
  updateDirtyUi();
  renderAll();
  setStatusRight('Відновлено чернетку');
}

function renderAll() {
  renderFileName();
  // Палітра залежить від теми — оновлюємо разом зі станом (undo/redo/open/import).
  renderColorPalette();
  renderWorkspace();
  findDialog.refresh();
}

function renderWorkspace() {
  renderStage();
  renderSlideList();
  renderToolbarState();
  renderStatus();
  renderNotes();
}

function renderNotes() {
  // Оновлюємо поле лише коли його значення РОЗХОДИТЬСЯ з моделлю (undo/redo/зміна
  // слайда), щоб не збивати курсор під час друку (тоді значення вже збігаються).
  const notes = getCurrentSlide()?.notes || '';
  if (dom.notesField.value !== notes) dom.notesField.value = notes;
}

function toggleNotesPanel() {
  const visible = dom.notesPanel.classList.toggle('hidden') === false;
  dom.notesToggleItem?.classList.toggle('snap-on', visible);
  // На низькому екрані нотатки стоять збоку й забирають у слайда ширину.
  if (autoFitZoom) fitStageToWorkspace();
  if (visible) { renderNotes(); dom.notesField.focus(); }
}

function renderCurrentSlideWorkspace() {
  renderStage();
  renderCurrentSlideThumbnail();
  renderToolbarState();
  renderStatus();
}

function renderFileName() {
  dom.fileName.textContent = state.fileName;
}

function renderStatus() {
  const index = getCurrentSlideIndex();
  const selectedCount = getSelectedElements().length;
  let suffix = '';
  if (selectedCount === 1) {
    const selected = getSelectedElement();
    if (selected) suffix = ` • Об’єкт: ${describeElement(selected)}`;
  } else if (selectedCount > 1) {
    suffix = ` • Вибрано об’єктів: ${selectedCount}`;
  }
  dom.statusLeft.textContent = `Слайд ${index + 1} з ${state.slides.length}${suffix}`;
}

function describeElement(element) {
  if (element.type === 'text') return 'текст';
  if (element.type === 'image') return 'зображення';
  if (element.type === 'table') return 'таблиця';
  if (element.type === 'chart') return 'діаграма';
  if (element.shape === 'circle') return 'коло';
  if (element.shape === 'triangle') return 'трикутник';
  if (element.shape === 'line') return 'лінія';
  if (element.shape === 'arrow') return 'стрілка';
  return 'прямокутник';
}

function renderTextControls() {
  dom.fontFamilySelect.replaceChildren();
  FONT_FAMILIES.forEach(font => {
    const option = document.createElement('option');
    option.value = font.key;
    option.textContent = font.label;
    dom.fontFamilySelect.appendChild(option);
  });
  // Інтервал — довільне число 0.8–3 (без datalist: на number-інпуті атрибут list
  // додає пікер, який обрізає центроване значення у вузькому полі тулбара).
}

function getActiveTheme() {
  return getTheme(state.theme);
}

function renderColorPalette() {
  dom.colorPalette.replaceChildren();
  getActiveTheme().palette.forEach(color => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'color-swatch';
    button.title = color.toUpperCase();
    button.style.background = color;
    if (color.toLowerCase() === '#ffffff') button.style.borderColor = '#cbd5e1';
    button.addEventListener('click', () => {
      applyColor(color);
      closeColorPopover();
    });
    dom.colorPalette.appendChild(button);
  });
}

// Зміна теми оновлює фон усіх слайдів і акцентну палітру; вміст елементів не
// чіпається. Один крок історії (theme серіалізується, тож undo/redo повертають).
function applyTheme(themeKey) {
  if (!THEME_KEYS.includes(themeKey) || themeKey === state.theme) return;
  pushHistory();
  applyThemeToPresentation(state, themeKey);
  renderColorPalette();
  renderStage();
  renderSlideList();
  markDirty('Тему змінено');
}

function showThemePicker() {
  const grid = createNode('div', { className: 'theme-grid' });
  THEMES.forEach(theme => {
    const active = theme.key === state.theme;
    const preview = createNode('span', { className: 'theme-preview' });
    preview.style.background = theme.background;
    theme.palette.slice(2, 8).forEach(color => {
      const dot = createNode('span', { className: 'theme-dot' });
      dot.style.background = color;
      preview.appendChild(dot);
    });
    const card = createNode('button', {
      className: `theme-card${active ? ' active' : ''}`,
      attributes: { type: 'button', 'aria-pressed': active },
      dataset: { theme: theme.key }
    }, preview, createNode('span', { className: 'theme-name', text: theme.name }));
    card.addEventListener('click', () => {
      applyTheme(card.dataset.theme);
      closeModal();
    });
    grid.appendChild(card);
  });
  showModal({
    title: 'Тема оформлення',
    text: 'Зміна теми оновлює фон усіх слайдів і палітру кольорів. Вміст слайдів не змінюється.',
    bodyNode: grid,
    confirmText: 'Закрити',
    showCancel: false
  });
}

// Застосування макета до ПОТОЧНОГО слайда — неруйнівне: реальний вміст лишається,
// порожні placeholder-и прибираються, а для слотів, які ще не «закриті» реальним
// вмістом того ж типу, додаються нові placeholder-и. Один крок історії.
function applyLayout(layoutKey) {
  if (!LAYOUT_KEYS.includes(layoutKey)) return;
  const slide = getCurrentSlide();
  if (!slide) return;
  pushHistory();
  applyLayoutToSlide(slide, layoutKey);
  // Макет прибирає порожні placeholder-и — разом із діями при кліку, що на них вказували.
  normalizeSlideActions(slide);
  state.selectedElementIds = [];
  state.cropElementId = null;
  renderCurrentSlideWorkspace();
  markDirty('Макет застосовано');
}

function showLayoutPicker() {
  const slide = getCurrentSlide();
  const grid = createNode('div', { className: 'layout-grid' });
  LAYOUTS.forEach(layout => {
    const preview = createNode('span', { className: 'layout-preview' });
    layout.slots.forEach(slot => {
      const type = slot.type === 'image' ? ' image' : (slot.type === 'title' ? ' title' : '');
      const slotNode = createNode('span', { className: `layout-slot${type}` });
      Object.assign(slotNode.style, {
        left: `${slot.x / STAGE_WIDTH * 100}%`,
        top: `${slot.y / STAGE_HEIGHT * 100}%`,
        width: `${slot.w / STAGE_WIDTH * 100}%`,
        height: `${slot.h / STAGE_HEIGHT * 100}%`
      });
      preview.appendChild(slotNode);
    });
    const active = !!slide && slide.layout === layout.key;
    const card = createNode('button', {
      className: `layout-card${active ? ' active' : ''}`,
      attributes: { type: 'button', 'aria-pressed': active },
      dataset: { layout: layout.key }
    }, preview, createNode('span', { className: 'layout-name', text: layout.name }));
    card.addEventListener('click', () => {
      applyLayout(card.dataset.layout);
      closeModal();
    });
    grid.appendChild(card);
  });
  showModal({
    title: 'Макет слайда',
    text: 'Застосовується до поточного слайда. Заповнений вміст зберігається. Поля, які ви не пересували, стають на місця нового макета.',
    bodyNode: grid,
    confirmText: 'Закрити',
    showCancel: false
  });
}

function applySlideTransition(type, duration, applyToAll = false) {
  if (!TRANSITION_TYPES.includes(type) || !TRANSITION_DURATIONS.includes(duration)) return;
  const targets = applyToAll ? state.slides : [getCurrentSlide()].filter(Boolean);
  if (!targets.length || targets.every(slide => slide.transition?.type === type && slide.transition?.duration === duration)) return;
  pushHistory();
  targets.forEach(slide => { slide.transition = { type, duration }; });
  markDirty(applyToAll ? 'Переходи застосовано до всіх слайдів' : 'Перехід слайда змінено');
}

function showSlideTransitionModal() {
  const transition = getCurrentSlide()?.transition || { type: 'none', duration: 'normal' };
  const typeField = createNode('select', { id: 'transitionType' },
    ...Object.entries(TRANSITION_LABELS).map(([value, text]) => createNode('option', { text, properties: { value } }))
  );
  const durationField = createNode('select', { id: 'transitionDuration' },
    createNode('option', { text: 'Швидко', properties: { value: 'fast' } }),
    createNode('option', { text: 'Звичайно', properties: { value: 'normal' } }),
    createNode('option', { text: 'Повільно', properties: { value: 'slow' } })
  );
  const applyAllField = createNode('input', { id: 'transitionApplyAll', attributes: { type: 'checkbox' } });
  const bodyNode = createNode('div', { className: 'transition-form' },
    createNode('label', {}, 'Ефект', typeField),
    createNode('label', {}, 'Швидкість', durationField),
    createNode('label', { className: 'transition-apply-all' }, applyAllField, ' Застосувати до всіх слайдів')
  );
  showModal({
    title: 'Перехід між слайдами',
    text: 'Перехід відтворюється лише під час показу. PDF, друк і вміст слайдів не змінюються.',
    bodyNode,
    confirmText: 'Застосувати',
    onMount: () => {
      $('#transitionType').value = transition.type;
      $('#transitionDuration').value = transition.duration;
    },
    onConfirm: () => applySlideTransition(
      $('#transitionType').value,
      $('#transitionDuration').value,
      $('#transitionApplyAll').checked
    )
  });
}

// Подвійний клік по image-placeholder відкриває діалог заповнення (елемент є
// image, тож працює через звичайний replace-флоу; заповнення знімає isPlaceholder).
function activateImagePlaceholder(elementId) {
  selectElement(elementId);
  promptImageReplace();
}

function setElementLink(elementId, link) {
  const element = findElementById(elementId);
  if (!element) return;
  // Нормалізуємо так само, як при імпорті (https-allowlist, ліміт довжини), щоб
  // runtime-значення збігалося зі збереженим/імпортованим.
  const next = link ? normalizeLink(link) : null;
  // Незмінне посилання не створює порожній крок Undo.
  if (JSON.stringify(element.link || null) === JSON.stringify(next)) return;
  pushHistory();
  element.link = next;
  // Посилання й дія при кліку взаємовиключні: посилання замінює дію.
  if (next && element.action) {
    element.action = null;
    normalizeSlideActions(getCurrentSlide());
  }
  renderStage();
  renderToolbarState();
  markDirty(next ? 'Посилання додано' : 'Посилання прибрано');
}

function showLinkError(message) {
  const box = $('#linkError');
  if (!box) return;
  box.textContent = message;
  box.classList.remove('hidden');
}

// Гіперпосилання на вибраному об'єкті: https-URL або перехід на слайд. Активне
// лише в режимі показу; у редакторі — бейдж. Безпека через normalizeLink при імпорті.
function showLinkModal() {
  const element = getSelectedElement();
  if (!element) {
    showInfoModal('Гіперпосилання', 'Виберіть об’єкт, щоб додати посилання.');
    return;
  }
  const link = element.link || null;
  const urlValue = link?.kind === 'url' ? link.href : '';
  const noneField = createNode('input', { attributes: { type: 'radio', name: 'linkKind' }, properties: { value: 'none', checked: !link } });
  const urlKindField = createNode('input', { attributes: { type: 'radio', name: 'linkKind' }, properties: { value: 'url', checked: link?.kind === 'url' } });
  const urlField = createNode('input', {
    id: 'linkUrlField',
    className: 'input-like',
    attributes: { type: 'text', placeholder: 'https://...' },
    properties: { value: urlValue }
  });
  const slideKindField = createNode('input', { attributes: { type: 'radio', name: 'linkKind' }, properties: { value: 'slide', checked: link?.kind === 'slide' } });
  const slideField = createNode('select', { id: 'linkSlideField', className: 'input-like' });
  state.slides.forEach((slide, index) => slideField.appendChild(createNode('option', {
    text: `Слайд ${index + 1}`,
    properties: { value: slide.id, selected: link?.kind === 'slide' && link.slideId === slide.id }
  })));
  const bodyNode = createNode('div', { className: 'form-stack' },
    createNode('label', { className: 'radio-row' }, noneField, ' Без посилання'),
    createNode('label', { className: 'radio-row' }, urlKindField, ' На сайт'),
    urlField,
    createNode('label', { className: 'radio-row' }, slideKindField, ' На слайд'),
    slideField,
    createNode('div', { id: 'linkError', className: 'form-error hidden', attributes: { role: 'alert' } })
  );
  showModal({
    title: 'Гіперпосилання',
    text: 'Посилання на сайт (https) або перехід на слайд. Працює в режимі показу.',
    bodyNode,
    confirmText: 'Зберегти',
    cancelText: 'Скасувати',
    onConfirm: () => {
      const kind = $$('input[name="linkKind"]').find(input => input.checked)?.value;
      if (kind === 'url') {
        const clean = normalizeLink({ kind: 'url', href: $('#linkUrlField').value });
        if (!clean) {
          showLinkError('Введіть коректне https-посилання (напр. https://example.com).');
          return false;
        }
        setElementLink(element.id, clean);
      } else if (kind === 'slide') {
        setElementLink(element.id, { kind: 'slide', slideId: $('#linkSlideField').value });
      } else {
        setElementLink(element.id, null);
      }
    }
  });
}

// Дія при кліку разом із прапорцем «прихований на початку показу» цілі — один крок
// Undo. Ціль має бути іншим об'єктом поточного слайда; дія замінює посилання.
function setElementAction(elementId, action, startHidden = false) {
  const slide = getCurrentSlide();
  const element = findElementById(elementId);
  if (!slide || !element) return;
  const next = action ? normalizeAction(action) : null;
  const target = next ? findElementById(next.targetId) : null;
  if (action && (!target || target === element)) return;
  const unchanged = JSON.stringify(element.action || null) === JSON.stringify(next)
    && (!next || (!element.link && !!target.startHidden === !!startHidden));
  if (unchanged) return;
  pushHistory();
  element.action = next;
  if (next) {
    element.link = null;
    target.startHidden = !!startHidden;
  }
  normalizeSlideActions(slide);
  renderStage();
  renderToolbarState();
  markDirty(next ? 'Дію при кліку налаштовано' : 'Дію при кліку прибрано');
}

function showActionError(message) {
  const box = $('#actionError');
  if (!box) return;
  box.textContent = message;
  box.classList.remove('hidden');
}

function describeElementContent(element) {
  const typeLabels = { text: 'Текст', image: 'Зображення', shape: 'Фігура', table: 'Таблиця', chart: 'Діаграма' };
  const text = element.type === 'text' || element.type === 'shape'
    ? (element.isPlaceholder ? '' : String(element.content || ''))
    : (element.alt || '');
  const snippet = text.replace(/\s+/g, ' ').trim().slice(0, 40);
  return `${typeLabels[element.type] || 'Об’єкт'}${snippet ? ` — ${snippet}` : ''}`;
}

function describeActionTarget(element, index) {
  return `${index + 1}. ${describeElementContent(element)}`;
}

// Порядок і ефекти всіх об'єктів слайда — один крок Undo. animations: ID об'єкта → список ефектів.
function setSlideAnimations(slide, animations) {
  const next = element => animations.get(element.id) || [];
  if (slide.elements.every(element => JSON.stringify(element.animations || []) === JSON.stringify(next(element)))) return;
  pushHistory();
  slide.elements.forEach(element => { element.animations = next(element); });
  normalizeSlideActions(slide);
  renderStage();
  renderToolbarState();
  markDirty(animations.size ? 'Анімацію налаштовано' : 'Анімацію прибрано');
}

function showAnimationModal() {
  const slide = getCurrentSlide();
  if (!slide?.elements.length) {
    showInfoModal('Анімація об’єктів', 'Додайте на слайд об’єкт, який потрібно анімувати в показі.');
    return;
  }
  const form = createAnimationForm(slide, getSelectedElements(), describeElementContent);
  showModal({
    title: 'Анімація об’єктів',
    text: 'Ефекти виконуються в показі в порядку списку. Один об’єкт може мати появу, виділення й вихід. На друк і PDF це не впливає.',
    bodyNode: form.node,
    confirmText: 'Застосувати',
    onConfirm: () => setSlideAnimations(slide, form.read())
  });
}

// Дія при кліку на вибраному об'єкті: у показі клік або Enter/Space показує, ховає
// чи перемикає інший об'єкт цього слайда. Декларативно (kind + ID цілі), без коду.
function showActionModal() {
  const element = getSelectedElement();
  if (!element) {
    showInfoModal('Дія при кліку', 'Виберіть об’єкт, який запускатиме дію в показі.');
    return;
  }
  const slide = getCurrentSlide();
  const candidates = slide.elements.filter(item => item.id !== element.id);
  if (!candidates.length) {
    showInfoModal('Дія при кліку', 'Додайте на слайд ще один об’єкт, який можна буде показати або сховати.');
    return;
  }
  const action = element.action || null;
  const kindRow = (value, label) => createNode('label', { className: 'radio-row' },
    createNode('input', { attributes: { type: 'radio', name: 'actionKind' }, properties: { value, checked: (action?.kind || 'none') === value } }),
    ` ${label}`);
  const targetField = createNode('select', { id: 'actionTargetField', className: 'input-like', attributes: { 'aria-label': 'Об’єкт, на який діє клік' } });
  slide.elements.forEach((item, index) => {
    if (item.id === element.id) return;
    targetField.appendChild(createNode('option', {
      text: describeActionTarget(item, index),
      properties: { value: item.id, selected: action?.targetId === item.id }
    }));
  });
  const currentTarget = candidates.find(item => item.id === action?.targetId);
  const startHiddenField = createNode('input', {
    id: 'actionStartHiddenField',
    attributes: { type: 'checkbox' },
    properties: { checked: currentTarget ? currentTarget.startHidden : true }
  });
  const bodyNode = createNode('div', { className: 'form-stack' },
    kindRow('none', 'Без дії'),
    kindRow('show', 'Показати об’єкт'),
    kindRow('hide', 'Сховати об’єкт'),
    kindRow('toggle', 'Показати або сховати (перемикач)'),
    targetField,
    createNode('label', { className: 'checkbox-row' }, startHiddenField, ' Приховати цей об’єкт на початку показу'),
    createNode('div', { id: 'actionError', className: 'form-error hidden', attributes: { role: 'alert' } })
  );
  const text = 'Працює лише в режимі показу: об’єкт з’являється чи зникає одразу, без анімації.';
  showModal({
    title: 'Дія при кліку',
    text: element.link ? `${text} Посилання на цьому об’єкті буде замінено дією.` : text,
    bodyNode,
    confirmText: 'Зберегти',
    cancelText: 'Скасувати',
    onConfirm: () => {
      const kind = $$('input[name="actionKind"]').find(input => input.checked)?.value || 'none';
      if (kind === 'none') {
        setElementAction(element.id, null);
        return;
      }
      const next = normalizeAction({ kind, targetId: $('#actionTargetField').value });
      if (!next || !candidates.some(item => item.id === next.targetId)) {
        showActionError('Виберіть інший об’єкт цього слайда.');
        return false;
      }
      setElementAction(element.id, next, $('#actionStartHiddenField').checked);
    }
  });
}

function renderSlideList() {
  renderSlideListView({
    host: dom.slideList,
    closeColorPopover,
    confirmDeleteSlide,
    duplicateSlide,
    markDirty,
    moveSlide,
    renderWorkspace,
    setStatusRight
  });
}

function renderSlideThumbnail(slideId = state.currentSlideId) {
  if (!renderSlideThumbnailView(dom.slideList, slideId)) renderSlideList();
}

function renderCurrentSlideThumbnail() {
  renderSlideThumbnail();
}

function renderStage() {
  // Вихід із режиму кадрування, якщо кадроване зображення зникло з ПОТОЧНОГО
  // слайда (зміна слайда, видалення, undo тощо) — інакше стан «воскресає» при
  // поверненні на слайд. Навігація/видалення міняють selectedElementIds напряму,
  // тож централізуємо очищення тут, де сходяться всі ці шляхи.
  if (state.cropElementId) {
    const slide = getCurrentSlide();
    const stillCroppable = slide?.elements.some(el => el.id === state.cropElementId && el.type === 'image');
    if (!stillCroppable) state.cropElementId = null;
  }
  tableController.normalizeSelection();
  renderStageView({
    elementDomMap,
    markDirty,
    onElementPointerDown,
    onHandlePointerDown,
    onRotateHandlePointerDown,
    onCropHandlePointerDown,
    onImagePlaceholderActivate: activateImagePlaceholder,
    onTableCellSelect: tableController.selectCell,
    onTableArrowNav: tableController.navigateCell,
    tableSelectionRange: tableController.getSelectionRange(),
    renderCurrentSlideThumbnail,
    scheduleTableThumbnail: tableController.scheduleThumbnail,
    selectElement,
    stage: dom.stage
  });
}

// Представник для текстового форматування у вибірці: головний, якщо він текст,
// інакше — перший вибраний текстовий блок. Тож формат доступний у змішаному
// мультивиборі незалежно від того, що вибрано останнім.
function getPrimaryTextElement() {
  const primary = getSelectedElement();
  if (primary && (primary.type === 'text' || (primary.type === 'shape' && TEXT_SHAPE_TYPES.includes(primary.shape)))) return primary;
  return getSelectedElements().find(element => element.type === 'text' || (element.type === 'shape' && TEXT_SHAPE_TYPES.includes(element.shape))) || null;
}

function renderToolbarState() {
  const textEl = getPrimaryTextElement();
  const primary = getSelectedElement();
  dom.fontSizeSelect.value = String(textEl?.style?.fontSize || primary?.style?.fontSize || FONT_SIZES[1]);
  dom.fontFamilySelect.value = textEl?.style?.fontFamily || DEFAULT_TEXT_STYLE.fontFamily;
  dom.lineHeightSelect.value = String(textEl?.style?.lineHeight || DEFAULT_TEXT_STYLE.lineHeight);
  $$('[data-action="bold"], [data-action="italic"], [data-action="underline"], [data-action="strike"], [data-action="align-left"], [data-action="align-center"], [data-action="align-right"], [data-action="align-justify"], [data-action="list-bullet"], [data-action="list-number"]').forEach(button => {
    button.classList.remove('active');
  });

  if (textEl) {
    if (textEl.style.bold) $$('[data-action="bold"]').forEach(btn => btn.classList.add('active'));
    if (textEl.style.italic) $$('[data-action="italic"]').forEach(btn => btn.classList.add('active'));
    if (textEl.style.underline) $$('[data-action="underline"]').forEach(btn => btn.classList.add('active'));
    if (textEl.style.strike) $$('[data-action="strike"]').forEach(btn => btn.classList.add('active'));
    $$(`[data-action="align-${textEl.style.align || 'left'}"]`).forEach(btn => btn.classList.add('active'));
    if (textEl.style.listType !== 'none') $$(`[data-action="list-${textEl.style.listType}"]`).forEach(btn => btn.classList.add('active'));
  }

  renderScriptState();

  // Група інструментів зображення видима лише коли у вибірці є зображення.
  const imageEl = getPrimaryImageElement();
  dom.imageToolGroup.classList.toggle('hidden', !imageEl);
  dom.imageToolSep.classList.toggle('hidden', !imageEl);
  $$('[data-action="image-fit-cover"], [data-action="image-fit-contain"]').forEach(btn => btn.classList.remove('active'));
  $$('[data-action="image-crop"]').forEach(btn => btn.classList.toggle('active', !!imageEl && state.cropElementId === imageEl.id));
  if (imageEl) {
    $$(`[data-action="image-fit-${imageEl.style.objectFit || 'cover'}"]`).forEach(btn => btn.classList.add('active'));
    // Підпис — «прозорість»: 0% = повністю видиме (opacity 1), 100% = невидиме (opacity 0).
    dom.imageOpacityInput.value = String(Math.round((1 - (imageEl.style.opacity ?? 1)) * 100));
  }

  // Вирівнювання/розподіл працюють за геометричними одиницями: група рахується
  // як одна. Для однієї групи лишаємо панель видимою тільки заради «Розгрупувати».
  const unitCount = selectionUnits().length;
  const hasGroup = getSelectedElements().some(element => element.groupId);
  const showAlignTools = unitCount >= 2 || hasGroup;
  dom.alignToolGroup.classList.toggle('hidden', !showAlignTools);
  dom.alignToolSep.classList.toggle('hidden', !showAlignTools);
  $$('[data-action="align-objects-left"], [data-action="align-objects-h-center"], [data-action="align-objects-right"], [data-action="align-objects-top"], [data-action="align-objects-v-middle"], [data-action="align-objects-bottom"]').forEach(btn => { btn.disabled = unitCount < 2; });
  $$('[data-action="distribute-h"], [data-action="distribute-v"]').forEach(btn => { btn.disabled = unitCount < 3; });
  $$('[data-action="group-objects"]').forEach(btn => { btn.disabled = unitCount < 2; });
  $$('[data-action="ungroup-objects"]').forEach(btn => { btn.disabled = !hasGroup; });
}

// Під час набору кнопки індексів показують стан біля каретки, інакше — чи весь текст об'єкта в індексі.
function renderScriptState() {
  const textEl = getPrimaryTextElement();
  const editing = getActiveTextEditor();
  const current = editing ? activeScript() : ['super', 'sub'].find(type => textEl && !textEl.isPlaceholder && hasWholeScript(textEl, type));
  $$('[data-action="superscript"]').forEach(btn => btn.classList.toggle('active', current === 'super'));
  $$('[data-action="subscript"]').forEach(btn => btn.classList.toggle('active', current === 'sub'));
}

function syncSelectionUi() {
  syncStageSelectionUi(elementDomMap);
}

function setSelection(ids) {
  const next = Array.from(new Set(ids));
  // Вихід із режиму кадрування, якщо кадроване зображення більше не у вибірці.
  const leftCrop = state.cropElementId && !next.includes(state.cropElementId);
  if (leftCrop) state.cropElementId = null;
  state.selectedElementIds = next;
  tableController.selectionChanged(next);
  if (leftCrop) renderStage();
  syncSelectionUi();
  renderToolbarState();
  renderStatus();
}

// Усі елементи в одній групі з даним (липкий вибір): клік по члену групи вибирає
// всю групу. Для негрупованого — лише сам елемент.
function groupMemberIds(id) {
  const slide = getCurrentSlide();
  const element = slide?.elements.find(item => item.id === id);
  if (!element || !element.groupId) return [id];
  return slide.elements.filter(item => item.groupId === element.groupId).map(item => item.id);
}

function selectElement(id, additive = false) {
  if (!id) {
    setSelection([]);
    return;
  }
  const members = groupMemberIds(id);
  if (additive) {
    const set = new Set(state.selectedElementIds);
    const allSelected = members.every(member => set.has(member));
    members.forEach(member => { if (allSelected) set.delete(member); else set.add(member); });
    setSelection([...set]);
  } else {
    setSelection(members);
  }
}

function groupSelected() {
  const targets = getSelectedElements();
  if (targets.length < 2) return;
  pushHistory();
  groupElements(targets);
  renderStage();
  renderToolbarState();
  markDirty('Згруповано');
}

function ungroupSelected() {
  const targets = getSelectedElements().filter(element => element.groupId);
  if (!targets.length) return;
  pushHistory();
  ungroupElements(targets);
  renderStage();
  renderToolbarState();
  markDirty('Розгруповано');
}

function clearSelection() {
  setSelection([]);
}

function selectAllElements() {
  const slide = getCurrentSlide();
  if (!slide || !slide.elements.length) return;
  setSelection(slide.elements.map(element => element.id));
  setStatusRight(`Вибрано об’єктів: ${slide.elements.length}`);
}

function getCurrentElements() {
  return getCurrentSlide()?.elements || [];
}

// Циклічний вибір об'єктів клавішею Tab (у візуальному порядку шарів).
function cycleObjectSelection(direction) {
  const slide = getCurrentSlide();
  if (!slide || !slide.elements.length) return;
  const ordered = [...slide.elements].sort((a, b) => (a.z || 0) - (b.z || 0));
  const primary = getSelectedElement();
  let index = primary ? ordered.findIndex(el => el.id === primary.id) : -1;
  index = index === -1 ? (direction > 0 ? 0 : ordered.length - 1) : (index + direction + ordered.length) % ordered.length;
  setSelection([ordered[index].id]);
  dom.workspace.focus();
}

// Клавіатурна навігація між слайдами; фокус лишається на активній мініатюрі.
function moveSlideFocus(direction) {
  const index = getCurrentSlideIndex();
  const next = clamp(index + direction, 0, state.slides.length - 1);
  if (next === index) return;
  state.currentSlideId = state.slides[next].id;
  state.selectedElementIds = [];
  closeColorPopover();
  renderWorkspace();
  setStatusRight('Слайд вибрано');
  $('.slide-card.active .slide-thumb-button')?.focus();
}

function onElementPointerDown(event, elementId) {
  handleElementPointerDown(event, elementId, { elementDomMap, findElementById, selectElement, isSelected, getSelectedElements, duplicateSelection: beginAltDragDuplicate, stage: dom.stage });
}

function onHandlePointerDown(event, elementId, handle) {
  handleHandlePointerDown(event, elementId, handle, { elementDomMap, findElementById, selectElement, stage: dom.stage });
}

function onRotateHandlePointerDown(event, elementId) {
  handleRotateHandlePointerDown(event, elementId, { elementDomMap, findElementById, selectElement, stage: dom.stage });
}

// Дублює виділення на місці (без зміщення) для Alt+drag; історію записує сам.
function beginAltDragDuplicate() {
  const targets = getSelectedElements();
  if (!targets.length) return false;
  pushHistory();
  const slide = getCurrentSlide();
  const copies = [];
  targets.forEach(el => {
    const copy = normalizeElement({ ...deepClone(el), id: null, z: slide.elements.length + 1 }, slide.elements.length, { trusted: true });
    slide.elements.push(copy);
    copies.push(copy);
  });
  remapGroupIds(copies);
  remapActionTargets(copies, targets.map(el => el.id));
  normalizeSlideActions(slide);
  state.selectedElementIds = copies.map(copy => copy.id);
  renderStage();
  return true;
}

function bindStage() {
  bindStageInteractions(dom.stage, { onStageBackgroundPointerDown, onStagePointerMove, onStagePointerUp });
}

function onStageBackgroundPointerDown(event) {
  handleStageBackgroundPointerDown(event, { stage: dom.stage, getSelectionIds: () => state.selectedElementIds });
}

function onStagePointerMove(event) {
  handleStagePointerMove(event, { elementDomMap, findElementById, stage: dom.stage });
}

function onStagePointerUp(event) {
  handleStagePointerUp(event, { elementDomMap, markDirty, renderCurrentSlideThumbnail, setSelection, getCurrentElements, stage: dom.stage });
}

function bindMenus() {
  $$('.menu-title').forEach(button => {
    button.addEventListener('click', event => {
      event.stopPropagation();
      toggleMenu(button.dataset.menu);
    });
  });

  $$('.menu-dropdown .menu-item').forEach(button => {
    button.addEventListener('click', () => {
      dispatchAction(button.dataset.action, button);
      closeMenus();
    });
  });

  document.addEventListener('pointerdown', event => {
    if (!event.target.closest('.menu-item-wrap')) closeMenus();
    if (!event.target.closest('.color-popover') && !event.target.closest('#colorPanelBtn')) closeColorPopover();
  });
}

function bindToolbar() {
  window.OfficeUI?.bindZoom({
    get: () => stageZoom * 100, set: percent => setZoom(percent / 100), pinchSurface: dom.workspace
  });
  $$('[data-action]').forEach(button => {
    if (button.closest('.menu-dropdown')) return;
    button.addEventListener('click', event => dispatchAction(button.dataset.action, event.currentTarget));
  });
  // Кнопки індексів не забирають фокус: виділені символи мають лишитися виділеними.
  $$('[data-action="superscript"], [data-action="subscript"]').forEach(button => {
    button.addEventListener('mousedown', event => event.preventDefault());
  });
  document.addEventListener('selectionchange', renderScriptState);
}

function bindContextMenu() {
  if (!window.OfficeUI?.bindContextMenu) return;
  const keyboardEvent = event => event.button !== 2 && event.pointerType !== 'touch' && event.pointerType !== 'pen';
  const runItem = action => {
    dispatchAction(action, null);
  };

  // Меню об'єкта на полотні. Мишею — об'єкт під курсором, з клавіатури
  // (клавіша меню, Shift+F10) — головний вибраний об'єкт.
  window.OfficeUI.bindContextMenu({
    surface: dom.workspace,
    menu: dom.contextMenu,
    resolve(event) {
      if (event.target.closest('.office-context-menu')) return null;
      if (keyboardEvent(event)) {
        return getSelectedElement() ? { kind: 'object' } : null;
      }
      const wrap = event.target.closest('.stage-element');
      if (!wrap) return null;
      if (wrap.dataset.id) makePrimary(wrap.dataset.id);
      const cell = event.target.closest('.slide-table-cell');
      if (cell && wrap.dataset.id) tableController.selectCell(wrap.dataset.id, Number(cell.dataset.row), Number(cell.dataset.col), event.shiftKey);
      return { kind: 'object' };
    },
    prepare(menu) {
      const element = getSelectedElement();
      const tableCellActive = tableController.isActiveForElement(element);
      $$('[data-context-kind]', menu).forEach(item => {
        const kind = item.dataset.contextKind;
        item.hidden =
          (kind === 'table-object' && element?.type !== 'table') ||
          (kind === 'table-cell' && !tableCellActive) ||
          (kind === 'chart' && element?.type !== 'chart') ||
          (kind === 'image' && element?.type !== 'image');
      });
    },
    anchor() {
      const element = getSelectedElement();
      const node = element ? elementDomMap.get(element.id) : null;
      const rect = (node || dom.stage).getBoundingClientRect();
      return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    },
    onAction: runItem
  });

  // Меню порожньої ділянки слайда (тло): знімає виділення об'єктів.
  window.OfficeUI.bindContextMenu({
    surface: dom.workspace,
    menu: $('#slideAreaMenu'),
    resolve(event) {
      if (event.target.closest('.office-context-menu')) return null;
      if (keyboardEvent(event)) return getSelectedElement() ? null : { kind: 'slide' };
      const onSlide = event.target === dom.workspace || event.target.closest('.stage-wrap');
      if (!onSlide || event.target.closest('.stage-element')) return null;
      clearSelection();
      return { kind: 'slide' };
    },
    prepare(menu) {
      const paste = menu.querySelector('[data-context-action="paste"]');
      if (paste) paste.disabled = !(Array.isArray(state.clipboard) ? state.clipboard.length : state.clipboard);
    },
    anchor() {
      const rect = dom.stage.getBoundingClientRect();
      return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    },
    onAction: runItem
  });

  // Меню мініатюри слайда у списку ліворуч.
  window.OfficeUI.bindContextMenu({
    surface: dom.slideList,
    menu: $('#slideListMenu'),
    resolve(event) {
      const card = event.target.closest('.slide-card');
      if (!card) return null;
      if (card.dataset.slideId !== state.currentSlideId) card.click();
      return { slideId: card.dataset.slideId };
    },
    prepare(menu) {
      const index = getCurrentSlideIndex();
      const up = menu.querySelector('[data-context-action="move-slide-up"]');
      const down = menu.querySelector('[data-context-action="move-slide-down"]');
      if (up) up.disabled = index <= 0;
      if (down) down.disabled = index >= state.slides.length - 1;
    },
    anchor(context) {
      const card = $$('.slide-card', dom.slideList).find(node => node.dataset.slideId === context?.slideId) || dom.slideList;
      const rect = card.getBoundingClientRect();
      return { x: rect.left + Math.min(rect.width / 2, 120), y: rect.top + Math.min(rect.height / 2, 60) };
    },
    onAction: runItem
  });
}

// Робить натиснутий елемент ГОЛОВНИМ (зберігаючи мультивибір), щоб per-object
// дії (зокрема edit-alt) працювали саме з ним.
function makePrimary(id) {
  if (!isSelected(id)) {
    selectElement(id, false);
  } else {
    setSelection([...state.selectedElementIds.filter(x => x !== id), id]);
  }
}

function bindInputs() {
  dom.fontSizeSelect.addEventListener('input', event => {
    const value = Math.round(Number(event.target.value));
    if (!event.target.value || !Number.isFinite(value) || value < 4 || value > 400) return;
    setSelectedTextStyle({ fontSize: value });
  });
  dom.fontSizeSelect.addEventListener('change', event => {
    const value = clamp(Math.round(Number(event.target.value)) || DEFAULT_TEXT_STYLE.fontSize, 4, 400);
    setSelectedTextStyle({ fontSize: value });
    event.target.value = String(value);
  });
  dom.fontFamilySelect.addEventListener('change', event => setSelectedTextStyle({ fontFamily: event.target.value }));
  dom.lineHeightSelect.addEventListener('change', event => {
    const value = clamp(Number(event.target.value) || DEFAULT_TEXT_STYLE.lineHeight, 0.8, 3);
    setSelectedTextStyle({ lineHeight: value });
    event.target.value = String(value);
  });
  dom.imageOpacityInput.addEventListener('change', event => {
    // Введений % — це прозорість; у модель пишемо opacity = 1 - прозорість.
    const percent = clamp(Math.round(Number(event.target.value)), 0, 100);
    setSelectedImageStyle({ opacity: 1 - percent / 100 });
    event.target.value = String(percent);
  });
  dom.projectFileInput.addEventListener('change', onProjectFileSelected);
  dom.pptxFileInput.addEventListener('change', onPptxFileSelected);
  dom.imageFileInput.addEventListener('change', onImageFileSelected);

  // Нотатки доповідача — редагування поточного слайда; історія коаліс­ується в
  // один крок на сесію редагування: на ПЕРШІЙ зміні фіксуємо пре-стан (модель ще
  // не оновлена), далі — без нових кроків. Undo/Redo завершують сесію.
  dom.notesField.addEventListener('input', () => {
    const slide = getCurrentSlide();
    if (!slide) return;
    if (!notesEditSession) { commitState(captureState()); notesEditSession = true; }
    const value = dom.notesField.value.slice(0, LIMITS.MAX_TEXT_LENGTH);
    if (value !== dom.notesField.value) dom.notesField.value = value;
    slide.notes = value;
    markDirty('Нотатки змінено');
  });
  dom.notesField.addEventListener('blur', () => { notesEditSession = false; });

  $('#closeColorPopover').addEventListener('click', closeColorPopover);
  $('#applyCustomColor').addEventListener('click', () => {
    applyColor(dom.customColorInput.value);
    closeColorPopover();
  });

  dom.fileName.addEventListener('click', beginRenameFile);
  dom.fileName.addEventListener('keydown', event => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      beginRenameFile();
    }
  });

  dom.modalOverlay.addEventListener('pointerdown', event => {
    if (event.target === dom.modalOverlay) closeModal();
  });

  document.addEventListener('keydown', handleKeyboardShortcuts);
  window.addEventListener('resize', () => {
    if (!dom.colorPopover.classList.contains('hidden')) positionColorPopover();
    if (autoFitZoom) fitStageToWorkspace();
    fitPresentationSlide();
  });

  // Ctrl+колесо — масштабування полотна.
  dom.workspace.addEventListener('wheel', event => {
    if (!(event.ctrlKey || event.metaKey)) return;
    event.preventDefault();
    setZoom(stageZoom + (event.deltaY < 0 ? ZOOM_STEP : -ZOOM_STEP));
  }, { passive: false });
}


function bindPresentation() {
  dom.presentClose.addEventListener('click', stopPresentation);
  dom.presentPrev.addEventListener('click', showPreviousPresentationSlide);
  dom.presentNext.addEventListener('click', showNextPresentationSlide);
  dom.presentModeToggle.addEventListener('click', togglePresenterMode);
  presentTools = createPresentTools({ overlay: dom.presentOverlay, wrap: dom.presentStageWrap });
  // Клік по об'єкту з посиланням у режимі показу: https — нова вкладка; слайд — перехід.
  // Клік по тригеру дії показує чи ховає інший об'єкт слайда (лише в DOM показу).
  dom.presentStageWrap.addEventListener('click', event => {
    if (presentTools.ownsClick()) return;
    const trigger = event.target.closest('[data-action-kind]');
    if (trigger) {
      event.stopPropagation();
      runPresentationAction(trigger);
      return;
    }
    const target = event.target.closest('[data-link-kind]');
    if (!target) {
      // Клацання по слайду — наступний об'єкт або слайд, як у PowerPoint.
      showNextPresentationSlide();
      return;
    }
    event.stopPropagation();
    if (target.dataset.linkKind === 'url' && /^https:\/\//i.test(target.dataset.linkHref || '')) {
      window.open(target.dataset.linkHref, '_blank', 'noopener,noreferrer');
    } else if (target.dataset.linkKind === 'slide') {
      const index = state.slides.findIndex(slide => slide.id === target.dataset.linkSlide);
      if (index >= 0) { state.presentationIndex = index; renderPresentationSlide(); }
    }
  });
}

function toggleMenu(name) {
  const current = $(`.menu-dropdown[data-menu="${name}"]`);
  const willOpen = !current.classList.contains('open');
  closeMenus();
  if (!willOpen) return;
  current.classList.add('open');
  $(`.menu-title[data-menu="${name}"]`)?.setAttribute('aria-expanded', 'true');
}

function closeMenus() {
  $$('.menu-dropdown.open').forEach(menu => menu.classList.remove('open'));
  $$('.menu-title').forEach(button => button.setAttribute('aria-expanded', 'false'));
}

function getAvailableColorModes() {
  // Режими доступні за ВСІМА вибраними типами, а не лише за головним об'єктом.
  const selected = getSelectedElements();
  const hasText = selected.some(element => element.type === 'text' || (element.type === 'shape' && TEXT_SHAPE_TYPES.includes(element.shape)));
  const hasShape = selected.some(element => element.type === 'shape');
  const hasFilledShape = selected.some(element => element.type === 'shape' && !LINE_SHAPE_TYPES.includes(element.shape));
  const modes = [];
  if (hasText) modes.push({ key: 'text', label: 'Текст' });
  if (hasShape) {
    if (hasFilledShape) modes.push({ key: 'fill', label: 'Заливка' });
    modes.push({ key: 'stroke', label: 'Контур' });
  }
  modes.push({ key: 'background', label: 'Фон слайда' });
  return modes;
}

function renderColorModeButtons() {
  dom.colorModeButtons.replaceChildren();
  const modes = getAvailableColorModes();
  if (!modes.some(mode => mode.key === state.currentColorTarget)) {
    state.currentColorTarget = modes[0]?.key || 'background';
  }
  modes.forEach(mode => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = `color-mode-btn${mode.key === state.currentColorTarget ? ' active' : ''}`;
    button.textContent = mode.label;
    button.addEventListener('click', () => {
      state.currentColorTarget = mode.key;
      renderColorModeButtons();
      const titles = {
        text: 'Колір тексту',
        fill: 'Заливка фігури',
        stroke: 'Контур фігури',
        background: 'Фон слайда'
      };
      dom.colorPopoverHint.textContent = titles[mode.key] || 'Виберіть колір';
    });
    dom.colorModeButtons.appendChild(button);
  });
}

function positionColorPopover() {
  if (!colorAnchorButton) return;
  const rect = colorAnchorButton.getBoundingClientRect();
  const popWidth = dom.colorPopover.offsetWidth || 290;
  const popHeight = dom.colorPopover.offsetHeight || 260;
  const left = Math.min(window.innerWidth - popWidth - 12, Math.max(12, rect.left));
  const top = Math.min(window.innerHeight - popHeight - 12, rect.bottom + 8);
  dom.colorPopover.style.left = `${left}px`;
  dom.colorPopover.style.top = `${top}px`;
}

function openColorPopover(target = null, anchorButton = null) {
  const selected = getSelectedElement();
  if (target) state.currentColorTarget = target;
  if (!target) {
    if (selected && (selected.type === 'text' || (selected.type === 'shape' && TEXT_SHAPE_TYPES.includes(selected.shape)))) state.currentColorTarget = 'text';
    else if (selected?.type === 'shape') state.currentColorTarget = LINE_SHAPE_TYPES.includes(selected.shape) ? 'stroke' : 'fill';
    else state.currentColorTarget = 'background';
  }
  colorAnchorButton = anchorButton || colorAnchorButton || dom.colorPanelBtn;
  renderColorModeButtons();
  const titles = {
    text: 'Колір тексту',
    fill: 'Заливка фігури',
    stroke: 'Контур фігури',
    background: 'Фон слайда'
  };
  dom.colorPopoverHint.textContent = titles[state.currentColorTarget] || 'Виберіть колір';
  dom.colorPopover.classList.remove('hidden');
  requestAnimationFrame(positionColorPopover);
}

function closeColorPopover() {
  dom.colorPopover.classList.add('hidden');
}

function beginRenameFile() {
  const input = document.createElement('input');
  input.className = 'filename-input';
  input.value = state.fileName;
  dom.fileName.replaceWith(input);
  input.focus();
  input.select();

  // Enter/Escape прибирають поле з DOM, а видалення сфокусованого поля запускає
  // blur: без прапорця другий finish(true) перейменовував би навіть після Escape.
  let finished = false;
  const finish = commit => {
    if (finished) return;
    finished = true;
    if (commit) {
      const nextName = input.value.trim() || 'моя презентація';
      if (nextName !== state.fileName) {
        pushHistory();
        state.fileName = nextName;
        markDirty('Назву змінено');
      }
    }
    input.replaceWith(dom.fileName);
    renderFileName();
  };

  input.addEventListener('keydown', event => {
    if (event.key === 'Enter') finish(true);
    if (event.key === 'Escape') finish(false);
  });
  input.addEventListener('blur', () => finish(true), { once: true });
}

function handleKeyboardShortcuts(event) {
  const activeElement = document.activeElement;
  const isTypingInText = activeElement?.isContentEditable || activeElement?.classList?.contains('text-element');
  // У відкритому вікні (зокрема пошуку) клавіші не мають змінювати вибраний об'єкт за ним.
  const isTypingInInput = activeElement && (['INPUT', 'TEXTAREA', 'SELECT'].includes(activeElement.tagName) || !!activeElement.closest('.modal-overlay.active'));
  const ctrlOrMeta = event.ctrlKey || event.metaKey;
  const tableCellFocused = activeElement?.classList?.contains('slide-table-cell');

  if (event.key === 'F5') {
    event.preventDefault();
    startPresentation({ presenter: event.shiftKey });
    return;
  }

  if (dom.presentOverlay.classList.contains('hidden') === false) {
    // Enter/Space на сфокусованому тригері виконують його дію замість перемикання слайда.
    if ((event.key === 'Enter' || event.key === ' ') && dom.presentStageWrap.contains(activeElement) && activeElement.matches('[data-action-kind]')) {
      event.preventDefault();
      runPresentationAction(activeElement);
      return;
    }
    // Пробіл на кнопці засобу, до якої дійшли клавішею Tab, натискає її, а не гортає показ.
    if (event.key === ' ' && activeElement?.closest('.present-tools')) return;
    if (presentTools.handleKey(event)) {
      event.preventDefault();
      return;
    }
    if (event.key === 'Escape') stopPresentation();
    if (event.key === 'ArrowLeft') showPreviousPresentationSlide();
    if (event.key === 'ArrowRight' || event.key === ' ') {
      event.preventDefault();
      showNextPresentationSlide();
    }
    if (window.OfficeUI.shortcutKey(event) === 'n') {
      event.preventDefault();
      togglePresentNotes();
    }
    if (window.OfficeUI.shortcutKey(event) === 'p') {
      event.preventDefault();
      togglePresenterMode();
    }
    return;
  }

  // Коли фокус у відкритому контекст-меню — воно саме обробляє клавіатуру.
  if (activeElement?.closest?.('.office-context-menu')) return;

  // У режимі кадрування Esc/Enter завершують його (поза полями введення).
  if (state.cropElementId && !isTypingInText && !isTypingInInput && (event.key === 'Escape' || event.key === 'Enter')) {
    event.preventDefault();
    exitCropMode();
    return;
  }

  if (tableCellFocused && !ctrlOrMeta && (event.key === 'Delete' || event.key === 'Backspace') && tableController.getActiveRange()?.count > 1) {
    event.preventDefault();
    tableController.clearSelectedRange();
    return;
  }

  if (ctrlOrMeta) {
    const key = window.OfficeUI.shortcutKey(event);
    if ((key === 'f' || key === 'h') && !event.shiftKey && !event.altKey) {
      event.preventDefault();
      openFindDialog(key === 'h' ? 'replace' : 'find');
      return;
    }
    if (key === 'c' && !(tableCellFocused && tableController.getActiveRange()?.count > 1)) tableController.clearClipboard();
    if (tableCellFocused && key === 'c' && tableController.getActiveRange()?.count > 1) {
      event.preventDefault();
      tableController.copySelectedRange();
      return;
    }
    if (tableCellFocused && key === 'v' && tableController.hasClipboard()) {
      event.preventDefault();
      tableController.pasteCopiedRange();
      return;
    }
    if (key === 'z') {
      event.preventDefault();
      if (event.shiftKey) runOfficeCommand('redo') || handleRedo(); else runOfficeCommand('undo') || handleUndo();
      return;
    }
    if (key === 'y') {
      event.preventDefault();
      runOfficeCommand('redo') || handleRedo();
      return;
    }
    if (key === 's') {
      event.preventDefault();
      if (event.shiftKey) saveProjectFile({ saveAs: true });
      else runOfficeCommand('save') || saveProjectFile();
      return;
    }
    if (key === 'o') {
      event.preventDefault();
      runOfficeCommand('open') || openProjectPicker();
      return;
    }
    if (key === 'n') {
      event.preventDefault();
      runOfficeCommand('new') || confirmNewProject();
      return;
    }
    if (key === 'p') {
      event.preventDefault();
      handlePrint();
      return;
    }
    if (key === '=' || key === '+') {
      event.preventDefault();
      zoomIn();
      return;
    }
    if (key === '-' || key === '_') {
      event.preventDefault();
      zoomOut();
      return;
    }
    if (key === '0') {
      event.preventDefault();
      zoomTo100();
      return;
    }

    const textStyle = { b: 'bold', i: 'italic', u: 'underline' }[key];
    if (textStyle && !event.shiftKey && !event.altKey && !isTypingInInput) {
      event.preventDefault();
      toggleTextStyle(textStyle);
      return;
    }

    // За фізичною клавішею: в українській розкладці крапка й кома стоять інакше.
    const script = { Period: 'super', Comma: 'sub' }[event.code];
    if (script && !event.shiftKey && !event.altKey && !isTypingInInput) {
      event.preventDefault();
      toggleTextScript(script);
      return;
    }

    if (!isTypingInText && !isTypingInInput) {
      if (key === 'a') {
        event.preventDefault();
        selectAllElements();
      }
      if (key === 'c') {
        event.preventDefault();
        copySelectedElement();
      }
      if (key === 'v') {
        event.preventDefault();
        pasteElement();
      }
      if (key === 'd') {
        event.preventDefault();
        duplicateSelectedElement();
      }
      if (key === 'g') {
        event.preventDefault();
        if (event.shiftKey) ungroupSelected(); else groupSelected();
      }
    }
  }

  if (!isTypingInText && !isTypingInInput) {
    // Стрілки в списку слайдів — навігація між слайдами.
    if (['ArrowUp', 'ArrowDown'].includes(event.key) && dom.slideList.contains(activeElement)) {
      event.preventDefault();
      moveSlideFocus(event.key === 'ArrowDown' ? 1 : -1);
      return;
    }

    // Tab — циклічний вибір об'єктів, лише коли фокус БЕЗПОСЕРЕДНЬО на полотні
    // (щоб не блокувати звичайний обхід меню/палітри/контекст-меню).
    if (event.key === 'Tab' && activeElement === dom.workspace) {
      const slide = getCurrentSlide();
      if (slide && slide.elements.length) {
        event.preventDefault();
        cycleObjectSelection(event.shiftKey ? -1 : 1);
        return;
      }
    }

    if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault();
      deleteSelectedElement();
      return;
    }

    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(event.key)) {
      const selected = getSelectedElements();
      if (!selected.length) return;
      event.preventDefault();
      const step = event.shiftKey ? 10 : 2;
      let dx = 0;
      let dy = 0;
      if (event.key === 'ArrowUp') dy = -step;
      if (event.key === 'ArrowDown') dy = step;
      if (event.key === 'ArrowLeft') dx = -step;
      if (event.key === 'ArrowRight') dx = step;
      // Спільний кламбінг, щоб уся група лишалась у межах слайда.
      const minX = Math.min(...selected.map(el => el.x));
      const maxRight = Math.max(...selected.map(el => el.x + el.w));
      const minY = Math.min(...selected.map(el => el.y));
      const maxBottom = Math.max(...selected.map(el => el.y + el.h));
      dx = clamp(dx, -minX, STAGE_WIDTH - maxRight);
      dy = clamp(dy, -minY, STAGE_HEIGHT - maxBottom);
      if (dx === 0 && dy === 0) return;
      pushHistory();
      selected.forEach(el => { el.x += dx; el.y += dy; });
      renderStage();
      renderCurrentSlideThumbnail();
      renderStatus();
      markDirty(selected.length > 1 ? 'Об’єкти переміщено' : 'Об’єкт переміщено');
    }
  }
}

function dispatchAction(action, trigger = null) {
  switch (action) {
    case 'new-project': runOfficeCommand('new') || confirmNewProject(); break;
    case 'open-project': runOfficeCommand('open') || openProjectPicker(); break;
    case 'open-starter': openStarterPresentation(); break;
    case 'import-pptx': openPptxPicker(); break;
    case 'save-project': runOfficeCommand('save') || saveProjectFile(); break;
    case 'save-project-as': saveProjectFile({ saveAs: true }); break;
    case 'export-pdf': handleExportPdf(); break;
    case 'export-pptx': handleExportPptx(); break;
    case 'print': handlePrint(); break;
    case 'clear-draft': confirmClearDraft(); break;
    case 'undo': runOfficeCommand('undo') || handleUndo(); break;
    case 'redo': runOfficeCommand('redo') || handleRedo(); break;
    case 'find': openFindDialog('find'); break;
    case 'replace': openFindDialog('replace'); break;
    case 'copy': copySelectedElement(); break;
    case 'paste': pasteElement(); break;
    case 'duplicate-element': duplicateSelectedElement(); break;
    case 'delete-element': deleteSelectedElement(); break;
    case 'insert-text': addTextElement(); break;
    case 'insert-image': promptImageInsert(); break;
    case 'insert-table': tableController.showTableModal('insert'); break;
    case 'edit-table': tableController.showTableModal('edit'); break;
    case 'insert-chart': chartController.showChartModal('insert'); break;
    case 'edit-chart': chartController.showChartModal('edit'); break;
    case 'table-row-before': tableController.changeStructure('row-before'); break;
    case 'table-row-after': tableController.changeStructure('row-after'); break;
    case 'table-row-delete': tableController.changeStructure('row-delete'); break;
    case 'table-col-before': tableController.changeStructure('col-before'); break;
    case 'table-col-after': tableController.changeStructure('col-after'); break;
    case 'table-col-delete': tableController.changeStructure('col-delete'); break;
    case 'table-cell-format': tableController.showCellFormatModal(); break;
    case 'table-track-size': tableController.showTrackSizeModal(); break;
    case 'table-merge-cells': tableController.mergeSelectedCells(); break;
    case 'table-split-cell': tableController.splitActiveCell(); break;
    case 'replace-image': promptImageReplace(); break;
    case 'edit-alt': editImageAlt(); break;
    case 'edit-link': showLinkModal(); break;
    case 'edit-action': showActionModal(); break;
    case 'insert-rect': addShape('rect'); break;
    case 'insert-circle': addShape('circle'); break;
    case 'insert-triangle': addShape('triangle'); break;
    case 'insert-line': addShape('line'); break;
    case 'insert-arrow': addShape('arrow'); break;
    case 'new-slide': addSlide(); break;
    case 'duplicate-slide': duplicateSlide(); break;
    case 'delete-slide': confirmDeleteSlide(); break;
    case 'move-slide-up': moveSlide(-1); break;
    case 'move-slide-down': moveSlide(1); break;
    case 'show-templates': showTemplatesPicker(); break;
    case 'show-themes': showThemePicker(); break;
    case 'show-layouts': showLayoutPicker(); break;
    case 'slide-transition': showSlideTransitionModal(); break;
    case 'edit-animations': showAnimationModal(); break;
    case 'template-title': applyTemplate('title'); break;
    case 'template-text-image': applyTemplate('text-image'); break;
    case 'template-three-blocks': applyTemplate('three-blocks'); break;
    case 'color-panel': openColorPopover(null, trigger); break;
    case 'slide-background': openColorPopover('background', trigger || dom.colorPanelBtn); break;
    case 'present': startPresentation(); break;
    case 'presenter-mode': startPresentation({ presenter: true }); break;
    case 'zoom-in': zoomIn(); break;
    case 'zoom-out': zoomOut(); break;
    case 'zoom-100': zoomTo100(); break;
    case 'zoom-fit': fitStageToWorkspace(); break;
    case 'toggle-snap': toggleSnapToGrid(); break;
    case 'toggle-notes': toggleNotesPanel(); break;
    case 'bold': toggleTextStyle('bold'); break;
    case 'italic': toggleTextStyle('italic'); break;
    case 'underline': toggleTextStyle('underline'); break;
    case 'strike': toggleTextStyle('strike'); break;
    case 'superscript': toggleTextScript('super'); break;
    case 'subscript': toggleTextScript('sub'); break;
    case 'align-justify': setSelectedTextStyle({ align: 'justify' }); break;
    case 'align-left': setSelectedTextStyle({ align: 'left' }); break;
    case 'align-center': setSelectedTextStyle({ align: 'center' }); break;
    case 'align-right': setSelectedTextStyle({ align: 'right' }); break;
    case 'list-bullet': toggleTextList('bullet'); break;
    case 'list-number': toggleTextList('number'); break;
    case 'image-fit-cover': setSelectedImageStyle({ objectFit: 'cover' }); break;
    case 'image-fit-contain': setSelectedImageStyle({ objectFit: 'contain' }); break;
    case 'image-crop': toggleCropMode(); break;
    case 'rotate-left': rotateSelected(-15); break;
    case 'rotate-right': rotateSelected(15); break;
    case 'bring-front': bringSelectedToFront(); break;
    case 'send-back': sendSelectedToBack(); break;
    case 'align-objects-left': alignSelected('left'); break;
    case 'align-objects-h-center': alignSelected('center-h'); break;
    case 'align-objects-right': alignSelected('right'); break;
    case 'align-objects-top': alignSelected('top'); break;
    case 'align-objects-v-middle': alignSelected('middle-v'); break;
    case 'align-objects-bottom': alignSelected('bottom'); break;
    case 'distribute-h': distributeSelected('h'); break;
    case 'distribute-v': distributeSelected('v'); break;
    case 'group-objects': groupSelected(); break;
    case 'ungroup-objects': ungroupSelected(); break;
    case 'about': showAbout(); break;
    case 'shortcuts': showShortcuts(); break;
    default: break;
  }
}

function handleUndo() {
  if (!undo()) return;
  notesEditSession = false; // завершуємо сесію нотаток, щоб поле синхронізувалось
  renderAll();
  markDirty('Скасовано');
}

function handleRedo() {
  if (!redo()) return;
  notesEditSession = false;
  renderAll();
  markDirty('Повернуто');
}

function confirmNewProject() {
  showConfirmModal({
    title: 'Нова презентація',
    text: 'Поточна презентація буде очищена.',
    confirmText: 'Створити',
    onConfirm: () => {
      cancelDraftHydration();
      invalidateAutosave({ cancelPending: true });
      clearDraft();
      applyPresentationData(createDefaultPresentation());
      resetHistory();
      state.unsavedChanges = false;
      window.OfficeShell?.fileOpened?.();
      updateDirtyUi();
      renderAll();
      setStatusRight('Створено нову презентацію');
    }
  });
}

async function saveProjectFile({ saveAs = false } = {}) {
  const wasUnsaved = state.unsavedChanges;
  let outcome = 'cancelled';
  try {
    outcome = await savePresentationFile(() => {
      // Знімаємо позначку в мить знімка: правки під час запису поставлять її знову.
      state.unsavedChanges = false;
      return serializePresentation();
    }, {
      fileName: state.fileName,
      saveAs,
      rename: name => {
        state.fileName = name;
        renderFileName();
      }
    });
  } catch {
    showInfoModal('Файл не збережено', 'Не вдалося створити файл презентації. Спробуйте ще раз.');
  }
  if (outcome === 'cancelled') {
    state.unsavedChanges = state.unsavedChanges || wasUnsaved;
    return;
  }
  if (!state.unsavedChanges) invalidateAutosave();
  updateDirtyUi();
  setStatusRight(outcome === 'download' ? 'Перевірте файл у завантаженнях браузера.' : 'Файл збережено');
}

function confirmClearDraft() {
  showConfirmModal({
    title: 'Очистити збережену чернетку',
    text: 'Локальну автозбережену чернетку буде видалено. Поточна презентація на екрані залишиться. Продовжити?',
    confirmText: 'Очистити',
    onConfirm: async () => {
      // Скасовуємо відкладене автозбереження, щоб воно не відродило чернетку
      // одразу після очищення.
      invalidateAutosave({ cancelPending: true });
      const ok = await clearDraft();
      setStatusRight(ok ? 'Чернетку очищено' : 'Не вдалося очистити чернетку');
    }
  });
}

// Стартовий документ (E2): файл презентації з прекешу проходить ті самі межі й нормалізацію, що й файл
// користувача. Незбережену презентацію спершу підтверджуємо.
function openStarterPresentation() {
  const open = async () => {
    cancelDraftHydration();
    let parsed = null;
    try {
      const file = await window.OfficeShell.loadStarterFile('starters/moia-prezentatsiia.artslides.json', 'Моя презентація.artslides.json', 'application/json');
      if (file.size <= LIMITS.MAX_PROJECT_FILE_BYTES) parsed = parsePresentationText(await readFileAsText(file));
    } catch {
      parsed = null;
    }
    if (!parsed || !replacePresentation(parsed, { statusText: 'Приклад відкрито' })) {
      showInfoModal('Не вдалося відкрити приклад', 'Перевірте мережу або дочекайтеся статусу «Працює офлайн».');
    }
  };
  if (!state.unsavedChanges) {
    open();
    return;
  }
  showConfirmModal({
    title: 'Відкрити приклад',
    text: 'Поточну презентацію буде замінено прикладом «Моя презентація». Незбережені зміни буде втрачено. Продовжити?',
    confirmText: 'Відкрити приклад',
    onConfirm: open
  });
}

async function onProjectFileSelected() {
  const file = dom.projectFileInput.files?.[0];
  dom.projectFileInput.value = '';
  if (!file) return;
  if (file.size > LIMITS.MAX_PROJECT_FILE_BYTES) {
    showInfoModal('Файл завеликий', `Максимальний розмір файла презентації — ${Math.round(LIMITS.MAX_PROJECT_FILE_BYTES / (1024 * 1024))} МБ.`);
    return;
  }
  // Відкриття файла користувачем скасовує запізніле відновлення чернетки.
  cancelDraftHydration();
  let parsed = null;
  try {
    parsed = parsePresentationText(await readFileAsText(file));
  } catch {
    parsed = null;
  }
  if (!parsed || !replacePresentation(parsed, { statusText: 'Файл відкрито', file })) {
    showInfoModal('Не вдалося відкрити файл', 'Перевірте, чи це файл презентації ПЛЮС Слайди у форматі JSON.');
  }
}

// Повна заміна відкритого документа. Якщо застосування чи рендер зірветься (попри
// валідацію), повертаємо попередній проєкт РАЗОМ з історією та статусом збереження.
function replacePresentation(presentation, { statusText, unsaved = false, file = null }) {
  cancelDraftHydration();
  // Знімки історії незмінні, а resetHistory ставить нові масиви, тож для відкату досить посилань.
  // JSON-копія стеків на презентації з фото перевищувала максимальну довжину рядка V8 (RangeError).
  const previous = {
    presentation: serializePresentation(),
    undoStack: state.undoStack,
    redoStack: state.redoStack,
    unsavedChanges: state.unsavedChanges
  };
  try {
    invalidateAutosave({ cancelPending: true });
    applyPresentationData(presentation);
    resetHistory();
    state.unsavedChanges = false;
    updateDirtyUi();
    renderAll();
    window.OfficeShell?.fileOpened?.(file);
    if (unsaved) markDirty(statusText);
    else setStatusRight(statusText);
    return true;
  } catch {
    applyPresentationData(previous.presentation);
    state.undoStack = previous.undoStack;
    state.redoStack = previous.redoStack;
    state.unsavedChanges = previous.unsavedChanges;
    updateDirtyUi();
    renderAll();
    return false;
  }
}

let pptxImportInProgress = false;

// Пілот імпорту PPTX: адаптер (завантажується лише на вимогу) будує окрему модель;
// поточний документ замінюється тільки після успіху й підтвердження зі списком втрат.
async function onPptxFileSelected() {
  const file = dom.pptxFileInput.files?.[0];
  dom.pptxFileInput.value = '';
  if (!file || pptxImportInProgress) return;
  pptxImportInProgress = true;
  setStatusRight('Імпорт PPTX…');
  let imported;
  try {
    const { importPptxArrayBuffer } = await import('./pptx-import.js');
    imported = await importPptxArrayBuffer(await file.arrayBuffer(), { fileName: file.name });
  } catch (error) {
    const reason = error?.name === 'PptxImportError' ? error.message : 'Файл не вдалося прочитати як презентацію PowerPoint.';
    showInfoModal('PPTX не імпортовано', `${reason} Поточну презентацію не змінено.`);
    setStatusRight('PPTX не імпортовано');
    return;
  } finally {
    pptxImportInProgress = false;
  }
  const { presentation, report } = imported;
  const summary = `«${file.name}»: слайдів — ${report.slideCount}, об’єктів — ${report.importedElements}. Поточну презентацію буде замінено, її незбережені зміни втратяться.`;
  setStatusRight('PPTX чекає підтвердження');
  showModal({
    title: 'Імпорт PPTX',
    text: report.warnings.length ? `${summary} Не перенесено або спрощено:` : summary,
    bodyNode: report.warnings.length
      ? createNode('ul', { className: 'import-loss-list' }, ...report.warnings.map(text => createNode('li', { text })))
      : createNode('p', { className: 'import-loss-none', text: 'Для підтримуваної підмножини втрат не виявлено.' }),
    confirmText: 'Замінити презентацію',
    cancelText: 'Скасувати',
    icon: 'oi oi-file-input',
    onConfirm: () => {
      if (replacePresentation(presentation, { statusText: 'PPTX імпортовано', unsaved: true })) return true;
      showInfoModal('PPTX не імпортовано', 'Не вдалося застосувати імпортовану презентацію. Поточну презентацію не змінено.');
      return false;
    }
  });
}

function addSlide() {
  pushHistory();
  const slide = createSlide({ background: getActiveTheme().background, elements: createBasicSlideElements() });
  state.slides.push(slide);
  state.currentSlideId = slide.id;
  state.selectedElementIds = slide.elements[0] ? [slide.elements[0].id] : [];
  renderWorkspace();
  markDirty('Додано новий слайд');
  requestAnimationFrame(() => {
    const titleNode = slide.elements[0] ? elementDomMap.get(slide.elements[0].id)?.querySelector('.text-element') : null;
    titleNode?.focus();
  });
}

function duplicateSlide(slideId = state.currentSlideId) {
  const index = state.slides.findIndex(slide => slide.id === slideId);
  if (index === -1) return;
  pushHistory();
  const original = state.slides[index];
  const clone = deepClone(original);
  clone.id = createSlide().id;
  clone.elements = clone.elements.map((element, elementIndex) => normalizeElement({ ...element, id: null }, elementIndex, { trusted: true }));
  // Дії при кліку копії слайда вказують на копії своїх цілей.
  remapActionTargets(clone.elements, original.elements.map(element => element.id));
  normalizeSlideActions(clone);
  state.slides.splice(index + 1, 0, clone);
  state.currentSlideId = clone.id;
  state.selectedElementIds = [];
  renderWorkspace();
  markDirty('Слайд дубльовано');
}

function confirmDeleteSlide(slideId = state.currentSlideId) {
  if (state.slides.length === 1) {
    showInfoModal('Не можна видалити', 'У презентації має залишатися хоча б один слайд.');
    return;
  }
  showConfirmModal({
    title: 'Видалити слайд',
    text: 'Слайд буде видалено без можливості швидкого повернення, якщо ви закриєте сторінку.',
    confirmText: 'Видалити',
    onConfirm: () => deleteSlide(slideId)
  });
}

function deleteSlide(slideId) {
  pushHistory();
  const index = state.slides.findIndex(slide => slide.id === slideId);
  if (index === -1) return;
  state.slides.splice(index, 1);
  // Прибираємо гіперпосилання, що вказували на видалений слайд (інакше «битий» перехід).
  pruneSlideLinks(slideId);
  const nextIndex = clamp(index, 0, state.slides.length - 1);
  state.currentSlideId = state.slides[nextIndex].id;
  state.selectedElementIds = [];
  renderWorkspace();
  markDirty('Слайд видалено');
}

function pruneSlideLinks(slideId) {
  state.slides.forEach(slide => {
    slide.elements.forEach(element => {
      if (element.link?.kind === 'slide' && element.link.slideId === slideId) element.link = null;
    });
  });
}

function moveSlide(direction) {
  const currentIndex = getCurrentSlideIndex();
  const nextIndex = currentIndex + direction;
  if (nextIndex < 0 || nextIndex >= state.slides.length) return;
  pushHistory();
  const [slide] = state.slides.splice(currentIndex, 1);
  state.slides.splice(nextIndex, 0, slide);
  state.currentSlideId = slide.id;
  renderWorkspace();
  markDirty('Слайд переставлено');
}

function addTextElement() {
  pushHistory();
  const slide = getCurrentSlide();
  const element = createTextElement({ z: slide.elements.length + 1 });
  slide.elements.push(element);
  state.selectedElementIds = [element.id];
  renderCurrentSlideWorkspace();
  markDirty('Додано текст');
  requestAnimationFrame(() => {
    const node = elementDomMap.get(element.id)?.querySelector('.text-element');
    node?.focus();
  });
}

function promptImageInsert() {
  pendingImageOperation = { mode: 'insert', elementId: null, alt: '' };
  showImageSourceModal({
    title: 'Додати зображення',
    text: 'Оберіть локальний файл зображення з пристрою.',
    confirmText: 'Додати'
  });
}

function promptImageReplace() {
  const element = getSelectedElement();
  if (!element || element.type !== 'image') {
    showInfoModal('Замінити зображення', 'Виберіть одне зображення, яке потрібно замінити.');
    return;
  }
  pendingImageOperation = { mode: 'replace', elementId: element.id, alt: element.alt || '' };
  showImageSourceModal({
    title: 'Замінити зображення',
    text: 'Нове зображення збереже позицію, розмір, поворот і шар поточного.',
    confirmText: 'Замінити',
    alt: element.alt || ''
  });
}

function showImageSourceModal({ title, text, confirmText, alt = '' }) {
  const pickButton = createNode('button', {
    id: 'pickImageFile',
    className: 'link-button',
    attributes: { type: 'button' }
  }, createNode('i', { className: 'oi oi-image' }), ' Обрати файл');
  const altField = createNode('input', {
    id: 'imageAltField',
    className: 'input-like',
    attributes: { type: 'text', placeholder: 'Опис зображення (alt) — для доступності' },
    properties: { value: alt }
  });
  const bodyNode = createNode('div', { className: 'form-stack' },
    pickButton,
    altField,
    createNode('div', { className: 'helper-text', text: 'Зображення додаються лише з цього пристрою та вбудовуються в презентацію для надійної роботи офлайн.' })
  );
  const chooseFile = () => {
    pendingImageOperation.alt = altField.value.trim();
    openImagePicker({ keepOperation: true });
  };
  pickButton.addEventListener('click', chooseFile);
  showModal({
    title,
    text,
    bodyNode,
    confirmText,
    cancelText: 'Скасувати',
    onConfirm: () => {
      chooseFile();
      return false;
    }
  });
}

async function onImageFileSelected() {
  const file = dom.imageFileInput.files?.[0];
  dom.imageFileInput.value = '';
  if (!file) return;
  if (!file.type.startsWith('image/')) {
    showInfoModal('Непідтримуваний файл', 'Оберіть файл зображення.');
    return;
  }
  if (file.size > LIMITS.MAX_IMAGE_FILE_BYTES) {
    showInfoModal('Зображення завелике', `Максимальний розмір зображення — ${Math.round(LIMITS.MAX_IMAGE_FILE_BYTES / (1024 * 1024))} МБ.`);
    return;
  }
  try {
    const dataUrl = await readFileAsDataURL(file);
    if (!applyImageSource(dataUrl, pendingImageOperation.alt)) return;
    pendingImageOperation = { mode: 'insert', elementId: null, alt: '' };
    closeModal();
  } catch {
    showInfoModal('Не вдалося прочитати файл', 'Спробуйте інше зображення.');
  }
}

// operation — знімок наміру (insert/replace). Для синхронних шляхів (файл, data:)
// це поточний pendingImageOperation; для асинхронного HTTPS — зафіксований на старті.
function applyImageSource(src, alt = '', operation = pendingImageOperation) {
  if (!isSupportedImageSource(src)) {
    setStatusRight('Зображення не додано: використайте локальний файл зображення');
    return false;
  }
  // На цей рівень джерело доходить уже як data: (HTTPS вбудовано раніше),
  // тож у моделі ніколи не зберігається сирий зовнішній URL.
  if (operation.mode === 'replace') {
    const replaced = replaceImage(operation.elementId, src, alt);
    if (replaced) pendingImageOperation = { mode: 'insert', elementId: null, alt: '' };
    return replaced;
  }
  insertImage(src, alt);
  return true;
}

function isSupportedImageSource(src) {
  if (typeof src !== 'string' || !src) return false;
  // FileReader створює data:image локально; зовнішні URL сюди не допускаються.
  return src.startsWith('data:image/') && src.length <= LIMITS.MAX_DATA_URL_LENGTH;
}

function insertImage(src, alt = '') {
  pushHistory();
  const slide = getCurrentSlide();
  const element = createImageElement(src, { z: slide.elements.length + 1, alt });
  slide.elements.push(element);
  state.selectedElementIds = [element.id];
  renderCurrentSlideWorkspace();
  markDirty('Додано зображення');
}

function replaceImage(elementId, src, alt = '') {
  const element = findElementById(elementId);
  if (!element || element.type !== 'image') {
    setStatusRight('Зображення не замінено: вибраний об’єкт більше не існує');
    return false;
  }
  if (element.content === src && element.alt === alt) return true;
  pushHistory();
  element.content = src;
  element.alt = alt;
  // Заповнення image-placeholder робить його реальним зображенням.
  element.isPlaceholder = false;
  state.selectedElementIds = [element.id];
  renderCurrentSlideWorkspace();
  markDirty('Зображення замінено');
  return true;
}

function editImageAlt() {
  const element = getSelectedElement();
  if (!element || element.type !== 'image') {
    showInfoModal('Опис зображення', 'Виберіть зображення, щоб задати текстовий опис (alt).');
    return;
  }
  const altField = createNode('input', {
    id: 'altEditField',
    className: 'input-like',
    attributes: { type: 'text', placeholder: 'Напр.: Схема кругообігу води' },
    properties: { value: element.alt || '' }
  });
  showModal({
    title: 'Опис зображення (alt)',
    text: 'Короткий текстовий опис для доступності та озвучення зчитувачем екрана.',
    bodyNode: altField,
    confirmText: 'Зберегти',
    onMount: () => {
      altField.focus();
    },
    onConfirm: () => {
      pushHistory();
      element.alt = $('#altEditField').value.trim();
      renderStage();
      markDirty('Опис зображення змінено');
    }
  });
}

function addShape(kind) {
  pushHistory();
  const slide = getCurrentSlide();
  const count = slide.elements.filter(element => element.type === 'shape').length;
  const base = createShapeElement(kind, {
    ...(kind === 'circle' ? { x: 320, y: 160 } : {}),
    ...(kind === 'triangle' ? { x: 315, y: 150 } : {}),
    ...(kind === 'rect' ? { x: 285, y: 150 } : {}),
    ...(TEXT_SHAPE_TYPES.includes(kind) ? {
      content: 'Текст фігури',
      placeholder: 'Текст фігури',
      isPlaceholder: true,
      style: { align: 'center' }
    } : {}),
    z: slide.elements.length + 1
  });
  base.x = clamp(base.x + (count % 4) * 24, 24, STAGE_WIDTH - base.w - 24);
  base.y = clamp(base.y + (count % 4) * 18, 24, STAGE_HEIGHT - base.h - 24);
  slide.elements.push(base);
  state.selectedElementIds = [base.id];
  renderCurrentSlideWorkspace();
  const labels = {
    rect: 'Додано прямокутник',
    circle: 'Додано коло',
    triangle: 'Додано трикутник',
    line: 'Додано лінію',
    arrow: 'Додано стрілку'
  };
  markDirty(labels[kind] || 'Додано фігуру');
}

function applyTemplate(type) {
  pushHistory();
  const slide = getCurrentSlide();
  const template = createTemplateDefinition(type);
  slide.background = getActiveTheme().background;
  slide.elements = template.elements.map((element, index) => normalizeElement({ ...element, z: index + 1 }, index, { trusted: true }));
  // Готовий шаблон руйнівно замінює вміст і більше не відповідає жодному
  // неруйнівному placeholder-макету.
  slide.layout = 'blank';
  state.selectedElementIds = [];
  renderCurrentSlideWorkspace();
  markDirty('Застосовано шаблон');
}

function findElementById(elementId) {
  const slide = getCurrentSlide();
  if (!slide) return null;
  return slide.elements.find(element => element.id === elementId) || null;
}

function isTextTarget(element) {
  return element.type === 'text' || (element.type === 'shape' && TEXT_SHAPE_TYPES.includes(element.shape));
}

function setSelectedTextStyle(partial) {
  const targets = getSelectedElements().filter(isTextTarget);
  if (!targets.length) return;
  const changedTargets = targets.filter(element => Object.entries(partial).some(([key, value]) => element.style[key] !== value));
  if (!changedTargets.length) return;
  pushHistory();
  changedTargets.forEach(element => Object.assign(element.style, partial));
  renderStage();
  renderToolbarState();
  renderCurrentSlideThumbnail();
  markDirty('Формат тексту змінено');
}

// Представник зображення у вибірці: головний, якщо він зображення, інакше —
// перше вибране зображення (для відображення стану в тулбарі при мультивиборі).
// Порожній image-placeholder НЕ вважаємо «зображенням» для тулбара: fit/opacity/
// crop недоречні, доки його не заповнено (інакше crop активувався б без ручок).
function getPrimaryImageElement() {
  const isRealImage = element => element?.type === 'image' && !element.isPlaceholder;
  const primary = getSelectedElement();
  if (isRealImage(primary)) return primary;
  return getSelectedElements().find(isRealImage) || null;
}

function setSelectedImageStyle(partial) {
  const targets = getSelectedElements().filter(element => element.type === 'image');
  if (!targets.length) return;
  const changedTargets = targets.filter(element => Object.entries(partial).some(([key, value]) => element.style[key] !== value));
  if (!changedTargets.length) return;
  pushHistory();
  changedTargets.forEach(element => Object.assign(element.style, partial));
  renderStage();
  renderToolbarState();
  renderCurrentSlideThumbnail();
  markDirty('Зображення оформлено');
}

// Режим кадрування: показуємо crop-ручки й «привид» для вибраного зображення.
function toggleCropMode() {
  const imageEl = getPrimaryImageElement();
  if (!imageEl) return;
  if (state.cropElementId === imageEl.id) {
    exitCropMode();
    return;
  }
  state.cropElementId = imageEl.id;
  setSelection([imageEl.id]);
  renderStage();
  renderToolbarState();
}

function exitCropMode() {
  if (!state.cropElementId) return;
  state.cropElementId = null;
  renderStage();
  renderToolbarState();
}

// Перетягування crop-ручки змінює відповідні частки рамки. Логіка ізольована від
// головної pointer-машини: слухачі на document живуть лише на час перетягування.
function onCropHandlePointerDown(event, elementId, handle) {
  event.preventDefault();
  event.stopPropagation();
  const element = findElementById(elementId);
  const node = elementDomMap.get(elementId);
  if (!element || !node || element.type !== 'image') return;

  const startPoint = getStagePoint(dom.stage, event.clientX, event.clientY);
  const start = { ...(element.crop || { l: 0, t: 0, r: 0, b: 0 }), w: element.w, h: element.h, rotation: (element.rotation || 0) * Math.PI / 180 };
  const cos = Math.cos(start.rotation);
  const sin = Math.sin(start.rotation);
  const MIN_VISIBLE = 0.1; // лишаємо хоча б 10% видимого вікна
  let committed = false;

  const onMove = moveEvent => {
    const point = getStagePoint(dom.stage, moveEvent.clientX, moveEvent.clientY);
    const dx = point.x - startPoint.x;
    const dy = point.y - startPoint.y;
    // Рух курсора переводимо в локальні осі повернутого об'єкта (як у resize).
    const localDx = dx * cos + dy * sin;
    const localDy = -dx * sin + dy * cos;
    const fx = start.w ? localDx / start.w : 0;
    const fy = start.h ? localDy / start.h : 0;
    let l = start.l; let t = start.t; let r = start.r; let b = start.b;
    if (handle.includes('w')) l = clamp(start.l + fx, 0, 1 - start.r - MIN_VISIBLE);
    if (handle.includes('e')) r = clamp(start.r - fx, 0, 1 - start.l - MIN_VISIBLE);
    if (handle.includes('n')) t = clamp(start.t + fy, 0, 1 - start.b - MIN_VISIBLE);
    if (handle.includes('s')) b = clamp(start.b - fy, 0, 1 - start.t - MIN_VISIBLE);
    if (l === element.crop.l && t === element.crop.t && r === element.crop.r && b === element.crop.b) return;
    if (!committed) { pushHistory(); committed = true; }
    element.crop = { l, t, r, b };
    applyImageCropToNode(node, element);
  };
  // Спільне очищення: завершуємо й на pointerup, і на pointercancel (втрата
  // контролю/перерваний touch-жест), інакше pointermove лишається активним і
  // далі мутує кадрування.
  const finishCrop = () => {
    document.removeEventListener('pointermove', onMove);
    document.removeEventListener('pointerup', finishCrop);
    document.removeEventListener('pointercancel', finishCrop);
    if (committed) { renderCurrentSlideThumbnail(); markDirty('Зображення кадровано'); }
  };
  document.addEventListener('pointermove', onMove);
  document.addEventListener('pointerup', finishCrop);
  document.addEventListener('pointercancel', finishCrop);
}

function toggleTextStyle(key) {
  // Напрям перемикання визначаємо за представником тексту, застосовуємо до всіх
  // вибраних текстових блоків (незалежно від того, що вибрано останнім).
  const textEl = getPrimaryTextElement();
  if (!textEl) return;
  setSelectedTextStyle({ [key]: !textEl.style[key] });
}

// Коли текст редагують — індекс для виділених символів; коли вибрано сам об'єкт — для всього тексту.
function toggleTextScript(type) {
  const editor = getActiveTextEditor();
  if (editor) {
    toggleEditorScript(editor, type);
    renderScriptState();
    return;
  }
  const targets = getSelectedElements().filter(element => isTextTarget(element) && !element.isPlaceholder && element.content.trim());
  if (!targets.length) return;
  const primary = targets.includes(getPrimaryTextElement()) ? getPrimaryTextElement() : targets[0];
  const next = hasWholeScript(primary, type) ? null : type;
  pushHistory();
  targets.forEach(element => setWholeScript(element, next));
  renderStage();
  renderToolbarState();
  renderCurrentSlideThumbnail();
  markDirty('Формат тексту змінено');
}

function toggleTextList(listType) {
  const textEl = getPrimaryTextElement();
  if (!textEl) return;
  setSelectedTextStyle({ listType: textEl.style.listType === listType ? 'none' : listType });
}

function applyColor(color) {
  if (state.currentColorTarget === 'background') {
    pushHistory();
    const slide = getCurrentSlide();
    slide.background = color;
    renderStage();
    renderCurrentSlideThumbnail();
    renderColorModeButtons();
    markDirty('Фон змінено');
    return;
  }

  const targets = getSelectedElements();
  if (!targets.length) return;
  pushHistory();
  targets.forEach(element => {
    if (state.currentColorTarget === 'text' && (element.type === 'text' || (element.type === 'shape' && TEXT_SHAPE_TYPES.includes(element.shape)))) element.style.color = color;
    if (state.currentColorTarget === 'fill' && element.type === 'shape') element.style.fill = color;
    if (state.currentColorTarget === 'stroke' && element.type === 'shape') element.style.stroke = color;
  });
  renderStage();
  renderCurrentSlideThumbnail();
  renderToolbarState();
  renderColorModeButtons();
  markDirty('Колір змінено');
}

function rotateSelected(delta) {
  const targets = getSelectedElements();
  if (!targets.length) return;
  pushHistory();
  targets.forEach(element => {
    element.rotation = (((element.rotation || 0) + delta) % 360 + 360) % 360;
  });
  renderStage();
  renderCurrentSlideThumbnail();
  markDirty('Об’єкт повернуто');
}

// Вирівнювання вибраних об'єктів за спільним обмежувальним прямокутником. Працює
// на видимих краях (elementBounds — AABB з урахуванням rotation): зсув по x/y
// транслює AABB на ту саму величину, тож математика однакова й для повернутих.
// Одиниці вирівнювання/розподілу: кожна група — ОДНА одиниця зі спільним AABB
// (зсувається цілісно, зберігаючи внутрішнє розташування); негруповані — окремо.
function selectionUnits() {
  return createSelectionUnits(getSelectedElements(), elementBounds);
}

function alignSelected(mode) {
  const units = selectionUnits();
  if (units.length < 2) return;
  pushHistory();
  alignSelectionUnits(units, mode);
  renderStage();
  renderCurrentSlideThumbnail();
  markDirty('Вирівняно');
}

// Рівномірний розподіл центрів ОДИНИЦЬ між крайніми (потрібно ≥3 одиниці).
function distributeSelected(axis) {
  const units = selectionUnits();
  if (units.length < 3) return;
  pushHistory();
  distributeSelectionUnits(units, axis);
  renderStage();
  renderCurrentSlideThumbnail();
  markDirty('Розподілено');
}

function bringSelectedToFront() {
  const targets = getSelectedElements().slice().sort((a, b) => (a.z || 0) - (b.z || 0));
  if (!targets.length) return;
  pushHistory();
  const slide = getCurrentSlide();
  let z = slide.elements.length + 1;
  // У порядку z — зберігаємо взаємний ВІЗУАЛЬНИЙ порядок вибраних об'єктів.
  targets.forEach(element => { element.z = z++; });
  normalizeZIndexes();
  renderCurrentSlideWorkspace();
  markDirty('Змінено шар');
}

function sendSelectedToBack() {
  const targets = getSelectedElements().slice().sort((a, b) => (a.z || 0) - (b.z || 0));
  if (!targets.length) return;
  pushHistory();
  let z = -targets.length;
  targets.forEach(element => { element.z = z++; });
  normalizeZIndexes();
  renderCurrentSlideWorkspace();
  markDirty('Змінено шар');
}

function copySelectedElement() {
  // Сортуємо за z, щоб вставлені копії зберегли взаємний ВІЗУАЛЬНИЙ порядок
  // накладання (масивний порядок після імпорту може не збігатися з z).
  const targets = getSelectedElements().slice().sort((a, b) => (a.z || 0) - (b.z || 0));
  if (!targets.length) return;
  state.clipboard = targets.map(element => deepClone(element));
  setStatusRight(targets.length > 1 ? `Скопійовано об’єктів: ${targets.length}` : 'Об’єкт скопійовано');
}

function pasteElement() {
  const items = Array.isArray(state.clipboard) ? state.clipboard : (state.clipboard ? [state.clipboard] : []);
  if (!items.length) return;
  pushHistory();
  const slide = getCurrentSlide();
  // Спільне зміщення для всієї групи, обмежене так, щоб уся група лишалась у
  // межах і ЗБЕРЕГЛА взаємне розташування (а не з'їжджалася біля країв).
  const offset = 24;
  const minX = Math.min(...items.map(item => item.x));
  const maxRight = Math.max(...items.map(item => item.x + item.w));
  const minY = Math.min(...items.map(item => item.y));
  const maxBottom = Math.max(...items.map(item => item.y + item.h));
  const dx = clamp(offset, -minX, STAGE_WIDTH - maxRight);
  const dy = clamp(offset, -minY, STAGE_HEIGHT - maxBottom);
  const copies = [];
  items.forEach(item => {
    const copy = normalizeElement({
      ...deepClone(item),
      id: null,
      x: item.x + dx,
      y: item.y + dy,
      z: slide.elements.length + 1
    }, slide.elements.length, { trusted: true });
    slide.elements.push(copy);
    copies.push(copy);
  });
  remapGroupIds(copies);
  remapActionTargets(copies, items.map(item => item.id));
  normalizeSlideActions(slide);
  const newIds = copies.map(copy => copy.id);
  state.selectedElementIds = newIds;
  renderCurrentSlideWorkspace();
  markDirty(newIds.length > 1 ? 'Об’єкти вставлено' : 'Об’єкт вставлено');
}

function duplicateSelectedElement() {
  copySelectedElement();
  pasteElement();
}

function deleteSelectedElement() {
  const targets = getSelectedElements();
  if (!targets.length) return;
  pushHistory();
  const slide = getCurrentSlide();
  const ids = new Set(state.selectedElementIds);
  slide.elements = slide.elements.filter(element => !ids.has(element.id));
  // Дії, що вказували на видалені об'єкти, прибираються; ціль без тригера знову видима.
  normalizeSlideActions(slide);
  state.selectedElementIds = [];
  normalizeZIndexes();
  renderCurrentSlideWorkspace();
  markDirty(targets.length > 1 ? 'Об’єкти видалено' : 'Об’єкт видалено');
}

function handleExportPdf() {
  showModal({
    title: 'Зберегти презентацію як PDF',
    text: 'Зараз відкриється вікно друку браузера.\n1. У полі «Принтер» виберіть «Зберегти як PDF».\n2. Натисніть «Зберегти» й оберіть папку.\n\nКожен слайд буде окремою сторінкою, а текст можна буде виділяти й шукати.',
    icon: 'oi oi-file-text',
    confirmText: 'Відкрити вікно друку',
    onConfirm: () => { handlePrint(); }
  });
}

function reportPptxFailure(error) {
  console.error('PPTX export failed', error);
  showInfoModal('Експорт не вдався', 'Не вдалося створити PPTX. Презентація ПЛЮС Слайди не змінена.');
  setStatusRight('PPTX не створено');
}

// Презентацію будуємо без запису; застереження показуємо ДО завантаження файлу.
async function handleExportPptx() {
  if (pptxExportInProgress) {
    setStatusRight('PPTX уже створюється…');
    return;
  }
  pptxExportInProgress = true;
  setStatusRight('Готуємо PPTX…');
  let prepared;
  try {
    prepared = await preparePptxExport(state.fileName, state.slides);
  } catch (error) {
    reportPptxFailure(error);
    pptxExportInProgress = false;
    return;
  }
  const { presentation, report } = prepared;
  if (!report.warnings.length) {
    await writePreparedPptx(presentation, report);
    return;
  }
  pptxExportInProgress = false;
  setStatusRight('PPTX чекає підтвердження');
  showConfirmModal({
    title: 'Експорт PPTX з застереженнями',
    text: `У PPTX частину вмісту буде спрощено:\n• ${report.warnings.join('\n• ')}\n\nФайл проєкту ПЛЮС Слайди (Файл → Зберегти файл…) зберігає все без змін.`,
    confirmText: 'Експортувати PPTX',
    onConfirm: () => {
      if (pptxExportInProgress) return;
      pptxExportInProgress = true;
      writePreparedPptx(presentation, report);
    }
  });
}

async function writePreparedPptx(presentation, report) {
  setStatusRight('Створюємо PPTX…');
  try {
    await writePptxPresentation(presentation, state.fileName, report.animations);
    showInfoModal('PPTX створено', `Експортовано ${report.slideCount} слайдів і ${report.exportedElements} об’єктів.`);
    setStatusRight('PPTX експортовано');
  } catch (error) {
    reportPptxFailure(error);
  } finally {
    pptxExportInProgress = false;
  }
}

function handlePrint() {
  printPresentation(state.fileName, state.slides);
}

// Ефемерна видимість об'єктів показу після дій при кліку: лише для поточного слайда
// показу, скидається при зміні слайда й новому запуску; модель не змінюється.
let presentHiddenSlideId = null;
let presentHiddenOverrides = new Map();
let presentTools = null;
// Анімація об'єктів: послідовність поточного слайда й кількість уже виконаних клацань.
let presentTimeline = { auto: [], clicks: [] };
let presentStep = 0;

function startPresentation({ presenter = false } = {}) {
  state.presentationIndex = getCurrentSlideIndex();
  presentNotesVisible = false;
  presenterModeActive = presenter;
  presentHiddenSlideId = null;
  presentTools.reset();
  presentationStartedAt = Date.now();
  clearInterval(presentationTimerId);
  presentationTimerId = window.setInterval(renderPresentationTimer, 1000);
  dom.presentOverlay.classList.remove('hidden');
  dom.presentOverlay.setAttribute('aria-hidden', 'false');
  renderPresenterMode();
  renderPresentationTimer();
  renderPresentationSlide();
}

function togglePresentNotes() {
  presentNotesVisible = !presentNotesVisible;
  renderPresentationSlide();
}

function togglePresenterMode() {
  presenterModeActive = !presenterModeActive;
  renderPresenterMode();
  renderPresentationSlide();
}

function renderPresenterMode() {
  dom.presentOverlay.classList.toggle('presenter-mode', presenterModeActive);
  dom.presenterPanel.classList.toggle('hidden', !presenterModeActive);
  dom.presentModeToggle.setAttribute('aria-pressed', String(presenterModeActive));
}

function renderPresentationTimer() {
  const elapsedSeconds = Math.max(0, Math.floor((Date.now() - presentationStartedAt) / 1000));
  const minutes = Math.floor(elapsedSeconds / 60);
  const seconds = elapsedSeconds % 60;
  dom.presentTimer.textContent = `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

function stopPresentation() {
  clearInterval(presentationTimerId);
  presentationTimerId = 0;
  dom.presentOverlay.classList.add('hidden');
  dom.presentOverlay.classList.remove('presenter-mode');
  dom.presentOverlay.setAttribute('aria-hidden', 'true');
  dom.presenterPanel.classList.add('hidden');
  presentTools.reset();
  dom.presentStageWrap.replaceChildren();
  dom.presentNextPreview.replaceChildren();
}

// Назад: спершу повертаємо видимість до останнього клацання; попередній слайд відкриваємо вже після всіх ефектів.
function showPreviousPresentationSlide() {
  if (presentStep > 0) {
    presentStep -= 1;
    const before = hiddenAtStep(state.slides[state.presentationIndex], presentTimeline, presentStep);
    presentTimeline.clicks[presentStep].filter(item => before.has(item.id)).forEach(item => presentHiddenOverrides.set(item.id, before.get(item.id)));
    renderPresentationSlide();
  } else if (state.presentationIndex > 0) {
    state.presentationIndex -= 1;
    renderPresentationSlide({ complete: true });
  }
}

function showNextPresentationSlide() {
  if (presentStep < presentTimeline.clicks.length) {
    playPresentationStep(presentTimeline.clicks[presentStep]);
    presentStep += 1;
    renderPresentationCounter();
    return;
  }
  if (state.presentationIndex < state.slides.length - 1) {
    state.presentationIndex += 1;
    renderPresentationSlide();
  } else {
    stopPresentation();
  }
}

// Вузол одразу отримує кінцевий стан кроку, а рух іде поверх нього й лише в DOM показу:
// після перемальовування слайда він не повторюється, а наступне клацання обриває недограний.
function playPresentationStep(items) {
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  dom.presentStageWrap.querySelectorAll('[data-element-id]').forEach(node => {
    const id = node.dataset.elementId;
    const own = items.filter(item => item.id === id);
    if (!own.length) {
      node.getAnimations().forEach(animation => animation.cancel());
      return;
    }
    const wasHidden = node.style.visibility === 'hidden';
    const last = own.filter(item => item.kind !== 'emphasis').at(-1);
    if (last) {
      presentHiddenOverrides.set(id, last.kind === 'out');
      setSnapshotElementHidden(node, last.kind === 'out');
    }
    playEffects(node, own, { wasHidden, reduced });
  });
}

function renderPresentationCounter() {
  const left = presentTimeline.clicks.length - presentStep;
  dom.presentSlideCounter.textContent = `Слайд ${state.presentationIndex + 1} із ${state.slides.length}${left ? ` · ще клацань: ${left}` : ''}`;
}

// Знімок слайда має сталі 960×540: на вузькому чи низькому екрані зменшуємо його, щоб не обрізало.
function fitPresentationSlide() {
  const wrap = dom.presentStageWrap;
  const stage = wrap.querySelector('.present-stage');
  if (!stage || !wrap.clientWidth) return;
  const space = getComputedStyle(wrap);
  const width = wrap.clientWidth - parseFloat(space.paddingLeft) - parseFloat(space.paddingRight);
  const height = wrap.clientHeight - parseFloat(space.paddingTop) - parseFloat(space.paddingBottom);
  stage.style.setProperty('--present-stage-scale', String(Math.min(1, width / STAGE_WIDTH, height / STAGE_HEIGHT)));
}

function renderPresentationSlide({ complete = false } = {}) {
  dom.presentStageWrap.replaceChildren();
  const slide = state.slides[state.presentationIndex];
  if (!slide) return;
  let entered = false;
  const changed = presentHiddenSlideId !== slide.id;
  if (changed) {
    presentHiddenSlideId = slide.id;
    presentTimeline = buildAnimationTimeline(slide);
    presentStep = complete ? presentTimeline.clicks.length : 0;
    presentHiddenOverrides = hiddenAtStep(slide, presentTimeline, complete ? presentStep : -1);
    entered = !complete;
  }
  const snapshot = createSlideSnapshot(slide, { presentation: true });
  // Перемальовування того ж слайда (нотатки, режим доповідача) зберігає показане.
  snapshot.querySelectorAll('[data-element-id]').forEach(node => {
    if (presentHiddenOverrides.has(node.dataset.elementId)) setSnapshotElementHidden(node, presentHiddenOverrides.get(node.dataset.elementId));
  });
  snapshot.classList.add('present-stage');
  // Перехід грає лише на вході до слайда, а не після ввімкнення нотаток чи режиму доповідача.
  if (changed && slide.transition?.type && slide.transition.type !== 'none') {
    snapshot.classList.add(`present-transition-${slide.transition.type}`, `present-transition-${slide.transition.duration || 'normal'}`);
  }
  dom.presentStageWrap.appendChild(snapshot);
  fitPresentationSlide();
  presentTools.attach(snapshot, slide.id);
  if (entered) playPresentationStep(presentTimeline.auto);
  // Нотатки доповідача — нижня смуга, вмикається клавішею N (за наявності тексту).
  const notes = slide.notes || '';
  dom.presentNotes.textContent = notes;
  dom.presentNotes.classList.toggle('hidden', !(presentNotesVisible && notes));
  dom.presenterNotes.textContent = notes || 'Для цього слайда нотаток немає.';
  renderPresentationCounter();
  dom.presentNextPreview.replaceChildren();
  const nextSlide = state.slides[state.presentationIndex + 1];
  if (nextSlide) {
    dom.presentNextPreview.appendChild(createThumbSnapshot(nextSlide));
  } else {
    dom.presentNextPreview.textContent = 'Кінець показу';
  }
}

// Дія тригера в показі змінює лише DOM показу: документ, історія й autosave не зачіпаються.
function runPresentationAction(trigger) {
  const action = normalizeAction({ kind: trigger.dataset.actionKind, targetId: trigger.dataset.actionTarget });
  const stageNode = trigger.closest('.present-stage');
  if (!action || !stageNode || trigger.style.visibility === 'hidden') return false;
  const target = [...stageNode.querySelectorAll('[data-element-id]')].find(node => node.dataset.elementId === action.targetId);
  if (!target || target === trigger) return false;
  const hidden = action.kind === 'toggle' ? target.style.visibility !== 'hidden' : action.kind === 'hide';
  target.getAnimations().forEach(animation => animation.cancel());
  setSnapshotElementHidden(target, hidden);
  presentHiddenOverrides.set(action.targetId, hidden);
  return true;
}


function showTemplatesPicker() {
  const templates = [
    ['title', 'Титульний слайд', 'Великий заголовок і підпис автора'],
    ['text-image', 'Текст + фото', 'Заголовок, список і місце для ілюстрації'],
    ['three-blocks', '3 блоки', 'Порівняння трьох ідей або понять']
  ];
  const bodyNode = createNode('div', { className: 'template-list' });
  templates.forEach(([key, title, text]) => {
    const button = createNode('button', {
      className: 'template-btn',
      attributes: { type: 'button' },
      dataset: { template: key }
    },
    createNode('span', { className: 'template-title', text: title }),
    createNode('span', { className: 'template-text', text })
    );
    button.addEventListener('click', () => {
      applyTemplate(button.dataset.template);
      closeModal();
    });
    bodyNode.appendChild(button);
  });
  showModal({
    title: 'Готові шаблони',
    text: 'Шаблон замінює весь вміст поточного слайда готовим прикладом.',
    bodyNode,
    confirmText: 'Закрити',
    showCancel: false
  });
}

function showAbout() {
  showInfoModal('Про ПЛЮС Слайди', 'ПЛЮС Слайди — простий редактор презентацій для шкільного офісного пакета. Є макети, текст, зображення, фігури, таблиці, діаграми, PDF/PPTX і режим показу.');
}

function showShortcuts() {
  showInfoModal('Клавіатурні скорочення', 'Ctrl+N — нова презентація\nCtrl+O — відкрити\nCtrl+S — зберегти файл\nCtrl+Shift+S — зберегти як…\nCtrl+Z / Ctrl+Y — скасувати / повернути\nCtrl+C / Ctrl+V — копіювати / вставити об’єкт\nCtrl+D — дублювати\nCtrl+F / Ctrl+H — знайти / замінити\nCtrl+B / Ctrl+I / Ctrl+U — жирний / курсив / підкреслення\nCtrl+. / Ctrl+, — верхній / нижній індекс\nDelete — видалити\nСтрілки — рух об’єкта\nF5 / Shift+F5 — показ / показ із панеллю доповідача\n\nУ показі:\n← / → або пробіл — назад / далі\nL — лазерна вказівка\nD — перо, 1–5 — його колір\nE — гумка, Shift+E — стерти все на слайді\nP — режим доповідача, N — нотатки\nEsc — вимкнути засіб або закінчити показ');
}

function showModal({ title, text = '', bodyNode = null, confirmText = 'Гаразд', cancelText = 'Скасувати', icon = 'oi oi-info', onConfirm = null, onMount = null, onClose = null, showCancel = true }) {
  showModalUi(dom, { title, text, bodyNode, confirmText, cancelText, icon, onConfirm, onMount, onClose, showCancel });
}

function closeModal() {
  closeModalUi(dom);
}

function showInfoModal(title, text) {
  showInfoModalUi(dom, title, text);
}

function showConfirmModal({ title, text, confirmText = 'Продовжити', onConfirm }) {
  showConfirmModalUi(dom, { title, text, confirmText, onConfirm });
}

window.SlidesApp.boot = initSlidesEditor;
window.SlidesApp.runCommand = runOfficeCommand;
window.SlidesApp.openProjectPicker = openProjectPicker;
window.SlidesApp.openImagePicker = openImagePicker;
