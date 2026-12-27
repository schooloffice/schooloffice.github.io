'use strict';

// Геометрія сітки й вікно рендеру. Модель завжди тримає всі клітинки; цей модуль знає, де
// кожен рядок і стовпець (висоти за вмістом, приховані, закріплені), і вирішує, скільки з них є в DOM.
const TablesGridViewport = (() => {
  const FULL_RENDER_THRESHOLD = 10_000;
  const ROW_OVERSCAN = 5;
  const COL_OVERSCAN = 2;
  const ROW_HEADER_WIDTH = 50;
  // Закріплена частина не займає більше: інакше на телефоні решту аркуша не прокрутити.
  const MAX_FROZEN_SHARE = 0.75;
  let container = null;
  let onChange = null;
  let onScroll = null;
  let frame = 0;
  let lastKey = '';
  // rowTops[r] — верх рядка r від початку тіла таблиці, colLefts[c] — лівий край стовпця c від початку даних.
  let rowTops = [];
  let colLefts = [];
  let signature = '';

  function configure(options = {}) {
    onChange = options.onChange || onChange;
    onScroll = options.onScroll || onScroll;
    if (container === options.container) return;
    container = options.container || null;
    container?.addEventListener('scroll', () => {
      onScroll?.();
      schedule();
    }, { passive: true });
    window.addEventListener('resize', schedule);
  }

  function isVirtualized(rows = ROWS, cols = COL_COUNT) {
    return rows * cols > FULL_RENDER_THRESHOLD;
  }

  function isRowHidden(row) {
    return hiddenRows.includes(row) || isRowFiltered(row);
  }

  function isColHidden(col) {
    return hiddenCols.includes(col);
  }

  function columnWidth(col) {
    return Number(colWidths[col]) || 80;
  }

  // Перерахувати геометрію з моделі. true — висоти, ширини або приховане змінилися.
  function refresh() {
    colLefts = new Float64Array(COL_COUNT + 1);
    const hiddenColSet = new Set(hiddenCols);
    for (let c = 0; c < COL_COUNT; c++) colLefts[c + 1] = colLefts[c] + (hiddenColSet.has(c) ? 0 : columnWidth(c));
    const heights = TablesRowHeights.compute((from, to) => colLefts[to + 1] - colLefts[from]);
    rowTops = new Float64Array(ROWS + 2);
    const hiddenRowSet = new Set(hiddenRows);
    for (let r = 1; r <= ROWS; r++) {
      rowTops[r + 1] = rowTops[r] + (hiddenRowSet.has(r) || isRowFiltered(r) ? 0 : heights.get(r) || metrics.rowH);
    }
    const next = `${rowTops.join()}|${colLefts.join()}`;
    const changed = next !== signature;
    signature = next;
    return changed;
  }

  function ensureLayout() {
    if (rowTops.length !== ROWS + 2 || colLefts.length !== COL_COUNT + 1) refresh();
  }

  function rowTop(row) {
    ensureLayout();
    return rowTops[Math.max(1, Math.min(ROWS + 1, row))];
  }

  function rowHeight(row) {
    return rowTop(row + 1) - rowTop(row);
  }

  function colLeft(col) {
    ensureLayout();
    return colLefts[Math.max(0, Math.min(COL_COUNT, col))];
  }

  // Останній індекс, чий початок не далі за offset.
  function indexAt(starts, first, last, offset) {
    let low = first;
    let high = last;
    while (low < high) {
      const mid = (low + high + 1) >> 1;
      if (starts[mid] <= offset) low = mid;
      else high = mid - 1;
    }
    return low;
  }

  function rowAt(offset) {
    ensureLayout();
    return indexAt(rowTops, 1, ROWS, offset);
  }

  function colAt(offset) {
    ensureLayout();
    return indexAt(colLefts, 0, COL_COUNT - 1, offset);
  }

  // Скільки рядків і стовпців справді тримати на місці на цьому екрані.
  function frozen() {
    const width = (container?.clientWidth || Infinity) - ROW_HEADER_WIDTH;
    const height = (container?.clientHeight || Infinity) - metrics.headerH;
    const { rows, cols } = freezePanes;
    return {
      rows: rows && rowTop(rows + 1) <= height * MAX_FROZEN_SHARE ? rows : 0,
      cols: cols && colLeft(cols) <= width * MAX_FROZEN_SHARE ? cols : 0
    };
  }

  function range(rows = ROWS, cols = COL_COUNT) {
    const { rows: frozenRows, cols: frozenCols } = frozen();
    if (!isVirtualized(rows, cols) || !container) {
      return {
        virtualized: false, frozenRows, frozenCols,
        rowStart: 1, rowEnd: rows,
        colStart: 0, colEnd: cols - 1,
        topHeight: 0, bottomHeight: 0,
        leftWidth: 0, rightWidth: 0
      };
    }

    const frozenBottom = rowTop(frozenRows + 1);
    const frozenRight = colLeft(frozenCols);
    const top = Math.max(0, container.scrollTop) + frozenBottom;
    const left = Math.max(0, container.scrollLeft) + frozenRight;
    const bottom = Math.max(top, container.scrollTop + container.clientHeight - metrics.headerH);
    const right = Math.max(left, container.scrollLeft + container.clientWidth - ROW_HEADER_WIDTH);
    const rowStart = Math.min(rows, Math.max(frozenRows + 1, rowAt(top) - ROW_OVERSCAN));
    const rowEnd = Math.min(rows, rowAt(bottom) + ROW_OVERSCAN);
    const colStart = Math.min(cols - 1, Math.max(frozenCols, colAt(left) - COL_OVERSCAN));
    const colEnd = Math.min(cols - 1, colAt(right) + COL_OVERSCAN);
    return {
      virtualized: true, frozenRows, frozenCols,
      rowStart, rowEnd, colStart, colEnd,
      topHeight: rowTop(rowStart) - frozenBottom,
      bottomHeight: rowTop(rows + 1) - rowTop(rowEnd + 1),
      leftWidth: colLeft(colStart) - frozenRight,
      rightWidth: colLeft(cols) - colLeft(colEnd + 1)
    };
  }

  function key(value) {
    return [value.rowStart, value.rowEnd, value.colStart, value.colEnd, value.frozenRows, value.frozenCols].join(':');
  }

  function schedule() {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => {
      frame = 0;
      const next = range();
      const nextKey = key(next);
      if (nextKey === lastKey) return;
      lastKey = nextKey;
      onChange?.(next);
    });
  }

  function markRendered(value) {
    lastKey = key(value);
  }

  function reset() {
    lastKey = '';
  }

  // Прокрутити так, щоб клітинку не закривали ні край вікна, ні закріплена частина.
  function ensureCellVisible(row, col) {
    if (!container) return false;
    const pinned = frozen();
    if (row > pinned.rows) {
      const top = rowTop(row);
      const viewHeight = container.clientHeight - metrics.headerH;
      if (top - rowTop(pinned.rows + 1) < container.scrollTop) container.scrollTop = top - rowTop(pinned.rows + 1);
      else if (top + rowHeight(row) > container.scrollTop + viewHeight) {
        container.scrollTop = Math.min(top + rowHeight(row) - viewHeight, top - rowTop(pinned.rows + 1));
      }
    }
    if (col >= pinned.cols) {
      const left = colLeft(col);
      const width = colLeft(col + 1) - left;
      const viewWidth = container.clientWidth - ROW_HEADER_WIDTH;
      if (left - colLeft(pinned.cols) < container.scrollLeft) container.scrollLeft = left - colLeft(pinned.cols);
      else if (left + width > container.scrollLeft + viewWidth) {
        container.scrollLeft = Math.min(left + width - viewWidth, left - colLeft(pinned.cols));
      }
    }
    return true;
  }

  return {
    FULL_RENDER_THRESHOLD,
    ROW_HEADER_WIDTH,
    ROW_OVERSCAN,
    COL_OVERSCAN,
    colAt,
    colLeft,
    configure,
    ensureCellVisible,
    frozen,
    isColHidden,
    isRowHidden,
    isVirtualized,
    markRendered,
    range,
    refresh,
    reset,
    rowAt,
    rowHeight,
    rowTop,
    schedule
  };
})();

window.TablesGridViewport = TablesGridViewport;
