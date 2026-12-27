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

  // Кодування знаків 'xx: \fcharsetN шрифту → назва для TextDecoder. Інші шрифти беруть \ansicpgN
  // файлу, а файли без нього — кирилицю. Багатобайтові письма Word пише через \uN.
  const FONT_CHARSETS = { 77: 'macintosh', 161: 'windows-1253', 162: 'windows-1254', 163: 'windows-1258', 177: 'windows-1255', 178: 'windows-1256', 186: 'windows-1257', 204: 'windows-1251', 222: 'windows-874', 238: 'windows-1250' };
  const decoders = new Map();

  function _byteChar(hex, charset, codePage) {
    const name = FONT_CHARSETS[charset]
      || (/^(?:125[0-8]|874)$/.test(codePage) ? `windows-${codePage}` : /^866$/.test(codePage) ? 'ibm866' : 'windows-1251');
    if (!decoders.has(name)) decoders.set(name, new TextDecoder(name));
    const char = decoders.get(name).decode(new Uint8Array([parseInt(hex, 16)]));
    return char >= ' ' ? char : '';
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
  const { DEFAULT_FONT, DEFAULT_HALF_POINTS } = ArtDocxImport;
  const HEADING_HALF_POINTS = [0, 56, 43, 35, 29];
  // Розмір, який має текст RTF без \fsN.
  const RTF_HALF_POINTS = 24;
  // Інтервали, які блок має на аркуші без власних стилів (style.css), у twips і 240-х частках рядка.
  // Експорт пише їх завжди, бо Word без них показав би абзаци впритул; читач нашого файлу
  // (позначка GENERATOR) не перетворює ці самі значення на стилі.
  const BLOCK_SPACING = {
    p: { before: 0, after: 112, line: 355 },
    h1: { before: 336, after: 168, line: 250 },
    h2: { before: 217, after: 108, line: 261 },
    h3: { before: 140, after: 70, line: 271 },
    h4: { before: 103, after: 59, line: 355 },
    blockquote: { before: 112, after: 112, line: 355 },
    li: { before: 0, after: 42, line: 355 }
  };
  // Відступ, яким Word показує цитату; відступ від учня додається до нього.
  const QUOTE_INDENT = 720;
  const GENERATOR = '{\\*\\generator PLUS Text 2;}';
  // Слова з числом → ключ стану й допустимі межі (відступи — до 10 см, інтервали — до 144 пт).
  const SPACING_WORDS = {
    li: ['left', 0, 5670 + QUOTE_INDENT], ri: ['right', 0, 5670], fi: ['first', -5670, 5670],
    sb: ['before', 0, 2880], sa: ['after', 0, 2880], sl: ['line', -31680, 31680]
  };
  const MAX_GROUP_DEPTH = 1000;
  const MAX_IMPORTED_NODES = 50_000;
  // Абзац і символи без власного оформлення (\pard і \plain).
  const PLAIN_PARAGRAPH = {
    align: '', style: 0, outline: 9, list: 0, level: 0,
    left: null, right: null, first: null, before: null, after: null, line: null, multiple: false, autoBefore: false, autoAfter: false
  };
  const PLAIN_TEXT = { position: '', b: false, i: false, u: false, s: false, hidden: false, font: null, size: RTF_HALF_POINTS, color: 0, highlight: 0, shading: 0 };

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
      else if (hex) entry.name += _byteChar(hex, entry.words.fcharset);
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
      const clean = ArtDocxImport.fontName(name.replace(/ (?:CYR|CE|Greek|Tur|Baltic|\((?:Hebrew|Arabic|Vietnamese)\))$/i, ''));
      if (words.f !== undefined) fonts.set(words.f, { name: clean, charset: words.fcharset });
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

  // Групи {\слово …} усередині source, зокрема {\*\слово …}.
  function _groups(source, word) {
    const pattern = new RegExp(`\\{\\s*(?:\\\\\\*\\s*)?\\\\${word}(?![a-zA-Z])`, 'g');
    const found = [];
    let match;
    while ((match = pattern.exec(source))) {
      const end = _groupEnd(source, match.index);
      found.push(source.slice(match.index, end));
      pattern.lastIndex = end;
    }
    return found;
  }

  // Номер списку (\lsN) → вид кожного рівня: \levelnfc23 — маркер, 255 — без номера, решта — номери.
  function _readLists(source) {
    const levels = new Map();
    _groups(_groups(source, 'listtable')[0] || '', 'list').forEach(list => {
      levels.set(/\\listid(-?\d+)/.exec(list)?.[1], _groups(list, 'listlevel').map(level => {
        const kind = /\\levelnfcn?(\d+)/.exec(level)?.[1];
        return kind === '23' ? 'ul' : kind === '255' ? '' : 'ol';
      }));
    });
    const lists = new Map();
    _groups(_groups(source, 'listoverridetable')[0] || '', 'listoverride').forEach(item => {
      const kinds = levels.get(/\\listid(-?\d+)/.exec(item)?.[1]);
      if (kinds) lists.set(Number(/\\ls(\d+)/.exec(item)?.[1]), kinds);
    });
    return lists;
  }

  // Адреса поля HYPERLINK. Закладки (\l) та інші поля лишаються звичайним текстом.
  function _fieldLink(group) {
    const address = /HYPERLINK\s+"([^"]+)"/.exec(_groups(group, 'fldinst')[0] || '')?.[1] || '';
    const link = address.replace(/\\u(-?\d+) ?\??/g, (_, code) => _unicodeChar(code)).replace(/\\([\\{}])/g, '$1');
    return /^(?:https?:|mailto:)/i.test(link) ? link : '';
  }

  // Читаємо RTF послідовно: оформлення діє до кінця своєї групи, тож стан зберігаємо в стеку.
  // Текст будь-якої іншої групи ({\b слово}, {\f1\fs28 слово}) лишається в документі. Результат
  // складаємо вузлами DOM: знаки <, > і & у тексті файлу ніколи не стають розміткою.
  function _rtfToHtml(source) {
    const fonts = _readFonts(source);
    const colors = _readColors(source);
    const styles = _readStyles(source);
    const lists = _readLists(source);
    const codePage = /\\ansicpg(\d+)/.exec(source)?.[1];
    const own = source.includes(GENERATOR);
    // Старі наші файли мали власні типові інтервали, яких на аркуші не було.
    const ignoreSpacing = !own && source.includes(`\\widowctrl\\hyphauto\\f0\\fs${DEFAULT_HALF_POINTS}`);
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
    let openLists = [];     // відкриті списки за рівнями: { list, kind, id }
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
    const blockCss = tag => {
      const css = state.align ? [`text-align:${state.align}`] : [];
      if (ignoreSpacing) return css.join(';');
      const usual = own ? BLOCK_SPACING[tag] : {};
      const points = twips => `${Number((twips / 20).toFixed(2))}pt`;
      if (tag !== 'li') {
        const left = Math.min(5670, Math.max(0, state.left - (own && tag === 'blockquote' ? QUOTE_INDENT : 0)));
        [['margin-left', left], ['margin-right', state.right], ['text-indent', state.first]].forEach(([name, twips]) => {
          const px = Math.round(twips / 15);
          if (px) css.push(`${name}:${px}px`);
        });
      }
      if (state.before !== null && !state.autoBefore && state.before !== usual.before) css.push(`margin-top:${points(state.before)}`);
      if (state.after !== null && !state.autoAfter && state.after !== usual.after) css.push(`margin-bottom:${points(state.after)}`);
      // \slmult1 — множник рядка, інакше висота в twips (від'ємна — точна); \sl0 — автоматична.
      const line = Math.abs(state.line);
      if (line && state.multiple) {
        if (line !== usual.line) css.push(`line-height:${Number((Math.min(2400, Math.max(60, line)) / 240 * ArtDocxImport.SINGLE_LINE_HEIGHT).toFixed(3))}`);
      } else if (line) css.push(`line-height:${points(Math.min(3168, Math.max(80, line)))}`);
      return css.join(';');
    };
    const textWrappers = () => {
      const heading = Number(/^h(\d)$/.exec(blockTag())?.[1] || 0);
      const css = [];
      const font = fonts.get(state.font ?? defaultFont)?.name;
      const background = colors[state.highlight] || colors[state.shading];
      if (font && font !== DEFAULT_FONT) css.push(`font-family:'${font}'`);
      if (state.size > 0 && state.size !== (HEADING_HALF_POINTS[heading] || DEFAULT_HALF_POINTS)) css.push(`font-size:${state.size / 2}pt`);
      // Синій колір і підкреслення посилання додає сам редактор.
      if (colors[state.color] && !(state.link && /^#0(?:563c1|000ff)$/.test(colors[state.color]))) css.push(`color:${colors[state.color]}`);
      if (background) css.push(`background-color:${background}`);
      // Заголовок редактора жирний завжди.
      const tags = ['b', 'i', 'u', 's'].filter(tag => state[tag] && !(tag === 'b' && heading) && !(tag === 'u' && state.link)).map(tag => [tag]);
      return [...(state.link ? [['a', '', state.link]] : []), ...tags, ...(css.length ? [['span', css.join(';')]] : []),
        ...(state.position ? [['span', `vertical-align:${state.position};font-size:.7em`]] : [])];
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
      // Сусідні фрагменти одного посилання лишаються одним посиланням.
      const [first, ...rest] = wrappers;
      const same = first?.[0] === 'a' && block.lastChild?.nodeName === 'A' && block.lastChild.getAttribute('href') === first[2] ? block.lastChild : null;
      inner = (same ? rest : wrappers).reduce((parent, [tag, css, href]) => {
        const node = add(parent, tag, css);
        if (href) node.setAttribute('href', href);
        return node;
      }, same || block);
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
    // Список для пункту: рівень нижче лягає в останній пункт рівня над ним.
    const listFor = kind => {
      const depth = Math.min(state.level, openLists.length);
      openLists = openLists.slice(0, depth + 1);
      const current = openLists[depth];
      if (current?.kind === kind && (depth || current.id === state.list)) return current.list;
      openLists = openLists.slice(0, depth);
      const list = add(depth ? openLists[depth - 1].list.lastElementChild : root, kind);
      openLists.push({ list, kind, id: state.list });
      return list;
    };
    // Кінець абзацу. Порожній лишається порожнім рядком, крім половини біля розриву сторінки.
    const endParagraph = (keepEmpty = true) => {
      closeInline();
      const empty = !block.childNodes.length;
      if (!empty || (keepEmpty && !afterBreak)) {
        const tag = blockTag();
        const kind = tag === 'p' && lists.get(state.list)?.[state.level];
        if (!kind) openLists = [];
        const node = add(kind ? listFor(kind) : root, kind ? 'li' : tag, blockCss(kind ? 'li' : tag));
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
        addText(_byteChar(hex, fonts.get(state.font ?? defaultFont)?.charset, codePage));
      } else if (brace === '{') {
        destination.lastIndex = match.index;
        const group = destination.exec(source)?.[1];
        if (group === '*' || SKIPPED_GROUPS.has(group)) token.lastIndex = _groupEnd(source, match.index);
        else if (stack.push(state) > MAX_GROUP_DEPTH) throw new Error('RTF має надто глибоку вкладеність груп.');
        else state = { ...state, ...(group === 'field' ? { link: _fieldLink(source.slice(match.index, _groupEnd(source, match.index))) } : {}) };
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
        openLists = [];
        afterBreak = true;
      } else {
        if (word === 'dbch') eastAsian = true;
        else if (eastAsian && (word === 'f' || word === 'af')) {
          eastAsian = false;
          continue;
        } else if (word in STYLE_WORDS) state[STYLE_WORDS[word]] = on;
        else if (word in ALIGN_WORDS) state.align = ALIGN_WORDS[word];
        else if (word === 'ulnone') state.u = false;
        else if (word === 'super' || word === 'sub') state.position = on ? word : '';
        else if (word === 'nosupersub') state.position = '';
        else if (word === 'sbauto') state.autoBefore = on;
        else if (word === 'saauto') state.autoAfter = on;
        else if (word === 'slmult') state.multiple = on;
        else if (word === 'v') state.hidden = on;
        else if (word === 'plain') Object.assign(state, PLAIN_TEXT);
        else if (word === 'pard') Object.assign(state, PLAIN_PARAGRAPH);
        else if (number === undefined) continue;
        else if (word in SPACING_WORDS) {
          const [key, min, max] = SPACING_WORDS[word];
          state[key] = Math.min(max, Math.max(min, value));
        } else if (word === 'uc') state.fallback = Math.min(Math.max(0, value), 8);
        else if (word === 'f') state.font = value;
        else if (word === 'fs') state.size = value;
        else if (word === 'cf') state.color = value;
        else if (word === 'highlight') state.highlight = value;
        else if (word === 'chcbpat') state.shading = value;
        else if (word === 'ls') state.list = value;
        else if (word === 'ilvl') state.level = Math.min(8, Math.max(0, value));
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
    const context = { tocTabTwips: _contentWidthTwips(meta), section: documentPage, fonts: [DEFAULT_FONT, 'Arial', 'Calibri'], colors: ['000000'], lists: [] };
    div.childNodes.forEach(n => { body += _nodeToRtf(n, context); });
    const bands = _headerFooterRtf(meta.headerFooter);

    return [
      '{\\rtf1\\ansi\\ansicpg1251\\uc1\\deff0',
      '{\\fonttbl',
      ...context.fonts.map((name, index) => `{\\f${index}${{ 'Times New Roman': '\\froman', Arial: '\\fswiss', Calibri: '\\fswiss' }[name] || '\\fnil'}\\fcharset204 ${_encodeRtf(name)};}`),
      '}',
      `{\\colortbl;${context.colors.map(color => ['red', 'green', 'blue'].map((word, index) => `\\${word}${parseInt(color.slice(index * 2, index * 2 + 2), 16)}`).join('') + ';').join('')}}`,
      // Стилі потрібні, щоб Word і редактор упізнали заголовки й цитати.
      `{\\stylesheet{\\s0\\f0\\fs${DEFAULT_HALF_POINTS} Normal;}${[1, 2, 3, 4].map(level => `{\\s${level}${_paragraphRtf(`h${level}`)}\\outlinelevel${level - 1}\\b\\f0\\fs${HEADING_HALF_POINTS[level]}\\sbasedon0\\snext0 heading ${level};}`).join('')}{\\s${QUOTE_STYLE}${_paragraphRtf('blockquote')}\\f0\\fs${DEFAULT_HALF_POINTS}\\sbasedon0\\snext0 Quote;}}`,
      ..._listTablesRtf(context.lists),
      GENERATOR,
      `\\widowctrl\\hyphauto\\f0\\fs${DEFAULT_HALF_POINTS}`,
      _pageGeometryRtf(documentPage, false),
      // Колонки першого розділу — властивість розділу, тож задаються через \sectd.
      ...(documentPage.columns > 1 ? [`\\sectd${_columnsRtf(documentPage)}`] : []),
      ...(bands ? [bands] : []),
      body,
      '}',
    ].join('\n');
  }

  // Кожен список документа — окремий запис, тож нумерація щоразу починається з 1.
  function _listTablesRtf(lists) {
    if (!lists.length) return [];
    const level = (kind, index) => {
      const text = kind === 'ul' ? "{\\leveltext\\'01\\u8226 ?;}{\\levelnumbers;}" : `{\\leveltext\\'02\\'0${index}.;}{\\levelnumbers\\'01;}`;
      const code = kind === 'ul' ? 23 : 0;
      return `{\\listlevel\\levelnfc${code}\\levelnfcn${code}\\leveljc0\\leveljcn0\\levelfollow0\\levelstartat1${text}\\f0\\fi-360\\li${720 * (index + 1)}}`;
    };
    return [
      `{\\*\\listtable${lists.map((kinds, id) => `{\\list\\listtemplateid${id + 1}${Array.from({ length: 9 }, (_, index) => level(kinds[index] || 'ol', index)).join('')}{\\listname ;}\\listid${id + 1}}`).join('')}}`,
      `{\\*\\listoverridetable${lists.map((_, id) => `{\\listoverride\\listid${id + 1}\\listoverridecount0\\ls${id + 1}}`).join('')}}`
    ];
  }

  function _listRtf(list, context, level = 0, id = 0) {
    const kind = list.tagName.toLowerCase();
    // Один запис має один вид на рівень; якщо на цьому рівні вже був інший, починаємо новий запис.
    if (!id || (context.lists[id - 1][level] || kind) !== kind) id = context.lists.push([]);
    context.lists[id - 1][level] = kind;
    let number = 0;
    return [...list.children].map(li => {
      if (/^[UO]L$/.test(li.tagName)) return _listRtf(li, context, Math.min(8, level + 1), id);
      number += 1;
      const nested = [...li.children].filter(child => /^[UO]L$/.test(child.tagName));
      const own = li.cloneNode(true);
      [...own.children].forEach(child => { if (/^[UO]L$/.test(child.tagName)) child.remove(); });
      const align = { center: '\\qc', right: '\\qr', end: '\\qr', justify: '\\qj' }[li.style.textAlign] || '';
      const mark = kind === 'ul' ? '\\bullet' : `${number}.`;
      const words = _charFormat(own, context);
      const text = [...own.childNodes].map(child => _nodeToRtf(child, context)).join('');
      return `\\pard\\ls${id}\\ilvl${level}${align}\\fi-360\\li${720 * (level + 1)}${_paragraphRtf('li', li.style)}{\\listtext ${mark}\\tab}${words ? `{${words} ${text}}` : text}\\par\n`
        + nested.map(child => _listRtf(child, context, Math.min(8, level + 1), id)).join('');
    }).join('');
  }

  const QUOTE_STYLE = 5;

  // Відступи й інтервали абзацу: власні стилі поверх типового вигляду блока на аркуші.
  function _paragraphRtf(tag, style = {}) {
    const usual = BLOCK_SPACING[tag];
    const twips = name => ArtDocx.cssToTwips(style[name]);
    let words = '';
    if (tag !== 'li') {
      const left = (twips('marginLeft') || 0) + (tag === 'blockquote' ? QUOTE_INDENT : 0);
      [['li', left], ['ri', twips('marginRight')], ['fi', twips('textIndent')]].forEach(([word, value]) => {
        if (value) words += `\\${word}${value}`;
      });
    }
    const before = twips('marginTop') ?? usual.before;
    if (before || usual.before) words += `\\sb${before}`;
    words += `\\sa${twips('marginBottom') ?? usual.after}`;
    const height = twips('lineHeight');
    if (height > 0) return `${words}\\sl${height}\\slmult0`;
    const multiple = /^[\d.]+$/.test(style.lineHeight || '') ? Math.round(parseFloat(style.lineHeight) / ArtDocxImport.SINGLE_LINE_HEIGHT * 240) : 0;
    return `${words}\\sl${multiple || usual.line}\\slmult1`;
  }

  // Номер у таблиці шрифтів чи кольорів; нове значення дописуємо в кінець.
  function _tableIndex(list, value) {
    const index = list.indexOf(value);
    return index >= 0 ? index : list.push(value) - 1;
  }

  // Шрифт, розмір і кольори самого елемента керівними словами. Знятий колір (initial, transparent)
  // скасовує колір зовнішнього елемента. Колір під текстом пишемо заливкою символів: виділення
  // (\highlight) Word показує лише шістнадцятьма своїми кольорами.
  function _charFormat(node, context) {
    const style = node.style;
    if (!style || !context.fonts) return '';
    let words = '';
    const font = ArtDocxImport.fontName(style.fontFamily);
    if (font && !/^(?:initial|inherit|unset|revert)$/i.test(font)) words += `\\f${_tableIndex(context.fonts, font)}`;
    const size = ArtDocx.cssToHalfPoints(style.fontSize);
    if (size) words += `\\fs${size}`;
    const color = ArtDocx.cssColorToHex(style.color);
    if (color) words += `\\cf${_tableIndex(context.colors, color) + 1}`;
    else if (style.color === 'initial') words += '\\cf0';
    if (!/^t[dh]$/i.test(node.tagName)) {
      words += { super: '\\super', sub: '\\sub', baseline: '\\nosupersub' }[style.verticalAlign] || '';
      const background = ArtDocx.cssColorToHex(style.backgroundColor);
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
        return `\\pard\\s${level}${align}${_paragraphRtf(tag, node.style)}\\outlinelevel${level - 1}${styled(`\\b\\fs${HEADING_HALF_POINTS[level]}`)}\\par\n`;
      }
      case 'p':  return `\\pard${align}${_paragraphRtf(tag, node.style)} ${styled()}\\par\n`;
      case 'table': return _tableRtf(node, context);
      case 'br': return '\\line\n';
      case 'ul': case 'ol': return _listRtf(node, context);
      case 'a': {
        const link = node.getAttribute('href') || '';
        if (!/^(?:https?:|mailto:)/i.test(link)) return styled();
        return `{\\field{\\*\\fldinst HYPERLINK "${_encodeRtf(link.replace(/"/g, '%22'))}"}{\\fldrslt {\\ul\\cf${_tableIndex(context.colors, '0563C1') + 1} ${styled()}}}}`;
      }
      case 'blockquote': return `\\pard\\s${QUOTE_STYLE}${align}${_paragraphRtf(tag, node.style)} ${styled()}\\par\n`;
      case 'hr':
        // Явний розрив сторінки редактора → \page; звичайна лінія — нижня межа абзацу.
        if (node.style.breakAfter === 'page' || node.style.pageBreakAfter === 'always') return '\\page\n';
        return '\\pard\\brdrb\\brdrs\\brdrw10 \\par\n';
      default:   return styled();
    }
  }

  // Таблицю пишемо текстом: рядок — абзац, клітинки розділяє табуляція, абзаци в клітинці — новий рядок.
  function _tableRtf(table, context) {
    const block = /^(?:P|DIV|H[1-4]|BLOCKQUOTE|UL|OL|LI|TABLE|T[RDH]|TBODY|THEAD|TFOOT)$/;
    const cellText = cell => {
      const parts = [];
      let inline = '';
      const flush = () => {
        if (inline) parts.push(inline);
        inline = '';
      };
      cell.childNodes.forEach(node => {
        if (!block.test(node.nodeName)) {
          if (node.nodeName !== 'BR' || node.nextSibling) inline += _nodeToRtf(node, context);
          return;
        }
        flush();
        const text = cellText(node);
        if (text) parts.push(text);
      });
      flush();
      const text = parts.join('\\line ');
      const words = text ? _charFormat(cell, context) : '';
      return words ? `{${words} ${text}}` : text;
    };
    return ArtTable.textRows(table, cellText).map(cells => `\\pard${_paragraphRtf('p')} ${cells.join('\\tab ')}\\par\n`).join('');
  }

  // Чесний перелік того, чого файл .rtf не збереже. Редактор показує його до збереження.
  function describeExportLimits(html) {
    const template = document.createElement('template');
    template.innerHTML = html;
    const box = template.content;
    const notes = [];
    if (box.querySelector('img')) notes.push('зображень у файлі не буде');
    if (box.querySelector('table')) {
      const styled = [...box.querySelectorAll('td,th')].some(({ colSpan, rowSpan, style }) => colSpan > 1 || rowSpan > 1
        || style.backgroundColor || ArtTable.SIDES.some(side => style[`border${side}Style`]));
      notes.push(`таблиці стануть звичайним текстом: кожен рядок — окремий абзац, між клітинками — табуляція${styled ? '; об’єднання, межі й заливка клітинок не зберігаються' : ''}`);
    }
    if (box.querySelector('[data-art-toc]')) notes.push('зміст стане звичайним текстом: номери сторінок у ньому більше не оновлюватимуться');
    return notes;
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

  return { importRtf, exportRtf, describeExportLimits };
})();
