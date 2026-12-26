'use strict';
/* ui/menu.js — головне меню */

const ArtMenu = (() => {
  let _openMenu = null;

  function init() {
    document.querySelectorAll('.menu-title').forEach(title => {
      title.addEventListener('click', e => { e.stopPropagation(); toggle(title.dataset.menu, title); });
      title.addEventListener('keydown', e => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); title.click(); }
      });
    });

    document.addEventListener('click', closeAll);
    document.addEventListener('keydown', e => { if (e.key === 'Escape') closeAll(); });
    document.addEventListener('office:overlayclose', e => {
      if (e.detail?.type === 'menu') _openMenu = null;
    });

    document.querySelectorAll('.menu-item[data-action]').forEach(item => {
      item.addEventListener('click', e => {
        e.stopPropagation();
        closeAll();
        dispatch(item.dataset.action);
      });
    });
  }

  function toggle(name, titleEl) {
    if (_openMenu === name) return closeAll();
    closeAll();
    document.querySelector(`.menu-dropdown[data-menu="${name}"]`)?.classList.add('open');
    titleEl.setAttribute('aria-expanded', 'true');
    _openMenu = name;
  }

  function closeAll() {
    document.querySelectorAll('.menu-dropdown.open').forEach(el => el.classList.remove('open'));
    document.querySelectorAll('.menu-title').forEach(el => el.setAttribute('aria-expanded', 'false'));
    _openMenu = null;
  }

  // Браузер дає сторінці доступ до буфера обміну лише з дозволу користувача. Без нього
  // команда мовчки нічого не робила б — пояснюємо, де цей дозвіл увімкнути.
  function _clipboardBlocked() {
    ArtModals.info('Буфер обміну недоступний', 'Браузер не дозволив ПЛЮС Текст працювати з буфером обміну. Дозвольте доступ до буфера обміну для цього сайту (значок ліворуч в адресному рядку) і спробуйте ще раз.');
  }

  // «Копіювати» і «Вирізати» з меню запускають ту саму подію copy/cut, що й Ctrl+C/X:
  // її обробляє ArtEditor, і дозвіл на буфер обміну не потрібен. Фокус і виділення
  // повертаються в документ, бо пункт меню міг їх забрати.
  function _nativeClipboardCommand(editor, command) {
    if (!ArtSelection.getRange(editor)) ArtSelection.restoreLast(editor);
    const range = ArtSelection.getRange(editor);
    if (!range || range.collapsed) return null;
    if (document.activeElement !== editor) {
      const saved = range.cloneRange();
      editor.focus({ preventScroll: true });
      ArtSelection.restore(saved);
    }
    try { return document.execCommand(command); } catch { return false; }
  }

  async function dispatch(action) {
    const openFile = () => {
      const input = document.getElementById('fileInput');
      return window.OfficeShell?.openFile?.(input) || window.OfficeUI?.openFilePicker?.(input);
    };
    switch (action) {
      case 'new':
        if (ArtState.isDirty()) ArtModals.confirm('Останніх змін ще немає у файлі. Створити новий документ замість поточного?', ArtEditor.newDoc, null, { yesText: 'Створити новий' });
        else ArtEditor.newDoc();
        break;
      case 'open':
        if (ArtState.isDirty()) ArtModals.confirm('Останніх змін ще немає у файлі. Відкрити інший файл замість поточного документа?', openFile, null, { yesText: 'Вибрати файл' });
        else openFile();
        break;
      case 'open-starter':
        if (ArtState.isDirty()) {
          ArtModals.confirm('Останніх змін ще немає у файлі. Відкрити приклад замість поточного документа?', ArtEditor.openStarter, null, { yesText: 'Відкрити приклад' });
        } else {
          ArtEditor.openStarter();
        }
        break;
      case 'save': return ArtEditor.save();
      case 'save-txt': return ArtEditor.saveAs('txt');
      case 'save-rtf': return ArtEditor.saveAs('rtf');
      case 'save-docx': return ArtEditor.saveAs('docx');
      case 'page-setup': ArtPage.openSetup(); break;
      case 'print': window.print(); break;
      case 'undo': ArtHistory.undo(); ArtToolbar.updateState(); break;
      case 'redo': ArtHistory.redo(); ArtToolbar.updateState(); break;
      case 'cut': {
        const editor = document.getElementById('editor');
        const native = _nativeClipboardCommand(editor, 'cut');
        if (native !== false) break;
        if (ArtTableUi.selectedCells()) {
          if (await ArtSelection.copy(editor)) ArtTableUi.clearCells();
          else _clipboardBlocked();
          break;
        }
        const ok = await ArtSelection.cut(editor);
        editor.dispatchEvent(new Event('input', { bubbles: true }));
        requestAnimationFrame(() => ArtHistory.pushNow());
        if (!ok) _clipboardBlocked();
        break;
      }
      case 'copy': {
        const editor = document.getElementById('editor');
        const native = _nativeClipboardCommand(editor, 'copy');
        if (native !== false) break;
        if (!(await ArtSelection.copy(editor))) _clipboardBlocked();
        break;
      }
      case 'paste': {
        const editor = document.getElementById('editor');
        ArtTableUi.leaveSelection({ replace: true });
        const ok = await ArtSelection.pastePlainText(editor);
        if (!ok) { _clipboardBlocked(); break; }
        editor.dispatchEvent(new Event('input', { bubbles: true }));
        requestAnimationFrame(() => ArtHistory.pushNow());
        break;
      }
      case 'select-all': ArtSelection.selectAll(document.getElementById('editor')); break;
      case 'find': ArtFind.open('find'); break;
      case 'replace': ArtFind.open('replace'); break;
      case 'orient-portrait': ArtEditor.setOrientation('portrait'); break;
      case 'orient-landscape': ArtEditor.setOrientation('landscape'); break;
      case 'paragraph': ArtParagraph.open(); break;
      case 'superscript': case 'subscript': ArtToolbar.applyCommand(action); break;
      case 'clear-format': ArtToolbar.applyCommand('clearFormat'); break;
      case 'case-sentence': case 'case-lower': case 'case-upper': case 'case-title':
        ArtToolbar.run(() => ArtFormat.changeCase(document.getElementById('editor'), action.slice(5)), { format: true });
        break;
      case 'view-flow': ArtEditor.setView('flow'); break;
      case 'view-page': ArtEditor.setView('page'); break;
      case 'zoom-75': ArtEditor.setZoom(75); break;
      case 'zoom-100': ArtEditor.setZoom(100); break;
      case 'zoom-125': ArtEditor.setZoom(125); break;
      case 'zoom-150': ArtEditor.setZoom(150); break;
      case 'toggle-spellcheck': ArtEditor.toggleSpellcheck(); break;
      case 'insert-hr': ArtToolbar.run(() => ArtSelection.insertHorizontalRule(document.getElementById('editor'))); break;
      case 'insert-page-break': ArtEditor.insertPageBreak(); break;
      case 'insert-section-break': ArtEditor.insertSectionBreak(); break;
      case 'header-footer': ArtPage.openHeaderFooter(); break;
      case 'insert-toc': ArtEditor.insertToc(); break;
      case 'update-toc': ArtEditor.updateToc(); break;
      case 'remove-toc': ArtEditor.removeToc(); break;
      case 'insert-table': ArtModals.open('modalTable'); break;
      case 'insert-link': ArtInsert.openLink(); break;
      case 'open-link': ArtInsert.openAddress(); break;
      case 'remove-link': ArtInsert.removeLink(); break;
      case 'insert-symbol': ArtInsert.openSymbols(); break;
      case 'insert-image': ArtEditor.openImageDialog(); break;
      case 'shortcuts': ArtModals.open('modalShortcuts'); break;
      case 'about': ArtModals.open('modalAbout'); break;
    }
  }

  return { init, dispatch, closeAll };
})();
