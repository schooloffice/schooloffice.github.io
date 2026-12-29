(function () {
  'use strict';

  // Читаємо граф без виконання тексту блоків. Кожне натискання проходить одну стрілку.
  function createWalkthrough({ state, core, canvas, canvasContainer, showMessageModal, focusShape, stopLinking }) {
    const bar = document.getElementById('walk-bar');
    const start = document.getElementById('walk-start');
    const hint = document.getElementById('walk-hint');
    const buttons = Object.fromEntries(Array.from(bar.querySelectorAll('button'), b => [b.dataset.walk, b]));
    let walk = null;

    function center() {
      if (!walk) return;
      const box = walk.element.getBoundingClientRect();
      const view = canvasContainer.getBoundingClientRect();
      canvasContainer.scrollLeft += box.left + box.width / 2 - view.left - view.width / 2;
      canvasContainer.scrollTop += box.top + box.height / 2 - view.top - view.height / 2;
    }

    function render() {
      const { visits, nodes, outgoing } = walk;
      const visit = visits[visits.length - 1];
      const shape = nodes.get(visit.id);
      walk.element?.classList.remove('walk-current');
      walk.line?.classList.remove('walk-line');
      walk.element = document.getElementById(shape.id);
      walk.element.classList.add('walk-current');
      walk.line = visit.arrow ? document.getElementById(visit.arrow) : null;
      walk.line?.classList.add('walk-line');

      const end = core.isEndShape(shape);
      const decision = shape.type === 'decision';
      const edges = outgoing.get(shape.id);
      document.getElementById('walk-count').textContent = 'Крок ' + visits.length;
      document.getElementById('walk-text').textContent = shape.textRaw || 'Блок без підпису';
      buttons.back.disabled = visits.length === 1;
      buttons.yes.hidden = buttons.no.hidden = !decision;
      buttons.next.hidden = end || decision;
      buttons.next.disabled = edges.length !== 1;
      buttons.yes.disabled = edges.filter(c => c.type === 'yes').length !== 1;
      buttons.no.disabled = edges.filter(c => c.type === 'no').length !== 1;
      let message = 'Прочитайте крок і натисніть «Далі».';
      if (end) message = 'Алгоритм завершено.';
      else if (decision) {
        const issues = [];
        for (const [type, label] of [['yes', 'Так'], ['no', 'Ні']]) {
          const count = edges.filter(c => c.type === type).length;
          if (!count) issues.push('Немає гілки «' + label + '».');
          if (count > 1) issues.push('Кілька гілок «' + label + '».');
        }
        message = issues.join(' ') || 'Чи виконується умова? Виберіть відповідь.';
      } else if (!edges.length) message = 'Немає виходу. Поверніться до схеми й додайте стрілку.';
      else if (edges.length > 1) message = 'Кілька виходів. Для вибору шляху потрібен блок «Умова».';
      else if (visits.length === 1) message = 'Рухайтеся за стрілками. На умовах ви самі обираєте відповідь.';
      hint.textContent = message;
      walk.blocked = !end && (decision ? buttons.yes.disabled || buttons.no.disabled : buttons.next.disabled);
      center();
      const primary = decision ? [buttons.yes, buttons.no] : [buttons.next];
      (primary.find(b => !b.disabled && !b.hidden) || (end ? buttons.restart : buttons.exit)).focus({ preventScroll: true });
    }

    function enter() {
      if (walk || state.connDrag || state.activeShape) return;
      stopLinking();
      const starts = state.shapes.filter(core.isStartShape);
      if (starts.length !== 1) {
        showMessageModal(starts.length
          ? 'Залиште один блок «Початок», щоб було зрозуміло, звідки починати.'
          : 'Для проходження алгоритму додайте блок «Початок / Кінець» із текстом «Початок».');
        return;
      }
      const nodes = new Map(state.shapes.map(shape => [shape.id, shape]));
      const outgoing = new Map(state.shapes.map(shape => [shape.id, []]));
      for (const edge of state.connections) {
        if (core.isFlowArrow(edge) && nodes.has(edge.to)) outgoing.get(edge.from)?.push(edge);
      }
      walk = {
        nodes, outgoing, visits: [{ id: starts[0].id }],
        left: canvasContainer.scrollLeft, top: canvasContainer.scrollTop
      };
      document.body.classList.add('walk-active');
      canvas.inert = true;
      bar.hidden = false;
      render();
    }

    function exit() {
      if (!walk) return;
      const { element, line, left, top, blocked } = walk;
      walk = null;
      element.classList.remove('walk-current');
      line?.classList.remove('walk-line');
      bar.hidden = true;
      canvas.inert = false;
      document.body.classList.remove('walk-active');
      canvasContainer.scrollLeft = left;
      canvasContainer.scrollTop = top;
      if (blocked) focusShape(element.id);
      start.focus({ preventScroll: true });
    }

    function move(action) {
      if (!walk || buttons[action]?.disabled || buttons[action]?.hidden) return;
      const { visits, outgoing } = walk;
      if (action === 'exit') return exit();
      if (action === 'restart') visits.length = 1;
      else if (action === 'back') visits.pop();
      else {
        const edges = outgoing.get(visits[visits.length - 1].id);
        const arrow = action === 'next' ? edges[0] : edges.find(c => c.type === action);
        if (!arrow) return;
        visits.push({ id: arrow.to, arrow: arrow.id });
      }
      render();
    }

    start.addEventListener('click', enter);
    for (const [action, button] of Object.entries(buttons)) button.addEventListener('click', () => move(action));
    window.addEventListener('resize', center);
    window.addEventListener('keydown', event => {
      if (!walk) return;
      event.stopImmediatePropagation();
      if ((event.repeat && (event.key === 'Enter' || event.key === ' ')) ||
          ((event.ctrlKey || event.metaKey) && event.code === 'KeyS')) event.preventDefault();
      const action = { Escape: 'exit', ArrowLeft: 'back', ArrowRight: 'next' }[event.key];
      if (action && !event.altKey && !event.ctrlKey && !event.metaKey) {
        event.preventDefault();
        if (!event.repeat) move(action);
      }
    }, true);
    // Навіть вставлення з системного меню не має змінювати схему під час проходження.
    for (const name of ['paste', 'cut', 'copy', 'contextmenu']) {
      window.addEventListener(name, event => {
        if (walk) event.stopImmediatePropagation();
      }, true);
    }
  }

  window.FlowchartsWalkthrough = { createWalkthrough };
})();
