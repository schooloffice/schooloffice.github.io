# Пакет UI-стандартів для Офіс ПЛЮС

Ця папка містить MVP шкільного офісного пакета і нормативну базу для приведення всіх редакторів до єдиного стилю, поведінки та тестованої структури.

## Редактори

- `text/` — ПЛЮС Текст
- `tables/` — ПЛЮС Таблиці
- `paint/` — ПЛЮС Малюнки
- `slides/` — ПЛЮС Слайди
- `flowcharts/` — ПЛЮС Схеми: блок-схеми й карти знань
- `vector/` — ПЛЮС Вектор

Кожен редактор має один нейтральний стартовий документ: «Файл → Відкрити приклад» (файли в `<редактор>/starters/`, у прекеші офлайн). Приклад відкривається тим самим шляхом, що й файл учня, і не замінює документ із незбереженими змінами без підтвердження. Це не система вправ.

ПЛЮС Таблиці імпортує й експортує XLSX локально: кілька аркушів, числа, текст, дати, формули (близько 150 функцій: пошук VLOOKUP/INDEX/MATCH, умовні COUNTIFS/SUMIFS, текстові, дати, IFERROR тощо), формати чисел (числовий, грошовий, відсотковий, дата, час, дробовий, експоненційний, текстовий), ширини колонок і базове форматування. Формати задає вікно «Формат клітинок…». Складні Excel-об’єкти не обіцяються й явно перелічуються у попередженні після імпорту.

ПЛЮС Схеми має перевірку логіки, локальні шаблони, drag-and-drop блоків, ручні й obstacle-aware маршрути, fit-to-view, нативний SVG-експорт, вирівнювання й рівномірний розподіл кількох вибраних блоків та поведінковий browser smoke. Наступний фокус редактора — контрольований auto-layout і лише після цього обмежена Mermaid-сумісність.

## Документація

### Активні джерела правди

- `README.md` — карта пакета, поточний стан і політика документації
- `PROJECT_DIRECTION.md` — продуктова стратегія, рішення щодо редакторів, залежностей, ризиків і дорожньої карти
- `UI_MATURITY_PLAN.md` — знахідки порівняння з ЄSlider/ЄTabler/ЄWriter і покроковий план «зрілого» інтерфейсу (етап 6)
- `SCHOOL_READINESS_PLAN.md` — порядок робіт до пуску в класі: відтворені знахідки, пакети для окремих сесій, критерії готовності
- `LICENSE` — MIT-ліцензія власного коду проєкту
- `THIRD_PARTY_NOTICES.md` — інвентаризація локальних сторонніх bundle-файлів
- `ARCHITECTURE.md` — межа між shared root-шаром і локальними шарами редакторів
- `UI_INTEGRATION_GUIDE.md` — технічний контракт інтеграції редакторів із shared shell
- `OFFICE_UI_STANDARD.md` — головний UI-стандарт усієї лінійки
- `office-shell.js` — shared helper для boot, command routing і file picker у редакторах
- `UI_TOKENS.css` — спільні CSS-токени та базові shell-компоненти
- `office-storage.js` — спільне IndexedDB-сховище чернеток, LocalStorage fallback і очищення сесії на спільному ПК
- `text/core/storage.js` — autosave та безпечне відновлення чернеток ПЛЮС Текст
- `tables/js/grid-viewport.js` — windowed DOM-render великих аркушів ПЛЮС Таблиці
- `tables/js/xlsx-file.js` — беззалежнісний локальний XLSX import/export adapter
- `tables/js/xlsx-formula.js` — формули для XLSX: запис у синтаксисі Excel і перевірка, чи Excel їх прийме
- `design-tokens.json` — машинозчитуваний набір дизайн-токенів
- `SERVICE_THEME_MAP.json` — карта сервісів, акцентів і структури меню
- `KEYBOARD_SHORTCUTS.md` — єдиний стандарт гарячих клавіш
- `MODAL_STANDARD.md` — єдиний стандарт модальних вікон
- `DROPDOWN_STANDARD.md` — єдиний стандарт dropdown, menu, picker і popover-поведінки
- `WORKSPACE_ACCESSIBILITY.md` — focus-visible, tabindex, повернення фокуса і keyboard interaction у workspace
- `CONTEXTUAL_UI_STANDARD.md` — єдиний стандарт контекстного UI
- `COMPONENT_CHECKLIST.md` — чекліст для рев'ю, QA і приймання
- `CHANGELOG.md` — фактичний журнал системних змін пакета
- `PILOT_READINESS.md` — фінальний автоматизований gate і ручний чекліст для конкретної школи

### Довідкові та шаблонні файли

- `APP_SHELL.html` — базовий HTML-шаблон shell-інтерфейсу
- `SHELL_COMPONENTS.md` — деталізація shell-компонентів
- `SERVICE_SHELL_BLUEPRINTS.md` — shell-схеми для кожного редактора
- `UI_REVIEW_TEMPLATE.md` — шаблон формалізованого UI-рев'ю
- `PROMPT_FOR_AGENT.md` — регламент для агента або розробника
- `CHANGELOG_STANDARD.md` — стандарт ведення changelog для UI-змін

Ці файли поки залишаються в репозиторії як довідка, але не мають дублювати або перекривати `UI_INTEGRATION_GUIDE.md`. Якщо правило повторюється, актуалізувати треба активне джерело правди.

### Висновок щодо кількості файлів

Поточна кількість документів завелика для щоденної розробки, якщо всі вважати нормативними. Оптимальна модель:

- тримати 8-10 активних документів як джерела правди;
- довідкові шаблони залишити до окремого архівного кроку;
- не додавати нові Markdown-файли без явної ролі;
- поступово переносити дублікати правил у `UI_INTEGRATION_GUIDE.md` або спеціалізований стандарт.

У корені кожного редактора повинні бути:

- `UI_STANDARD.md`
- `UI_MIGRATION_TO_STANDARD.md`

## Поточна стратегія міграції

1. Зафіксувати baseline і тестовий стенд.
2. Підключити `UI_TOKENS.css` і `office-*` shell-класи у всі редактори.
3. Винести зовнішні CDN-ресурси в локальний `vendor/`, щоб редактори працювали офлайн.
4. Уніфікувати меню, toolbar, statusbar, zoom, undo/redo.
5. Уніфікувати поведінку keyboard shortcuts, dropdown, modal і workspace focus.
6. Після цього полірувати редактори по одному за локальними `UI_MIGRATION_TO_STANDARD.md`.

Кроки 1-5 виконано; поточна робота - крок 6. Усі сторонні бандли лежать у `vendor/`, їхні версії, ліцензії та SHA-256 перелічено в `THIRD_PARTY_NOTICES.md`.

### Поточний технічний висновок

`tables/` уже пройшов великий етап декомпозиції: `core.js` став фасадом, формульне ядро розділене на parser/references/functions/engine, а UI, clipboard, formatting, structure, charts, sorting, workbook file і calculation винесені в окремі модулі.

`slides/` завершив стабілізаційну Хвилю 4.5 і має керовану структуру: project helpers, presentation design, object-команди, спільні visual render helpers, crop-геометрія, slide list, stage renderer, stage interactions і modal UI винесені з `app.js`, runtime boot став стійким до timing-проблем. `tests/slides-behavior.html` перевіряє UI/runtime сценарії, а окремий `tests/slides-domain-behavior.html` — pure-domain правила, `.artslides` round-trip і normalization/render/history performance baseline. Подальше механічне дроблення Слайдів не є пріоритетом.

Наступний рекомендований фокус для зменшення техборгу перед нарощуванням функціоналу — `paint/`. У ньому найбільший практичний виграш дасть обережне відокремлення file/export, tool actions і canvas interaction від великого `app.js`/`canvas.js` без створення зайвих дрібних модулів.

## Тести

Запуск базового статичного аудиту:

```powershell
powershell -ExecutionPolicy Bypass -File tests\run-tests.ps1
```

Запуск headless browser smoke:

```powershell
powershell -ExecutionPolicy Bypass -File tests\run-browser-smoke.ps1
```

Сторінки browser smoke йдуть під `--virtual-time-budget` (типово 90 с віртуального часу, параметр `-VirtualTimeBudgetMs`). Віртуальний час біжить швидко, тож більший бюджет майже не додає стінного часу, а справжнє зависання ловлять тайм-аути самих сторінок. Коли бюджет вичерпано, Chrome знімає DOM незавершеної сторінки, і вона падає з «Running...».

Наживо, без віртуального часу, йдуть усі сторінки, що відкривають справжній редактор: його запуск чекає на IndexedDB і замок чернетки. Віртуальний час лишається для перевірок без редактора. Під віртуальним часом таймери сховища (1–1,5 с) спрацьовують раніше, ніж завершується запис IndexedDB, тож шлях «IndexedDB чи localStorage» обирає гонка. `Invoke-LiveSmokePage` запускає такі сторінки звичайним Chrome і читає результат через DevTools.

Сервер browser smoke запускається з `-DisableServiceWorker`: `sw.js` віддається як 404, і сторінки працюють без service worker. Інакше встановлення SW посеред завантаження редактора перебирає на себе запити скриптів і паралельно тягне весь прекеш через однопотоковий тестовий сервер; невдалий запит усередині SW пропускав скрипт сторінки (у CI — «ArtModals is not defined», «FORMULA_ERRORS is not defined»). Офлайн-поведінку перевіряє `tests/run-offline-smoke.ps1` зі своїм сервером.

Щоб відтворити рідкісне падіння, раннер приймає фільтр і повтор: `tests\run-browser-smoke.ps1 -Only "Text sections|Slides domain" -Repeat 20` запускає лише збіги за назвою потрібну кількість разів.

Швидший повний прогін — `-Parallel 4`: чотири групи сторінок одночасно, кожна зі своїм сервером і профілями (у CI — дві). Падіння однієї сторінки не зупиняє решту; усі помилки виводяться наприкінці. Якщо браузер не отримав якийсь файл, помилка називає його в рядку «the browser never received».

Кожен запуск Chrome у browser/offline smoke обмежений wall-clock тайм-аутом `-PageTimeoutSeconds` (типово 120 с), незалежним від `--virtual-time-budget`. Після тайм-ауту раннер зупиняє лише дерево процесів і профіль цього запуску, прибирає сервер і повідомляє назву перевірки та stderr; помилка запуску браузера, падіння перевірки й тайм-аут мають різні повідомлення.

Повна перевірка готовності до контрольованого пілота:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File tests\run-pilot-readiness.ps1
```

Очищення локальних артефактів browser smoke:

```powershell
powershell -ExecutionPolicy Bypass -File tests\cleanup-test-artifacts.ps1
```

Тест перевіряє:

- наявність обов'язкових стандартів;
- наявність усіх 6 редакторів;
- локальні `UI_STANDARD.md` і `UI_MIGRATION_TO_STANDARD.md`;
- підключення `../UI_TOKENS.css`;
- `body.office-app` і правильний `data-office-service`;
- базові `office-header`, `office-menubar`, `office-toolbar`, `office-workspace`, `office-statusbar`;
- focusable workspace;
- очікувані пункти меню;
- parity між стандартними командами тулбара і головного меню;
- `OfficeShell.registerCommands` / `OfficeShell.runCommand` як стандартний adapter-шар для `new/open/save/undo/redo`;
- `OfficeShell.openFilePicker` для file-open entry points;
- modal/dropdown/statusbar контракти.
- `sw.js` precache-контракт: іменовані core/editor-групи не мають мертвих шляхів і містять локальні asset-и, які підключають HTML-файли редакторів.

`tests/browser-smoke.html` можна відкрити в браузері як додатковий smoke-тест DOM-структури, а `tests/run-browser-smoke.ps1` автоматизує цей сценарій через headless Chrome і додатково запускає поведінкові перевірки всіх шести редакторів та спільні сценарії: адаптивність, контраст і 200% масштаб, великі інструменти з підписами, стартові документи й готовність до пілоту. Для `slides/` `slides/js/runtime.js` лишається тонкою module-entry обгорткою для стабільного підключення в HTML, а `tests/slides-behavior.html` перевіряє, що `SlidesApp.boot`, список слайдів, сцена і project helpers справді працюють у браузері. Зовнішні залежності лежать у локальному `vendor/`; статичний аудит перевіряє, що HTML редакторів не підключає скриптів і стилів із зовнішніх адрес. Директорії `tests/.browser-profile*` і файли `.browser-smoke.*` є локальними артефактами запуску; вони ігноруються git і чистяться через `tests\cleanup-test-artifacts.ps1`.

Реальну готовність пакета без мережі перевіряє `tests/run-offline-smoke.ps1` на динамічному порту з одним тимчасовим профілем Chrome у шість фаз:

1. Перше встановлення, коли сервер віддає `vector/js/app.js` як 404 (`serve-office.ps1 -FailPaths`), чесно показує неготовим лише Вектор.
2. Повтор кешування з повним сервером прогріває головну сторінку та всі шість редакторів.
3. Нова версія `sw.js` (`-CacheVersionOverride`), яка знову не отримує цей файл, відхиляється: попередня версія лишається активною й готовою. Перед оновленням тест видаляє збережений запис статусу попередньої версії, як після аварійного завершення браузера, тож відхилення перевіряється за самими груповими кешами.
4. Повна нова версія (`-ContentMarker`, `-CleanUrls`): до згоди користувача кожен файл старий, після кнопки «Оновити» — кожен новий, а чернетка на місці.
5. Ще одна версія: сторінка, якої користувач торкався, лише пропонує «Оновити», а щойно відкрита переходить на нову версію сама.
6. Після зупинки сервера всі редактори відкриваються офлайн.

Після зміни будь-якого файлу з прекешу запустіть `tests\update-cache-version.ps1`: він оновлює відбиток у `CACHE_VERSION`. Без цього аудит падає, а браузер із встановленим service worker, зокрема на localhost, показує старі файли.

Профіль належить лише цьому запуску й видаляється після завершення.

Історію Слайдів на важкій презентації вимірює `tests/slides-history-benchmark.html?scenario=text|photos|camera&edits=80`. Сторінка не входить у smoke; запускати її треба без `--virtual-time-budget`, а точний heap дає Chrome із `--enable-precise-memory-info --js-flags=--expose-gc`.

`tests/csp-style-probe.html` показує, що саме блокує `style-src 'self'` (атрибут `style`, `innerHTML` зі стилем, `setAttribute`, CSSOM, створений у рантаймі `<style>`). Сторінка не входить у smoke; підсумок вимірювання й порядок можливого посилення CSP — у `CSP_STYLE_INVENTORY.md`.

Адаптивну розкладку перевіряє `tests/responsive-smoke.html` на `390×844`, `768×1024` і `1366×768`: горизонтальні toolbar-и Text/Slides, мобільні drawer-панелі Paint/Vector та компактну палітру Flowcharts із canvas у першому екрані. Для Paint і Vector сторінка також стежить, щоб відкритий drawer лишався над горизонтальною смугою інструментів і не накривав рядок стану - у звичайному режимі й у режимі великих інструментів.

`tests/accessibility-smoke.html` перевіряє три речі:
- головна сторінка не блокує масштабування;
- видимий текст головної (світла й темна тема) і шести редакторів має контраст computed styles ≥ 4.5:1 (великий текст ≥ 3:1), зокрема бейдж збереження, стани статусу сховища й відкрите меню «Файл»;
- у viewport `683×384` CSS px заголовки меню, кнопки шапки й усі команди меню «Файл» досяжні без обрізання.

`683×384` — це layout-еквівалент browser zoom 200% на `1366×768`. Справжній browser zoom і перевірку на пристроях тест не замінює.

Локальний сервер для першої браузерної перевірки:

```powershell
powershell -ExecutionPolicy Bypass -File tests\serve-office.ps1 -Port 4173
```

Після запуску відкрий:

- `http://127.0.0.1:4173/`
- `http://127.0.0.1:4173/tests/browser-smoke.html`

## Поточний стан базової уніфікації

Станом на зараз у пакеті вже зроблено такі базові кроки:

- прибрано жорстку прив'язку runtime-маршрутів до старого брендового префікса;
- усі 6 редакторів підключені до спільного shell-шару через `UI_TOKENS.css`, `office-shell.js`, `office-ui.js` та `offline.js`;
- уніфіковано базовий app shell:
  - header
  - menubar
  - toolbar
  - workspace
  - statusbar
- уніфіковано порядок стандартних toolbar-команд:
  - `new`
  - `open`
  - `save`
  - `undo`
  - `redo`
- додано command-adapter контракт:
- `OfficeShell.registerCommands(...)`
- `OfficeShell.runCommand(...)`
  - parity між тулбаром, головним меню і hotkeys
- додано shared file-picker helper:
- `OfficeShell.openFilePicker(inputOrId)`
- `OfficeShell.openFile(input)`, `fileOpened(file)`, `saveFile(options)`, `warnUnsaved(check)`
  - централізоване скидання `input.value`
- додано спільну поведінку dropdown/menu:
  - відкриття з клавіатури
  - `Escape`
  - click-outside
  - повернення фокуса
- додано спільний enhancer для modal-патернів:
  - ARIA/role
  - `Escape`
  - focus return
  - focus loop всередині модалки
- додано спільний статусний шар:
  - `OfficeUI.announce(message)`
  - `OfficeUI.updateStatus(message, slot)`
  - подія `office:status`
- statusbar-и всіх редакторів отримали спільну семантику слотів:
  - `primary`
  - `secondary`
  - додаткові `meta` / service-specific слоти за потреби
- alert-семантику runtime-коду замінено на modal-семантику:
  - `showInfoModal`
  - `showConfirmModal`
  - `showPromptModal`
  - без `alertModal`, `showAlert`, `showTextPrompt`
- confirm-кнопки вирівняно до моделі `Скасувати` + конкретна дія;
- підготовлено offline-шар:
  - локальні vendor-ресурси
  - `offline.js`
  - `sw.js`
  - окремі кеші core shell і кожного редактора
  - перевірка та повторне завантаження кешу через Service Worker message API
  - чесний UI-статус: «Працює офлайн» лише після підтвердження повноти ресурсів
- production-сторінки використовують локальний CSP без `script-src 'unsafe-inline'` і без довільного `connect-src https:`; стартовий код головної сторінки винесено в `landing.js`;
- Слайди додають зображення лише з локального файла, а modal-вміст будують DOM-вузлами без HTML-рядків;
- Таблиці розділено на доменні JS-шари з перевіркою в `tests/static-ui-audit.ps1` і `tests/tables-formula-behavior.html`.

## Що ще залишилось

До завершення базового етапу уніфікації залишилось:

- вирішити, які довідкові Markdown-файли переносити в архів після стабілізації;
- привести нечитабельні або дубльовані довідкові документи до UTF-8 або замінити посиланням на активне джерело правди;
- візуально відполірувати реальні тексти statusbar у всіх редакторах;
- завершити візуальне вирівнювання коротких системних повідомлень і confirm/info/prompt-сценаріїв;
- пройти ручний візуальний QA по всіх редакторах у браузері;
- після цього переходити до шліфування кожного редактора окремо.
