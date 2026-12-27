'use strict';

window.ArtVector = window.ArtVector || {};

// P0-валідація недовіреного project-файлу (див. PROJECT_DIRECTION.md §8).
// Файл проєкту — це JSON, який учень може отримати звідки завгодно, тому перед
// потраплянням у state він проходить повну нормалізацію: allowlist типів,
// межі кількості й розмірів, санітизація кольорів і рядків. Нормалізатор
// БУДУЄ нові об'єкти з дозволених полів, а не «чистить» вхідні — так у стан не
// потрапляють сторонні ключі.
(() => {
  const { utils, constants, geometry } = window.ArtVector;

  const PROJECT_FORMAT = 'art-vector-project';
  // Версія 2 додала тип polygon (багатокутник з імпорту SVG): старіший редактор відхилить
  // такий файл із поясненням замість того, щоб мовчки загубити фігури.
  // Версія 3 додала групи (type: 'group', вкладений масив objects) і поле rotation.
  // Версія 4 додала шари: layers, activeLayerId і layerId об'єкта. Файли без них — один шар.
  const PROJECT_VERSION = 4;

  const LIMITS = {
    MAX_FILE_BYTES: 8 * 1024 * 1024,
    MAX_FILE_CHARS: 8 * 1024 * 1024,
    // Рахуються всі об'єкти файла разом із групами та їхніми членами.
    MAX_OBJECTS: 2000,
    MAX_GROUP_DEPTH: 8,
    MAX_LAYERS: 30,
    MAX_PEN_POINTS: 4000,
    MAX_TOTAL_PEN_POINTS: 60000,
    MAX_TEXT_LENGTH: 5000,
    MAX_TEXT_LINES: 200,
    MAX_NAME_LENGTH: 100,
    MAX_OBJECT_NAME_LENGTH: 60,
    MIN_CANVAS: 100,
    MAX_CANVAS: 10000,
    // Окрема межа площі: 10000×10000 проходить по сторонах, але PNG-експорт і друк
    // створюють canvas на 100 млн пікселів (~400 МБ RGBA) і вішають вкладку.
    // Значення узгоджене з paint MAX_DOC_PIXELS (16 Мп).
    MAX_CANVAS_PIXELS: 16777216,
    MAX_COORD: 40000,
    MIN_STROKE_WIDTH: 0.5,
    MAX_STROKE_WIDTH: 200,
    MIN_FONT_SIZE: constants.MIN_FONT_SIZE,
    MAX_FONT_SIZE: constants.MAX_FONT_SIZE
  };

  const OBJECT_TYPES = ['rect', 'ellipse', 'triangle', 'diamond', 'star', 'line', 'arrow', 'pen', 'polygon', 'text', 'group'];
  const GUIDE_MODES = ['none', 'grid', 'lines'];
  const HEX_COLOR = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;
  const SAFE_ID = /^[A-Za-z0-9_-]{1,64}$/;

  const DEFAULT_STROKE = '#1f2937';

  // Дозволені лише `none` і hex — жодних `url(...)`, `rgb(...)` чи довільних
  // рядків, які потім опиняться в SVG-атрибуті.
  function sanitizeColor(value, fallback) {
    if (typeof value !== 'string') return fallback;
    const trimmed = value.trim();
    if (trimmed.toLowerCase() === 'none') return 'none';
    return HEX_COLOR.test(trimmed) ? trimmed.toLowerCase() : fallback;
  }

  function clampNumber(value, min, max, fallback) {
    const numeric = Number(value);
    if (!Number.isFinite(numeric)) return fallback;
    return utils.clamp(numeric, min, max);
  }

  function clampCoord(value, fallback = 0) {
    return clampNumber(value, -LIMITS.MAX_COORD, LIMITS.MAX_COORD, fallback);
  }

  function clampSpan(value, fallback = 0) {
    return clampNumber(value, 0, LIMITS.MAX_COORD, fallback);
  }

  function stripControlChars(value) {
    let out = '';
    for (const char of value) {
      const code = char.codePointAt(0);
      if (code >= 32 && code !== 127) out += char;
    }
    return out;
  }

  // XML 1.0 забороняє більшість керівних символів навіть у екранованому вигляді.
  // Якщо вони доживуть до тексту, XMLSerializer видасть їх у SVG як є, і
  // експортований файл стане невалідним XML (а PNG-експорт, який рендерить той
  // самий SVG, просто не завантажиться). Дозволені: TAB, LF, CR.
  function stripXmlInvalidChars(value) {
    let out = '';
    for (const char of value) {
      const code = char.codePointAt(0);
      const allowed = code === 0x09 || code === 0x0a || code === 0x0d
        || (code >= 0x20 && code <= 0xd7ff)
        || (code >= 0xe000 && code <= 0xfffd)
        || code >= 0x10000;
      if (allowed) out += char;
    }
    return out;
  }

  function sanitizeName(value, fallback) {
    if (typeof value !== 'string') return fallback;
    // Керівні символи ламають назву файла й статус-бар.
    const cleaned = stripControlChars(value).trim();
    return cleaned ? cleaned.slice(0, LIMITS.MAX_NAME_LENGTH) : fallback;
  }

  // Назва об'єкта для панелі «Шари»: лише підпис в інтерфейсі, у SVG не потрапляє.
  function sanitizeObjectName(value) {
    if (typeof value !== 'string') return '';
    return stripControlChars(value).trim().slice(0, LIMITS.MAX_OBJECT_NAME_LENGTH);
  }

  function sanitizeText(value) {
    const raw = stripXmlInvalidChars(typeof value === 'string' ? value : '');
    const lines = raw.replace(/\r/g, '').split('\n').slice(0, LIMITS.MAX_TEXT_LINES);
    return lines.join('\n').slice(0, LIMITS.MAX_TEXT_LENGTH);
  }

  function sanitizeId(value, type, seenIds) {
    const candidate = typeof value === 'string' && SAFE_ID.test(value) && !seenIds.has(value)
      ? value
      : utils.uid(type);
    seenIds.add(candidate);
    return candidate;
  }

  function normalizeCommon(raw, type, seenIds) {
    return {
      id: sanitizeId(raw.id, type, seenIds),
      type,
      stroke: sanitizeColor(raw.stroke, DEFAULT_STROKE),
      fill: sanitizeColor(raw.fill, 'none'),
      strokeWidth: clampNumber(raw.strokeWidth, LIMITS.MIN_STROKE_WIDTH, LIMITS.MAX_STROKE_WIDTH, 3),
      opacity: clampNumber(raw.opacity, 0, 100, 100),
      // Старі файли без цих полів відкриваються видимими й незаблокованими.
      name: sanitizeObjectName(raw.name),
      hidden: raw.hidden === true,
      locked: raw.locked === true
    };
  }

  function normalizePoints(raw) {
    if (!Array.isArray(raw)) return [];
    const points = [];
    for (const point of raw.slice(0, LIMITS.MAX_PEN_POINTS)) {
      if (!point || typeof point !== 'object') continue;
      const x = Number(point.x);
      const y = Number(point.y);
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      points.push({ x: clampCoord(x), y: clampCoord(y) });
    }
    return points;
  }

  // Група — дерево: члени лежать у самій групі, тож посилань на id, яких немає, не буває.
  // Чернетка може містити цикл (structured clone його зберігає): його зупиняє межа глибини.
  function normalizeGroup(raw, seenIds, budget, depth) {
    if (depth > LIMITS.MAX_GROUP_DEPTH) {
      budget.exceeded = true;
      return null;
    }
    if (!Array.isArray(raw.objects)) return null;
    const { id, name, hidden, locked } = normalizeCommon(raw, 'group', seenIds);
    const objects = [];
    for (const item of raw.objects) {
      const member = normalizeObject(item, seenIds, budget, depth + 1);
      if (budget.exceeded) return null;
      // Блокування має лише група загалом: член групи окремо не редагується.
      if (member) objects.push(Object.assign(member, { locked: false }));
    }
    if (!objects.length) return null;
    const group = { id, type: 'group', name, hidden, locked, objects };
    if (objects.length > 1) return group;
    // Група з одного об'єкта нічого не групує: лишається сам об'єкт.
    const [member] = geometry.releaseMembers(group);
    return { ...member, name: member.name || name, locked };
  }

  // Повертає нормалізований об'єкт або null, якщо його треба відкинути. budget рахує об'єкти й
  // точки всього файла; перевищення межі позначає exceeded — такий файл відхиляється цілком.
  function normalizeObject(raw, seenIds, budget = { objects: 0, points: 0, exceeded: false }, depth = 1) {
    budget.objects += 1;
    if (budget.objects > LIMITS.MAX_OBJECTS) budget.exceeded = true;
    if (budget.exceeded) return null;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const type = typeof raw.type === 'string' ? raw.type : '';
    if (!OBJECT_TYPES.includes(type)) return null;
    if (type === 'group') return normalizeGroup(raw, seenIds, budget, depth);

    const object = normalizeCommon(raw, type, seenIds);

    if (constants.RECT_LIKE_TYPES.includes(type)) {
      object.x = clampCoord(raw.x);
      object.y = clampCoord(raw.y);
      object.w = clampSpan(raw.w, constants.MIN_SHAPE_SIZE);
      object.h = clampSpan(raw.h, constants.MIN_SHAPE_SIZE);
      if (Number.isFinite(raw.rotation)) geometry.setRotation(object, raw.rotation);
      return object;
    }

    if (constants.LINE_TYPES.includes(type)) {
      object.x1 = clampCoord(raw.x1);
      object.y1 = clampCoord(raw.y1);
      object.x2 = clampCoord(raw.x2);
      object.y2 = clampCoord(raw.y2);
      return object;
    }

    if (constants.POINT_TYPES.includes(type)) {
      object.points = normalizePoints(raw.points);
      budget.points += object.points.length;
      if (budget.points > LIMITS.MAX_TOTAL_PEN_POINTS) budget.exceeded = true;
      // Олівцю потрібні щонайменше два вузли, багатокутнику — три: менше нічого не малює.
      return object.points.length >= (type === 'polygon' ? 3 : 2) ? object : null;
    }

    object.x = clampCoord(raw.x);
    object.y = clampCoord(raw.y);
    object.fontSize = clampNumber(raw.fontSize, LIMITS.MIN_FONT_SIZE, LIMITS.MAX_FONT_SIZE, 32);
    object.text = sanitizeText(raw.text);
    if (Number.isFinite(raw.rotation)) geometry.setRotation(object, raw.rotation);
    return object;
  }

  // Шари знизу вгору або null, якщо файл не можна приймати. Без жодного придатного шару малюнок
  // отримує один типовий; повторюваний id отримує нове значення, а об'єкти лишаються в першому.
  function normalizeLayers(raw) {
    if (raw === undefined) return [constants.defaultLayer()];
    if (!Array.isArray(raw) || raw.length > LIMITS.MAX_LAYERS) return null;
    const seenIds = new Set();
    const layers = raw
      .filter((item) => item && typeof item === 'object' && !Array.isArray(item))
      .map((item, index) => ({
        id: sanitizeId(item.id, 'layer', seenIds),
        name: sanitizeObjectName(item.name) || `${constants.LAYER_LABEL} ${index + 1}`,
        hidden: item.hidden === true,
        locked: item.locked === true
      }));
    return layers.length ? layers : [constants.defaultLayer()];
  }

  // Повертає нормалізований payload або null, якщо файл структурно некоректний
  // чи виходить за межі. Окремі зіпсовані об'єкти відкидаються тихо, але
  // перевищення лімітів файла — це відмова, щоб учень бачив причину.
  function normalizeProject(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    if (raw.format !== undefined && raw.format !== PROJECT_FORMAT) return null;
    if (raw.version !== undefined && !(Number.isInteger(raw.version) && raw.version <= PROJECT_VERSION)) return null;

    const rawObjects = raw.objects === undefined ? [] : raw.objects;
    if (!Array.isArray(rawObjects)) return null;
    if (rawObjects.length > LIMITS.MAX_OBJECTS) return null;

    const layers = normalizeLayers(raw.layers);
    if (!layers) return null;
    const objectsByLayer = new Map(layers.map((layer) => [layer.id, []]));

    const seenIds = new Set();
    const budget = { objects: 0, points: 0, exceeded: false };
    for (const item of rawObjects) {
      const normalized = normalizeObject(item, seenIds, budget);
      if (budget.exceeded) return null;
      if (!normalized) continue;
      // Об'єкт без шару або з невідомим шаром потрапляє в найнижчий.
      normalized.layerId = objectsByLayer.has(item.layerId) ? item.layerId : layers[0].id;
      objectsByLayer.get(normalized.layerId).push(normalized);
    }
    const objects = layers.flatMap((layer) => objectsByLayer.get(layer.id));

    const canvasWidth = clampNumber(raw.canvasWidth, LIMITS.MIN_CANVAS, LIMITS.MAX_CANVAS, constants.DEFAULT_CANVAS_WIDTH);
    const canvasHeight = clampNumber(raw.canvasHeight, LIMITS.MIN_CANVAS, LIMITS.MAX_CANVAS, constants.DEFAULT_CANVAS_HEIGHT);
    if (canvasWidth * canvasHeight > LIMITS.MAX_CANVAS_PIXELS) return null;

    const guideMode = GUIDE_MODES.includes(raw.guideMode) ? raw.guideMode : 'grid';
    const currentTool = Object.prototype.hasOwnProperty.call(constants.TOOLS, raw.currentTool)
      ? raw.currentTool
      : 'select';

    return {
      format: PROJECT_FORMAT,
      version: PROJECT_VERSION,
      fileName: sanitizeName(raw.fileName, constants.DEFAULT_FILE_NAME),
      canvasWidth,
      canvasHeight,
      guideMode,
      snapToGrid: typeof raw.snapToGrid === 'boolean' ? raw.snapToGrid : true,
      currentTool,
      currentStroke: sanitizeColor(raw.currentStroke, DEFAULT_STROKE),
      currentFill: sanitizeColor(raw.currentFill, 'none'),
      currentStrokeWidth: clampNumber(raw.currentStrokeWidth, LIMITS.MIN_STROKE_WIDTH, LIMITS.MAX_STROKE_WIDTH, 3),
      currentOpacity: clampNumber(raw.currentOpacity, 0, 100, 100),
      currentFontSize: clampNumber(raw.currentFontSize, LIMITS.MIN_FONT_SIZE, LIMITS.MAX_FONT_SIZE, 32),
      layers,
      activeLayerId: objectsByLayer.has(raw.activeLayerId) ? raw.activeLayerId : layers[layers.length - 1].id,
      objects
    };
  }

  // Єдина точка входу для тексту з файла: розмір -> JSON -> схема.
  function parseProjectText(text) {
    const source = String(text || '');
    if (source.length > LIMITS.MAX_FILE_CHARS) {
      return { ok: false, reason: 'too-large', payload: null };
    }
    let raw;
    try {
      raw = JSON.parse(source);
    } catch {
      return { ok: false, reason: 'not-json', payload: null };
    }
    const payload = normalizeProject(raw);
    return payload ? { ok: true, reason: null, payload } : { ok: false, reason: 'schema', payload: null };
  }

  window.ArtVector.projectIo = {
    PROJECT_FORMAT,
    PROJECT_VERSION,
    LIMITS,
    OBJECT_TYPES,
    sanitizeColor,
    sanitizeObjectName,
    normalizeObject,
    normalizeProject,
    parseProjectText
  };
})();
