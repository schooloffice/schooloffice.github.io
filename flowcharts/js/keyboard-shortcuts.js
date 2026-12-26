(function () {
  'use strict';

  function detectMacPlatform() {
    const userAgentData = navigator.userAgentData;
    if (userAgentData && typeof userAgentData.platform === 'string') return /mac/i.test(userAgentData.platform);
    return /mac|iphone|ipad|ipod/i.test(navigator.userAgent || '');
  }

  function isTextInputActive() {
    const tag = (document.activeElement?.tagName || '').toLowerCase();
    return tag === 'input' || tag === 'textarea';
  }

  function createKeyboardShortcutsController(options) {
    const {
      state,
      runOfficeCommand,
      undo,
      redo,
      downloadProjectJson,
      saveProjectAs,
      openProjectFilePicker,
      cycleSelectedConnectionRouteMode,
      snapToggleButton,
      closeMenus,
      helpPanel,
      toggleHelp,
      closeModal,
      textModal,
      connectionModal,
      saveTitleModal,
      deleteSelected,
      fitDiagram,
      closeValidationPanel,
      templatesModal,
      selectAllShapes,
      duplicateBlocks,
    } = options || {};

    const isMacPlatform = detectMacPlatform();

    function onKeydown(event) {
      const mod = isMacPlatform ? event.metaKey : event.ctrlKey;
      const key = window.OfficeUI.shortcutKey(event);

      if (mod && key === 'z') {
        event.preventDefault();
        if (event.shiftKey) runOfficeCommand?.('redo') || redo?.();
        else runOfficeCommand?.('undo') || undo?.();
        return;
      }
      if (mod && key === 'y') {
        event.preventDefault();
        runOfficeCommand?.('redo') || redo?.();
        return;
      }
      // Ctrl/Cmd+S — стандартне збереження редагованого JSON-проєкту, як кнопка й меню.
      // Ctrl+Shift+S — «Зберегти як…». PNG — лише явний експорт у меню.
      if (mod && key === 's') {
        event.preventDefault();
        if (event.shiftKey) saveProjectAs?.();
        else runOfficeCommand?.('save') || downloadProjectJson?.();
        return;
      }
      if (mod && key === 'o') {
        event.preventDefault();
        runOfficeCommand?.('open') || openProjectFilePicker?.();
        return;
      }
      // Ctrl/Cmd+A вибирає всі блоки схеми; у полі введення лишається звичайне виділення тексту.
      if (mod && key === 'a' && !event.shiftKey && !event.altKey) {
        if (!isTextInputActive()) {
          event.preventDefault();
          selectAllShapes?.();
        }
        return;
      }
      // Ctrl/Cmd+D дублює вибрані блоки (Ctrl+C/X/V працюють через рідні події copy/cut/paste).
      if (mod && key === 'd' && !event.shiftKey && !event.altKey) {
        if (!isTextInputActive()) {
          event.preventDefault();
          duplicateBlocks?.();
        }
        return;
      }
      if (!mod && key === 'r' && state?.selectedConnId) {
        if (!isTextInputActive()) {
          event.preventDefault();
          cycleSelectedConnectionRouteMode?.();
        }
        return;
      }
      if (!mod && key === 'g') {
        if (!isTextInputActive()) {
          event.preventDefault();
          snapToggleButton?.click();
        }
        return;
      }
      // Shift+1 (also fires as '!') fits the whole diagram into view.
      if (!mod && event.shiftKey && (key === '1' || event.key === '!')) {
        if (!isTextInputActive()) {
          event.preventDefault();
          fitDiagram?.();
        }
        return;
      }

      if (event.key === 'Escape') {
        closeMenus?.();
        if (helpPanel && !helpPanel.hidden) toggleHelp?.(false);
        closeValidationPanel?.();
        closeModal?.(textModal);
        closeModal?.(connectionModal);
        closeModal?.(document.getElementById('message-modal'));
        closeModal?.(saveTitleModal);
        closeModal?.(templatesModal);
        if (state) {
          state.pendingConn = null;
          state.activeShape = null;
        }
      }

      if (event.key === 'Delete' || event.key === 'Backspace') {
        if (event.defaultPrevented) return; // блок у фокусі вже обробив клавішу
        if (isTextInputActive()) return;
        deleteSelected?.();
      }
    }

    function bind(target = document) {
      target.addEventListener('keydown', onKeydown);
    }

    return {
      bind,
      onKeydown,
    };
  }

  window.FlowchartsKeyboardShortcuts = {
    createKeyboardShortcutsController,
  };
})();
