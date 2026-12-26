(function () {
  'use strict';

  function createHistoryController(options) {
    const {
      state,
      undoButton,
      redoButton,
      defaultBaseColors,
      removeHandleGroup,
      removeConnectionDom,
      createShape,
      connectShapes,
      scheduleRefresh,
      updateConnectionBar,
      syncColorPickerToCurrent,
      scheduleAutosave,
      setDirty,
      isDirty,
      cancelTitleUpdate,
      syncTitleInput,
      renderTitle,
      updateSnapButton,
      onConnectionsRestored,
    } = options || {};

    const defaults = defaultBaseColors || {};

    // Стрілки після скасування/повтору малюються через два кадри: блоки мають спершу
    // отримати розміри. Доти state.connections порожній, тож будь-яке читання стану
    // (новий знімок історії, збереження) спершу завершує відкладене відновлення.
    let pendingConnectionRestore = null;
    // Те, що затер останній знімок: потрібне, коли розпочату дію відхилено.
    let beforeSnapshot = null;

    function flushPendingRestore() {
      const restore = pendingConnectionRestore;
      if (!restore) return;
      pendingConnectionRestore = null;
      restore();
    }

    function captureSnapshot() {
      flushPendingRestore();
      const shapeSnap = state.shapes.map((shape) => {
        const el = document.getElementById(shape.id);
        return {
          id: shape.id,
          type: shape.type,
          color: shape.color,
          textRaw: shape.textRaw,
          left: el ? el.offsetLeft : 0,
          top: el ? el.offsetTop : 0,
        };
      });

      return {
        shapes: shapeSnap,
        connections: state.connections.map((conn) => ({
          ...conn,
          waypoints: Array.isArray(conn.waypoints) ? conn.waypoints.map((point) => ({ x: point.x, y: point.y })) : [],
        })),
        baseColors: { ...state.baseColors },
        diagramTitle: state.diagramTitle,
        shapeCounter: state.shapeCounter,
        lastShapeType: state.lastShapeType,
        snapEnabled: state.snapEnabled,
        // Скасування відкриття повертає попередню схему разом із її файлом.
        file: window.OfficeShell?.currentFile?.(),
      };
    }

    function updateHistoryButtons() {
      if (undoButton) undoButton.disabled = state.undoStack.length === 0;
      if (redoButton) redoButton.disabled = state.redoStack.length === 0;
    }

    function saveSnapshot() {
      state.undoStack.push(captureSnapshot());
      beforeSnapshot = {
        dropped: state.undoStack.length > state.MAX_UNDO ? state.undoStack.shift() : null,
        redoStack: state.redoStack,
        dirty: !!isDirty?.(),
      };
      state.redoStack = [];
      updateHistoryButtons();
      setDirty?.(true);
      scheduleAutosave?.();
    }

    // Прибирає щойно взятий знімок, коли дія нічого не змінила: історія й «Не збережено» — як до неї.
    function discardSnapshot() {
      const snapshot = state.undoStack.pop();
      if (beforeSnapshot) {
        if (beforeSnapshot.dropped) state.undoStack.unshift(beforeSnapshot.dropped);
        state.redoStack = beforeSnapshot.redoStack;
        setDirty?.(beforeSnapshot.dirty);
        beforeSnapshot = null;
      }
      updateHistoryButtons();
      return snapshot;
    }

    // Скасовує щойно розпочату дію без кроку в історії.
    function revertSnapshot() {
      const snapshot = discardSnapshot();
      if (snapshot) restoreSnapshot(snapshot);
    }

    function restoreSnapshot(snap) {
      // Відкладене відновлення попереднього кроку більше не актуальне: його стрілки
      // належать іншій версії схеми.
      pendingConnectionRestore = null;
      state.shapes.forEach((shape) => {
        document.getElementById(shape.id)?.remove();
        removeHandleGroup?.(shape.id);
      });
      state.connections.forEach((conn) => removeConnectionDom?.(conn.id));

      state.shapes = [];
      state.connections = [];
      state.selectedShape = null;
      state.selectedShapes = [];
      state.selectedConnId = null;
      state.activeShape = null;
      state.dragState = null;
      state.connDrag = null;
      state.pendingConn = null;
      cancelTitleUpdate?.();
      if (state._refreshRaf) cancelAnimationFrame(state._refreshRaf);
      state._refreshRaf = 0;

      state.baseColors = { ...defaults, ...(snap.baseColors || {}) };
      state.diagramTitle = snap.diagramTitle || '';
      state.shapeCounter = snap.shapeCounter || 0;
      state.lastShapeType = snap.lastShapeType || 'process';
      state.snapEnabled = snap.snapEnabled !== undefined ? !!snap.snapEnabled : true;

      syncTitleInput?.();
      renderTitle?.();
      updateSnapButton?.();

      (snap.shapes || []).forEach((shape) => {
        createShape?.(shape.type, shape.color, shape.textRaw, shape.left, shape.top, shape.id, true);
        const num = parseInt((shape.id || '').split('-')[1], 10);
        if (!Number.isNaN(num)) state.shapeCounter = Math.max(state.shapeCounter, num);
      });

      const restoreConnections = () => {
          (snap.connections || []).forEach((conn) => {
            const fromEl = document.getElementById(conn.from);
            const toEl = document.getElementById(conn.to);
            if (fromEl && toEl) {
              connectShapes?.(fromEl, toEl, conn.type || null, conn.id, true, conn.routeMode || 'auto');
              const restoredConn = state.connections.find((item) => item.id === conn.id);
              if (restoredConn) {
                restoredConn.label = conn.label ?? null;
                restoredConn.routeMode = conn.routeMode || 'auto';
                restoredConn.isCustom = !!conn.isCustom && Array.isArray(conn.waypoints) && conn.waypoints.length > 0;
                restoredConn.waypoints = Array.isArray(conn.waypoints) ? conn.waypoints.map((point) => ({ x: point.x, y: point.y })) : [];
              }
            }
          });
          onConnectionsRestored?.();
          scheduleRefresh?.();
          updateConnectionBar?.();
          syncColorPickerToCurrent?.();
      };
      pendingConnectionRestore = restoreConnections;
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          if (pendingConnectionRestore === restoreConnections) flushPendingRestore();
        });
      });

      updateHistoryButtons();
      scheduleAutosave?.();
    }

    function undo() {
      if (state.undoStack.length === 0) return;
      state.redoStack.push(captureSnapshot());
      if (state.redoStack.length > state.MAX_UNDO) state.redoStack.shift();
      const snapshot = state.undoStack.pop();
      window.OfficeShell?.useFile?.(snapshot.file);
      restoreSnapshot(snapshot);
      setDirty?.(true);
    }

    function redo() {
      if (state.redoStack.length === 0) return;
      state.undoStack.push(captureSnapshot());
      if (state.undoStack.length > state.MAX_UNDO) state.undoStack.shift();
      const snapshot = state.redoStack.pop();
      window.OfficeShell?.useFile?.(snapshot.file);
      restoreSnapshot(snapshot);
      setDirty?.(true);
    }

    function bind() {
      updateHistoryButtons();
      undoButton?.addEventListener('click', undo);
      redoButton?.addEventListener('click', redo);
    }

    return {
      captureSnapshot,
      flushPendingRestore,
      updateHistoryButtons,
      saveSnapshot,
      restoreSnapshot,
      discardSnapshot,
      revertSnapshot,
      undo,
      redo,
      bind,
    };
  }

  window.FlowchartsHistory = {
    createHistoryController,
  };
})();
