(function () {
  'use strict';

  // Усі координати відлічуємо від початку жесту, щоб крок сітки
  // та обмеження полотна не змінювали відстаней між блоками.
  function beginGroupMove({ elements, canvas, connections, toBox, visualBox, snap, saveSnapshot, scheduleRefresh }) {
    const blocks = elements.map(el => ({ el, ...toBox(el) }));
    const ids = new Set(elements.map(el => el.id));
    const points = connections
      .filter(c => c.isCustom && ids.has(c.from) && ids.has(c.to))
      .flatMap(c => c.waypoints.map(point => ({ point, x: point.x, y: point.y })));
    const bounds = blocks.map(block => visualBox(block));
    const minX = Math.min(0, -Math.floor(Math.min(...bounds.map(b => b.minX), ...points.map(p => p.x))));
    const minY = Math.min(0, -Math.floor(Math.min(...bounds.map(b => b.minY), ...points.map(p => p.y))));
    const maxX = Math.max(0, canvas.offsetWidth - Math.ceil(Math.max(...bounds.map(b => b.maxX), ...points.map(p => p.x))));
    const maxY = Math.max(0, canvas.offsetHeight - Math.ceil(Math.max(...bounds.map(b => b.maxY), ...points.map(p => p.y))));
    let dx = 0, dy = 0;
    function place(x, y) {
      for (const block of blocks) {
        block.el.style.left = block.left + x + 'px';
        block.el.style.top = block.top + y + 'px';
      }
      for (const origin of points) {
        origin.point.x = origin.x + x;
        origin.point.y = origin.y + y;
      }
    }
    return {
      move(x, y) {
        dx = Math.max(minX, Math.min(maxX, Math.round(snap(x))));
        dy = Math.max(minY, Math.min(maxY, Math.round(snap(y))));
        place(dx, dy);
        scheduleRefresh();
      },
      finish(cancelled) {
        // Записуємо одну завершену дію. Скасування не стирає історію повторення.
        place(0, 0);
        if (!cancelled && (dx || dy)) {
          saveSnapshot();
          place(dx, dy);
        }
        scheduleRefresh();
      }
    };
  }

  function createShapeInteractionsController(options) {
    const {
      state,
      onShapePointerDown,
      openTextModal,
      clearConnectionSelection,
      selectShape,
      showHandlesForShape,
      hideAllHandles,
      deleteSelected,
      isPanGesture,
    } = options || {};

    function bindShape(shape) {
      if (!shape) return;

      shape.addEventListener('pointerdown', onShapePointerDown);

      shape.addEventListener('dblclick', (event) => {
        event.stopPropagation();
        if (isPanGesture?.(event)) return;
        openTextModal?.(shape);
      });

      let longPressTimer = null;
      let longPressPointerId = null;
      shape.addEventListener('pointerdown', (event) => {
        if (isPanGesture?.(event) || event.button !== 0 || state?.dragState?.pointerId !== event.pointerId) return;
        if (longPressTimer) clearTimeout(longPressTimer);
        longPressPointerId = event.pointerId;
        longPressTimer = setTimeout(() => {
          longPressTimer = null;
          longPressPointerId = null;
          state?.dragState?.cancel?.(); // палець ще на блоці: під вікном він нічого не тягне
          openTextModal?.(shape);
        }, 650);
      });

      const cancelLongPress = (event) => {
        if (longPressPointerId !== null && event?.pointerId !== undefined && event.pointerId !== longPressPointerId) return;
        if (longPressTimer) clearTimeout(longPressTimer);
        longPressTimer = null;
        longPressPointerId = null;
      };
      shape.addEventListener('pointerup', cancelLongPress);
      shape.addEventListener('pointercancel', cancelLongPress);
      shape.addEventListener('lostpointercapture', cancelLongPress);
      shape.addEventListener('pointermove', cancelLongPress);

      shape.addEventListener('click', (event) => {
        event.stopPropagation();
        if (isPanGesture?.(event)) return;
        // Shift/Ctrl/Cmd+клік уже змінив набір вибраних блоків на pointerdown.
        if (event.shiftKey || event.ctrlKey || event.metaKey) return;
        clearConnectionSelection?.();
        selectShape?.(shape);
      });

      shape.addEventListener('pointerenter', () => {
        if (!state?.connDrag) showHandlesForShape?.(shape.id);
      });
      shape.addEventListener('pointerleave', () => {
        if (state?.connDrag) return;
        if (state?.selectedShape && state.selectedShape !== shape) {
          showHandlesForShape?.(state.selectedShape.id);
        } else if (!state?.selectedShape) {
          hideAllHandles?.();
        }
      });

      shape.addEventListener('keydown', (event) => {
        if (document.querySelector('.modal.active')) return;
        // На темі карти пробіл рухає полотно, а текст відкривають F2 і набір літер.
        if (event.key === ' ' && shape.classList.contains('topic')) return;
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          openTextModal?.(shape);
        }
        if (event.key === 'Delete' || event.key === 'Backspace') {
          event.preventDefault();
          deleteSelected?.();
        }
      });
    }

    return {
      bindShape,
    };
  }

  window.FlowchartsShapeInteractions = {
    beginGroupMove,
    createShapeInteractionsController,
  };
})();
