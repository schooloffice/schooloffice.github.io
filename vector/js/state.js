'use strict';

window.ArtVector = window.ArtVector || {};

(() => {
  const { constants } = window.ArtVector;

  window.ArtVector.state = {
    fileName: constants.DEFAULT_FILE_NAME,
    canvasWidth: constants.DEFAULT_CANVAS_WIDTH,
    canvasHeight: constants.DEFAULT_CANVAS_HEIGHT,
    zoom: 1,
    guideMode: 'grid',
    snapToGrid: true,

    currentTool: 'select',
    currentColorTarget: 'stroke',
    currentStroke: '#1f2937',
    currentFill: 'none',
    currentStrokeWidth: 3,
    currentOpacity: 100,
    currentFontSize: 32,

    // Шари знизу вгору. Порядок objects завжди йде за порядком шарів, тож сам масив
    // лишається порядком малювання; шар об'єкта — поле layerId (лише верхній рівень, не члени груп).
    layers: [constants.defaultLayer()],
    activeLayerId: constants.DEFAULT_LAYER_ID,
    objects: [],
    // Вибрані об'єкти верхнього рівня. Члени групи окремо не вибираються.
    selectedIds: [],
    // Останній вибраний; запис замінює весь вибір одним об'єктом (або знімає його).
    get selectedObjectId() {
      return this.selectedIds[this.selectedIds.length - 1] || null;
    },
    set selectedObjectId(id) {
      this.selectedIds = id ? [id] : [];
    },
    draftObject: null,
    interaction: null,
    clipboard: null,

    undoStack: [],
    redoStack: [],
    unsavedChanges: false,
    suppressAutosave: false,

    pointer: { x: 0, y: 0 }
  };
})();
