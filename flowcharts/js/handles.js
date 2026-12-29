(function () {
  'use strict';

  const SVG_NS = 'http://www.w3.org/2000/svg';
  const HANDLE_SIDES = ['top', 'right', 'bottom', 'left'];

  function createHandlesController({
    svgLayer,
    state,
    getHandlePositions,
    clientToCanvas,
    findShapeAt,
    getShapeData,
    onDirectConnect,
    onDecisionConnect,
    onContinue,
    isPanGesture,
  } = {}) {
    const handleGroups = Object.create(null);
    const canvas = svgLayer.parentElement;
    const linkButton = document.getElementById('link-blocks');
    const hint = document.getElementById('link-hint');
    const lineButton = document.getElementById('link-line');
    let linking = null;
    let source = null;

    function stopLinking() {
      source?.classList.remove('link-source');
      source = null;
      linking = null;
      canvas.classList.remove('linking');
      linkButton.setAttribute('aria-pressed', 'false');
      lineButton.setAttribute('aria-pressed', 'false');
      hint.hidden = true;
    }

    function beginLinking(fromEl, mode = 'arrow') {
      linking = mode;
      source = fromEl;
      canvas.classList.add('linking');
      source?.classList.add('link-source');
      linkButton.setAttribute('aria-pressed', String(mode === 'arrow'));
      lineButton.setAttribute('aria-pressed', String(mode === 'line'));
      hint.hidden = false;
      hint.querySelector('span').textContent = source
        ? 'Виберіть другий блок на схемі або додайте новий з панелі блоків.'
        : mode === 'line' ? 'Виберіть два блоки, щоб з’єднати їх лінією без стрілки.'
          : 'Виберіть блок, з якого виходить стрілка.';
    }

    function finishLink(fromEl, toEl, mode) {
      if (!fromEl?.isConnected || !toEl || fromEl === toEl || toEl.classList.contains('topic')) return;
      if (mode === 'line') onDirectConnect?.({ fromEl, toEl, type: 'line' });
      else if (getShapeData?.(fromEl.id)?.type === 'decision') onDecisionConnect?.({ fromEl, toEl });
      else onDirectConnect?.({ fromEl, toEl });
    }

    function pick(target) {
      if (target.classList.contains('topic')) {
        hint.querySelector('span').textContent = 'Для карти знань скористайтеся кнопкою «Підтема».';
      } else if (!source) {
        beginLinking(target, linking);
      } else if (target === source) {
        hint.querySelector('span').textContent = 'Виберіть інший блок.';
      } else {
        const from = source;
        const mode = linking;
        stopLinking();
        finishLink(from, target, mode);
      }
    }

    for (const [button, mode] of [[linkButton, 'arrow'], [lineButton, 'line']]) {
      button.addEventListener('click', () => linking === mode ? stopLinking() : beginLinking(source, mode));
    }
    hint.querySelector('button').addEventListener('click', stopLinking);
    const palette = document.querySelector('.left-sidebar');
    palette.addEventListener('click', event => {
      const button = event.target.closest('.shape-button');
      if (!source || !button) return;
      event.stopPropagation();
      const from = source;
      const mode = linking;
      stopLinking();
      if (button.dataset.shape === 'topic') return;
      onContinue(from, button.dataset.shape, mode);
    }, true);
    document.addEventListener('pointerdown', event => {
      if (!linking || linkButton.contains(event.target) || lineButton.contains(event.target) || hint.contains(event.target)) return;
      if (source && event.target.closest('.shape-button:not([data-shape="topic"])')) {
        event.stopPropagation();
        return;
      }
      if (!canvas.contains(event.target) || !event.target.closest('.shape')) {
        stopLinking();
        return;
      }
      // Поки обираємо пару, не починаємо перетягування чи редагування блока.
      event.stopPropagation();
    }, true);
    canvas.addEventListener('click', event => {
      const target = event.target.closest('.shape');
      if (!linking || !target) return;
      event.stopPropagation();
      pick(target);
    }, true);
    document.addEventListener('keydown', event => {
      if (event.key === 'Escape' && state.connDrag) {
        state.connDrag = null;
        tempLine.style.display = 'none';
      }
      if (!linking) return;
      if (event.key === 'Escape') {
        event.stopImmediatePropagation();
        const button = linking === 'line' ? lineButton : linkButton;
        stopLinking();
        button.focus();
      } else if (event.target.closest?.('.shape') && ['Enter', ' '].includes(event.key)) {
        event.preventDefault();
        event.stopImmediatePropagation();
        pick(event.target.closest('.shape'));
      } else if (event.ctrlKey || event.metaKey || event.key === 'Delete' || event.key === 'Backspace') stopLinking();
    }, true);

    const tempLine = document.createElementNS(SVG_NS, 'line');
    tempLine.setAttribute('stroke', '#4361ee');
    tempLine.setAttribute('stroke-width', '2.5');
    tempLine.setAttribute('stroke-dasharray', '8 5');
    tempLine.setAttribute('marker-end', 'url(#arrowhead)');
    tempLine.style.display = 'none';
    tempLine.style.pointerEvents = 'none';
    svgLayer.appendChild(tempLine);

    function updateHandleGroup(shapeId) {
      const el = document.getElementById(shapeId);
      const group = handleGroups[shapeId];
      if (!el || !group) return;
      const pts = getHandlePositions(el);
      const hitCircles = group.querySelectorAll('.conn-handle-hit-area');
      const visualCircles = group.querySelectorAll('.conn-handle-visual');
      HANDLE_SIDES.forEach((pos, index) => {
        if (hitCircles[index]) {
          hitCircles[index].setAttribute('cx', pts[pos].x);
          hitCircles[index].setAttribute('cy', pts[pos].y);
        }
        if (visualCircles[index]) {
          visualCircles[index].setAttribute('cx', pts[pos].x);
          visualCircles[index].setAttribute('cy', pts[pos].y);
        }
      });
    }

    function onHandlePointerDown(event) {
      if (state.connDrag) return;
      if (event.button !== 0 && event.pointerType === 'mouse') return;
      if (isPanGesture?.(event)) return; // let middle-button / Space-drag pan
      event.preventDefault();
      event.stopPropagation();

      const shapeId = this.dataset.shapeId;
      const pos = this.dataset.pos;
      const shapeEl = document.getElementById(shapeId);
      if (!shapeEl) return;

      const startPt = getHandlePositions(shapeEl)[pos];
      tempLine.setAttribute('x1', startPt.x);
      tempLine.setAttribute('y1', startPt.y);
      tempLine.setAttribute('x2', startPt.x);
      tempLine.setAttribute('y2', startPt.y);
      tempLine.style.display = '';
      state.connDrag = { fromShapeId: shapeId };

      try { this.setPointerCapture(event.pointerId); } catch { /* pointer вже неактивний */ }

      const onMove = (moveEvent) => {
        const pt = clientToCanvas(moveEvent.clientX, moveEvent.clientY);
        tempLine.setAttribute('x2', pt.x);
        tempLine.setAttribute('y2', pt.y);
      };

      const onUp = (upEvent) => {
        this.removeEventListener('pointermove', onMove);
        this.removeEventListener('pointerup', onUp);
        this.removeEventListener('pointercancel', onUp);
        tempLine.style.display = 'none';

        if (!state.connDrag) return;
        const fromId = state.connDrag.fromShapeId;
        state.connDrag = null;
        if (upEvent.type === 'pointercancel') return;

        if (Math.hypot(upEvent.clientX - event.clientX, upEvent.clientY - event.clientY) < 7) {
          beginLinking(shapeEl);
          return;
        }

        const pt = clientToCanvas(upEvent.clientX, upEvent.clientY);
        const targetEl = findShapeAt(pt.x, pt.y, fromId);
        if (!targetEl || targetEl.id === fromId) return;

        finishLink(shapeEl, targetEl);
      };

      this.addEventListener('pointermove', onMove);
      this.addEventListener('pointerup', onUp);
      this.addEventListener('pointercancel', onUp);
    }

    function attachHandleListeners(shapeId) {
      const group = handleGroups[shapeId];
      if (!group) return;
      group.querySelectorAll('.conn-handle-hit-area').forEach(circle => {
        circle.addEventListener('pointerdown', onHandlePointerDown);
      });
    }

    function createHandleGroup(shapeEl) {
      // Теми карти з'єднує сама карта; кружечки лише закривали б їх від дотику й перетягування.
      if (shapeEl.classList.contains('topic')) return null;
      const group = document.createElementNS(SVG_NS, 'g');
      group.dataset.shapeId = shapeEl.id;

      HANDLE_SIDES.forEach(pos => {
        const hitCircle = document.createElementNS(SVG_NS, 'circle');
        hitCircle.setAttribute('r', '22');
        hitCircle.setAttribute('fill', 'transparent');
        hitCircle.setAttribute('stroke', 'none');
        hitCircle.classList.add('conn-handle', 'conn-handle-hit-area');
        hitCircle.dataset.shapeId = shapeEl.id;
        hitCircle.dataset.pos = pos;
        group.appendChild(hitCircle);

        const visualCircle = document.createElementNS(SVG_NS, 'circle');
        visualCircle.setAttribute('r', '10');
        visualCircle.setAttribute('fill', 'white');
        visualCircle.setAttribute('stroke', '#4361ee');
        visualCircle.setAttribute('stroke-width', '3');
        visualCircle.classList.add('conn-handle', 'conn-handle-visual');
        visualCircle.dataset.shapeId = shapeEl.id;
        visualCircle.dataset.pos = pos;
        visualCircle.style.pointerEvents = 'none';
        group.appendChild(visualCircle);
      });

      svgLayer.appendChild(group);
      handleGroups[shapeEl.id] = group;
      updateHandleGroup(shapeEl.id);
      attachHandleListeners(shapeEl.id);
      return group;
    }

    function showHandlesForShape(shapeId) {
      Object.values(handleGroups).forEach(group => {
        group.querySelectorAll('.conn-handle-visual').forEach(circle => circle.classList.remove('visible'));
      });
      const group = handleGroups[shapeId];
      if (group) {
        group.querySelectorAll('.conn-handle-visual').forEach(circle => circle.classList.add('visible'));
      }
    }

    function hideAllHandles() {
      Object.values(handleGroups).forEach(group => {
        group.querySelectorAll('.conn-handle-visual').forEach(circle => circle.classList.remove('visible'));
      });
    }

    function removeHandleGroup(shapeId) {
      if (source?.id === shapeId) stopLinking();
      const group = handleGroups[shapeId];
      if (group) {
        group.remove();
        delete handleGroups[shapeId];
      }
    }

    function updateAllHandleGroups() {
      Object.keys(handleGroups).forEach(updateHandleGroup);
    }

    return {
      stopLinking,
      createHandleGroup,
      hideAllHandles,
      removeHandleGroup,
      showHandlesForShape,
      updateAllHandleGroups,
      updateHandleGroup,
    };
  }

  window.FlowchartsHandles = {
    createHandlesController,
  };
}());
