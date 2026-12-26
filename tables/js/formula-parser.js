'use strict';

// ---- Formula tokenizer + parser → AST ----
// Замість послідовних String.replace будуємо дерево розбору. Це дає коректне
// вкладення функцій, абсолютні посилання ($A$1) і однозначні коди помилок.
//
// Вузли AST:
//   { type:'num', value, extraDigits? }   extraDigits — записано понад 15 значущих цифр
//   { type:'str', value }
//   { type:'ref', col, row, colAbs, rowAbs }   // col — індекс із 0
//   { type:'range', start:refNode, end:refNode }
//   { type:'unary', op:'-'|'+'|'%post', operand }
//   { type:'binary', op, left, right }
//   { type:'call', name, args:[node] }
//   { type:'empty' }                           // пропущений аргумент функції
//   inParens: true — вузол узято в дужки (див. evalBinary)
//   { type:'name', name }                      // іменований діапазон (named-ranges.js)

// Понад 15 значущих цифр: Excel решту відкидає ще під час введення.
function hasExtraDigits(text) {
  return String(text ?? '').replace(/[Ee].*$/, '').replace(/[.,]/, '').replace(/^0+|0+$/g, '').length > 15;
}

// Кома між цифрами: дріб (1,5) чи роздільник аргументів, як у формулах з англійського Excel?
// Дріб — якщо аргументи розділяє «;», якщо кома стоїть поза дужками функції або якщо функція
// приймає лише один аргумент. Тож SUM(1,5;2) — 3,5, а SUM(1,5) без «;» — 6, як у відкритих файлах.
function usesSemicolons(src) {
  return src.replace(/"[^"]*"|'[^']*'/g, '').includes(';');
}

function takesOneArgument(name) {
  return typeof arityOf === 'function' && arityOf(name)?.[1] === 1;
}

function tokenizeFormula(src) {
  const s = String(src || '');
  const n = s.length;
  const tokens = [];
  let i = 0;
  const semicolons = usesSemicolons(s);
  const brackets = []; // відкриті дужки: назва функції або null

  const isDigit = ch => ch >= '0' && ch <= '9';
  const isLetter = ch => (ch >= 'A' && ch <= 'Z') || (ch >= 'a' && ch <= 'z');
  const isCyr = ch => ch >= 'Ѐ' && ch <= 'ӿ';
  const isNameStart = ch => isLetter(ch) || isCyr(ch) || ch === '_';

  const CROSS_SHEET_RE = /^([A-Za-z_Ѐ-ӿ][A-Za-z0-9_Ѐ-ӿ]*)!(\$?)([A-Za-z]+)(\$?)(\d+)/;
  const QUOTED_SHEET_RE = /^'([^']+)'!(\$?)([A-Za-z]+)(\$?)(\d+)/;
  const PLAIN_REF_RE = /^(\$?)([A-Za-z]+)(\$?)(\d+)/;
  const ERR_RE = /^#(DIV\/0!|REF!|NAME\?|VALUE!|NUM!|N\/A|CIRC!)/;

  while (i < n) {
    const ch = s[i];

    if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r') { i++; continue; }

    // Літерал помилки (#REF!, #DIV/0! …) — з'являється після видалення клітинок
    if (ch === '#') {
      const em = ERR_RE.exec(s.slice(i));
      if (em) { tokens.push({ type: 'err', value: em[0] }); i += em[0].length; continue; }
      throw new Error('Unexpected character: #');
    }

    // Рядковий літерал "..."; подвоєні лапки всередині — це одні лапки
    if (ch === '"') {
      let j = i + 1;
      let str = '';
      while (j < n && (s[j] !== '"' || s[j + 1] === '"')) { str += s[j]; j += s[j] === '"' ? 2 : 1; }
      if (j >= n) throw new Error('Unterminated string');
      tokens.push({ type: 'str', value: str });
      i = j + 1;
      continue;
    }

    // Число
    if (isDigit(ch) || (ch === '.' && isDigit(s[i + 1]))) {
      let j = i;
      while (j < n && isDigit(s[j])) j++;
      const caller = brackets.length ? brackets[brackets.length - 1] : null;
      const isDecimalComma = s[j] === ',' && isDigit(s[j + 1]) && (semicolons || caller === null || takesOneArgument(caller));
      if (s[j] === '.' || isDecimalComma) { j++; while (j < n && isDigit(s[j])) j++; }
      const exponent = /^[Ee][+-]?\d+/.exec(s.slice(j, j + 8)); // 1E-3, як записує Excel
      if (exponent) j += exponent[0].length;
      tokens.push({ type: 'num', value: parseFloat(s.slice(i, j).replace(',', '.')), text: s.slice(i, j), at: i });
      i = j;
      continue;
    }

    // Міжаркушеве посилання з лапками: 'Назва аркуша'!A1
    if (ch === "'") {
      const q = QUOTED_SHEET_RE.exec(s.slice(i));
      if (q) {
        tokens.push({ type: 'ref', sheet: q[1], col: colToIndex(q[3]), row: parseInt(q[5], 10), colAbs: q[2] === '$', rowAbs: q[4] === '$' });
        i += q[0].length;
        continue;
      }
      throw new Error('Unexpected character: ' + ch);
    }

    // Посилання на клітинку (можливо з $ та префіксом аркуша Назва!A1)
    if (ch === '$' || isNameStart(ch)) {
      const cs = CROSS_SHEET_RE.exec(s.slice(i));
      if (cs) {
        tokens.push({ type: 'ref', sheet: cs[1], col: colToIndex(cs[3]), row: parseInt(cs[5], 10), colAbs: cs[2] === '$', rowAbs: cs[4] === '$' });
        i += cs[0].length;
        continue;
      }

      const refMatch = PLAIN_REF_RE.exec(s.slice(i));
      // «LOG10(» — функція, а не клітинка LOG10: після адреси одразу відкривальна дужка.
      if (refMatch && !/^\s*\(/.test(s.slice(i + refMatch[0].length))) {
        tokens.push({
          type: 'ref',
          col: colToIndex(refMatch[2]),
          row: parseInt(refMatch[4], 10),
          colAbs: refMatch[1] === '$',
          rowAbs: refMatch[3] === '$'
        });
        i += refMatch[0].length;
        continue;
      }

      // Назва (функція або іменований діапазон). text — написання автора, call — далі «(».
      let j = i;
      // Крапка всередині назви функції (RANK.EQ) — лише між літерами.
      while (j < n && (isLetter(s[j]) || isCyr(s[j]) || s[j] === '_' || isDigit(s[j])
        || (s[j] === '.' && j > i && isLetter(s[j - 1]) && isLetter(s[j + 1] || '')))) j++;
      // «$» без адреси: без цієї перевірки порожня назва зациклювала токенізатор.
      if (j === i) throw new Error('Unexpected character: ' + ch);
      let k = j;
      while (k < n && (s[k] === ' ' || s[k] === '\t' || s[k] === '\n' || s[k] === '\r')) k++;
      const text = s.slice(i, j);
      tokens.push({ type: 'name', value: text.toUpperCase(), text, call: s[k] === '(' });
      i = j;
      continue;
    }

    // Двознакові оператори порівняння
    const two = s.slice(i, i + 2);
    if (two === '>=' || two === '<=' || two === '<>' || two === '!=') {
      tokens.push({ type: 'op', value: two === '!=' ? '<>' : two });
      i += 2;
      continue;
    }

    // Однознакові оператори / пунктуація
    if ('+-*/^&(),;:%<>='.includes(ch)) {
      const previous = tokens[tokens.length - 1];
      if (ch === '(') brackets.push(previous?.type === 'name' ? previous.value : null);
      else if (ch === ')') brackets.pop();
      tokens.push({ type: 'op', value: ch });
      i++;
      continue;
    }

    throw new Error('Unexpected character: ' + ch);
  }

  tokens.push({ type: 'eof' });
  return tokens;
}

function parseFormula(src) {
  const tokens = tokenizeFormula(src);
  let pos = 0;
  const peek = () => tokens[pos];
  const next = () => tokens[pos++];
  const isOp = v => peek().type === 'op' && peek().value === v;
  const eatOp = v => { if (isOp(v)) { pos++; return true; } return false; };
  const expectOp = v => { if (!eatOp(v)) throw new Error('Expected ' + v); };

  function parseExpr() { return parseComparison(); }

  function parseComparison() {
    let left = parseConcat();
    while (peek().type === 'op' && ['=', '<>', '<', '>', '<=', '>='].includes(peek().value)) {
      const op = next().value;
      left = { type: 'binary', op, left, right: parseConcat() };
    }
    return left;
  }

  // «&» слабший за + і −, але сильніший за порівняння.
  function parseConcat() {
    let left = parseAdditive();
    while (eatOp('&')) left = { type: 'binary', op: '&', left, right: parseAdditive() };
    return left;
  }

  function parseAdditive() {
    let left = parseMultiplicative();
    while (isOp('+') || isOp('-')) {
      const op = next().value;
      left = { type: 'binary', op, left, right: parseMultiplicative() };
    }
    return left;
  }

  function parseMultiplicative() {
    let left = parsePower();
    while (isOp('*') || isOp('/')) {
      const op = next().value;
      left = { type: 'binary', op, left, right: parsePower() };
    }
    return left;
  }

  // Як у Excel: знак сильніший за степінь (-2^2 = 4), а 2^3^2 рахується зліва направо (64).
  function parsePower() {
    let left = parseUnary();
    while (eatOp('^')) left = { type: 'binary', op: '^', left, right: parseUnary() };
    return left;
  }

  function parseUnary() {
    if (isOp('-') || isOp('+')) {
      const op = next().value;
      return { type: 'unary', op, operand: parseUnary() };
    }
    return parsePostfix();
  }

  function parsePostfix() {
    let node = parsePrimary();
    while (isOp('%')) { next(); node = { type: 'unary', op: '%post', operand: node }; }
    return node;
  }

  // Пропущений аргумент, як у PMT(A1;B1;C1;;1): рахується як порожня клітинка.
  function parseArgument() {
    return isOp(',') || isOp(';') || isOp(')') ? { type: 'empty' } : parseExpr();
  }

  function parsePrimary() {
    const t = peek();

    if (t.type === 'num') { next(); return { type: 'num', value: t.value, ...(hasExtraDigits(t.text) && { extraDigits: true }) }; }
    if (t.type === 'str') { next(); return { type: 'str', value: t.value }; }
    if (t.type === 'err') { next(); return { type: 'err', value: t.value }; }

    if (isOp('(')) {
      next();
      const e = parseExpr();
      expectOp(')');
      return { ...e, inParens: true };
    }

    if (t.type === 'ref') {
      next();
      if (isOp(':')) {
        next();
        if (peek().type !== 'ref') throw new Error('Expected cell after :');
        return { type: 'range', start: t, end: next() };
      }
      return t;
    }

    if (t.type === 'name') {
      next();
      if (isOp('(')) {
        next();
        const args = [];
        if (!isOp(')')) {
          args.push(parseArgument());
          while (eatOp(',') || eatOp(';')) args.push(parseArgument());
        }
        expectOp(')');
        return { type: 'call', name: t.value, args };
      }
      // Гола назва без "(" — іменований діапазон; невідоме ім'я дає #NAME? під час обчислення
      return { type: 'name', name: t.value };
    }

    throw new Error('Unexpected token');
  }

  const ast = parseExpr();
  if (peek().type !== 'eof') throw new Error('Unexpected trailing tokens');
  return ast;
}

// Та сама формула з десятковими крапками. Решту тексту не змінює; формулу, якої не розібрати, — теж.
function withDecimalPoints(src) {
  let out = String(src ?? '');
  let tokens;
  try { tokens = tokenizeFormula(out); } catch { return out; }
  for (const { type, text, at } of tokens) {
    if (type !== 'num' || !text.includes(',')) continue;
    const comma = at + text.indexOf(',');
    out = `${out.slice(0, comma)}.${out.slice(comma + 1)}`;
  }
  return out;
}

window.TablesFormulaParser = { parseFormula, tokenizeFormula, withDecimalPoints };
