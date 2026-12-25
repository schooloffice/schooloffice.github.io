# Технічний гайд інтеграції UI-стандарту Офіс ПЛЮС

Цей документ є коротким технічним джерелом правди для інтеграції редакторів із shared shell-шаром. Детальні дизайн-правила можуть жити в окремих документах, але кодові контракти нижче мають вищий пріоритет для реалізації та статичного аудиту.

## 1. Обов'язкові shared-файли

У корені пакета мають існувати:

- `office-shell.js`
- `office-ui.js`
- `office-storage.js`
- `UI_TOKENS.css`
- `shell-overrides.css`
- `design-tokens.json`
- `SERVICE_THEME_MAP.json`
- `offline.js`
- `sw.js`

Кожен редактор має підключати:

```html
<link rel="stylesheet" href="../UI_TOKENS.css">
<link rel="stylesheet" href="style.css">
<link rel="stylesheet" href="../shell-overrides.css">
<script src="../office-storage.js"></script>
<script src="../office-shell.js" defer></script>
<script src="../office-ui.js" defer></script>
<script src="../offline.js" defer></script>
```

Порядок важливий: shared tokens -> локальні стилі -> shell overrides -> office-storage (до локального storage/app) -> office-shell -> office-ui -> offline.

`offline.js` додає спільний індикатор і показує «Працює офлайн» тільки після відповіді Service Worker, що `core` і група поточного редактора повні. Цей стан видно лише на головній; у редакторах показується тільки проблема — «Офлайн недоступний». Технічні збої логуються та надсилаються як `office:offline-error`; їх не можна поглинати порожнім `catch`.

Для діагностики доступний `window.OfficeOffline`: `checkStatus()` надсилає `CHECK_OFFLINE_STATUS`, а `retryOfflineCache()` — `RETRY_OFFLINE_CACHE`. Очищати Cache Storage або знімати реєстрацію під час звичайного boot заборонено.

Production-сторінки мають використовувати CSP `script-src 'self'` і `connect-src 'self'`. Inline-скрипти та фонові запити до довільних HTTPS-хостів заборонені; `style-src 'unsafe-inline'` поки лишається: вимірювання в `CSP_STYLE_INVENTORY.md` показує, що під суворим `style-src` перестають застосовуватися атрибути `style` — а саме ними тримається форматування документів учнів. Складний modal-вміст передається як `bodyNode`, створений через `document.createElement`, `textContent` і явні атрибути, а не як HTML-рядок.

Чернетки редакторів мають використовувати `OfficeStorage.createDraftStore()`. IndexedDB є основним сховищем, LocalStorage — лише fallback і джерелом міграції. Кожен редактор має команду «Завершити роботу на цьому ПК», яка очищає чернетки всіх редакторів, створює порожній документ і не видаляє PWA-кеш.

Чернетка належить документу, а не редактору. `load()` сам вирішує, що відкрити: після оновлення сторінки — той самий документ, у новій вкладці — вибір користувача. Власного вікна відновлення редактор не показує. У `createDraftStore()` передавайте `describe(payload)` (назва для списку) та `isEmpty(payload)` (порожній документ, який не варто зберігати). Якщо за час `load()` на екрані вже з'явився інший документ, викличте `startNew()` і збережіть його: вибрана чернетка лишиться недоторканою.

Після підтвердження сторінка до перезавантаження нічого не зберігає. Слухачі `office-storage.js` на `pagehide`, `beforeunload` і `visibilitychange` спрацьовують раніше за редакторські й зупиняють їх, тож збереження під час вивантаження не записує документ поверх очищення, а питання «Покинути сайт?» не з'являється. Тому `office-storage.js` має підключатися раніше за скрипти редактора.

Очищення лишає в `localStorage` позначку `office_draft_cleared_v2:<key>` (і `v1` для вкладок зі старим кодом). Сторінка, відкрита до чужого очищення, більше не записує цю чернетку й показує статус «Не вдалося зберегти — завантажте файл».

Після збереженої роботи й 10 хвилин бездіяльності видима сторінка редактора один раз показує немодальну підказку про завантаження файла й завершення сеансу. Нічого при цьому не видаляється; для тестів затримку задає `?office-idle-hint-ms=`.

На малих екранах довгі toolbar-и не переносяться у високі багаторядкові блоки: вони прокручуються горизонтально, показують градієнт на прихованому краї та відкривають активний інструмент у видимій області. Панелі властивостей графічних редакторів до `760px` працюють як закриті за замовчуванням overlay/drawer і не відбирають ширину canvas.

## 2. DOM-контракт shell

Кожен редактор має мати стабільний shell:

```html
<body class="office-app" data-office-service="text">
  <header class="office-header">...</header>
  <nav class="office-menubar">...</nav>
  <section class="office-toolbar">...</section>
  <main class="office-workspace office-workspace-focusable" tabindex="0">...</main>
  <footer class="office-statusbar" aria-label="...">
    <span data-office-status-slot="primary"></span>
    <span data-office-status-slot="secondary"></span>
  </footer>
</body>
```

Допустимі `data-office-service`: `text`, `tables`, `paint`, `slides`, `flowcharts`, `vector`.

## 3. Standard Commands

Стандартні команди:

- `new`
- `open`
- `save`
- `undo`
- `redo`

Кожен редактор має:

1. Позначити кнопки тулбара через `data-office-command`.
2. Мати відповідний пункт головного меню з тим самим локальним action.
3. Зареєструвати локальну реалізацію через `OfficeShell.registerCommands` або напряму через `OfficeUI.registerCommands`.
4. Маршрутизувати тулбар, меню і hotkeys через `OfficeShell.runCommand` або `OfficeUI.runCommand`.

Приклад:

```js
window.OfficeShell?.registerCommands?.('vector', {
  new: createProject,
  open: openProject,
  save: saveProject,
  undo: undo,
  redo: redo
}) || window.OfficeUI?.registerCommands?.({
  new: createProject,
  open: openProject,
  save: saveProject,
  undo: undo,
  redo: redo
}, { source: 'vector' });
```

```js
window.OfficeShell?.runCommand?.('save') || saveProject();
```

Це гарантує, що меню, тулбар і клавіатура не роз'їдуться.

## 4. File Picker

Відкриття локальних файлів має йти через:

```js
OfficeShell.openFilePicker(inputOrId) // імпорт і зображення
OfficeShell.openFile(input) // проєкт: запам'ятовує файл для Ctrl+S
OfficeShell.fileOpened(file) // після заміни документа; без file — новий документ
OfficeShell.saveFile({ name, extension, mime, create, rename, saveAs }) // 'file' | 'download' | 'cancelled'
OfficeShell.warnUnsaved(() => hasUnsavedChanges)
```

Helper:

- приймає DOM-елемент або `id`;
- перевіряє, що це `input[type="file"]`;
- скидає `input.value`;
- викликає `input.click()`;
- повертає `true`, якщо picker відкрито.

Приклад:

```js
window.OfficeShell?.openFilePicker?.('projectFileInput') ||
  window.OfficeUI?.openFilePicker?.('projectFileInput') ||
  document.getElementById('projectFileInput')?.click();
```

Читання файлу, валідація формату і імпорт залишаються локальною відповідальністю редактора.

## 5. Modal, Overlay, Status

Shared API:

- `OfficeUI.openModal(modalOrId, options)`
- `OfficeUI.closeModal(modalOrId, options)`
- `OfficeUI.closeActiveModal()`
- `OfficeUI.closeTopOverlay()`
- `OfficeUI.bindContextMenu(options)`, `OfficeUI.closeContextMenus()`
- `OfficeUI.dispatchOverlayClose(type, detail)`
- `OfficeUI.setPressed(target, pressed)`
- `OfficeUI.updateStatus(message, slot)`
- `OfficeUI.announce(message)`
- `OfficeUI.isLargeTools()`, `OfficeUI.setLargeTools(enabled)`, `OfficeUI.toggleLargeTools()`

Локальні modal helpers мають делегувати в `OfficeUI.openModal/closeModal` і мати fallback.

Режим «Великі інструменти з підписами» (UX-пілот E2) — налаштування пристрою, а не документа:

- `OfficeUI` зберігає його в `localStorage` (`office_large_tools_v1`), ставить `data-office-tools="large"` на `<html>` одразу під час завантаження скрипта й синхронізує вкладки через подію `storage`.
- Пункти `[data-office-large-tools-toggle]` отримують `role="menuitemcheckbox"`, `aria-checked` і клас `checked`; після перемикання фокус повертається на заголовок меню, а зміна оголошується через `announce`. Також надсилається подія `office:largetoolschange`.
- Редактор, що підтримує режим, додає пункт у «Перегляд», викликає `OfficeUI.toggleLargeTools()` зі свого dispatcher-а й задає власні CSS-правила для `:root[data-office-tools="large"]`. Документ, історія й чернетка при цьому не змінюються.
- Зараз режим підтримують Малюнки й Вектор; інші редактори атрибут ігнорують.

Власне контекстне меню замість меню браузера — `OfficeUI.bindContextMenu(options)`:

- розмітка: `<div id="…" class="office-context-menu" hidden aria-label="…">` із пунктами `<button class="menu-item" data-context-action="…">` і роздільниками `.menu-sep`; роздільник ховається сам, якщо поруч немає видимих пунктів;
- `surface` — область, де правий клік відкриває меню; `resolve(event)` повертає контекст або `null`, і тоді лишається меню браузера (наприклад, коли учень редагує текст у клітинці); `prepare(menu, context)` ховає (`hidden`) або вимикає (`disabled`) пункти; `anchor(context)` дає точку для відкриття з клавіатури (клавіша меню, Shift+F10); `onAction(action, context, item)` виконує пункт через той самий код, що й головне меню;
- Shift + правий клік мишею і довге натискання на сенсорному екрані навмисно лишають меню браузера: там варіанти виправлення правопису та системна вставка;
- `OfficeUI` позиціює меню в межах вікна, веде стрілками/Home/End, закриває за Escape, Tab, кліком поза меню, прокруткою колесом чи жестом (програмна прокрутка меню не закриває), зміною розміру й втратою фокуса вікна, повертає фокус після відкриття з клавіатури й надсилає `office:overlayclose` з типом `contextmenu`. Клік по пункту не забирає фокус і виділення з робочої області;
- на одній області можна прив'язати кілька меню (об'єкт, порожнє місце): перше, чий `resolve` повернув контекст і яке показало хоч один пункт, викликає `preventDefault`, і наступні вже не відкриваються. Меню відкривається, якщо видно хоч один пункт, навіть неактивний (сірий);
- кнопка, що відкриває меню (наприклад, «Таблиця» на панелі Тексту), має атрибут `data-office-context-trigger`: тоді натискання на неї не закриває меню заздалегідь, і вона працює як перемикач через `open()`/`close()`/`isOpen()` об'єкта, який повертає `bindContextMenu`; пункти з `aria-disabled="true"` не виконуються.

Буфер обміну. Клавіатурні Ctrl+C, Ctrl+X і Ctrl+V редактори не перехоплюють на `keydown`: їх обробляють події `copy`, `cut` і `paste` (`event.clipboardData`), яким не потрібен дозвіл сайту. Пункти «Копіювати» і «Вирізати» в меню викликають `document.execCommand('copy'|'cut')`, що запускає ті самі події; `navigator.clipboard` — лише запасний шлях, а для «Вставити» з меню — єдиний можливий. Обробник на рівні документа не чіпає текст, виділений мишею деінде на сторінці, і відкриті модальні вікна.

`OfficeShell` не замінює modal/status API. Він відповідає лише за boot, command routing і file picker adapter.

Overlay state у локальних меню/picker має слухати подію:

```js
document.addEventListener('office:overlayclose', () => {
  openMenuName = null;
});
```

## 6. Статичний аудит

Базова перевірка:

```powershell
powershell -ExecutionPolicy Bypass -File tests\run-tests.ps1
```

Аудит перевіряє:

- наявність shared-файлів;
- підключення стилів і скриптів;
- shell-класи;
- порядок `new/open/save/undo/redo`;
- parity між тулбаром і головним меню;
- реєстрацію `OfficeShell.registerCommands` або `OfficeUI.registerCommands`;
- маршрутизацію стандартних команд через `OfficeShell.runCommand` або `OfficeUI.runCommand`;
- використання `OfficeShell.openFilePicker` або `OfficeUI.openFilePicker`;
- modal/dropdown/statusbar контракти;
- відсутність inline handlers/styles у HTML.

Браузерні тести мають бути точковими й використовуватись лише для поведінки, яку неможливо надійно відтворити статично.

## 7. Документаційна політика

Активними джерелами правди для коду є:

- `README.md`
- `UI_INTEGRATION_GUIDE.md`
- `OFFICE_UI_STANDARD.md`
- `KEYBOARD_SHORTCUTS.md`
- `MODAL_STANDARD.md`
- `DROPDOWN_STANDARD.md`
- `WORKSPACE_ACCESSIBILITY.md`
- `CONTEXTUAL_UI_STANDARD.md`
- `COMPONENT_CHECKLIST.md`

Довідкові або шаблонні файли:

- `APP_SHELL.html`
- `SHELL_COMPONENTS.md`
- `SERVICE_SHELL_BLUEPRINTS.md`
- `UI_REVIEW_TEMPLATE.md`
- `PROMPT_FOR_AGENT.md`
- `CHANGELOG_STANDARD.md`

Їх не треба вважати рівноцінними нормативними джерелами для щоденної розробки. Якщо правило дублюється, оновлювати треба активне джерело правди, а довідковий документ або синхронізувати, або переносити в архів на окремому кроці.
