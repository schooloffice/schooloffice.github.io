'use strict';
/* formats/rtf.js — базовий RTF імпорт/експорт з підтримкою кирилиці */

const ArtRtf = (() => {

  // ── IMPORT ──────────────────────────────────
  function importRtf(file) {
    return new Promise((resolve, reject) => {
      const fr = new FileReader();
      fr.onload = () => {
        try {
          if (!/^\s*\{\s*\\rtf/.test(fr.result)) throw new Error('Не вдалося прочитати .rtf: файл пошкоджено або це не документ RTF.');
          const { rtf, headerFooter } = _extractHeaderFooter(fr.result);
          const { html, notices } = _rtfToHtml(_upgradeOldExport(rtf));
          resolve({ html, meta: { format: 'rtf', fileName: file.name, notices, ...(headerFooter ? { headerFooter } : {}) } });
        } catch (e) {
          reject(e);
        }
      };
      fr.onerror = () => reject(new Error('Не вдалося прочитати файл'));
      fr.readAsText(file, 'utf-8');
    });
  }

  // Групи колонтитулів ({\header …}, {\footerl …} тощо) — не текст документа: вирізаємо їх
  // цілими, з вкладеними групами. Звичайні \header і \footer стають колонтитулами редактора.
  function _extractHeaderFooter(source) {
    let rtf = String(source || '');
    const bands = {};
    for (let guard = 0; guard < 64; guard += 1) {
      const found = _findBandGroup(rtf);
      if (!found) break;
      if (!(found.word in bands)) bands[found.word] = rtf.slice(found.start, found.end);
      rtf = rtf.slice(0, found.start) + rtf.slice(found.end);
    }
    const header = bands.header ?? bands.headerr;
    const footer = bands.footer ?? bands.footerr;
    if (header === undefined && footer === undefined) return { rtf, headerFooter: null };
    const hasPageField = group => !!group && /fldinst[^}]*PAGE/.test(group);
    return {
      rtf,
      headerFooter: {
        header: _bandText(header),
        footer: _bandText(footer),
        pageNumber: hasPageField(footer) ? 'footer' : hasPageField(header) ? 'header' : 'none'
      }
    };
  }

  function _findBandGroup(rtf) {
    const match = /\{\\((?:header|footer)[lrf]?)(?![a-z])/.exec(rtf);
    if (!match) return null;
    let depth = 0;
    for (let index = match.index; index < rtf.length; index += 1) {
      const ch = rtf[index];
      if (ch === '\\') { index += 1; continue; }
      if (ch === '{') depth += 1;
      else if (ch === '}' && --depth === 0) return { word: match[1], start: match.index, end: index + 1 };
    }
    return { word: match[1], start: match.index, end: rtf.length };
  }

  // Текст колонтитула без поля номера, керівних слів і дужок; \uN? — символ Unicode.
  function _bandText(group) {
    if (!group) return '';
    return group
      .replace(/\{\\\*\\fldinst[^}]*\}/g, '')
      .replace(/\{\\fldrslt[^}]*\}/g, '')
      .replace(/\\u(-?\d+)\??/g, (_, code) => String.fromCharCode(Number(code) < 0 ? Number(code) + 65536 : Number(code)))
      .replace(/\\'[0-9a-fA-F]{2}/g, '')
      .replace(/\\[a-z]+-?\d* ?/gi, ' ')
      .replace(/\\([{}\\])/g, '$1')
      .replace(/[{}]/g, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  // Однобайтові знаки кодової сторінки 1251 ('xx поза основною кирилицею А–я).
  const CP1251_EXTRA = {
    0x84: '„', 0x85: '…', 0x91: '‘', 0x92: '’', 0x93: '“', 0x94: '”', 0x96: '–', 0x97: '—',
    0xA5: 'Ґ', 0xA8: 'Ё', 0xAA: 'Є', 0xAB: '«', 0xAF: 'Ї', 0xB2: 'І', 0xB3: 'і', 0xB4: 'ґ',
    0xB8: 'ё', 0xB9: '№', 0xBA: 'є', 0xBB: '»', 0xBF: 'ї'
  };

  function _decodeCp1251(code) {
    if (code >= 0xC0 && code <= 0xFF) return String.fromCharCode(code - 0xC0 + 0x0410);
    return CP1251_EXTRA[code] ?? '';
  }

  // Групи, вміст яких не є текстом документа. Групи {\*…} пропускаються так само.
  const SKIPPED_GROUPS = new Set([
    'fonttbl', 'colortbl', 'stylesheet', 'info', 'filetbl', 'pict', 'nonshppict', 'objdata',
    'fldinst', 'listtext', 'pntext', 'xe', 'tc'
  ]);
  // Накреслення: слово RTF → ключ стану. Подвійні й хвилясті лінії редактор показує звичайною.
  const STYLE_WORDS = {
    b: 'b', i: 'i', strike: 's', striked: 's',
    ul: 'u', uld: 'u', uldb: 'u', ulw: 'u', ulth: 'u', uldash: 'u', uldashd: 'u', uldashdd: 'u', ulwave: 'u'
  };
  const ALIGN_WORDS = { ql: '', qc: 'center', qr: 'right', qj: 'justify', qd: 'justify' };
  const SYMBOL_WORDS = {
    tab: '\u00a0\u00a0\u00a0\u00a0', emdash: '—', endash: '–', lquote: '‘', rquote: '’', ldblquote: '“', rdblquote: '”',
    bullet: '•', emspace: '\u2003', enspace: '\u2002'
  };
  // Типовий вигляд аркуша (.page-content у style.css): його не записуємо в стилі тексту.
  const DEFAULT_FONT = 'Times New Roman';
  const DEFAULT_HALF_POINTS = 28;
  const HEADING_HALF_POINTS = [0, 56, 43, 35, 29];
  // Розмір, який має текст RTF без \fsN.
  const RTF_HALF_POINTS = 24;
  const MAX_GROUP_DEPTH = 1000;
  const MAX_IMPORTED_NODES = 50_000;
  // Абзац і символи без власного оформлення (\pard і \plain).
  const PLAIN_PARAGRAPH = { align: '', style: 0, outline: 9 };
  const PLAIN_TEXT = { b: false, i: false, u: false, s: false, hidden: false, font: null, size: RTF_HALF_POINTS, color: 0, highlight: 0, shading: 0 };

  // Файли, збережені до переносу оформлення, оголошували основним шрифтом Arial (у редакторі це
  // Times New Roman), а заголовок позначали лише розміром. Дописуємо те, що вони мали на увазі.
  function _upgradeOldExport(rtf) {
    const mark = '\\widowctrl\\hyphauto\\f1\\fs28';
    if (!rtf.includes(mark)) return rtf;
    return rtf.replace(mark, '\\widowctrl\\hyphauto\\f0\\fs28')
      .replace(/\\pard\\sb(240\\sa120|200\\sa100|160\\sa80|120\\sa60)\{\\b\\fs(?:48|40|32|28) /g, (_, spacing) => {
        const level = ['240', '200', '160', '120'].indexOf(spacing.slice(0, 3)) + 1;
        return `\\pard\\outlinelevel${level - 1}{\\b\\fs${HEADING_HALF_POINTS[level]} `;
      });
  }

  // Після \uN стоять замінні символи для старих читачів: один знак або одна послідовність 'xx.
  function _skipFallback(source, start, count) {
    let index = start;
    for (let skipped = 0; skipped < count && index < source.length;) {
      const ch = source[index];
      if (ch === '\\' && source[index + 1] === "'") index += 4;
      else if (ch === '\\' || ch === '{' || ch === '}') break;
      else index += 1;
      if (ch !== '\r' && ch !== '\n') skipped += 1;
    }
    return index;
  }

  // \uN — 16-бітне ціле зі знаком: від'ємне означає код понад 32767.
  function _unicodeChar(number) {
    const code = Number(number) < 0 ? Number(number) + 65536 : Number(number);
    return code >= 32 && code <= 65535 ? String.fromCharCode(code) : '';
  }

  const _tokens = () => /\\([a-zA-Z]+)(-?\d+)? ?|\\'([0-9a-fA-F]{2})|\\([^])|([{}])|([^{}\\]+)/g;

  // Службова таблиця (шрифти, кольори, стилі) → записи { words: { слово: число }, name }.
  // Запис закінчується крапкою з комою; вкладені групи {\*…} (panose, falt) не читаємо.
  function _tableEntries(source, table) {
    const found = new RegExp(`\\{\\s*\\\\${table}(?![a-zA-Z])`).exec(source);
    if (!found) return [];
    const end = _groupEnd(source, found.index);
    const token = _tokens();
    token.lastIndex = found.index + found[0].length;
    const entries = [];
    let entry = { words: {}, name: '' };
    const push = () => {
      entries.push({ words: entry.words, name: entry.name.trim() });
      entry = { words: {}, name: '' };
    };
    let match;
    while ((match = token.exec(source)) && match.index < end) {
      const [, word, number, hex, , brace, text] = match;
      if (word === 'u') {
        entry.name += _unicodeChar(number);
        token.lastIndex = _skipFallback(source, token.lastIndex, 1);
      } else if (word) entry.words[word] = number === undefined ? 1 : Number(number);
      else if (hex) entry.name += _decodeCp1251(parseInt(hex, 16));
      else if (brace === '{' && /^\{\s*\\\*/.test(source.slice(match.index, match.index + 8))) token.lastIndex = _groupEnd(source, match.index);
      else if (brace === '}' && entry.name.trim()) push();
      else if (text) {
        text.replace(/[\r\n]/g, '').split(';').forEach((part, index) => {
          if (index) push();
          entry.name += part;
        });
      }
    }
    return entries;
  }

  // Назва шрифту йде в CSS, тож пропускаємо лише безпечні знаки. «Arial CYR» — той самий Arial.
  function _readFonts(source) {
    const fonts = new Map();
    _tableEntries(source, 'fonttbl').forEach(({ words, name }) => {
      const clean = name.replace(/ (?:CYR|CE|Greek|Tur|Baltic|\((?:Hebrew|Arabic|Vietnamese)\))$/i, '');
      if (words.f !== undefined && /^[\p{L}\p{N} _.\-]{1,60}$/u.test(clean)) fonts.set(words.f, clean);
    });
    return fonts;
  }

  // Порожній запис (зазвичай нульовий) — автоматичний колір.
  function _readColors(source) {
    return _tableEntries(source, 'colortbl').map(({ words }) => {
      const parts = [words.red, words.green, words.blue];
      if (parts.every(part => part === undefined)) return '';
      return '#' + parts.map(part => Math.min(255, Math.max(0, part || 0)).toString(16).padStart(2, '0')).join('');
    });
  }

  // Стилі абзаців, які редактор має своїми: номер стилю → тег. Word пише назви англійською.
  function _readStyles(source) {
    const styles = new Map();
    _tableEntries(source, 'stylesheet').forEach(({ words, name }) => {
      const heading = /^(?:heading|заголовок) ([1-9])(?:,|$)/i.exec(name);
      if (heading) styles.set(words.s, `h${Math.min(4, Number(heading[1]))}`);
      else if (/^(?:quote|цитата)(?:,|$)/i.test(name)) styles.set(words.s, 'blockquote');
    });
    return styles;
  }

  // Читаємо RTF послідовно: оформлення діє до кінця своєї групи, тож стан зберігаємо в стеку.
  // Текст будь-якої іншої групи ({\b слово}, {\f1\fs28 слово}) лишається в документі. Результат
  // складаємо вузлами DOM: знаки <, > і & у тексті файлу ніколи не стають розміткою.
  function _rtfToHtml(source) {
    const fonts = _readFonts(source);
    const colors = _readColors(source);
    const styles = _readStyles(source);
    const defaultFont = Number(/\\deff(\d+)/.exec(source)?.[1] ?? -1);
    const template = document.createElement('template');
    const root = template.content;
    const owner = root.ownerDocument;
    const token = _tokens();
    const destination = /\{\s*\\(\*|[a-zA-Z]+)/y;
    const stack = [];
    let state = { ...PLAIN_PARAGRAPH, ...PLAIN_TEXT, fallback: 1 };
    let block = owner.createDocumentFragment();
    let nodes = 0;
    let wrappers = [];      // оформлення поточного стану; null — стан змінився, треба порахувати
    let openKey = null;     // оформлення відкритого фрагмента
    let inner = null;
    let buffer = '';
    let afterBreak = false;
    let eastAsian = false;  // шрифт після \dbch стосується лише ієрогліфів
    let match;

    const add = (parent, tag, css) => {
      nodes += 1;
      if (nodes > MAX_IMPORTED_NODES) throw new Error(`RTF містить забагато елементів. Максимум — ${MAX_IMPORTED_NODES}.`);
      const node = parent.appendChild(owner.createElement(tag));
      if (css) node.setAttribute('style', css);
      return node;
    };
    const blockTag = () => styles.get(state.style) || (state.outline >= 0 && state.outline < 9 ? `h${Math.min(4, state.outline + 1)}` : 'p');
    const textWrappers = () => {
      const heading = Number(/^h(\d)$/.exec(blockTag())?.[1] || 0);
      const css = [];
      const font = fonts.get(state.font ?? defaultFont);
      const background = colors[state.highlight] || colors[state.shading];
      if (font && font !== DEFAULT_FONT) css.push(`font-family:'${font}'`);
      if (state.size > 0 && state.size !== (HEADING_HALF_POINTS[heading] || DEFAULT_HALF_POINTS)) css.push(`font-size:${state.size / 2}pt`);
      if (colors[state.color]) css.push(`color:${colors[state.color]}`);
      if (background) css.push(`background-color:${background}`);
      // Заголовок редактора жирний завжди.
      const tags = ['b', 'i', 'u', 's'].filter(tag => state[tag] && !(tag === 'b' && heading)).map(tag => [tag]);
      return css.length ? [...tags, ['span', css.join(';')]] : tags;
    };
    const flush = () => {
      if (buffer) inner.appendChild(owner.createTextNode(buffer));
      buffer = '';
    };
    // Відкриває фрагмент з оформленням поточного стану, якщо воно змінилося.
    const openInline = () => {
      wrappers = wrappers || textWrappers();
      const key = JSON.stringify(wrappers);
      if (inner && key === openKey) return;
      flush();
      openKey = key;
      inner = wrappers.reduce((parent, [tag, css]) => add(parent, tag, css), block);
    };
    const addText = text => {
      if (!text || state.hidden) return;
      if (!wrappers || !inner) openInline();
      buffer += text;
      afterBreak = false;
    };
    const closeInline = () => {
      flush();
      inner = null;
      wrappers = null;
    };
    // Кінець абзацу. Порожній лишається порожнім рядком, крім половини біля розриву сторінки.
    const endParagraph = (keepEmpty = true) => {
      closeInline();
      const empty = !block.childNodes.length;
      if (!empty || (keepEmpty && !afterBreak)) {
        const node = add(root, blockTag(), state.align ? `text-align:${state.align}` : '');
        if (empty) add(node, 'br');
        else node.appendChild(block);
      }
      afterBreak = false;
    };

    while ((match = token.exec(source))) {
      const [, word, number, hex, symbol, brace, text] = match;
      const value = Number(number);
      const on = number === undefined || value !== 0;
      if (text !== undefined) {
        // Кінець рядка у файлі RTF не є текстом, а знак табуляції — це \tab.
        addText(text.replace(/[\r\n]/g, '').replace(/\t/g, SYMBOL_WORDS.tab));
      } else if (hex !== undefined) {
        // Escaped символи 'xx — однобайтові знаки кодової сторінки 1251.
        addText(_decodeCp1251(parseInt(hex, 16)));
      } else if (brace === '{') {
        destination.lastIndex = match.index;
        const group = destination.exec(source)?.[1];
        if (group === '*' || SKIPPED_GROUPS.has(group)) token.lastIndex = _groupEnd(source, match.index);
        else if (stack.push(state) > MAX_GROUP_DEPTH) throw new Error('RTF має надто глибоку вкладеність груп.');
        else state = { ...state };
      } else if (brace === '}') {
        // Абзац без \par у кінці файлу закриваємо, поки діють його властивості.
        if (stack.length === 1) endParagraph(false);
        state = stack.pop() || state;
        wrappers = null;
        if (!stack.length) break;
      } else if (symbol !== undefined) {
        if (symbol === '\r' || symbol === '\n') endParagraph();
        else if (symbol === '~') addText('\u00a0');
        else if (symbol === '_') addText('\u2011');
        else if (symbol === '-') addText('\u00ad');
        else addText(symbol);
      } else if (word === 'u') {
        addText(_unicodeChar(number));
        token.lastIndex = _skipFallback(source, token.lastIndex, state.fallback);
      } else if (word in SYMBOL_WORDS) addText(SYMBOL_WORDS[word]);
      else if (word === 'par' || word === 'row' || word === 'nestrow') endParagraph();
      // Таблиці не переносяться: рядок стає абзацом, між клітинками лишається відступ.
      else if (word === 'cell' || word === 'nestcell') addText(SYMBOL_WORDS.tab);
      else if (word === 'line') {
        openInline();
        flush();
        add(inner, 'br');
        afterBreak = false;
      } else if (word === 'page' || word === 'sect') {
        // Розділи RTF не переносяться: новий розділ стає розривом сторінки.
        endParagraph(false);
        add(root, 'hr', 'break-after: page;');
        afterBreak = true;
      } else {
        if (word === 'dbch') eastAsian = true;
        else if (eastAsian && (word === 'f' || word === 'af')) {
          eastAsian = false;
          continue;
        } else if (word in STYLE_WORDS) state[STYLE_WORDS[word]] = on;
        else if (word in ALIGN_WORDS) state.align = ALIGN_WORDS[word];
        else if (word === 'ulnone') state.u = false;
        else if (word === 'v') state.hidden = on;
        else if (word === 'plain') Object.assign(state, PLAIN_TEXT);
        else if (word === 'pard') Object.assign(state, PLAIN_PARAGRAPH);
        else if (number === undefined) continue;
        else if (word === 'uc') state.fallback = Math.min(Math.max(0, value), 8);
        else if (word === 'f') state.font = value;
        else if (word === 'fs') state.size = value;
        else if (word === 'cf') state.color = value;
        else if (word === 'highlight') state.highlight = value;
        else if (word === 'chcbpat') state.shading = value;
        else if (word === 's') state.style = value;
        else if (word === 'outlinelevel') state.outline = value;
        else continue;
        // Наступний текст порахує своє оформлення заново. Решту керівних слів не переносимо.
        wrappers = null;
      }
    }
    if (stack.length) endParagraph(false);
    if (!root.childNodes.length) add(add(root, 'p'), 'br');

    // Редактор ще пропускає результат через ArtSanitize.
    return {
      html: template.innerHTML,
      notices: stack.length ? ['Файл RTF обірваний: відкрито лише ту частину, що збереглася.'] : []
    };
  }

  // Позиція одразу після дужки, що закриває групу з початком у start.
  function _groupEnd(source, start) {
    let depth = 0;
    for (let index = start; index < source.length; index += 1) {
      const ch = source[index];
      if (ch === '\\') index += 1;
      else if (ch === '{') depth += 1;
      else if (ch === '}' && --depth === 0) return index + 1;
    }
    return source.length;
  }

  // ── EXPORT ──────────────────────────────────
  function exportRtf(html, meta = {}) {
    const div = document.createElement('div');
    div.innerHTML = html;
    let body = '';
    const documentPage = _sectionSettings(null, meta);
    const context = { tocTabTwips: _contentWidthTwips(meta), section: documentPage, fonts: [DEFAULT_FONT, 'Arial', 'Calibri'], colors: ['0;0;0'] };
    div.childNodes.forEach(n => { body += _nodeToRtf(n, context); });
    const bands = _headerFooterRtf(meta.headerFooter);

    return [
      '{\\rtf1\\ansi\\ansicpg1251\\uc1\\deff0',
      '{\\fonttbl',
      ...context.fonts.map((name, index) => `{\\f${index}${{ 'Times New Roman': '\\froman', Arial: '\\fswiss', Calibri: '\\fswiss' }[name] || '\\fnil'}\\fcharset204 ${_encodeRtf(name)};}`),
      '}',
      `{\\colortbl;${context.colors.map(color => color.split(';').map((part, index) => `\\${['red', 'green', 'blue'][index]}${part}`).join('') + ';').join('')}}`,
      // Стилі потрібні, щоб Word і редактор упізнали заголовки й цитати.
      `{\\stylesheet{\\s0\\f0\\fs${DEFAULT_HALF_POINTS} Normal;}${[1, 2, 3, 4].map(level => `{\\s${level}${HEADING_SPACING[level]}\\outlinelevel${level - 1}\\b\\f0\\fs${HEADING_HALF_POINTS[level]}\\sbasedon0\\snext0 heading ${level};}`).join('')}{\\s${QUOTE_STYLE}\\li720\\sa160\\f0\\fs${DEFAULT_HALF_POINTS}\\sbasedon0\\snext0 Quote;}}`,
      `\\widowctrl\\hyphauto\\f0\\fs${DEFAULT_HALF_POINTS}`,
      _pageGeometryRtf(documentPage, false),
      // Колонки першого розділу — властивість розділу, тож задаються через \sectd.
      ...(documentPage.columns > 1 ? [`\\sectd${_columnsRtf(documentPage)}`] : []),
      ...(bands ? [bands] : []),
      body,
      '}',
    ].join('\n');
  }

  const HEADING_SPACING = ['', '\\sb240\\sa120', '\\sb200\\sa100', '\\sb160\\sa80', '\\sb120\\sa60'];
  const QUOTE_STYLE = 5;

  // Номер у таблиці шрифтів чи кольорів; нове значення дописуємо в кінець.
  function _tableIndex(list, value) {
    const index = list.indexOf(value);
    return index >= 0 ? index : list.push(value) - 1;
  }

  // Колір CSS → «r;g;b»; прозорий чи незрозумілий — порожній рядок.
  function _rgb(value) {
    const hex = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(value);
    if (hex) return hex.slice(1).map(part => parseInt(part, 16)).join(';');
    const rgb = /^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)(?:[\s,/]+([\d.]+))?/i.exec(value);
    return rgb && Number(rgb[4] ?? 1) > 0 ? rgb.slice(1, 4).map(part => Math.min(255, Number(part))).join(';') : '';
  }

  // Шрифт, розмір і кольори самого елемента керівними словами. Знятий колір (initial, transparent)
  // скасовує колір зовнішнього елемента. Колір під текстом пишемо заливкою символів: виділення
  // (\highlight) Word показує лише шістнадцятьма своїми кольорами.
  function _charFormat(node, context) {
    const style = node.style;
    if (!style || !context.fonts) return '';
    let words = '';
    const font = style.fontFamily.split(',')[0].replace(/["'{}\\;]/g, '').trim();
    if (font && !/^(?:initial|inherit|unset|revert)$/i.test(font)) words += `\\f${_tableIndex(context.fonts, font)}`;
    const size = /^([\d.]+)(pt|px)$/.exec(style.fontSize);
    if (size) words += `\\fs${Math.max(2, Math.round(Number(size[1]) * (size[2] === 'pt' ? 2 : 1.5)))}`;
    const color = _rgb(style.color);
    if (color) words += `\\cf${_tableIndex(context.colors, color) + 1}`;
    else if (style.color === 'initial') words += '\\cf0';
    if (!/^t[dh]$/i.test(node.tagName)) {
      const background = _rgb(style.backgroundColor);
      if (background) {
        const index = _tableIndex(context.colors, background) + 1;
        words += `\\chshdng0\\chcbpat${index}\\cb${index}`;
      } else if (style.backgroundColor === 'transparent') words += '\\chshdng0\\chcbpat0\\cb0';
    }
    return words;
  }

  // Колонтитули всього документа: текст по центру, номер сторінки — поле PAGE праворуч.
  function _headerFooterRtf(value) {
    const settings = ArtState.normalizeHeaderFooter(value);
    const band = (word, text, withNumber) => {
      if (!text && !withNumber) return '';
      const parts = [];
      if (text) parts.push(`\\pard\\qc\\f0\\fs22 ${_encodeRtf(text)}\\par`);
      if (withNumber) parts.push('\\pard\\qr\\f0\\fs22 {\\field{\\*\\fldinst PAGE}{\\fldrslt 1}}\\par');
      return `{\\${word}${parts.join('')}}`;
    };
    return [
      band('header', settings.header, settings.pageNumber === 'header'),
      band('footer', settings.footer, settings.pageNumber === 'footer')
    ].filter(Boolean).join('\n');
  }

  const PAGE_SIZES_CM = { a4: [21, 29.7], a5: [14.8, 21], letter: [21.6, 27.9] };
  const RTF_LINE_END = String.fromCharCode(10);

  // Ширина тексту між полями у twips — позиція правої табуляції для номерів змісту.
  function _contentWidthTwips(meta = {}) {
    const [width, height] = PAGE_SIZES_CM[meta.pageSize] || PAGE_SIZES_CM.a4;
    const pageWidth = meta.orientation === 'landscape' ? height : width;
    const left = Number(meta.margins?.left ?? 3) || 0;
    const right = Number(meta.margins?.right ?? 1.5) || 0;
    return Math.max(720, Math.round((pageWidth - left - right) * 1440 / 2.54));
  }

  const CM_TO_TWIPS = 1440 / 2.54;

  // Налаштування розділу з data-art-section: «орієнтація розмір top right bottom left» (см);
  // невідоме береться з попереднього розділу.
  function _sectionSettings(value, previous = {}) {
    const [orientation, pageSize, ...values] = String(value || '').trim().split(/\s+/);
    const base = { top: 2, right: 1.5, bottom: 2, left: 3, ...(previous.margins || {}) };
    const margins = {};
    ['top', 'right', 'bottom', 'left'].forEach((side, index) => {
      const numeric = Number(values[index]);
      margins[side] = values[index] !== undefined && values[index] !== '' && Number.isFinite(numeric) ? numeric : Number(base[side]);
    });
    // Колонки: п'ятий числовий токен розділу; для документа (value відсутнє) — з налаштувань документа.
    const columnsRaw = values[4] !== undefined ? values[4] : (value ? 1 : previous.columns);
    const columnsValue = Math.round(Number(columnsRaw));
    return {
      orientation: ['portrait', 'landscape'].includes(orientation) ? orientation : (previous.orientation === 'landscape' ? 'landscape' : 'portrait'),
      pageSize: Object.prototype.hasOwnProperty.call(PAGE_SIZES_CM, pageSize) ? pageSize
        : (Object.prototype.hasOwnProperty.call(PAGE_SIZES_CM, previous.pageSize) ? previous.pageSize : 'a4'),
      margins,
      columns: Number.isFinite(columnsValue) && columnsValue >= 1 ? Math.min(3, columnsValue) : 1
    };
  }

  // Колонки розділу RTF із проміжком 1,25 см (708 twips).
  function _columnsRtf(settings) {
    return settings.columns > 1 ? `\\cols${settings.columns}\\colsx${Math.round(1.25 * CM_TO_TWIPS)}` : '';
  }

  // Розмір аркуша й поля у twips: для документа (\paperw…) або для розділу (\pgwsxn…).
  function _pageGeometryRtf(settings, section) {
    const [width, height] = PAGE_SIZES_CM[settings.pageSize] || PAGE_SIZES_CM.a4;
    const landscape = settings.orientation === 'landscape';
    const twips = cm => Math.round(cm * CM_TO_TWIPS);
    const w = twips(landscape ? height : width);
    const h = twips(landscape ? width : height);
    const m = settings.margins;
    if (section) {
      return `${landscape ? '\\lndscpsxn' : ''}\\pgwsxn${w}\\pghsxn${h}\\marglsxn${twips(m.left)}\\margrsxn${twips(m.right)}\\margtsxn${twips(m.top)}\\margbsxn${twips(m.bottom)}`;
    }
    return `\\paperw${w}\\paperh${h}\\margl${twips(m.left)}\\margr${twips(m.right)}\\margt${twips(m.top)}\\margb${twips(m.bottom)}${landscape ? '\\landscape' : ''}`;
  }

  // Розрив розділу: \sect і властивості наступного розділу.
  function _sectionRtf(node, context) {
    const settings = _sectionSettings(node.getAttribute('data-art-section'), context.section || {});
    context.section = settings;
    context.tocTabTwips = _contentWidthTwips(settings);
    return `\\sect\\sectd${_pageGeometryRtf(settings, true)}${_columnsRtf(settings)}${RTF_LINE_END}`;
  }

  // Зміст — текст: назва по центру, пункт — назва, крапкова табуляція й номер праворуч.
  function _tocRtf(node, context) {
    const kind = node.getAttribute('data-art-toc');
    const spans = node.querySelectorAll(':scope > span');
    const text = _encodeRtf((node.textContent || '').trim());
    if (kind === 'title') return `\\pard\\qc\\sa160{\\b\\fs32 ${text}}\\par${RTF_LINE_END}`;
    if (!/^[1-4]$/.test(kind || '') || spans.length < 2) return `\\pard\\sa120 ${text}\\par${RTF_LINE_END}`;
    const indent = (Number(kind) - 1) * 360;
    const label = _encodeRtf(spans[0].textContent.trim());
    const page = _encodeRtf(spans[spans.length - 1].textContent.trim());
    return `\\pard\\li${indent}\\sa60\\tqr\\tldot\\tx${context?.tocTabTwips || 9354} ${label}\\tab ${page}\\par${RTF_LINE_END}`;
  }

  function _nodeToRtf(node, context = {}) {
    if (node.nodeType === Node.TEXT_NODE) return _encodeRtf(node.textContent);
    if (node.nodeType !== Node.ELEMENT_NODE) return '';

    const tag = node.tagName.toLowerCase();
    const content = () => Array.from(node.childNodes).map(child => _nodeToRtf(child, context)).join('');
    // Група обмежує оформлення самим елементом: \pard скидає лише властивості абзацу.
    const styled = (word = '') => {
      const words = word + _charFormat(node, context);
      return words ? `{${words} ${content()}}` : content();
    };
    const align = { center: '\\qc', right: '\\qr', end: '\\qr', justify: '\\qj' }[node.style?.textAlign] || '';

    if (tag === 'p' && node.hasAttribute('data-art-toc')) return _tocRtf(node, context);
    if (tag === 'hr' && node.hasAttribute('data-art-section')
      && (node.style.breakAfter === 'page' || node.style.pageBreakAfter === 'always')) return _sectionRtf(node, context);

    switch (tag) {
      case 'b': case 'strong': return styled('\\b');
      case 'i': case 'em':    return styled('\\i');
      case 'u':               return styled('\\ul');
      case 's': case 'strike':return styled('\\strike');
      case 'h1': case 'h2': case 'h3': case 'h4': {
        const level = Number(tag[1]);
        return `\\pard\\s${level}${align}${HEADING_SPACING[level]}\\outlinelevel${level - 1}${styled(`\\b\\fs${HEADING_HALF_POINTS[level]}`)}\\par\n`;
      }
      case 'p':  return `\\pard${align}\\sa160 ${styled()}\\par\n`;
      case 'br': return '\\line\n';
      case 'li': return `\\pard${align}\\sa100 \\bullet  ${styled()}\\par\n`;
      case 'blockquote': return `\\pard\\s${QUOTE_STYLE}${align}\\li720\\sa160 ${styled()}\\par\n`;
      case 'hr':
        // Явний розрив сторінки редактора → \page; звичайна лінія — нижня межа абзацу.
        if (node.style.breakAfter === 'page' || node.style.pageBreakAfter === 'always') return '\\page\n';
        return '\\pard\\brdrb\\brdrs\\brdrw10 \\par\n';
      default:   return styled();
    }
  }

  // Не-ASCII записується як uN по одиницях UTF-16 (символ поза BMP — сурогатною парою). RTF читає
  // N як 16-бітне ціле зі знаком, тож коди понад 32767 стають від'ємними; «?» — замінний символ.
  function _encodeRtf(text) {
    const source = String(text);
    let out = '';
    for (let index = 0; index < source.length; index += 1) {
      const ch = source[index];
      const code = source.charCodeAt(index);
      if (code < 128) {
        if (ch === '\\') out += '\\\\';
        else if (ch === '{') out += '\\{';
        else if (ch === '}') out += '\\}';
        else out += ch;
      } else {
        out += `\\u${code > 32767 ? code - 65536 : code}?`;
      }
    }
    return out;
  }

  return { importRtf, exportRtf };
})();
