// Кінець версії — відбиток усіх файлів прекешу й цього файлу. Після їх зміни запустіть
// tests/update-cache-version.ps1: без нової версії учні лишилися б на старих файлах.
const CACHE_VERSION = 'office-plus-v87-638f0d6f';
const RUNTIME_CACHE = `${CACHE_VERSION}-runtime`;
const OFFLINE_STATUS_CACHE = `${CACHE_VERSION}-offline-status`;
const OFFLINE_STATUS_URL = new URL('./__offline_status__', self.registration.scope).href;
const MAX_RUNTIME_ENTRIES = 80;
const ALL_LOCAL_ASSETS = [
  './apple-touch-icon.png',
  './design-tokens.json',
  './favicon-96x96.png',
  './favicon.ico',
  './favicon.svg',
  './flowcharts/index.html',
  './flowcharts/starters/chy-braty-parasolku.json',
  './flowcharts/js/app.js',
  './flowcharts/js/autosave.js',
  './flowcharts/js/colors.js',
  './flowcharts/js/connection-selection.js',
  './flowcharts/js/connection-waypoints.js',
  './flowcharts/js/connections-dom.js',
  './flowcharts/js/core.js',
  './flowcharts/js/editor.js',
  './flowcharts/js/editor-utils.js',
  './flowcharts/js/flow-actions.js',
  './flowcharts/js/handles.js',
  './flowcharts/js/history.js',
  './flowcharts/js/keyboard-shortcuts.js',
  './flowcharts/js/menu-actions.js',
  './flowcharts/js/mindmap.js',
  './flowcharts/js/modals.js',
  './flowcharts/js/obstacle-routing.js',
  './flowcharts/js/palette-dnd.js',
  './flowcharts/js/project-io.js',
  './flowcharts/js/svg-export.js',
  './flowcharts/js/routing.js',
  './flowcharts/js/runtime.js',
  './flowcharts/js/templates.js',
  './flowcharts/js/templates-data.js',
  './flowcharts/js/validation.js',
  './flowcharts/js/walkthrough.js',
  './flowcharts/js/shape-geometry.js',
  './flowcharts/js/shape-interactions.js',
  './flowcharts/js/shape-factory.js',
  './flowcharts/js/shape-deletion.js',
  './flowcharts/js/shape-placement.js',
  './flowcharts/js/shape-selection.js',
  './flowcharts/js/shape-arrange.js',
  './flowcharts/js/mermaid.js',
  './flowcharts/js/shape-text.js',
  './flowcharts/js/status.js',
  './flowcharts/style.css',
  './flowcharts/js/title.js',
  './flowcharts/js/ui.js',
  './flowcharts/js/viewport.js',
  './index.html',
  './landing.js',
  './teacher/index.html',
  './office-storage.js',
  './office-shell.js',
  './office-ui.js',
  './office-shapes.js',
  './offline.js',
  './previews/flowcharts.webp',
  './previews/itnauka-dark.webp',
  './previews/itnauka-light.webp',
  './previews/paint.webp',
  './previews/slides.webp',
  './previews/tables.webp',
  './previews/text.webp',
  './previews/vector.webp',
  './shell-overrides.css',
  './site.webmanifest',
  './paint/index.html',
  './paint/starters/malyunok-z-fihur.malyunok.json',
  './paint/js/app.js',
  './paint/js/canvas.js',
  './paint/js/constants.js',
  './paint/js/document.js',
  './paint/js/object-interactions.js',
  './paint/js/runtime.js',
  './paint/js/state.js',
  './paint/js/storage.js',
  './paint/js/text.js',
  './paint/js/tools.js',
  './paint/js/ui.js',
  './paint/js/utils.js',
  './paint/style.css',
  './SERVICE_THEME_MAP.json',
  './slides/index.html',
  './slides/starters/moia-prezentatsiia.artslides.json',
  './slides/js/animation-dialog.js',
  './slides/js/animations.js',
  './slides/js/app.js',
  './slides/js/chart-controller.js',
  './slides/js/chart-element.js',
  './slides/js/constants.js',
  './slides/js/element-rendering.js',
  './slides/js/export.js',
  './slides/js/history.js',
  './slides/js/image-geometry.js',
  './slides/js/modal-ui.js',
  './slides/js/object-commands.js',
  './slides/js/presentation-design.js',
  './slides/js/present-tools.js',
  './slides/js/pptx-export.js',
  './slides/js/pptx-import.js',
  './slides/js/project.js',
  './slides/js/runtime.js',
  './slides/js/slide-list.js',
  './slides/js/stage-interactions.js',
  './slides/js/stage-renderer.js',
  './slides/js/text-find.js',
  './slides/js/find-dialog.js',
  './slides/js/text-list.js',
  './slides/js/text-scripts.js',
  './slides/js/table-controller.js',
  './slides/js/table-element.js',
  './slides/js/state.js',
  './slides/js/storage.js',
  './slides/js/templates.js',
  './slides/js/utils.js',
  './slides/style.css',
  './tables/index.html',
  './tables/starters/vytraty-na-poizdku.json',
  './tables/js/addressing.js',
  './tables/js/app.js',
  './tables/js/calculation.js',
  './tables/js/cell-format-ui.js',
  './tables/js/charts.js',
  './tables/js/chart-model.js',
  './tables/js/merge-model.js',
  './tables/js/layout-model.js',
  './tables/js/find.js',
  './tables/js/conditional-formatting.js',
  './tables/js/clipboard.js',
  './tables/js/column-sizing.js',
  './tables/js/core.js',
  './tables/js/filter.js',
  './tables/js/formula-engine.js',
  './tables/js/formula-functions.js',
  './tables/js/formula-help.js',
  './tables/js/formatting.js',
  './tables/js/formula-bar.js',
  './tables/js/formula-parser.js',
  './tables/js/formula-references.js',
  './tables/js/sheets.js',
  './tables/js/grid-viewport.js',
  './tables/js/grid.js',
  './tables/js/row-heights.js',
  './tables/js/model.js',
  './tables/js/number-format.js',
  './tables/js/named-ranges.js',
  './tables/js/runtime.js',
  './tables/js/selection-actions.js',
  './tables/js/sorting.js',
  './tables/js/state.js',
  './tables/js/storage.js',
  './tables/js/structure.js',
  './tables/js/ui.js',
  './tables/js/view-options.js',
  './tables/js/workbook.js',
  './tables/js/workbook-file.js',
  './tables/js/xlsx-charts.js',
  './tables/js/xlsx-formula.js',
  './tables/js/xlsx-file.js',
  './tables/style.css',
  './text/core/document-model.js',
  './text/starters/zvit-pro-sposterezhennia.docx',
  './text/core/format.js',
  './text/core/history.js',
  './text/core/sanitize.js',
  './text/core/selection.js',
  './text/core/lists.js',
  './text/core/state.js',
  './text/core/storage.js',
  './text/core/table.js',
  './text/formats/docx-import.js',
  './text/formats/docx.js',
  './text/formats/rtf.js',
  './text/formats/txt.js',
  './text/index.html',
  './text/js/app.js',
  './text/js/runtime.js',
  './text/style.css',
  './text/ui/editor.js',
  './text/ui/find.js',
  './text/ui/insert.js',
  './text/ui/menu.js',
  './text/ui/modals.js',
  './text/ui/page.js',
  './text/ui/paragraph.js',
  './text/ui/table.js',
  './text/ui/toolbar.js',
  './UI_TOKENS.css',
  './style.css',
  './web-app-manifest-192x192.png',
  './web-app-manifest-512x512.png',
  './vector/index.html',
  './vector/starters/lystivka.json',
  './vector/js/app.js',
  './vector/js/constants.js',
  './vector/js/editor.js',
  './vector/js/project-io.js',
  './vector/js/runtime.js',
  './vector/js/state.js',
  './vector/js/storage.js',
  './vector/js/svg-import.js',
  './vector/js/ui.js',
  './vector/js/utils.js',
  './vector/style.css',
  './vendor/chartjs/chart.umd.js',
  './vendor/docx/index.umd.js',
  './vendor/dompurify/purify.min.js',
  './vendor/lucide/icons.css',
  './vendor/pptxgenjs/LICENSE',
  './vendor/pptxgenjs/pptxgen.bundle.js'
];

const TEXT_VENDOR_ASSETS = new Set([
  './vendor/docx/index.umd.js',
  './vendor/dompurify/purify.min.js'
]);
const TABLES_VENDOR_ASSETS = new Set(['./vendor/chartjs/chart.umd.js']);
const SLIDES_VENDOR_ASSETS = new Set([
  './vendor/pptxgenjs/LICENSE',
  './vendor/pptxgenjs/pptxgen.bundle.js'
]);

const TEXT_ASSETS = ALL_LOCAL_ASSETS.filter(asset => asset.startsWith('./text/') || TEXT_VENDOR_ASSETS.has(asset));
const TABLES_ASSETS = ALL_LOCAL_ASSETS.filter(asset => asset.startsWith('./tables/') || TABLES_VENDOR_ASSETS.has(asset));
const SLIDES_ASSETS = ALL_LOCAL_ASSETS.filter(asset => asset.startsWith('./slides/') || SLIDES_VENDOR_ASSETS.has(asset));
const PAINT_ASSETS = ALL_LOCAL_ASSETS.filter(asset => asset.startsWith('./paint/'));
const VECTOR_ASSETS = ALL_LOCAL_ASSETS.filter(asset => asset.startsWith('./vector/'));
const FLOWCHARTS_ASSETS = ALL_LOCAL_ASSETS.filter(asset => asset.startsWith('./flowcharts/'));
const EDITOR_ASSET_SET = new Set([
  ...TEXT_ASSETS,
  ...TABLES_ASSETS,
  ...SLIDES_ASSETS,
  ...PAINT_ASSETS,
  ...VECTOR_ASSETS,
  ...FLOWCHARTS_ASSETS
]);
const CORE_SHELL_ASSETS = ALL_LOCAL_ASSETS.filter(asset => !EDITOR_ASSET_SET.has(asset)).concat('./tests/offline-smoke.html');

const CACHE_GROUPS = {
  core: CORE_SHELL_ASSETS,
  text: TEXT_ASSETS,
  tables: TABLES_ASSETS,
  slides: SLIDES_ASSETS,
  paint: PAINT_ASSETS,
  vector: VECTOR_ASSETS,
  flowcharts: FLOWCHARTS_ASSETS
};
const GROUP_CACHE_NAMES = Object.fromEntries(
  Object.keys(CACHE_GROUPS).map(group => [group, `${CACHE_VERSION}-${group}`])
);

// docx — стартовий документ Тексту: без цього розширення запит ішов би повз кеш і не відкривався офлайн.
const ASSET_EXTENSIONS = /\.(?:css|js|json|png|jpg|jpeg|webp|svg|woff2|ico|webmanifest|docx)$/i;

const EDITORS = ['text', 'tables', 'slides', 'paint', 'vector', 'flowcharts'];
const OFFLINE_STATUS_SUFFIX = '-offline-status';

const ASSET_GROUP_BY_PATH = new Map(Object.entries(CACHE_GROUPS)
  .flatMap(([group, assets]) => assets.map(asset => [new URL(asset, self.registration.scope).pathname, group])));

// Нова версія чекає, доки закриють усі сторінки старої або доки користувач натисне «Оновити»
// (ACTIVATE_UPDATE). Інакше відкрита сторінка дозавантажувала б файли вже іншої версії.
self.addEventListener('install', event => {
  event.waitUntil(installCurrentVersion().then(async () => {
    if (!self.registration.active || await replacesMixingRelease()) await self.skipWaiting();
  }));
});

// Випуски до v87 самі змішували версії (сторінка з мережі, скрипти з кешу), тож їх замінюємо одразу.
async function replacesMixingRelease() {
  return (await caches.keys()).some(key => /^office-plus-v\d+-core$/.test(key));
}

// Оновлення не має ламати редактори, які попередня версія вже підготувала до офлайн-роботи.
// Якщо нова версія не докешувала їхні ресурси, встановлення відхиляється: попередня версія
// лишається активною зі своїми кешами, а браузер повторить оновлення під час наступного відкриття.
// Перше встановлення без попередньої версії активується й неповним: статус показує неготові
// редактори, а RETRY_OFFLINE_CACHE докешовує їх без втрати готових груп.
async function installCurrentVersion() {
  const status = await cacheAllGroups();
  const lost = await editorsLostByUpdate(status);
  if (!lost.length) return;
  await Promise.all([...Object.values(GROUP_CACHE_NAMES), OFFLINE_STATUS_CACHE].map(name => caches.delete(name)));
  throw new Error(`Offline update is incomplete for prepared editors: ${lost.join(', ')}`);
}

// Редактори, готові в попередній версії, але не готові в новій.
async function editorsLostByUpdate(status) {
  const notReady = EDITORS.filter(editor => !status.editors[editor].ready);
  if (!notReady.length) return [];
  const keys = await caches.keys();
  const lost = new Set();
  const previousVersions = keys
    .filter(key => key.endsWith('-core') && key !== GROUP_CACHE_NAMES.core)
    .map(key => key.slice(0, -'-core'.length));
  for (const version of previousVersions) {
    const failures = await readVersionFailures(version, keys);
    if (!(await previousGroupReady(version, 'core', failures, keys))) continue;
    for (const editor of notReady) {
      if (await previousGroupReady(version, editor, failures, keys)) lost.add(editor);
    }
  }
  return [...lost];
}

async function readVersionFailures(version, keys) {
  const statusCacheName = `${version}${OFFLINE_STATUS_SUFFIX}`;
  if (!keys.includes(statusCacheName)) return null;
  try {
    const response = await (await caches.open(statusCacheName)).match(OFFLINE_STATUS_URL);
    return response ? (await response.json()).failures || null : null;
  } catch {
    return null;
  }
}

// Запис статусу — один перезаписуваний елемент кешу, і після аварійного завершення браузера
// одразу за RETRY_OFFLINE_CACHE його може не бути або в ньому лишаються старі помилки. Тому група
// попередньої версії вважається готовою й тоді, коли її кеш містить усі ресурси, яких ця група
// потребує в новій версії. Файл, доданий лише в новій версії, старий кеш не містить: для такої
// групи рішення спирається тільки на запис статусу.
async function previousGroupReady(version, group, failures, keys) {
  const cacheName = `${version}-${group}`;
  if (!keys.includes(cacheName)) return false;
  if (Array.isArray(failures?.[group]) && failures[group].length === 0) return true;
  const cachedUrls = new Set((await (await caches.open(cacheName)).keys()).map(request => request.url));
  return CACHE_GROUPS[group].every(asset => cachedUrls.has(assetUrl(asset)));
}

self.addEventListener('activate', event => {
  const keepCaches = new Set([...Object.values(GROUP_CACHE_NAMES), RUNTIME_CACHE, OFFLINE_STATUS_CACHE]);
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(
        keys
          .filter(key => !keepCaches.has(key))
          .map(key => caches.delete(key))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('message', event => {
  const type = event.data?.type;
  if (type === 'CHECK_OFFLINE_STATUS') {
    event.waitUntil(checkOfflineStatus().then(status => respondToMessage(event, status)));
    return;
  }
  if (type === 'RETRY_OFFLINE_CACHE') {
    event.waitUntil(retryMissingAssets().then(status => respondToMessage(event, status)));
    return;
  }
  if (type === 'ACTIVATE_UPDATE') event.waitUntil(activateUpdate(event));
});

function editorOf(address) {
  const scopePath = new URL(self.registration.scope).pathname;
  const { pathname } = new URL(address);
  const name = pathname.startsWith(scopePath) ? pathname.slice(scopePath.length).split('/')[0] : '';
  return EDITORS.includes(name) ? name : '';
}

// Вмикає встановлену версію, лише якщо інші вкладки редакторів закрито: вони отримали б файли іншої версії.
async function activateUpdate(event) {
  const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  const otherEditors = windows.filter(client => client.id !== event.source?.id && editorOf(client.url)).length;
  if (!otherEditors) await self.skipWaiting();
  respondToMessage(event, { type: 'UPDATE_ACTIVATION', activated: !otherEditors, otherEditors });
}

function assetUrl(asset) {
  return new URL(asset, self.registration.scope).href;
}

async function cacheAssetGroup(group, assets) {
  const cache = await caches.open(GROUP_CACHE_NAMES[group]);
  const failures = [];
  for (let offset = 0; offset < assets.length; offset += 6) {
    const batch = assets.slice(offset, offset + 6);
    const attempts = await Promise.allSettled(batch.map(async asset => {
      const request = new Request(assetUrl(asset), { cache: 'reload' });
      const response = await fetch(request);
      if (!isPrecacheable(response)) throw new Error(`HTTP ${response.status}`);
      await cache.put(request, withoutRedirect(response));
      return asset;
    }));
    attempts.forEach((attempt, index) => {
      if (attempt.status === 'rejected') failures.push(batch[index]);
    });
  }
  return failures;
}

// Хостинг може переадресувати «…/index.html» на «…/»: переадресовану відповідь браузер не приймає як сторінку.
function withoutRedirect(response) {
  if (!response.redirected) return response;
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers: response.headers });
}

async function saveOfflineFailures(failures) {
  const cache = await caches.open(OFFLINE_STATUS_CACHE);
  await cache.put(OFFLINE_STATUS_URL, new Response(JSON.stringify({
    cacheVersion: CACHE_VERSION,
    checkedAt: Date.now(),
    failures
  }), { headers: { 'Content-Type': 'application/json' } }));
}

async function readOfflineFailures() {
  try {
    const cache = await caches.open(OFFLINE_STATUS_CACHE);
    const response = await cache.match(OFFLINE_STATUS_URL);
    return response ? (await response.json()).failures || {} : {};
  } catch {
    return {};
  }
}

// Докешовує лише відсутні файли й лише поки сайт віддає цю саму версію: інакше в її кеш
// потрапили б файли наступної. Тоді замість повтору встановлюється нова версія.
async function retryMissingAssets() {
  if (await siteHasOtherVersion()) {
    self.registration.update().catch(error => console.warn('Service worker update failed.', error));
    return checkOfflineStatus();
  }
  const { groups } = await checkOfflineStatus();
  return cacheAllGroups(Object.fromEntries(Object.entries(groups).map(([group, state]) => [group, state.missing])));
}

async function siteHasOtherVersion() {
  try {
    const response = await fetch(new URL('./sw.js', self.registration.scope), { cache: 'no-store' });
    return response.ok && !(await response.text()).includes(`'${CACHE_VERSION}'`);
  } catch {
    return false;
  }
}

async function cacheAllGroups(groups = CACHE_GROUPS) {
  const entries = Object.entries(groups);
  const settled = await Promise.allSettled(entries.map(([group, assets]) => cacheAssetGroup(group, assets)));
  const failures = {};
  settled.forEach((result, index) => {
    const group = entries[index][0];
    failures[group] = result.status === 'fulfilled'
      ? result.value
      : [...entries[index][1]];
  });
  await saveOfflineFailures(failures);
  return checkOfflineStatus();
}

async function checkGroup(group, assets) {
  const cache = await caches.open(GROUP_CACHE_NAMES[group]);
  const cachedUrls = new Set((await cache.keys()).map(request => request.url));
  const missing = assets.filter(asset => !cachedUrls.has(assetUrl(asset)));
  return { ready: missing.length === 0, missing };
}

async function checkOfflineStatus() {
  const groupEntries = await Promise.all(Object.entries(CACHE_GROUPS).map(async ([group, assets]) => {
    return [group, await checkGroup(group, assets)];
  }));
  const groups = Object.fromEntries(groupEntries);
  const editors = {};
  for (const editor of EDITORS) {
    const missing = [...groups.core.missing, ...groups[editor].missing];
    editors[editor] = { ready: groups.core.ready && groups[editor].ready, missing };
  }
  return {
    type: 'OFFLINE_STATUS',
    cacheVersion: CACHE_VERSION,
    ready: Object.values(editors).every(editor => editor.ready),
    groups,
    editors,
    lastFailures: await readOfflineFailures()
  };
}

function respondToMessage(event, payload) {
  if (event.ports?.[0]) event.ports[0].postMessage(payload);
  else event.source?.postMessage?.(payload);
}

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Адреса без «/» наприкінці: відносні посилання редактора працюють лише від каталогу.
  if (request.mode === 'navigate' && ASSET_GROUP_BY_PATH.has(`${url.pathname}/index.html`)) {
    event.respondWith(Response.redirect(`${url.pathname}/${url.search}`));
    return;
  }

  const path = url.pathname.endsWith('/') ? `${url.pathname}index.html` : url.pathname;
  const group = ASSET_GROUP_BY_PATH.get(path);
  if (group) event.respondWith(versionedAsset(request, path, group));
  else if (request.mode === 'navigate' || acceptsHtml(request) || shouldCacheAsset(url)) event.respondWith(networkFirst(request));
});

// Сторінка та всі її файли — з одного джерела. Якщо кеш цієї версії повний, то лише з нього;
// якщо ні (перше встановлення обірвалося), усе йде з мережі, а кеш лишається запасним шляхом.
async function versionedAsset(request, path, group) {
  const cache = await caches.open(GROUP_CACHE_NAMES[group]);
  const cached = await cache.match(assetUrl(path));
  if (cached && await groupsReady(['core', group === 'core' ? requestingEditor(request) : group])) return cached;
  try {
    const response = await fetch(request.mode === 'navigate' ? request : new Request(request, { cache: 'no-cache' }));
    return response.ok || response.type === 'opaqueredirect' ? response : cached || response;
  } catch (error) {
    if (cached) return cached;
    throw error;
  }
}

// Редактор, сторінка якого просить спільний файл.
function requestingEditor(request) {
  return request.mode !== 'navigate' && request.referrer.startsWith(self.location.origin) ? editorOf(request.referrer) : '';
}

const completeGroups = new Set();

async function groupsReady(groups) {
  for (const group of groups) {
    if (!group || completeGroups.has(group)) continue;
    if (!(await checkGroup(group, CACHE_GROUPS[group])).ready) return false;
    completeGroups.add(group);
  }
  return true;
}

function acceptsHtml(request) {
  return request.headers.get('accept')?.includes('text/html') === true;
}

function shouldCacheAsset(url) {
  return ASSET_EXTENSIONS.test(url.pathname);
}

// Файли поза прекешем: свіжі з мережі, а без неї — остання збережена копія.
async function networkFirst(request) {
  const cache = await caches.open(RUNTIME_CACHE);
  try {
    const response = await fetch(request);
    if (isCacheable(response)) {
      await cache.put(request, response.clone());
      await trimRuntimeCache(cache);
    }
    return response;
  } catch (error) {
    const cached = await cache.match(request, { ignoreSearch: true }) || await caches.match(request, { ignoreSearch: true });
    if (cached) return cached;
    throw error;
  }
}

function isCacheable(response) {
  if (!response || response.status !== 200 || response.type !== 'basic') return false;
  const cacheControl = response.headers.get('Cache-Control') || '';
  return !/no-store/i.test(cacheControl);
}

function isPrecacheable(response) {
  return !!response && response.status === 200 && response.type === 'basic';
}

async function trimRuntimeCache(cache) {
  const keys = await cache.keys();
  const overflow = keys.length - MAX_RUNTIME_ENTRIES;
  if (overflow <= 0) return;

  await Promise.all(keys.slice(0, overflow).map(key => cache.delete(key)));
}
