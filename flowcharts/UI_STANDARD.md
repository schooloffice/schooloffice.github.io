# UI_STANDARD.md — ПЛЮС Схеми

До `760px` canvas доступний на першому екрані одразу під компактною горизонтальною палітрою блоків і кольорів; вертикальна палітра не повинна передувати робочій області.

Статус: локальний довідник редактора.

Глобальні правила дивись у `../UI_INTEGRATION_GUIDE.md` та `../OFFICE_UI_STANDARD.md`.
Архітектурну межу між shared root-шаром і локальним шаром редактора дивись у `../ARCHITECTURE.md`.

## Специфіка

- Тип: редактор блок-схем.
- Основні сценарії: створення й перетягування блоків, з'єднання та ручне редагування маршрутів, вирівнювання й рівномірний розподіл кількох блоків, перевірка логіки схеми, локальні шаблони, експорт PNG/SVG і збереження проєкту `.artflow`.
- «Файл → Відкрити приклад» відкриває стартову схему «Чи брати парасольку?» (`starters/chy-braty-parasolku.json`, прекеш офлайн) через `parseProject`. Приклад і шаблони з галереї «Приклади схем…» не замінюють непорожню схему без підтвердження; заміна скасовується одним `Ctrl+Z`.
- Меню: Файл, Редагування, Вставка, Перегляд, Допомога.
- `Ctrl/Cmd+S`, toolbar Save і «Файл → Зберегти .artflow» зберігають редагований проєкт однією дією (вміст — JSON; старі файли `.json` відкриваються так само); `Ctrl+Shift+S` — «Зберегти як…». PNG і SVG — окремі пункти «Експортувати» без гарячої клавіші.
- Полотно підтримує zoom, «Вмістити всю схему» (`Shift+1`) і панорамування середньою кнопкою або `Пробіл`+перетягування.
- Маршрути стрілок мають явний пріоритет стратегій: `custom → smart → decision → merge → default`.
- Кілька блоків вибираються через `Shift`/`Ctrl`/`Cmd`+клік, усі — через `Ctrl+A` або «Редагування → Виділити всі блоки». Вибір кількох блоків приймають «Вирівняти…» і «Розподілити…» в меню «Редагування», колір і «Видалити вибране»; кожна така дія — один крок undo. Текст редагується лише для одного блока.
- Вирівнювання йде за видимими межами фігур (вершини ромба, скіс паралелограма), змінює одну вісь і не застосовує прив'язку до сітки; розподіл лишає крайні блоки на місці й робить рівні проміжки між краями. Ручні waypoints стрілок не змінюються, маршрути перераховуються так само, як після перетягування.

- Нейтральні фігури («Прямокутник», «Овал», «Текст без рамки») мають типи `rect`, `ellipse`, `text`. Перевірка схеми не робить зауважень до них, але враховує стрілки, що через них проходять.
- Карта знань — це блоки типу `topic`, з'єднані лініями типу `branch` від батька до дитини. Окремої моделі дерева у файлі немає: ієрархію задають лінії, порядок сусідів і бік — позиції. `parseProject` лишає темі одного батька й відкидає кола.
- Карта розташовується сама після кожної дії; центральна тема лишається на місці. Тему не вирівнюють і не сполучають кружечками, лінію гілки окремо не вибирають. Розташування не обминає блоків, що не належать картам.
- Клавіші карти діють, коли вибрано одну тему: `Tab` — підтема, `Enter` — тема поруч, `F2` або набір тексту — перейменувати, `Delete` — видалити гілку, `Alt+↑/↓` — порядок, стрілки — перехід, `Esc` — зняти вибір і повернути `Tab` браузеру. Кнопки теми на панелі роблять те саме. Перетягування на іншу тему або вирізати й вставити переносить гілку.

## Локальні пріоритети

- Не повертати окрему гарячу клавішу для PNG замість `Ctrl+S`: збереження проєкту й експорт мають лишатися різними командами.
- Standard toolbar actions мають мати `data-action`.
- File picker має йти через `OfficeShell.openFilePicker`.
- Наступний продуктовий фокус: простий контрольований auto-layout, після цього — обмежений Mermaid import/export.
- Не ускладнювати ручні waypoints до повного segment-drag без підтвердженої навчальної потреби.

## Локальна структура

- `flowcharts/index.html` — HTML shell редактора.
- `flowcharts/style.css` — локальні стилі редактора.
- `flowcharts/js/runtime.js` — стабільний runtime entrypoint без бізнес-логіки.
- `flowcharts/js/app.js` — boot і shell-adapter (`FlowchartsApp.boot`).
- `flowcharts/js/core.js` — доменна логіка блоків, зв'язків і моделі схеми.
- `flowcharts/js/ui.js` — DOM/UI-шар редактора.
- `flowcharts/js/autosave.js` — локальний controller автозбереження чернетки.
- `flowcharts/js/modals.js` — message/confirm/restore modal helpers.
- `flowcharts/js/editor-utils.js` — чисті утиліти редактора.
- `flowcharts/js/status.js` — dirty/saved badge controller.
- `flowcharts/js/project-io.js` — відкриття й збереження `.artflow` (і старих `.json`), PNG export і project controls.
- `flowcharts/js/svg-export.js` — безпечний нативний SVG export без `foreignObject`; фігури та підписи будуються DOM API, текст призначається через `textContent`. Геометрія фігур і місця підписів збігаються з полотном. PNG — цей самий SVG на білому тлі, намальований на `<canvas>` (`toPng`): подвійна чіткість, але не більше 8192 px на сторону й 4096×4096 px площі. Текст, скорочений на полотні до «…», експортується повністю дрібнішим шрифтом.
- `flowcharts/js/colors.js` — color picker, базові кольори типів і застосування кольору до вибраних фігур.
- `flowcharts/js/connection-selection.js` — вибір стрілок, connection toolbar і modal для підпису.
- `flowcharts/js/connection-waypoints.js` — ручні напрямні точки й ортогональне редагування маршрутів стрілок.
- `flowcharts/js/obstacle-routing.js` — obstacle-aware A* і безпечний зовнішній обхід для великих схем.
- `flowcharts/js/validation.js` — перевірка логіки схеми та панель результатів.
- `flowcharts/js/templates-data.js` / `flowcharts/js/templates.js` — локальні шаблони та галерея вибору.
- `flowcharts/js/palette-dnd.js` — drag-and-drop блоків із палітри на полотно.
- `flowcharts/js/shape-selection.js` — вибір одного чи кількох фігур, зняття вибору, handles основної фігури і синхронізація її кольору.
- `flowcharts/js/shape-arrange.js` — вирівнювання й рівномірний розподіл вибраних фігур за видимими межами одним кроком undo.
- `flowcharts/js/shape-deletion.js` — видалення вибраних фігур, пов'язаних стрілок і очищення полотна.
- `flowcharts/js/shape-text.js` — text modal, збереження тексту фігури й оновлення content/aria-label.
- `flowcharts/js/shape-interactions.js` — pointer/keyboard/hover/long-press bindings для DOM-фігур.
- `flowcharts/js/shape-factory.js` — DOM factory для фігур, initial state record, content node, animation, handles/interactions hooks.
- `flowcharts/js/viewport.js` — zoom, fit-to-view, панорамування з будь-якого місця й deselect на полотні.
- `flowcharts/js/keyboard-shortcuts.js` — global keyboard shortcuts і Escape/Delete cleanup.
- `flowcharts/js/history.js` — undo/redo snapshots, restore flow і history button state.
- `flowcharts/js/menu-actions.js` — main menu action dispatcher і help panel toggle/binding.
- `flowcharts/js/flow-actions.js` — snap toggle, shape add buttons і decision connection modal actions.
- `flowcharts/js/title.js` — синхронізація назви схеми в header/input.
- `flowcharts/js/shape-geometry.js` — geometry helpers для фігур, handles і hit-test.
- `flowcharts/js/shape-placement.js` — розміри фігур, collision check і авто-розміщення.
- `flowcharts/js/handles.js` — SVG handles і temp-line controller для створення зв'язків.
- `flowcharts/js/mindmap.js` — карта знань: дерево з ліній, автоматичне розташування, команди, перетягування й клавіші.
- `flowcharts/js/routing.js` — оркестрація стратегій geometry/routing для стрілок.
- `flowcharts/js/connections-dom.js` — SVG DOM для стрілок, hit-path і підписів.
- `flowcharts/js/editor.js` — orchestration шару редактора й взаємодія між локальними модулями, core та UI.
