'use strict';
/* ui/insert.js — вікна «Посилання» і «Символ» */

const ArtInsert = (() => {
  // Назви потрібні підказкам і читачам екрана. Крапки між групами — заголовки у вікні.
  const SYMBOLS = [
    ['Текст', '« ліві лапки|» праві лапки|„ нижні лапки|“ верхні лапки|— тире|– коротке тире|… три крапки|№ номер|§ параграф|© авторське право|® зареєстровано|™ торгова марка|• крапка списку|° градус|ʼ апостроф|\u0301 наголос над попередньою літерою'],
    ['Математика', '± плюс-мінус|× множення|÷ ділення|≠ не дорівнює|≈ приблизно дорівнює|≤ менше або дорівнює|≥ більше або дорівнює|√ корінь|∞ нескінченність|² у квадраті|³ у кубі|½ одна друга|¼ одна четверта|¾ три четверті|% відсоток|‰ проміле|∠ кут|△ трикутник|∥ паралельно|⊥ перпендикулярно|∈ належить|∉ не належить|∪ об’єднання|∩ переріз|∅ порожня множина'],
    ['Грецькі літери', 'α альфа|β бета|γ гамма|δ дельта|λ лямбда|μ мю|π пі|ρ ро|σ сигма|φ фі|ω омега|Δ велика дельта|Σ велика сигма|Ω велика омега'],
    ['Стрілки', '← ліворуч|→ праворуч|↑ вгору|↓ вниз|↔ ліворуч і праворуч|⇒ випливає|⇔ рівносильно'],
    ['Гроші й позначки', '₴ гривня|€ євро|$ долар|£ фунт|✓ галочка|✗ хрестик|★ зірка|☆ порожня зірка|● коло|■ квадрат|◆ ромб|♥ серце|☺ усмішка|☎ телефон|✉ лист|♪ нота']
  ];

  let _editor;
  let _link = null; // { anchor } — змінюємо посилання; { range, text } — створюємо нове

  const field = id => document.getElementById(id);

  function init(editor) {
    _editor = editor;
    field('linkForm')?.addEventListener('submit', event => {
      event.preventDefault();
      _applyLink();
    });
    document.querySelector('[data-link-remove]')?.addEventListener('click', () => {
      ArtModals.close('modalLink');
      removeLink(_link?.anchor);
    });
    field('linkAddress')?.addEventListener('input', () => _showError(''));
    const box = field('symbolGroups');
    if (!box) return;
    SYMBOLS.forEach(([title, list], index) => {
      const heading = document.createElement('h3');
      heading.id = `symbolGroup${index}`;
      heading.textContent = title;
      const grid = document.createElement('div');
      grid.className = 'symbol-grid';
      grid.setAttribute('role', 'group');
      grid.setAttribute('aria-labelledby', heading.id);
      list.split('|').forEach(entry => {
        const symbol = [...entry][0];
        const name = entry.slice(symbol.length).trim();
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'symbol-btn';
        button.dataset.symbol = symbol;
        button.title = name[0].toUpperCase() + name.slice(1);
        button.setAttribute('aria-label', button.title);
        button.textContent = symbol === '\u0301' ? 'а\u0301' : symbol;
        grid.append(button);
      });
      box.append(heading, grid);
    });
    box.addEventListener('click', event => {
      const symbol = event.target.closest('[data-symbol]')?.dataset.symbol;
      if (!symbol) return;
      ArtModals.close('modalSymbol');
      ArtToolbar.run(() => ArtSelection.insertText(_editor, symbol));
    });
  }

  function openSymbols() {
    ArtSelection.remember(_editor);
    ArtModals.open('modalSymbol');
  }

  // Дозволяємо лише адреси сайтів і пошти. «itnauka.org» доповнюємо до https://itnauka.org.
  function normalizeAddress(value) {
    const raw = String(value || '').trim();
    if (!raw || /\s/.test(raw)) return '';
    if (/^[^\s@/:]+@[^\s@/:]+\.[^\s@/:]+$/.test(raw)) return `mailto:${raw}`;
    const full = /^(?:https?:\/\/|mailto:)/i.test(raw) ? raw : /^[a-z][a-z\d+.-]*:(?!\d)/i.test(raw) ? '' : `https://${raw}`;
    try {
      const url = new URL(full);
      if (url.protocol === 'mailto:') return /.@./.test(url.pathname) ? url.href : '';
      return /^https?:$/.test(url.protocol) && (/\./.test(url.hostname) || url.hostname === 'localhost') ? url.href : '';
    } catch {
      return '';
    }
  }

  function currentLink() {
    const range = ArtSelection.getRange(_editor);
    if (!range) return null;
    const element = node => (node.nodeType === 1 ? node : node.parentElement);
    const inside = element(range.commonAncestorContainer)?.closest('a[href]');
    if (inside && _editor.contains(inside)) return inside;
    if (range.collapsed) return null;
    // Подвійне клацання може виділити посилання разом із його межами.
    const touched = [..._editor.querySelectorAll('a[href]')].filter(link => range.intersectsNode(link));
    return touched.length === 1 && touched[0].textContent === range.toString() ? touched[0] : null;
  }

  function _showError(text) {
    field('linkError').textContent = text;
    field('linkAddress').setAttribute('aria-invalid', String(!!text));
  }

  function openLink() {
    if (!ArtSelection.getRange(_editor)) ArtSelection.focusEditor(_editor);
    ArtSelection.remember(_editor);
    const anchor = currentLink();
    const range = ArtSelection.getRange(_editor);
    const crossesBlocks = !anchor && !!range && ArtSelection.crossesBlocks(_editor, range);
    const text = (anchor ? anchor.textContent : range?.toString() || '').replace(/\u200B/g, '');
    _link = { anchor, range: range?.cloneRange() || null, text, crossesBlocks };
    field('modalLinkTitleText').textContent = anchor ? 'Змінити посилання' : 'Вставити посилання';
    document.querySelector('[data-link-apply]').textContent = anchor ? 'Застосувати' : 'Вставити';
    document.querySelector('[data-link-remove]').hidden = !anchor;
    field('linkText').value = crossesBlocks ? 'Виділений текст' : text;
    field('linkText').disabled = crossesBlocks;
    field('linkAddress').value = anchor ? anchor.getAttribute('href').replace(/^mailto:/i, '') : normalizeAddress(text) && /^(?:https?:|www\.)|@/i.test(text) ? text.trim() : '';
    _showError('');
    ArtModals.open('modalLink');
  }

  function _applyLink() {
    const href = normalizeAddress(field('linkAddress').value);
    if (!href) {
      _showError(field('linkAddress').value.trim()
        ? 'Перевірте адресу. Приклад: https://itnauka.org або ім’я@пошта.ua'
        : 'Вкажіть адресу сайту або пошти.');
      field('linkAddress').focus();
      return;
    }
    const { anchor, range, text, crossesBlocks } = _link || {};
    const label = field('linkText').value.trim() || field('linkAddress').value.trim();
    const changed = !crossesBlocks && label !== text.trim();
    ArtModals.close('modalLink');
    ArtToolbar.run(() => {
      if (anchor && _editor.contains(anchor)) {
        anchor.setAttribute('href', href);
        if (changed) anchor.textContent = label;
        ArtSelection.placeCaretAfter(anchor);
        return;
      }
      if (range) ArtSelection.restore(range);
      if (crossesBlocks && text.trim() && ArtTableUi.eachCell(() => ArtSelection.wrapInLink(_editor, href), 'text')) return;
      ArtTableUi.leaveSelection();
      ArtSelection.wrapInLink(_editor, href, changed || !text ? label : null);
    });
  }

  function removeLink(link = currentLink()) {
    if (!link || !_editor.contains(link)) return;
    ArtToolbar.run(() => ArtSelection.unwrap(link));
  }

  function openAddress(link = currentLink()) {
    const href = normalizeAddress(link?.getAttribute('href'));
    if (href) window.open(href, '_blank', 'noopener,noreferrer');
  }

  return { init, openLink, openSymbols, removeLink, openAddress, currentLink, normalizeAddress };
})();
