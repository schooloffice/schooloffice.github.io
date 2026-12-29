(function () {
  'use strict';

  function createFlowActionsController(options) {
    const {
      state,
      snapToggleButton,
      shapeButtons,
      connectionModal,
      connectionYesBtn,
      connectionNoBtn,
      cancelConnBtn,
      addArrow,
      continueFrom,
      saveSnapshot,
      createShape,
      getBaseColor,
      selectShape,
      connectShapes,
      scheduleRefresh,
      closeModal,
      onShapeAdded,
    } = options || {};

    function updateSnapButton() {
      const active = !!state?.snapEnabled;
      snapToggleButton?.setAttribute('aria-pressed', String(active));
      snapToggleButton?.classList.toggle('is-active', active);
      if (snapToggleButton) {
        snapToggleButton.title = active
          ? 'Прив\'язка до сітки увімкнена (G)'
          : 'Прив\'язка до сітки вимкнена (G)';
      }
      document.querySelector('.menu-item[data-action="toggle-grid"]')?.classList.toggle('checked', active);
    }

    function addShape(type) {
      if (!type || !state) return null;
      state.lastShapeType = type;
      saveSnapshot?.();
      const newEl = createShape?.(type);
      if (!newEl) return null;

      const base = getBaseColor?.(type);
      if (base) window.FlowchartsEditorUtils.paintShape(newEl, base);
      const shape = state.shapes.find((item) => item.id === newEl.id);
      if (shape && base) shape.color = base;
      if (onShapeAdded?.(newEl) === false) return null;
      selectShape?.(newEl);
      return newEl;
    }

    // Same creation path as addShape, but drops the block at explicit canvas
    // coordinates (used by palette drag-and-drop). left/top are expected to be
    // already snapped/clamped by the caller.
    function addShapeAt(type, left, top) {
      if (!type || !state) return null;
      state.lastShapeType = type;
      saveSnapshot?.();
      const newEl = createShape?.(type, null, null, left, top);
      if (!newEl) return null;

      const base = getBaseColor?.(type);
      if (base) window.FlowchartsEditorUtils.paintShape(newEl, base);
      const shape = state.shapes.find((item) => item.id === newEl.id);
      if (shape && base) shape.color = base;
      if (onShapeAdded?.(newEl) === false) return null;
      selectShape?.(newEl);
      scheduleRefresh?.();
      return newEl;
    }

    function finishDecisionConnection(kind) {
      if (!state?.pendingConn) return;
      const { fromEl, toEl, nextType, converting } = state.pendingConn;
      state.pendingConn = null;
      closeModal?.(connectionModal);
      if (nextType) return continueFrom(fromEl, nextType, kind);
      if (addArrow) return addArrow(fromEl, toEl, kind, converting);
      saveSnapshot?.();
      connectShapes?.(fromEl, toEl, kind);
      scheduleRefresh?.();
    }

    function cancelDecisionConnection() {
      if (state) state.pendingConn = null;
      closeModal?.(connectionModal);
    }

    function bind() {
      snapToggleButton?.addEventListener('click', () => {
        state.snapEnabled = !state.snapEnabled;
        updateSnapButton();
      });

      Array.from(shapeButtons || []).forEach((button) => {
        button.addEventListener('click', () => addShape(button.dataset.shape));
      });

      connectionYesBtn?.addEventListener('click', () => finishDecisionConnection('yes'));
      connectionNoBtn?.addEventListener('click', () => finishDecisionConnection('no'));
      cancelConnBtn?.addEventListener('click', cancelDecisionConnection);
      connectionModal?.addEventListener('pointerdown', (event) => {
        if (event.target === connectionModal) cancelDecisionConnection();
      });
    }

    return {
      updateSnapButton,
      addShape,
      addShapeAt,
      finishDecisionConnection,
      cancelDecisionConnection,
      bind,
    };
  }

  window.FlowchartsFlowActions = {
    createFlowActionsController,
  };
})();
