(function (root, factory) {
  'use strict';
  root.FlowchartsSvgExport = factory(root);
}(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
  'use strict';

  const NS = 'http://www.w3.org/2000/svg';
  const XLINK = 'http://www.w3.org/1999/xlink';
  const FONT = 'Arial, sans-serif';
  const CONNECTION_COLORS = { yes: '#16a34a', no: '#dc2626' };
  const CONNECTION_COLOR = '#334155';
  // Як на полотні: фігуру вводу/виводу скошено на 20°, кінці блока «Початок/Кінець» заокруглено на 40px.
  const INPUT_OUTPUT_SKEW = Math.tan(20 * Math.PI / 180);
  const START_END_RADIUS = 40;
  // Межі растру, безпечні для всіх браузерів: Safari на iPad не малює полотна понад 4096×4096 пікселів площі.
  const RASTER_LIMITS = { scale: 2, maxSide: 8192, maxArea: 4096 * 4096 };

  // Керівні символи з недовіреного файлу неприпустимі в XML: з ними SVG не відкриється.
  function cleanText(value) {
    return String(value ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '');
  }

  function svgEl(name, attrs = {}) {
    const el = document.createElementNS(NS, name);
    Object.entries(attrs).forEach(([key, value]) => el.setAttribute(key, String(value)));
    return el;
  }

  // #abc і #rrggbbaa з файлу зводимо до #rrggbb, щоб колір блока збігався з полотном.
  function normalizeColor(value) {
    let hex = String(value || '').replace('#', '');
    if (/^[0-9a-f]{3,4}$/i.test(hex)) hex = hex.replace(/./g, '$&$&');
    return /^([0-9a-f]{6}|[0-9a-f]{8})$/i.test(hex) ? `#${hex.slice(0, 6)}` : '#dbeafe';
  }

  function luminance(hex) {
    const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
    return 0.299 * r + 0.587 * g + 0.114 * b;
  }

  let ruler = null;
  function measure(text, size) {
    ruler = ruler || document.createElement('canvas').getContext('2d');
    ruler.font = `bold ${size}px ${FONT}`;
    return ruler.measureText(text).width;
  }

  // Переносить текст за справжньою шириною; слово, довше за рядок, ділиться, а не вилазить за межі.
  function wrapText(value, maxWidth, size) {
    const lines = [];
    cleanText(value).split(/\r?\n/).forEach(paragraph => {
      let line = '';
      paragraph.trim().split(/\s+/).filter(Boolean).forEach(word => {
        const joined = line ? `${line} ${word}` : word;
        if (measure(joined, size) <= maxWidth) { line = joined; return; }
        if (line) lines.push(line);
        line = '';
        Array.from(word).forEach(char => {
          if (line && measure(line + char, size) > maxWidth) { lines.push(line); line = ''; }
          line += char;
        });
      });
      lines.push(line);
    });
    return lines;
  }

  const isNeutral = type => ['rect', 'ellipse', 'text', 'topic'].includes(type);

  function addLines(parent, lines, x, y, size, fill) {
    const lineHeight = size * 1.22;
    const text = svgEl('text', {
      x, y: y - ((lines.length - 1) * lineHeight) / 2,
      'text-anchor': 'middle', 'dominant-baseline': 'central',
      'font-family': FONT, 'font-size': size, 'font-weight': 700, fill
    });
    lines.forEach((line, index) => {
      const tspan = svgEl('tspan', { x, dy: index === 0 ? 0 : lineHeight });
      tspan.textContent = line;
      text.appendChild(tspan);
    });
    parent.appendChild(text);
    return text;
  }

  // Геометрія блока збігається з полотном, бо стрілки пораховано саме до його видимих країв:
  // ромб — квадрат, повернутий на 45°, тож його вершини виходять за власний left/width.
  function shapeBox(shape) {
    const left = Number(shape.left) || 0;
    const top = Number(shape.top) || 0;
    const width = Math.max(24, Number(shape.width) || (shape.type === 'connector' ? 54 : 160));
    const height = Math.max(24, Number(shape.height) || (shape.type === 'decision' ? 110 : 74));
    const cx = left + width / 2;
    const cy = top + height / 2;
    let halfX = width / 2;
    let halfY = height / 2;
    if (shape.type === 'decision') halfX = halfY = width / Math.SQRT2;
    if (shape.type === 'connector') halfX = halfY = Math.min(width, height) / 2;
    const skew = shape.type === 'input-output' ? INPUT_OUTPUT_SKEW * halfY : 0;
    return { cx, cy, halfX, halfY, skew, minX: cx - halfX - skew, minY: cy - halfY, maxX: cx + halfX + skew, maxY: cy + halfY };
  }

  // Рядки з полотна (shape.lines) лишаються як є; без них текст переноситься й зменшується, доки вміститься.
  function fitShapeText(shape, box) {
    const { halfX, halfY } = box;
    const inset = shape.type === 'subroutine' ? 18 : 6;
    const fits = (w, h) => {
      if (shape.type === 'decision') return w / 2 + h / 2 <= halfX - 4;
      if (shape.type === 'ellipse') return Math.hypot(w / 2 / halfX, h / 2 / halfY) <= 1;
      if (shape.type === 'connector') return Math.hypot(w, h) / 2 <= halfX;
      return w / 2 <= halfX - inset && h / 2 <= halfY - 3;
    };
    const wrapWidth = shape.type === 'decision' ? halfX : shape.type === 'connector' || shape.type === 'ellipse' ? halfX * 1.6 : (halfX - inset) * 2;
    let result = null;
    for (let size = shape.type === 'topic' && shape.level === 0 ? 19 : 15; size >= 6; size -= 0.5) {
      const lines = shape.lines?.length ? shape.lines.map(cleanText) : wrapText(shape.textRaw, wrapWidth, size);
      result = { lines, size };
      if (fits(Math.max(0, ...lines.map(line => measure(line, size))), lines.length * size * 1.22)) break;
    }
    return result;
  }

  function addShape(group, shape) {
    const box = shapeBox(shape);
    const { cx, cy, halfX, halfY, skew } = box;
    const x = cx - halfX, y = cy - halfY, w = halfX * 2, h = halfY * 2;
    if (isNeutral(shape.type)) {
      const colors = root.FlowchartCore.neutralColors(shape.type, shape.color, shape.level);
      if (shape.type === 'ellipse') {
        group.appendChild(svgEl('ellipse', { fill: colors.fill, cx, cy, rx: halfX, ry: halfY }));
      } else if (shape.type !== 'text') {
        const rx = shape.type === 'rect' ? 6 : shape.level === 0 ? 24 : 12;
        group.appendChild(svgEl('rect', { fill: colors.fill, x, y, width: w, height: h, rx: Math.min(rx, halfY) }));
      }
      const fitted = fitShapeText(shape, box);
      addLines(group, fitted.lines, cx, cy, fitted.size, colors.text);
      return;
    }
    const fill = normalizeColor(shape.color);
    const common = { fill, stroke: '#24324a', 'stroke-width': 2, 'stroke-linejoin': 'round' };
    let body;
    if (shape.type === 'decision') {
      body = svgEl('polygon', { ...common, points: `${cx},${y} ${x + w},${cy} ${cx},${y + h} ${x},${cy}` });
    } else if (shape.type === 'input-output') {
      body = svgEl('polygon', { ...common, points: `${x + skew},${y} ${x + w + skew},${y} ${x + w - skew},${y + h} ${x - skew},${y + h}` });
    } else if (shape.type === 'connector') {
      body = svgEl('ellipse', { ...common, cx, cy, rx: halfX, ry: halfY });
    } else {
      const radius = shape.type === 'start-end' ? Math.min(START_END_RADIUS, halfX, halfY) : shape.type === 'process' ? 3 : 0;
      body = svgEl('rect', { ...common, x, y, width: w, height: h, rx: radius });
    }
    group.appendChild(body);
    if (shape.type === 'subroutine') {
      group.appendChild(svgEl('path', { d: `M ${x + 13} ${y} V ${y + h} M ${x + w - 13} ${y} V ${y + h}`, fill: 'none', stroke: '#24324a', 'stroke-width': 2 }));
    }
    const { lines, size } = fitShapeText(shape, box);
    addLines(group, lines, cx, cy, size, luminance(fill) < 145 ? '#ffffff' : '#172033');
  }

  function pathD(points) {
    return (points || []).map((point, index) => `${index ? 'L' : 'M'} ${Number(point.x) || 0} ${Number(point.y) || 0}`).join(' ');
  }

  function midpoint(points) {
    if (!points?.length) return { x: 0, y: 0 };
    if (points.length === 1) return points[0];
    let total = 0;
    const lengths = [];
    for (let i = 1; i < points.length; i++) { const len = Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y); lengths.push(len); total += len; }
    let target = total / 2;
    for (let i = 0; i < lengths.length; i++) {
      if (target <= lengths[i]) {
        const t = lengths[i] ? target / lengths[i] : 0;
        return { x: points[i].x + (points[i + 1].x - points[i].x) * t, y: points[i].y + (points[i + 1].y - points[i].y) * t };
      }
      target -= lengths[i];
    }
    return points[points.length - 1];
  }

  // Підпис стрілки: місце з полотна (labelPoint) уже обминає блоки й інші підписи.
  function connectionLabel(conn) {
    if (!conn.points || conn.points.length < 2) return null;
    const text = cleanText(conn.label).trim() || (conn.type === 'yes' ? 'Так' : conn.type === 'no' ? 'Ні' : '');
    if (!text) return null;
    const size = 14;
    const middle = midpoint(conn.points);
    const x = Number.isFinite(conn.labelPoint?.x) ? conn.labelPoint.x : Number(middle.x) || 0;
    const y = Number.isFinite(conn.labelPoint?.y) ? conn.labelPoint.y : Number(middle.y) || 0;
    const width = measure(text, size) + 14;
    const height = size * 1.22 + 12;
    return { text, size, x, y, width, height };
  }

  function boundsOf(data) {
    const box = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
    const include = (minX, minY, maxX = minX, maxY = minY) => {
      box.minX = Math.min(box.minX, minX); box.minY = Math.min(box.minY, minY);
      box.maxX = Math.max(box.maxX, maxX); box.maxY = Math.max(box.maxY, maxY);
    };
    (data.shapes || []).forEach(shape => {
      const { minX, minY, maxX, maxY } = shapeBox(shape);
      include(minX, minY, maxX, maxY);
    });
    (data.connections || []).forEach(conn => {
      (conn.points || []).forEach(point => include(Number(point.x) || 0, Number(point.y) || 0));
      const label = connectionLabel(conn);
      if (label) include(label.x - label.width / 2, label.y - label.height / 2, label.x + label.width / 2, label.y + label.height / 2);
    });
    return box;
  }

  function addConnection(parent, conn) {
    if (!conn.points || conn.points.length < 2) return;
    if (conn.type === 'branch') {
      parent.appendChild(svgEl('path', { d: pathD(conn.points), fill: 'none', stroke: normalizeColor(conn.color), 'stroke-width': 3, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }));
      return;
    }
    const kind = CONNECTION_COLORS[conn.type] ? conn.type : '';
    const attrs = { d: pathD(conn.points), fill: 'none', stroke: CONNECTION_COLORS[kind] || CONNECTION_COLOR, 'stroke-width': 2.5, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' };
    // Злиті стрілки мають одне спільне вістря — у головної з них.
    if (conn.type !== 'line' && conn.arrow !== false) attrs['marker-end'] = `url(#arrowhead${kind && `-${kind}`})`;
    parent.appendChild(svgEl('path', attrs));
  }

  function addConnectionLabel(parent, conn) {
    const label = connectionLabel(conn);
    if (!label) return;
    const color = CONNECTION_COLORS[conn.type] || CONNECTION_COLOR;
    parent.appendChild(svgEl('rect', { x: label.x - label.width / 2, y: label.y - label.height / 2, width: label.width, height: label.height, rx: 11, fill: '#ffffff', stroke: color, 'stroke-width': 2 }));
    addLines(parent, [label.text], label.x, label.y, label.size, color);
  }

  function createSvg(data, options = {}) {
    if (!data?.shapes?.length) throw new Error('Спочатку додайте хоча б один блок.');
    const pad = Number(options.padding) || 48;
    const title = cleanText(data.diagramTitle).trim();
    const box = boundsOf(data);
    // Назва над вузькою схемою розширює картинку, а не обрізається.
    const titleSize = 24;
    const titleLines = title ? wrapText(title, Math.max(360, box.maxX - box.minX), titleSize) : [];
    const titleHeight = titleLines.length * titleSize * 1.22;
    const titleSpace = title ? titleHeight + 24 : 0;
    const contentWidth = Math.max(box.maxX - box.minX, ...titleLines.map(line => measure(line, titleSize)));
    const centerX = (box.minX + box.maxX) / 2;
    const minX = Math.floor(centerX - contentWidth / 2 - pad);
    const minY = Math.floor(box.minY - pad - titleSpace);
    const width = Math.max(1, Math.ceil(centerX + contentWidth / 2 + pad) - minX);
    const height = Math.max(1, Math.ceil(box.maxY + pad) - minY);
    const svg = svgEl('svg', { xmlns: NS, version: '1.1', viewBox: `${minX} ${minY} ${width} ${height}`, width, height, role: 'img' });
    svg.setAttributeNS('http://www.w3.org/2000/xmlns/', 'xmlns:xlink', XLINK);
    const titleEl = svgEl('title'); titleEl.textContent = title || 'Блок-схема'; svg.appendChild(titleEl);
    svg.appendChild(svgEl('rect', { x: minX, y: minY, width, height, fill: options.background || '#fafbff' }));
    const defs = svgEl('defs');
    [['', CONNECTION_COLOR], ['-yes', CONNECTION_COLORS.yes], ['-no', CONNECTION_COLORS.no]].forEach(([suffix, fill]) => {
      const marker = svgEl('marker', { id: `arrowhead${suffix}`, viewBox: '0 0 10 10', refX: 9, refY: 5, markerWidth: 8, markerHeight: 8, orient: 'auto-start-reverse' });
      marker.appendChild(svgEl('path', { d: 'M 0 0 L 10 5 L 0 10 z', fill })); defs.appendChild(marker);
    });
    svg.appendChild(defs);
    if (title) addLines(svg, titleLines, centerX, box.minY - 24 - titleHeight / 2, titleSize, '#172033');
    const shapes = svgEl('g', { 'aria-label': 'Блоки' });
    data.shapes.forEach(shape => { const group = svgEl('g', { 'data-shape-id': cleanText(shape.id) }); addShape(group, shape); shapes.appendChild(group); });
    svg.appendChild(shapes);
    // Як на полотні: стрілки й підписи лежать над блоками, тож жодну не сховано.
    const connections = svgEl('g', { 'aria-label': 'З’єднання' });
    (data.connections || []).forEach(conn => addConnection(connections, conn));
    (data.connections || []).forEach(conn => addConnectionLabel(connections, conn));
    svg.appendChild(connections);
    return svg;
  }

  function serialize(data, options) {
    return '<?xml version="1.0" encoding="UTF-8"?>\n' + new XMLSerializer().serializeToString(createSvg(data, options));
  }

  function download(data, filename, options) {
    const blob = new Blob([serialize(data, options)], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a'); link.href = url; link.download = `${filename || 'блок-схема'}.svg`;
    document.body.appendChild(link); link.click(); link.remove(); URL.revokeObjectURL(url);
  }

  // Розмір полотна для PNG: подвійна чіткість, але в безпечних межах сторони й площі.
  function rasterSize(width, height) {
    const { maxSide, maxArea } = RASTER_LIMITS;
    const scale = Math.min(RASTER_LIMITS.scale, maxSide / width, maxSide / height, Math.sqrt(maxArea / (width * height)));
    return { width: Math.max(1, Math.floor(width * scale)), height: Math.max(1, Math.floor(height * scale)), scale };
  }

  async function toPng(data) {
    const svg = createSvg(data, { background: '#ffffff' });
    const size = rasterSize(Number(svg.getAttribute('width')), Number(svg.getAttribute('height')));
    // Розмір самого SVG дорівнює розміру PNG, щоб браузер малював вектор одразу в потрібній чіткості.
    svg.setAttribute('width', size.width);
    svg.setAttribute('height', size.height);
    const url = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(svg)], { type: 'image/svg+xml;charset=utf-8' }));
    try {
      const image = new Image();
      await new Promise((resolve, reject) => {
        image.onload = resolve;
        image.onerror = () => reject(new Error('SVG image did not load.'));
        image.src = url;
      });
      const canvas = document.createElement('canvas');
      canvas.width = size.width;
      canvas.height = size.height;
      const context = canvas.getContext('2d');
      if (!context) throw new Error('Canvas is not available.');
      // Непрозоре тло до самого краю, навіть якщо пропорції округлилися.
      context.fillStyle = '#ffffff';
      context.fillRect(0, 0, size.width, size.height);
      context.drawImage(image, 0, 0, size.width, size.height);
      const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
      if (!blob) throw new Error('PNG was not created.');
      return { blob, ...size };
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  return { createSvg, serialize, download, rasterSize, toPng };
}));
