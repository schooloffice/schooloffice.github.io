(function (root, factory) {
  'use strict';
  root.TablesXlsxFile = factory();
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  const MAX_BYTES = 12 * 1024 * 1024;
  const MAX_UNCOMPRESSED = 24 * 1024 * 1024;
  const MAX_POPULATED_CELLS = 100000;
  const textEncoder = new TextEncoder();
  const textDecoder = new TextDecoder('utf-8');

  function xmlEscape(value) {
    return String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
  }

  // Текст елемента: апостроф у лапках назви аркуша ('Мій аркуш'!$A$1) лишаємо як є.
  function xmlText(value) {
    return String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  function normalizePath(path) {
    const parts = [];
    String(path || '').replace(/\\/g, '/').split('/').forEach(part => {
      if (!part || part === '.') return;
      if (part === '..') parts.pop(); else parts.push(part);
    });
    return parts.join('/');
  }

  function resolvePath(base, target) {
    if (String(target).startsWith('/')) return normalizePath(String(target).slice(1));
    return normalizePath(`${base.slice(0, base.lastIndexOf('/') + 1)}${target}`);
  }

  function findEocd(view) {
    const min = Math.max(0, view.byteLength - 65557);
    for (let i = view.byteLength - 22; i >= min; i--) {
      if (view.getUint32(i, true) === 0x06054b50) return i;
    }
    throw new Error('ZIP-контейнер XLSX пошкоджено');
  }

  async function inflateRaw(bytes) {
    if (typeof DecompressionStream !== 'function') throw new Error('Цей браузер не підтримує розпакування XLSX');
    // Байти вже в пам'яті: подаємо їх напряму, без Blob.stream(). Читання Blob іде через
    // окремий канал браузера, якого headless Chrome не вважає незавершеною роботою.
    const source = new ReadableStream({ start(controller) { controller.enqueue(bytes); controller.close(); } });
    const stream = source.pipeThrough(new DecompressionStream('deflate-raw'));
    const reader = stream.getReader();
    const chunks = [];
    let length = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > MAX_UNCOMPRESSED) {
        await reader.cancel();
        throw new Error('Розпакований XLSX завеликий');
      }
      chunks.push(value);
    }
    return concat(chunks);
  }

  async function unzip(buffer) {
    const bytes = new Uint8Array(buffer);
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const eocd = findEocd(view);
    const count = view.getUint16(eocd + 10, true);
    const centralOffset = view.getUint32(eocd + 16, true);
    if (count > 2000) throw new Error('XLSX містить забагато внутрішніх файлів');
    const files = new Map();
    let offset = centralOffset;
    let total = 0;
    for (let i = 0; i < count; i++) {
      if (view.getUint32(offset, true) !== 0x02014b50) throw new Error('Каталог ZIP пошкоджено');
      const method = view.getUint16(offset + 10, true);
      const compressedSize = view.getUint32(offset + 20, true);
      const size = view.getUint32(offset + 24, true);
      const nameLen = view.getUint16(offset + 28, true);
      const extraLen = view.getUint16(offset + 30, true);
      const commentLen = view.getUint16(offset + 32, true);
      const localOffset = view.getUint32(offset + 42, true);
      const name = normalizePath(textDecoder.decode(bytes.subarray(offset + 46, offset + 46 + nameLen)));
      total += size;
      if (total > MAX_UNCOMPRESSED) throw new Error('Розпакований XLSX завеликий');
      if (!name.endsWith('/')) {
        if (view.getUint32(localOffset, true) !== 0x04034b50) throw new Error('Запис ZIP пошкоджено');
        const localNameLen = view.getUint16(localOffset + 26, true);
        const localExtraLen = view.getUint16(localOffset + 28, true);
        const start = localOffset + 30 + localNameLen + localExtraLen;
        const packed = bytes.subarray(start, start + compressedSize);
        let content;
        if (method === 0) content = packed.slice();
        else if (method === 8) content = await inflateRaw(packed);
        else throw new Error(`Непідтримуваний ZIP-метод ${method}`);
        if (content.byteLength !== size) throw new Error('Розмір запису ZIP не збігається');
        files.set(name, content);
      }
      offset += 46 + nameLen + extraLen + commentLen;
    }
    return files;
  }

  function parseXml(bytes, label) {
    const doc = new DOMParser().parseFromString(textDecoder.decode(bytes || new Uint8Array()), 'application/xml');
    if (doc.querySelector('parsererror')) throw new Error(`Некоректний XML у ${label}`);
    return doc;
  }

  function childrenByName(node, name) {
    return Array.from(node?.children || []).filter(el => el.localName === name);
  }

  function firstChild(node, name) {
    return childrenByName(node, name)[0] || null;
  }

  function relMap(doc, basePath) {
    const map = new Map();
    Array.from(doc.getElementsByTagNameNS('*', 'Relationship')).forEach(rel => {
      map.set(rel.getAttribute('Id'), resolvePath(basePath, rel.getAttribute('Target') || ''));
    });
    return map;
  }

  function parseSharedStrings(files) {
    const bytes = files.get('xl/sharedStrings.xml');
    if (!bytes) return [];
    return Array.from(parseXml(bytes, 'sharedStrings.xml').getElementsByTagNameNS('*', 'si')).map(si =>
      Array.from(si.getElementsByTagNameNS('*', 't')).map(t => t.textContent || '').join(''));
  }

  function colorClass(rgb, fill) {
    const hex = String(rgb || '').replace(/^FF/i, '#').toLowerCase();
    const palette = fill ? {
      '#fef9c3': 'style-bg-yellow', '#dcfce7': 'style-bg-green', '#fee2e2': 'style-bg-red',
      '#dbeafe': 'style-bg-blue', '#e0e7ff': 'style-bg-indigo', '#ede9fe': 'style-bg-purple',
      '#fce7f3': 'style-bg-pink', '#ffedd5': 'style-bg-orange', '#f1f5f9': 'style-bg-gray', '#ccfbf1': 'style-bg-teal'
    } : {
      '#334155': 'style-text-slate', '#dc2626': 'style-text-red', '#ea580c': 'style-text-orange',
      '#d97706': 'style-text-amber', '#16a34a': 'style-text-green', '#0f766e': 'style-text-teal',
      '#2563eb': 'style-text-blue', '#4f46e5': 'style-text-indigo', '#7c3aed': 'style-text-purple',
      '#db2777': 'style-text-pink', '#92400e': 'style-text-brown'
    };
    return palette[hex] || '';
  }

  // Обмін XLSX працює й без модуля оформлення (окремі сторінки): тоді клітинки мають стандартний вигляд.
  const layoutModel = window.TablesLayoutModel || {
    CELL_FONTS: {}, CELL_DEFAULT_SIZE: 11, CELL_SIZE_MIN: 6, CELL_SIZE_MAX: 72,
    describeCellLayout: () => ({}),
    normalizeHiddenList: list => list
  };
  const isXmlTrue = value => value === '1' || value === 'true';
  // Стандартні шрифти Excel відповідають стандартному шрифту клітинки: ані класу, ані попередження.
  const DEFAULT_FONT_NAMES = new Set(['calibri', 'aptos', 'aptos narrow']);

  function fontName(font) {
    return String(firstChild(font, 'name')?.getAttribute('val') || '').trim().slice(0, 100);
  }

  function fontSizeClass(font) {
    const { CELL_DEFAULT_SIZE, CELL_SIZE_MIN, CELL_SIZE_MAX } = layoutModel;
    const source = Number(firstChild(font, 'sz')?.getAttribute('val'));
    if (!Number.isFinite(source) || source <= 0) return '';
    const size = Math.max(CELL_SIZE_MIN, Math.min(CELL_SIZE_MAX, Math.round(source * 2) / 2));
    return size === CELL_DEFAULT_SIZE ? '' : `style-size-${size}`;
  }

  function parseStyles(files) {
    const bytes = files.get('xl/styles.xml');
    if (!bytes) return [];
    const doc = parseXml(bytes, 'styles.xml');
    const fonts = childrenByName(firstChild(doc.documentElement, 'fonts'), 'font');
    const fills = childrenByName(firstChild(doc.documentElement, 'fills'), 'fill');
    const borders = childrenByName(firstChild(doc.documentElement, 'borders'), 'border');
    const customFormats = new Map(childrenByName(firstChild(doc.documentElement, 'numFmts'), 'numFmt')
      .map(el => [Number(el.getAttribute('numFmtId')), el.getAttribute('formatCode') || '']));
    const cellFonts = Object.entries(layoutModel.CELL_FONTS);
    const xfNodes = childrenByName(firstChild(doc.documentElement, 'cellXfs'), 'xf');
    const bookFont = fontName(fonts[Number(xfNodes[0]?.getAttribute('fontId') || 0)]).toLowerCase();
    return xfNodes.map(xf => {
      const classes = [];
      const font = fonts[Number(xf.getAttribute('fontId') || 0)];
      if (firstChild(font, 'b')) classes.push('style-text-bold');
      if (firstChild(font, 'i')) classes.push('style-text-italic');
      if (firstChild(font, 'u')) classes.push('style-text-underline');
      if (firstChild(font, 'strike')) classes.push('style-text-strike');
      const fontColor = firstChild(font, 'color');
      const textColor = colorClass(fontColor?.getAttribute('rgb'), false);
      if (textColor) classes.push(textColor);
      const fill = fills[Number(xf.getAttribute('fillId') || 0)];
      const fg = firstChild(firstChild(fill, 'patternFill'), 'fgColor');
      const fillClass = colorClass(fg?.getAttribute('rgb'), true);
      if (fillClass) classes.push(fillClass);
      if (Number(xf.getAttribute('borderId') || 0) > 0 && borders[Number(xf.getAttribute('borderId'))]) classes.push('style-border-all');
      const alignmentNode = firstChild(xf, 'alignment');
      const alignment = alignmentNode?.getAttribute('horizontal');
      if (['left', 'center', 'right'].includes(alignment)) classes.push(`style-align-${alignment}`);
      const vertical = alignmentNode?.getAttribute('vertical');
      if (['top', 'center', 'bottom'].includes(vertical)) classes.push(`style-valign-${vertical === 'center' ? 'middle' : vertical}`);
      if (isXmlTrue(alignmentNode?.getAttribute('wrapText'))) classes.push('style-wrap');
      const sourceFont = fontName(font);
      const fontKey = cellFonts.find(([, item]) => item.label.toLowerCase() === sourceFont.toLowerCase())?.[0];
      if (fontKey) classes.push(`style-font-${fontKey}`);
      const unknownFont = !fontKey && !DEFAULT_FONT_NAMES.has(sourceFont.toLowerCase()) && sourceFont.toLowerCase() !== bookFont ? sourceFont : '';
      const sizeClass = fontSizeClass(font);
      if (sizeClass) classes.push(sizeClass);
      const fmtId = Number(xf.getAttribute('numFmtId') || 0);
      const fmt = customFormats.get(fmtId) || '';
      // Формат числа: відомі коди стають класом style-nf-…; решта лишається Загальним і потрапляє в попередження.
      const numberFormat = window.TablesNumberFormat?.fromExcel(fmtId, fmt) || {};
      if (numberFormat.token) classes.push(numberFormat.token);
      return { classes: [...new Set(classes)].join(' '), unknownFormat: numberFormat.unknown || '', unknownFont };
    });
  }

  function cellCoords(ref) {
    const match = /^([A-Z]+)(\d+)$/i.exec(ref || '');
    if (!match) return null;
    let col = 0;
    for (const ch of match[1].toUpperCase()) col = col * 26 + ch.charCodeAt(0) - 64;
    return { col: col - 1, row: Number(match[2]), ref: match[1].toUpperCase() + Number(match[2]) };
  }

  // Об'єднані клітинки: прямокутники в межах 500×200 без перетинів. Значення й стилі прихованих
  // клітинок відкидаються — лишається ліва верхня, яку й показує Excel.
  function parseMergeCells(doc, data, cellStyles, sheetName, warnings) {
    const merges = [];
    let rejected = 0;
    let hiddenValues = 0;
    Array.from(doc.getElementsByTagNameNS('*', 'mergeCell')).forEach(node => {
      const [from, to = from] = String(node.getAttribute('ref') || '').split(':');
      const start = cellCoords(from);
      const end = cellCoords(to);
      const range = start && end
        ? [Math.min(start.col, end.col), Math.min(start.row, end.row), Math.max(start.col, end.col), Math.max(start.row, end.row)]
        : null;
      const overlaps = range && merges.some(merge => merge[0] <= range[2] && range[0] <= merge[2] && merge[1] <= range[3] && range[1] <= merge[3]);
      if (!range || range[3] > 500 || range[2] >= 200 || (range[0] === range[2] && range[1] === range[3]) || overlaps || merges.length >= 1000) {
        rejected++;
        return;
      }
      for (let r = range[1]; r <= range[3]; r++) {
        for (let c = range[0]; c <= range[2]; c++) {
          if (c === range[0] && r === range[1]) continue;
          const ref = colName(c) + r;
          if (data[ref] !== undefined) {
            delete data[ref];
            hiddenValues++;
          }
          delete cellStyles[ref];
        }
      }
      merges.push(range);
    });
    if (rejected) warnings.add(`некоректні, завеликі або перекриті об’єднання клітинок на аркуші ${sheetName}: ${rejected}`);
    if (hiddenValues) warnings.add(`значення під об’єднаними клітинками на аркуші ${sheetName}: ${hiddenValues} (лишилося значення лівої верхньої клітинки)`);
    return merges;
  }

  // Закріплення з першого вигляду аркуша. Розділення вікна без закріплення модель не має.
  function parseFreeze(doc, sheetName, warnings) {
    const freeze = { rows: 0, cols: 0 };
    const pane = firstChild(firstChild(firstChild(doc.documentElement, 'sheetViews'), 'sheetView'), 'pane');
    if (!pane) return freeze;
    if (!['frozen', 'frozenSplit'].includes(pane.getAttribute('state'))) {
      warnings.add(`розділення вікна без закріплення на аркуші ${sheetName}`);
      return freeze;
    }
    const read = (attribute, limit) => {
      const count = Number(pane.getAttribute(attribute) || 0);
      if (Number.isInteger(count) && count >= 0 && count < limit) return count;
      warnings.add(`некоректне або завелике закріплення на аркуші ${sheetName}`);
      return 0;
    };
    return { rows: read('ySplit', 500), cols: read('xSplit', 200) };
  }

  function parseSheet(bytes, shared, styles, name, warnings) {
    const doc = parseXml(bytes, `${name}.xml`);
    const data = {};
    const cellStyles = {};
    let maxRow = 1;
    let maxCol = 0;
    Array.from(doc.getElementsByTagNameNS('*', 'c')).forEach(cell => {
      const coords = cellCoords(cell.getAttribute('r'));
      if (!coords || coords.row > 500 || coords.col >= 200) {
        warnings.add('дані поза межами 500×200');
        return;
      }
      maxRow = Math.max(maxRow, coords.row);
      maxCol = Math.max(maxCol, coords.col);
      const type = cell.getAttribute('t') || '';
      const styleIndex = Number(cell.getAttribute('s') || 0);
      const style = styles[styleIndex] || { classes: '', unknownFormat: '' };
      const formula = firstChild(cell, 'f')?.textContent;
      const raw = firstChild(cell, 'v')?.textContent ?? '';
      let value = raw;
      if (formula != null) value = `=${window.TablesXlsxFormula.fromFileFormula(formula)}`;
      else if (type === 's') value = shared[Number(raw)] ?? '';
      else if (type === 'inlineStr') value = Array.from(cell.getElementsByTagNameNS('*', 't')).map(t => t.textContent || '').join('');
      else if (type === 'b') value = raw === '1' ? 'TRUE' : 'FALSE';
      // Дата й час лишаються числом-серіалом (як в Excel); формат змінює лише показ.
      if (String(value).length > MAX_CELL_LEN) {
        value = String(value).slice(0, MAX_CELL_LEN);
        warnings.add(`текст клітинок, довший за ${MAX_CELL_LEN} символів (решту обрізано)`);
      }
      if (value !== '') data[coords.ref] = String(value);
      if (value !== '' && style.unknownFormat) warnings.add(`числовий формат ${style.unknownFormat} (показано як Загальний)`);
      if (value !== '' && style.unknownFont) warnings.add(`шрифт ${style.unknownFont} (показано стандартним)`);
      if (style.classes) cellStyles[coords.ref] = style.classes;
    });
    const colWidths = {};
    const hiddenColSet = new Set();
    Array.from(doc.getElementsByTagNameNS('*', 'col')).forEach(col => {
      const min = Math.max(1, Number(col.getAttribute('min') || 1));
      const max = Math.min(200, Number(col.getAttribute('max') || min));
      if (!Number.isInteger(min) || !Number.isInteger(max) || min > max) return;
      const hidden = isXmlTrue(col.getAttribute('hidden'));
      const sourceWidth = Number(col.getAttribute('width') || 8.43);
      const width = hidden && sourceWidth === 0 ? 80
        : Math.max(50, Math.min(500, Math.round((Number.isFinite(sourceWidth) ? sourceWidth : 8.43) * 7 + 5)));
      for (let i = min; i <= max; i++) {
        colWidths[i - 1] = width;
        if (hidden) hiddenColSet.add(i - 1);
      }
      maxCol = Math.max(maxCol, max - 1);
    });
    const hiddenRowSet = new Set();
    childrenByName(firstChild(doc.documentElement, 'sheetData'), 'row').forEach(row => {
      const index = Number(row.getAttribute('r'));
      if (!isXmlTrue(row.getAttribute('hidden')) || !Number.isInteger(index) || index < 1 || index > 500) return;
      hiddenRowSet.add(index);
      maxRow = Math.max(maxRow, index);
    });
    const merges = parseMergeCells(doc, data, cellStyles, name, warnings);
    merges.forEach(merge => {
      maxRow = Math.max(maxRow, merge[3]);
      maxCol = Math.max(maxCol, merge[2]);
    });
    if (doc.getElementsByTagNameNS('*', 'conditionalFormatting').length) warnings.add('умовне форматування');
    const freeze = parseFreeze(doc, name, warnings);
    const rows = Math.max(60, maxRow, freeze.rows + 1);
    const cols = Math.max(30, maxCol + 1, freeze.cols + 1);
    const { normalizeHiddenList } = layoutModel;
    const hiddenRows = normalizeHiddenList([...hiddenRowSet], 1, rows);
    const hiddenCols = normalizeHiddenList([...hiddenColSet], 0, cols - 1);
    if (hiddenRowSet.size && !hiddenRows.length) warnings.add(`приховування всіх рядків аркуша ${name} (рядки показано)`);
    if (hiddenColSet.size && !hiddenCols.length) warnings.add(`приховування всіх стовпців аркуша ${name} (стовпці показано)`);
    return { name, cellData: data, cellStyles, colWidths, condRules: [], charts: [], merges, freeze, hiddenRows, hiddenCols, rows, cols };
  }

  // Ім'я книги Excel на абсолютний прямокутний діапазон одного аркуша: Дані!$B$2:$B$4.
  const DEFINED_NAME_REF_RE = /^(?:'((?:[^']|'')+)'|([^'!\s]+))!\$([A-Z]{1,3})\$(\d+)(?::\$([A-Z]{1,3})\$(\d+))?$/i;

  // Переносимо лише імена рівня книги на такий діапазон; решту називаємо в попередженні.
  function parseDefinedNames(workbook, sheets, sourceSheetNames, warnings) {
    const namedRanges = window.TablesNamedRanges;
    const names = [];
    const skipped = { sheetScoped: [], builtIn: [], incompatible: [], complex: [], outside: [] };
    Array.from(workbook.getElementsByTagNameNS('*', 'definedName')).forEach(node => {
      const name = String(node.getAttribute('name') || '');
      if (/^_xlnm\./i.test(name)) { skipped.builtIn.push(name.replace(/^_xlnm\./i, '')); return; }
      if (node.hasAttribute('localSheetId')) { skipped.sheetScoped.push(name); return; }
      if (typeof namedRanges?.nameError !== 'function' || namedRanges.nameError(name, names) || names.length >= namedRanges.MAX_COUNT) {
        skipped.incompatible.push(name);
        return;
      }
      const match = DEFINED_NAME_REF_RE.exec(String(node.textContent || '').trim());
      const sheetName = match ? (match[1] != null ? match[1].replace(/''/g, "'") : match[2]) : '';
      const sheetIndex = match ? sourceSheetNames.findIndex(source => source.toLowerCase() === sheetName.toLowerCase()) : -1;
      const start = match ? cellCoords(match[3] + match[4]) : null;
      const end = match?.[5] ? cellCoords(match[5] + match[6]) : start;
      if (sheetIndex < 0 || !start || !end || start.row < 1 || end.row < 1) { skipped.complex.push(name); return; }
      const cMin = Math.min(start.col, end.col);
      const cMax = Math.max(start.col, end.col);
      const rMin = Math.min(start.row, end.row);
      const rMax = Math.max(start.row, end.row);
      if (rMax > 500 || cMax >= 200) { skipped.outside.push(name); return; }
      const sheet = sheets[sheetIndex];
      sheet.rows = Math.max(sheet.rows, rMax);
      sheet.cols = Math.max(sheet.cols, cMax + 1);
      names.push({ name, sheet: sheet.name, range: [cMin, rMin, cMax, rMax] });
    });
    const report = (list, label) => { if (list.length) warnings.add(`${label} (${list.join(', ')})`); };
    report(skipped.sheetScoped, 'імена рівня аркуша');
    report(skipped.incompatible, 'імена, несумісні з ПЛЮС');
    report(skipped.complex, 'імена з формулами, кількома діапазонами чи відносними посиланнями');
    report(skipped.outside, 'імена поза межами 500×200');
    report(skipped.builtIn, 'службові імена Excel');
    return names;
  }

  async function importArrayBuffer(buffer, filename = 'Таблиця.xlsx') {
    if (!buffer || buffer.byteLength > MAX_BYTES) throw new Error('XLSX завеликий (максимум 12 МБ)');
    const files = await unzip(buffer);
    const workbookPath = files.has('xl/workbook.xml') ? 'xl/workbook.xml' : null;
    if (!workbookPath) throw new Error('У XLSX немає книги');
    const workbook = parseXml(files.get(workbookPath), 'workbook.xml');
    const relsPath = 'xl/_rels/workbook.xml.rels';
    if (!files.has(relsPath)) throw new Error('У XLSX немає зв’язків аркушів');
    const relationships = relMap(parseXml(files.get(relsPath), 'workbook.xml.rels'), workbookPath);
    const shared = parseSharedStrings(files);
    const styles = parseStyles(files);
    const warnings = new Set();
    const sheetNodes = Array.from(workbook.getElementsByTagNameNS('*', 'sheet')).slice(0, 50);
    if (!sheetNodes.length) throw new Error('XLSX не містить аркушів');
    const sourceNames = sheetNodes.map((sheet, index) => String(sheet.getAttribute('name') || `Аркуш${index + 1}`));
    const sheetPaths = [];
    const sheets = sheetNodes.map((sheet, index) => {
      const relId = sheet.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id') || sheet.getAttribute('r:id');
      const path = relationships.get(relId);
      if (!path || !files.has(path)) throw new Error(`Не знайдено дані аркуша ${index + 1}`);
      sheetPaths.push(path);
      return parseSheet(files.get(path), shared, styles, sourceNames[index].slice(0, 31), warnings);
    });
    const activeTab = Number(workbook.getElementsByTagNameNS('*', 'workbookView')[0]?.getAttribute('activeTab') || 0);
    for (const path of files.keys()) {
      if (/^(xl\/(pivotTables|chartsheets)\/|xl\/vbaProject)/i.test(path)) warnings.add('зведені таблиці, листи діаграм або макроси');
    }
    // Діаграми й інші об'єкти малюнка аркуша: перенесене й точний перелік решти.
    const chartsApi = window.TablesXlsxCharts;
    const chartStats = chartsApi?.createImportStats();
    sheets.forEach((sheet, index) => {
      sheet.charts = chartsApi ? chartsApi.parseSheetCharts({
        files, sheetPath: sheetPaths[index], sheet, sheetName: sourceNames[index], stats: chartStats,
        helpers: { childrenByName, firstChild, parseXml, relMap, resolvePath }
      }) : [];
    });
    chartsApi?.reportImportLosses(chartStats, warnings);
    const names = parseDefinedNames(workbook, sheets, sourceNames, warnings);
    return {
      payload: { type: 'art-tables-workbook', version: window.TablesWorkbookFile?.WORKBOOK_FILE_VERSION ?? 6, name: filename.replace(/\.xlsx$/i, ''), activeSheet: Math.max(0, Math.min(sheets.length - 1, activeTab)), sheets, names },
      warnings: [...warnings]
    };
  }

  function crc32(bytes) {
    let crc = 0xffffffff;
    for (const byte of bytes) {
      crc ^= byte;
      for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
    }
    return (crc ^ 0xffffffff) >>> 0;
  }

  function dosDateTime() {
    const d = new Date();
    return {
      time: (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2),
      date: ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate()
    };
  }

  function concat(parts) {
    const length = parts.reduce((sum, part) => sum + part.byteLength, 0);
    const out = new Uint8Array(length);
    let offset = 0;
    parts.forEach(part => { out.set(part, offset); offset += part.byteLength; });
    return out;
  }

  function zipStore(entries) {
    const locals = [];
    const centrals = [];
    let offset = 0;
    const stamp = dosDateTime();
    entries.forEach(([filename, text]) => {
      const name = textEncoder.encode(filename);
      const data = typeof text === 'string' ? textEncoder.encode(text) : text;
      const crc = crc32(data);
      const local = new Uint8Array(30 + name.length + data.length);
      const lv = new DataView(local.buffer);
      lv.setUint32(0, 0x04034b50, true); lv.setUint16(4, 20, true); lv.setUint16(6, 0x0800, true);
      lv.setUint16(10, stamp.time, true); lv.setUint16(12, stamp.date, true); lv.setUint32(14, crc, true);
      lv.setUint32(18, data.length, true); lv.setUint32(22, data.length, true); lv.setUint16(26, name.length, true);
      local.set(name, 30); local.set(data, 30 + name.length); locals.push(local);
      const central = new Uint8Array(46 + name.length);
      const cv = new DataView(central.buffer);
      cv.setUint32(0, 0x02014b50, true); cv.setUint16(4, 20, true); cv.setUint16(6, 20, true); cv.setUint16(8, 0x0800, true);
      cv.setUint16(12, stamp.time, true); cv.setUint16(14, stamp.date, true); cv.setUint32(16, crc, true);
      cv.setUint32(20, data.length, true); cv.setUint32(24, data.length, true); cv.setUint16(28, name.length, true); cv.setUint32(42, offset, true);
      central.set(name, 46); centrals.push(central); offset += local.length;
    });
    const centralSize = centrals.reduce((sum, item) => sum + item.length, 0);
    const end = new Uint8Array(22);
    const ev = new DataView(end.buffer);
    ev.setUint32(0, 0x06054b50, true); ev.setUint16(8, entries.length, true); ev.setUint16(10, entries.length, true);
    ev.setUint32(12, centralSize, true); ev.setUint32(16, offset, true);
    return concat([...locals, ...centrals, end]);
  }

  function colName(index) {
    let n = index + 1, out = '';
    while (n) { n--; out = String.fromCharCode(65 + (n % 26)) + out; n = Math.floor(n / 26); }
    return out;
  }

  // Середнє вертикальне вирівнювання в Excel зветься center; стандартний шрифт клітинки — Calibri 11.
  function layoutDescriptor(layout) {
    const { CELL_DEFAULT_SIZE, CELL_FONTS } = layoutModel;
    return {
      wrap: layout.wrap, valign: layout.valign === 'middle' ? 'center' : layout.valign,
      fontName: CELL_FONTS[layout.font]?.label || 'Calibri', fontSize: layout.size || CELL_DEFAULT_SIZE
    };
  }

  function alignmentXml(d) {
    const attributes = `${d.align ? ` horizontal="${d.align}"` : ''}${d.valign ? ` vertical="${d.valign}"` : ''}${d.wrap ? ' wrapText="1"' : ''}`;
    return attributes && `<alignment${attributes}/>`;
  }

  function styleDescriptor(classString) {
    const set = new Set(String(classString || '').split(/\s+/));
    const fontColors = { 'style-text-slate': '334155', 'style-text-red': 'DC2626', 'style-text-orange': 'EA580C', 'style-text-amber': 'D97706', 'style-text-green': '16A34A', 'style-text-teal': '0F766E', 'style-text-blue': '2563EB', 'style-text-indigo': '4F46E5', 'style-text-purple': '7C3AED', 'style-text-pink': 'DB2777', 'style-text-brown': '92400E' };
    const fills = { 'style-bg-yellow': 'FEF9C3', 'style-bg-green': 'DCFCE7', 'style-bg-red': 'FEE2E2', 'style-bg-blue': 'DBEAFE', 'style-bg-indigo': 'E0E7FF', 'style-bg-purple': 'EDE9FE', 'style-bg-pink': 'FCE7F3', 'style-bg-orange': 'FFEDD5', 'style-bg-gray': 'F1F5F9', 'style-bg-teal': 'CCFBF1' };
    const color = Object.keys(fontColors).find(key => set.has(key));
    const fill = Object.keys(fills).find(key => set.has(key));
    const align = ['left', 'center', 'right'].find(value => set.has(`style-align-${value}`)) || '';
    // Формат числа (новий клас style-nf-… або старий style-num-*) → вбудований numFmtId або власний formatCode.
    const nf = window.TablesNumberFormat;
    const excelFormat = nf ? nf.toExcel(nf.specFromClasses(String(classString || ''))) : { id: 0, code: 'General' };
    const numFmtId = excelFormat.id ?? 0;
    const formatCode = excelFormat.id == null ? excelFormat.code : '';
    const layout = layoutModel.describeCellLayout(classString);
    return { bold: set.has('style-text-bold'), italic: set.has('style-text-italic'), underline: set.has('style-text-underline'), strike: set.has('style-text-strike'), color: fontColors[color] || '', fill: fills[fill] || '', border: set.has('style-border-all'), align, numFmtId, formatCode, ...layoutDescriptor(layout) };
  }

  function buildStyles(sheets) {
    const descriptors = [{ bold: false, italic: false, underline: false, strike: false, color: '', fill: '', border: false, align: '', numFmtId: 0, formatCode: '', ...layoutDescriptor({}) }];
    const map = new Map([['', 0]]);
    sheets.forEach(sheet => Object.values(sheet.cellStyles || {}).forEach(value => {
      const d = styleDescriptor(value);
      const key = JSON.stringify(d);
      if (!map.has(key)) { map.set(key, descriptors.length); descriptors.push(d); }
    }));
    const fonts = descriptors.map(d => `<font><sz val="${d.fontSize}"/><name val="${xmlEscape(d.fontName)}"/>${d.bold ? '<b/>' : ''}${d.italic ? '<i/>' : ''}${d.underline ? '<u/>' : ''}${d.strike ? '<strike/>' : ''}${d.color ? `<color rgb="FF${d.color}"/>` : '<color theme="1"/>'}</font>`);
    const fillList = ['<fill><patternFill patternType="none"/></fill>', '<fill><patternFill patternType="gray125"/></fill>'];
    const fillIds = descriptors.map(d => { if (!d.fill) return 0; fillList.push(`<fill><patternFill patternType="solid"><fgColor rgb="FF${d.fill}"/><bgColor indexed="64"/></patternFill></fill>`); return fillList.length - 1; });
    const borderList = ['<border><left/><right/><top/><bottom/><diagonal/></border>', '<border><left style="thin"/><right style="thin"/><top style="thin"/><bottom style="thin"/><diagonal/></border>'];
    // Власні формати чисел: numFmtId від 164, кожен код записано один раз.
    const customCodes = [...new Set(descriptors.map(d => d.formatCode).filter(Boolean))];
    const numFmtIdOf = d => (d.formatCode ? 164 + customCodes.indexOf(d.formatCode) : d.numFmtId);
    const numFmtsXml = customCodes.length
      ? `<numFmts count="${customCodes.length}">${customCodes.map((code, i) => `<numFmt numFmtId="${164 + i}" formatCode="${xmlEscape(code)}"/>`).join('')}</numFmts>`
      : '';
    const xfs = descriptors.map((d, i) => `<xf numFmtId="${numFmtIdOf(d)}" fontId="${i}" fillId="${fillIds[i]}" borderId="${d.border ? 1 : 0}" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyNumberFormat="1"${alignmentXml(d) ? ' applyAlignment="1"' : ''}>${alignmentXml(d)}</xf>`);
    return {
      indexFor(value) { const key = JSON.stringify(styleDescriptor(value)); return map.get(key) ?? 0; },
      xml: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${numFmtsXml}<fonts count="${fonts.length}">${fonts.join('')}</fonts><fills count="${fillList.length}">${fillList.join('')}</fills><borders count="${borderList.length}">${borderList.join('')}</borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="${xfs.length}">${xfs.join('')}</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`
    };
  }

  function isoToSerial(value) {
    const match = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?$/.exec(value);
    if (!match) return null;
    const time = Date.UTC(+match[1], +match[2] - 1, +match[3], +(match[4] || 0), +(match[5] || 0), +(match[6] || 0));
    return time / 86400000 + 25569;
  }

  function textCellXml(ref, styleIndex, text) {
    return `<c r="${ref}" s="${styleIndex}" t="inlineStr"><is><t xml:space="preserve">${xmlEscape(text)}</t></is></c>`;
  }

  // Формула з кешованим значенням того типу, який дав би Excel. Невідомий результат не
  // записуємо як 0: без <v> програма рахує формулу сама (workbook має fullCalcOnLoad).
  // Формулу, якої Excel не приймає, пишемо текстом: інакше він не відкрив би всю книгу.
  function formulaCellXml(ref, styleIndex, formula, cached) {
    const fileFormula = window.TablesXlsxFormula.toFileFormula(formula);
    if (fileFormula === null) return textCellXml(ref, styleIndex, `=${formula}`);
    const f = `<f>${xmlEscape(fileFormula)}</f>`;
    switch (cached?.kind) {
      case 'number': return `<c r="${ref}" s="${styleIndex}">${f}<v>${cached.value}</v></c>`;
      case 'boolean': return `<c r="${ref}" s="${styleIndex}" t="b">${f}<v>${cached.value ? 1 : 0}</v></c>`;
      case 'string': return `<c r="${ref}" s="${styleIndex}" t="str">${f}<v>${xmlEscape(cached.value)}</v></c>`;
      case 'error': return `<c r="${ref}" s="${styleIndex}" t="e">${f}<v>${xmlEscape(cached.value)}</v></c>`;
      default: return `<c r="${ref}" s="${styleIndex}">${f}</c>`;
    }
  }

  function sheetViewsXml(freeze) {
    const rows = freeze?.rows || 0;
    const cols = freeze?.cols || 0;
    if (!rows && !cols) return '';
    const pane = rows && cols ? 'bottomRight' : rows ? 'bottomLeft' : 'topRight';
    return `<sheetViews><sheetView workbookViewId="0"><pane${cols ? ` xSplit="${cols}"` : ''}${rows ? ` ySplit="${rows}"` : ''} topLeftCell="${colName(cols)}${rows + 1}" activePane="${pane}" state="frozen"/><selection pane="${pane}"/></sheetView></sheetViews>`;
  }

  // «1 234,5» іде у файл числом 1234.5, тож пропуск між тисячами зберігаємо форматом числа.
  function withGroupedNumberFormats(sheet) {
    const cellStyles = { ...sheet.cellStyles };
    Object.entries(sheet.cellData || {}).forEach(([ref, raw]) => {
      if (!isGroupedNumberText(raw) || window.TablesNumberFormat.specFromClasses(cellStyles[ref] || '')) return;
      const decimals = normalizeNumberText(raw).split('.')[1]?.length || 0;
      const token = window.TablesNumberFormat.tokenOf({ kind: 'number', decimals, thousands: true });
      cellStyles[ref] = `${cellStyles[ref] || ''} ${token}`.trim();
    });
    return { ...sheet, cellStyles };
  }

  function sheetXml(sheet, styles, cacheFor = () => ({ kind: 'unknown' }), hasDrawing = false) {
    const styleMap = sheet.cellStyles || {};
    const refs = [...new Set([...Object.keys(sheet.cellData || {}), ...Object.keys(styleMap)])]
      .map(ref => ({ ref: ref.toUpperCase(), coords: cellCoords(ref) })).filter(item => item.coords)
      .sort((a, b) => a.coords.row - b.coords.row || a.coords.col - b.coords.col);
    const rows = new Map();
    refs.forEach(({ ref, coords }) => {
      const raw = String(sheet.cellData?.[ref] ?? '');
      const s = styles.indexFor(styleMap[ref] || '');
      let cell;
      if (raw.startsWith('=')) cell = formulaCellXml(ref, s, raw.slice(1), cacheFor(raw.slice(1)));
      else {
        const dateSerial = isoToSerial(raw);
        // Те саме правило, що й у формулах: «1,5» і «1 234,5» — числа, а «0x10» — текст.
        const number = textToNumber(raw);
        const nfKind = window.TablesNumberFormat?.specFromClasses(styleMap[ref] || '')?.kind;
        const isDateStyle = nfKind === 'date' || nfKind === 'time';
        if (dateSerial != null && isDateStyle) cell = `<c r="${ref}" s="${s}"><v>${dateSerial}</v></c>`;
        else if (nfKind === 'text') cell = textCellXml(ref, s, raw);
        else if (Number.isFinite(number)) cell = `<c r="${ref}" s="${s}"><v>${number}</v></c>`;
        else cell = textCellXml(ref, s, raw);
      }
      if (!rows.has(coords.row)) rows.set(coords.row, []);
      rows.get(coords.row).push(cell);
    });
    const hiddenCols = new Set(sheet.hiddenCols || []);
    const hiddenRows = new Set(sheet.hiddenRows || []);
    // Прихований стовпець без власної ширини пишемо зі стандартною (80 px), прихований рядок без клітинок — порожнім.
    const cols = [...new Set([...Object.keys(sheet.colWidths || {}).map(Number), ...hiddenCols])].sort((a, b) => a - b)
      .map(index => `<col min="${index + 1}" max="${index + 1}" width="${Math.max(1, (Number(sheet.colWidths?.[index] ?? 80) - 5) / 7).toFixed(2)}"${hiddenCols.has(index) ? ' hidden="1"' : ''} customWidth="1"/>`).join('');
    const rowXml = [...new Set([...rows.keys(), ...hiddenRows])].sort((a, b) => a - b)
      .map(r => `<row r="${r}"${hiddenRows.has(r) ? ' hidden="1"' : ''}>${(rows.get(r) || []).join('')}</row>`).join('');
    // Порожній <cols></cols> недопустимий за схемою OOXML: Microsoft Excel через нього не відкривав файл.
    const relNs = hasDrawing ? ' xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"' : '';
    // Порядок CT_Worksheet: sheetViews → cols → sheetData → mergeCells → drawing.
    const merges = sheet.merges || [];
    const mergeXml = merges.length
      ? `<mergeCells count="${merges.length}">${merges.map(([cMin, rMin, cMax, rMax]) => `<mergeCell ref="${colName(cMin)}${rMin}:${colName(cMax)}${rMax}"/>`).join('')}</mergeCells>`
      : '';
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"${relNs}>${sheetViewsXml(sheet.freeze)}${cols ? `<cols>${cols}</cols>` : ''}<sheetData>${rowXml}</sheetData>${mergeXml}${hasDrawing ? '<drawing r:id="rId1"/>' : ''}</worksheet>`;
  }

  function exportArrayBuffer(rawPayload) {
    const payload = window.TablesWorkbookFile?.validateWorkbookPayload ? window.TablesWorkbookFile.validateWorkbookPayload(rawPayload) : rawPayload;
    const sheets = (payload.sheets || []).map(withGroupedNumberFormats);
    const populatedCells = sheets.reduce((sum, sheet) => sum + new Set([
      ...Object.keys(sheet.cellData || {}), ...Object.keys(sheet.cellStyles || {})
    ]).size, 0);
    if (populatedCells > MAX_POPULATED_CELLS) throw new Error(`Забагато заповнених клітинок для XLSX (максимум ${MAX_POPULATED_CELLS})`);
    const styles = buildStyles(sheets);
    // Кеш рахуємо з експортованої книги (усі аркуші), а не з живої сітки.
    const evaluateForExport = window.TablesFormulaEngine?.evaluateFormulaForExport;
    const names = Array.isArray(payload.names) ? payload.names : [];
    // Зламані імена (#REF!) не пишемо: describeExportLosses називає їх перед експортом.
    const addressOf = window.TablesNamedRanges?.address;
    const definedNames = typeof addressOf === 'function'
      ? names.filter(entry => entry.sheet && Array.isArray(entry.range))
        .map(entry => `<definedName name="${xmlEscape(entry.name)}">${xmlText(addressOf(entry))}</definedName>`).join('')
      : '';
    // Діаграми: малюнок на аркуш, кеші значень рахуються з експортованої книги.
    const chartsApi = window.TablesXlsxCharts;
    const chartEntries = [];
    const chartOverrides = [];
    const drawingSheets = new Set();
    let chartCount = 0;
    if (chartsApi && typeof addressOf === 'function') {
      sheets.forEach((sheet, i) => {
        const built = chartsApi.buildSheetCharts({
          sheet, chartStart: chartCount + 1, drawingIndex: drawingSheets.size + 1,
          rangeRef: range => addressOf({ sheet: sheet.name, range }),
          valueAt: (col, row) => exportCellValue(sheets, i, names, col, row)
        });
        if (!built) return;
        drawingSheets.add(i);
        chartCount += built.charts.length;
        chartEntries.push([`xl/worksheets/_rels/sheet${i + 1}.xml.rels`, built.sheetRels], [`xl/drawings/drawing${drawingSheets.size}.xml`, built.drawing],
          [`xl/drawings/_rels/drawing${drawingSheets.size}.xml.rels`, built.drawingRels], ...built.charts);
        chartOverrides.push(`<Override PartName="/xl/drawings/drawing${drawingSheets.size}.xml" ContentType="${chartsApi.DRAWING_CONTENT_TYPE}"/>`,
          ...built.charts.map(([path]) => `<Override PartName="/${path}" ContentType="${chartsApi.CHART_CONTENT_TYPE}"/>`));
      });
    }
    const sheetEntries = sheets.map((sheet, i) => [`xl/worksheets/sheet${i + 1}.xml`, sheetXml(sheet, styles,
      formula => (typeof evaluateForExport === 'function' ? evaluateForExport(formula, sheets, i, names) : { kind: 'unknown' }), drawingSheets.has(i))]);
    const workbookSheets = sheets.map((sheet, i) => `<sheet name="${xmlEscape(sheet.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('');
    const workbookRels = sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('') + `<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>`;
    const overrides = sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('');
    const entries = [
      ['[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${overrides}${chartOverrides.join('')}</Types>`],
      ['_rels/.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>'],
      ['xl/workbook.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><bookViews><workbookView activeTab="${payload.activeSheet || 0}"/></bookViews><sheets>${workbookSheets}</sheets>${definedNames ? `<definedNames>${definedNames}</definedNames>` : ''}<calcPr calcMode="auto" fullCalcOnLoad="1"/></workbook>`],
      ['xl/_rels/workbook.xml.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${workbookRels}</Relationships>`],
      ['xl/styles.xml', styles.xml],
      ...sheetEntries,
      ...chartEntries
    ];
    return zipStore(entries).buffer;
  }

  // Значення клітинки для кешу діаграми: текст або число; формула — лише обчислене як у Excel.
  function exportCellValue(sheets, sheetIndex, names, col, row) {
    const raw = sheets[sheetIndex]?.cellData?.[colName(col) + row];
    if (raw == null || raw === '') return '';
    const text = String(raw);
    if (!text.startsWith('=')) return text;
    const evaluate = window.TablesFormulaEngine?.evaluateFormulaForExport;
    const cached = typeof evaluate === 'function' ? evaluate(text.slice(1), sheets, sheetIndex, names) : { kind: 'unknown' };
    return cached.kind === 'number' || cached.kind === 'string' ? cached.value : '';
  }

  function currentPayload() {
    if (typeof syncActiveSheetFromGlobals === 'function') syncActiveSheetFromGlobals();
    return { type: 'art-tables-workbook', version: window.TablesWorkbookFile?.WORKBOOK_FILE_VERSION ?? 6, name: workbookName, activeSheet, sheets, names: workbookNames };
  }

  // Що саме з ПОТОЧНОЇ книги не потрапить у XLSX. Об'єкти, відкинуті ще під час
  // імпорту XLSX, у книзі вже відсутні, тож їх тут не згадуємо й не обіцяємо.
  function describeExportLosses(rawPayload) {
    const payload = window.TablesWorkbookFile?.validateWorkbookPayload ? window.TablesWorkbookFile.validateWorkbookPayload(rawPayload) : rawPayload;
    const sheets = payload.sheets || [];
    const losses = [];
    const condSheets = sheets.filter(sheet => (sheet.condRules || []).length);
    if (condSheets.length) {
      const rules = condSheets.reduce((sum, sheet) => sum + sheet.condRules.length, 0);
      losses.push(`умовне форматування (правил: ${rules}; аркуші: ${condSheets.map(sheet => sheet.name).join(', ')})`);
    }
    const brokenNames = (payload.names || []).filter(entry => !entry.sheet || !Array.isArray(entry.range));
    if (brokenNames.length) {
      losses.push(`іменовані діапазони з помилкою #REF! (${brokenNames.map(entry => entry.name).join(', ')}) — формули з ними в Excel покажуть #NAME?`);
    }
    const rejected = sheets.flatMap(sheet => Object.entries(sheet.cellData || {})
      .filter(([, raw]) => String(raw).startsWith('=') && window.TablesXlsxFormula.toFileFormula(String(raw).slice(1)) === null)
      .map(([ref]) => `${sheet.name}!${ref}`));
    if (rejected.length) {
      const more = rejected.length > 5 ? ` та ще ${rejected.length - 5}` : '';
      losses.push(`формули, яких Excel не приймає (${rejected.slice(0, 5).join(', ')}${more}) — у XLSX вони стануть текстом`);
    }
    const emptyCharts = [];
    sheets.forEach(sheet => (sheet.charts || []).forEach((chart, index) => {
      if (!chart.series.length) emptyCharts.push(`«${chart.title || `Діаграма ${index + 1}`}» на аркуші ${sheet.name}`);
    }));
    if (emptyCharts.length) losses.push(`діаграми без даних (${emptyCharts.join(', ')}) — у XLSX їх не буде`);
    return losses;
  }

  function downloadXlsx(payload, { markSaved = true } = {}) {
    try {
      const buffer = exportArrayBuffer(payload);
      const blob = new Blob([buffer], { type: MIME });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `${normalizeFileName(workbookName)}.xlsx`;
      document.body.appendChild(link); link.click(); link.remove(); URL.revokeObjectURL(url);
      if (markSaved && typeof markWorkbookSaved === 'function') markWorkbookSaved();
    } catch (error) {
      showInfoModal(`Не вдалося створити XLSX: ${error?.message || 'помилка експорту'}`);
    }
  }

  let lossDialogBound = false;
  let pendingLossyPayload = null;

  function bindLossDialog() {
    if (lossDialogBound) return;
    lossDialogBound = true;
    // Власні обробники діалогу: не залежимо від того, чи вже прив'язано глобальні data-close-modal.
    document.getElementById('xlsxLossCancel')?.addEventListener('click', () => {
      pendingLossyPayload = null;
      closeModal('xlsxLossModal');
    });
    document.getElementById('xlsxLossExport')?.addEventListener('click', () => {
      const payload = pendingLossyPayload;
      pendingLossyPayload = null;
      closeModal('xlsxLossModal');
      // Книга збережена не повністю: втрачене лишається лише в документі й чернетці,
      // тож стан «є незбережені зміни» не знімаємо.
      if (payload) downloadXlsx(payload, { markSaved: false });
    });
    document.getElementById('xlsxLossSaveArttab')?.addEventListener('click', () => {
      pendingLossyPayload = null;
      closeModal('xlsxLossModal');
      window.TablesWorkbookFile?.exportWorkbook?.();
    });
  }

  // Без втрат — одразу XLSX. Зі втратами — спершу чесний перелік і вибір, файл не створюється.
  function exportWorkbook() {
    let payload;
    let losses;
    try {
      payload = currentPayload();
      losses = describeExportLosses(payload);
    } catch (error) {
      showInfoModal(`Не вдалося створити XLSX: ${error?.message || 'помилка експорту'}`);
      return;
    }
    const text = document.getElementById('xlsxLossText');
    if (!losses.length || !text) {
      downloadXlsx(payload);
      return;
    }
    bindLossDialog();
    pendingLossyPayload = payload;
    text.textContent = `У файлі XLSX не збережеться:\n• ${losses.join('\n• ')}\n\nФайл .arttab зберігає все це для подальшого редагування в ПЛЮС Таблицях.`;
    openModal('xlsxLossModal');
  }

  function triggerImport() {
    const input = document.getElementById('xlsxFileInput');
    if (!input) return;
    if (window.OfficeUI?.openFilePicker?.(input)) return;
    input.value = ''; input.click();
  }

  async function importFile(file) {
    try {
      if (!file || file.size > MAX_BYTES) throw new Error('XLSX завеликий (максимум 12 МБ)');
      const result = await importArrayBuffer(await file.arrayBuffer(), file.name);
      window.TablesWorkbookFile?.applyWorkbookPayload?.(result.payload);
      const warning = result.warnings.length ? `\n\nНе перенесено у цьому файлі: ${result.warnings.join(', ')}.` : '';
      showInfoModal(`XLSX імпортовано.${warning}\n\nПідтримано: аркуші, числа, текст, дати, базові формули, іменовані діапазони, стовпчасті, лінійні й кругові діаграми, об’єднані клітинки, ширини колонок, закріплення, приховані рядки й стовпці, перенесення тексту, шрифти й базове форматування. Не підтримуються: зображення, інші типи діаграм, pivot, макроси та формули поза набором ПЛЮС.`);
      return result;
    } catch (error) {
      showInfoModal(`Не вдалося відкрити XLSX: ${error?.message || 'помилка читання'}`);
      return null;
    }
  }

  return { describeExportLosses, exportArrayBuffer, exportWorkbook, importArrayBuffer, importFile, triggerImport, MIME, MAX_BYTES };
}));
