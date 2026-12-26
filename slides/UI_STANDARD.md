# UI_STANDARD.md — ПЛЮС Слайди

На вузькому viewport toolbar лишається однорядковим і прокручується горизонтально колесом або дотиком. Градієнт позначає приховане продовження, а активний або сфокусований інструмент автоматично з'являється у видимій області.

Статус: локальний довідник редактора.

Глобальні правила дивись у `../UI_INTEGRATION_GUIDE.md` та `../OFFICE_UI_STANDARD.md`. Архітектурну межу між shared root-шаром і локальним шаром редактора дивись у `../ARCHITECTURE.md`.

## Специфіка

- Тип: редактор презентацій.
- Основні сценарії: створення слайдів, редагування тексту/фігур/зображень, збереження проєкту, PDF/PPTX export і презентаційний режим.
- «Файл → Відкрити приклад» відкриває стартову презентацію «Моя презентація» (`starters/moia-prezentatsiia.artslides.json`, прекеш офлайн) через `parsePresentationText` і `replacePresentation`; незбережену презентацію спершу підтверджуємо.
- Меню: Файл, Редагування, Вставка, Слайд, Перегляд, Допомога.
- Runtime bundle: `slides/js/runtime.js` є стабільним deployed entry.
- Standard commands мають лишатися синхронними між меню, toolbar і hotkeys.

## Локальні пріоритети

- Не перевантажувати постійну панель об'єктним форматуванням.
- File picker для проєктів і зображень має йти через `OfficeUI.openFilePicker` / `OfficeShell.openFilePicker`.
- Зображення додаються лише з локального файла й зберігаються як bounded `data:image`; редактор не завантажує довільні зовнішні image URL.
- Modal-вміст передається як DOM-вузол і не будується з HTML-рядків або імпортованого тексту.
- Не тримати import/export і normalization логіку всередині UI coordinator.
- Розділяти `app.js` поступово: кожен новий файл має мати самостійну доменну межу.

## Друк і PDF

- «Друк», «Експорт у PDF…», Ctrl+P і друк із меню браузера мають один шлях: `mountPrintDeck` складає знімки всіх слайдів у `.print-deck` на сторінці редактора, а `window.print()` відкриває вікно друку. Окремої PDF-бібліотеки немає.
- «Експорт у PDF…» спершу показує підказку: у вікні друку вибрати «Зберегти як PDF». Файл створює браузер, тому редактор не знає, чи його збережено, і не повідомляє про успіх.
- Розмір аркуша задає `@page` у `style.css`; він має збігатися з `STAGE_WIDTH` і `STAGE_HEIGHT`. Один слайд — один аркуш, навіть коли текст виходить за край слайда.
- Текст, фігури, таблиці й діаграми лишаються векторними. Порожні placeholder-и не друкуються, об'єкти з `startHidden` видимі.
- На час друку `document.title` дорівнює назві презентації: браузер пропонує її як ім'я файла. Після `afterprint` колода зникає, а назва сторінки повертається.

## Дія при кліку

- Модель: на тригері `action: { kind: 'show' | 'hide' | 'toggle', targetId }`, на цілі `startHidden`. Нормалізація — `normalizeAction` і `normalizeSlideActions` у `project.js`; копіювання — `remapActionTargets` в `object-commands.js`.
- Ціль — лише інший об'єкт того ж слайда. Дія й посилання взаємовиключні; `startHidden` без чинної дії скидається.
- Кожна операція, що видаляє чи копіює об'єкти (видалення, вставка, Alt+перетягування, дублювання слайда, макет), після зміни викликає `normalizeSlideActions`.
- Показ бере `createSlideSnapshot(slide, { presentation: true })`. Видимість змінюється лише в DOM показу й не записується в модель, історію чи чернетку. PDF, друк і мініатюри показують усі об'єкти.
- Тригер доступний з клавіатури: `role="button"`, `tabindex="0"`, Enter і пробіл.
- PPTX-експорт попереджає, що дії не переносяться.

## Анімація появи

- Модель: `element.animation = { effect: 'appear' | 'fade' | 'fly' | 'zoom', start: 'click' | 'with' | 'after', order }` або `null`; одна поява на об'єкт. Порядок 1…n вирівнює `normalizeSlideAnimations`, яку викликає `normalizeSlideActions`.
- Послідовність показу будує `buildAnimationTimeline`. Видимість у показі — той самий `presentHiddenOverrides`, що й у дій при кліку; ефект — лише CSS-клас, після перемальовування не повторюється.
- Клацання по слайду, →, пробіл і «Далі» показують наступний об'єкт, потім наступний слайд. ← повертає крок; попередній слайд відкривається повним.
- PptxGenJS анімацій не вміє: `createPptxBlob` дописує `<p:timing>` у готовий пакет. Імпорт читає `readAnimations`: незнайомі ефекти входу замінює схожими, а виділення, вихід і рух за траєкторією не переносить і каже про це у звіті.
- Друк, PDF і мініатюри показують усі об'єкти.

## Формат тексту

- Шрифт, розмір, жирний, курсив, підкреслення, закреслення (`style.strike`) і вирівнювання (`left`, `center`, `right`, `justify`) належать усьому блоку.
- Індекси — єдине оформлення частини блока: `element.scripts = [{ start, end, type: 'super' | 'sub' }]` за позиціями в `content`, без перетинів і без розривів рядка. Модель і нормалізація — `text-scripts.js`; текст елемента змінюйте через `spliceElementText`, інакше індекси зсунуться.
- Під час редагування команда діє на виділені символи або на подальший набір (`document.execCommand`, `toggleEditorScript`), а коли вибрано сам об'єкт — на весь текст. Кожна команда — окремий крок Undo.
- Текст поля читає `readTextContainer`: браузер на Enter створює вкладені `<div>`, які `textContent` склеював би.
- У таблицях цих команд немає.

## Макети

- Вісім макетів у `LAYOUTS`. `applyLayoutToSlide` прибирає лише порожні поля. Заповнене поле, що стоїть точно на місці попереднього макета, переходить на місце нового разом із типовим оформленням; пересунуте лишається на місці. Зайві заповнені поля не видаляються.

## Пошук і заміна

- Ctrl+F і Ctrl+H, «Редагування → Знайти… / Замінити…». Шукає в тексті полів і фігур, комірках таблиць і нотатках; порожні поля-підказки, підписи діаграм і описи зображень пропускає.
- `text-find.js` — чистий пошук і заміна в моделі, `find-dialog.js` — вікно й підсвітка через CSS Highlight API, яка не змінює DOM.
- «Замінити всі» — один крок Undo. Заміну, що перевищила б ліміт довжини, пропускаємо й кажемо про це.

## Низький екран

- `@media (max-height: 420px) and (min-width: 480px)` у `shell-overrides.css`: шапка й меню в одному рядку, список слайдів — вузький стовпець ліворуч. Умова ширини не дає правилам спрацювати на вертикальному телефоні з відкритою клавіатурою. Той самий вираз у `fitStageToWorkspace` зменшує поля довкола слайда.
- Рядок стану там прихований, тож повідомлення `setStatusRight` на 4 с спливає над полотном (клас `fresh`).
- Слайд у показі має сталі 960×540; `fitPresentationSlide` зменшує його, коли екран вужчий або нижчий.
- На ширині 1200–1500 px панель ховає трикутник, поворот і дублювання (вони є в меню), щоб ряд вміщався без прокручування.

## Локальна структура

- `slides/index.html` — HTML shell редактора.
- `slides/style.css` — локальні стилі редактора.
- `slides/js/animations.js` — модель появи, послідовність показу, розмітка PowerPoint; `slides/js/animation-dialog.js` — її вікно.
- `slides/js/runtime.js` — стабільний module entrypoint, який лише піднімає застосунок.
- `slides/js/app.js` — coordinator для `SlidesApp.boot`, shell-adapter, command dispatch, stage UI та взаємодій.
- `slides/js/chart-controller.js` — вставлення й редагування діаграм через callbacks coordinator-а.
- `slides/js/chart-element.js` — модель, нормалізація, bounded data parser і спільний SVG-рендер діаграм.
- `slides/js/project.js` — нормалізація презентації та елементів, збереження `.artslides.json`, парсинг відкритих файлів.
- `slides/js/element-rendering.js` — спільні visual text styles і SVG-геометрія фігур stage/export.
- `slides/js/image-geometry.js` — спільна crop-геометрія stage та export.
- `slides/js/object-commands.js` — чисті правила групування, вирівнювання та розподілу.
- `slides/js/presentation-design.js` — чисті доменні операції застосування тем і макетів.
- `slides/js/pptx-export.js` — ізольований adapter для контрольованого PPTX export; не володіє моделлю редактора.
- `slides/js/pptx-import.js` — пілот PPTX Import Lite: безпечне читання ZIP/XML і обмеженої підмножини PresentationML у нову нормалізовану модель зі звітом втрат; групи розкладаються на окремі об’єкти, перехід слайда зводиться до одного з чотирьох власних; не змінює стан редактора. Контракт, ліміти й результати — `slides/PPTX_IMPORT_PILOT.md`.
- `slides/js/slide-list.js` — список слайдів, thumbnails, reorder, move/duplicate/delete actions.
- `slides/js/stage-renderer.js` — рендеринг сцени, елементів, handles і selected-state.
- `slides/js/table-controller.js` — table-specific selection, clipboard, modal і command orchestration через callbacks coordinator-а.
- `slides/js/table-element.js` — модель, нормалізація, доменні операції та DOM-рендер таблиць.
- `slides/js/text-find.js`, `slides/js/find-dialog.js` — пошук і заміна в презентації та її вікно.
- `slides/js/text-scripts.js` — модель верхніх і нижніх індексів.
- `slides/js/text-list.js` — безпечне створення, рендеринг і читання маркованих/нумерованих текстових блоків.
- `slides/js/stage-interactions.js` — pointer interactions для drag/resize.
- `slides/js/modal-ui.js` — modal open/close/info/confirm поведінка.
- `slides/js/state.js` — локальний state, selected element, serialization.
- `slides/js/history.js` — undo/redo.
- `slides/js/storage.js` — draft autosave в IndexedDB (фолбек на localStorage).
- `slides/js/templates.js` — створення слайдів, елементів і макетів.
- `slides/js/export.js` — snapshots, друк і PDF через друк браузера.
- `slides/js/utils.js` — DOM, file і utility helpers.

## Поточна оцінка технічного боргу

Готові «шаблони» руйнівно замінюють вміст поточного слайда та встановлюють
`slide.layout = blank`. «Макет слайда» є окремою неруйнівною операцією над типізованими
placeholder-слотами.

History використовує повні відокремлені snapshot-и з лімітом `MAX_HISTORY=80` і бюджетом
пам'яті: undo і redo разом не більші за 256 МБ і чверть ліміту heap браузера
(`HISTORY_BUDGET_BYTES`, `HISTORY_HEAP_SHARE`). Першими відкидаються найстаріші кроки,
щойно записаний крок лишається навіть тоді, коли один знімок більший за бюджет.
Знімок робиться однією серіалізацією, а для порівняння з попереднім кроком тримається JSON
лише вершини undo. Знімки в стеках незмінні, тож `replacePresentation` зберігає на відкат
посилання на стеки, а не JSON-копію (на презентації з фото вона перевищувала довжину рядка V8).

Повний `renderSlideList()` потрібен для теми, навігації та структурних змін списку слайдів.
Локальні зміни об'єктів поточного слайда мають оновлювати лише його мініатюру через
`renderCurrentSlideThumbnail()`, щоб не перебудовувати DOM сусідніх карток.

Відкладений autosave не має відроджувати очищену чернетку або перезаписувати новіший status.
Перед повною заміною документа pending autosave скасовується, а завершення старих записів
ігноруються через покоління autosave-запитів.

`slides/js/app.js` лишається найбільшим coordinator-файлом, але з нього вже винесено project file layer, slide list, stage rendering, stage interactions, modal UI, table-specific orchestration та PPTX export. Залишкові змішані ролі: menu/color popover UI, presentation mode, object commands і частина toolbar state. Наступні зміни варто робити через стабілізацію сценаріїв або точкове винесення одного з цих шарів.
