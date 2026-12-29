'use strict';

window.ArtVector = window.ArtVector || {};

window.ArtVector.constants = {
  STORAGE_KEY: 'art_vector_draft_v1',
  PANEL_STATE_KEY: 'art_vector_panel_v1',
  MAX_UNDO: 60,
  DEFAULT_FILE_NAME: 'векторний_малюнок',
  DEFAULT_CANVAS_WIDTH: 1200,
  DEFAULT_CANVAS_HEIGHT: 700,
  DEFAULT_LAYER_ID: 'layer_1',
  LAYER_LABEL: 'Шар',
  // Єдиний шар нового малюнка й файлів, збережених до появи шарів.
  defaultLayer() {
    return { id: 'layer_1', name: 'Шар 1', hidden: false, locked: false };
  },
  GRID_SIZE: 20,
  MIN_SHAPE_SIZE: 12,
  // Крок повороту (градуси), коли ввімкнено прив'язку або натиснуто Shift.
  ROTATION_STEP: 15,
  MIN_TEXT_SIZE: 12,
  MIN_PEN_SIZE: 8,
  ZOOM_STEPS: [0.5, 0.75, 1, 1.25, 1.5, 2],
  COLOR_PALETTE: [
    '#111827', '#475569', '#ef4444', '#f97316', '#f59e0b', '#eab308',
    '#84cc16', '#22c55e', '#14b8a6', '#06b6d4', '#3b82f6', '#6366f1',
    '#8b5cf6', '#ec4899', '#fda4af', '#ffffff'
  ],
  TOOLS: {
    select: { label: 'Вибір', icon: 'oi oi-mouse-pointer-2' },
    pen: { label: 'Олівець', icon: 'oi oi-pencil' },
    line: { label: 'Лінія', icon: 'oi oi-minus' },
    arrow: { label: 'Стрілка', icon: 'oi oi-arrow-right' },
    rect: { label: 'Прямокутник', icon: 'oi oi-square' },
    ellipse: { label: 'Еліпс', icon: 'oi oi-circle' },
    triangle: { label: 'Трикутник', icon: 'oi oi-triangle' },
    diamond: { label: 'Ромб', icon: 'oi oi-diamond' },
    star: { label: 'Зірка', icon: 'oi oi-star' },
    ...window.OfficeShapes,
    text: { label: 'Текст', icon: 'oi oi-type' }
  },
  // Групи інструментів для лівої rail: кнопка групи вмикає останній обраний
  // підінструмент, а конкретний вибір робиться чипами в панелі параметрів.
  TOOL_GROUPS: {
    line: ['line', 'arrow'],
    shape: ['rect', 'ellipse', 'triangle', 'diamond', 'star', ...Object.keys(window.OfficeShapes)]
  },
  getToolGroup(tool) {
    const groups = window.ArtVector.constants.TOOL_GROUPS;
    return Object.keys(groups).find((name) => groups[name].includes(tool)) || null;
  },
  GUIDE_LABELS: {
    none: 'Немає',
    grid: 'Сітка',
    lines: 'Рядки'
  },
  RECT_LIKE_TYPES: ['rect', 'ellipse', 'triangle', 'diamond', 'star', ...Object.keys(window.OfficeShapes)],
  LINE_TYPES: ['line', 'arrow'],
  // Об'єкти з довільними вузлами: олівець (незамкнений контур) і багатокутник з імпорту SVG.
  POINT_TYPES: ['pen', 'polygon'],
  // Дозволений діапазон розміру тексту: спільний для валідатора й масштабування груп.
  MIN_FONT_SIZE: 4,
  MAX_FONT_SIZE: 400,
  // Типові назви в панелі «Шари».
  OBJECT_LABELS: {
    rect: 'Прямокутник',
    ellipse: 'Еліпс',
    triangle: 'Трикутник',
    diamond: 'Ромб',
    star: 'Зірка',
    line: 'Лінія',
    arrow: 'Стрілка',
    pen: 'Малюнок олівцем',
    polygon: 'Багатокутник',
    text: 'Текст',
    group: 'Група'
  },
  // Іконки панелі «Шари» для типів, яких немає серед інструментів.
  OBJECT_ICONS: {
    polygon: 'oi oi-vector-polygon',
    group: 'oi oi-group'
  }
};
