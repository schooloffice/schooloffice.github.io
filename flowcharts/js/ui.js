(function () {
  'use strict';

  function openModal(modal) {
    if (window.OfficeUI?.openModal?.(modal)) return;
    modal?.classList.remove('hidden');
    modal?.classList.add('active');
    modal?.setAttribute('aria-hidden', 'false');
  }

  function closeModal(modal) {
    if (window.OfficeUI?.closeModal?.(modal)) return;
    modal?.classList.remove('active');
    modal?.classList.remove('hidden');
    modal?.setAttribute('aria-hidden', 'true');
  }

  function initMenus(onAction) {
    let openMenuName = null;

    function closeMenus() {
      openMenuName = null;
      document.querySelectorAll('.menu-dropdown.open').forEach((dropdown) => dropdown.classList.remove('open'));
      document.querySelectorAll('.menu-title').forEach((title) => title.setAttribute('aria-expanded', 'false'));
    }

    function openMenu(name) {
      closeMenus();
      openMenuName = name;
      document.querySelector(`.menu-title[data-menu="${name}"]`)?.setAttribute('aria-expanded', 'true');
      document.querySelector(`.menu-dropdown[data-menu="${name}"]`)?.classList.add('open');
    }

    document.querySelectorAll('.menu-title').forEach((title) => {
      title.addEventListener('click', (event) => {
        event.stopPropagation();
        const name = title.dataset.menu;
        if (!name) return;
        if (openMenuName === name) closeMenus();
        else openMenu(name);
      });
    });

    document.querySelectorAll('.menu-item[data-action]').forEach((item) => {
      item.addEventListener('click', (event) => {
        event.stopPropagation();
        closeMenus();
        onAction?.(item.dataset.action);
      });
    });

    document.addEventListener('click', (event) => {
      if (!event.target.closest('.menu-item-wrap')) closeMenus();
    });

    document.addEventListener('office:overlayclose', (event) => {
      if (event.detail?.type === 'menu') openMenuName = null;
    });

    return { closeMenus, openMenu };
  }

  function renderHelpPanelContent(helpPanel) {
    const stepsWrap = helpPanel?.querySelector('.help-steps');
    if (!stepsWrap) return;
    stepsWrap.innerHTML = `
      <div class="help-step"><span class="step-num">1</span><span><strong>Додати блок</strong> — натисніть потрібну фігуру в лівій панелі <strong>Блоки</strong>.</span></div>
      <div class="help-step"><span class="step-num">2</span><span><strong>Змінити текст</strong> — двічі натисніть на блок або виділіть його і натисніть кнопку <strong>Текст</strong> на верхній панелі.</span></div>
      <div class="help-step"><span class="step-num">3</span><span><strong>З'єднати стрілкою</strong> — наведіть на блок і потягніть від білого кружечка до іншого блока. Для ромба: <span style="color:#15803d">Так</span> виходить ліворуч, <span style="color:#b91c1c">Ні</span> — праворуч.</span></div>
      <div class="help-step"><span class="step-num">4</span><span><strong>Підписати стрілку</strong> — виділіть стрілку і натисніть <strong>Підпис</strong> на верхній панелі.</span></div>
      <div class="help-step"><span class="step-num">5</span><span><strong>Маршрут стрілки</strong> — виділіть стрілку і натисніть <strong>Маршрут</strong> або клавішу <strong>R</strong>. Для циклів використовуйте обхід ліворуч або праворуч.</span></div>
      <div class="help-step"><span class="step-num">6</span><span><strong>Колір блока</strong> — виділіть блок і натисніть потрібний колір у лівій панелі <strong>Кольори</strong>.</span></div>
      <div class="help-step"><span class="step-num">7</span><span><strong>Перемістити блок</strong> — тягніть мишею або пальцем. Увімкнена сітка допоможе розміщувати все рівно.</span></div>
      <div class="help-step"><span class="step-num">8</span><span><strong>Прив'язка до сітки</strong> — кнопка <strong><i class="oi oi-grid-3x3"></i></strong> на верхній панелі або клавіша <strong>G</strong>. Коли кнопка підсвічена — прив'язка увімкнена.</span></div>
      <div class="help-step"><span class="step-num">9</span><span><strong>Масштаб</strong> — кнопки <strong>−</strong>, <strong>+</strong>, <strong>100%</strong> на верхній панелі або колесо миші.</span></div>
      <div class="help-step"><span class="step-num">10</span><span><strong>Файл</strong> — кнопки <strong>Новий</strong>, <strong>Відкрити</strong> і <strong>Зберегти</strong> є на верхній панелі, а також у меню <strong>Файл</strong>. Проєкт зберігається у файл <strong>.artflow</strong>, старі файли .json теж відкриваються. Експорт PNG і SVG — у меню <strong>Файл</strong>.</span></div>
      <div class="help-step"><span class="step-num">11</span><span><strong>Шаблони</strong> — меню <strong>Файл → Приклади схем…</strong> дає готові заготовки: лінійний алгоритм, розгалуження, цикл та інші.</span></div>
      <div class="help-step"><span class="step-num">12</span><span><strong>Перевірити схему</strong> — меню <strong>Редагування → Перевірити схему</strong> знаходить типові помилки (немає «Початку», недосяжні блоки, умова без гілки «Так/Ні»). Натисніть на знахідку, щоб побачити проблемний блок.</span></div>
      <div class="help-step"><span class="step-num">13</span><span><strong>Перетягнути блок</strong> — фігуру з лівої панелі можна не лише натиснути, а й перетягнути одразу в потрібне місце полотна.</span></div>
      <div class="help-step"><span class="step-num">14</span><span><strong>Маршрут стрілки вручну</strong> — виділіть стрілку й тягніть рожеві кружечки на ній, щоб задати власний шлях. Режим <strong>Розумний обхід</strong> (кнопка <strong>Маршрут</strong> або <strong>R</strong>) сам огинає блоки.</span></div>
      <div class="help-step"><span class="step-num">15</span><span><strong>Вмістити схему</strong> — кнопка <strong><i class="oi oi-maximize"></i></strong> або <strong>Shift+1</strong> показує всю схему. Утримуйте <strong>Пробіл</strong> чи середню кнопку миші, щоб рухати полотно.</span></div>
      <div class="help-step"><span class="step-num">16</span><span><strong>Вирівняти блоки</strong> — виберіть кілька блоків через <strong>Shift+клік</strong> (або всі — <strong>Ctrl+A</strong>) і оберіть в меню <strong>Редагування</strong> пункт <strong>Вирівняти…</strong> чи <strong>Розподілити…</strong>. Стрілки перебудуються самі, а <strong>Ctrl+Z</strong> поверне все одним кроком.</span></div>
      <div class="help-step"><span class="step-num">17</span><span><strong>Карта знань</strong> — меню <strong>Вставка → Карта знань</strong> або готовий приклад у меню <strong>Файл → Приклади схем…</strong>. Виберіть тему: <strong>Tab</strong> додає підтему, <strong>Enter</strong> — тему поруч, <strong>F2</strong> змінює текст, <strong>Delete</strong> видаляє гілку, <strong>Alt+↑/↓</strong> змінює порядок. Ті самі дії є кнопками на верхній панелі. Щоб перенести гілку, перетягніть її на іншу тему. Карта розташовується сама.</span></div>
      <div class="help-step"><span class="step-num">18</span><span><strong>Нейтральні фігури</strong> — <strong>Прямокутник</strong>, <strong>Овал</strong> і <strong>Текст</strong> підходять для класифікації, мереж і процесів. Перевірка схеми не вимагає від них правил алгоритму.</span></div>
      <div class="help-step help-block-types"><span class="step-num">19</span><span><strong>Типи блоків</strong><br>
        <strong>Початок / Кінець</strong> — коли треба показати, де алгоритм починається й де завершується.<br>
        <strong>Дія</strong> — коли виконується крок: обчислити, намалювати, зробити.<br>
        <strong>Умова</strong> — коли є запитання з відповідями «Так» або «Ні».<br>
        <strong>Ввід / Вивід</strong> — коли треба отримати дані або показати результат.<br>
        <strong>Підпрограма</strong> — коли крок є окремим алгоритмом зі своєю назвою.<br>
        <strong>З'єднувач</strong> — коли треба сполучити частини схеми без довгої стрілки.<br>
        Готові приклади є в меню <strong>Файл → Приклади схем…</strong>.</span></div>
    `;
  }

  window.ArtSchemesUI = {
    openModal,
    closeModal,
    initMenus,
    renderHelpPanelContent,
  };
}());
