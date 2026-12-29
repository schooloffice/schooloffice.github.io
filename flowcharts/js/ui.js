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
      <div class="help-step"><span class="step-num">3</span><span><strong>Стрілка</strong> показує напрямок, а <strong>Лінія</strong> об’єднує елементи в групи. Натисніть потрібну кнопку, потім перший і другий блоки. Якщо другого ще немає, виберіть його на панелі блоків. Для стрілки від ромба виберіть гілку «Так» або «Ні». Можна також натиснути білий кружечок або потягнути від нього стрілку.</span></div>
      <div class="help-step"><span class="step-num">4</span><span><strong>Змінити з’єднання</strong> — натисніть на нього й виберіть «Зробити лінією» або «Зробити стрілкою». Стрілка йде від першого блока до другого в тому порядку, у якому ви їх з’єднали. Щоб додати текст, натисніть «Підпис».</span></div>
      <div class="help-step"><span class="step-num">5</span><span><strong>Розвернути стрілку</strong> — натисніть стрілку, потім «Розвернути». Якщо тепер вона виходить з ромба, оберіть «Так» або «Ні». Щоб змінити шлях між блоками, натисніть «Маршрут» або R.</span></div>
      <div class="help-step"><span class="step-num">6</span><span><strong>Колір блока</strong> — виділіть блок і натисніть потрібний колір у лівій панелі <strong>Кольори</strong>.</span></div>
      <div class="help-step"><span class="step-num">7</span><span><strong>Перемістити блок</strong> — тягніть мишею або пальцем. Увімкнена сітка допоможе розміщувати все рівно.</span></div>
      <div class="help-step"><span class="step-num">8</span><span><strong>Прив'язка до сітки</strong> — кнопка <strong><i class="oi oi-grid-3x3"></i></strong> на верхній панелі або клавіша <strong>G</strong>. Коли кнопка підсвічена — прив'язка увімкнена.</span></div>
      <div class="help-step"><span class="step-num">9</span><span><strong>Масштаб</strong> — кнопки <strong>−</strong>, <strong>+</strong>, <strong>100%</strong> на верхній панелі або колесо миші.</span></div>
      <div class="help-step"><span class="step-num">10</span><span><strong>Файл</strong> — кнопки <strong>Новий</strong>, <strong>Відкрити</strong> і <strong>Зберегти</strong> є на верхній панелі, а також у меню <strong>Файл</strong>. Проєкт зберігається у файл <strong>.artflow</strong>, старі файли .json теж відкриваються. Експорт PNG і SVG — у меню <strong>Файл</strong>.</span></div>
      <div class="help-step"><span class="step-num">11</span><span><strong>Шаблони</strong> — меню <strong>Файл → Приклади схем…</strong> дає готові заготовки: лінійний алгоритм, розгалуження, цикл та інші.</span></div>
      <div class="help-step"><span class="step-num">12</span><span><strong>Перевірити схему</strong> — меню <strong>Редагування → Перевірити схему</strong> знаходить типові помилки (немає «Початку», недосяжні блоки, умова без гілки «Так/Ні»). Натисніть на знахідку, щоб побачити проблемний блок.</span></div>
      <div class="help-step"><span class="step-num">13</span><span><strong>Перетягнути блок</strong> — фігуру з лівої панелі можна не лише натиснути, а й перетягнути одразу в потрібне місце полотна.</span></div>
      <div class="help-step"><span class="step-num">14</span><span><strong>Маршрут з’єднання вручну</strong> — виділіть стрілку й тягніть рожеві кружечки на ній, щоб задати власний шлях. Режим <strong>Розумний обхід</strong> (кнопка <strong>Маршрут</strong> або <strong>R</strong>) сам огинає блоки.</span></div>
      <div class="help-step"><span class="step-num">15</span><span><strong>Рухати полотно</strong> — виберіть «Рука» або тримайте пробіл чи середню кнопку миші. Щоб побачити всю схему, натисніть <i class="oi oi-maximize"></i> або <strong>Shift+1</strong>.</span></div>
      <div class="help-step"><span class="step-num">16</span><span><strong>Перемістити групу</strong> — виберіть «Рамка» і тягніть від порожнього місця. Захопіть середини потрібних блоків. Потягніть один з них — решта рухатиметься разом зі стрілками. Shift додає блоки до вибору. Esc скасовує рух, Ctrl+Z повертає групу на місце. У меню «Редагування» блоки можна вирівняти й розподілити.</span></div>
      <div class="help-step"><span class="step-num">17</span><span><strong>Карта знань</strong> — меню <strong>Вставка → Карта знань</strong> або готовий приклад у меню <strong>Файл → Приклади схем…</strong>. Виберіть тему: <strong>Tab</strong> додає підтему, <strong>Enter</strong> — тему поруч, <strong>F2</strong> змінює текст, <strong>Delete</strong> видаляє гілку, <strong>Alt+↑/↓</strong> змінює порядок. Ті самі дії є кнопками на верхній панелі. Щоб перенести гілку, перетягніть її на іншу тему. Карта розташовується сама.</span></div>
      <div class="help-step"><span class="step-num">18</span><span><strong>Нейтральні фігури</strong> — <strong>Прямокутник</strong>, <strong>Овал</strong> і <strong>Текст</strong> підходять для класифікації, мереж і процесів. Перевірка схеми не вимагає від них правил алгоритму.</span></div>
      <div class="help-step"><span class="step-num">19</span><span><strong>Пройти</strong> — почніть з блока «Початок». Рухайтеся стрілками клавіатури ← і → або кнопками «Назад» і «Далі». У ромбі самі оберіть «Так» чи «Ні». Щоб повернутися до редагування, натисніть «До схеми» або Esc.</span></div>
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

  function bindMermaidDialog(collect, load) {
    const modal = document.getElementById('mermaid-modal');
    const input = document.getElementById('mermaid-text');
    const status = document.getElementById('mermaid-status');
    const format = window.FlowchartsMermaid;
    const close = () => {
      closeModal(modal);
      if (modal.contains(document.activeElement)) document.querySelector('.workspace').focus();
    };
    document.getElementById('mermaid-close').addEventListener('click', close);
    modal.addEventListener('keydown', event => {
      if (event.key === 'Tab') return;
      event.stopPropagation();
      if (event.key === 'Escape') close();
    });
    input.addEventListener('input', () => { status.textContent = ''; });
    document.getElementById('mermaid-copy').addEventListener('click', async () => {
      input.select();
      try {
        await navigator.clipboard.writeText(input.value);
        status.textContent = 'Текст скопійовано.';
      } catch {
        status.textContent = 'Натисніть Ctrl+C, щоб скопіювати виділений текст.';
      }
    });
    document.getElementById('mermaid-import').addEventListener('click', () => {
      let project;
      try {
        project = format.parse(input.value);
      } catch (error) {
        status.textContent = error.message;
        input.focus();
        return;
      }
      close();
      load(project);
    });
    return () => {
      const project = collect();
      input.value = '';
      status.textContent = '';
      try {
        if (project.shapes.length) input.value = format.serialize(project);
      } catch (error) {
        status.textContent = error.message;
      }
      openModal(modal);
      input.focus();
      input.select();
    };
  }

  window.ArtSchemesUI = {
    bindMermaidDialog,
    openModal,
    closeModal,
    initMenus,
    renderHelpPanelContent,
  };
}());
