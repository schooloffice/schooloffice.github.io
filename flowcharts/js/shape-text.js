(function () {
  'use strict';

  function createShapeTextController(options) {
    const {
      state,
      textModal,
      shapeTextArea,
      cancelButton,
      saveButton,
      openModal,
      closeModal,
      saveSnapshot,
      scheduleRefresh,
      smartWrapText,
      getDefaultText,
      onChanged,
    } = options || {};

    function setShapeText(shapeEl, raw) {
      if (!shapeEl || !state) return;
      const shape = state.shapes.find((item) => item.id === shapeEl.id);
      const rawText = (raw || '').trim();
      if (shape) shape.textRaw = rawText;

      const type = shape?.type || (shapeEl.classList.contains('decision') ? 'decision' : 'process');
      const content = shapeEl.querySelector('.content');
      const defaultText = getDefaultText?.(type) || '';
      if (content) content.textContent = smartWrapText?.(rawText || defaultText, type) || '';
      shapeEl.setAttribute('aria-label', `${type === 'topic' ? 'Тема' : 'Фігура'}: ${rawText || defaultText}`);
    }

    // replacement — перший символ, який учень набрав на вибраній темі: він замінює старий текст.
    function openTextModal(shapeEl, replacement) {
      if (!shapeEl || !state) return;
      state.activeShape = shapeEl;
      const shape = state.shapes.find((item) => item.id === shapeEl.id);
      if (shapeTextArea) {
        const text = (shape?.textRaw || '').trim();
        // Довгий текст із файлу не обрізаємо; підпис без рамки може бути довшим за текст блока.
        shapeTextArea.maxLength = Math.max(shape?.type === 'text' ? 200 : 72, text.length);
        shapeTextArea.value = replacement ?? text;
      }
      openModal?.(textModal);
      if (shape?.type !== 'topic') {
        setTimeout(() => shapeTextArea?.focus(), 50);
        return;
      }
      // Теми перейменовують підряд з клавіатури, тож перша ж літера має потрапити в поле.
      shapeTextArea?.focus();
      if (replacement === undefined) shapeTextArea?.select();
    }

    function cancelEdit() {
      if (state) state.activeShape = null;
      closeModal?.(textModal);
    }

    function saveEdit() {
      if (!state?.activeShape) {
        closeModal?.(textModal);
        return;
      }
      const edited = state.activeShape;
      const shape = state.shapes.find((item) => item.id === edited.id);
      state.activeShape = null;
      closeModal?.(textModal);
      const value = (shapeTextArea?.value || '').trim();
      if (!shape || shape.textRaw === value) return; // нічого не змінилося — кроку undo немає
      saveSnapshot?.();
      setShapeText(edited, value);
      onChanged?.(edited);
      scheduleRefresh?.();
    }

    function bind() {
      cancelButton?.addEventListener('click', cancelEdit);
      saveButton?.addEventListener('click', saveEdit);
      // У темі карти Enter зберігає, Shift+Enter переносить рядок у полі.
      shapeTextArea?.addEventListener('keydown', (event) => {
        if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return;
        const shape = state?.shapes.find((item) => item.id === state.activeShape?.id);
        if (shape?.type !== 'topic') return;
        event.preventDefault();
        event.stopPropagation();
        saveEdit();
      });
    }

    return {
      setShapeText,
      openTextModal,
      cancelEdit,
      saveEdit,
      bind,
    };
  }

  window.FlowchartsShapeText = {
    createShapeTextController,
  };
})();
