'use strict';

window.ArtVector = window.ArtVector || {};
window.VectorApp = window.VectorApp || {};

(() => {
  const { constants, state, utils, geometry, editor, ui, projectIo, svgImport, vectorStorage } = window.ArtVector;

  const persistDraft = debounce(() => {
    if (state.suppressAutosave) return;
    // Чернетка негарантована: помилка сховища не повинна ламати редагування.
    vectorStorage.saveDraft(editor.buildProjectPayload()).catch((error) => {
      console.warn('Не вдалося зберегти чернетку.', error);
    });
  }, 220);

  // Лічильник дій користувача. Відновлення чернетки асинхронне, тож перед
  // застосуванням треба переконатися, що за час читання зі сховища користувач
  // нічого не зробив — інакше чернетка затре перейменування, зміну інструмента
  // чи щойно відкритий проєкт. Усі дії редактора вже проходять через autosaveDraft.
  let userActionSeq = 0;

  function autosaveDraft() {
    userActionSeq += 1;
    persistDraft();
  }

  function debounce(fn, delay = 180) {
    let timeoutId = null;
    return (...args) => {
      clearTimeout(timeoutId);
      timeoutId = window.setTimeout(() => fn(...args), delay);
    };
  }

  function markDirty() {
    state.unsavedChanges = true;
    ui.updateDirtyUI();
    autosaveDraft();
  }

  function markSaved() {
    state.unsavedChanges = false;
    ui.updateDirtyUI();
    ui.flashSavedBadge();
    autosaveDraft();
  }

  function pushUndo() {
    if (state.undoStack.length >= constants.MAX_UNDO) state.undoStack.shift();
    state.undoStack.push(editor.buildProjectPayload());
    state.redoStack.length = 0;
  }

  function restorePayload(payload) {
    // Незакінчене перетягування тримає копії зі старого стану й записало б їх поверх відновленого.
    state.interaction = null;
    state.suppressAutosave = true;
    editor.restoreProject(payload);
    state.suppressAutosave = false;
    ui.updateAll();
    autosaveDraft();
  }

  function undo() {
    if (!state.undoStack.length) return;
    state.redoStack.push(editor.buildProjectPayload());
    const snapshot = state.undoStack.pop();
    restorePayload(snapshot);
    markDirty();
  }

  function redo() {
    if (!state.redoStack.length) return;
    state.undoStack.push(editor.buildProjectPayload());
    const snapshot = state.redoStack.pop();
    restorePayload(snapshot);
    markDirty();
  }

  // Останній обраний підінструмент кожної групи: кнопка групи в rail повертає
  // саме його, а не завжди перший у списку.
  const lastGroupTool = { line: 'line', shape: 'rect' };

  function setTool(toolName) {
    if (!Object.prototype.hasOwnProperty.call(constants.TOOLS, toolName)) return;
    const group = constants.getToolGroup(toolName);
    if (group) lastGroupTool[group] = toolName;
    state.multiSelect = false;
    state.currentTool = toolName;
    ui.updateToolUI();
    autosaveDraft();
  }

  function setToolGroup(groupName) {
    setTool(lastGroupTool[groupName] || constants.TOOL_GROUPS[groupName]?.[0]);
  }

  function getSelectedObject() {
    const selection = editor.getSelection();
    return selection.length === 1 ? selection[0] : null;
  }

  // Прихований або заблокований об'єкт можна вибрати в панелі «Шари»,
  // але змінювати його з полотна чи панелі параметрів не можна.
  function getEditableSelected() {
    const selected = getSelectedObject();
    return editor.isEditable(selected) ? selected : null;
  }

  function getEditableSelection() {
    return editor.getSelection().filter((obj) => editor.isEditable(obj));
  }

  // Об'єкти прихованих і заблокованих шарів не вибираються жодним шляхом.
  function setSelection(ids) {
    state.selectedIds = ids.filter((id) => editor.isSelectable(editor.getObjectById(id)));
    editor.renderAll();
    ui.updateSelectionStatus();
  }

  function selectObject(id) {
    setSelection([id]);
  }

  function toggleSelected(id) {
    setSelection(state.selectedIds.includes(id)
      ? state.selectedIds.filter((item) => item !== id)
      : [...state.selectedIds, id]);
  }

  function selectAll() {
    setSelection(state.objects.filter((obj) => editor.isEditable(obj)).map((obj) => obj.id));
  }

  function clearSelection() {
    setSelection([]);
  }

  // === Шари ===
  // Приховане чи заблоковане не приймає нового: малювання, вставлення, дублювання й імпорт зупиняються
  // з поясненням, а документ та історія не змінюються.
  function requireOpenActiveLayer() {
    const layer = editor.activeLayer();
    if (editor.isLayerOpen(layer)) return true;
    const [title, action] = layer.locked ? ['Шар заблоковано', 'Розблокуйте'] : ['Шар приховано', 'Покажіть'];
    ui.showInfoModal(title, `Активний шар «${layer.name}» зараз не можна змінювати. ${action} його в панелі «Шари» або виберіть інший шар.`, '🗂️');
    return false;
  }

  function changeLayers(change) {
    pushUndo();
    change();
    ui.updateSelectionStatus();
    markDirty();
  }

  function addLayer() {
    const max = projectIo.LIMITS.MAX_LAYERS;
    if (state.layers.length >= max) {
      ui.showInfoModal('Більше шарів не можна', `У малюнку може бути не більше ${max} шарів.`, '🗂️');
      return;
    }
    ui.showObjectsPanel();
    changeLayers(() => editor.addLayer());
  }

  async function deleteLayer() {
    const { id, name, locked } = editor.activeLayer();
    if (state.layers.length < 2) {
      ui.showInfoModal('Останній шар', 'Малюнок не може лишитися зовсім без шарів.', '🗂️');
      return;
    }
    if (locked) {
      ui.showInfoModal('Шар заблоковано', `Щоб видалити шар «${name}», спершу розблокуйте його.`, '🗂️');
      return;
    }
    const count = editor.objectsOf(editor.getLayer(id)).length;
    if (count) {
      const okay = await ui.showConfirmModal('Видалити шар?', `Шар «${name}» і все в ньому (об’єктів: ${count}) буде видалено. Ctrl+Z поверне його.`, '🗑️', 'Видалити');
      if (!okay) return;
    }
    // Поки вікно було відкрите, документ міг змінитися з клавіатури.
    const layer = editor.getLayer(id);
    if (!layer || layer.locked || state.layers.length < 2) return;
    changeLayers(() => editor.deleteLayer(layer));
  }

  async function renameLayer() {
    const { id, name } = editor.activeLayer();
    const value = await ui.showDialog({
      title: 'Назва шару',
      text: 'Як назвати цей шар?',
      icon: '✏️',
      confirmText: 'Застосувати',
      inputValue: name,
      multiline: false
    });
    const next = value === false ? '' : projectIo.sanitizeObjectName(value);
    const layer = editor.getLayer(id);
    if (!next || !layer || next === layer.name) return;
    changeLayers(() => {
      layer.name = next;
      editor.renderAll();
    });
  }

  function moveLayer(delta) {
    const layer = editor.activeLayer();
    if (editor.canMoveLayer(layer, delta)) changeLayers(() => editor.moveLayer(layer, delta));
  }

  // Активний шар — налаштування роботи, як і активний інструмент: кроку undo не додає.
  function setActiveLayer(id) {
    if (!editor.getLayer(id) || id === state.activeLayerId) return;
    state.activeLayerId = id;
    editor.renderAll();
    autosaveDraft();
  }

  function toggleLayerFlag(id, flag) {
    const layer = editor.getLayer(id);
    if (!layer) return;
    changeLayers(() => {
      layer[flag] = !layer[flag];
      editor.syncLayers();
    });
  }

  function moveSelectionToLayer(id) {
    const layer = editor.getLayer(id);
    const objects = editor.movableTo(layer);
    if (objects.length) changeLayers(() => editor.moveToLayer(objects, layer));
    else ui.renderObjectsList({ force: true });
  }

  function moveSelectionToActiveLayer() {
    if (!requireOpenActiveLayer()) return;
    if (!editor.getSelection().length) {
      ui.showInfoModal('Перенести в активний шар', 'Спершу виберіть об’єкти, які треба перенести.', '🗂️');
      return;
    }
    moveSelectionToLayer(state.activeLayerId);
  }

  function applySnap(value) {
    return state.snapToGrid ? utils.snap(value, constants.GRID_SIZE) : value;
  }

  function applySnapPoint(point) {
    return {
      x: applySnap(point.x),
      y: applySnap(point.y)
    };
  }

  function updateColor(hex) {
    if (state.currentColorTarget === 'stroke') {
      state.currentStroke = hex;
    } else {
      state.currentFill = hex;
    }
    applyStyleToSelection();
    ui.updateColorUI();
    editor.renderAll();
    autosaveDraft();
  }

  function setNoFill() {
    state.currentFill = 'none';
    state.currentColorTarget = 'fill';
    changeShapes((shape) => canHaveFill(shape.type) && shape.fill !== 'none', (shape) => { shape.fill = 'none'; });
    ui.updateColorUI();
  }

  function canHaveFill(type) {
    return constants.RECT_LIKE_TYPES.includes(type) || type === 'polygon' || type === 'text';
  }

  // Стиль діє на всі фігури вибору, зокрема на всіх членів груп, одним кроком undo.
  function changeShapes(applies, change) {
    const shapes = geometry.leaves(getEditableSelection()).filter(applies);
    if (!shapes.length) return;
    pushUndo();
    shapes.forEach(change);
    editor.renderAll();
    markDirty();
  }

  function applyStyleToSelection() {
    if (state.currentColorTarget === 'stroke') {
      changeShapes((shape) => shape.stroke !== state.currentStroke, (shape) => { shape.stroke = state.currentStroke; });
    } else {
      changeShapes((shape) => canHaveFill(shape.type) && shape.fill !== state.currentFill,
        (shape) => { shape.fill = state.currentFill; });
    }
  }

  function updateStrokeWidth(value) {
    state.currentStrokeWidth = utils.clamp(Number(value), 1, 18);
    changeShapes((shape) => shape.type !== 'text', (shape) => { shape.strokeWidth = state.currentStrokeWidth; });
    ui.updateStrokeWidthUI();
    autosaveDraft();
  }

  function updateOpacity(value) {
    state.currentOpacity = utils.clamp(Number(value), 10, 100);
    changeShapes(() => true, (shape) => { shape.opacity = state.currentOpacity; });
    ui.updateOpacityUI();
    autosaveDraft();
  }

  function updateFontSize(value) {
    state.currentFontSize = utils.clamp(Number(value), 12, 96);
    changeShapes((shape) => shape.type === 'text', (shape) => { shape.fontSize = state.currentFontSize; });
    ui.updateFontSizeUI();
    autosaveDraft();
  }

  function setGuide(mode) {
    state.guideMode = mode;
    editor.renderAll();
    ui.updateGuideUI();
    autosaveDraft();
  }

  function toggleSnap() {
    state.snapToGrid = !state.snapToGrid;
    ui.updateSnapUI();
    autosaveDraft();
  }

  function setZoom(value) {
    // Нижня межа менша за перший ZOOM_STEP: «вмістити у вікно» має працювати
    // і для великого полотна на невеликому екрані.
    state.zoom = utils.clamp(value, 0.1, 2);
    ui.updateZoomUI();
    ui.updateCanvasInfo();
  }

  function zoomIn() {
    const index = constants.ZOOM_STEPS.findIndex((step) => step >= state.zoom);
    const next = constants.ZOOM_STEPS[Math.min(constants.ZOOM_STEPS.length - 1, index + 1)] || 2;
    setZoom(next);
  }

  function zoomOut() {
    let index = constants.ZOOM_STEPS.findIndex((step) => step >= state.zoom);
    if (index === -1) index = constants.ZOOM_STEPS.length - 1;
    const next = constants.ZOOM_STEPS[Math.max(0, index - 1)] || 0.5;
    setZoom(next);
  }

  function zoomReset() {
    setZoom(1);
  }

  // Артборд ландшафтний, а на ноутбуці дефіцитна саме висота — тож масштаб
  // рахуємо за меншим коефіцієнтом і лишаємо поле навколо полотна.
  function fitToWindow() {
    const scroller = ui.elements.canvasScroller;
    if (!scroller) return;
    const available = scroller.getBoundingClientRect();
    if (!available.width || !available.height) return;
    const padding = 32;
    const scale = Math.min(
      (available.width - padding) / state.canvasWidth,
      (available.height - padding) / state.canvasHeight
    );
    setZoom(scale);
    scroller.scrollTo({ top: 0, left: 0 });
  }

  function togglePropertiesPanel() {
    ui.togglePanel();
  }

  async function newProject() {
    if (state.unsavedChanges) {
      const okay = await ui.showConfirmModal('Створити новий проєкт?', 'Незбережені зміни буде втрачено.', '🆕', 'Створити');
      if (!okay) return;
    }
    state.fileName = constants.DEFAULT_FILE_NAME;
    state.objects = [];
    editor.resetLayers();
    ui.collapsedLayers.clear();
    state.selectedObjectId = null;
    state.draftObject = null;
    state.undoStack.length = 0;
    state.redoStack.length = 0;
    state.multiSelect = false;
    state.currentTool = 'select';
    editor.resizeArtboard(state.canvasWidth, state.canvasHeight);
    editor.renderAll();
    state.unsavedChanges = false;
    window.OfficeShell?.fileOpened?.();
    ui.updateAll();
    autosaveDraft();
  }

  async function saveProject({ saveAs = false } = {}) {
    const wasUnsaved = state.unsavedChanges;
    let outcome = 'cancelled';
    try {
      outcome = await window.OfficeShell.saveFile({
        name: state.fileName || constants.DEFAULT_FILE_NAME,
        extension: 'json',
        mime: 'application/json',
        description: 'Проєкт ПЛЮС Вектор',
        saveAs,
        rename: (name) => {
          state.fileName = name;
          ui.updateAll();
        },
        create: () => {
          const payload = JSON.stringify(editor.buildProjectPayload(), null, 2);
          // Знімаємо позначку в мить знімка: правки під час запису поставлять її знову.
          state.unsavedChanges = false;
          return new Blob([payload], { type: 'application/json;charset=utf-8' });
        }
      });
    } catch (error) {
      console.error(error);
      ui.showInfoModal('Файл не збережено', 'Не вдалося створити файл проєкту. Спробуйте ще раз.', '⚠️');
    }
    if (outcome === 'cancelled') state.unsavedChanges = state.unsavedChanges || wasUnsaved;
    else if (!state.unsavedChanges) markSaved();
  }

  function openProject() {
    window.OfficeShell?.openFile?.(ui.elements.projectFileInput) || ui.elements.projectFileInput.click();
  }

  // Стартовий документ (E2): файл проєкту з прекешу проходить ту саму перевірку, що й файл користувача.
  async function openStarter() {
    if (state.unsavedChanges) {
      const okay = await ui.showConfirmModal('Відкрити приклад?', 'Поточний малюнок буде замінено прикладом «Листівка». Незбережені зміни буде втрачено.', '🧩', 'Відкрити приклад');
      if (!okay) return;
    }
    let file;
    try {
      file = await window.OfficeShell.loadStarterFile('starters/lystivka.json', 'Листівка.json', 'application/json');
    } catch {
      ui.showInfoModal('Приклад недоступний', 'Не вдалося відкрити приклад. Перевірте мережу або дочекайтеся статусу «Працює офлайн».', '⚠️');
      return;
    }
    await handleProjectFile(file);
  }

  const IMPORT_ERRORS = {
    'too-large': 'Файл проєкту завеликий. Максимальний розмір — 8 МБ.',
    'not-json': 'Не вдалося прочитати файл проєкту. Перевірте, чи це коректний JSON-файл редактора.',
    schema: 'Файл проєкту не відповідає формату редактора або перевищує допустимі межі (кількість об’єктів, розмір полотна).',
    read: 'Не вдалося прочитати файл. Спробуйте ще раз.'
  };

  function showImportError(reason) {
    ui.showInfoModal('Помилка відкриття', IMPORT_ERRORS[reason] || IMPORT_ERRORS.read, '⚠️');
  }

  // Недовірений файл: ліміт розміру -> JSON -> schema-валідація. У state
  // потрапляє лише нормалізований payload (див. vector/js/project-io.js).
  async function handleProjectFile(file) {
    if (!file) return;
    if (file.size > projectIo.LIMITS.MAX_FILE_BYTES) {
      showImportError('too-large');
      return;
    }
    let text;
    try {
      text = await utils.fileToText(file);
    } catch (error) {
      console.error(error);
      showImportError('read');
      return;
    }
    const parsed = projectIo.parseProjectText(text);
    if (!parsed.ok) {
      showImportError(parsed.reason);
      return;
    }
    ui.collapsedLayers.clear();
    restorePayload(parsed.payload);
    state.undoStack.length = 0;
    state.redoStack.length = 0;
    window.OfficeShell?.fileOpened?.(file);
    state.unsavedChanges = false;
    ui.updateAll();
    markSaved();
  }

  function importSvg() {
    if (!requireOpenActiveLayer()) return;
    window.OfficeShell?.openFilePicker?.(ui.elements.svgFileInput) || ui.elements.svgFileInput.click();
  }

  const SVG_IMPORT_ERRORS = {
    'too-large': () => `Файл SVG завеликий. Максимальний розмір — ${Math.round(svgImport.LIMITS.MAX_FILE_BYTES / 1024 / 1024)} МБ.`,
    malformed: () => 'Файл не є коректним XML: SVG пошкоджено або обрізано.',
    'not-svg': () => 'Це не SVG-зображення: кореневий елемент має бути <svg> з простором імен SVG.',
    dtd: () => 'Файл містить оголошення DTD або сутностей (<!DOCTYPE>, <!ENTITY>). З міркувань безпеки такі SVG не імпортуються.',
    unsafe: (detail) => `Файл містить небезпечний вміст: ${detail}. Скрипти, обробники подій, foreignObject і зовнішні посилання не імпортуються.`,
    'too-complex': (detail) => `Малюнок надто складний для імпорту: ${detail}.`,
    empty: () => 'У файлі немає фігур, які підтримує імпорт: прямокутників, кіл, еліпсів, ліній, ламаних, багатокутників, контурів із прямих відрізків чи тексту.',
    internal: () => 'Не вдалося імпортувати SVG через внутрішню помилку редактора.',
    read: () => 'Не вдалося прочитати файл. Спробуйте ще раз.'
  };

  function showSvgImportError({ reason, detail = '', warnings = [] }) {
    const message = (SVG_IMPORT_ERRORS[reason] || SVG_IMPORT_ERRORS.read)(detail);
    const lines = [message, 'Поточний малюнок не змінено.'];
    if (warnings.length) lines.push('', ...warnings.map((text) => `• ${text}`));
    ui.showInfoModal('Помилка імпорту SVG', lines.join('\n'), '⚠️');
  }

  let svgImportInProgress = false;

  // SVG — недовірений файл: адаптер будує окрему модель (vector/js/svg-import.js), а поточний
  // малюнок замінюється лише після успіху й підтвердження зі списком втрат; Ctrl+Z повертає його.
  async function handleSvgFile(file) {
    if (!file || svgImportInProgress || !requireOpenActiveLayer()) return;
    svgImportInProgress = true;
    try {
      if (file.size > svgImport.LIMITS.MAX_FILE_BYTES) {
        showSvgImportError({ reason: 'too-large' });
        return;
      }
      let text;
      try {
        text = await utils.fileToText(file);
      } catch (error) {
        console.error(error);
        showSvgImportError({ reason: 'read' });
        return;
      }
      let parsed;
      try {
        parsed = svgImport.parseSvgText(text, {
          fileName: file.name.replace(/\.svg$/i, ''),
          basePayload: editor.buildProjectPayload()
        });
      } catch (error) {
        console.error(error);
        parsed = { ok: false, reason: 'internal' };
      }
      if (!parsed.ok) {
        showSvgImportError(parsed);
        return;
      }
      const { report } = parsed;
      const layer = editor.activeLayer();
      const wholeDrawing = state.objects.every((obj) => editor.layerOf(obj) === layer);
      const lines = [
        `Об’єктів: ${report.objects}. Полотно: ${report.canvasWidth} × ${report.canvasHeight}.`,
        wholeDrawing
          ? 'Поточний малюнок буде замінено; Ctrl+Z поверне його.'
          : `Вміст активного шару «${layer.name}» буде замінено, інші шари лишаться; Ctrl+Z поверне його.`
      ];
      if (report.warnings.length) lines.push('', 'Не перенесено або спрощено:', ...report.warnings.map((text) => `• ${text}`));
      const okay = await ui.showConfirmModal('Імпорт SVG', lines.join('\n'), '🧩', wholeDrawing ? 'Замінити малюнок' : 'Замінити шар');
      // parsed.payload містить і решту шарів, тож придатний лише для незміненого документа.
      if (!okay || editor.activeLayer() !== layer || !editor.isLayerOpen(layer)) return;
      pushUndo();
      restorePayload(parsed.payload);
      markDirty();
    } finally {
      svgImportInProgress = false;
    }
  }

  function exportSvg() {
    const markup = editor.exportSvgMarkup();
    utils.downloadText(markup, `${state.fileName || constants.DEFAULT_FILE_NAME}.svg`, 'image/svg+xml;charset=utf-8');
  }

  async function exportPng() {
    try {
      const blob = await editor.exportPngBlob();
      if (!blob) throw new Error('PNG blob is empty');
      utils.downloadBlob(blob, `${state.fileName || constants.DEFAULT_FILE_NAME}.png`);
    } catch (error) {
      console.error(error);
      ui.showInfoModal('Помилка експорту', 'Не вдалося сформувати PNG. Спробуйте ще раз.', '⚠️');
    }
  }

  async function printProject() {
    try {
      const blob = await editor.exportPngBlob();
      const url = URL.createObjectURL(blob);
      const printWindow = window.open('', '_blank', 'width=1000,height=800');
      if (!printWindow) throw new Error('Print window blocked');
      const doc = printWindow.document;
      const title = state.fileName || constants.DEFAULT_FILE_NAME;
      doc.open();
      doc.write('<!DOCTYPE html><html lang="uk"><head><meta charset="UTF-8"></head><body></body></html>');
      doc.close();
      doc.title = title;

      const style = doc.createElement('style');
      style.textContent = 'body{margin:0;padding:24px;display:grid;place-items:center;background:#f3f5f8}img{max-width:100%;height:auto;box-shadow:0 10px 30px rgba(0,0,0,.12)}';
      doc.head.appendChild(style);

      const image = doc.createElement('img');
      image.src = url;
      image.alt = title;
      doc.body.appendChild(image);

      printWindow.focus();
      printWindow.print();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
    } catch (error) {
      console.error(error);
      ui.showInfoModal('Друк заблоковано', 'Браузер не відкрив вікно друку. Дозвольте спливаючі вікна для цієї сторінки.', '⚠️');
    }
  }

  function deleteSelected() {
    const selection = getEditableSelection();
    if (!selection.length) return;
    pushUndo();
    editor.deleteObjects(selection.map((obj) => obj.id));
    ui.updateSelectionStatus();
    markDirty();
  }

  function addCopies(objects) {
    if (!objects?.length || !requireOpenActiveLayer()) return;
    if (!editor.fitsLimits(objects)) {
      showLimitError();
      return;
    }
    pushUndo();
    editor.addCopies(objects);
    ui.updateSelectionStatus();
    markDirty();
  }

  function showLimitError() {
    ui.showInfoModal('Забагато об’єктів',
      `Малюнок може містити не більше ${projectIo.LIMITS.MAX_OBJECTS} об’єктів разом із групами. Видаліть зайве й спробуйте ще раз.`, '⚠️');
  }

  function duplicateSelected() {
    addCopies(editor.getSelection());
  }

  // Порядок і назва — не зміна вмісту, тож доступні й для заблокованого об'єкта.
  function reorderSelected(mode) {
    // Рухає лише в межах шару кожного об'єкта: інший шар — окрема команда.
    const next = editor.reordered(state.selectedIds, mode);
    if (!next) return;
    pushUndo();
    state.objects = next;
    editor.renderAll();
    markDirty();
  }

  function groupSelected() {
    const members = getEditableSelection();
    if (members.length < 2) {
      ui.showInfoModal('Згрупувати', 'Виберіть щонайменше дві фігури: обведіть їх рамкою або клацайте, утримуючи Shift.', '🧩');
      return;
    }
    const maxDepth = projectIo.LIMITS.MAX_GROUP_DEPTH;
    if (Math.max(...members.map(geometry.groupDepth)) >= maxDepth) {
      ui.showInfoModal('Згрупувати', `Групи можна вкладати одна в одну не глибше ніж на ${maxDepth} рівнів. Розгрупуйте одну з вибраних груп.`, '⚠️');
      return;
    }
    // Сама група теж рахується в межі об'єктів.
    if (!editor.fitsLimits([{ type: 'group', objects: [] }])) {
      showLimitError();
      return;
    }
    pushUndo();
    editor.groupObjects(members.map((obj) => obj.id));
    ui.updateSelectionStatus();
    markDirty();
  }

  function ungroupSelected() {
    const groups = getEditableSelection().filter(geometry.isGroup);
    if (!groups.length) {
      ui.showInfoModal('Розгрупувати', 'Виберіть групу, яку треба розділити на окремі фігури.', '🧩');
      return;
    }
    pushUndo();
    const others = state.selectedIds.filter((id) => !groups.some((group) => group.id === id));
    const released = editor.ungroupObjects(groups.map((group) => group.id));
    setSelection([...others, ...released]);
    markDirty();
  }

  // Кілька об'єктів вирівнюються за спільною рамкою, один — за полотном. Група — один об'єкт.
  function alignSelected(side) {
    const selection = editor.getSelection().filter((obj) => !obj.hidden);
    if (!selection.length) return;
    const frame = selection.length > 1
      ? geometry.union(selection.map(geometry.bounds))
      : { x: 0, y: 0, w: state.canvasWidth, h: state.canvasHeight };
    const moves = selection.filter((obj) => editor.isEditable(obj)).map((obj) => {
      const box = geometry.bounds(obj);
      const dx = { left: frame.x - box.x, center: frame.x + frame.w / 2 - box.x - box.w / 2, right: frame.x + frame.w - box.x - box.w }[side] || 0;
      const dy = { top: frame.y - box.y, middle: frame.y + frame.h / 2 - box.y - box.h / 2, bottom: frame.y + frame.h - box.y - box.h }[side] || 0;
      return { obj, dx, dy };
    }).filter(({ dx, dy }) => Math.abs(dx) > 0.001 || Math.abs(dy) > 0.001);
    if (!moves.length) return;
    pushUndo();
    moves.forEach(({ obj, dx, dy }) => geometry.translate(obj, dx, dy));
    editor.renderAll();
    markDirty();
  }

  function rotateSelected(degrees) {
    const selection = getEditableSelection();
    if (!selection.length) return;
    pushUndo();
    selection.forEach((obj) => geometry.rotate(obj, geometry.pivotOf(obj), degrees));
    editor.renderAll();
    markDirty();
  }

  async function renameSelected() {
    const selected = getSelectedObject();
    if (!selected) return;
    const value = await ui.showDialog({
      title: 'Назва об’єкта',
      text: 'Порожня назва повертає типову.',
      icon: '✏️',
      confirmText: 'Застосувати',
      inputValue: editor.objectLabel(selected),
      multiline: false
    });
    if (value === false) return;
    const name = projectIo.sanitizeObjectName(value);
    if (name === (selected.name || '')) return;
    pushUndo();
    selected.name = name;
    editor.renderAll();
    markDirty();
  }

  function toggleObjectFlag(id, flag) {
    const obj = editor.getObjectById(id);
    if (!editor.isSelectable(obj)) return;
    pushUndo();
    obj[flag] = !obj[flag];
    editor.renderAll();
    ui.updateSelectionStatus();
    markDirty();
  }

  async function editSelectedText() {
    const selected = getEditableSelected();
    if (!selected || selected.type !== 'text') return;
    const value = await ui.showPromptModal('Редагувати текст', 'Змініть напис або вставте кілька рядків.', selected.text || '');
    if (value === false) return;
    pushUndo();
    selected.text = value.trim() || 'Текст';
    editor.renderAll();
    markDirty();
  }

  function copySelected() {
    const selection = editor.getSelection();
    if (selection.length) state.clipboard = utils.deepClone(selection);
  }

  // Вирізання — те саме копіювання з наступним видаленням (як у головному меню).
  // Заблоковане не видаляється, тож і в буфер не потрапляє.
  function cutSelected() {
    const selection = getEditableSelection();
    if (!selection.length) return;
    state.clipboard = utils.deepClone(selection);
    deleteSelected();
  }

  function pasteSelected() {
    addCopies(state.clipboard);
  }

  function createObjectFromTool(tool, point) {
    const snapped = applySnapPoint(point);
    // Олівець малює від руки: прив'язка до сітки перетворювала б будь-яку
    // діагональ на сходинки з кроком GRID_SIZE, тож точки контуру лишаються
    // такими, як їх веде рука. Прив'язка діє на примітиви з опорними точками.
    if (tool === 'pen') {
      return {
        id: utils.uid('pen'),
        type: 'pen',
        points: [{ x: point.x, y: point.y }],
        stroke: state.currentStroke,
        strokeWidth: state.currentStrokeWidth,
        opacity: state.currentOpacity
      };
    }

    if (tool === 'line' || tool === 'arrow') {
      return {
        id: utils.uid(tool),
        type: tool,
        x1: snapped.x,
        y1: snapped.y,
        x2: snapped.x,
        y2: snapped.y,
        stroke: state.currentStroke,
        strokeWidth: state.currentStrokeWidth,
        opacity: state.currentOpacity
      };
    }

    if (constants.RECT_LIKE_TYPES.includes(tool)) {
      return {
        id: utils.uid(tool),
        type: tool,
        x: snapped.x,
        y: snapped.y,
        w: 0,
        h: 0,
        stroke: state.currentStroke,
        fill: state.currentFill,
        strokeWidth: state.currentStrokeWidth,
        opacity: state.currentOpacity
      };
    }

    return null;
  }

  async function createTextAt(point) {
    if (!requireOpenActiveLayer()) return;
    const initial = 'Текст';
    const value = await ui.showPromptModal('Додати текст', 'Введіть напис для полотна.', initial);
    if (value === false || !requireOpenActiveLayer()) return;
    pushUndo();
    const snapped = applySnapPoint(point);
    const obj = {
      id: utils.uid('text'),
      type: 'text',
      x: snapped.x,
      y: snapped.y,
      text: value.trim() || initial,
      fill: state.currentFill,
      stroke: state.currentStroke,
      fontSize: state.currentFontSize,
      opacity: state.currentOpacity
    };
    editor.addObject(obj);
    selectObject(obj.id);
    markDirty();
  }

  function updateDraftObject(tool, origin, point) {
    const snappedPoint = applySnapPoint(point);
    const draft = state.draftObject;
    if (!draft) return;

    // Олівець веде лінію по фактичних координатах курсора — див. коментар
    // у createObjectFromTool.
    if (tool === 'pen') {
      const last = draft.points[draft.points.length - 1];
      if (!last || utils.distance(last, point) >= 2) {
        draft.points.push({ x: point.x, y: point.y });
      }
      editor.renderAll();
      return;
    }

    if (tool === 'line' || tool === 'arrow') {
      draft.x2 = snappedPoint.x;
      draft.y2 = snappedPoint.y;
      editor.renderAll();
      return;
    }

    if (constants.RECT_LIKE_TYPES.includes(tool)) {
      const rect = utils.normalizeRect(origin.x, origin.y, snappedPoint.x, snappedPoint.y);
      draft.x = rect.x;
      draft.y = rect.y;
      draft.w = rect.w;
      draft.h = rect.h;
      editor.renderAll();
    }
  }

  function draftIsVisible(draft) {
    if (!draft) return false;
    if (draft.type === 'pen') return (draft.points || []).length > 1;
    if (constants.LINE_TYPES.includes(draft.type)) return Math.abs(draft.x2 - draft.x1) > 2 || Math.abs(draft.y2 - draft.y1) > 2;
    if (constants.RECT_LIKE_TYPES.includes(draft.type)) return draft.w >= constants.MIN_SHAPE_SIZE && draft.h >= constants.MIN_SHAPE_SIZE;
    return true;
  }

  function startDrawing(point) {
    const draft = createObjectFromTool(state.currentTool, point);
    if (!draft || !requireOpenActiveLayer()) return;
    pushUndo();
    state.interaction = {
      mode: 'draw',
      tool: state.currentTool,
      origin: applySnapPoint(point)
    };
    editor.setDraft(draft);
  }

  // Крок undo додається з першою справжньою зміною: звичайний клік історію не засмічує.
  function beginChange(interaction) {
    if (interaction.changed) return;
    pushUndo();
    interaction.changed = true;
  }

  function startMove(point, objectId) {
    if (!editor.isEditable(editor.getObjectById(objectId))) return;
    // Перетягування одного з кількох вибраних рухає всіх; клік без руху лишає тільки його.
    const collapseTo = state.selectedIds.length > 1 && state.selectedIds.includes(objectId) ? objectId : null;
    if (!collapseTo) selectObject(objectId);
    const originals = utils.deepClone(getEditableSelection());
    state.interaction = {
      mode: 'move',
      start: point,
      originals,
      bounds: geometry.union(originals.map(geometry.bounds)),
      collapseTo
    };
  }

  function startHandle(point, handle) {
    const obj = getEditableSelected();
    if (!obj) return;
    state.interaction = {
      mode: handle === 'rotate' ? 'rotate' : 'resize',
      objectId: obj.id,
      handle,
      start: point,
      original: utils.deepClone(obj),
      bounds: geometry.bounds(obj),
      pivot: geometry.pivotOf(obj)
    };
  }

  function startMarquee(point, additive) {
    if (!additive) clearSelection();
    state.interaction = { mode: 'marquee', start: point, box: null, base: [...state.selectedIds] };
  }

  function finishMarquee({ box, base }) {
    const fits = (obj) => {
      const { x, y, w, h } = geometry.bounds(obj);
      // Частину за краєм полотна обвести неможливо, тож вона не рахується.
      const left = utils.clamp(x, 0, state.canvasWidth);
      const top = utils.clamp(y, 0, state.canvasHeight);
      const right = utils.clamp(x + w, 0, state.canvasWidth);
      const bottom = utils.clamp(y + h, 0, state.canvasHeight);
      return left >= box.x && top >= box.y && right <= box.x + box.w && bottom <= box.y + box.h;
    };
    const inside = state.objects.filter((obj) => editor.isEditable(obj) && fits(obj)).map((obj) => obj.id);
    setSelection([...new Set([...base, ...inside])]);
  }

  // Замінює вибраний об'єкт зміненою копією оригіналу: похибки протягом руху не накопичуються.
  function putObject(next) {
    const index = state.objects.findIndex((item) => item.id === next.id);
    if (index !== -1) state.objects[index] = next;
  }

  // Рамка вибору лишається на полотні цілою, тож фігура біля краю не деформується.
  function clampDelta(delta, start, size, limit) {
    const toStart = -start;
    const toEnd = limit - start - size;
    return utils.clamp(delta, Math.min(0, toStart, toEnd), Math.max(0, toStart, toEnd));
  }

  function moveSelection(interaction, point) {
    const { start, bounds } = interaction;
    const dx = clampDelta(applySnap(point.x - start.x), bounds.x, bounds.w, state.canvasWidth);
    const dy = clampDelta(applySnap(point.y - start.y), bounds.y, bounds.h, state.canvasHeight);
    if (!interaction.changed && !dx && !dy) return;
    beginChange(interaction);
    interaction.originals.forEach((original) => putObject(geometry.translate(utils.deepClone(original), dx, dy)));
    editor.renderAll();
  }

  function rotateObject(interaction, point, event) {
    const { original, pivot, start } = interaction;
    const angleTo = (target) => Math.atan2(target.y - pivot.y, target.x - pivot.x) * 180 / Math.PI;
    let degrees = angleTo(point) - angleTo(start);
    if (state.snapToGrid || event?.shiftKey) {
      const own = original.rotation || 0;
      degrees = utils.snap(own + degrees, constants.ROTATION_STEP) - own;
    }
    if (!interaction.changed && Math.abs(degrees) < 0.01) return;
    beginChange(interaction);
    putObject(geometry.rotate(utils.deepClone(original), pivot, degrees));
    editor.renderAll();
  }

  // Група змінює розмір пропорційно від протилежного кута: інакше повернуті фігури й текст
  // усередині перекосилися б, а таких форм модель не має.
  function resizeGroup(interaction, point) {
    const { bounds, handle, original, start } = interaction;
    const west = handle.includes('w');
    const north = handle.includes('n');
    const corner = { x: west ? bounds.x : bounds.x + bounds.w, y: north ? bounds.y : bounds.y + bounds.h };
    const origin = { x: west ? bounds.x + bounds.w : bounds.x, y: north ? bounds.y + bounds.h : bounds.y };
    const target = applySnapPoint({ x: corner.x + point.x - start.x, y: corner.y + point.y - start.y });
    const diagonal = { x: corner.x - origin.x, y: corner.y - origin.y };
    const length = diagonal.x ** 2 + diagonal.y ** 2;
    if (!length) return;
    const wanted = ((target.x - origin.x) * diagonal.x + (target.y - origin.y) * diagonal.y) / length;

    const roomX = bounds.w ? (west ? origin.x : state.canvasWidth - origin.x) / bounds.w : Infinity;
    const roomY = bounds.h ? (north ? origin.y : state.canvasHeight - origin.y) / bounds.h : Infinity;
    const fonts = geometry.leaves([original]).filter((item) => item.type === 'text').map((item) => item.fontSize);
    const max = Math.max(1, Math.min(roomX, roomY, constants.MAX_FONT_SIZE / Math.max(...fonts, 1)));
    const min = Math.min(1, Math.max(constants.MIN_SHAPE_SIZE / Math.max(bounds.w, bounds.h),
      fonts.length ? constants.MIN_FONT_SIZE / Math.min(...fonts) : 0));
    putObject(geometry.scale(utils.deepClone(original), origin, utils.clamp(wanted, min, max)));
    editor.renderAll();
  }

  // Повернута фігура змінює розмір у власних осях, а протилежний край лишається на місці.
  function resizeRotated(interaction, point) {
    const { handle, original, start } = interaction;
    const obj = editor.getObjectById(interaction.objectId);
    if (!obj) return;
    const zero = { x: 0, y: 0 };
    const delta = geometry.rotatePoint({ x: point.x - start.x, y: point.y - start.y }, zero, -original.rotation);
    const west = handle.includes('w') ? Math.min(delta.x, original.w - constants.MIN_SHAPE_SIZE) : 0;
    const east = handle.includes('e') ? Math.max(delta.x, constants.MIN_SHAPE_SIZE - original.w) : 0;
    const north = handle.includes('n') ? Math.min(delta.y, original.h - constants.MIN_SHAPE_SIZE) : 0;
    const south = handle.includes('s') ? Math.max(delta.y, constants.MIN_SHAPE_SIZE - original.h) : 0;
    const shift = geometry.rotatePoint({ x: (west + east) / 2, y: (north + south) / 2 }, zero, original.rotation);
    const center = geometry.boxCenter(original);
    obj.w = original.w - west + east;
    obj.h = original.h - north + south;
    obj.x = center.x + shift.x - obj.w / 2;
    obj.y = center.y + shift.y - obj.h / 2;
    editor.renderAll();
  }

  function resizeRectLike(interaction, point) {
    const obj = editor.getObjectById(interaction.objectId);
    if (!obj) return;
    const original = interaction.original;
    let left = original.x;
    let top = original.y;
    let right = original.x + original.w;
    let bottom = original.y + original.h;

    if (interaction.handle.includes('w')) left = utils.clamp(point.x, 0, right - constants.MIN_SHAPE_SIZE);
    if (interaction.handle.includes('e')) right = utils.clamp(point.x, left + constants.MIN_SHAPE_SIZE, state.canvasWidth);
    if (interaction.handle.includes('n')) top = utils.clamp(point.y, 0, bottom - constants.MIN_SHAPE_SIZE);
    if (interaction.handle.includes('s')) bottom = utils.clamp(point.y, top + constants.MIN_SHAPE_SIZE, state.canvasHeight);

    left = state.snapToGrid ? applySnap(left) : left;
    top = state.snapToGrid ? applySnap(top) : top;
    right = state.snapToGrid ? applySnap(right) : right;
    bottom = state.snapToGrid ? applySnap(bottom) : bottom;

    obj.x = Math.min(left, right - constants.MIN_SHAPE_SIZE);
    obj.y = Math.min(top, bottom - constants.MIN_SHAPE_SIZE);
    obj.w = Math.max(constants.MIN_SHAPE_SIZE, right - left);
    obj.h = Math.max(constants.MIN_SHAPE_SIZE, bottom - top);
    editor.renderAll();
  }

  function resizeLine(interaction, point) {
    const obj = editor.getObjectById(interaction.objectId);
    if (!obj) return;
    const snapped = applySnapPoint(point);
    if (interaction.handle === 'line-start') {
      obj.x1 = snapped.x;
      obj.y1 = snapped.y;
    } else {
      obj.x2 = snapped.x;
      obj.y2 = snapped.y;
    }
    editor.renderAll();
  }

  function resizePen(interaction, point) {
    const obj = editor.getObjectById(interaction.objectId);
    if (!obj) return;
    const original = interaction.original;
    const bounds = utils.pointsBounds(original.points);
    let left = bounds.x;
    let top = bounds.y;
    let right = bounds.x + Math.max(bounds.w, constants.MIN_PEN_SIZE);
    let bottom = bounds.y + Math.max(bounds.h, constants.MIN_PEN_SIZE);

    if (interaction.handle.includes('w')) left = utils.clamp(point.x, 0, right - constants.MIN_PEN_SIZE);
    if (interaction.handle.includes('e')) right = utils.clamp(point.x, left + constants.MIN_PEN_SIZE, state.canvasWidth);
    if (interaction.handle.includes('n')) top = utils.clamp(point.y, 0, bottom - constants.MIN_PEN_SIZE);
    if (interaction.handle.includes('s')) bottom = utils.clamp(point.y, top + constants.MIN_PEN_SIZE, state.canvasHeight);

    left = state.snapToGrid ? applySnap(left) : left;
    top = state.snapToGrid ? applySnap(top) : top;
    right = state.snapToGrid ? applySnap(right) : right;
    bottom = state.snapToGrid ? applySnap(bottom) : bottom;

    const nextBounds = { x: left, y: top, w: Math.max(constants.MIN_PEN_SIZE, right - left), h: Math.max(constants.MIN_PEN_SIZE, bottom - top) };
    obj.points = utils.scalePoints(original.points, { x: bounds.x, y: bounds.y, w: Math.max(bounds.w, 1), h: Math.max(bounds.h, 1) }, nextBounds);
    editor.renderAll();
  }

  function updateInteraction(point, event) {
    const { interaction } = state;
    if (!interaction) return;
    if (interaction.mode === 'draw') {
      updateDraftObject(interaction.tool, interaction.origin, point);
    } else if (interaction.mode === 'move') {
      moveSelection(interaction, point);
    } else if (interaction.mode === 'rotate') {
      rotateObject(interaction, point, event);
    } else if (interaction.mode === 'marquee') {
      interaction.box = utils.normalizeRect(interaction.start.x, interaction.start.y, point.x, point.y);
      editor.renderMarquee(interaction.box);
    } else if (interaction.mode === 'resize') {
      const obj = editor.getObjectById(interaction.objectId);
      if (!obj) return;
      beginChange(interaction);
      if (geometry.isGroup(obj)) resizeGroup(interaction, point);
      else if (obj.rotation) resizeRotated(interaction, point);
      else if (constants.RECT_LIKE_TYPES.includes(obj.type)) resizeRectLike(interaction, point);
      else if (constants.LINE_TYPES.includes(obj.type)) resizeLine(interaction, point);
      else if (constants.POINT_TYPES.includes(obj.type)) resizePen(interaction, point);
    }
  }

  function finishInteraction() {
    const { interaction } = state;
    if (!interaction) return;
    state.interaction = null;
    if (interaction.mode === 'draw') {
      if (draftIsVisible(state.draftObject)) {
        const committed = editor.commitDraft();
        if (committed) selectObject(committed.id);
        markDirty();
      } else {
        editor.clearDraft();
      }
    } else if (interaction.mode === 'marquee') {
      if (interaction.box) finishMarquee(interaction);
    } else if (interaction.changed) {
      markDirty();
    } else if (interaction.collapseTo) {
      selectObject(interaction.collapseTo);
    }
  }

  function hitObjectNode(target) {
    return target.closest ? target.closest('.vector-object') : null;
  }

  function hitHandleNode(target) {
    return target.closest ? target.closest('[data-handle]') : null;
  }

  function runOfficeCommand(command) {
    return window.OfficeShell?.runCommand?.(command) || false;
  }

  function createShellCommands() {
    return {
      new: newProject,
      open: openProject,
      save: saveProject,
      undo: undo,
      redo: redo
    };
  }

  function handleMenuAction(action) {
    switch (action) {
      case 'new-project': runOfficeCommand('new') || newProject(); break;
      case 'open-project': runOfficeCommand('open') || openProject(); break;
      case 'open-starter': openStarter(); break;
      case 'import-svg': importSvg(); break;
      case 'save-project': runOfficeCommand('save') || saveProject(); break;
      case 'save-project-as': saveProject({ saveAs: true }); break;
      case 'export-svg': exportSvg(); break;
      case 'export-png': exportPng(); break;
      case 'print': printProject(); break;
      case 'undo': runOfficeCommand('undo') || undo(); break;
      case 'redo': runOfficeCommand('redo') || redo(); break;
      case 'cut': cutSelected(); break;
      case 'copy': copySelected(); break;
      case 'paste': pasteSelected(); break;
      case 'duplicate': duplicateSelected(); break;
      case 'delete-selected': deleteSelected(); break;
      case 'bring-front': reorderSelected('front'); break;
      case 'send-back': reorderSelected('back'); break;
      case 'select-all': selectAll(); break;
      case 'group-objects': groupSelected(); break;
      case 'ungroup-objects': ungroupSelected(); break;
      case 'rotate-left': rotateSelected(-90); break;
      case 'rotate-right': rotateSelected(90); break;
      case 'align-left': alignSelected('left'); break;
      case 'align-center': alignSelected('center'); break;
      case 'align-right': alignSelected('right'); break;
      case 'align-top': alignSelected('top'); break;
      case 'align-middle': alignSelected('middle'); break;
      case 'align-bottom': alignSelected('bottom'); break;
      case 'edit-text': editSelectedText(); break;
      case 'set-tool-text': setTool('text'); break;
      case 'set-tool-rect': setTool('rect'); break;
      case 'set-tool-ellipse': setTool('ellipse'); break;
      case 'set-tool-line': setTool('line'); break;
      case 'set-tool-arrow': setTool('arrow'); break;
      case 'guide-none': setGuide('none'); break;
      case 'guide-grid': setGuide('grid'); break;
      case 'guide-lines': setGuide('lines'); break;
      case 'toggle-snap': toggleSnap(); break;
      case 'zoom-out': zoomOut(); break;
      case 'zoom-reset': zoomReset(); break;
      case 'zoom-in': zoomIn(); break;
      case 'fit-canvas': fitToWindow(); break;
      case 'toggle-panel': togglePropertiesPanel(); break;
      case 'toggle-objects': ui.toggleObjectsPanel(); break;
      // Налаштування пристрою в спільному shell: малюнок, історію й чернетку не змінює.
      case 'toggle-large-tools': window.OfficeUI?.toggleLargeTools?.(); break;
      case 'object-up': reorderSelected('up'); break;
      case 'object-down': reorderSelected('down'); break;
      case 'object-rename': renameSelected(); break;
      case 'layer-add': addLayer(); break;
      case 'layer-delete': deleteLayer(); break;
      case 'layer-rename': renameLayer(); break;
      case 'layer-up': moveLayer(1); break;
      case 'layer-down': moveLayer(-1); break;
      case 'move-to-active-layer': moveSelectionToActiveLayer(); break;
      case 'show-help':
        ui.showInfoModal('Довідка та поради', `Що вміє редактор
• Редаговані векторні фігури, лінії та стрілки
• Текстові підписи для схем, діаграм і плакатів
• Прив'язка до сітки для акуратної побудови
• Групування: кілька фігур рухаються, повертаються й змінюють розмір як одна
• Шари: нове малюється в активному шарі; шар можна сховати, заблокувати, пересунути
• Експорт у SVG, PNG та друк
• Імпорт простих SVG: фігури, лінії, ламані, контури з прямих відрізків і текст (Файл → Імпортувати SVG…)
• Збереження проєкту у JSON без реєстрації

Поради для уроків
• Щоб вибрати кілька фігур, обведіть їх рамкою або клацайте, утримуючи Shift, а тоді натисніть Ctrl+G
• Намалюйте тло в окремому шарі й заблокуйте його — воно не зсунеться під час роботи
• Для молодших учнів зазвичай достатньо інструментів: Вибір, Лінія, Прямокутник, Еліпс і Текст
• Якщо потрібно акуратно вирівнювати елементи, увімкніть Прив'язку
• Експорт SVG підходить для подальшого редагування, PNG — для вставки в презентації та документи`, '💡');
        break;
      case 'show-shortcuts':
        ui.showInfoModal('Клавіатурні скорочення', 'V — вибір\nP — олівець\nL — лінія\nA — стрілка\nR — прямокутник\nO — еліпс\nD — ромб\nS — зірка\nT — текст\nDelete / Backspace — видалити\nCtrl+Z / Ctrl+Y — скасувати / повернути\nCtrl+A — вибрати все\nShift+клік — додати до вибраного\nCtrl+G / Ctrl+Shift+G — згрупувати / розгрупувати\nCtrl+D — дублювати\nCtrl+C / Ctrl+V — копіювати / вставити\nCtrl+S — зберегти проєкт\nCtrl+Shift+S — зберегти як…\nCtrl+0 — масштаб 100%\nCtrl+\\ — згорнути панель параметрів\nEsc — зняти виділення', '⌨️');
        break;
      case 'show-about':
        ui.showInfoModal('Про ПЛЮС Вектор', 'ПЛЮС Вектор — браузерний векторний редактор для шкільного офісного набору. Інтерфейс узгоджений з іншими програмами Офіс ПЛЮС: кольоровий хедер, верхнє меню, компактна панель інструментів і чисте робоче поле без зайвих бокових підказок. Редактор працює без реєстрації, зберігає проєкти локально та дозволяє експортувати роботи у SVG і PNG.', '🧩');
        break;
      default:
        break;
    }
    ui.closeMenus();
  }

  function bindUi() {
    utils.$('multiSelect').addEventListener('click', () => {
      if (state.currentTool !== 'select') setTool('select');
      state.multiSelect = !state.multiSelect;
      ui.updateToolUI();
    });
    window.OfficeUI?.bindZoom({ get: () => state.zoom * 100, set: percent => setZoom(percent / 100) });
    document.addEventListener('click', (event) => {
      const actionButton = event.target.closest('[data-action]');
      if (actionButton) {
        handleMenuAction(actionButton.dataset.action);
      }
    });

    ui.elements.railTools.forEach((button) => {
      button.addEventListener('click', () => {
        if (button.dataset.toolGroup) setToolGroup(button.dataset.toolGroup);
        else setTool(button.dataset.tool);
      });
    });

    ui.elements.toolChips.forEach((chip) => {
      chip.addEventListener('click', () => setTool(chip.dataset.tool));
    });

    ui.elements.guideButtons.forEach((button) => {
      button.addEventListener('click', () => setGuide(button.dataset.guide));
    });

    ui.elements.strokeTargetBtn.addEventListener('click', () => {
      state.currentColorTarget = 'stroke';
      ui.updateColorUI();
    });
    ui.elements.fillTargetBtn.addEventListener('click', () => {
      state.currentColorTarget = 'fill';
      ui.updateColorUI();
    });

    ui.elements.colorPalette.addEventListener('click', (event) => {
      const swatch = event.target.closest('.color-swatch');
      if (!swatch) return;
      updateColor(swatch.dataset.hex);
    });

    ui.elements.noFillBtn.addEventListener('click', setNoFill);
    ui.elements.nativeColorPicker.addEventListener('input', (event) => updateColor(event.target.value));
    ui.elements.strokeWidthSlider.addEventListener('input', (event) => updateStrokeWidth(event.target.value));
    ui.elements.opacitySlider.addEventListener('input', (event) => updateOpacity(event.target.value));
    ui.elements.fontSizeSlider.addEventListener('input', (event) => updateFontSize(event.target.value));
    if (ui.elements.snapToggleBtn && !ui.elements.snapToggleBtn.matches('[data-action="toggle-snap"]')) {
      ui.elements.snapToggleBtn.addEventListener('click', toggleSnap);
    }

    document.addEventListener('click', (event) => {
      const renameTrigger = event.target.closest('#fileName');
      if (!renameTrigger) return;
      ui.beginRename(() => {
        ui.updateFileNameUI();
        markDirty();
      });
    });

    ui.elements.moveToLayerSelect?.addEventListener('change', (event) => moveSelectionToLayer(event.target.value));

    ui.elements.objectsList?.addEventListener('click', (event) => {
      const layerControl = event.target.closest('[data-layer-action]');
      if (layerControl) {
        const layerId = layerControl.closest('[data-layer-id]').dataset.layerId;
        const layerAction = layerControl.dataset.layerAction;
        if (layerAction === 'select') setActiveLayer(layerId);
        else if (layerAction === 'expand') ui.toggleLayerExpanded(layerId);
        else if (layerAction === 'toggle-hidden') toggleLayerFlag(layerId, 'hidden');
        else if (layerAction === 'toggle-lock') toggleLayerFlag(layerId, 'locked');
        return;
      }
      const control = event.target.closest('[data-object-action]');
      const id = control?.closest('[data-object-id]')?.dataset.objectId;
      if (!control || !id) return;
      const action = control.dataset.objectAction;
      if (action === 'select' && (state.multiSelect || event.shiftKey || event.ctrlKey)) toggleSelected(id);
      else if (action === 'select') selectObject(id);
      else if (action === 'toggle-hidden') toggleObjectFlag(id, 'hidden');
      else if (action === 'toggle-lock') toggleObjectFlag(id, 'locked');
    });

    ui.elements.projectFileInput.addEventListener('change', (event) => {
      handleProjectFile(event.target.files?.[0]);
      event.target.value = '';
    });

    ui.elements.svgFileInput.addEventListener('change', (event) => {
      handleSvgFile(event.target.files?.[0]);
      event.target.value = '';
    });
  }

  function bindCanvas() {
    const svg = ui.elements.drawingSvg;

    svg.addEventListener('pointermove', (event) => {
      const point = utils.getSvgPoint(event, svg, state.canvasWidth, state.canvasHeight);
      state.pointer = point;
      ui.updateCoords(point.x, point.y);
      updateInteraction(point, event);
    });

    svg.addEventListener('pointerdown', async (event) => {
      if (event.button !== undefined && event.button !== 0) return;
      const point = utils.getSvgPoint(event, svg, state.canvasWidth, state.canvasHeight);
      state.pointer = point;
      ui.updateCoords(point.x, point.y);

      const additive = state.multiSelect || event.shiftKey || event.ctrlKey;
      const handle = hitHandleNode(event.target);
      if (handle && state.currentTool === 'select') {
        event.preventDefault();
        startHandle(point, handle.dataset.handle);
        return;
      }

      // Прихований чи заблокований об'єкт полотно не «чіпляє»: клік іде як по фону.
      const hitNode = hitObjectNode(event.target);
      const objectNode = hitNode && editor.isEditable(editor.getObjectById(hitNode.dataset.id)) ? hitNode : null;
      if (objectNode && state.currentTool === 'select') {
        event.preventDefault();
        if (additive) toggleSelected(objectNode.dataset.id);
        else startMove(point, objectNode.dataset.id);
        return;
      }

      if (objectNode) {
        selectObject(objectNode.dataset.id);
        if (getSelectedObject()?.type === 'text' && event.detail >= 2) {
          await editSelectedText();
        }
        return;
      }

      if (state.currentTool === 'select') {
        startMarquee(point, additive);
        return;
      }

      if (state.currentTool === 'text') {
        await createTextAt(point);
        return;
      }

      clearSelection();
      startDrawing(point);
    });

    document.addEventListener('pointerup', () => finishInteraction());
    document.addEventListener('pointercancel', () => {
      if (state.interaction?.changed) markDirty();
      state.interaction = null;
      editor.clearDraft();
    });
  }

  // Власне контекстне меню полотна. Усі пункти викликають ті самі дії, що й головне меню.
  function bindCanvasContextMenu() {
    if (!window.OfficeUI?.bindContextMenu) return;
    window.OfficeUI.bindContextMenu({
      surface: ui.elements.drawingSvg,
      menu: 'canvasContextMenu',
      resolve(event) {
        const hitNode = hitObjectNode(event.target);
        const obj = hitNode ? editor.getObjectById(hitNode.dataset.id) : null;
        if (editor.isSelectable(obj)) {
          if (!state.selectedIds.includes(obj.id)) selectObject(obj.id);
          return { kind: 'object' };
        }
        if (state.selectedObjectId) clearSelection();
        return { kind: 'canvas' };
      },
      prepare(menu, context) {
        const selection = editor.getSelection();
        const editableSelection = getEditableSelection();
        const onObject = context.kind === 'object' && selection.length > 0;
        const editable = editableSelection.length > 0;
        const irrelevant = {
          'edit-text': getSelectedObject()?.type !== 'text',
          'group-objects': editableSelection.length < 2,
          'ungroup-objects': !editableSelection.some(geometry.isGroup),
          'move-to-active-layer': !editor.movableTo(editor.activeLayer()).length
        };
        menu.querySelectorAll('[data-context-action]').forEach((item) => {
          const action = item.dataset.contextAction;
          if (action === 'paste') {
            // Порожній буфер показуємо сірим пунктом: учень бачить, що вставляти поки нічого.
            item.hidden = false;
            item.disabled = !state.clipboard;
            return;
          }
          item.hidden = !onObject || !!irrelevant[action];
          item.disabled = ['cut', 'duplicate', 'delete-selected', 'edit-text'].includes(action) && !editable;
        });
      },
      anchor() {
        const id = state.selectedObjectId;
        const node = id ? ui.elements.drawingSvg.querySelector(`.vector-object[data-id="${CSS.escape(id)}"]`) : null;
        const rect = (node || ui.elements.drawingSvg).getBoundingClientRect();
        return { x: rect.left + rect.width / 2, y: rect.top + Math.min(rect.height / 2, 120) };
      },
      onAction(action) {
        handleMenuAction(action);
      }
    });
  }

  function bindKeyboard() {
    document.addEventListener('keydown', (event) => {
      const target = event.target;
      const typing = target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable
        // Список шарів сам обробляє літери й стрілки, але Ctrl+Z після перенесення має діяти.
        || (target.tagName === 'SELECT' && !event.ctrlKey));
      if (typing) return;
      // Під відкритим вікном документ не змінюється: дія у вікні стосується того, що було видно.
      if (ui.isDialogOpen()) {
        if (event.ctrlKey && ['s', 'o', 'n', 'd', 'g'].includes(window.OfficeUI.shortcutKey(event))) event.preventDefault();
        return;
      }

      if ((event.key === 'Delete' || event.key === 'Backspace') && state.selectedIds.length) {
        event.preventDefault();
        deleteSelected();
        return;
      }

      const key = window.OfficeUI.shortcutKey(event);
      if (event.ctrlKey && !event.altKey && key === 'g') {
        event.preventDefault();
        if (event.shiftKey) ungroupSelected();
        else groupSelected();
        return;
      }
      if (event.ctrlKey && !event.altKey && key === 'a') {
        event.preventDefault();
        selectAll();
        return;
      }

      if (event.ctrlKey && key === 'z') {
        event.preventDefault();
        runOfficeCommand('undo') || undo();
        return;
      }
      if (event.ctrlKey && key === 'y') {
        event.preventDefault();
        runOfficeCommand('redo') || redo();
        return;
      }
      if (event.ctrlKey && event.shiftKey && key === 's') {
        event.preventDefault();
        saveProject({ saveAs: true });
        return;
      }
      if (event.ctrlKey && key === 's') {
        event.preventDefault();
        runOfficeCommand('save') || saveProject();
        return;
      }
      if (event.ctrlKey && key === 'o') {
        event.preventDefault();
        runOfficeCommand('open') || openProject();
        return;
      }
      if (event.ctrlKey && key === 'n') {
        event.preventDefault();
        runOfficeCommand('new') || newProject();
        return;
      }
      if (event.ctrlKey && key === '\\') {
        event.preventDefault();
        togglePropertiesPanel();
        return;
      }
      if (event.ctrlKey && event.key === '0') {
        event.preventDefault();
        zoomReset();
        return;
      }
      if (event.ctrlKey && key === 'd') {
        event.preventDefault();
        duplicateSelected();
        return;
      }
      if (event.ctrlKey && key === 'c') {
        event.preventDefault();
        copySelected();
        return;
      }
      if (event.ctrlKey && key === 'v') {
        event.preventDefault();
        pasteSelected();
        return;
      }
      if (event.key === 'Escape') {
        state.multiSelect = false;
        ui.updateToolUI();
        clearSelection();
        ui.closeMenus();
        return;
      }

      const toolHotkeys = {
        v: 'select', p: 'pen', l: 'line', a: 'arrow', r: 'rect', o: 'ellipse', d: 'diamond', s: 'star', t: 'text'
      };
      const hotTool = toolHotkeys[key];
      if (hotTool && !event.ctrlKey && !event.altKey && !event.metaKey) {
        event.preventDefault();
        setTool(hotTool);
      }
    });
  }

  // Чернетка теж проходить нормалізацію: сховище браузера могло бути змінене
  // ззовні, а формат — застаріти між версіями редактора.
  async function tryRestoreAutosave() {
    const seqAtStart = userActionSeq;
    let raw;
    try {
      raw = await vectorStorage.loadDraft();
    } catch (error) {
      console.warn('Не вдалося прочитати чернетку.', error);
      return;
    }
    if (!raw) return;
    // Будь-яка дія користувача за час читання зі сховища скасовує відновлення:
    // його робота важливіша за чернетку.
    if (userActionSeq !== seqAtStart) {
      await vectorStorage.startNewDraft();
      persistDraft();
      return;
    }
    const payload = projectIo.normalizeProject(raw);
    if (!payload) {
      console.warn('Чернетку відхилено: не відповідає формату проєкту.');
      return;
    }
    restorePayload(payload);
    // Чернетка — ще не файл: до збереження закриття вкладки попереджає.
    state.unsavedChanges = true;
    ui.updateAll();
  }

  function initVectorEditor() {
    const elements = ui.init();
    editor.onRender = () => ui.renderObjectsList();
    editor.init(elements);
    editor.resizeArtboard(state.canvasWidth, state.canvasHeight);
    bindUi();
    window.OfficeShell?.warnUnsaved?.(() => state.unsavedChanges);
    bindCanvas();
    bindCanvasContextMenu();
    bindKeyboard();
    ui.updateAll();
    // Асинхронне сховище не блокує показ редактора; відновлення саме оновить UI.
    window.ArtVector.draftRestored = tryRestoreAutosave();
  }

  // Boot має відбутися РІВНО один раз. Раніше тут стояв `bootEditor(...) ?? fallback`,
  // але синхронний initVectorEditor повертає undefined — тож fallback спрацьовував
  // завжди, редактор ініціалізувався двічі й кожен слухач вішався двічі
  // (один клік = дві дії). Перевіряємо наявність shell явно.
  window.VectorApp.boot = () => {
    if (window.OfficeShell?.bootEditor) {
      window.OfficeShell.bootEditor({
        source: 'vector',
        commands: createShellCommands,
        boot: initVectorEditor
      });
      return;
    }
    window.OfficeUI?.registerCommands?.(createShellCommands(), { source: 'vector' });
    initVectorEditor();
  };
})();
