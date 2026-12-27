'use strict';

// ---- Висота рядків за вмістом ----
// Рядок звичайної висоти вміщує один рядок стандартного тексту. Вищим його роблять лише більший
// шрифт і перенесення. Текст міряємо на canvas, а не в DOM: велика сітка намальована не вся.
const TablesRowHeights = (() => {
  const MAX_HEIGHT = 546; // межа Excel, 409 пт
  const CELL_PADDING_X = 15; // поля .cell-input (12), межі клітинки (2) і піксель запасу на округлення
  const LINE_HEIGHT = 1.2;
  const CACHE_LIMIT = 200_000;
  const lineCache = new Map();
  let ctx = null;

  function baseFontPx() {
    return Math.round(15 * currentZoom / 100);
  }

  function fontPx(layout) {
    return baseFontPx() * (layout.size || TablesLayoutModel.CELL_DEFAULT_SIZE) / TablesLayoutModel.CELL_DEFAULT_SIZE;
  }

  function cssFont(layout) {
    const family = TablesLayoutModel.CELL_FONTS[layout.font]?.css
      || getComputedStyle(document.body).fontFamily;
    return `${layout.italic ? 'italic ' : ''}${layout.bold ? 700 : 400} ${fontPx(layout)}px ${family}`;
  }

  function measure(text, font) {
    ctx ||= document.createElement('canvas').getContext('2d');
    if (ctx.font !== font) ctx.font = font;
    return ctx.measureText(text).width;
  }

  function paragraphLines(text, width, font, limit) {
    if (measure(text, font) <= width) return 1;
    let lines = 1;
    let used = 0;
    for (const token of text.split(/(?<=\s)/)) {
      const full = measure(token, font);
      // Пропуск наприкінці рядка браузер не переносить.
      const visible = measure(token.trimEnd(), font);
      if (used + visible <= width) {
        used += full;
        continue;
      }
      if (used > 0) lines += 1;
      used = full;
      if (visible > width) {
        // Довге слово браузер ділить посимвольно.
        used = 0;
        for (const char of token) {
          const step = measure(char, font);
          if (used + step > width && used > 0) {
            lines += 1;
            used = 0;
          }
          used += step;
          if (lines >= limit) return lines;
        }
      }
      if (lines >= limit) return lines;
    }
    return lines;
  }

  function lineCount(text, width, font, px, limit) {
    if (!text.includes('\n') && text.length * px <= width) return 1;
    const key = `${font}|${width}|${text}`;
    const cached = lineCache.get(key);
    if (cached) return cached;
    let lines = 0;
    for (const paragraph of text.split('\n')) {
      lines += paragraphLines(paragraph, width, font, limit);
      if (lines >= limit) break;
    }
    if (lineCache.size >= CACHE_LIMIT) lineCache.clear();
    lineCache.set(key, lines);
    return lines;
  }

  // Висота, потрібна клітинці з таким форматом і показаним текстом.
  function contentHeight(layout, text, width) {
    const px = fontPx(layout);
    const line = px * LINE_HEIGHT;
    const padding = metrics.rowH - baseFontPx() * LINE_HEIGHT;
    const limit = Math.ceil(MAX_HEIGHT / line);
    const lines = layout.wrap && text ? lineCount(text, Math.max(10, width - CELL_PADDING_X), cssFont(layout), px, limit) : 1;
    return Math.min(MAX_HEIGHT, Math.max(metrics.rowH, Math.ceil(lines * line + padding)));
  }

  // Висоти рядків, вищих за звичайний: Map рядок → px.
  function compute(columnSpanWidth) {
    const heights = new Map();
    const merges = new Map(sheetMerges.map(merge => [getCellId(merge[0], merge[1]), merge]));
    for (const id in cellStyles) {
      const layout = describeCellLayout(cellStyles[id]);
      if (!layout.wrap && layout.size <= TablesLayoutModel.CELL_DEFAULT_SIZE) continue;
      const cell = parseCellId(id);
      if (!cell || cell.r > ROWS || cell.cIdx >= COL_COUNT) continue;
      const merge = merges.get(id);
      // Як в Excel, об'єднання на кілька рядків їхньої висоти не змінює.
      if (merge && merge[3] > merge[1]) continue;
      const width = columnSpanWidth(cell.cIdx, merge ? merge[2] : cell.cIdx);
      if (!width) continue;
      const text = layout.wrap && cellData[id] ? cellDisplayText(id) : '';
      const height = contentHeight(layout, text, width);
      if (height > (heights.get(cell.r) || metrics.rowH)) heights.set(cell.r, height);
    }
    return heights;
  }

  return { compute, contentHeight, cssFont, measure };
})();

window.TablesRowHeights = TablesRowHeights;
