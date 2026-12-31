(function () {
  'use strict';

  const DB_NAME = 'office_plus_drafts';
  const DB_VERSION = 1;
  const STORE_NAME = 'drafts';
  const DEFAULT_TIMEOUT_MS = 1200;
  const SCHEMA_VERSION = 1;
  // Позначка останнього явного очищення чернетки, спільна для всіх вкладок (localStorage).
  const CLEAR_MARK_PREFIX = 'office_draft_cleared_v1:';
  // Версія 2: позначка стосується всіх чернеток редактора. Версію 1 пишемо для вкладок зі старим кодом.
  const CLEAR_MARK_V2_PREFIX = 'office_draft_cleared_v2:';
  const SESSION_DOC_PREFIX = 'office_doc_v1:';
  const LEGACY_ID = 'legacy';
  const MAX_DRAFTS_PER_APP = 10;
  const STORAGE_FULL_RATIO = 0.9;
  const LIST_TIMEOUT_MS = 5000;
  const RELOAD_LOCK_WAIT_MS = 1500;
  const TOMBSTONE_KEEP_MS = 24 * 60 * 60 * 1000;
  const IDLE_HINT_DEFAULT_MS = 10 * 60 * 1000;
  const stores = new Map();
  const statuses = new Map();

  const KNOWN_DRAFTS = {
    text: { key: 'text', legacyKeys: [] },
    tables: { key: 'tables', legacyKeys: ['kom_meta', 'kom_data', 'kom_widths', 'kom_styles', 'kom_cond', 'kom_sheets', 'art_tables_workbook_name'] },
    slides: { key: 'slides', legacyKeys: ['art_slides_v1'] },
    paint: { key: 'paint', legacyKeys: ['art_malyunky_draft_v2'] },
    vector: { key: 'vector', legacyKeys: ['art_vector_draft_v1'] },
    flowcharts: { key: 'flowcharts', legacyKeys: ['flowchart-designer-2-autosave'] }
  };

  let dbPromise = null;
  // «Завершити роботу на цьому ПК» підтверджено: сторінка зараз перезавантажиться й більше нічого не зберігає.
  let sessionEnding = false;
  let reloading = false;
  // Цього разу на сторінці вже збережено роботу (для підказки спільного ПК).
  let workSavedOnPage = false;

  function clonePayload(payload) {
    if (typeof structuredClone === 'function') return structuredClone(payload);
    return JSON.parse(JSON.stringify(payload));
  }

  function withTimeout(promise, timeoutMs, operation) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`${operation}-timeout`)), timeoutMs);
      promise.then(
        value => { clearTimeout(timer); resolve(value); },
        error => { clearTimeout(timer); reject(error); }
      );
    });
  }

  function openDatabase(timeoutMs) {
    if (dbPromise) return dbPromise;
    dbPromise = withTimeout(new Promise((resolve, reject) => {
      let request;
      try {
        request = indexedDB.open(DB_NAME, DB_VERSION);
      } catch (error) {
        reject(error);
        return;
      }
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains(STORE_NAME)) {
          request.result.createObjectStore(STORE_NAME);
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error('indexeddb-open-failed'));
      request.onblocked = () => reject(new Error('indexeddb-open-blocked'));
    }), timeoutMs, 'indexeddb-open').catch(error => {
      dbPromise = null;
      throw error;
    });
    return dbPromise;
  }

  async function readIdb(key, timeoutMs) {
    const db = await openDatabase(timeoutMs);
    return withTimeout(new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const request = tx.objectStore(STORE_NAME).get(key);
      request.onsuccess = () => resolve(request.result || null);
      request.onerror = () => reject(request.error || tx.error || new Error('indexeddb-read-failed'));
      tx.onabort = () => reject(tx.error || new Error('indexeddb-read-aborted'));
    }), timeoutMs, 'indexeddb-read');
  }

  async function writeIdb(key, record, timeoutMs) {
    const db = await openDatabase(timeoutMs);
    return withTimeout(new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(record, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('indexeddb-write-failed'));
      tx.onabort = () => reject(tx.error || new Error('indexeddb-write-aborted'));
    }), timeoutMs, 'indexeddb-write');
  }

  async function runIdb(mode, timeoutMs, operation, run) {
    const db = await openDatabase(DEFAULT_TIMEOUT_MS);
    return withTimeout(new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, mode);
      const read = run(tx.objectStore(STORE_NAME));
      tx.oncomplete = () => resolve(read?.());
      tx.onerror = () => reject(tx.error || new Error(`${operation}-failed`));
      tx.onabort = () => reject(tx.error || new Error(`${operation}-aborted`));
    }), timeoutMs, operation);
  }

  const deleteIdb = (key, timeoutMs) => runIdb('readwrite', timeoutMs, 'indexeddb-delete', store => { store.delete(key); });
  const clearIdb = timeoutMs => runIdb('readwrite', timeoutMs, 'indexeddb-clear', store => { store.clear(); });

  // Пари [ключ, запис]: стара спільна чернетка редактора й усі «редактор:docId» («;» — знак одразу після «:»).
  const listIdb = (key, timeoutMs) => runIdb('readonly', timeoutMs, 'indexeddb-list', store => {
    const range = IDBKeyRange.bound(`${key}:`, `${key};`);
    const legacy = store.get(key);
    const names = store.getAllKeys(range);
    const values = store.getAll(range);
    return () => [[key, legacy.result], ...names.result.map((name, index) => [name, values.result[index]])];
  });

  function normalizeRecord(value, decodeLegacy) {
    if (!value || typeof value !== 'object') return null;
    if (value.schemaVersion === SCHEMA_VERSION && Number.isFinite(value.revision) && 'payload' in value) {
      return value;
    }
    if (typeof decodeLegacy === 'function') {
      const decoded = decodeLegacy(value);
      if (decoded) return normalizeRecord(decoded);
    }
    if ('payload' in value && (typeof value.savedAt === 'number' || typeof value.savedAt === 'string')) {
      const savedAt = Number.isFinite(Number(value.savedAt)) ? Number(value.savedAt) : Date.parse(value.savedAt) || 0;
      return { schemaVersion: SCHEMA_VERSION, savedAt, revision: savedAt * 1000, payload: value.payload };
    }
    return { schemaVersion: SCHEMA_VERSION, savedAt: 0, revision: 0, payload: value };
  }

  function chooseNewerRecord(records) {
    return records.filter(Boolean).reduce((chosen, candidate) => {
      if (!chosen) return candidate;
      if (candidate.revision !== chosen.revision) return candidate.revision > chosen.revision ? candidate : chosen;
      if (candidate.savedAt !== chosen.savedAt) return candidate.savedAt > chosen.savedAt ? candidate : chosen;
      if (candidate.payload === null) return candidate;
      return chosen;
    }, null);
  }

  function localRead(key, decodeLegacy) {
    const raw = localStorage.getItem(key);
    return raw ? normalizeRecord(JSON.parse(raw), decodeLegacy) : null;
  }

  function localWrite(key, record) {
    localStorage.setItem(key, JSON.stringify(record));
  }

  function localRemove(keys) {
    keys.forEach(key => localStorage.removeItem(key));
  }

  function readClearMark(key) {
    try {
      return localStorage.getItem(CLEAR_MARK_V2_PREFIX + key);
    } catch {
      return null;
    }
  }

  function writeClearMark(key, value) {
    try {
      localStorage.setItem(CLEAR_MARK_V2_PREFIX + key, value);
      localStorage.setItem(CLEAR_MARK_PREFIX + key, value);
      return true;
    } catch {
      // Без localStorage захист від застарілих вкладок недоступний, але саме очищення триває.
      return false;
    }
  }

  function dispatchError(app, operation, error) {
    const message = error?.message || String(error || 'unknown-storage-error');
    window.dispatchEvent(new CustomEvent('office:storage-error', {
      detail: { app, operation, message }
    }));
  }

  function updateStatus(app, state, message = '') {
    const status = { app, state, message, updatedAt: Date.now() };
    statuses.set(app, status);
    window.dispatchEvent(new CustomEvent('office:storage-status', { detail: status }));
    return status;
  }

  function makeRecord(revision, payload) {
    return {
      schemaVersion: SCHEMA_VERSION,
      savedAt: Date.now(),
      revision,
      payload
    };
  }

  function sessionGet(key) {
    try { return sessionStorage.getItem(SESSION_DOC_PREFIX + key); } catch { return null; }
  }

  function sessionSet(key, id) {
    try {
      if (id) sessionStorage.setItem(SESSION_DOC_PREFIX + key, id);
      else sessionStorage.removeItem(SESSION_DOC_PREFIX + key);
    } catch {
      // Без sessionStorage оновлена сторінка запропонує вибрати чернетку, як нова вкладка.
    }
  }

  function createDocId() {
    const bytes = crypto.getRandomValues(new Uint8Array(12));
    return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
  }

  const localPrefix = key => `office_draft_${key}_v2:`;
  const draftKey = (key, id) => (id === LEGACY_ID ? key : `${key}:${id}`);
  const lockName = (key, id) => `office-draft:${key}:${id}`;

  function localKeys(prefix) {
    try {
      return Object.keys(localStorage).filter(name => name.startsWith(prefix));
    } catch {
      return [];
    }
  }

  // Чернетку пише лише вкладка, яка тримає її замок. Замок зникає разом зі сторінкою, тож після
  // збою браузера він не лишається. Повертає функцію звільнення або null, якщо замок зайнято.
  // Поза HTTPS і localhost замків немає: там вкладки розрізняє лише sessionStorage.
  async function acquireLock(name, waitMs = 0) {
    if (!navigator.locks?.request) return () => {};
    const attempt = options => new Promise(resolve => {
      navigator.locks.request(name, options, lock => {
        if (!lock) {
          resolve(null);
          return undefined;
        }
        return new Promise(release => resolve(release));
      }).catch(() => resolve(null));
    });
    const release = await attempt({ ifAvailable: true });
    if (release || !waitMs) return release;
    // Під час оновлення сторінки попередня ще мить тримає замок.
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), waitMs);
    const late = await attempt({ signal: controller.signal });
    clearTimeout(timer);
    return late;
  }

  async function heldLocks() {
    try {
      return new Set(((await navigator.locks.query()).held || []).map(lock => lock.name));
    } catch {
      return new Set();
    }
  }

  let persistenceAsked = false;
  function askForPersistence() {
    if (persistenceAsked) return;
    persistenceAsked = true;
    Promise.resolve(navigator.storage?.persist?.()).catch(() => {});
  }

  async function storageNearlyFull() {
    try {
      const { usage, quota } = await navigator.storage.estimate();
      return quota > 0 && usage / quota > STORAGE_FULL_RATIO;
    } catch {
      return false;
    }
  }

  // Кожен документ має власну чернетку з ключем «редактор:docId». docId живе у sessionStorage:
  // оновлена сторінка продовжує той самий документ, а нова вкладка питає, що відкрити.
  // config: decodeLegacy, readLegacy — чернетки попередніх версій; describe(payload) — назва;
  // isEmpty(payload) — порожній документ не зберігаємо; choose(drafts) — вибір без вікна (тести).
  function createDraftStore(config = {}) {
    const app = String(config.app || '').trim();
    const key = String(config.key || app).trim();
    if (!app || !key) throw new TypeError('OfficeStorage.createDraftStore requires app and key.');
    const registryKey = `${app}:${key}`;
    if (stores.has(registryKey)) return stores.get(registryKey).api;

    const timeoutMs = Math.max(1000, Math.min(1500, Number(config.timeoutMs) || DEFAULT_TIMEOUT_MS));
    const legacyKeys = Array.from(new Set([
      ...(KNOWN_DRAFTS[key]?.legacyKeys || []), ...(config.legacyKeys || []), config.fallbackKey, `office_draft_${key}_v1`
    ].filter(Boolean)));
    let operationQueue = Promise.resolve();
    let revision = 0;
    let degraded = false;
    let idbUsable = true;
    // Спільний ПК: якщо після відкриття сторінки чернетки очистили в іншій вкладці, ця сторінка
    // більше не зберігає. Інакше збереження при закритті повернуло б роботу попереднього учня.
    let knownClearMark = readClearMark(key);
    let savedByThisPage = false;
    let docId = '';
    let releaseLock = null;
    let hasRecord = false;
    // Поки триває вибір чернетки, на екрані порожній документ: його збереження затерло б вибрану.
    let loading = false;
    let pendingPayload;

    function enqueue(operation) {
      const result = operationQueue.then(operation, operation);
      operationQueue = result.catch(() => {});
      return result;
    }

    function nextRevision() {
      // Не менше за позначку очищення: інакше після переведення годинника назад нова робота вважалася б видаленою.
      revision = Math.max(revision + 1, (Number(readClearMark(key)) || 0) + 1, (Date.now() * 1000) + Math.floor(Math.random() * 1000));
      return revision;
    }

    function markDegraded(operation, error) {
      idbUsable = false;
      degraded = true;
      dispatchError(app, operation, error);
    }

    function titleOf(payload) {
      try {
        return String(config.describe?.(payload) || '').trim().slice(0, 80) || 'Без назви';
      } catch {
        return 'Без назви';
      }
    }

    // Запис, зроблений до останнього «Завершити роботу», вважаємо видаленим, навіть якщо прибрати його не вдалося.
    function alive(record) {
      return !!record && record.payload !== null && record.revision > Number(readClearMark(key) || -1);
    }

    function useDocument(id, release) {
      releaseLock?.();
      docId = id;
      releaseLock = release;
      hasRecord = false;
      sessionSet(key, id);
    }

    async function useNewDocument() {
      const id = createDocId();
      useDocument(id, await acquireLock(lockName(key, id)));
    }

    // Чернетки версій до 1.3: одна на редактор, в IndexedDB або в localStorage.
    function readLegacyLocal() {
      const records = [];
      const read = operation => {
        try {
          records.push(operation());
        } catch (error) {
          dispatchError(app, 'load', error);
        }
      };
      if (typeof config.readLegacy === 'function') {
        read(() => normalizeRecord(config.readLegacy(), config.decodeLegacy));
        read(() => localRead(`office_draft_${key}_v1`, config.decodeLegacy));
      } else legacyKeys.forEach(legacyKey => read(() => localRead(legacyKey, config.decodeLegacy)));
      return records;
    }

    async function readRecord(id) {
      const records = [];
      if (idbUsable) {
        try {
          records.push(normalizeRecord(await readIdb(draftKey(key, id), timeoutMs), config.decodeLegacy));
        } catch (error) {
          markDegraded('load', error);
        }
      }
      if (id === LEGACY_ID) records.push(...readLegacyLocal());
      else {
        try {
          records.push(localRead(localPrefix(key) + id));
        } catch (error) {
          dispatchError(app, 'load', error);
        }
      }
      return chooseNewerRecord(records);
    }

    // Записує чернетку в IndexedDB, а якщо воно недоступне — у localStorage.
    async function writeRecord(id, record, operation) {
      if (idbUsable) {
        try {
          await writeIdb(draftKey(key, id), record, timeoutMs);
          localRemove([localPrefix(key) + id]);
          degraded = false;
          return;
        } catch (error) {
          markDegraded(operation, error);
        }
      }
      try {
        localWrite(localPrefix(key) + id, record);
      } catch (error) {
        dispatchError(app, `${operation}-fallback`, error);
        throw error;
      }
    }

    async function removeRecord(id) {
      if (idbUsable) {
        try {
          await deleteIdb(draftKey(key, id), timeoutMs);
        } catch (error) {
          markDegraded('clear', error);
          return;
        }
      }
      try {
        localRemove(id === LEGACY_ID ? legacyKeys : [localPrefix(key) + id]);
      } catch (error) {
        dispatchError(app, 'clear', error);
      }
    }

    // Усі чернетки редактора, не відкриті в інших вкладках, від найновішої.
    async function availableDrafts() {
      const found = new Map();
      const add = (id, record) => found.set(id, chooseNewerRecord([found.get(id), record]));
      if (idbUsable) {
        try {
          (await listIdb(key, LIST_TIMEOUT_MS)).forEach(([name, value]) => {
            add(name === key ? LEGACY_ID : name.slice(key.length + 1), normalizeRecord(value, config.decodeLegacy));
          });
        } catch (error) {
          markDegraded('load', error);
        }
      }
      localKeys(localPrefix(key)).forEach(name => {
        try {
          add(name.slice(localPrefix(key).length), localRead(name));
        } catch (error) {
          dispatchError(app, 'load', error);
        }
      });
      readLegacyLocal().filter(Boolean).forEach(record => add(LEGACY_ID, record));

      const held = await heldLocks();
      const drafts = [];
      for (const [id, record] of found) {
        if (!record || held.has(lockName(key, id))) continue;
        if (!alive(record)) {
          // Свіжу позначку видалення лишаємо: її ще може потребувати інша вкладка.
          if (record.savedAt < Date.now() - TOMBSTONE_KEEP_MS) await removeRecord(id);
          continue;
        }
        if (config.isEmpty?.(record.payload)) continue;
        drafts.push({ id, record, title: record.title || titleOf(record.payload), savedAt: record.savedAt });
      }
      return drafts.sort((a, b) => b.savedAt - a.savedAt || b.record.revision - a.record.revision);
    }

    // Місце для нової чернетки: найстаріші видаляємо лише після згоди.
    async function makeRoom(drafts) {
      const surplus = drafts.length - (MAX_DRAFTS_PER_APP - 1);
      const count = surplus > 0 ? surplus : (await storageNearlyFull() ? 1 : 0);
      if (!count) return true;
      const oldest = drafts.slice(-count);
      const names = oldest.map(draft => `«${draft.title}» (${formatSavedAt(draft.savedAt)})`).join(', ');
      const agreed = await showConfirmation({
        title: 'Забагато збережених чернеток',
        message: `Щоб почати новий документ, треба видалити найстаріші чернетки: ${names}. Якщо вони потрібні, спершу відкрийте їх і завантажте файлом.`,
        confirmText: 'Видалити й почати',
        cancelText: 'Назад',
        own: true
      });
      if (!agreed) return false;
      for (const draft of oldest) await removeRecord(draft.id);
      return true;
    }

    async function chooseDraft(drafts) {
      if (!drafts.length) return null;
      if (typeof config.choose === 'function') return config.choose(drafts.map(({ id, title, savedAt }) => ({ id, title, savedAt })));
      for (;;) {
        const id = await showDraftChooser(drafts);
        if (id || await makeRoom(drafts)) return id;
      }
    }

    // Продовжує чернетку під її id. Якщо її тим часом відкрила інша вкладка — працюємо з копією.
    async function adopt(id, waitMs = 0) {
      const release = await acquireLock(lockName(key, id), waitMs);
      const record = await readRecord(id);
      if (release && id !== LEGACY_ID) {
        useDocument(id, release);
        hasRecord = alive(record);
        revision = Math.max(revision, Number(record?.revision) || 0);
      } else {
        await useNewDocument();
        if (alive(record)) {
          const copy = { ...record, revision: nextRevision() };
          await writeRecord(docId, copy, 'migrate');
          hasRecord = true;
          if (release) await removeRecord(id);
        }
        release?.();
      }
      return alive(record) ? record.payload : null;
    }

    async function resolveDocument() {
      const remembered = sessionGet(key);
      const navigation = performance.getEntriesByType('navigation')[0]?.type;
      if (remembered && navigation && navigation !== 'navigate') return adopt(remembered, RELOAD_LOCK_WAIT_MS);
      const chosen = await chooseDraft(await availableDrafts());
      if (chosen) return adopt(chosen);
      await useNewDocument();
      return null;
    }

    function reportDraft() {
      updateStatus(app, degraded ? 'error' : 'saved', hasRecord ? '' : 'empty');
    }

    function load() {
      return enqueue(async () => {
        // Сторінка, яка ще нічого не зберегла, бачить уже очищений стан і може працювати далі.
        if (!savedByThisPage) knownClearMark = readClearMark(key);
        let payload = null;
        if (docId) {
          const record = await readRecord(docId);
          payload = alive(record) ? record.payload : null;
        } else {
          loading = true;
          pendingPayload = undefined;
          try {
            payload = await resolveDocument();
          } finally {
            loading = false;
          }
          const pending = pendingPayload;
          pendingPayload = undefined;
          if (payload === null && pending !== undefined) save(pending).catch(() => {});
        }
        reportDraft();
        return payload === null ? null : clonePayload(payload);
      });
    }

    function markSaved() {
      savedByThisPage = true;
      hasRecord = true;
      if (app === document.body?.dataset.officeService) workSavedOnPage = true;
      askForPersistence();
    }

    function save(payload) {
      if (sessionEnding) return Promise.resolve(null);
      const snapshot = clonePayload(payload);
      if (loading) {
        pendingPayload = snapshot;
        return Promise.resolve(null);
      }
      if (statuses.get(app)?.state !== 'error') updateStatus(app, 'saving');
      return enqueue(async () => {
        if (sessionEnding) return null;
        if (readClearMark(key) !== knownClearMark) {
          updateStatus(app, 'error', 'draft-cleared-in-another-tab');
          return null;
        }
        if (!docId) await useNewDocument();
        if (config.isEmpty?.(snapshot)) {
          if (hasRecord) await buryRecord();
          reportDraft();
          return null;
        }
        const record = { ...makeRecord(nextRevision(), snapshot), title: titleOf(snapshot) };
        try {
          await writeRecord(docId, record, 'save');
        } catch (error) {
          updateStatus(app, 'error', error.message);
          throw error;
        }
        markSaved();
        reportDraft();
        return record;
      });
    }

    // Позначка видалення переважає старішу копію, якщо одне зі сховищ було недоступне.
    async function buryRecord() {
      const tombstone = makeRecord(nextRevision(), null);
      await writeRecord(docId, tombstone, 'clear');
      hasRecord = false;
    }

    // Очищає чернетку лише цього документа.
    function clear() {
      updateStatus(app, 'saving');
      return enqueue(async () => {
        try {
          if (!docId) await useNewDocument();
          await buryRecord();
        } catch {
          updateStatus(app, 'error', 'draft-clear-failed');
          return false;
        }
        reportDraft();
        return true;
      });
    }

    // Редактор уже має інший документ і не показує вибрану чернетку: вона лишається як була,
    // а робота на екрані отримує власну.
    function startNew() {
      return enqueue(async () => {
        await useNewDocument();
        reportDraft();
      });
    }

    function flush() {
      return operationQueue;
    }

    function getStatus() {
      return statuses.get(app) || { app, state: 'saved', message: '', updatedAt: 0 };
    }

    function list() {
      return enqueue(async () => (await availableDrafts()).map(({ id, title, savedAt }) => ({ id, title, savedAt })));
    }

    const api = { load, save, clear, flush, getStatus, startNew, list };
    stores.set(registryKey, {
      api,
      acceptClear() {
        knownClearMark = readClearMark(key);
        hasRecord = false;
      }
    });
    if (!statuses.has(app)) reportDraft();
    return api;
  }

  // Прибирає всі чернетки всіх редакторів. Позначка очищення ховає й ті, які видалити не вдалося,
  // та не дає вкладкам, відкритим раніше, записати роботу знову.
  async function clearAllKnownDrafts() {
    const mark = String(Date.now() * 1000 + 999);
    let marked = true;
    Object.entries(KNOWN_DRAFTS).forEach(([app, { key, legacyKeys }]) => {
      marked = writeClearMark(key, mark) && marked;
      try {
        localRemove([...localKeys(localPrefix(key)), ...legacyKeys, `office_draft_${key}_v1`]);
      } catch (error) {
        dispatchError(app, 'clear', error);
      }
      sessionSet(key, '');
    });
    stores.forEach(store => store.acceptClear());
    try {
      await clearIdb(LIST_TIMEOUT_MS);
    } catch (error) {
      dispatchError(document.body?.dataset.officeService || 'landing', 'clear', error);
      return marked;
    }
    return true;
  }

  function getDraftStatus(app) {
    if (app) return statuses.get(app) || null;
    return Object.fromEntries(statuses.entries());
  }

  function actionIcon(name) {
    const icon = document.createElement('i');
    icon.className = 'oi oi-' + name;
    icon.setAttribute('aria-hidden', 'true');
    return icon;
  }

  function storageStatusLabel({ state, message }) {
    if (state === 'saving') return 'Зберігаємо чернетку…';
    if (state === 'error') return 'Чернетка недоступна. Збережіть файл.';
    return message === 'empty' ? '' : 'Чернетка в браузері';
  }

  function renderStorageStatus(status) {
    const statusbar = document.querySelector('.office-statusbar');
    if (!statusbar || !status?.app || status.app !== document.body?.dataset.officeService) return;
    let badge = statusbar.querySelector('[data-office-storage-status]');
    if (!badge) {
      badge = document.createElement('span');
      badge.className = 'office-storage-status';
      badge.dataset.officeStorageStatus = '';
      badge.setAttribute('aria-live', 'polite');
      statusbar.appendChild(badge);
    }
    badge.dataset.state = status.state;
    badge.textContent = storageStatusLabel(status);
  }

  function formatSavedAt(savedAt) {
    if (!savedAt) return 'час невідомий';
    const date = new Date(savedAt);
    const time = date.toLocaleTimeString('uk-UA', { hour: '2-digit', minute: '2-digit' });
    const today = date.toDateString() === new Date().toDateString();
    return `${today ? 'сьогодні' : date.toLocaleDateString('uk-UA', { day: 'numeric', month: 'long' })} о ${time}`;
  }

  // Вікно, яке не можна закрити без відповіді: спільні вікна OfficeUI закриваються Escape чи клацанням
  // повз, і редактор так і чекав би вибору, нічого не зберігаючи. Решта сторінки на цей час недоступна.
  function openBlockingDialog(modal, onEscape) {
    const behind = Array.from(document.body.children).filter(node => !node.inert);
    behind.forEach(node => { node.inert = true; });
    modal.classList.add('active');
    document.body.appendChild(modal);
    const onKey = event => {
      event.stopPropagation();
      if (event.key === 'Escape') {
        event.preventDefault();
        onEscape();
      } else if ((event.ctrlKey || event.metaKey) && !event.altKey) event.preventDefault();
    };
    window.addEventListener('keydown', onKey, { capture: true });
    modal.querySelector('button')?.focus();
    return () => {
      window.removeEventListener('keydown', onKey, { capture: true });
      behind.forEach(node => { node.inert = false; });
      modal.remove();
    };
  }

  // Повертає id вибраної чернетки або null для нового документа.
  function showDraftChooser(drafts) {
    return new Promise(resolve => {
      const modal = document.createElement('div');
      modal.className = 'office-storage-confirm office-draft-chooser';
      const panel = document.createElement('section');
      panel.className = 'office-storage-dialog';
      panel.setAttribute('role', 'dialog');
      panel.setAttribute('aria-modal', 'true');
      panel.setAttribute('aria-labelledby', 'officeDraftChooserTitle');
      const heading = document.createElement('h2');
      heading.id = 'officeDraftChooserTitle';
      heading.textContent = 'Продовжити роботу?';
      const body = document.createElement('p');
      body.textContent = 'На цьому комп’ютері є збережені чернетки. Якщо вони не ваші, почніть новий документ.';
      const list = document.createElement('div');
      list.className = 'office-draft-list';
      let close = () => {};
      const finish = id => {
        close();
        resolve(id);
      };
      drafts.forEach(draft => {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'office-draft-item';
        button.dataset.draftId = draft.id;
        const name = document.createElement('strong');
        name.textContent = `Продовжити «${draft.title}»`;
        const time = document.createElement('span');
        time.textContent = `збережено: ${formatSavedAt(draft.savedAt)}`;
        name.prepend(actionIcon('folder-open'));
        button.append(name, time);
        button.addEventListener('click', () => finish(draft.id));
        list.appendChild(button);
      });
      const actions = document.createElement('div');
      actions.className = 'office-storage-actions';
      const create = document.createElement('button');
      create.type = 'button';
      create.className = 'office-button';
      create.dataset.draftNew = '';
      create.textContent = 'Новий документ';
      create.prepend(actionIcon('file-plus'));
      create.addEventListener('click', () => finish(null));
      actions.appendChild(create);
      panel.append(heading, body, list, actions);
      modal.appendChild(panel);
      close = openBlockingDialog(modal, () => finish(null));
    });
  }

  // Повертає true / false; з extraText — ще й 'extra' (третя дія), з input — введений рядок замість true.
  function showConfirmation({ title, message, confirmText, cancelText = 'Скасувати', extraText = '', input = null, danger = true, own = false }) {
    return new Promise(resolve => {
      const modal = document.createElement('div');
      modal.className = 'modal-overlay office-storage-confirm';
      modal.setAttribute('aria-hidden', 'true');

      const panel = document.createElement('section');
      panel.className = 'modal-box office-storage-dialog';
      panel.setAttribute('role', 'alertdialog');
      panel.setAttribute('aria-modal', 'true');

      const heading = document.createElement('h2');
      heading.textContent = title;
      const body = document.createElement('p');
      body.textContent = message;
      const actions = document.createElement('div');
      actions.className = 'office-storage-actions';
      const cancel = document.createElement('button');
      cancel.type = 'button';
      cancel.className = 'office-button';
      cancel.textContent = cancelText;
      const confirm = document.createElement('button');
      confirm.type = 'button';
      confirm.className = danger ? 'office-button office-storage-danger' : 'office-button office-storage-primary';
      confirm.textContent = confirmText;
      const extra = document.createElement('button');
      extra.type = 'button';
      extra.className = 'office-button office-storage-extra';
      extra.textContent = extraText;
      cancel.prepend(actionIcon('x'));
      confirm.prepend(actionIcon(danger ? 'trash-2' : 'check'));
      extra.prepend(actionIcon('file-down'));
      actions.append(...(cancelText ? [cancel] : []), ...(extraText ? [extra] : []), confirm);
      const field = input === null ? null : document.createElement('input');
      if (field) {
        field.type = 'text';
        field.className = 'office-storage-input';
        field.value = input;
        field.maxLength = 80;
        field.setAttribute('aria-label', title);
      }
      panel.append(heading, body, ...(field ? [field] : []), actions);
      modal.appendChild(panel);
      document.body.appendChild(modal);

      let closeOwn = null;
      let settled = false;
      const finish = value => {
        if (settled) return;
        settled = true;
        if (closeOwn) closeOwn();
        else {
          window.OfficeUI?.closeModal?.(modal);
          modal.remove();
        }
        resolve(value);
      };
      cancel.addEventListener('click', () => finish(false));
      extra.addEventListener('click', () => finish('extra'));
      confirm.addEventListener('click', () => finish(field ? field.value : true));
      field?.addEventListener('keydown', event => {
        if (event.key !== 'Enter') return;
        event.preventDefault();
        finish(field.value);
      });
      modal.addEventListener('click', event => {
        if (event.target === modal) finish(false);
      });
      modal.addEventListener('keydown', event => {
        if (event.key === 'Escape') finish(false);
      });

      if (own) {
        modal.classList.remove('modal-overlay');
        modal.removeAttribute('aria-hidden');
        closeOwn = openBlockingDialog(modal, () => finish(false));
        return;
      }

      window.OfficeUI?.closeMenus?.();
      if (window.OfficeUI?.openModal) window.OfficeUI.openModal(modal, { focus: true });
      else {
        modal.classList.add('active');
        modal.setAttribute('aria-hidden', 'false');
        confirm.focus();
      }
      if (field) requestAnimationFrame(() => { field.focus(); field.select(); });
    });
  }

  // Чи всі чернетки цієї сторінки записано: після цього її можна перезавантажити без втрат.
  async function flushAll() {
    await Promise.all([...stores.values()].map(store => store.api.flush()));
    return [...statuses.values()].every(status => status.state === 'saved');
  }

  // Перезавантаження після flushAll(): питання «Покинути сайт?» тут зайве.
  function reloadPage() {
    reloading = true;
    window.location.reload();
  }

  async function endCurrentSession() {
    const app = document.body?.dataset.officeService;
    if (!KNOWN_DRAFTS[app]) return;
    const confirmed = await showConfirmation({
      title: 'Завершити роботу на цьому ПК?',
      message: 'Спочатку завантажте потрібний файл. Після завершення буде видалено всі чернетки всіх редакторів на цьому комп’ютері, і наступний учень їх не побачить. Документи в інших вкладках редакторів теж більше не зберігатимуться.',
      confirmText: 'Завершити роботу'
    });
    if (!confirmed) return;
    // Відтепер сторінка нічого не зберігає: ні відкладене автозбереження, ні збереження редактора
    // під час перезавантаження не мають записати документ поверх очищеної чернетки.
    sessionEnding = true;
    const cleared = await clearAllKnownDrafts();
    if (cleared) window.location.reload();
    else sessionEnding = false;
  }

  // Після підтвердженого завершення сеансу обробники редакторів на pagehide, beforeunload і
  // visibilitychange не мають ні зберегти чернетку знову, ні питати «Покинути сайт?».
  // office-storage.js підключається раніше за редактори, а capture-слухач на цілі спрацьовує першим.
  function stopWhenSessionEnds(event) {
    if (sessionEnding) event.stopImmediatePropagation();
  }
  window.addEventListener('pagehide', stopWhenSessionEnds, { capture: true });
  window.addEventListener('beforeunload', stopWhenSessionEnds, { capture: true });
  document.addEventListener('visibilitychange', stopWhenSessionEnds, { capture: true });
  window.addEventListener('beforeunload', event => {
    if (reloading) event.stopImmediatePropagation();
  }, { capture: true });

  async function clearAllDraftsFromLanding(trigger) {
    const first = await showConfirmation({
      title: 'Очистити всі локальні чернетки?',
      message: 'Переконайтеся, що потрібні документи завантажено як файли. Ця дія очистить чернетки всіх шести редакторів на цьому пристрої.',
      confirmText: 'Продовжити'
    });
    if (!first) return;
    const second = await showConfirmation({
      title: 'Підтвердьте очищення',
      message: 'Відновити очищені локальні чернетки буде неможливо. Офлайн-кеш застосунку залишиться на пристрої.',
      confirmText: 'Очистити всі чернетки'
    });
    if (!second) return;
    const cleared = await clearAllKnownDrafts();
    const result = document.querySelector('[data-office-clear-drafts-result]');
    if (result) result.textContent = cleared ? 'Усі локальні чернетки очищено.' : 'Не всі чернетки вдалося очистити.';
    trigger?.focus();
  }

  function idleHintDelay() {
    const fromUrl = Number(new URLSearchParams(window.location.search).get('office-idle-hint-ms'));
    return Number.isFinite(fromUrl) && fromUrl > 0 ? fromUrl : IDLE_HINT_DEFAULT_MS;
  }

  // Рідкісна підказка спільного ПК: коли на видимій сторінці редактора вже збережено роботу, а потім
  // довго нічого не відбувається, нагадати завантажити файл і завершити сеанс. Один раз за відкриття
  // сторінки, без модального вікна, без перехоплення фокусу й без будь-якого видалення.
  // ?office-idle-hint-ms= скорочує очікування для тестів.
  function bindIdleHint() {
    if (!KNOWN_DRAFTS[document.body?.dataset.officeService]) return;
    const delay = idleHintDelay();
    let timer = 0;
    let shown = false;

    function showIdleHint() {
      if (shown || sessionEnding || document.visibilityState !== 'visible') return;
      if (!workSavedOnPage) {
        arm();
        return;
      }
      shown = true;
      const hint = document.createElement('div');
      hint.className = 'office-session-hint';
      hint.setAttribute('role', 'status');
      const text = document.createElement('span');
      text.textContent = 'Закінчили роботу? Завантажте файл, а потім виберіть «Файл → Завершити роботу на цьому ПК».';
      const dismiss = document.createElement('button');
      dismiss.type = 'button';
      dismiss.className = 'office-button';
      dismiss.textContent = 'Зрозуміло';
      dismiss.prepend(actionIcon('check'));
      dismiss.addEventListener('click', () => hint.remove());
      hint.append(text, dismiss);
      document.body.appendChild(hint);
    }

    function arm() {
      clearTimeout(timer);
      if (shown || document.visibilityState !== 'visible') return;
      timer = setTimeout(showIdleHint, delay);
    }

    ['pointerdown', 'keydown', 'wheel', 'touchstart', 'input'].forEach(type => {
      document.addEventListener(type, arm, { capture: true, passive: true });
    });
    document.addEventListener('visibilitychange', arm);
    arm();
  }

  function bindStorageUi() {
    const app = document.body?.dataset.officeService;
    const status = app ? statuses.get(app) : null;
    if (status) renderStorageStatus(status);
    document.addEventListener('click', event => {
      const endSession = event.target.closest('[data-office-end-session]');
      if (endSession) {
        event.preventDefault();
        endCurrentSession();
        return;
      }
      const clearAll = event.target.closest('[data-office-clear-drafts]');
      if (clearAll) {
        event.preventDefault();
        clearAllDraftsFromLanding(clearAll);
      }
    });
    bindIdleHint();
  }

  window.addEventListener('office:storage-status', event => renderStorageStatus(event.detail));
  window.addEventListener('office:storage-error', event => {
    const detail = event.detail || {};
    if (!detail.app) return;
    if (statuses.get(detail.app)?.state !== 'error') {
      updateStatus(detail.app, 'error', detail.message || 'storage-error');
    }
  });
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bindStorageUi, { once: true });
  else bindStorageUi();

  window.OfficeStorage = {
    createDraftStore,
    clearAllKnownDrafts,
    confirmAction: showConfirmation,
    flushAll,
    getDraftStatus,
    reloadPage
  };
}());
