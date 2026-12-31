(function () {
  'use strict';

  function runCommand(command, detail = {}) {
    return window.OfficeUI?.runCommand?.(command, detail) || false;
  }

  function openFilePicker(input) {
    if (!input) return false;
    if (window.OfficeUI?.openFilePicker?.(input)) return true;
    input.click();
    return true;
  }

  function registerCommands(source, commandMap, options = {}) {
    pickerId = `office-${source}`;
    if (!commandMap || typeof commandMap !== 'object') return [];
    return window.OfficeUI?.registerCommands?.(commandMap, { source, ...options }) || [];
  }

  function bootEditor({ source, commands, boot, options = {} } = {}) {
    const commandMap = typeof commands === 'function' ? commands() : commands;
    if (commandMap) registerCommands(source, commandMap, options);
    return typeof boot === 'function' ? boot() : undefined;
  }

  // Стартовий документ (E2): локальний файл редактора з прекешу sw.js. Повертає File, який редактор
  // відкриває тим самим шляхом, що й файл користувача, — з тими самими перевірками, лімітами й
  // підтвердженням заміни. Помилка мережі чи відсутній кеш — виняток для повідомлення учневі.
  async function loadStarterFile(path, fileName, type = '') {
    const response = await fetch(path);
    if (!response.ok) throw new Error(`Приклад недоступний (HTTP ${response.status})`);
    const blob = await response.blob();
    return new File([blob], fileName, { type: type || blob.type });
  }

  // ===== Збереження у той самий файл =====
  // Основа — File System Access API (Chrome, Edge). Де його немає або доступу не дали, файл
  // завантажується, як раніше; той самий підхід у browser-fs-access (GoogleChromeLabs) та Excalidraw.
  // «Місце» документа — об'єкт { handle }: новий документ отримує нове місце, а редактори, чиє
  // скасування повертає попередній документ, зберігають місце в кроці історії разом із ним.
  const places = new WeakSet();
  let pickerId = 'office';
  let place = createPlace();
  let picked = null;
  let picking = false;
  let writing = Promise.resolve();
  let hasUnsavedChanges = null;

  function createPlace(handle = null) {
    const next = { handle };
    places.add(next);
    return next;
  }

  function currentFile() { return place; }

  function useFile(next) {
    if (places.has(next)) place = next;
  }

  // Викликається, коли редактор справді замінив документ: з файлом, який відкрив, або без нього
  // (новий документ, приклад, імпорт іншого формату). Тоді наступне збереження не зачепить старий файл.
  function fileOpened(file = null) {
    const same = picked && file && picked.file.name === file.name && picked.file.size === file.size
      && picked.file.lastModified === file.lastModified;
    place = createPlace(same ? picked.handle : null);
    if (!file) window.OfficeUI?.setSaveState(null);
    picked = null;
  }

  // Вибраний файл іде звичайним шляхом редактора — через подію change його поля, з тими самими перевірками.
  async function openFile(input) {
    picked = null;
    if (typeof window.showOpenFilePicker !== 'function') return openFilePicker(input);
    let handle;
    let file;
    try {
      const tokens = input.accept.split(',').map(token => token.trim()).filter(Boolean);
      const mime = tokens.find(token => token.includes('/')) || 'application/json';
      const extensions = tokens.filter(token => token.startsWith('.'));
      [handle] = await window.showOpenFilePicker({ id: pickerId, types: [{ accept: { [mime]: extensions } }] });
      file = await handle.getFile();
    } catch (error) {
      return error?.name === 'AbortError' ? false : openFilePicker(input);
    }
    picked = { handle, file };
    const transfer = new DataTransfer();
    transfer.items.add(file);
    input.files = transfer.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  }

  function download(blob, fileName) {
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = fileName;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function explainCopy(fileName) {
    window.OfficeStorage?.confirmAction?.({
      title: 'Перевірте завантаження копії',
      message: `Не вдалося записати зміни у вибраний файл. Розпочато завантаження копії «${fileName}». Перевірте її в завантаженнях браузера. Наступного разу виберіть місце збереження ще раз.`,
      confirmText: 'Зрозуміло',
      cancelText: '',
      danger: false
    });
  }

  async function writeTo(handle, blob) {
    const stream = await handle.createWritable();
    try {
      await stream.write(blob);
      await stream.close();
    } catch (error) {
      // Без close() вміст старого файла лишається цілим.
      await stream.abort?.().catch(() => undefined);
      throw error;
    }
  }

  // Повертає 'file', 'download' або 'cancelled'. create() викликається вже після вибору місця, тож
  // у файл потрапляє останній вміст; rename(назва) — якщо учень дав файлу іншу назву.
  // sameExtension: не писати в прив'язаний файл іншого формату; remember: false — разова копія.
  async function saveFile(options) {
    const outcome = await writeFile(options);
    leaveAfterSave(outcome);
    return outcome;
  }

  async function writeFile({ name, extension, mime, description = '', create, rename, saveAs = false, sameExtension = false, remember = true }) {
    if (picking) return 'cancelled';
    const target = place;
    const suffix = `.${extension}`;
    const suggested = String(name || 'документ').replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'документ';
    const known = target.handle && (!sameExtension || target.handle.name.toLowerCase().endsWith(suffix)) ? target.handle : null;
    let handle = saveAs ? null : known;
    let refused = false;

    if (!handle && typeof window.showSaveFilePicker === 'function') {
      picking = true;
      try {
        handle = await window.showSaveFilePicker({
          id: pickerId,
          suggestedName: suggested + suffix,
          types: [{ description, accept: { [mime.split(';')[0]]: [suffix] } }]
        });
      } catch (error) {
        if (error?.name === 'AbortError') return 'cancelled';
      } finally {
        picking = false;
      }
      const chosen = handle?.name.toLowerCase().endsWith(suffix) ? handle.name.slice(0, -suffix.length) : handle?.name.replace(/\.[^.]+$/, '');
      if (chosen && chosen !== suggested) rename?.(chosen);
    }

    if (handle) {
      try {
        const mode = { mode: 'readwrite' };
        const granted = await handle.queryPermission(mode) === 'granted' || await handle.requestPermission(mode) === 'granted';
        if (!granted) refused = true;
      } catch {
        refused = true;
      }
    }

    const job = writing.then(async () => {
      const blob = await create();
      if (handle && !refused) {
        try {
          await writeTo(handle, blob);
          if (remember) target.handle = handle;
          return 'file';
        } catch (error) {
          console.warn('Не вдалося записати файл.', error);
          refused = true;
        }
      }
      if (refused && target.handle === handle) target.handle = null;
      download(blob, suggested + suffix);
      if (refused) explainCopy(suggested + suffix);
      return 'download';
    });
    writing = job.catch(() => undefined);
    const outcome = await job;
    target.outcome = outcome;
    if (target === place && !hasUnsavedChanges?.()) window.OfficeUI?.setSaveState(false, { saved: true });
    return outcome;
  }

  // Одне попередження перед закриттям вкладки для всіх редакторів. Чернетка в браузері лишається,
  // але файл учень ще не зберіг. «Завершити роботу» й «Оновити» вимикають його в office-storage.js.
  function warnUnsaved(check) { hasUnsavedChanges = check; }

  // Вихід стрілкою в шапці: власне вікно з назвами дій. Закриття вкладки й кнопки самого браузера
  // сторінка перехопити не може, там лишається його стандартне вікно.
  let leaving = false;
  let leaveTo = '';

  function leave(url) {
    leaving = true;
    window.location.href = url;
    // Якщо перехід не відбувся, попередження про незбережене має діяти далі.
    setTimeout(() => { leaving = false; }, 5000);
  }

  async function askBeforeLeaving(url) {
    const answer = await window.OfficeStorage.confirmAction({
      title: 'Зберегти документ перед виходом?',
      message: 'Останніх змін ще немає у файлі. Збережіть файл перед виходом. Чернетка в браузері може зникнути.',
      confirmText: 'Зберегти й вийти',
      extraText: 'Вийти без збереження',
      cancelText: 'Залишитися',
      danger: false
    });
    if (answer === 'extra') leave(url);
    if (answer === true) {
      leaveTo = url;
      runCommand('save');
    }
  }

  // Виходимо, лише коли редактор сам визнав документ збереженим. Скасований вибір файла — лишаємось.
  function leaveAfterSave(outcome) {
    const url = leaveTo;
    leaveTo = '';
    if (!url || outcome === 'cancelled') return;
    const started = Date.now();
    // Завантаженню копії даємо розпочатися, перш ніж покинути сторінку.
    const pause = outcome === 'download' ? 1200 : 0;
    const check = () => {
      const waited = Date.now() - started;
      if (waited >= pause && !hasUnsavedChanges?.()) leave(url);
      else if (waited < 3000) setTimeout(check, 50);
    };
    check();
  }

  document.addEventListener('click', event => {
    const link = event.target.closest?.('.back-link');
    if (!link || event.defaultPrevented || event.button || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    if (!hasUnsavedChanges?.() || !window.OfficeStorage?.confirmAction) return;
    event.preventDefault();
    askBeforeLeaving(link.href);
  });

  // Учень повернувся до роботи, не завершивши збереження, — пізніше збереження не має закрити редактор.
  ['pointerdown', 'keydown'].forEach(type => document.addEventListener(type, event => {
    if (leaveTo && !event.target.closest?.('.modal-overlay, .modal, [role="dialog"], [role="alertdialog"]')) leaveTo = '';
  }, true));

  window.addEventListener('beforeunload', event => {
    if (leaving || !hasUnsavedChanges?.()) return;
    event.preventDefault();
    event.returnValue = '';
  });

  window.OfficeShell = {
    runCommand,
    openFilePicker,
    openFile,
    fileOpened,
    currentFile,
    useFile,
    saveFile,
    warnUnsaved,
    registerCommands,
    bootEditor,
    loadStarterFile
  };
}());
