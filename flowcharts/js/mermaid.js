(function () {
  'use strict';

  // Лише текстовий обмін. Директиви, стилі, HTML і виконання коду не підтримуються.
  const MAX_LENGTH = 65536;
  const MAX_BLOCKS = 64;
  const MAX_EDGES = 128;
  const forms = [
    ['start-end', '([', '])'], ['connector', '((', '))'], ['ellipse', '(', ')'],
    ['input-output', '[/', '/]'], ['subroutine', '[[', ']]'], ['process', '[', ']'],
    ['decision', '{', '}']
  ];
  const unsafe = /[\u0000-\u0008\u000b-\u001f\u007f\u2028\u2029]|<[!/a-z][^<>]*>/i;
  const encode = text => String(text).replace(/["#<>&|;\n\r%]/g, ch => '#' + ch.charCodeAt(0) + ';');
  const decode = text => text.replace(/#(34|35|60|62|38|124|59|10|13|37);/g, (_, n) => String.fromCharCode(Number(n)));

  function checkSize(blocks, edges) {
    if (blocks > MAX_BLOCKS || edges > MAX_EDGES) {
      throw new Error('Для обміну через Mermaid використайте схему до 64 блоків і 128 з’єднань.');
    }
  }

  function parse(text) {
    if (typeof text !== 'string' || text.length > MAX_LENGTH) throw new Error('Потрібен текст Mermaid до 65 536 символів.');
    const { maxText, maxLabel } = window.FlowchartCore.PROJECT_LIMITS;
    const nodes = new Map();
    const edges = [];
    let header = false;
    let row = 0;
    function fail(reason) {
      throw new Error('Рядок ' + row + '. ' + reason);
    }
    function readText(raw, limit) {
      let value = raw.trim();
      if (value.length >= 2 && value.startsWith('"') && value.endsWith('"')) value = value.slice(1, -1);
      else if (/[[\]{}()]/.test(value)) fail('Візьміть підпис із дужками в подвійні лапки.');
      if (value.includes('"')) fail('Некоректні лапки в підписі.');
      value = decode(value);
      if (unsafe.test(value)) fail('У підписі можна використовувати лише звичайний текст.');
      if (value.length > limit) fail('Скоротіть підпис до ' + limit + ' символів.');
      return value;
    }
    function readNode(input) {
      const match = /^[A-Za-z_][A-Za-z0-9_]{0,39}/.exec(input);
      if (!match) fail('Задайте блок, наприклад A[Дія].');
      const name = match[0];
      let rest = input.slice(name.length).trimStart();
      let node = nodes.get(name);
      if (!node) {
        checkSize(nodes.size + 1, edges.length);
        const i = nodes.size;
        node = { id: 'shape-' + (i + 1), left: 80 + (i % 8) * 280, top: 80 + Math.floor(i / 8) * 280 };
        nodes.set(name, node);
      }
      const form = forms.find(([, open]) => rest.startsWith(open));
      if (form) {
        const [type, open, close] = form;
        rest = rest.slice(open.length).trimStart();
        const endQuote = rest.startsWith('"') ? rest.indexOf('"', 1) : -1;
        const end = rest.indexOf(close, endQuote + 1);
        if (end < 0) fail('Закрийте блок символами ' + close);
        const label = readText(rest.slice(0, end), maxText);
        if (node.type && (type !== node.type || label !== node.textRaw)) fail('Блок ' + name + ' вже має інший опис.');
        node.type = type;
        node.textRaw = label;
        rest = rest.slice(end + close.length).trimStart();
      }
      return { node, rest };
    }

    for (let line of text.split(/\r\n?|\n/)) {
      row++;
      line = line.trim().replace(/;$/, '').trimEnd();
      if (!line || (line.startsWith('%%') && !line.startsWith('%%{'))) continue;
      if (!header) {
        if (!/^(?:flowchart|graph)\s+T[DB]$/.test(line)) fail('Почніть схему з flowchart TD.');
        header = true;
        continue;
      }
      const { node: from, rest } = readNode(line);
      if (!rest) continue;
      const link = /^(-->|---)\s*(?:\|([^|]*)\|\s*)?/.exec(rest);
      if (!link) fail('Використайте --> для стрілки або --- для лінії.');
      const { node: to, rest: tail } = readNode(rest.slice(link[0].length));
      if (tail) fail('Запишіть кожне з’єднання в окремому рядку.');
      if (from === to) fail('З’єднайте два різні блоки.');
      checkSize(nodes.size, edges.length + 1);
      edges.push({ from, to, line: link[1] === '---', label: readText(link[2] || '', maxLabel + 5), row });
    }
    if (!nodes.size) throw new Error('Додайте хоча б один блок після flowchart TD.');
    const classification = edges.length > 0 && edges.every(e => e.line);
    const shapes = Array.from(nodes, ([name, node]) => {
      const type = node.type || 'process';
      return { ...node, textRaw: node.textRaw ?? name, type: classification && type === 'process' ? 'rect' : type };
    });
    const seen = new Set();
    const connections = edges.map(edge => {
      row = edge.row;
      const from = edge.from.id;
      const to = edge.to.id;
      let type = edge.line ? 'line' : null;
      let label = edge.label;
      const branch = /^(Так|Ні|Yes|No)(?::\s*|$)/i.exec(label);
      if (!edge.line && edge.from.type === 'decision' && branch) {
        type = /^(так|yes)$/i.test(branch[1]) ? 'yes' : 'no';
        label = label.slice(branch[0].length);
      }
      if (label.length > maxLabel) fail('Скоротіть підпис з’єднання до ' + maxLabel + ' символів.');
      const id = 'conn-' + from + '-' + to + (type ? '-' + type : '');
      const key = edge.line ? [from, to].sort().join('/') : id;
      if (seen.has(key)) fail('Це з’єднання вже є.');
      seen.add(key);
      return { id, from, to, type, label: label || null };
    });
    return { version: 2, diagramTitle: '', shapeCounter: shapes.length, shapes, connections };
  }

  function serialize(project) {
    const { shapes, connections } = project;
    if (!shapes.length) throw new Error('Спершу додайте блок до схеми.');
    checkSize(shapes.length, connections.length);
    const names = new Map();
    const lines = ['flowchart TD'];
    shapes.forEach((shape, i) => {
      const name = 'N' + (i + 1);
      const type = ['rect', 'text'].includes(shape.type) ? 'process' : shape.type;
      const form = forms.find(([key]) => key === type);
      if (!form) throw new Error('Для карти знань збережіть проєкт .artflow.');
      names.set(shape.id, name);
      lines.push('  ' + name + form[1] + '"' + encode(shape.textRaw ?? '') + '"' + form[2]);
    });
    for (const conn of connections) {
      const branch = conn.type === 'yes' ? 'Так' : conn.type === 'no' ? 'Ні' : '';
      const label = branch && conn.label ? branch + ': ' + conn.label : branch || conn.label;
      const op = conn.type === 'line' ? '---' : '-->';
      lines.push('  ' + names.get(conn.from) + ' ' + op + (label ? '|"' + encode(label) + '"|' : '') + ' ' + names.get(conn.to));
    }
    const result = lines.join('\n') + '\n';
    if (result.length > MAX_LENGTH) throw new Error('Скоротіть текст блоків для експорту Mermaid.');
    parse(result);
    return result;
  }

  window.FlowchartsMermaid = { parse, serialize, MAX_LENGTH };
}());
