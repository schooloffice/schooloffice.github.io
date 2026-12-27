'use strict';
/* formats/docx-import.js — власне читання DOCX (WordprocessingML за ECMA-376) з оформленням */

// ZIP розпаковує DecompressionStream браузера, XML розбирає DOMParser без DTD. Результат — HTML
// документа, налаштування сторінки, колонтитули й перелік того, що не перенеслося. HTML
// недовірений: далі його чистить ArtSanitize (formats/docx.js). Зовнішні ресурси не завантажуються.
const ArtDocxImport = (() => {
  const MB = 1024 * 1024;
  const LIMITS = Object.freeze({
    MAX_ENTRIES: 4000,
    MAX_TOTAL_BYTES: 150 * MB,
    MAX_XML_BYTES: 32 * MB,
    MAX_IMAGE_BYTES: 16 * MB,
    MAX_IMAGES_BYTES: 48 * MB,
    MAX_COMPRESSION_RATIO: 200,
    MAX_XML_NODES: 600000,
    MAX_DEPTH: 40
  });
  const TWIPS_PER_CM = 1440 / 2.54;
  const TWIPS_PER_PX = 15;
  const EMU_PER_PX = 9525;
  // Одинарний інтервал Word для типових шрифтів ≈ 1,15 висоти кегля CSS.
  const SINGLE_LINE_HEIGHT = 1.15;
  const DEFAULT_FONT = 'Times New Roman';
  const DEFAULT_HALF_POINTS = 28;
  const PAGE_SIZES_CM = { a4: [21, 29.7], a5: [14.8, 21], letter: [21.6, 27.9] };
  // Назви виділення Word → палітра редактора; _wordHighlight в експорті повертає ту саму назву.
  const HIGHLIGHTS = {
    yellow: '#fef08a', red: '#fecaca', blue: '#bfdbfe', green: '#bbf7d0', magenta: '#fbcfe8', cyan: '#a5f3fc',
    lightGray: '#e5e7eb', darkGray: '#808080', white: '#ffffff', black: '#000000', darkRed: '#800000',
    darkYellow: '#808000', darkGreen: '#008000', darkCyan: '#008080', darkBlue: '#000080', darkMagenta: '#800080'
  };
  const MAX_COLUMNS = 63; // стільки стовпців таблиці дозволяє Word
  const BORDER_SIDES = ['top', 'right', 'bottom', 'left'];
  const NO_LINE = Object.freeze({ px: 0, css: 'hidden' });
  const BORDER_STYLES = new Map([
    ['single', 'solid'], ['thick', 'solid'], ['dashed', 'dashed'], ['dashSmallGap', 'dashed'], ['dotted', 'dotted'], ['double', 'double']
  ]);
  const NOTICES = {
    images: 'Частину зображень чи діаграм не перенесено: формат не підтримується або файл посилається на зовнішню адресу.',
    floating: 'Плаваючі зображення відкрито в тексті: їхнє точне розташування не переноситься.',
    textbox: 'Написи відкрито звичайними абзацами.',
    math: 'Формули відкрито текстом в один рядок, наприклад x^2+1/2.',
    effects: 'Ефекти літер (капітель, контур, тінь) не переносяться.',
    revisions: 'Документ містить записані виправлення: показано текст після них.',
    comments: 'Коментарі не переносяться.',
    notes: 'Виноски перенесено в кінець документа.',
    toc: 'Зміст відкрито звичайним текстом. Новий вставляє «Вставка → Зміст».',
    listFormat: 'Номери списків показано звичайними числами: літери, римські цифри, дужки й номери на зразок 1.1 не переносяться.',
    listContinue: 'Нумерація списків, перерваних текстом, починається з 1.',
    headingNumbers: 'Автоматичні номери заголовків не переносяться.',
    pageSize: 'Розмір паперу не підтримується: документ відкрито на A4.',
    columns: 'Показано не більше трьох колонок.',
    continuous: 'Розділи, що починалися посеред сторінки, починаються з нової.',
    bands: 'Колонтитули спрощено: лишився один текст для всіх сторінок без зображень.',
    decor: 'Рамки й заливка абзаців не переносяться.',
    tabs: 'Позиції табуляції спрощено: текст після табуляції може зміститися.',
    tableStyle: 'Стиль таблиць спрощено: окреме оформлення рядків і стовпців, діагональні й фігурні лінії не переносяться.',
    embedded: 'Вставлений документ не перенесено.'
  };

  // Повідомлення цієї помилки показуємо користувачеві; решту помилок formats/docx.js називає сам.
  class DocxImportError extends Error {
    constructor(message) {
      super(message);
      this.name = 'DocxImportError';
    }
  }

  // ── ZIP ─────────────────────────────────────
  function _openZip(buffer) {
    const bytes = new Uint8Array(buffer);
    const view = new DataView(buffer);
    let end = bytes.length - 22;
    while (end >= Math.max(0, bytes.length - 65557) && view.getUint32(end, true) !== 0x06054b50) end -= 1;
    if (end < 0 || view.getUint32(end, true) !== 0x06054b50) throw new DocxImportError('файл не є архівом DOCX або пошкоджений');
    const count = view.getUint16(end + 10, true);
    if (count > LIMITS.MAX_ENTRIES) throw new DocxImportError('файл містить забагато внутрішніх частин');
    const entries = new Map();
    const decoder = new TextDecoder();
    let offset = view.getUint32(end + 16, true);
    let total = 0;
    for (let index = 0; index < count; index += 1) {
      if (offset + 46 > end || view.getUint32(offset, true) !== 0x02014b50) throw new DocxImportError('архів пошкоджено');
      const nameLength = view.getUint16(offset + 28, true);
      const entry = {
        encrypted: (view.getUint16(offset + 8, true) & 1) === 1,
        method: view.getUint16(offset + 10, true),
        packed: view.getUint32(offset + 20, true),
        size: view.getUint32(offset + 24, true),
        local: view.getUint32(offset + 42, true)
      };
      total += entry.size;
      if (total > LIMITS.MAX_TOTAL_BYTES || (entry.size > MB && entry.size > entry.packed * LIMITS.MAX_COMPRESSION_RATIO)) {
        throw new DocxImportError('розпакований вміст файлу завеликий');
      }
      entries.set(decoder.decode(bytes.subarray(offset + 46, offset + 46 + nameLength)), entry);
      offset += 46 + nameLength + view.getUint16(offset + 30, true) + view.getUint16(offset + 32, true);
    }
    return { bytes, view, entries };
  }

  // Розпакування з жорсткою межею: розміру із заголовка не довіряємо.
  async function _readEntry(zip, name, maxBytes) {
    const entry = zip.entries.get(name);
    if (!entry) return null;
    if (entry.encrypted) throw new DocxImportError('зашифровані файли не підтримуються');
    if (entry.size > maxBytes) throw new DocxImportError('частина файлу завелика');
    if (entry.local + 30 > zip.bytes.length) throw new DocxImportError('архів пошкоджено');
    const start = entry.local + 30 + zip.view.getUint16(entry.local + 26, true) + zip.view.getUint16(entry.local + 28, true);
    const packed = zip.bytes.subarray(start, start + entry.packed);
    if (entry.method === 0) return packed;
    if (entry.method !== 8 || typeof DecompressionStream !== 'function') throw new DocxImportError('браузер не може розпакувати файл');
    const reader = new Blob([packed]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
    const chunks = [];
    let length = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > maxBytes) {
        await reader.cancel().catch(() => {});
        throw new DocxImportError('розпакований вміст файлу завеликий');
      }
      chunks.push(value);
    }
    const out = new Uint8Array(length);
    let at = 0;
    chunks.forEach(chunk => { out.set(chunk, at); at += chunk.byteLength; });
    return out;
  }

  async function _readXml(zip, name) {
    const bytes = await _readEntry(zip, name, LIMITS.MAX_XML_BYTES);
    if (!bytes) return null;
    const utf16 = (bytes[0] === 0xff && bytes[1] === 0xfe) ? 'utf-16le' : (bytes[0] === 0xfe && bytes[1] === 0xff) ? 'utf-16be' : 'utf-8';
    const source = new TextDecoder(utf16).decode(bytes);
    if (/<!(?:DOCTYPE|ENTITY)/i.test(source)) throw new DocxImportError('файл містить оголошення, яких не може бути в DOCX');
    if ((source.match(/</g) || []).length > LIMITS.MAX_XML_NODES * 2) throw new DocxImportError('документ надто складний');
    const xml = new DOMParser().parseFromString(source, 'application/xml');
    if (xml.getElementsByTagName('parsererror').length) throw new DocxImportError(`частину ${name} пошкоджено`);
    return xml.documentElement;
  }

  // ── XML-помічники: за локальними іменами, щоб читати і Transitional, і Strict ──
  const kids = (node, name) => (node ? [...node.children].filter(child => !name || child.localName === name) : []);
  const kid = (node, name) => {
    for (let child = node?.firstElementChild; child; child = child.nextElementSibling) if (child.localName === name) return child;
    return null;
  };
  const all = (node, name) => (node ? [...node.getElementsByTagNameNS('*', name)] : []);
  function attr(node, name) {
    if (!node) return null;
    const direct = node.getAttribute(`w:${name}`);
    if (direct !== null) return direct;
    for (const item of node.attributes) if (item.localName === name) return item.value;
    return null;
  }
  const val = (node, name) => attr(kid(node, name), 'val');
  function flag(node, name) {
    const item = kid(node, name);
    if (!item) return undefined;
    return !['0', 'false', 'off', 'none'].includes(attr(item, 'val') ?? '1');
  }
  function num(value) {
    if (value === null || value === undefined || value === '') return undefined;
    const number = parseFloat(value);
    if (!Number.isFinite(number)) return undefined;
    // Strict Open XML пише довжини з одиницями («72pt»), Transitional — голими twips.
    const unit = /(pt|pc|in|cm|mm)$/.exec(value)?.[1];
    return unit ? number * { pt: 20, pc: 240, in: 1440, cm: TWIPS_PER_CM, mm: TWIPS_PER_CM / 10 }[unit] : number;
  }
  const round = (value, digits = 2) => Number(value.toFixed(digits));
  const hexColor = value => (/^[0-9a-f]{6}$/i.test(value || '') ? `#${value.toLowerCase()}` : undefined);
  const defined = source => Object.fromEntries(Object.entries(source).filter(([, value]) => value !== undefined));

  async function _relationships(zip, part) {
    const slash = part.lastIndexOf('/');
    const folder = part.slice(0, slash + 1);
    const root = await _readXml(zip, `${folder}_rels/${part.slice(slash + 1)}.rels`);
    const map = new Map();
    kids(root, 'Relationship').forEach(item => {
      const target = item.getAttribute('Target') || '';
      const external = item.getAttribute('TargetMode') === 'External';
      map.set(item.getAttribute('Id'), { external, type: item.getAttribute('Type') || '', target: external ? target : _resolvePath(folder, target) });
    });
    return map;
  }

  function _resolvePath(folder, target) {
    const parts = target.startsWith('/') ? [] : folder.split('/').filter(Boolean);
    target.split('/').forEach(step => {
      if (step === '..') parts.pop();
      else if (step && step !== '.') parts.push(step);
    });
    return parts.join('/');
  }

  // ── Властивості тексту й абзацу ─────────────
  function _runProps(rPr, theme) {
    if (!rPr) return {};
    const fonts = kid(rPr, 'rFonts');
    const themed = attr(fonts, 'hAnsiTheme') || attr(fonts, 'asciiTheme');
    const underline = val(rPr, 'u');
    const color = val(rPr, 'color');
    const highlight = val(rPr, 'highlight');
    const fill = attr(kid(rPr, 'shd'), 'fill');
    const position = val(rPr, 'vertAlign');
    return defined({
      bold: flag(rPr, 'b'),
      italic: flag(rPr, 'i'),
      strike: flag(rPr, 'strike') ?? flag(rPr, 'dstrike'),
      underline: kid(rPr, 'u') ? !!underline && underline !== 'none' : undefined,
      caps: flag(rPr, 'caps'),
      font: (themed ? (/^major/.test(themed) ? theme.major : theme.minor) : undefined)
        || _fontName(attr(fonts, 'hAnsi') || attr(fonts, 'ascii')),
      size: /pt$/.test(val(rPr, 'sz') || '') ? num(val(rPr, 'sz')) / 10 : num(val(rPr, 'sz')),
      color: color ? hexColor(color) || null : undefined,
      background: highlight ? HIGHLIGHTS[highlight] || null : fill ? hexColor(fill) || null : undefined,
      position: position ? (/^(super|sub)/.exec(position)?.[1] || null) : undefined
    });
  }

  // Старі файли ПЛЮС Тексту мають назву шрифту в лапках.
  function _fontName(value) {
    const name = (value || '').split(',')[0].replace(/["']/g, '').trim();
    return /^[\p{L}\p{N} _.\-]{1,60}$/u.test(name) ? name : undefined;
  }

  function _paragraphProps(pPr) {
    if (!pPr) return {};
    const indent = kid(pPr, 'ind');
    const spacing = kid(pPr, 'spacing');
    const hanging = num(attr(indent, 'hanging'));
    const autoSpace = side => ['1', 'true', 'on'].includes(attr(spacing, `${side}Autospacing`));
    const numPr = kid(pPr, 'numPr');
    return defined({
      align: { center: 'center', right: 'right', end: 'right', both: 'justify', distribute: 'justify', left: 'left', start: 'left' }[val(pPr, 'jc')],
      left: num(attr(indent, 'left') ?? attr(indent, 'start')),
      right: num(attr(indent, 'right') ?? attr(indent, 'end')),
      firstLine: hanging !== undefined ? -hanging : num(attr(indent, 'firstLine')),
      before: autoSpace('before') ? undefined : num(attr(spacing, 'before')),
      after: autoSpace('after') ? undefined : num(attr(spacing, 'after')),
      line: num(attr(spacing, 'line')),
      lineRule: attr(spacing, 'line') !== null ? attr(spacing, 'lineRule') || 'auto' : undefined,
      numId: numPr ? val(numPr, 'numId') ?? undefined : undefined,
      level: numPr ? num(val(numPr, 'ilvl')) : undefined,
      outline: num(val(pPr, 'outlineLvl')),
      breakBefore: flag(pPr, 'pageBreakBefore'),
      shaded: kid(pPr, 'shd') ? !!hexColor(attr(kid(pPr, 'shd'), 'fill')) : undefined,
      bordered: kid(pPr, 'pBdr') ? kids(kid(pPr, 'pBdr')).some(item => !['nil', 'none'].includes(attr(item, 'val'))) : undefined,
      tabStops: kid(pPr, 'tabs') ? true : undefined,
      ruled: kid(pPr, 'pBdr') ? !!kid(kid(pPr, 'pBdr'), 'bottom') : undefined
    });
  }

  // ── Межі таблиць ────────────────────────────
  // Боки з tblBorders чи tcBorders. Порожній css — звичайна тонка лінія, яку редактор малює сам;
  // odd — лінія, вигляд якої спрощено.
  function _borders(node) {
    const sides = {};
    kids(node).forEach(item => {
      const side = item.localName === 'start' ? 'left' : item.localName === 'end' ? 'right' : item.localName;
      if (![...BORDER_SIDES, 'insideH', 'insideV'].includes(side)) return;
      const kind = attr(item, 'val') || 'none';
      if (['nil', 'none'].includes(kind)) {
        sides[side] = NO_LINE;
        return;
      }
      const style = BORDER_STYLES.get(kind) || 'solid';
      const color = hexColor(attr(item, 'color'));
      const size = num(attr(item, 'sz')) ?? 4;
      // Для подвійної лінії Word рахує товщину однієї риски, а CSS — усю ширину.
      const px = round(Math.min(8, Math.max(0.25, size / 6 * (style === 'double' ? 3 : 1))));
      sides[side] = { px, css: style === 'solid' && !color && size <= 6 ? '' : `${px}px ${style} ${color || '#000000'}`, odd: !BORDER_STYLES.has(kind) };
    });
    return sides;
  }

  // Спільний край двох клітинок: лінія перемагає її відсутність, власна межа — межу таблиці,
  // товща — тоншу.
  function _strongerLine(a, b) {
    if (!a || !b) return a || b;
    if (!a.px || !b.px) return a.px ? a : b;
    if (!a.direct !== !b.direct) return a.direct ? a : b;
    return b.px > a.px ? b : a;
  }

  // parts — частини таблиці (перший рядок, смуги тощо), яким стиль дає власні межі чи заливку.
  function _tableProps(style) {
    const lined = node => kids(node).some(item => !['nil', 'none'].includes(attr(item, 'val')));
    return {
      borders: _borders(kid(kid(style, 'tblPr'), 'tblBorders')),
      fill: hexColor(attr(kid(kid(style, 'tcPr'), 'shd'), 'fill')),
      parts: kids(style, 'tblStylePr').filter(part => {
        const tcPr = kid(part, 'tcPr');
        return hexColor(attr(kid(tcPr, 'shd'), 'fill')) || lined(kid(tcPr, 'tcBorders')) || lined(kid(kid(part, 'tblPr'), 'tblBorders'));
      }).map(part => attr(part, 'type'))
    };
  }

  // Чи вмикає tblLook оформлення цієї частини таблиці.
  function _partShown(type, look) {
    const mask = parseInt(attr(look, 'val') || '0', 16) || 0;
    const on = (name, bit) => (attr(look, name) === null ? !!(mask & bit) : ['1', 'true', 'on'].includes(attr(look, name)));
    const row = { ne: 'firstRow', nw: 'firstRow', se: 'lastRow', sw: 'lastRow' }[String(type).slice(0, 2)];
    if (/Cell$/.test(type)) return on(row, row === 'firstRow' ? 0x20 : 0x40) && (/^.w/.test(type) ? on('firstColumn', 0x80) : on('lastColumn', 0x100));
    if (/Horz$/.test(type)) return !on('noHBand', 0x200);
    if (/Vert$/.test(type)) return !on('noVBand', 0x400);
    const bit = { firstRow: 0x20, lastRow: 0x40, firstCol: 0x80, lastCol: 0x100 }[type];
    return bit ? on(type.replace(/Col$/, 'Column'), bit) : true;
  }

  function _readStyles(root, theme) {
    const defaults = kid(root, 'docDefaults');
    const base = {
      run: _runProps(kid(kid(defaults, 'rPrDefault'), 'rPr'), theme),
      paragraph: _paragraphProps(kid(kid(defaults, 'pPrDefault'), 'pPr'))
    };
    const raw = new Map();
    let defaultParagraph = null;
    let defaultTable = null;
    kids(root, 'style').forEach(style => {
      const id = attr(style, 'styleId');
      if (!id) return;
      raw.set(id, {
        type: attr(style, 'type'),
        name: (val(style, 'name') || id).toLowerCase(),
        basedOn: val(style, 'basedOn'),
        run: _runProps(kid(style, 'rPr'), theme),
        paragraph: _paragraphProps(kid(style, 'pPr')),
        table: attr(style, 'type') === 'table' ? _tableProps(style) : null
      });
      if (attr(style, 'type') === 'table' && ['1', 'true'].includes(attr(style, 'default'))) defaultTable = id;
      if (attr(style, 'type') === 'paragraph' && ['1', 'true'].includes(attr(style, 'default'))) defaultParagraph = id;
    });
    const cache = new Map();
    const resolve = (id, seen = new Set()) => {
      if (!id || !raw.has(id) || seen.has(id)) return { name: '', run: {}, paragraph: {}, heading: 0 };
      if (cache.has(id)) return cache.get(id);
      seen.add(id);
      const own = raw.get(id);
      const parent = resolve(own.basedOn, seen);
      const named = /^(?:heading|заголовок) ([1-9])$/.exec(own.name);
      const result = {
        type: own.type,
        name: own.name,
        run: { ...parent.run, ...own.run },
        paragraph: { ...parent.paragraph, ...own.paragraph },
        table: own.table && {
          borders: { ...parent.table?.borders, ...own.table.borders },
          fill: own.table.fill || parent.table?.fill,
          parts: [...(parent.table?.parts || []), ...own.table.parts]
        },
        heading: named ? Number(named[1]) : parent.heading
      };
      cache.set(id, result);
      return result;
    };
    // Стиль лінії пише лише експорт ПЛЮС Тексту: типовий вигляд тексту й заголовків задає сам редактор.
    // Старіші його файли впізнаємо за порожніми типовими властивостями бібліотеки docx.js.
    const emptyDefaults = ['rPrDefault', 'pPrDefault'].every(name => kid(defaults, name)?.childElementCount === 0);
    const own = raw.has('HorizontalRule') || emptyDefaults;
    // Якщо файл не називає розміру, Word показує кегль 10.
    if (root && !own && base.run.size === undefined) base.run.size = 20;
    const table = id => resolve(id).table || resolve(defaultTable).table || { borders: {}, parts: [] };
    return { base: own ? { run: {}, paragraph: {} } : base, resolve, table, defaultParagraph, own };
  }

  function _readNumbering(root) {
    const abstracts = new Map();
    const levels = node => new Map(kids(node, 'lvl').map(level => [
      num(attr(level, 'ilvl')) || 0,
      { format: val(level, 'numFmt') || 'decimal', text: val(level, 'lvlText') || '' }
    ]));
    kids(root, 'abstractNum').forEach(item => abstracts.set(attr(item, 'abstractNumId'), levels(item)));
    const lists = new Map();
    kids(root, 'num').forEach(item => {
      const merged = new Map(abstracts.get(val(item, 'abstractNumId')) || []);
      kids(item, 'lvlOverride').forEach(override => levels(override).forEach((level, index) => merged.set(index, level)));
      lists.set(attr(item, 'numId'), merged);
    });
    return lists;
  }

  // Для кириличних мов Word бере з теми окремий шрифт (script="Cyrl"), якщо він там є.
  function _readTheme(root, settings) {
    const cyrillic = /^(?:uk|ru|be|bg|mk|sr-Cyrl)\b/i.test(attr(all(settings, 'themeFontLang')[0], 'val') || '');
    const font = name => {
      const set = kid(all(root, 'fontScheme')[0], name);
      const script = cyrillic ? kids(set, 'font').find(item => item.getAttribute('script') === 'Cyrl') : null;
      return _fontName(script?.getAttribute('typeface')) || _fontName(kid(set, 'latin')?.getAttribute('typeface'));
    };
    return { major: font('majorFont'), minor: font('minorFont') };
  }

  // ── Розділи й колонтитули ───────────────────
  function _readSection(sectPr, notices) {
    const size = kid(sectPr, 'pgSz');
    const margin = kid(sectPr, 'pgMar');
    const cm = (value, fallback) => (value === undefined ? fallback : round(Math.abs(value) / TWIPS_PER_CM));
    const width = cm(num(attr(size, 'w')), 21);
    const height = cm(num(attr(size, 'h')), 29.7);
    const [short, long] = [Math.min(width, height), Math.max(width, height)];
    let pageSize = Object.keys(PAGE_SIZES_CM).find(key => Math.abs(PAGE_SIZES_CM[key][0] - short) < 0.3 && Math.abs(PAGE_SIZES_CM[key][1] - long) < 0.3);
    if (!pageSize) {
      pageSize = 'a4';
      notices.add('pageSize');
    }
    const cols = kid(sectPr, 'cols');
    const columns = Math.max(1, Math.round(num(attr(cols, 'num')) || 1));
    if (columns > 3) notices.add('columns');
    return {
      pageSize,
      // Старі файли ПЛЮС Тексту мають позначку landscape з книжковими розмірами.
      orientation: width > height || attr(size, 'orient') === 'landscape' ? 'landscape' : 'portrait',
      margins: {
        top: cm(num(attr(margin, 'top')), 2),
        right: cm(num(attr(margin, 'right')), 1.5),
        bottom: cm(num(attr(margin, 'bottom')), 2),
        left: cm(num(attr(margin, 'left')), 3)
      },
      columns: Math.min(3, columns),
      continuous: val(sectPr, 'type') === 'continuous',
      titlePage: flag(sectPr, 'titlePg') === true,
      bands: Object.fromEntries(['header', 'footer'].map(kind => [
        kind,
        attr(kids(sectPr, `${kind}Reference`).find(item => (attr(item, 'type') || 'default') === 'default'), 'id')
      ]))
    };
  }

  const _geometry = section => JSON.stringify([section.pageSize, section.orientation, section.margins, section.columns]);

  function _sectionValue(section) {
    const { top, right, bottom, left } = section.margins;
    return [section.orientation, section.pageSize, top, right, bottom, left, ...(section.columns > 1 ? [section.columns] : [])].join(' ');
  }

  // Текст колонтитула без поля номера сторінки.
  function _bandContent(root) {
    let text = '';
    let page = false;
    const fields = [];
    const walk = (node, depth) => {
      if (depth > LIMITS.MAX_DEPTH) return;
      kids(node).forEach(child => {
        const name = child.localName;
        if (name === 'fldSimple' && /^\s*PAGE\b/i.test(attr(child, 'instr') || '')) page = true;
        else if (name === 'fldChar') {
          const type = attr(child, 'fldCharType');
          if (type === 'begin') fields.push({ page: false });
          else if (type === 'end') fields.pop();
        } else if (name === 'instrText') {
          if (/^\s*PAGE\b/i.test(child.textContent)) {
            page = true;
            if (fields.length) fields[fields.length - 1].page = true;
          }
        } else if (name === 't') {
          if (!fields.some(field => field.page)) text += child.textContent;
        } else if (name === 'tab' && node.localName === 'r') text += ' ';
        else if (['pPr', 'rPr', 'del', 'moveFrom', 'Fallback'].includes(name)) return;
        else {
          walk(child, depth + 1);
          if (name === 'p') text += ' ';
        }
      });
    };
    walk(root, 0);
    return { text: text.replace(/\s+/g, ' ').trim(), page, rich: all(root, 'blip').length > 0 };
  }

  // ── Документ ────────────────────────────────
  async function read(buffer) {
    const zip = _openZip(buffer);
    const packageRels = await _relationships(zip, '');
    const main = [...packageRels.values()].find(item => /\/officeDocument$/.test(item.type))?.target || 'word/document.xml';
    const root = await _readXml(zip, main);
    const body = kid(root, 'body');
    if (!body) throw new DocxImportError('у файлі немає тексту документа');
    const rels = await _relationships(zip, main);
    const related = suffix => [...rels.values()].find(item => !item.external && item.type.endsWith(`/${suffix}`))?.target;
    const optional = async suffix => (related(suffix) ? _readXml(zip, related(suffix)) : null);

    const notices = new Set();
    const theme = _readTheme(await optional('theme'), await optional('settings'));
    const styles = _readStyles(await optional('styles'), theme);
    const lists = _readNumbering(await optional('numbering'));
    const images = await _readImages(zip, root, rels, notices);
    const noteParts = { footnote: await optional('footnotes'), endnote: await optional('endnotes') };

    const builder = _createBuilder({ styles, lists, images, rels, theme, notices });
    const html = builder.build(body, noteParts);
    const sections = builder.sections;

    // Колонтитули редактора спільні для всього документа.
    const bands = { header: [], footer: [] };
    for (const section of sections) {
      if (section.titlePage) notices.add('bands');
      for (const kind of ['header', 'footer']) {
        const target = rels.get(section.bands[kind])?.target;
        const part = target ? await _readXml(zip, target) : null;
        if (part) bands[kind].push(_bandContent(part));
      }
    }
    const [header, footer] = ['header', 'footer'].map(kind => {
      if (bands[kind].some(item => item.rich) || new Set(bands[kind].map(item => item.text)).size > 1) notices.add('bands');
      return bands[kind][0] || { text: '', page: false };
    });
    const limit = ArtState.HEADER_FOOTER_TEXT_MAX;
    if (header.text.length > limit || footer.text.length > limit) notices.add('bands');

    const { pageSize, orientation, margins, columns } = sections[0];
    return {
      html,
      page: { pageSize, orientation, margins, columns },
      headerFooter: { header: header.text, footer: footer.text, pageNumber: footer.page ? 'footer' : header.page ? 'header' : 'none' },
      notices: [...notices].map(key => NOTICES[key])
    };
  }

  async function _readImages(zip, root, rels, notices) {
    const images = new Map();
    let total = 0;
    const ids = new Set([
      ...all(root, 'blip').map(item => attr(item, 'embed')),
      ...all(root, 'imagedata').map(item => attr(item, 'id'))
    ].filter(Boolean));
    for (const id of ids) {
      const rel = rels.get(id);
      if (!rel || rel.external) continue;
      const bytes = await _readEntry(zip, rel.target, LIMITS.MAX_IMAGE_BYTES);
      const type = bytes && _imageType(bytes);
      if (!type) continue;
      total += bytes.length;
      if (total > LIMITS.MAX_IMAGES_BYTES) {
        notices.add('images');
        break;
      }
      let binary = '';
      for (let at = 0; at < bytes.length; at += 32768) binary += String.fromCharCode(...bytes.subarray(at, at + 32768));
      images.set(id, `data:${type};base64,${btoa(binary)}`);
    }
    return images;
  }

  // Тип визначає вміст, а не розширення.
  function _imageType(bytes) {
    const starts = (...signature) => signature.every((byte, index) => bytes[index] === byte);
    if (starts(0x89, 0x50, 0x4e, 0x47)) return 'image/png';
    if (starts(0xff, 0xd8, 0xff)) return 'image/jpeg';
    if (starts(0x47, 0x49, 0x46, 0x38)) return 'image/gif';
    if (starts(0x52, 0x49, 0x46, 0x46) && bytes[8] === 0x57 && bytes[9] === 0x45) return 'image/webp';
    return null;
  }

  function _createBuilder({ styles, lists, images, rels, theme, notices }) {
    const owner = document.implementation.createHTMLDocument('');
    const create = tag => owner.createElement(tag);
    const sections = [];
    const noteRefs = [];
    const seenLists = new Map();

    function build(body, noteParts) {
      const root = create('div');
      const flow = _flow(root, true);
      const pending = [];
      readBlocks(body, flow, 0, sectPr => {
        sections.push(_readSection(sectPr, notices));
        const mark = create('hr');
        mark.setAttribute('style', 'break-after: page;');
        flow.add(mark);
        pending.push(mark);
      });
      sections.push(_readSection(kid(body, 'sectPr'), notices));
      pending.forEach((mark, index) => {
        const next = sections[index + 1];
        if (next.continuous && _geometry(next) === _geometry(sections[index])) mark.remove();
        else {
          if (next.continuous) notices.add('continuous');
          mark.setAttribute('data-art-section', _sectionValue(next));
        }
      });
      appendNotes(flow, noteParts);
      return root.innerHTML || '<p><br></p>';
    }

    function appendNotes(flow, noteParts) {
      if (!noteRefs.length) return;
      notices.add('notes');
      noteRefs.splice(0).forEach(({ kind, id }, index) => {
        const note = kids(noteParts[kind], kind).find(item => attr(item, 'id') === id);
        if (!note) return;
        const box = create('div');
        readBlocks(note, _flow(box, false), 1, () => {});
        const first = box.firstElementChild || box.appendChild(create('p'));
        first.prepend(`[${index + 1}] `);
        [...box.children].forEach(block => flow.add(block));
      });
    }

    // Приймач блоків: збирає сусідні пункти в списки.
    function _flow(target, top, cell = false) {
      let stack = [];
      return {
        top,
        cell,
        add(node) {
          stack = [];
          target.appendChild(node);
        },
        addItem(li, { kind, level, numId }) {
          const depth = Math.min(level, stack.length);
          stack = stack.slice(0, depth + 1);
          const current = stack[depth];
          if (!current || current.kind !== kind || (depth === 0 && current.numId !== numId)) {
            stack = stack.slice(0, depth);
            const list = create(kind);
            (depth ? stack[depth - 1].list.lastElementChild : target).appendChild(list);
            stack.push({ list, kind, numId });
            if (depth === 0) {
              if (kind === 'ol' && seenLists.has(numId)) notices.add('listContinue');
              seenLists.set(numId, true);
            }
          }
          stack[depth].list.appendChild(li);
        }
      };
    }

    function readBlocks(parent, flow, depth, onSection) {
      if (depth > LIMITS.MAX_DEPTH) throw new DocxImportError('документ має надто глибоку вкладеність');
      kids(parent).forEach(node => {
        switch (node.localName) {
          case 'p': readParagraph(node, flow, depth, onSection); break;
          case 'tbl': flow.add(readTable(node, depth)); break;
          case 'sdt': readBlocks(kid(node, 'sdtContent'), flow, depth + 1, onSection); break;
          case 'customXml': case 'ins': case 'moveTo': readBlocks(node, flow, depth + 1, onSection); break;
          case 'AlternateContent': readBlocks(kid(node, 'Choice') || kid(node, 'Fallback'), flow, depth + 1, onSection); break;
          case 'altChunk': notices.add('embedded'); break;
          case 'del': case 'moveFrom': notices.add('revisions'); break;
          case 'oMathPara': case 'oMath': {
            const block = create('p');
            block.textContent = mathText(node);
            flow.add(block);
            break;
          }
          default: break;
        }
      });
    }

    function readParagraph(node, flow, depth, onSection) {
      const pPr = kid(node, 'pPr');
      const style = styles.resolve(val(pPr, 'pStyle') || styles.defaultParagraph);
      const direct = _paragraphProps(pPr);
      // У таблицях типові інтервали документа Word скидає стилем таблиці.
      const props = { ...(flow.cell ? {} : styles.base.paragraph), ...style.paragraph, ...direct };
      const outline = props.outline !== undefined && props.outline < 9 ? props.outline + 1 : 0;
      const heading = Math.min(4, style.heading || outline);
      const quote = !heading && /^(?:quote|цитата)$/.test(style.name);
      const tag = heading ? `h${heading}` : quote ? 'blockquote' : 'p';
      const level = props.level || 0;
      const listLevel = props.numId && props.numId !== '0' ? lists.get(props.numId)?.get(level) : null;
      const isItem = !!listLevel && listLevel.format !== 'none' && !heading;
      if (listLevel && heading) notices.add('headingNumbers');

      const context = {
        styleRun: heading && styles.own ? {} : { ...styles.base.run, ...style.run },
        heading: !!heading,
        // Текст без власного оформлення в наших файлах не отримує зайвих стилів.
        breaks: flow.top && !isItem,
        blocks: [],
        textboxes: [],
        current: null
      };
      const css = blockStyle(quote || (heading && styles.own) ? direct : props, isItem, direct);
      const open = () => {
        context.current = create(isItem ? 'li' : tag);
        if (css) context.current.setAttribute('style', css);
        context.blocks.push(context.current);
      };
      context.pageBreak = () => {
        const mark = create('hr');
        mark.setAttribute('style', 'break-after: page;');
        context.blocks.push(mark);
        open();
      };
      if (props.breakBefore && flow.top && !isItem) context.pageBreak();
      else open();
      readInline(node, context, depth, null);

      const filled = block => block.tagName === 'HR' || !!block.textContent || !!block.querySelector('img,br');
      const ending = kid(pPr, 'sectPr');
      const hasBreak = context.blocks.length > 1;
      const ruled = !isItem && !hasBreak && !filled(context.blocks[0]) && (style.name === 'horizontal rule' || props.ruled);
      if (ruled) flow.add(create('hr'));
      else {
        context.blocks.forEach(block => {
          if (!filled(block)) {
            // Порожня половина біля розриву чи абзац, що лише завершує розділ, — не рядок документа.
            if (hasBreak || ending) return;
            block.appendChild(create('br'));
          }
          alignImage(block, props.align);
          if (isItem) {
            if (listLevel.format !== 'bullet' && (listLevel.format !== 'decimal' || !/^%\d\.?$/.test(listLevel.text))) notices.add('listFormat');
            flow.addItem(block, { kind: listLevel.format === 'bullet' ? 'ul' : 'ol', level, numId: props.numId });
          } else flow.add(block);
        });
      }
      if (!ruled && !quote && (props.shaded || props.bordered)) notices.add('decor');
      if (props.tabStops && kids(node, 'r').some(run => kid(run, 'tab'))) notices.add('tabs');
      context.textboxes.forEach(box => readBlocks(box, flow, depth + 1, () => {}));
      if (ending) onSection(ending);
    }

    // Відступи пункту задає сам список, а інтервали беремо лише власні: типові зі стилю Word
    // розсунули б кожен список.
    function blockStyle(paragraph, isItem, direct) {
      const css = [];
      if (paragraph.align && paragraph.align !== 'left') css.push(`text-align:${paragraph.align}`);
      const props = isItem ? { before: direct.before, after: direct.after, line: direct.line, lineRule: direct.lineRule } : paragraph;
      const px = twips => `${Math.round(twips / TWIPS_PER_PX)}px`;
      if (props.left > 0) css.push(`margin-left:${px(props.left)}`);
      if (props.right > 0) css.push(`margin-right:${px(props.right)}`);
      if (props.firstLine) css.push(`text-indent:${px(props.firstLine)}`);
      if (props.before !== undefined) css.push(`margin-top:${round(props.before / 20)}pt`);
      if (props.after !== undefined) css.push(`margin-bottom:${round(props.after / 20)}pt`);
      if (props.line > 0) {
        css.push(props.lineRule === 'auto'
          ? `line-height:${round(props.line / 240 * SINGLE_LINE_HEIGHT, 3)}`
          : `line-height:${round(props.line / 20)}pt`);
      }
      return css.join(';');
    }

    // Абзац з одного зображення редактор показує блоком: вирівнювання переходить на зображення.
    function alignImage(block, align) {
      const image = block.children.length === 1 && !block.textContent.trim() ? block.querySelector('img') : null;
      if (!image || image.style.float || block.tagName === 'LI') return;
      const margin = { center: '.85rem auto', right: '.85rem 0 .85rem auto' }[align] || '.85rem 0 .85rem 0';
      image.style.cssText += `;display:block;margin:${margin};`;
    }

    function readInline(parent, context, depth, link) {
      if (depth > LIMITS.MAX_DEPTH) throw new DocxImportError('документ має надто глибоку вкладеність');
      kids(parent).forEach(node => {
        switch (node.localName) {
          case 'r': readRun(node, context, depth, link); break;
          case 'hyperlink': {
            const rel = rels.get(attr(node, 'id'));
            readInline(node, context, depth + 1, rel?.external && /^(?:https?:|mailto:)/i.test(rel.target) ? rel.target : link);
            break;
          }
          case 'sdt': readInline(kid(node, 'sdtContent'), context, depth + 1, link); break;
          case 'fldSimple':
            if (/^\s*TOC\b/i.test(attr(node, 'instr') || '')) notices.add('toc');
            readInline(node, context, depth + 1, link);
            break;
          case 'ins': case 'moveTo':
            notices.add('revisions');
            readInline(node, context, depth + 1, link);
            break;
          case 'del': case 'moveFrom': notices.add('revisions'); break;
          case 'smartTag': case 'customXml': case 'dir': case 'bdo': readInline(node, context, depth + 1, link); break;
          case 'oMath': case 'oMathPara': addInline(context, owner.createTextNode(mathText(node)), {}, link); break;
          default: break;
        }
      });
    }

    function mathText(node) {
      notices.add('math');
      return mathLine(node, 0);
    }

    // Формула одним рядком: дріб, степінь і корінь мають лишитися собою, інакше ½ стане 12.
    function mathLine(node, depth) {
      if (depth > LIMITS.MAX_DEPTH) throw new DocxImportError('документ має надто глибоку вкладеність');
      const line = item => (item ? mathLine(item, depth + 1) : '');
      const part = name => line(kid(node, name));
      const group = text => ([...text].length > 1 && !/^(?:[\p{L}\p{N}.,]+|\(.*\))$/u.test(text) ? `(${text})` : text);
      const power = text => (text ? `^${group(text)}` : '');
      const index = text => (text ? `_${group(text)}` : '');
      const property = (holder, name, fallback) => val(kid(node, holder), name) ?? fallback;
      switch (node.localName) {
        case 't': return node.textContent;
        case 'f': return property('fPr', 'type') === 'noBar' ? `(${part('num')}; ${part('den')})` : `${group(part('num'))}/${group(part('den'))}`;
        case 'sSup': return group(part('e')) + power(part('sup'));
        case 'sSub': return group(part('e')) + index(part('sub'));
        case 'sSubSup': return group(part('e')) + index(part('sub')) + power(part('sup'));
        case 'sPre': return index(part('sub')) + power(part('sup')) + part('e');
        case 'rad': {
          const degree = part('deg');
          return `${degree ? `(${degree})` : ''}√${group(part('e'))}`;
        }
        case 'nary': return `${property('naryPr', 'chr', '∫')}${index(part('sub'))}${power(part('sup'))} ${group(part('e'))}`;
        case 'd': {
          const inner = kids(node, 'e').map(line).join(property('dPr', 'sepChr', '|'));
          return property('dPr', 'begChr', '(') + inner + property('dPr', 'endChr', ')');
        }
        case 'func': return `${part('fName')} ${group(part('e'))}`;
        case 'limLow': return `${part('e')}_(${part('lim')})`;
        case 'limUpp': return `${part('e')}^(${part('lim')})`;
        case 'm': return `[${kids(node, 'mr').map(row => kids(row, 'e').map(line).join(', ')).join('; ')}]`;
        case 'eqArr': return kids(node, 'e').map(line).join('; ');
        default: return kids(node).map(line).join('');
      }
    }

    function readRun(run, context, depth, link) {
      const rPr = kid(run, 'rPr');
      const linked = styles.resolve(val(rPr, 'rStyle'));
      // Стиль абзацу, помилково вказаний для тексту, Word не застосовує.
      const character = linked.type === 'character' ? linked : { name: '', run: {} };
      const props = {
        ...context.styleRun,
        ...(character.name === 'hyperlink' ? {} : character.run),
        ..._runProps(rPr, theme)
      };
      // Заголовок у редакторі жирний завжди.
      if (context.heading) props.bold = false;
      if (['smallCaps', 'outline', 'shadow', 'emboss', 'imprint'].some(name => flag(rPr, name))) notices.add('effects');
      let text = '';
      const flush = () => {
        if (!text) return;
        // Кілька пробілів поспіль і пробіли на початку абзацу HTML інакше сховає.
        let shown = text.replace(/ (?= )/g, '\u00a0');
        if (!context.current.hasChildNodes()) shown = shown.replace(/^ /, '\u00a0');
        addInline(context, owner.createTextNode(props.caps ? shown.toUpperCase() : shown), props, link);
        text = '';
      };
      const readNode = node => {
        switch (node.localName) {
          case 't': text += node.textContent; break;
          case 'tab': text += '\t'; break;
          case 'noBreakHyphen': text += '\u2011'; break;
          case 'softHyphen': text += '\u00ad'; break;
          case 'sym': text += '\u2022'; break;
          case 'cr': flush(); addInline(context, create('br'), props, link); break;
          case 'br':
            flush();
            if (attr(node, 'type') !== 'page') addInline(context, create('br'), props, link);
            else if (context.breaks) context.pageBreak();
            break;
          case 'drawing': case 'pict': case 'object':
            flush();
            readDrawing(node, context, link);
            break;
          case 'AlternateContent': {
            const choice = kid(node, 'Choice') || kid(node, 'Fallback');
            kids(choice).forEach(readNode);
            break;
          }
          case 'footnoteReference': case 'endnoteReference':
            noteRefs.push({ kind: node.localName.replace('Reference', ''), id: attr(node, 'id') });
            text += `[${noteRefs.length}]`;
            props.position = null;
            break;
          case 'commentReference': notices.add('comments'); break;
          case 'instrText': if (/^\s*TOC\b/i.test(node.textContent)) notices.add('toc'); break;
          default: break;
        }
      };
      kids(run).forEach(readNode);
      flush();
    }

    function readDrawing(node, context, link) {
      const boxes = all(node, 'txbxContent');
      if (boxes.length) {
        notices.add('textbox');
        context.textboxes.push(boxes[0]);
        return;
      }
      const blips = [...all(node, 'blip').map(item => attr(item, 'embed')), ...all(node, 'imagedata').map(item => attr(item, 'id'))];
      const src = images.get(blips[0]);
      if (!src) {
        notices.add('images');
        return;
      }
      if (blips.length > 1) notices.add('images');
      const image = create('img');
      image.setAttribute('src', src);
      const alt = all(node, 'docPr')[0]?.getAttribute('descr');
      if (alt) image.setAttribute('alt', alt.slice(0, 300));
      const width = num(all(node, 'extent')[0]?.getAttribute('cx'));
      const legacy = /width:\s*([\d.]+)pt/i.exec(all(node, 'shape')[0]?.getAttribute('style') || '');
      const pixels = width ? width / EMU_PER_PX : legacy ? Number(legacy[1]) * 96 / 72 : 0;
      if (pixels > 0) image.style.width = `${Math.round(pixels)}px`;
      const anchor = all(node, 'anchor')[0];
      if (anchor) {
        const side = kid(kid(anchor, 'positionH'), 'align')?.textContent.trim();
        const wraps = kid(anchor, 'wrapSquare') || kid(anchor, 'wrapTight') || kid(anchor, 'wrapThrough');
        if (wraps && side === 'left') image.style.cssText += ';float:left;margin:.2rem 1rem .6rem 0;';
        else if (wraps && side === 'right') image.style.cssText += ';float:right;margin:.2rem 0 .6rem 1rem;';
        else notices.add('floating');
      }
      addInline(context, image, {}, link);
    }

    function runStyle(props, context) {
      const css = [];
      if (props.font && props.font !== DEFAULT_FONT) css.push(`font-family:'${props.font}'`);
      if (props.size > 0 && (context.heading || props.size !== DEFAULT_HALF_POINTS)) css.push(`font-size:${round(props.size / 2)}pt`);
      if (props.color) css.push(`color:${props.color}`);
      if (props.background) css.push(`background-color:${props.background}`);
      return css.join(';');
    }

    // Сусідні фрагменти з однаковим оформленням складаються в один елемент.
    function addInline(context, content, props, link) {
      const css = runStyle(props, context);
      const wrappers = [
        ...(link ? [['a', link]] : []),
        ...(props.bold ? [['strong']] : []),
        ...(props.italic ? [['em']] : []),
        ...(props.underline ? [['u']] : []),
        ...(props.strike ? [['s']] : []),
        ...(css ? [['span', css]] : []),
        ...(props.position ? [['span', `vertical-align:${props.position};font-size:.7em`]] : []),
        ...(content.nodeType === Node.TEXT_NODE && content.data.includes('\t') ? [['span', 'white-space:pre-wrap']] : [])
      ];
      const key = JSON.stringify(wrappers);
      const block = context.current;
      if (context.lastKey === key && context.lastBlock === block && context.lastInner) {
        context.lastInner.appendChild(content);
        block.normalize();
        return;
      }
      // Одне посилання з різним накресленням лишається одним елементом.
      const last = block.lastChild;
      const sameLink = link && last?.nodeName === 'A' && last.getAttribute('href') === link;
      let inner = sameLink ? last : block;
      wrappers.slice(sameLink ? 1 : 0).forEach(([tag, value]) => {
        const wrapper = create(tag);
        if (tag === 'a') wrapper.setAttribute('href', value);
        else if (value) wrapper.setAttribute('style', value);
        inner.appendChild(wrapper);
        inner = wrapper;
      });
      inner.appendChild(content);
      context.lastKey = key;
      context.lastBlock = block;
      context.lastInner = inner;
    }

    function readTable(node, depth) {
      const grid = kids(kid(node, 'tblGrid'), 'gridCol').map(item => num(attr(item, 'w')) || 0);
      const tblPr = kid(node, 'tblPr');
      const style = styles.table(val(tblPr, 'tblStyle'));
      const lines = { ...style.borders, ..._borders(kid(tblPr, 'tblBorders')) };
      if (style.parts.some(type => _partShown(type, kid(tblPr, 'tblLook')))) notices.add('tableStyle');
      const table = create('table');
      const tbody = table.appendChild(create('tbody'));
      // Стовпець → клітинка, яку продовжує вертикальне об'єднання.
      let open = new Map();
      const rows = [];
      const collect = parent => kids(parent).forEach(item => {
        if (item.localName === 'tr') rows.push(item);
        else if (item.localName === 'sdt') collect(kid(item, 'sdtContent'));
        else if (['ins', 'customXml'].includes(item.localName)) collect(item);
      });
      collect(node);
      const cellsOf = row => kids(row).flatMap(item => (item.localName === 'tc' ? [item]
        : item.localName === 'sdt' ? kids(kid(item, 'sdtContent'), 'tc') : []));
      const filled = rows.filter(row => cellsOf(row).length);
      // Комірки файлу за рядками й стовпцями: td і чотири межі; sizes — ширини клітинок кожного рядка.
      const slots = [];
      const sizes = [];
      filled.forEach((row, rowIndex) => {
        const trPr = kid(row, 'trPr');
        const tr = create('tr');
        const next = new Map();
        const rowLines = { ...lines, ..._borders(kid(kid(row, 'tblPrEx'), 'tblBorders')) };
        const slot = [];
        const sized = [];
        slots.push(slot);
        sizes.push(sized);
        let column = 0;
        let own = 0;
        const place = (td, span, width, sides) => {
          const type = attr(width, 'type');
          sized.push({ column, span, type, width: ['dxa', 'pct'].includes(type) ? num(attr(width, 'w')) || 0 : 0 });
          for (let end = column + span; column < end; column += 1) slot[column] = { td, ...sides };
        };
        // Рядок, що починається не з першого стовпця: місце перед ним лишається порожнім.
        const before = Math.min(MAX_COLUMNS - 1, Math.max(0, Math.round(num(val(trPr, 'gridBefore')) || 0)));
        if (before) {
          const td = create('td');
          if (before > 1) td.colSpan = before;
          td.appendChild(create('br'));
          tr.appendChild(td);
          place(td, before, kid(trPr, 'wBefore'), Object.fromEntries(BORDER_SIDES.map(side => [side, NO_LINE])));
        }
        cellsOf(row).forEach((cell, index, cells) => {
          const tcPr = kid(cell, 'tcPr');
          const span = Math.max(1, Math.min(MAX_COLUMNS - column, Math.round(num(val(tcPr, 'gridSpan')) || 1)));
          const direct = _borders(kid(tcPr, 'tcBorders'));
          if (['tl2br', 'tr2bl'].some(name => !['nil', 'none', null].includes(val(kid(tcPr, 'tcBorders'), name)))) notices.add('tableStyle');
          const outer = { top: rowIndex === 0, bottom: rowIndex === filled.length - 1, left: index === 0, right: index === cells.length - 1 };
          const sides = Object.fromEntries(BORDER_SIDES.map(side => [side, direct[side] ? { ...direct[side], direct: true }
            : rowLines[outer[side] ? side : /^[tb]/.test(side) ? 'insideH' : 'insideV'] || NO_LINE]));
          const merge = kid(tcPr, 'vMerge');
          const above = open.get(column);
          const continued = merge && attr(merge, 'val') !== 'restart' && above?.colSpan === span;
          const td = continued ? above : create(flag(trPr, 'tblHeader') ? 'th' : 'td');
          if (merge) next.set(column, td);
          place(td, span, kid(tcPr, 'tcW'), sides);
          if (continued) {
            above.rowSpan += 1;
            return;
          }
          if (span > 1) td.colSpan = span;
          const shade = kid(tcPr, 'shd');
          const fill = shade ? hexColor(attr(shade, 'fill')) : style.fill;
          if (fill) td.style.backgroundColor = fill;
          readBlocks(cell, _flow(td, false, true), depth + 1, () => {});
          simplifyCell(td);
          tr.appendChild(td);
          own += 1;
        });
        open = next;
        // Рядок лише з продовжень об'єднання зайвий: HTML не покаже його висоти.
        if (own) tbody.appendChild(tr);
        else new Set(next.values()).forEach(td => {
          if (td.rowSpan > 2) td.rowSpan -= 1;
          else td.removeAttribute('rowspan');
        });
      });
      drawBorders(slots);
      ArtTable.setColumnShares(table, columnShares(sizes, grid, Math.max(0, ...slots.map(slot => slot.length))));
      return table;
    }

    // Межі клітинок: обидві клітинки біля спільного краю отримують ту саму лінію.
    function drawBorders(slots) {
      const edges = new Map();
      slots.forEach((slot, r) => slot.forEach((part, c) => {
        if (!edges.has(part.td)) edges.set(part.td, { top: [], right: [], bottom: [], left: [] });
        const add = (side, near, value) => { if (near?.td !== part.td) edges.get(part.td)[side].push({ own: part[side], line: value(near) }); };
        add('top', slots[r - 1]?.[c], near => _strongerLine(near?.bottom, part.top));
        add('bottom', slots[r + 1]?.[c], near => _strongerLine(part.bottom, near?.top));
        add('left', slot[c - 1], near => _strongerLine(near?.right, part.left));
        add('right', slot[c + 1], near => _strongerLine(part.right, near?.left));
      }));
      edges.forEach((sides, td) => {
        const [top, right, bottom, left] = BORDER_SIDES.map(side => {
          const parts = sides[side];
          if (parts.some(part => part.line.odd)) notices.add('tableStyle');
          if (parts.every(part => part.line.css === parts[0].line.css)) return parts[0].line.css;
          // Уздовж краю різні сусіди: лишаємо власну лінію, а none поступається лініям сусідів.
          return parts.find(part => part.own.px)?.own.css ?? '0px none';
        });
        if ([right, bottom, left].every(css => css === top)) td.style.border = top;
        else Object.assign(td.style, { borderTop: top, borderRight: right, borderBottom: bottom, borderLeft: left });
        if (!td.getAttribute('style')) td.removeAttribute('style');
      });
    }

    // Частки стовпців: з ширин клітинок у повних рядках, інакше з tblGrid. Ширину об'єднаної клітинки
    // ділимо між стовпцями, для яких власної немає.
    function columnShares(sizes, grid, cols) {
      if (cols < 2 || cols > MAX_COLUMNS) return null;
      const known = grid.length >= cols && grid.slice(0, cols).every(width => width > 0);
      const shares = Array(cols).fill(0);
      const sum = list => list.reduce((total, value) => total + value, 0);
      sizes.filter(row => sum(row.map(item => item.span)) === cols && row.every(item => item.width > 0 && item.type === row[0].type))
        .flatMap(row => {
          const total = sum(row.map(item => item.width));
          return row.map(item => ({ ...item, share: item.width / total * 100 }));
        })
        .sort((a, b) => a.span - b.span)
        .forEach(({ column, span, share }) => {
          const indexes = Array.from({ length: span }, (_, index) => column + index);
          const free = indexes.filter(index => !shares[index]);
          const weights = free.map(index => (known ? grid[index] : 1));
          const rest = share - sum(indexes.map(index => shares[index]));
          free.forEach((index, at) => { shares[index] = Math.max(0.5, rest * weights[at] / sum(weights)); });
        });
      if (shares.every(Boolean)) return shares;
      return known ? grid.slice(0, cols) : null;
    }

    // Клітинка з одним простим абзацом — текст без обгортки, як у таблицях редактора.
    function simplifyCell(td) {
      const last = td.lastElementChild;
      if (last && last.tagName === 'P' && last.previousElementSibling?.tagName === 'TABLE' && !last.textContent && !last.querySelector('img')) last.remove();
      const only = td.children.length === 1 ? td.firstElementChild : null;
      if (only?.tagName !== 'P') return;
      const css = (only.getAttribute('style') || '').split(';').filter(item => item && !/^margin-(?:top|bottom):0pt$/.test(item)).join(';');
      const align = /^text-align:(\w+)$/.exec(css);
      if (css && !align) return;
      if (align) td.style.textAlign = align[1];
      only.replaceWith(...only.childNodes);
    }

    return { build, sections };
  }

  return { read, fontName: _fontName, HIGHLIGHTS, SINGLE_LINE_HEIGHT, DEFAULT_FONT, DEFAULT_HALF_POINTS, limits: LIMITS };
})();
