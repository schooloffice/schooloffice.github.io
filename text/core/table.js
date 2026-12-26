'use strict';
/* core/table.js — сітка таблиці: об'єднання, рядки, стовпці, ширини, межі й заливка */

// Комірка сітки — перетин рядка й стовпця; клітинка (td, th) займає одну або кілька комірок.
// Команди працюють із цілою логічною таблицею: частини, розрізані аркушами, спершу зшиває
// join(), а пагінатор потім ділить таблицю знову. Клітинка, яку розрізала межа аркуша, має на
// наступній частині порожнє продовження (data-art-cell-cont); у документ воно не потрапляє.
const ArtTable = (() => {
  const CONTINUED = 'data-art-cell-cont';
  const CUT = 'data-art-cell-cut'; // той самий номер у розрізаної клітинки, що й у продовжень
  const REPEATED = 'data-art-table-repeat';
  const MAX_COLUMNS = 63; // стільки стовпців дозволяє Word
  const MIN_COLUMN_WIDTH = 48;
  const SIDES = ['Top', 'Right', 'Bottom', 'Left'];
  const OPPOSITE = { Top: 'Bottom', Right: 'Left', Bottom: 'Top', Left: 'Right' };
  const BLOCKS = 'p,div,h1,h2,h3,h4,blockquote,ul,ol,table,figure,hr';

  const _cutId = cell => cell.getAttribute(CUT) || cell.getAttribute(CONTINUED);
  let _lastCut = 0;

  // ── Сітка ──
  function rowsOf(tables) {
    return [].concat(tables).flatMap(table => [...table.rows].filter(row => !row.hasAttribute(REPEATED)));
  }

  function grid(tables) {
    const rows = rowsOf(tables);
    const slots = rows.map(() => []);
    const items = [];
    const byCell = new Map();
    rows.forEach((row, r) => {
      let c = 0;
      [...row.cells].forEach(cell => {
        while (slots[r][c]) c += 1;
        const height = Math.min(cell.rowSpan || 1, rows.length - r);
        const over = cell.hasAttribute(CONTINUED) ? slots[r - 1]?.[c] : null;
        // Клітинку могли видалити разом із рядком: до чужої сусідки зверху продовження не приростає.
        const above = over && _cutId(over.cell) === cell.getAttribute(CONTINUED) ? over : null;
        const item = above || { cell, row: r, col: c, rowSpan: 0, colSpan: cell.colSpan };
        if (!above) {
          items.push(item);
          byCell.set(cell, item);
        } else byCell.set(cell, above);
        item.rowSpan = r + height - item.row;
        for (let y = r; y < r + height; y += 1) for (let x = c; x < c + cell.colSpan; x += 1) slots[y][x] = slots[y][x] || item;
        c += cell.colSpan;
      });
    });
    return { rows, slots, items, byCell, cols: Math.max(0, ...slots.map(row => row.length)) };
  }

  const bottom = item => item.row + item.rowSpan;
  const right = item => item.col + item.colSpan;

  // Прямокутник від клітинки до клітинки, розширений так, щоб кожна клітинка входила цілою.
  function rectOf(map, from, to = from) {
    const a = map.byCell.get(from);
    const b = map.byCell.get(to);
    if (!a || !b) return null;
    const rect = {
      top: Math.min(a.row, b.row), left: Math.min(a.col, b.col),
      bottom: Math.max(bottom(a), bottom(b)), right: Math.max(right(a), right(b))
    };
    for (let grew = true; grew;) {
      grew = false;
      itemsIn(map, rect).forEach(item => {
        const next = {
          top: Math.min(rect.top, item.row), left: Math.min(rect.left, item.col),
          bottom: Math.max(rect.bottom, bottom(item)), right: Math.max(rect.right, right(item))
        };
        if (Object.keys(next).some(key => next[key] !== rect[key])) grew = true;
        Object.assign(rect, next);
      });
    }
    return rect;
  }

  function itemsIn(map, rect) {
    return map.items.filter(item => item.row < rect.bottom && bottom(item) > rect.top && item.col < rect.right && right(item) > rect.left);
  }

  // Рядки, які продовження таблиці повторює на кожному аркуші: рядок заголовків, рядки під його
  // об'єднаннями й наступні рядки лише із заголовків.
  function headerRowCount(table) {
    const map = grid(table);
    if (!map.rows[0] || !(map.rows[0].querySelector(':scope > th') || map.rows[0].parentElement.tagName === 'THEAD')) return 0;
    let count = 1;
    for (let r = 0; r < count; r += 1) map.items.filter(item => item.row === r).forEach(item => { count = Math.max(count, bottom(item)); });
    const allHeader = row => row?.cells.length && [...row.cells].every(cell => cell.tagName === 'TH');
    while (allHeader(map.rows[count])) count += 1;
    if (count < map.rows.length) return count;
    // Заголовок, об'єднаний з усіма рядками, повторити неможливо.
    return map.items.some(item => item.row === 0 && item.rowSpan > 1) ? 0 : 1;
  }

  // ── Частини таблиці на різних аркушах ──
  // Готує розріз перед рядком index: клітинці, що перетинає межу, лишає рядки над нею, а продовження
  // з рештою рядків ставить у перший рядок нової частини.
  function cutRowSpans(table, index) {
    const map = grid(table);
    // Зліва направо: сусідні продовження стають перед тією самою клітинкою.
    const crossing = map.items.filter(item => item.row < index && bottom(item) > index).sort((a, b) => a.col - b.col);
    const places = crossing.map(item => ({ item, before: _cellAt(map, index, right(item)) }));
    places.forEach(({ item, before }) => {
      const rest = item.cell.cloneNode(false);
      if (!_cutId(item.cell)) item.cell.setAttribute(CUT, String(_lastCut += 1));
      rest.removeAttribute(CUT);
      rest.setAttribute(CONTINUED, _cutId(item.cell));
      rest.setAttribute('contenteditable', 'false');
      rest.rowSpan = bottom(item) - index;
      _setSpan(item.cell, 'rowSpan', index - item.row);
      map.rows[index].insertBefore(rest, before);
    });
  }

  // Повертає розрізаним клітинкам їхню висоту. first — перший рядок приєднаної частини;
  // drop(продовження, клітинка) прибирає продовження.
  function healRowSpans(table, first, drop = cell => cell.remove()) {
    if (!first?.querySelector(`:scope > [${CONTINUED}]`)) return;
    const map = grid(table);
    [...first.cells].filter(cell => cell.hasAttribute(CONTINUED)).forEach(cell => {
      const item = map.byCell.get(cell);
      if (!item || item.cell === cell) {
        release(cell);
        return;
      }
      _setSpan(item.cell, 'rowSpan', item.rowSpan);
      drop(cell, item.cell);
    });
  }

  // Продовження, чиєї клітинки вже немає, стає звичайною порожньою клітинкою.
  function release(cell) {
    cell.removeAttribute(CONTINUED);
    cell.removeAttribute('contenteditable');
    if (!cell.childNodes.length) cell.append(document.createElement('br'));
  }

  // Аркуш розрізає таблицю в останньому tbody, тож туди й повертаються рядки.
  function _bodyOf(table) {
    let body = table.tBodies[table.tBodies.length - 1];
    if (!body) body = table.appendChild(document.createElement('tbody'));
    return body;
  }

  // Рядки з кількох thead/tbody/tfoot — в одному tbody: rowspan не виходить за межі своєї групи.
  function _singleBody(table) {
    const body = _bodyOf(table);
    if (table.rows.length === body.rows.length) return body;
    const rows = [...table.rows];
    body.append(...rows);
    [...table.children].forEach(part => { if (part !== body && /^(?:THEAD|TBODY|TFOOT)$/.test(part.tagName)) part.remove(); });
    return body;
  }

  // Приєднує рядки частини next до table; повторені заголовки зникають.
  function appendPart(table, next) {
    const body = _bodyOf(table);
    const rows = rowsOf(next);
    [...next.rows].filter(row => row.hasAttribute(REPEATED)).forEach(row => row.remove());
    body.append(...rows);
    next.remove();
    healRowSpans(table, rows[0]);
  }

  function join(parts) {
    const [table, ...rest] = parts;
    rest.forEach(part => appendPart(table, part));
    _singleBody(table);
    _fill(table);
    return table;
  }

  // Рядки з Word бувають коротші за інші: порожнє місце стає клітинками без власних меж, щоб команди
  // мали повну сітку.
  function _fill(table) {
    const map = grid(table);
    if (map.cols > MAX_COLUMNS) return;
    map.slots.forEach((slots, r) => {
      for (let c = 0; c < map.cols; c += 1) {
        if (slots[c]) continue;
        const cell = _emptyCell('td');
        cell.style.border = '0px none';
        map.rows[r].insertBefore(cell, _cellAt(map, r, c));
      }
    });
  }

  // ── Ширини стовпців ──
  // Поки всі стовпці рівні, ширин немає. Інакше їх тримає <colgroup> у відсотках: за
  // table-layout: fixed ширини клітинок діють лише з першого рядка, а він може бути об'єднаний.
  function columnShares(table) {
    const cols = [...(table.querySelector(':scope > colgroup')?.children || [])];
    const map = grid(table);
    if (!map.cols) return null;
    if (cols.length === map.cols && cols.every(col => parseFloat(col.style.width) > 0 && /%$/.test(col.style.width))) {
      const shares = cols.map(col => parseFloat(col.style.width));
      const total = shares.reduce((sum, share) => sum + share, 0);
      return shares.map(share => share / total * 100);
    }
    return null;
  }

  function setColumnShares(table, shares) {
    table.querySelectorAll(':scope > colgroup').forEach(group => group.remove());
    grid(table).items.forEach(({ cell }) => {
      cell.style.width = '';
      _tidy(cell);
    });
    if (!shares || Math.max(...shares) - Math.min(...shares) < 0.3) return;
    const total = shares.reduce((sum, share) => sum + share, 0);
    const group = document.createElement('colgroup');
    shares.forEach(share => {
      const col = document.createElement('col');
      col.style.width = `${Number((share / total * 100).toFixed(2))}%`;
      group.append(col);
    });
    table.prepend(group);
  }

  // Ширини з екрана для таблиць, де їх записано в клітинках.
  function _measuredShares(table) {
    const map = grid(table);
    const box = table.getBoundingClientRect();
    if (!box.width) return null;
    const edges = Array.from({ length: map.cols + 1 }, () => null);
    map.items.forEach(item => {
      const rect = item.cell.getBoundingClientRect();
      if (!rect.width) return;
      edges[item.col] = edges[item.col] ?? rect.left;
      edges[right(item)] = edges[right(item)] ?? rect.right;
    });
    if (edges[0] === null || edges[map.cols] === null) return null;
    for (let index = 1; index < edges.length; index += 1) {
      if (edges[index] !== null) continue;
      const next = edges.findIndex((edge, at) => at > index && edge !== null);
      edges[index] = edges[index - 1] + (edges[next] - edges[index - 1]) / (next - index + 1);
    }
    return edges.slice(1).map((edge, index) => Math.max(0.5, (edge - edges[index]) / box.width * 100));
  }

  // Перед зміною сітки: null — стовпці рівні.
  function _sharesBefore(table) {
    const shares = columnShares(table);
    if (shares) return shares;
    return table.querySelector(':scope > colgroup') || grid(table).items.some(({ cell }) => cell.style.width) ? _measuredShares(table) : null;
  }

  // delta — у пікселях аркуша; null — рівна частка.
  function resizeColumns(table, from, to, delta) {
    const { cols } = grid(table);
    const shares = _sharesBefore(table) || Array.from({ length: cols }, () => 100 / cols);
    const width = table.offsetWidth || 1;
    const own = shares.slice(from, to);
    const rest = shares.filter((share, index) => index < from || index >= to);
    if (!rest.length) return false;
    const min = MIN_COLUMN_WIDTH / width * 100;
    const wanted = own.map(share => (delta === null ? 100 / cols : Math.max(min, share + delta / width * 100)));
    const limit = Math.max(own.reduce((sum, share) => sum + share, 0), 100 - min * rest.length);
    const total = Math.min(limit, wanted.reduce((sum, share) => sum + share, 0));
    const wantedTotal = wanted.reduce((sum, share) => sum + share, 0);
    const restTotal = rest.reduce((sum, share) => sum + share, 0);
    const next = shares.map((share, index) => (index >= from && index < to
      ? wanted[index - from] * total / wantedTotal
      : share * (100 - total) / restTotal));
    const changed = next.some((share, index) => Math.abs(share - shares[index]) > 0.05);
    if (changed) setColumnShares(table, next);
    return changed;
  }

  // ── Дрібниці клітинок ──
  function _setSpan(cell, prop, value) {
    if (value > 1) cell[prop] = value;
    else cell.removeAttribute(prop);
  }

  function _tidy(cell) {
    if (cell.getAttribute('style') === '') cell.removeAttribute('style');
  }

  function _emptyCell(tag) {
    const cell = document.createElement(tag);
    cell.append(document.createElement('br'));
    return cell;
  }

  function isEmptyCell(cell) {
    return !(cell.textContent || '').replace(/\u200B/g, '').trim() && !cell.querySelector('img,table,hr,li');
  }

  // Перша клітинка рядка r, що починається в стовпці col або правіше.
  function _cellAt(map, r, col) {
    return map.items.find(item => item.row === r && item.col >= col)?.cell || null;
  }

  const getSide = (cell, side) => cell.style[`border${side}`];
  function _putSide(cell, side, value) {
    cell.style[`border${side}`] = value;
    _tidy(cell);
  }

  // Рядок без власних клітинок і стовпець, у якому нічого не починається, зайві: прибираємо їх.
  function _normalize(table, shares) {
    let map = grid(table);
    for (let r = map.rows.length - 1; r >= 0; r -= 1) {
      if (map.rows[r].cells.length) continue;
      map.items.filter(item => item.row < r && bottom(item) > r).forEach(item => {
        item.rowSpan -= 1;
        _setSpan(item.cell, 'rowSpan', item.rowSpan);
      });
      map.rows[r].remove();
    }
    map = grid(table);
    let next = shares;
    for (let c = map.cols - 1; c > 0; c -= 1) {
      if (map.items.some(item => item.col === c)) continue;
      map.items.filter(item => item.col < c && right(item) > c).forEach(item => {
        item.colSpan -= 1;
        _setSpan(item.cell, 'colSpan', item.colSpan);
      });
      if (next) next = next.flatMap((share, index) => (index === c ? [] : [index === c - 1 ? share + next[c] : share]));
    }
    return next;
  }

  // ── Об'єднання ──
  // Уміст клітинки абзацами: текст без абзацу отримує власний, з вирівнюванням клітинки.
  function _asBlocks(cell) {
    const blocks = [];
    let loose = null;
    [...cell.childNodes].forEach(node => {
      if (node.nodeType === 1 && node.matches(BLOCKS)) {
        loose = null;
        if (cell.style.textAlign && !node.style.textAlign && node.matches('p,div,h1,h2,h3,h4,blockquote')) node.style.textAlign = cell.style.textAlign;
        blocks.push(node);
        return;
      }
      if (!loose) {
        if (node.nodeType === 3 && !node.data.trim()) return;
        loose = document.createElement('p');
        loose.style.marginTop = '0pt';
        loose.style.marginBottom = '0pt';
        if (cell.style.textAlign) loose.style.textAlign = cell.style.textAlign;
        blocks.push(loose);
      }
      loose.append(node);
    });
    return blocks;
  }

  function merge(table, rect) {
    const map = grid(table);
    const items = itemsIn(map, rect);
    if (items.length < 2) return null;
    const shares = _sharesBefore(table);
    const target = map.slots[rect.top][rect.left]?.cell || items[0].cell;
    const sides = {
      Right: getSide(map.slots[rect.top][rect.right - 1]?.cell || target, 'Right'),
      Bottom: getSide(map.slots[rect.bottom - 1][rect.left]?.cell || target, 'Bottom')
    };
    const filled = items.map(item => item.cell).filter(cell => !isEmptyCell(cell));
    if (filled.length === 1 && filled[0] !== target) {
      target.replaceChildren(...filled[0].childNodes);
      target.style.textAlign = filled[0].style.textAlign;
    } else if (filled.length > 1) {
      const blocks = filled.flatMap(_asBlocks);
      target.replaceChildren(...blocks);
      target.style.textAlign = '';
    }
    items.forEach(({ cell }) => { if (cell !== target) cell.remove(); });
    _setSpan(target, 'rowSpan', rect.bottom - rect.top);
    _setSpan(target, 'colSpan', rect.right - rect.left);
    Object.entries(sides).forEach(([side, value]) => _putSide(target, side, value));
    setColumnShares(table, _normalize(table, shares));
    return target;
  }

  function split(table, cells) {
    const merged = cells.filter(cell => cell.rowSpan > 1 || cell.colSpan > 1);
    if (!merged.length) return false;
    const shares = _sharesBefore(table);
    merged.forEach(cell => {
      const map = grid(table);
      const item = map.byCell.get(cell);
      const own = Object.fromEntries(SIDES.map(side => [side, getSide(cell, side)]));
      const inner = SIDES.every(side => own[side] === own.Top) ? own.Top : '';
      const place = (piece, r, c) => {
        const edge = { Top: r === item.row, Bottom: r === bottom(item) - 1, Left: c === item.col, Right: c === right(item) - 1 };
        SIDES.forEach(side => _putSide(piece, side, edge[side] ? own[side] : inner));
      };
      for (let r = item.row; r < bottom(item); r += 1) {
        const before = r === item.row ? cell.nextSibling : _cellAt(map, r, right(item));
        // Під заголовком — звичайні клітинки, якщо решта рядка не із заголовків.
        const others = [...map.rows[r].cells];
        const tag = cell.tagName === 'TH' && (r === item.row || (others.length && others.every(other => other.tagName === 'TH'))) ? 'th' : 'td';
        for (let c = item.col; c < right(item); c += 1) {
          if (r === item.row && c === item.col) continue;
          const piece = _emptyCell(tag);
          piece.style.backgroundColor = cell.style.backgroundColor;
          place(piece, r, c);
          map.rows[r].insertBefore(piece, before);
        }
      }
      place(cell, item.row, item.col);
      _setSpan(cell, 'rowSpan', 1);
      _setSpan(cell, 'colSpan', 1);
    });
    setColumnShares(table, shares);
    return true;
  }

  // ── Рядки й стовпці ──
  // Нова клітинка поруч зі зразком: його бічні межі й заливка. Межа, біля якої вона стає, — та сама.
  function _cellLike(sample, near, [sideA, sideB], tag) {
    const cell = _emptyCell(tag);
    if (!sample) return cell;
    [sideA, sideB].forEach(side => _putSide(cell, side, getSide(sample, side)));
    [near, OPPOSITE[near]].forEach(side => _putSide(cell, side, getSide(sample, near)));
    if (sample.tagName === tag.toUpperCase()) cell.style.backgroundColor = sample.style.backgroundColor;
    _tidy(cell);
    return cell;
  }

  // Рядок перед рядком index; index = кількість рядків — у кінець. from — рядок-зразок.
  function insertRow(table, index, from) {
    _singleBody(table);
    const map = grid(table);
    const shares = _sharesBefore(table);
    const near = index > from ? 'Bottom' : 'Top';
    const fresh = document.createElement('tr');
    const last = index === map.rows.length;
    for (let c = 0; c < map.cols;) {
      const item = map.slots[from][c];
      if (item && item.row < index && bottom(item) > index) {
        item.cell.rowSpan = item.rowSpan + 1;
        c = right(item);
        continue;
      }
      // Крайній рядок: лінія, що була зовнішньою, стає внутрішньою, тож беремо вигляд внутрішніх.
      const cell = _cellLike(item?.cell, near, ['Left', 'Right'], 'td');
      if (item && (last || index === 0) && map.rows.length > 1) {
        const inner = getSide(item.cell, OPPOSITE[near]);
        _putSide(cell, OPPOSITE[near], inner);
        if (c === item.col) _putSide(item.cell, near, inner);
      }
      fresh.append(cell);
      c += 1;
    }
    if (last) map.rows[index - 1].after(fresh);
    else map.rows[index].before(fresh);
    setColumnShares(table, shares);
    return fresh;
  }

  function insertColumn(table, index, from) {
    _singleBody(table);
    const map = grid(table);
    if (map.cols >= MAX_COLUMNS) return null;
    const shares = _sharesBefore(table);
    const near = index > from ? 'Right' : 'Left';
    const edge = index === map.cols || index === 0;
    let first = null;
    for (let r = 0; r < map.rows.length;) {
      const item = map.slots[r][from];
      if (item && item.col < index && right(item) > index) {
        item.cell.colSpan = item.colSpan + 1;
        r = bottom(item);
        continue;
      }
      const cell = _cellLike(item?.cell, near, ['Top', 'Bottom'], item?.cell.tagName === 'TH' && item.row === r ? 'th' : 'td');
      if (item && edge && map.cols > 1) {
        const inner = getSide(item.cell, OPPOSITE[near]);
        _putSide(cell, OPPOSITE[near], inner);
        if (r === item.row) _putSide(item.cell, near, inner);
      }
      map.rows[r].insertBefore(cell, _cellAt(map, r, index));
      first = first || cell;
      r += 1;
    }
    if (shares) shares.splice(index, 0, shares[from]);
    setColumnShares(table, shares);
    return first || map.slots[0][from]?.cell;
  }

  // Видаляє рядки [from, to). Текст клітинки, що починається тут, а закінчується нижче, лишається.
  // Повертає клітинку для курсора; null — рядків не лишилося.
  function deleteRows(table, from, to) {
    _singleBody(table);
    const map = grid(table);
    if (to - from >= map.rows.length) return null;
    const shares = _sharesBefore(table);
    // Зліва направо: перенесені клітинки можуть ставати перед тією самою.
    [...map.items].sort((a, b) => a.col - b.col).forEach(item => {
      const inside = Math.min(bottom(item), to) - Math.max(item.row, from);
      if (inside <= 0 || inside === item.rowSpan) return;
      if (item.row >= from) map.rows[to].insertBefore(item.cell, _cellAt(map, to, right(item)));
      _setSpan(item.cell, 'rowSpan', item.rowSpan - inside);
    });
    map.rows.slice(from, to).forEach(row => row.remove());
    setColumnShares(table, _normalize(table, shares));
    const rest = grid(table);
    return rest.slots[Math.min(from, rest.rows.length - 1)][0]?.cell || rest.items[0].cell;
  }

  function deleteColumns(table, from, to, row = 0) {
    _singleBody(table);
    const map = grid(table);
    if (to - from >= map.cols) return null;
    let shares = _sharesBefore(table);
    map.items.forEach(item => {
      const inside = Math.min(right(item), to) - Math.max(item.col, from);
      if (inside <= 0) return;
      if (inside === item.colSpan) item.cell.remove();
      else _setSpan(item.cell, 'colSpan', item.colSpan - inside);
    });
    if (shares) shares = shares.filter((share, index) => index < from || index >= to);
    shares = _normalize(table, shares);
    setColumnShares(table, shares);
    const rest = grid(table);
    const slots = rest.slots[Math.min(row, rest.rows.length - 1)];
    return slots[Math.min(from, slots.length - 1)]?.cell || rest.items[0].cell;
  }

  // ── Межі й заливка ──
  // Лінія між клітинками спільна, тож пишемо її з обох боків. hidden, на відміну від none,
  // прибирає лінію, навіть якщо сусідня клітинка має типову.
  function _setEdge(map, rect, item, side, value) {
    _putSide(item.cell, side, value);
    const vertical = side === 'Left' || side === 'Right';
    const beyond = { Top: item.row - 1, Bottom: bottom(item), Left: item.col - 1, Right: right(item) }[side];
    const [start, end] = vertical ? [item.row, bottom(item)] : [item.col, right(item)];
    const neighbours = new Set();
    for (let at = start; at < end; at += 1) neighbours.add(vertical ? map.slots[at]?.[beyond] : map.slots[beyond]?.[at]);
    neighbours.forEach(next => {
      if (!next || next === item) return;
      const [from, to] = vertical ? [next.row, bottom(next)] : [next.col, right(next)];
      const [low, high] = vertical ? [rect.top, rect.bottom] : [rect.left, rect.right];
      const back = OPPOSITE[side];
      if (from >= low && to <= high) _putSide(next.cell, back, value);
      // Сусідня клітинка довша за виділення: її межу не чіпаємо, лише не даємо їй сховати нову лінію.
      else if (/hidden/.test(getSide(next.cell, back)) && !/hidden/.test(value)) _putSide(next.cell, back, value);
    });
  }

  // kind: all, outer, none. value — «2px solid #000000».
  function setBorders(table, rect, kind, value) {
    const map = grid(table);
    const line = kind === 'none' ? 'hidden' : value;
    itemsIn(map, rect).forEach(item => {
      const outer = { Top: item.row === rect.top, Bottom: bottom(item) === rect.bottom, Left: item.col === rect.left, Right: right(item) === rect.right };
      SIDES.forEach(side => { if (kind !== 'outer' || outer[side]) _setEdge(map, rect, item, side, line); });
    });
  }

  function setFill(table, rect, color) {
    itemsIn(grid(table), rect).forEach(({ cell }) => {
      // Клітинка заголовка сіра сама собою, тож без заливки вона біла.
      cell.style.backgroundColor = color || (cell.tagName === 'TH' ? '#ffffff' : '');
      _tidy(cell);
    });
  }

  // Рядки таблиці для текстових форматів: клітинка стоїть на своєму місці, решта її комірок порожні.
  function textRows(table, read) {
    const map = grid(table);
    return map.slots.map((row, r) => Array.from({ length: map.cols }, (_, c) => {
      const item = row[c];
      return item && item.row === r && item.col === c ? read(item.cell) : '';
    }));
  }

  return {
    CONTINUED, SIDES, grid, rowsOf, rectOf, itemsIn, headerRowCount, isEmptyCell,
    cutRowSpans, healRowSpans, release, appendPart, join, columnShares, setColumnShares, resizeColumns,
    merge, split, insertRow, insertColumn, deleteRows, deleteColumns, setBorders, setFill, textRows
  };
})();
