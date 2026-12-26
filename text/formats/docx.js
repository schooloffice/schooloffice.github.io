'use strict';
/* formats/docx.js — .docx імпорт/експорт */

const ArtDocx = (() => {
  const MAX_IMPORTED_DOM_NODES = 50_000;
  const MAX_IMPORTED_TEXT_CHARS = 5 * 1024 * 1024;
  const MAX_IMPORTED_IMAGES = 100;
  const PAGE_SIZES_TWIPS = {
    a4: { width: 11906, height: 16838 },
    a5: { width: 8391, height: 11906 },
    letter: { width: 12240, height: 15840 }
  };
  const DEFAULT_MARGINS_CM = { top: 2, right: 1.5, bottom: 2, left: 3 };
  const CM_TO_TWIPS = 1440 / 2.54;

  // Читає власний імпортер (formats/docx-import.js). Файл, з яким він не впорався, не відкриваємо:
  // виняток доходить до редактора раніше, ніж той змінює відкритий документ.
  async function importDocx(file) {
    let own;
    try {
      own = await ArtDocxImport.read(await file.arrayBuffer());
    } catch (error) {
      const reason = error?.name === 'DocxImportError' ? error.message
        : 'файл пошкоджено або збережено незвично. Відкрийте його у Word і збережіть ще раз як .docx';
      throw new Error(`Не вдалося прочитати .docx: ${reason}.`);
    }
    const html = ArtSanitize.clean(own.html);
    _validateConvertedHtml(html);
    return {
      html,
      meta: { format: 'docx', fileName: file.name, warnings: [], notices: own.notices, page: own.page, headerFooter: own.headerFooter }
    };
  }

  // Налаштування розділу з data-art-section: «орієнтація розмір top right bottom left» (см).
  function _sectionMeta(node, previous = {}) {
    const [orientation, pageSize, ...values] = String(node.getAttribute('data-art-section') || '').trim().split(/\s+/);
    const base = { ...DEFAULT_MARGINS_CM, ...(previous.margins || {}) };
    const margins = {};
    ['top', 'right', 'bottom', 'left'].forEach((side, index) => {
      const numeric = Number(values[index]);
      margins[side] = values[index] !== undefined && values[index] !== '' && Number.isFinite(numeric) ? numeric : Number(base[side]);
    });
    // П'ятий числовий токен — кількість колонок (1–3); без нього розділ має одну колонку.
    const columnsValue = Math.round(Number(values[4]));
    return {
      orientation: ['portrait', 'landscape'].includes(orientation) ? orientation : (previous.orientation === 'landscape' ? 'landscape' : 'portrait'),
      pageSize: Object.prototype.hasOwnProperty.call(PAGE_SIZES_TWIPS, pageSize) ? pageSize : (previous.pageSize || 'a4'),
      margins,
      columns: values[4] !== undefined && Number.isFinite(columnsValue) && columnsValue >= 1 ? Math.min(3, columnsValue) : 1
    };
  }

  function _validateConvertedHtml(html) {
    const template = document.createElement('template');
    template.innerHTML = html;
    const walker = document.createTreeWalker(template.content, NodeFilter.SHOW_ALL);
    let nodes = 0;
    while (walker.nextNode()) {
      nodes += 1;
      if (nodes > MAX_IMPORTED_DOM_NODES) {
        throw new Error(`DOCX містить забагато елементів. Максимум — ${MAX_IMPORTED_DOM_NODES}.`);
      }
    }
    if ((template.content.textContent || '').length > MAX_IMPORTED_TEXT_CHARS) {
      throw new Error('DOCX містить забагато тексту для безпечного відкриття.');
    }
    if (template.content.querySelectorAll('img').length > MAX_IMPORTED_IMAGES) {
      throw new Error(`DOCX містить забагато зображень. Максимум — ${MAX_IMPORTED_IMAGES}.`);
    }
  }

  // Word зберігає виділення не довільним кольором, а однією з іменованих назв, і всі вони
  // насичені. Палітра редактора пастельна, тож за простою відстанню в RGB будь-який пастельний
  // колір опинявся біля lightGray. Тому колір спершу переводимо в HSL: сірі відтінки йдуть за
  // яскравістю, решта — за тоном, а темні кольори отримують «dark»-варіант назви.
  const HORIZONTAL_RULE_STYLE_ID = 'HorizontalRule';
  const QUOTE_STYLE_ID = 'Quote';
  const HIGHLIGHT_HUES = [
    { max: 15, name: 'red', dark: 'darkRed' },
    { max: 65, name: 'yellow', dark: 'darkYellow' },
    { max: 160, name: 'green', dark: 'darkGreen' },
    { max: 200, name: 'cyan', dark: 'darkCyan' },
    { max: 265, name: 'blue', dark: 'darkBlue' },
    { max: 330, name: 'magenta', dark: 'darkMagenta' },
    { max: 360, name: 'red', dark: 'darkRed' }
  ];

  function _wordHighlight(cssColor) {
    const hex = _cssColorToHex(cssColor);
    if (!hex) return '';
    const [r, g, b] = [0, 2, 4].map(i => parseInt(hex.slice(i, i + 2), 16) / 255);
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const lightness = (max + min) / 2;
    const delta = max - min;
    const saturation = delta === 0 ? 0 : delta / (1 - Math.abs(2 * lightness - 1));
    // Майже чорний колір Word показує як black, хоча відтінок у ньому ще помітний.
    if (lightness < 0.12) return 'black';
    if (saturation < 0.15) {
      if (lightness > 0.92) return 'white';
      if (lightness > 0.6) return 'lightGray';
      if (lightness > 0.25) return 'darkGray';
      return 'black';
    }
    let hue = 0;
    if (max === r) hue = ((g - b) / delta) % 6;
    else if (max === g) hue = (b - r) / delta + 2;
    else hue = (r - g) / delta + 4;
    hue = (hue * 60 + 360) % 360;
    const bucket = HIGHLIGHT_HUES.find(entry => hue < entry.max) || HIGHLIGHT_HUES[0];
    return lightness < 0.35 ? bucket.dark : bucket.name;
  }

  async function exportDocx(html, meta = {}) {
    if (typeof docx === 'undefined') throw new Error('Бібліотека docx.js не завантажена');
    const { Document, Packer, Paragraph, TextRun, ImageRun, HeadingLevel, AlignmentType, UnderlineType, PageOrientation, Table, TableRow, TableCell, WidthType, PageBreak, ExternalHyperlink, LineRuleType, Header, Footer, Tab, TabStopType, LeaderType, PageNumber, BorderStyle } = docx;
    const div = document.createElement('div');
    div.innerHTML = html;
    // Пропорції зображення відомі лише після декодування.
    await Promise.all([...div.querySelectorAll('img')].map(img => img.decode().catch(() => {})));
    // Розриви розділів ділять документ на розділи Word, кожен зі своєю геометрією.
    const sectionList = [{ meta, children: [] }];
    let children = sectionList[0].children;

    function css(node, prop) {
      return (node.style && node.style[prop]) || '';
    }

    function collectRuns(node, fmt = {}) {
      if (node.nodeType === Node.TEXT_NODE) {
        const text = node.textContent || '';
        // Табуляція у Word — окремий елемент, а не символ у тексті.
        const parts = text.split('\t').flatMap((part, index) => [...(index ? [new Tab()] : []), ...(part ? [part] : [])]);
        return text ? [new TextRun({
          ...(text.includes('\t') ? { children: parts } : { text }),
          superScript: fmt.position === 'super' || undefined,
          subScript: fmt.position === 'sub' || undefined,
          // Стиль Word: без нього посилання мало б вигляд звичайного тексту.
          style: fmt.link ? 'Hyperlink' : undefined,
          bold: fmt.bold,
          italics: fmt.italics,
          underline: fmt.underline ? { type: UnderlineType.SINGLE } : undefined,
          strike: fmt.strike,
          font: fmt.font,
          size: fmt.size,
          color: fmt.color,
          highlight: fmt.highlight
        })] : [];
      }
      if (node.nodeType !== Node.ELEMENT_NODE) return [];
      const tag = node.tagName.toLowerCase();
      if (tag === 'br') return [new TextRun({ text: '', break: 1 })];
      if (tag === 'img') {
        const imgRun = _imageRunFromNode(node, ImageRun);
        return imgRun ? [imgRun] : [];
      }
      const next = {
        link: fmt.link,
        bold: fmt.bold || ['b','strong'].includes(tag),
        italics: fmt.italics || ['i','em'].includes(tag),
        underline: fmt.underline || tag === 'u',
        strike: fmt.strike || ['s','strike'].includes(tag),
        font: _fontName(node.style.fontFamily) || fmt.font,
        position: ['super', 'sub'].includes(node.style.verticalAlign) ? node.style.verticalAlign : fmt.position,
        size: _cssToHalfPoints(node.style.fontSize) || fmt.size,
        color: _cssColorToHex(node.style.color) || fmt.color,
        highlight: _wordHighlight(node.style.backgroundColor) || fmt.highlight
      };
      const link = tag === 'a' && /^(?:https?:|mailto:)/i.test(node.getAttribute('href') || '') ? node.getAttribute('href') : '';
      if (link) next.link = true;
      const runs = [...node.childNodes].flatMap(ch => collectRuns(ch, next));
      return runs.length && link ? [new ExternalHyperlink({ link, children: runs })] : runs;
    }

    function runsOf(node, fmt) {
      const runs = collectRuns(node, fmt);
      return runs.length ? runs : [new TextRun('')];
    }

    // Відступи й інтервали, які редактор тримає в стилі абзацу (зокрема прочитані з .docx).
    function indentOf(node) {
      const [left, right, first] = ['marginLeft', 'marginRight', 'textIndent'].map(prop => _cssToTwips(css(node, prop)));
      if (!left && !right && !first) return undefined;
      return {
        left: left || undefined,
        right: right || undefined,
        ...(first > 0 ? { firstLine: first } : first < 0 ? { hanging: -first } : {})
      };
    }

    function spacingOf(node) {
      const [before, after] = ['marginTop', 'marginBottom'].map(prop => _cssToTwips(css(node, prop)));
      const raw = css(node, 'lineHeight');
      const height = parseFloat(raw);
      const line = !(height > 0) ? {}
        : /pt|px/.test(raw) ? { line: _cssToTwips(raw), lineRule: LineRuleType.AT_LEAST }
          : /^[\d.]+$/.test(raw) ? { line: Math.round(height / ArtDocxImport.SINGLE_LINE_HEIGHT * 240), lineRule: LineRuleType.AUTO } : {};
      const spacing = { ...(before === undefined ? {} : { before }), ...(after === undefined ? {} : { after }), ...line };
      return Object.keys(spacing).length ? spacing : undefined;
    }

    function para(node, opts = {}) {
      return new Paragraph({
        // Заголовки редактора жирні завжди, тож і у Word вони мають такий вигляд.
        children: runsOf(node, opts.heading ? { bold: true } : {}),
        heading: opts.heading,
        style: node.tagName === 'BLOCKQUOTE' ? QUOTE_STYLE_ID : undefined,
        alignment: _alignment(node.style.textAlign || _imageAlignment(node)),
        indent: indentOf(node),
        spacing: opts.spacing || spacingOf(node)
      });
    }

    const CELL_BLOCK_TAGS = ['P', 'DIV', 'H1', 'H2', 'H3', 'H4', 'BLOCKQUOTE', 'UL', 'OL', 'TABLE'];
    // Кожен список верхнього рівня — окремий екземпляр нумерації, тому починається з 1.
    let listInstance = 0;

    function listParagraphs(listNode, level = 0) {
      if (level === 0) listInstance += 1;
      const instance = listInstance;
      const ordered = listNode.tagName === 'OL';
      return [...listNode.children].flatMap(li => {
        // Вкладений список — пункти наступного рівня, а не продовження тексту цього пункту.
        if (li.tagName === 'UL' || li.tagName === 'OL') return listParagraphs(li, Math.min(8, level + 1));
        const nested = [...li.children].filter(child => child.tagName === 'UL' || child.tagName === 'OL');
        const own = li.cloneNode(true);
        [...own.children].forEach(child => { if (child.tagName === 'UL' || child.tagName === 'OL') child.remove(); });
        return [
          new Paragraph({
            children: runsOf(own),
            alignment: listAlignment(li),
            spacing: spacingOf(li),
            bullet: ordered ? undefined : { level },
            numbering: ordered ? { reference: 'numbered-list', level, instance } : undefined
          }),
          ...nested.flatMap(child => listParagraphs(child, Math.min(8, level + 1)))
        ];
      });
    }

    // Пункт без власного вирівнювання має вирівнювання батьківського пункту або клітинки.
    function listAlignment(li) {
      for (let node = li; node && !/^T(?:R|ABLE)$/.test(node.tagName); node = node.parentElement) {
        if (node.style?.textAlign) return _alignment(node.style.textAlign);
      }
      return undefined;
    }

    // Клітинка може містити кілька абзаців, заголовок або список — кожен із них
    // має лишитися окремим абзацом у .docx, а не злитися в один рядок тексту.
    function cellParagraphs(cell) {
      const isBlock = node => CELL_BLOCK_TAGS.includes(node.tagName);
      if (![...cell.children].some(isBlock)) {
        // Фон належить клітинці (_cellShading), а не тексту в ній.
        const content = cell.cloneNode(true);
        content.style.backgroundColor = '';
        return [para(content, { spacing: { before: 0, after: 0 } })];
      }

      const paragraphs = [];
      // Текст поруч із блоками — теж абзац: інакше він зник би з файлу.
      let loose = null;
      const flushLoose = () => {
        if (loose && (loose.textContent.trim() || loose.querySelector('img'))) paragraphs.push(para(loose));
        loose = null;
      };
      [...cell.childNodes].forEach(block => {
        if (!isBlock(block)) {
          if (!loose) {
            loose = document.createElement('p');
            loose.style.textAlign = cell.style.textAlign;
          }
          loose.appendChild(block.cloneNode(true));
          return;
        }
        flushLoose();
        const tag = block.tagName.toLowerCase();
        // Абзац без власного вирівнювання має вирівнювання клітинки.
        if (!['table', 'ul', 'ol'].includes(tag)) block.style.textAlign = block.style.textAlign || cell.style.textAlign;
        if (tag === 'table') paragraphs.push(tableFromNode(block), new Paragraph({ children: [new TextRun('')] }));
        else if (tag === 'ul' || tag === 'ol') paragraphs.push(...listParagraphs(block));
        else if (['h1', 'h2', 'h3', 'h4'].includes(tag)) paragraphs.push(para(block, { heading: HeadingLevel[`HEADING_${tag.slice(1)}`] }));
        else paragraphs.push(para(block));
      });
      flushLoose();
      return paragraphs.length ? paragraphs : [para(cell)];
    }

    // Частка кожної клітинки у відсотках ширини таблиці. Рахуємо за стовпцями сітки: у рядку під
    // rowSpan клітинок менше, а ширину користувач міг задати лише одній колонці.
    function tableWidths(rowNodes) {
      const place = new Map();
      const columns = [];
      const busy = [];
      rowNodes.forEach((tr, rowIndex) => {
        let column = 0;
        [...tr.children].forEach(cell => {
          while ((busy[column] || 0) > rowIndex) column += 1;
          for (let index = column; index < column + cell.colSpan; index += 1) {
            busy[index] = rowIndex + cell.rowSpan;
            columns[index] = columns[index] || 0;
          }
          const raw = cell.style.width || '';
          const value = parseFloat(raw);
          // 1 px при 96 dpi = 15 twips (1440 twips на дюйм).
          if (value > 0 && cell.colSpan === 1 && !columns[column]) columns[column] = raw.trim().endsWith('%') ? value : value * 15 / contentWidth * 100;
          place.set(cell, column);
          column += cell.colSpan;
        });
      });
      const known = columns.filter(Boolean).reduce((sum, width) => sum + width, 0);
      const missing = columns.filter(width => !width).length;
      const share = missing ? Math.max(5, (100 - known) / missing) : 0;
      const filled = columns.map(width => width || share);
      const total = filled.reduce((sum, width) => sum + width, 0) || 1;
      const percent = filled.map(width => width / total * 100);
      return {
        grid: percent.map(width => Math.round(width / 100 * contentWidth)),
        of: cell => {
          const start = place.get(cell);
          const size = percent.slice(start, start + cell.colSpan).reduce((sum, width) => sum + width, 0);
          return { size: Number(size.toFixed(1)), type: WidthType.PERCENTAGE };
        }
      };
    }

    function tableFromNode(tableNode) {
      const rowNodes = [...tableNode.rows];
      const widths = tableWidths(rowNodes);
      const rows = rowNodes.map((tr, rowIndex) => {
        const cells = [...tr.children];
        const isHeader = rowIndex === 0 && cells.length > 0 && cells.every(cell => cell.tagName === 'TH');
        return new TableRow({
          // Рядок заголовків Word повторює на кожній сторінці — так само, як це
          // робить пагінатор редактора.
          tableHeader: isHeader ? true : undefined,
          children: cells.map(cell => new TableCell({
            width: widths.of(cell),
            columnSpan: cell.colSpan > 1 ? cell.colSpan : undefined,
            rowSpan: cell.rowSpan > 1 ? cell.rowSpan : undefined,
            shading: _cellShading(cell),
            children: cellParagraphs(cell)
          }))
        });
      });
      return new Table({ rows, columnWidths: widths.grid, width: { size: 100, type: WidthType.PERCENTAGE } });
    }

    function pageGeometry(sectionMeta) {
      const isLandscape = sectionMeta.orientation === 'landscape';
      const baseSize = PAGE_SIZES_TWIPS[sectionMeta.pageSize] || PAGE_SIZES_TWIPS.a4;
      // Для альбомної сторінки docx.js сам міняє ширину й висоту місцями: передаємо книжкові.
      const size = isLandscape
        ? { orientation: PageOrientation.LANDSCAPE, width: baseSize.width, height: baseSize.height }
        : { width: baseSize.width, height: baseSize.height };
      const sourceMargins = { ...DEFAULT_MARGINS_CM, ...(sectionMeta.margins || {}) };
      const margin = Object.fromEntries(
        Object.entries(sourceMargins).map(([side, cm]) => [side, Math.round(Number(cm) * CM_TO_TWIPS)])
      );
      return { size, margin, contentWidth: Math.max(1, (isLandscape ? size.height : size.width) - margin.left - margin.right) };
    }
    // Ширина тексту поточного розділу — для правої табуляції пунктів змісту.
    let contentWidth = pageGeometry(meta).contentWidth;

    // Зміст — звичайний текст: назва по центру, пункт — назва, крапкова табуляція й номер праворуч.
    // Поле TOC Word не створюємо: номери взято з розкладки ПЛЮС Тексту (див. describeExportLimits).
    function tocParagraph(node) {
      const kind = node.getAttribute('data-art-toc');
      const spans = node.querySelectorAll(':scope > span');
      if (kind === 'title') {
        return new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: (node.textContent || '').trim(), bold: true, size: 32 })] });
      }
      if (!/^[1-4]$/.test(kind || '') || spans.length < 2) {
        return new Paragraph({ children: [new TextRun({ text: (node.textContent || '').trim(), italics: kind === 'empty' })] });
      }
      return new Paragraph({
        indent: { left: (Number(kind) - 1) * 360 },
        tabStops: [{ type: TabStopType.RIGHT, position: contentWidth, leader: LeaderType.DOT }],
        children: [new TextRun({ children: [spans[0].textContent.trim(), new Tab(), spans[spans.length - 1].textContent.trim()] })]
      });
    }

    [...div.childNodes].forEach(node => {
      if (node.nodeType !== Node.ELEMENT_NODE) {
        if ((node.textContent || '').trim()) children.push(new Paragraph({ children: collectRuns(node) }));
        return;
      }
      const tag = node.tagName.toLowerCase();
      if (tag === 'p' && node.hasAttribute('data-art-toc')) children.push(tocParagraph(node));
      else if (['p','div','blockquote'].includes(tag)) children.push(para(node));
      else if (['h1','h2','h3','h4'].includes(tag)) children.push(para(node, { heading: HeadingLevel[`HEADING_${tag.slice(1)}`] }));
      else if (tag === 'ul' || tag === 'ol') children.push(...listParagraphs(node));
      else if (tag === 'table') children.push(tableFromNode(node));
      else if (tag === 'img') { const imgRun = _imageRunFromNode(node, ImageRun); if (imgRun) children.push(new Paragraph({ children: [imgRun], alignment: _alignment(_imageAlignment(node)) })); }
      else if (tag === 'hr' && _isPageBreakNode(node) && node.hasAttribute('data-art-section')) {
        // Новий розділ Word сам починається з нової сторінки — окремий PageBreak не потрібен.
        const section = { meta: _sectionMeta(node, sectionList[sectionList.length - 1].meta), children: [] };
        sectionList.push(section);
        children = section.children;
        contentWidth = pageGeometry(section.meta).contentWidth;
      }
      else if (tag === 'hr' && _isPageBreakNode(node)) children.push(new Paragraph({ children: [new PageBreak()] }));
      else if (tag === 'hr') children.push(new Paragraph({
        // Word малює горизонтальну лінію нижньою межею абзацу; рядок рисок був лише схожий на лінію.
        style: HORIZONTAL_RULE_STYLE_ID,
        border: { bottom: { style: BorderStyle.SINGLE, size: 6, color: '9AA4B2', space: 1 } }
      }));
    });

    sectionList.forEach(section => {
      if (!section.children.length) section.children.push(new Paragraph({ children: [new TextRun('')] }));
    });

    // Колонтитул Word: текст по центру, номер сторінки (поле PAGE) праворуч — на табуляціях.
    // Колонтитули однакові для всіх розділів, але табуляції — за шириною кожного.
    const headerFooter = ArtState.normalizeHeaderFooter(meta.headerFooter);
    function band(Ctor, text, withNumber, width) {
      if (!text && !withNumber) return undefined;
      const runChildren = [new Tab(), text];
      if (withNumber) runChildren.push(new Tab(), PageNumber.CURRENT);
      return {
        default: new Ctor({
          children: [new Paragraph({
            tabStops: [
              { type: TabStopType.CENTER, position: Math.round(width / 2) },
              { type: TabStopType.RIGHT, position: width }
            ],
            children: [new TextRun({ children: runChildren, font: 'Times New Roman', size: 22 })]
          })]
        })
      };
    }

    const doc = new Document({
      styles: {
        // Звичайний текст і заголовки мають у Word той самий вигляд, що й на аркуші (.page-content у
        // style.css): без цього Word показав би їх кеглем 10. Імпорт ці значення не читає назад.
        default: {
          document: {
            run: { font: 'Times New Roman', size: 28 },
            paragraph: { spacing: { line: Math.round(1.7 / ArtDocxImport.SINGLE_LINE_HEIGHT * 240), lineRule: LineRuleType.AUTO, before: 0, after: 112 } }
          },
          ...Object.fromEntries([[56, 336, 168], [43, 217, 108], [35, 140, 70], [29, 88, 59]].map(([size, before, after], index) => [
            `heading${index + 1}`,
            { run: { size, bold: true, italics: false, color: '000000' }, paragraph: { spacing: { line: 260, lineRule: LineRuleType.AUTO, before, after }, keepNext: true } }
          ]))
        },
        paragraphStyles: [{
          id: HORIZONTAL_RULE_STYLE_ID,
          name: 'Horizontal Rule',
          basedOn: 'Normal',
          next: 'Normal',
          paragraph: { spacing: { before: 120, after: 120 } }
        }, {
          id: QUOTE_STYLE_ID,
          name: 'Quote',
          basedOn: 'Normal',
          next: 'Normal',
          paragraph: { indent: { left: 284 }, border: { left: { style: BorderStyle.SINGLE, size: 18, color: '9AA4B2', space: 8 } } }
        }]
      },
      numbering: {
        config: [{ reference: 'numbered-list', levels: Array.from({ length: 9 }, (_, level) => ({
          level, format: 'decimal', text: `%${level + 1}.`, alignment: AlignmentType.START,
          style: { paragraph: { indent: { left: 720 * (level + 1), hanging: 360 } } }
        })) }]
      },
      sections: sectionList.map(section => {
        const geometry = pageGeometry(section.meta);
        const headers = band(Header, headerFooter.header, headerFooter.pageNumber === 'header', geometry.contentWidth);
        const footers = band(Footer, headerFooter.footer, headerFooter.pageNumber === 'footer', geometry.contentWidth);
        // Колонки Word із тим самим проміжком 1,25 см, що й на аркуші.
        const columns = Math.min(3, Math.max(1, Math.round(Number(section.meta.columns) || 1)));
        return {
          properties: {
            page: { size: geometry.size, margin: geometry.margin },
            ...(columns > 1 ? { column: { count: columns, space: Math.round(1.25 * CM_TO_TWIPS) } } : {})
          },
          ...(headers ? { headers } : {}),
          ...(footers ? { footers } : {}),
          children: section.children
        };
      })
    });
    return Packer.toBlob(doc);
  }


  function _imageRunFromNode(node, ImageRunCtor) {
    const src = node.getAttribute('src') || '';
    const match = /^data:(image\/(png|jpeg|jpg|gif|webp));base64,(.+)$/i.exec(src);
    if (!match) return null;
    const data = Uint8Array.from(atob(match[3]), ch => ch.charCodeAt(0));
    const cssWidth = parseFloat(node.style.width || node.getAttribute('width') || '0') || Math.min(480, node.naturalWidth || 480);
    const naturalW = node.naturalWidth || cssWidth || 1;
    const naturalH = node.naturalHeight || Math.max(1, Math.round(cssWidth * 0.75));
    const width = Math.max(1, Math.round(cssWidth));
    const height = Math.max(1, Math.round(width * (naturalH / naturalW)));
    const side = node.style.float;
    const floating = ['left', 'right'].includes(side) ? {
      horizontalPosition: { relative: docx.HorizontalPositionRelativeFrom.COLUMN, align: side },
      verticalPosition: { relative: docx.VerticalPositionRelativeFrom.PARAGRAPH, offset: 0 },
      wrap: { type: docx.TextWrappingType.SQUARE },
      margins: { left: side === 'right' ? 152400 : 0, right: side === 'left' ? 152400 : 0, top: 0, bottom: 76200 }
    } : undefined;
    const alt = node.getAttribute('alt') || '';
    return new ImageRunCtor({
      data,
      transformation: { width, height },
      ...(floating ? { floating } : {}),
      ...(alt ? { altText: { name: 'Зображення', title: '', description: alt } } : {})
    });
  }

  // Вирівнювання блока зображення редактор тримає в полях самого зображення.
  function _imageAlignment(node) {
    const image = node.tagName === 'IMG' ? node : node.children?.length === 1 && !node.textContent.trim() ? node.querySelector('img') : null;
    if (!image || image.style.float) return '';
    const { marginLeft, marginRight } = image.style;
    // Без власного вирівнювання редактор показує зображення по центру.
    if (!marginLeft) return 'center';
    return marginLeft !== 'auto' ? '' : marginRight === 'auto' ? 'center' : 'right';
  }

  function _fontName(value) { return (value || '').split(',')[0].replace(/["']/g, '').trim() || undefined; }
  function _cssToTwips(value) {
    const match = /^(-?[\d.]+)(px|pt)$/.exec(value || '');
    return match ? Math.round(parseFloat(match[1]) * (match[2] === 'pt' ? 20 : 15)) : undefined;
  }

  // Явний розрив сторінки редактора: <hr style="break-after: page">.
  function _isPageBreakNode(node) {
    return node?.tagName === 'HR' && (node.style.breakAfter === 'page' || node.style.pageBreakAfter === 'always');
  }

  function _cellShading(cell) {
    const fill = _cssColorToHex(cell.style.backgroundColor);
    return fill ? { fill } : undefined;
  }

  function _cssToHalfPoints(value) { const m = /^([\d.]+)(pt|px)$/.exec(value || ''); return m ? Math.round(parseFloat(m[1]) * (m[2] === 'pt' ? 2 : 1.5)) : undefined; }
  function _alignment(value) { return ({ center: docx.AlignmentType.CENTER, right: docx.AlignmentType.RIGHT, justify: docx.AlignmentType.JUSTIFIED }[value] || docx.AlignmentType.LEFT); }
  // Шість шістнадцяткових цифр без «#»; прозорий колір кольором не є.
  function _cssColorToHex(color) {
    if (!color) return undefined;
    if (/^#([0-9a-f]{6})$/i.test(color)) return color.slice(1);
    const rgb = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)(?:\s*,\s*([\d.]+))?/i.exec(color);
    if (!rgb || Number(rgb[4] ?? 1) === 0) return undefined;
    return [rgb[1], rgb[2], rgb[3]]
      .map(part => Number(part).toString(16).padStart(2, '0'))
      .join('');
  }

  // Чесний перелік того, що формат .docx у нас поки спрощує. Редактор показує
  // його ДО збереження, щоб учитель не виявив втрату вже у Word.
  function describeExportLimits(html) {
    const box = document.createElement('div');
    box.innerHTML = html;
    const notes = [];

    if (box.querySelector('table img')) notes.push('зображення в клітинках можуть змінити розмір');
    // Word має лише іменовані кольори виділення: точно повертаються ті, що збігаються з палітрою.
    if ([...box.querySelectorAll('[style*="background-color"]')].some(el => {
      const name = /^(td|th)$/i.test(el.tagName) ? '' : _wordHighlight(el.style.backgroundColor);
      return name && ArtDocxImport.HIGHLIGHTS[name] !== `#${_cssColorToHex(el.style.backgroundColor)}`;
    })) {
      notes.push('колір виділення тексту стане найближчим із кольорів Word');
    }
    if (box.querySelector('[data-art-toc]')) {
      notes.push('зміст збережено як текст із номерами сторінок ПЛЮС Тексту: Word не оновлює його сам, і номери у Word можуть відрізнятися');
    }

    return notes;
  }

  return {
    importDocx,
    exportDocx,
    describeExportLimits,
    cssColorToHex: _cssColorToHex,
    cssToHalfPoints: _cssToHalfPoints,
    cssToTwips: _cssToTwips,
    limits: {
      maxDomNodes: MAX_IMPORTED_DOM_NODES,
      maxTextChars: MAX_IMPORTED_TEXT_CHARS,
      maxImages: MAX_IMPORTED_IMAGES
    }
  };
})();
