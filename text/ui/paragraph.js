'use strict';
/* ui/paragraph.js — вікно «Абзац» і міжрядковий інтервал на панелі */

const ArtParagraph = (() => {
  const PX_PER_CM = 96 / 2.54;
  const LINES = [1, 1.15, 1.5, 2, 2.5, 3];
  const MAX_INDENT_CM = 10;
  const MAX_SPACE_PT = 100;
  const MIN_TEXT_CM = 2;
  const DEFAULT_FIRST_CM = 1.25;

  let _editor;
  let _before = null; // значення полів до змін: у документ ідуть лише змінені
  let _paragraphs = [];

  const field = id => document.getElementById(id);
  const print = value => String(value).replace('.', ',');
  const round = (value, digits) => Number(value.toFixed(digits));

  // Файл зберігає цілі пікселі. Показуємо кругле значення, яке дає той самий піксель: 47 px — це 1,25 см.
  function _cm(px) {
    const exact = px / PX_PER_CM;
    const even = Math.round(exact * 20) / 20;
    return round(Math.round(even * PX_PER_CM) === Math.round(px) ? even : exact, 2);
  }

  const _toPx = cm => Math.round(cm * PX_PER_CM);
  // Типовий вигляд аркуша трохи щільніший за 1,5 (див. експорт DOCX), тож показуємо найближчий звичний.
  const _line = value => LINES.find(line => Math.abs(line - value) <= 0.05) || round(value, 2);
  const _lineCss = line => String(round(line * ArtDocxImport.SINGLE_LINE_HEIGHT, 4));

  // Спільне значення всіх абзаців або null, якщо вони різні.
  function _common(paragraphs, read) {
    const [first, ...rest] = paragraphs.map(read);
    return first !== undefined && rest.every(value => value === first) ? first : null;
  }

  // Список міжрядкових інтервалів; незвичне значення з файлу додаємо окремим пунктом.
  function _setLine(select, line) {
    select.querySelector('[data-own]')?.remove();
    const value = line === null ? '' : String(line);
    if (![...select.options].some(option => option.value === value)) {
      const option = new Option(line === null ? 'різні' : print(line), value);
      option.dataset.own = '';
      option.disabled = line === null;
      select.prepend(option);
    }
    select.value = value;
  }

  function init(editor) {
    _editor = editor;
    ['paragraphLine', 'tbLineSpacing'].forEach(id => LINES.forEach(line => field(id).add(new Option(print(line), String(line)))));
    _setLine(field('tbLineSpacing'), 1.5);
    field('tbLineSpacing').addEventListener('change', event => setLineSpacing(Number(event.target.value)));
    field('paragraphFirstKind').addEventListener('change', () => {
      _syncFirst();
      const input = field('paragraphFirst');
      if (!input.disabled && !_number(input)) input.value = print(DEFAULT_FIRST_CM);
    });
    field('paragraphForm').addEventListener('input', () => _showError(''));
    field('paragraphForm').addEventListener('submit', event => {
      event.preventDefault();
      _apply();
    });
  }

  function setLineSpacing(line) {
    if (!LINES.includes(line)) return;
    ArtToolbar.run(() => ArtFormat.applyParagraph(_editor, { lineHeight: _lineCss(line) }), { format: true });
  }

  function updateState() {
    const select = field('tbLineSpacing');
    if (!_editor || !select || document.activeElement === select) return;
    const lines = ArtFormat.readLines(_editor);
    if (lines.length) _setLine(select, _common(lines, _line));
  }

  function _number(input) {
    const text = input.value.trim().replace(',', '.');
    if (!text) return null;
    return /^\d*\.?\d+$/.test(text) ? Number(text) : NaN;
  }

  function _syncFirst() {
    field('paragraphFirst').disabled = !/^(?:indent|hanging)$/.test(field('paragraphFirstKind').value) || field('paragraphFirstKind').disabled;
  }

  function _showError(text, input = null) {
    field('paragraphError').textContent = text;
    field('paragraphForm').querySelectorAll('[aria-invalid]').forEach(node => node.removeAttribute('aria-invalid'));
    if (!input) return;
    input.setAttribute('aria-invalid', 'true');
    input.focus();
  }

  const VALUE_FIELDS = ['paragraphAlign', 'paragraphLeft', 'paragraphRight', 'paragraphFirstKind', 'paragraphFirst', 'paragraphBefore', 'paragraphAfter', 'paragraphLine'];
  const _values = () => Object.fromEntries(VALUE_FIELDS.map(id => [id, field(id).value.trim()]));

  function open() {
    if (!ArtSelection.getRange(_editor)) ArtSelection.focusEditor(_editor);
    ArtSelection.remember(_editor);
    _paragraphs = [];
    const read = () => { _paragraphs.push(...ArtFormat.readParagraphs(_editor)); };
    if (!ArtTableUi.eachCell(read)) read();
    if (!_paragraphs.length) {
      ArtModals.info('Абзац не вибрано', 'Поставте курсор у текст, який хочете оформити, і відкрийте вікно ще раз.');
      return;
    }
    // Відступи пункту дає рівень списку, тому показуємо лише відступи звичайних абзаців.
    const plain = _paragraphs.filter(item => !item.list);
    const show = (id, value) => {
      field(id).value = value === null ? '' : print(value);
      field(id).placeholder = value === null ? 'різні' : '0';
    };
    const select = (id, value) => {
      field(id).querySelector('[data-mixed]').hidden = value !== null;
      field(id).value = value ?? '';
    };
    select('paragraphAlign', _common(_paragraphs, item => item.align));
    const kind = item => (Math.round(item.first) > 0 ? 'indent' : Math.round(item.first) < 0 ? 'hanging' : 'none');
    select('paragraphFirstKind', plain.length ? _common(plain, kind) : 'none');
    show('paragraphLeft', plain.length ? _common(plain, item => _cm(item.left)) : 0);
    show('paragraphRight', plain.length ? _common(plain, item => _cm(item.right)) : 0);
    show('paragraphFirst', plain.length ? _common(plain, item => _cm(Math.abs(item.first))) : 0);
    show('paragraphBefore', _common(_paragraphs, item => round(item.before, 1)));
    show('paragraphAfter', _common(_paragraphs, item => round(item.after, 1)));
    _setLine(field('paragraphLine'), _common(_paragraphs, item => _line(item.line)));
    ['paragraphLeft', 'paragraphRight', 'paragraphFirstKind'].forEach(id => { field(id).disabled = !plain.length; });
    _syncFirst();
    const lists = _paragraphs.length - plain.length;
    field('paragraphNote').hidden = !lists;
    field('paragraphNote').textContent = 'Відступи пунктів списку змінюють кнопки «Збільшити відступ» і «Зменшити відступ».';
    _showError('');
    _before = _values();
    ArtModals.open('modalParagraph');
  }

  // У зручному вигляді рядок має ширину екрана, а відступи розраховано на аркуш: перераховуємо місце.
  function _paperScale() {
    if (ArtEditor.getView() !== 'flow') return 1;
    const { pageSize, orientation, margins, columns } = ArtEditor.sectionAtCaret().settings;
    const size = ArtPage.SIZES[pageSize];
    const paper = (orientation === 'landscape' ? size.height : size.width) - margins.left - margins.right;
    return paper * PX_PER_CM / columns / (_editor.querySelector('.page-content').clientWidth || 1);
  }

  function _readForm() {
    const now = _values();
    const changed = id => now[id] !== _before[id];
    const changes = {};
    const indent = (id, prop) => {
      if (!changed(id) || !now[id]) return;
      const value = _number(field(id));
      if (!(value <= MAX_INDENT_CM)) throw { id, text: `Вкажіть відступ від 0 до ${MAX_INDENT_CM} см.` };
      changes[prop] = _toPx(value) ? `${_toPx(value)}px` : '';
    };
    const space = (id, prop) => {
      if (!changed(id) || !now[id]) return;
      const value = _number(field(id));
      if (!(value <= MAX_SPACE_PT)) throw { id, text: `Вкажіть інтервал від 0 до ${MAX_SPACE_PT} пт.` };
      changes[prop] = `${round(value, 2)}pt`;
    };
    if (changed('paragraphAlign') && now.paragraphAlign) changes.textAlign = now.paragraphAlign === 'left' ? '' : now.paragraphAlign;
    indent('paragraphLeft', 'marginLeft');
    indent('paragraphRight', 'marginRight');
    const kind = now.paragraphFirstKind;
    if (kind && (changed('paragraphFirstKind') || (changed('paragraphFirst') && now.paragraphFirst))) {
      const value = kind === 'none' ? 0 : _number(field('paragraphFirst'));
      if (value === null || !(value <= MAX_INDENT_CM)) throw { id: 'paragraphFirst', text: `Вкажіть відступ першого рядка від 0 до ${MAX_INDENT_CM} см.` };
      const px = _toPx(value) * (kind === 'hanging' ? -1 : 1);
      changes.textIndent = px ? `${px}px` : '';
    }
    space('paragraphBefore', 'marginTop');
    space('paragraphAfter', 'marginBottom');
    if (changed('paragraphLine') && now.paragraphLine) changes.lineHeight = _lineCss(Number(now.paragraphLine));

    if (['marginLeft', 'marginRight', 'textIndent'].some(prop => prop in changes)) {
      const scale = _paperScale();
      const px = (prop, own) => (prop in changes ? parseFloat(changes[prop]) || 0 : own);
      _paragraphs.filter(item => !item.list).forEach(item => {
        const left = px('marginLeft', item.left);
        const first = px('textIndent', item.first);
        if (left + first < -0.5) {
          throw { id: 'paragraphFirst', text: 'Виступ першого рядка не може бути більшим за відступ зліва: текст вийшов би за поле.' };
        }
        const room = item.room * scale;
        const rest = room - left - px('marginRight', item.right) - Math.max(0, first);
        if (rest < Math.min(MIN_TEXT_CM * PX_PER_CM, room) - 0.5) {
          throw { id: 'paragraphLeft', text: 'Для тексту лишається замало місця. Зменште відступи.' };
        }
      });
    }
    return changes;
  }

  function _apply() {
    let changes;
    try {
      changes = _readForm();
    } catch (problem) {
      if (!problem.id) throw problem;
      _showError(problem.text, field(problem.id));
      return;
    }
    ArtModals.close('modalParagraph');
    if (!Object.keys(changes).length) return;
    let applied = false;
    ArtToolbar.run(() => { applied = ArtFormat.applyParagraph(_editor, changes) || applied; }, { format: true });
    if (!applied) ArtModals.info('Абзац не змінено', 'Поставте курсор у текст, який хочете оформити, і відкрийте вікно ще раз.');
  }

  return { init, open, setLineSpacing, updateState };
})();
