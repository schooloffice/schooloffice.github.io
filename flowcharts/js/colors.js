(function () {
  'use strict';

  function createColorController(options) {
    const {
      state,
      defaultBaseColors,
      colorButtons,
      saveSnapshot,
      scheduleRefresh,
      getSelectedShapes,
      onApplied,
    } = options || {};

    const defaults = defaultBaseColors || {};
    const buttons = Array.isArray(colorButtons) ? colorButtons : [];

    function getBaseColor(type) {
      return state.baseColors[type] || defaults[type] || '#3f51b5';
    }

    function syncColorPickerToCurrent(forcedHex) {
      const hex = (forcedHex || state.currentColor || '').toLowerCase();
      buttons.forEach((button) => {
        const color = (button.dataset.color || '').toLowerCase();
        button.classList.toggle('selected', color === hex);
      });
    }

    function applyColor(hex) {
      if (!hex) return;
      state.currentColor = hex;
      syncColorPickerToCurrent(hex);

      // Колір застосовується до всіх вибраних блоків одним кроком undo.
      const selected = typeof getSelectedShapes === 'function'
        ? getSelectedShapes()
        : (state.selectedShape ? [state.selectedShape] : []);
      const sameColor = (color) => color?.toLowerCase() === hex.toLowerCase();
      if (selected.length) {
        const shapes = selected.map((el) => state.shapes.find((item) => item.id === el.id));
        if (shapes.every((shape) => sameColor(shape?.color))) return;
        saveSnapshot?.();
        selected.forEach((el, index) => {
          const shape = shapes[index];
          window.FlowchartsEditorUtils.paintShape(el, hex);
          if (shape) {
            shape.color = hex;
            // Колір теми належить її гілці, а не всім майбутнім картам.
            if (shape.type !== 'topic') state.baseColors[shape.type] = hex;
          }
        });
        onApplied?.();
        scheduleRefresh?.();
        return;
      }

      if (sameColor(getBaseColor(state.lastShapeType))) return;
      saveSnapshot?.();
      state.baseColors[state.lastShapeType] = hex;
    }

    function bind() {
      buttons.forEach((button) => {
        button.addEventListener('click', () => applyColor(button.dataset.color));
      });
    }

    return {
      getBaseColor,
      syncColorPickerToCurrent,
      applyColor,
      bind,
    };
  }

  window.FlowchartsColors = {
    createColorController,
  };
})();
