(function () {
  'use strict';

  function createShapeSelectionController(options) {
    const {
      state,
      clearConnectionSelection,
      showHandlesForShape,
      hideAllHandles,
      rgbToHex,
      syncColorPickerToCurrent,
      updateConnectionBar,
    } = options || {};

    // Кілька вибраних блоків потрібні для вирівнювання, розподілу, кольору й видалення.
    // selectedShape лишається основним (останнім вибраним) блоком для дій над одним блоком:
    // тексту, синхронізації палітри й ручок з'єднання.
    function selectedList() {
      if (!state) return [];
      if (!Array.isArray(state.selectedShapes)) state.selectedShapes = [];
      state.selectedShapes = state.selectedShapes.filter((el) => el && el.isConnected);
      return state.selectedShapes;
    }

    function markShape(el, selected) {
      el.classList.toggle('selected', selected);
      el.setAttribute('aria-selected', selected ? 'true' : 'false');
    }

    function setPrimary(el) {
      state.selectedShape = el || null;
      if (!el) {
        hideAllHandles?.();
        return;
      }
      showHandlesForShape?.(el.id);
      const hex = rgbToHex?.(el.dataset.color || el.style.backgroundColor) || state.currentColor || '';
      state.currentColor = hex;
      syncColorPickerToCurrent?.(hex);
    }

    function selectShape(el) {
      if (!el || !state) return;
      clearConnectionSelection?.(false);
      selectedList().forEach((item) => {
        if (item !== el) markShape(item, false);
      });
      if (state.selectedShape && state.selectedShape !== el) markShape(state.selectedShape, false);
      state.selectedShapes = [el];
      markShape(el, true);
      setPrimary(el);
      updateConnectionBar?.();
    }

    // Shift/Ctrl/Cmd+клік: додає блок до вибору або прибирає його з вибору.
    function toggleShapeSelection(el) {
      if (!el || !state) return;
      clearConnectionSelection?.(false);
      const list = selectedList();
      if (state.selectedShape && !list.includes(state.selectedShape)) list.push(state.selectedShape);
      const index = list.indexOf(el);
      if (index >= 0) {
        list.splice(index, 1);
        markShape(el, false);
        setPrimary(list[list.length - 1] || null);
      } else {
        list.push(el);
        markShape(el, true);
        setPrimary(el);
      }
      updateConnectionBar?.();
    }

    function selectShapes(elements) {
      if (!state) return;
      const next = [...new Set((elements || []).filter(Boolean))];
      clearConnectionSelection?.(false);
      selectedList().forEach((item) => {
        if (!next.includes(item)) markShape(item, false);
      });
      if (state.selectedShape && !next.includes(state.selectedShape)) markShape(state.selectedShape, false);
      state.selectedShapes = next;
      next.forEach((el) => markShape(el, true));
      setPrimary(next[next.length - 1] || null);
      updateConnectionBar?.();
    }

    function getSelectedShapes() {
      const list = selectedList();
      if (state?.selectedShape && !list.includes(state.selectedShape)) return [...list, state.selectedShape];
      return [...list];
    }

    function deselectAll(updateBar = true) {
      if (state) {
        selectedList().forEach((item) => markShape(item, false));
        if (state.selectedShape) markShape(state.selectedShape, false);
        state.selectedShapes = [];
        state.selectedShape = null;
      }
      hideAllHandles?.();
      if (updateBar) updateConnectionBar?.();
    }

    // Рамка показує попередній вибір. Змінюємо набір лише на pointerup,
    // тож Escape і скасований дотик не зачіпають попереднього виділення.
    function bindMarquee({ canvas, canvasContainer, clientToCanvas, isOnBackground, isPanGesture }) {
      let active = false;
      canvasContainer.addEventListener('pointerdown', (event) => {
        if (active || (state.dragState && state.dragState.pointerId !== event.pointerId)) {
          event.stopImmediatePropagation();
          event.preventDefault();
          return;
        }
        if (event.button !== 0 || !isOnBackground(event.target) || isPanGesture(event) ||
            canvas.inert || state.dragState || state.connDrag || state.activeShape) return;
        // Не перехоплюємо системні смуги прокручування.
        if (event.target === canvasContainer &&
            (event.offsetX >= canvasContainer.clientWidth || event.offsetY >= canvasContainer.clientHeight)) return;
        event.stopImmediatePropagation();
        event.preventDefault();
        active = true;
        canvasContainer.closest('.workspace')?.focus({ preventScroll: true });
        const id = event.pointerId;
        try { canvasContainer.setPointerCapture(id); } catch { /* Синтетична подія. */ }
        const additive = event.shiftKey || event.ctrlKey || event.metaKey;
        const previous = additive ? getSelectedShapes() : [];
        const start = clientToCanvas(event.clientX, event.clientY);
        const controller = new AbortController();
        const frame = document.createElement('div');
        frame.className = 'selection-marquee';
        frame.setAttribute('aria-hidden', 'true');
        let blocks;
        let hits = [];

        function preview(e) {
          if (e.pointerId !== id) return;
          if (!blocks) {
            if (Math.hypot(e.clientX - event.clientX, e.clientY - event.clientY) < 5) return;
            blocks = Array.from(canvas.querySelectorAll('.shape'), el => ({
              el, x: el.offsetLeft + el.offsetWidth / 2, y: el.offsetTop + el.offsetHeight / 2
            }));
            canvas.appendChild(frame);
          }
          const end = clientToCanvas(e.clientX, e.clientY);
          const left = Math.min(canvas.offsetWidth, Math.max(0, Math.min(start.x, end.x)));
          const top = Math.min(canvas.offsetHeight, Math.max(0, Math.min(start.y, end.y)));
          const right = Math.min(canvas.offsetWidth, Math.max(start.x, end.x));
          const bottom = Math.min(canvas.offsetHeight, Math.max(start.y, end.y));
          Object.assign(frame.style, {
            left: left + 'px', top: top + 'px',
            width: Math.max(0, right - left) + 'px', height: Math.max(0, bottom - top) + 'px',
            borderWidth: (1.5 / state.scale) + 'px',
          });
          hits = [];
          for (const { el, x, y } of blocks) {
            const inside = x >= left && x <= right && y >= top && y <= bottom;
            el.classList.toggle('marquee-hit', inside);
            if (inside) hits.push(el);
          }
        }

        function finish(e) {
          if (e.pointerId !== undefined && e.pointerId !== id) return;
          if (e.type === 'keydown') {
            e.stopImmediatePropagation();
            if (e.key !== 'Escape') return;
            e.preventDefault();
          }
          const commit = e.type === 'pointerup' && !canvas.inert;
          if (commit) preview(e);
          active = false;
          frame.remove();
          hits.forEach(el => el.classList.remove('marquee-hit'));
          controller.abort();
          if (canvasContainer.hasPointerCapture?.(id)) canvasContainer.releasePointerCapture(id);
          if (commit) selectShapes([...previous, ...hits].filter(el => el.isConnected));
        }

        const { signal } = controller;
        window.addEventListener('pointermove', preview, { capture: true, signal });
        for (const type of ['pointerup', 'pointercancel', 'keydown']) {
          window.addEventListener(type, finish, { capture: true, signal });
        }
        window.addEventListener('blur', finish, { signal });
        canvasContainer.addEventListener('lostpointercapture', finish, { signal });
      }, true);
    }

    return {
      bindMarquee,
      selectShape,
      toggleShapeSelection,
      selectShapes,
      getSelectedShapes,
      deselectAll,
    };
  }

  window.FlowchartsShapeSelection = {
    createShapeSelectionController,
  };
})();
