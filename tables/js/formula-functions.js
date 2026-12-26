'use strict';

// ---- Function registry ----
// Кожна функція отримує (argNodes, ctx). ctx надає:
//   evalScalar(node)      — обчислити вузол у скаляр (number|string|null)
//   toNumber(value)       — привести до числа (текст → #VALUE!)
//   isTruthy(value)       — істинність умови
//   num(node)             — toNumber(evalScalar(node))
//   matrix(node, errors)  — значення діапазону рядками [рядок][стовпець]; errors: true — клітинка
//                           з помилкою стає { error: код }, а не зупиняє обчислення
//   deref(node)           — ім'я, OFFSET, INDIRECT, CHOOSE → посилання або звичайний вузол
//   origin()              — { col, row } клітинки з формулою або null
//   collectValues(nodes)  — плоский масив значень (діапазони розгорнуто за рядками)
// IF обчислює лише потрібну гілку; AND і OR, як у Excel, — усі аргументи.

function isFormulaNumber(v) {
  return typeof v === 'number' && Number.isFinite(v);
}

// Остання дія «+» або «-», як у Excel: коли від більшого доданка лишилося менше ніж 8 останніх
// двійкових одиниць, це залишок заокруглення, а не результат (0,1+0,2-0,3 = 0).
function addLikeExcel(a, b) {
  const sum = a + b;
  const larger = Math.max(Math.abs(a), Math.abs(b));
  if (sum === 0 || Math.abs(sum) > larger * 2e-15) return sum;
  return Math.abs(sum) < 2 ** (Math.floor(Math.log2(larger)) - 49) ? 0 : sum;
}

function excelSum(values) {
  if (!values.length) return 0;
  const last = values.length - 1;
  let sum = 0;
  for (let i = 0; i < last; i++) sum += values[i];
  return addLikeExcel(sum, values[last]);
}

function valueToNumberOrNull(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (v === null || v === undefined) return null;
  const n = textToNumber(String(v).trim());
  return Number.isFinite(n) ? n : null;
}

// Шаблон із підстановками Excel: * — будь-яка кількість символів, ? — один символ,
// ~ перед будь-яким символом робить його буквальним. Повертає RegExp (без урахування регістру).
function wildcardToRegExp(pattern, anchored) {
  let out = '';
  const src = String(pattern);
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (ch === '~') {
      i++; // «~» у кінці Excel пропускає
      out += (src[i] ?? '').replace(/[.*?+^${}()|[\]\\\/-]/g, '\\$&');
    } else if (ch === '*') out += '[\\s\\S]*';
    else if (ch === '?') out += '[\\s\\S]';
    else out += ch.replace(/[.+^${}()|[\]\\\/-]/g, '\\$&');
  }
  return new RegExp(anchored ? `^${out}$` : out, 'i');
}

function hasWildcard(text) {
  return /[*?~]/.test(String(text));
}

// Порядок тексту, як в Excel на українському Windows: за абеткою, без урахування регістру.
// Мова «en» тут навмисно: українські літери в ній стоять за абеткою, а латиниця, як і в Excel, — перед
// кирилицею. З мовою «uk» браузер ставить кирилицю першою.
// Ґ та ї браузер вважає різновидами г та і, а в Excel це окремі літери після них. Тому замінюємо їх
// на «г» та «і» з грузинською літерою, яка стоїть після всієї кирилиці.
// Дефіс і апостроф не впливають на порядок, доки решта тексту різна: «пʼять» і «пять» стоять поруч.
let textCollator = null;
function compareTexts(a, b) {
  if (a === b) return 0;
  if (!textCollator) textCollator = new Intl.Collator('en', { sensitivity: 'accent' });
  const spell = text => text.replace(/[ґҐ]/g, 'гჰ').replace(/[їЇ]/g, 'іჰ');
  const strip = text => text.replace(/['ʼ-]/g, '');
  const [x, y] = [strip(a), strip(b)];
  return textCollator.compare(spell(x), spell(y)) || Math.sign(a.length - x.length - (b.length - y.length)) || textCollator.compare(spell(a), spell(b));
}

// Число в критерії: «5», «1 234,5» або «10%».
function criteriaNumber(text) {
  const percent = /^(.*\d)\s*%\s*$/.exec(text);
  const number = valueToNumberOrNull(percent ? percent[1] : text);
  return percent && number !== null ? number / 100 : number;
}

// Чи дорівнює клітинка логічному значенню (1 або 0): формула дає у ПЛЮС число, а клітинка,
// відкрита з XLSX, містить слово TRUE або FALSE.
function equalsLogical(cell, logical) {
  return cell === logical || (typeof cell === 'string' && cell.toUpperCase() === (logical ? 'TRUE' : 'FALSE'));
}

// Будує предикат для критерію COUNTIF/SUMIF/AVERAGEIF і *IFS.
// Критерій — число або рядок: "текст", ">5", "<=10", "<>3", "а*", "?б".
// Для "=" і "<>" працюють підстановки * та ?; порівняння тексту — без урахування регістру.
// Оператори > < >= <= порівнюють число лише з числами, а текст — лише з текстом. Клітинку
// з помилкою ({ error }) вибирає тільки «<>».
function makeCriteriaPredicate(criteria) {
  if (criteria?.error) return v => v?.error === criteria.error;
  if (criteria?.logical !== undefined) return v => equalsLogical(v, criteria.logical);
  const source = criteria === null || criteria === undefined ? 0 : criteria; // порожня клітинка — 0
  const m = /^(>=|<=|<>|>|<|=)?([\s\S]*)$/.exec(String(source));
  const op = m[1] || '=';
  const rhs = m[2];
  const parsed = typeof source === 'number' ? source : criteriaNumber(rhs);
  const number = parsed === null ? null : clean15(parsed); // Excel порівнює 15 значущих цифр
  const isOrder = op !== '=' && op !== '<>';
  let matches;
  if (number !== null) {
    if (isOrder) {
      return v => typeof v === 'number' && orderMatches(Math.sign(clean15(v) - number), op);
    }
    // Рівність знаходить і число, записане текстом; «<>5» виключає лише справжнє число 5.
    matches = (v) => {
      const n = op === '=' && !v?.error ? valueToNumberOrNull(v) : v;
      return typeof n === 'number' && clean15(n) === number;
    };
  } else if (isOrder) {
    return v => rhs !== '' && typeof v === 'string' && orderMatches(compareTexts(v, rhs), op);
  } else if (rhs === '') {
    // "=" — лише зовсім порожня клітинка, а "" — ще й формула, що дала порожній текст.
    matches = v => v === null || v === undefined || (!m[1] && v === '');
  } else if (FORMULA_ERROR_CODES.includes(rhs.toUpperCase())) {
    matches = v => v?.error === rhs.toUpperCase();
  } else if (/[*?]/.test(rhs)) { // без * і ? тильда в критерії — звичайний символ, на відміну від MATCH
    const pattern = wildcardToRegExp(rhs, true);
    matches = v => typeof v === 'string' && pattern.test(v);
  } else {
    const lower = rhs.toLowerCase();
    matches = v => typeof v === 'string' && v.toLowerCase() === lower;
  }
  return op === '<>' ? v => !matches(v) : matches;
}

// Чи відповідає знак різниці (-1, 0, 1) оператору порівняння.
function orderMatches(sign, op) {
  switch (op) {
    case '=': return sign === 0;
    case '<>': return sign !== 0;
    case '>': return sign > 0;
    case '<': return sign < 0;
    case '>=': return sign >= 0;
    case '<=': return sign <= 0;
    default: return false;
  }
}

// ---- Фінансові функції PV/FV/PMT ----
// Сигнатури й формули — як у Microsoft Excel (контрольні значення в
// tests/tables-formula-behavior.html отримано з Excel 16):
//   PV(rate, nper, pmt, [fv], [type])   FV(rate, nper, pmt, [pv], [type])
//   PMT(rate, nper, pv, [fv], [type])
// rate — ставка за період (річна / 12 для щомісячних платежів), nper — кількість
// періодів. Знак грошового потоку: сплачене — від'ємне, отримане — додатне.
// type: 0 (або пропущено) — платіж наприкінці періоду; будь-яке інше число — на початку.
function financeArgs(a, ctx) {
  if (a.length < 3 || a.length > 5) throw formulaError(FORMULA_ERRORS.VALUE);
  const values = a.map(node => ctx.num(node));
  return {
    rate: values[0],
    nper: values[1],
    third: values[2],
    fourth: a.length > 3 ? values[3] : 0,
    type: a.length > 4 && values[4] !== 0 ? 1 : 0
  };
}

// (1 + rate)^nper з правилами POWER у Excel: 0^0 — #NUM!, 0 у від'ємному степені —
// #DIV/0!, переповнення — #NUM!, а не нескінченність чи 0.
function financeGrowth(rate, nper) {
  const base = 1 + rate;
  if (base === 0 && nper === 0) throw formulaError(FORMULA_ERRORS.NUM);
  if (base === 0 && nper < 0) throw formulaError(FORMULA_ERRORS.DIV0);
  const growth = Math.pow(base, nper);
  if (!Number.isFinite(growth)) throw formulaError(FORMULA_ERRORS.NUM);
  return growth;
}

function financeResult(value) {
  if (!Number.isFinite(value)) throw formulaError(FORMULA_ERRORS.NUM);
  return value;
}

// ---- Date serials (Excel-сумісні: дні від 1899-12-30) ----
const DATE_EPOCH_UTC = Date.UTC(1899, 11, 30);

function ymdToSerial(y, m, d) {
  return Math.round((Date.UTC(y, m - 1, d) - DATE_EPOCH_UTC) / 86400000);
}

function todaySerial() {
  const n = new Date();
  return ymdToSerial(n.getFullYear(), n.getMonth() + 1, n.getDate());
}

function nowSerial() {
  const n = new Date();
  const dayFrac = (n.getHours() * 3600 + n.getMinutes() * 60 + n.getSeconds()) / 86400;
  return todaySerial() + dayFrac;
}

function serialToDateString(serial, withTime) {
  const s = Number(serial);
  if (!Number.isFinite(s)) return String(serial);
  const whole = Math.floor(s);
  const dt = new Date(DATE_EPOCH_UTC + whole * 86400000);
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  let out = `${dd}.${mm}.${dt.getUTCFullYear()}`;
  if (withTime) {
    const totalSec = Math.round((s - whole) * 86400);
    const hh = String(Math.floor(totalSec / 3600) % 24).padStart(2, '0');
    const mi = String(Math.floor(totalSec / 60) % 60).padStart(2, '0');
    out += ` ${hh}:${mi}`;
  }
  return out;
}

const FORMULA_FUNCTIONS = {
  // Агрегатні: з клітинок беруть лише числа, а текст у дужках перетворюють на число (statNumbers)
  SUM: (a, ctx) => excelSum(statNumbers(a, ctx)),
  AVERAGE: (a, ctx) => {
    const v = statNumbers(a, ctx);
    if (!v.length) throw formulaError(FORMULA_ERRORS.DIV0);
    return excelSum(v) / v.length;
  },
  AVG: (a, ctx) => FORMULA_FUNCTIONS.AVERAGE(a, ctx), // аліас (deprecated)
  MAX: (a, ctx) => { const v = statNumbers(a, ctx); return v.length ? Math.max(...v) : 0; },
  MIN: (a, ctx) => { const v = statNumbers(a, ctx); return v.length ? Math.min(...v) : 0; },
  MEDIAN: (a, ctx) => {
    const v = statNumbers(a, ctx).sort((x, y) => x - y);
    if (!v.length) throw formulaError(FORMULA_ERRORS.NUM);
    const m = Math.floor(v.length / 2);
    return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
  },
  COUNT: (a, ctx) => countedValues(a, ctx)
    .filter(({ value, direct }) => (direct ? value === null || valueToNumberOrNull(value) !== null : isFormulaNumber(value))).length,
  COUNTA: (a, ctx) => countedValues(a, ctx).filter(({ value, direct }) => direct || value !== null).length,

  // Умовні (для журналів/відомостей)
  COUNTIF: (a, ctx) => {
    const pred = makeCriteriaPredicate(criteriaValue(a[1], ctx));
    return referenceMatrix(a[0], ctx).flat().filter(pred).length;
  },
  // На відміну від SUM, крихітний залишок двійкового віднімання тут Excel не зводить до нуля.
  SUMIF: (a, ctx) => sumOf(valuesByCriteria(a, ctx)),
  AVERAGEIF: (a, ctx) => {
    const v = valuesByCriteria(a, ctx);
    if (!v.length) throw formulaError(FORMULA_ERRORS.DIV0);
    return sumOf(v) / v.length;
  },

  // Логічні (IF — у REFERENCE_FUNCTIONS)
  AND: (a, ctx) => (logicalValues(a, ctx).every(Boolean) ? 1 : 0),
  OR: (a, ctx) => (logicalValues(a, ctx).some(Boolean) ? 1 : 0),
  NOT: (a, ctx) => ctx.isTruthy(ctx.evalScalar(a[0])) ? 0 : 1,

  // Унарні математичні
  ABS: (a, ctx) => Math.abs(ctx.num(a[0])),
  INT: (a, ctx) => Math.floor(clean15(ctx.num(a[0]))),
  FLOOR: (a, ctx) => roundToMultiple(a, ctx, false),
  CEIL: (a, ctx) => Math.ceil(clean15(ctx.num(a[0]))) + 0,
  CEILING: (a, ctx) => roundToMultiple(a, ctx, true),
  SQRT: (a, ctx) => {
    const v = ctx.num(a[0]);
    if (v < 0) throw formulaError(FORMULA_ERRORS.NUM);
    return Math.sqrt(v);
  },

  // Бінарні математичні
  ROUND: (a, ctx) => {
    const n = ctx.num(a[0]);
    return roundDecimal(n, a.length > 1 ? ctx.num(a[1]) : 0, Math.round);
  },
  POW: (a, ctx) => Math.pow(ctx.num(a[0]), ctx.num(a[1])),
  POWER: (a, ctx) => excelPower(ctx.num(a[0]), ctx.num(a[1])),
  // Остача має знак дільника. Завелику частку (від 1 125 900 000 000) Excel не рахує.
  MOD: (a, ctx) => {
    const n = ctx.num(a[0]);
    const d = ctx.num(a[1]);
    if (d === 0) throw formulaError(FORMULA_ERRORS.DIV0);
    if (Math.abs(n / d) >= 1125900000000) throw formulaError(FORMULA_ERRORS.NUM);
    const rest = n % d;
    return rest !== 0 && (rest < 0) !== (d < 0) ? rest + d : rest + 0;
  },

  // Дати (повертають серійний номер; формат «Дата» показує DD.MM.YYYY)
  TODAY: () => todaySerial(),
  NOW: () => nowSerial(),
  // Як у Excel: рік 0–1899 означає 1900 + рік, зайві місяці й дні переносяться далі.
  DATE: (a, ctx) => {
    const [y, m, d] = a.map(node => Math.floor(ctx.num(node)));
    if (y < 0 || y > 9999 || Math.abs(m) > 32767) throw formulaError(FORMULA_ERRORS.NUM);
    const serial = ymdToSerial(y < 1900 ? y + 1900 : y, m, Math.max(-32768, Math.min(32767, d)));
    if (!(serial > 0) || serial > EXCEL_MAX_DATE_SERIAL) throw formulaError(FORMULA_ERRORS.NUM);
    return serial;
  },

  // Фінансові (див. financeArgs вище)
  PV: (a, ctx) => {
    const { rate, nper, third: pmt, fourth: fv, type } = financeArgs(a, ctx);
    if (rate === 0) return financeResult(-(fv + pmt * nper));
    const growth = financeGrowth(rate, nper);
    // Excel: PV зі ставкою −1 (нульовий дисконт-множник) — #DIV/0!.
    if (growth === 0) throw formulaError(FORMULA_ERRORS.DIV0);
    return financeResult(-(fv + pmt * (1 + rate * type) * (growth - 1) / rate) / growth);
  },
  FV: (a, ctx) => {
    const { rate, nper, third: pmt, fourth: pv, type } = financeArgs(a, ctx);
    if (rate === 0) return financeResult(-(pv + pmt * nper));
    const growth = financeGrowth(rate, nper);
    return financeResult(-(pv * growth + pmt * (1 + rate * type) * (growth - 1) / rate));
  },
  PMT: (a, ctx) => {
    const { rate, nper, third: pv, fourth: fv, type } = financeArgs(a, ctx);
    // Excel: нуль періодів і ставка ≤ −1 — #NUM!, а не ділення на нуль.
    if (nper === 0 || rate <= -1) throw formulaError(FORMULA_ERRORS.NUM);
    if (rate === 0) return financeResult(-(pv + fv) / nper);
    // Excel рахує PMT без переповнення: PMT(0,1;100000;1000) = −100, а крихітна ставка
    // не вироджується в ділення на нуль. Тому (1+rate)^nper − 1 беремо через expm1/log1p,
    // а при зростанні ділимо чисельник і знаменник на (1+rate)^nper.
    const logGrowth = nper * Math.log1p(rate);
    const factor = 1 + rate * type;
    if (logGrowth > 0) {
      const inverse = Math.exp(-logGrowth);
      return financeResult(-(rate * (pv + fv * inverse)) / (factor * -Math.expm1(-logGrowth)));
    }
    return financeResult(-(rate * (pv * Math.exp(logGrowth) + fv)) / (factor * Math.expm1(logGrowth)));
  }
};

// ---- Допоміжні функції для пошуку, тексту, дат ----
function fnError(code) { return formulaError(code); }

function requireArgs(a, min, max) {
  if (a.length < min || (max !== undefined && a.length > max)) throw fnError(FORMULA_ERRORS.VALUE);
}

// Число як текст: 15 значущих цифр; понад 20 символів — запис 1E+20, як у Excel.
function numberToText(n) {
  if (n === 0) return '0';
  const [mantissa, exponentText] = Math.abs(n).toExponential(14).split('e');
  const digits = mantissa.replace('.', '').replace(/0+$/, '');
  const exponent = Number(exponentText);
  let plain;
  if (exponent < 0) plain = '0.' + '0'.repeat(-exponent - 1) + digits;
  else if (digits.length <= exponent + 1) plain = digits.padEnd(exponent + 1, '0');
  else plain = `${digits.slice(0, exponent + 1)}.${digits.slice(exponent + 1)}`;
  if (plain.length > 20) {
    const power = String(Math.abs(exponent)).padStart(2, '0');
    plain = `${digits[0]}${digits.length > 1 ? '.' + digits.slice(1) : ''}E${exponent < 0 ? '-' : '+'}${power}`;
  }
  return (n < 0 ? '-' : '') + plain;
}

function toText(v) {
  if (v === null || v === undefined) return '';
  return typeof v === 'number' ? numberToText(v) : String(v);
}

// Порівняння для пошуку: число з числом, текст з текстом (без урахування регістру).
// null — типи несумісні (або клітинка порожня), такі клітинки пошук пропускає.
function lookupCompare(cell, key) {
  if (typeof cell !== typeof key || cell === null) return null;
  return typeof key === 'number' ? Math.sign(cell - key) : compareTexts(cell, key);
}

function lookupEquals(cell, key) {
  if (typeof key === 'number') return typeof cell === 'number' && cell === key;
  if (typeof cell !== 'string') return false;
  if (hasWildcard(key)) return wildcardToRegExp(key, true).test(cell);
  return cell.toLowerCase() === String(key).toLowerCase();
}

function lookupKey(ctx, node) {
  const v = ctx.evalScalar(node);
  return v === null || v === undefined ? 0 : v;
}

// Індекс точного збігу або -1.
function exactIndex(vector, key, keyNode) {
  if (typeof key === 'number' && isLogicalNode(keyNode)) return vector.findIndex(cell => equalsLogical(cell, key));
  for (let i = 0; i < vector.length; i++) if (lookupEquals(vector[i], key)) return i;
  return -1;
}

// Приблизний пошук Excel — ділення навпіл: у впорядкованому списку це останнє значення, не більше
// за key (direction 1) або не менше за нього (direction -1). У невпорядкованому відповідь та сама,
// що й у Excel. Клітинки іншого типу пропускаємо.
function approxIndex(vector, key, direction) {
  let low = 0;
  let high = vector.length - 1;
  let best = -1;
  while (low <= high) {
    const middle = Math.floor((low + high) / 2);
    let at = middle;
    while (at <= high && lookupCompare(vector[at], key) === null) at++;
    if (at > high) { high = middle - 1; continue; }
    const c = lookupCompare(vector[at], key) * direction;
    if (c === 0) {
      while (at < high && lookupCompare(vector[at + 1], key) === 0) at++;
      return at;
    }
    if (c < 0) { best = at; low = at + 1; } else high = middle - 1;
  }
  return best;
}

// MATCH з типом -1: перше точне значення або останнє більше, доки список спадає.
function descendingIndex(vector, key) {
  let best = -1;
  for (let i = 0; i < vector.length; i++) {
    const c = lookupCompare(vector[i], key);
    if (c === null) continue;
    if (c === 0) return i;
    if (c < 0) break;
    best = i;
  }
  return best;
}

function transpose(matrix) {
  return matrix[0].map((_, c) => matrix.map(row => row[c]));
}

// VLOOKUP/HLOOKUP: matrix уже орієнтована так, що шукаємо в першому рядку.
function lookupInRows(a, ctx, byRow) {
  requireArgs(a, 3, 4);
  const key = lookupKey(ctx, a[0]);
  let table = ctx.matrix(a[1], true);
  if (byRow) table = transpose(table); // HLOOKUP: перший рядок стає першим стовпцем
  const approx = a.length > 3 ? ctx.isTruthy(ctx.evalScalar(a[3])) : true;
  const firstColumn = table.map(row => row[0]);
  const found = approx ? approxIndex(firstColumn, key, 1) : exactIndex(firstColumn, key, a[0]);
  // Excel спершу шукає, а вже потім дивиться на номер стовпця.
  if (found < 0) throw fnError(FORMULA_ERRORS.NA);
  const index = ctx.num(a[2]);
  if (index < 1) throw fnError(FORMULA_ERRORS.VALUE);
  if (Math.floor(index) > table[0].length) throw fnError(FORMULA_ERRORS.REF);
  return cellOrError(table[found][Math.floor(index) - 1]);
}

// Значення клітинки з matrix(node, true): помилку повертаємо помилкою.
function cellOrError(value) {
  if (value?.error) throw fnError(value.error);
  return value;
}

// Клітинки посилання разом із помилками. Замість посилання Excel тут нічого іншого не приймає.
// size — { height, width }: діапазон такого розміру від лівої верхньої клітинки.
function referenceMatrix(argNode, ctx, size) {
  let node = ctx.deref(argNode);
  if (node.type === 'err') throw fnError(node.value);
  if (!isReferenceNode(node)) throw fnError(FORMULA_ERRORS.VALUE);
  if (size) {
    const box = referenceBox(node);
    node = computedReference(box.sheet, box.col, box.row, size.height, size.width);
  }
  return ctx.matrix(node, true);
}

// Діапазон замість одного критерію — #VALUE!: масивів немає, а 0 збігів був би тихою помилкою.
function criteriaValue(argNode, ctx) {
  const target = tryDeref(argNode, ctx);
  if ('error' in target) return target;
  let { node } = target;
  if (node.type === 'range') {
    const box = referenceBox(node);
    if (box.height !== 1 || box.width !== 1) throw fnError(FORMULA_ERRORS.VALUE);
    node = node.start;
  }
  const r = tryEvaluate(node, ctx);
  if ('error' in r) return r;
  return isLogicalNode(node) && typeof r.value === 'number' ? { logical: r.value } : r.value;
}

// Числа для SUMIF і AVERAGEIF: діапазон суми має розмір діапазону умови.
function valuesByCriteria(a, ctx) {
  const range = referenceMatrix(a[0], ctx);
  const pred = makeCriteriaPredicate(criteriaValue(a[1], ctx));
  const values = a.length > 2 ? referenceMatrix(a[2], ctx, { height: range.length, width: range[0].length }) : range;
  return values.flat().filter((_, i) => pred(range[Math.floor(i / range[0].length)][i % range[0].length]))
    .map(cellOrError).filter(isFormulaNumber);
}

// Спільна частина COUNTIFS/SUMIFS/AVERAGEIFS/MAXIFS/MINIFS: булевий масив збігів за всіма
// парами (діапазон; критерій), починаючи з аргументу firstPair. Діапазони мають бути одного розміру.
function ifsMatches(a, ctx, firstPair) {
  if (a.length < firstPair + 2 || (a.length - firstPair) % 2 !== 0) throw fnError(FORMULA_ERRORS.VALUE);
  const size = m => `${m.length}x${m[0].length}`;
  const values = referenceMatrix(a[0], ctx);
  let matches = values.flat().map(() => true);
  for (let i = firstPair; i < a.length; i += 2) {
    const range = i === 0 ? values : referenceMatrix(a[i], ctx);
    const pred = makeCriteriaPredicate(criteriaValue(a[i + 1], ctx));
    if (size(range) !== size(values)) throw fnError(FORMULA_ERRORS.VALUE);
    const cells = range.flat();
    matches = matches.map((matched, k) => matched && pred(cells[k]));
  }
  return { matches, values: values.flat() };
}

function ifsNumbers(a, ctx) {
  const { matches, values } = ifsMatches(a, ctx, 1);
  return values.filter((v, i) => matches[i]).map(cellOrError).filter(isFormulaNumber);
}

// Значення для COUNT і COUNTA: { value, direct }, де direct — записане прямо в дужках.
// Помилки вони не повертають, а рахують (COUNTA) чи пропускають (COUNT).
function countedValues(argNodes, ctx) {
  return argNodes.flatMap((arg) => {
    const { node, error } = tryDeref(arg, ctx);
    if (error) return [{ value: { error }, direct: true }];
    if (isReferenceNode(node)) return ctx.matrix(node, true).flat().map(value => ({ value, direct: false }));
    const r = tryEvaluate(node, ctx);
    return [{ value: 'error' in r ? r : r.value, direct: true }];
  });
}

const LOGICAL_TEXT_RE = /^(?:TRUE|FALSE)$/i;

// Умови для AND і OR: текст і порожні клітинки Excel пропускає; якщо нічого не лишилося — #VALUE!.
// Слова TRUE і FALSE — логічні значення: так ПЛЮС зберігає їх, коли відкриває XLSX.
function logicalValues(argNodes, ctx) {
  const out = [];
  for (const arg of argNodes) {
    if (arg.type === 'empty') { out.push(false); continue; }
    for (const v of ctx.collectValues([arg])) {
      if (typeof v === 'number' || (typeof v === 'string' && LOGICAL_TEXT_RE.test(v))) out.push(ctx.isTruthy(v));
    }
  }
  if (!out.length) throw fnError(FORMULA_ERRORS.VALUE);
  return out;
}

// Значення, яке не є помилкою CIRC: IFERROR та ISERROR не маскують цикли.
function tryEvaluate(node, ctx) {
  const depth = calcDepth;
  try {
    return { value: ctx.evalScalar(node) };
  } catch (e) {
    const code = e && e.message;
    if (!(e && (e.isFormulaError || isFormulaErrorCode(code))) || code === FORMULA_ERRORS.CIRC) throw e;
    calcDepth = depth;
    return { error: code };
  }
}

// Те саме для deref: { node } або { error }. Глибину відновлюємо, інакше цикл не знайдеться.
function tryDeref(node, ctx) {
  const depth = calcDepth;
  try { return { node: ctx.deref(node) }; } catch (e) {
    if (!isFormulaErrorCode(e?.message) || e.message === FORMULA_ERRORS.CIRC) throw e;
    calcDepth = depth;
    return { error: e.message };
  }
}

// 15 значущих цифр, з якими Excel округлює: 0,29*100 — це 29, а не 28,999999999999996.
function clean15(n) {
  return Number(n.toPrecision(15));
}

// Округлення до знака після коми (від'ємний digits — до десятків, сотень …). rounding — Math.round
// (половина від нуля), Math.ceil (від нуля) або Math.floor (до нуля): працює з модулем числа.
function roundDecimal(n, digits, rounding) {
  const places = Math.trunc(digits);
  if (n === 0 || places > 300) return n;
  if (places < -308) {
    if (rounding === Math.ceil) throw fnError(FORMULA_ERRORS.NUM);
    return 0;
  }
  // Степінь 10 має бути точним, тож для від'ємної кількості знаків ділимо, а не множимо на 0,01.
  const f = Math.pow(10, Math.abs(places));
  const scaled = places < 0 ? Math.abs(n) / f : Math.abs(n) * f;
  if (!Number.isFinite(scaled)) return n;
  const r = rounding(clean15(scaled));
  const out = Math.sign(n) * (places < 0 ? r * f : r / f) + 0;
  if (!Number.isFinite(out)) throw fnError(FORMULA_ERRORS.NUM);
  return out;
}

// FLOOR і CEILING: до кратного кроку. Без кроку (так у старих файлах ПЛЮС) — до цілого.
function roundToMultiple(a, ctx, up) {
  const n = ctx.num(a[0]);
  const step = a.length > 1 ? ctx.num(a[1]) : 1;
  if (n === 0) return 0;
  if (step === 0) {
    if (up) return 0;
    throw fnError(FORMULA_ERRORS.DIV0);
  }
  if (n > 0 && step < 0) throw fnError(FORMULA_ERRORS.NUM);
  const count = clean15(n / step);
  return (up ? Math.ceil(count) : Math.floor(count)) * step + 0;
}

function groupThousands(intText) {
  return intText.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

// Дати: серійний номер або текст ISO (рррр-мм-дд) / дд.мм.рррр.
function dateValueToSerial(v) {
  if (v === null || v === undefined) return 0;
  if (typeof v === 'number') {
    if (v < 0 || v >= EXCEL_MAX_DATE_SERIAL + 1) throw fnError(FORMULA_ERRORS.NUM);
    return Math.floor(v);
  }
  const s = String(v).trim();
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(s);
  let y, mo, d;
  if (m) { y = +m[1]; mo = +m[2]; d = +m[3]; }
  else if ((m = /^(\d{1,2})\.(\d{1,2})\.(\d{4})/.exec(s))) { d = +m[1]; mo = +m[2]; y = +m[3]; }
  else {
    const n = textToNumber(s);
    if (Number.isFinite(n)) return dateValueToSerial(n);
    throw fnError(FORMULA_ERRORS.VALUE);
  }
  const serial = ymdToSerial(y, mo, d);
  const check = new Date(DATE_EPOCH_UTC + serial * 86400000);
  if (check.getUTCMonth() + 1 !== mo || check.getUTCDate() !== d) throw fnError(FORMULA_ERRORS.VALUE);
  return serial;
}

// Рік, місяць і день для YEAR, MONTH і DAY. Порожня клітинка (0) — це «0 січня 1900», як у Excel.
function calendarParts(a, ctx) {
  const serial = dateValueToSerial(ctx.evalScalar(a[0]));
  return serial === 0 ? { y: 1900, m: 1, d: 0 } : serialParts(serial);
}

function serialParts(serial) {
  const dt = new Date(DATE_EPOCH_UTC + serial * 86400000);
  return { y: dt.getUTCFullYear(), m: dt.getUTCMonth() + 1, d: dt.getUTCDate(), dow: dt.getUTCDay() };
}

// Підтримувані формати TEXT: 0, 0.00, #,##0, #,##0.00, 0%, 0.00%, dd.mm.yyyy, dd.mm.yy, yyyy-mm-dd.
function formatTextValue(source, format) {
  const fmt = String(format);
  if (fmt === '') return '';
  let value = source === null || source === undefined ? 0 : source;
  const lower = fmt.toLowerCase();
  const dateFormats = { 'dd.mm.yyyy': 1, 'dd.mm.yy': 1, 'yyyy-mm-dd': 1 };
  if (dateFormats[lower]) {
    if (typeof value === 'string') {
      try { value = value.trim() === '' ? value : dateValueToSerial(value); } catch { /* не дата — лишаємо текст */ }
    }
    if (typeof value !== 'number') return toText(value);
    if (value < 0) throw fnError(FORMULA_ERRORS.VALUE);
    const p = serialParts(Math.floor(value));
    const dd = String(p.d).padStart(2, '0');
    const mm = String(p.m).padStart(2, '0');
    if (lower === 'dd.mm.yyyy') return `${dd}.${mm}.${p.y}`;
    if (lower === 'dd.mm.yy') return `${dd}.${mm}.${String(p.y).slice(-2)}`;
    return `${p.y}-${mm}-${dd}`;
  }
  const m = /^(#,##)?0(?:\.(0+))?(%)?$/.exec(fmt);
  if (!m) throw fnError(FORMULA_ERRORS.VALUE);
  if (typeof value === 'string') value = valueToNumberOrNull(value) ?? value;
  if (typeof value !== 'number') return toText(value);
  const decimals = m[2] ? m[2].length : 0;
  const scaled = m[3] ? value * 100 : value;
  const rounded = roundDecimal(scaled, decimals, Math.round);
  let text = Math.abs(rounded).toFixed(decimals);
  if (Math.abs(rounded) >= 1e15) {
    // toFixed показав би тут двійковий хвіст або 1e+22, а Excel після 15 цифр пише нулі.
    const [mantissa, exponent] = Math.abs(rounded).toExponential(14).split('e');
    text = mantissa.replace('.', '').padEnd(Number(exponent) + 1, '0') + (decimals ? '.' + '0'.repeat(decimals) : '');
  }
  if (m[1]) {
    const [intPart, frac] = text.split('.');
    text = groupThousands(intPart) + (frac !== undefined ? '.' + frac : '');
  }
  const negative = rounded < 0 && Number(text.replace(/,/g, '')) !== 0;
  return (negative ? '-' : '') + text + (m[3] ? '%' : '');
}

// Великі літери посимвольно: «ß» лишається «ß», а не стає «SS», як і в Excel.
function upperCase(text) {
  return Array.from(text, (ch) => { const up = ch.toUpperCase(); return up.length === ch.length ? up : ch; }).join('');
}

function flattenTexts(nodes, ctx) {
  return ctx.collectValues(nodes);
}

Object.assign(FORMULA_FUNCTIONS, {
  // ---- Пошук і посилання ----
  VLOOKUP: (a, ctx) => lookupInRows(a, ctx, false),
  HLOOKUP: (a, ctx) => lookupInRows(a, ctx, true),
  MATCH: (a, ctx) => {
    requireArgs(a, 2, 3);
    const key = lookupKey(ctx, a[0]);
    const node = ctx.deref(a[1]);
    if (!isReferenceNode(node)) { ctx.evalScalar(node); throw fnError(FORMULA_ERRORS.NA); }
    const matrix = ctx.matrix(node, true);
    if (matrix.length > 1 && matrix[0].length > 1) throw fnError(FORMULA_ERRORS.NA);
    const vector = matrix.length === 1 ? matrix[0] : matrix.map(row => row[0]);
    const type = a.length > 2 ? Math.trunc(ctx.num(a[2])) : 1;
    let found;
    if (type === 0) found = exactIndex(vector, key, a[0]);
    else if (type > 0) found = approxIndex(vector, key, 1);
    else found = descendingIndex(vector, key);
    if (found < 0) throw fnError(FORMULA_ERRORS.NA);
    return found + 1;
  },

  // ---- Умовні агрегати ----
  COUNTIFS: (a, ctx) => ifsMatches(a, ctx, 0).matches.filter(Boolean).length,
  SUMIFS: (a, ctx) => sumOf(ifsNumbers(a, ctx)),
  AVERAGEIFS: (a, ctx) => {
    const v = ifsNumbers(a, ctx);
    if (!v.length) throw fnError(FORMULA_ERRORS.DIV0);
    return sumOf(v) / v.length;
  },
  MAXIFS: (a, ctx) => { const v = ifsNumbers(a, ctx); return v.length ? Math.max(...v) : 0; },
  MINIFS: (a, ctx) => { const v = ifsNumbers(a, ctx); return v.length ? Math.min(...v) : 0; },

  // ---- Помилки і логіка ----
  IFERROR: (a, ctx) => {
    requireArgs(a, 2, 2);
    const r = tryEvaluate(a[0], ctx);
    return 'error' in r ? ctx.evalScalar(a[1]) : r.value;
  },
  IFNA: (a, ctx) => {
    requireArgs(a, 2, 2);
    const r = tryEvaluate(a[0], ctx);
    if (r.error === FORMULA_ERRORS.NA) return ctx.evalScalar(a[1]);
    if ('error' in r) throw fnError(r.error);
    return r.value;
  },
  ISBLANK: (a, ctx) => {
    requireArgs(a, 1, 1);
    const r = tryEvaluate(a[0], ctx);
    return !('error' in r) && (r.value === null || r.value === undefined) ? 1 : 0;
  },
  ISNUMBER: (a, ctx) => {
    requireArgs(a, 1, 1);
    const r = tryEvaluate(a[0], ctx);
    return !('error' in r) && isFormulaNumber(r.value) ? 1 : 0;
  },
  ISTEXT: (a, ctx) => {
    requireArgs(a, 1, 1);
    const r = tryEvaluate(a[0], ctx);
    return !('error' in r) && typeof r.value === 'string' ? 1 : 0;
  },
  ISERROR: (a, ctx) => { requireArgs(a, 1, 1); return 'error' in tryEvaluate(a[0], ctx) ? 1 : 0; },
  ISNA: (a, ctx) => { requireArgs(a, 1, 1); return tryEvaluate(a[0], ctx).error === FORMULA_ERRORS.NA ? 1 : 0; },
  NA: () => { throw fnError(FORMULA_ERRORS.NA); },
  TRUE: () => 1,
  FALSE: () => 0,

  // ---- Рейтинг і порядкова статистика ----
  RANK: (a, ctx) => {
    requireArgs(a, 2, 3);
    const n = ctx.num(a[0]);
    const values = referenceMatrix(a[1], ctx).flat().map(cellOrError).filter(isFormulaNumber);
    const ascending = a.length > 2 && ctx.num(a[2]) !== 0;
    if (!values.includes(n)) throw fnError(FORMULA_ERRORS.NA);
    return 1 + values.filter(v => (ascending ? v < n : v > n)).length;
  },
  LARGE: (a, ctx) => {
    requireArgs(a, 2, 2);
    const k = ctx.num(a[1]); // помилка в номері в Excel важить більше
    const v = statNumbers([a[0]], ctx).sort((x, y) => y - x);
    if (k < 1 || Math.ceil(k) > v.length) throw fnError(FORMULA_ERRORS.NUM);
    return v[Math.ceil(k) - 1];
  },
  SMALL: (a, ctx) => {
    requireArgs(a, 2, 2);
    const k = ctx.num(a[1]);
    const v = statNumbers([a[0]], ctx).sort((x, y) => x - y);
    if (k < 1 || k > v.length) throw fnError(FORMULA_ERRORS.NUM);
    return v[Math.floor(k) - 1];
  },
  COUNTBLANK: (a, ctx) => {
    requireArgs(a, 1, 1);
    return referenceMatrix(a[0], ctx).flat().filter(v => v === null || v === undefined || v === '').length;
  },

  // ---- Округлення та математика ----
  ROUNDUP: (a, ctx) => { requireArgs(a, 1, 2); return roundDecimal(ctx.num(a[0]), a.length > 1 ? ctx.num(a[1]) : 0, Math.ceil); },
  ROUNDDOWN: (a, ctx) => { requireArgs(a, 1, 2); return roundDecimal(ctx.num(a[0]), a.length > 1 ? ctx.num(a[1]) : 0, Math.floor); },
  TRUNC: (a, ctx) => { requireArgs(a, 1, 2); return roundDecimal(ctx.num(a[0]), a.length > 1 ? ctx.num(a[1]) : 0, Math.floor); },
  SIGN: (a, ctx) => { requireArgs(a, 1, 1); return Math.sign(ctx.num(a[0])) + 0; },
  PRODUCT: (a, ctx) => {
    // Пропущений аргумент PRODUCT, на відміну від SUM чи MAX, не рахує.
    const v = statNumbers(a.filter(arg => arg.type !== 'empty'), ctx);
    return v.length ? v.reduce((x, y) => x * y, 1) : 0;
  },
  SUMPRODUCT: (a, ctx) => {
    requireArgs(a, 1);
    const matrices = a.map(node => ctx.matrix(node));
    const rows = matrices[0].length;
    const cols = matrices[0][0].length;
    if (matrices.some(m => m.length !== rows || m[0].length !== cols)) throw fnError(FORMULA_ERRORS.VALUE);
    let sum = 0;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        let product = 1;
        for (const m of matrices) product *= isFormulaNumber(m[r][c]) ? m[r][c] : 0; // текст рахується як 0
        sum += product;
      }
    }
    return sum;
  },
  RAND: () => Math.random(),
  RANDBETWEEN: (a, ctx) => {
    requireArgs(a, 2, 2);
    const [bottom, top] = a.map(node => ctx.num(node));
    if (bottom > top) throw fnError(FORMULA_ERRORS.NUM);
    const low = Math.ceil(bottom);
    const high = Math.max(low, Math.floor(top)); // між 1,2 і 1,8 цілих немає: Excel дає 2
    return low + Math.floor(Math.random() * (high - low + 1));
  },
  PI: () => Math.PI,
  EXP: (a, ctx) => { requireArgs(a, 1, 1); return Math.exp(ctx.num(a[0])); },
  LN: (a, ctx) => {
    requireArgs(a, 1, 1);
    const v = ctx.num(a[0]);
    if (v <= 0) throw fnError(FORMULA_ERRORS.NUM);
    return Math.log(v);
  },
  LOG10: (a, ctx) => {
    requireArgs(a, 1, 1);
    const v = ctx.num(a[0]);
    if (v <= 0) throw fnError(FORMULA_ERRORS.NUM);
    return Math.log10(v);
  },
  LOG: (a, ctx) => {
    requireArgs(a, 1, 2);
    const v = ctx.num(a[0]);
    const base = a.length > 1 ? ctx.num(a[1]) : 10;
    if (v <= 0 || base <= 0) throw fnError(FORMULA_ERRORS.NUM);
    if (base === 1) throw fnError(FORMULA_ERRORS.DIV0);
    // Для основи 10 і 2 беремо точні log10/log2, щоб LOG(1000) було рівно 3.
    if (base === 10) return Math.log10(v);
    if (base === 2) return Math.log2(v);
    return Math.log(v) / Math.log(base);
  },

  // ---- Текст ----
  LEN: (a, ctx) => { requireArgs(a, 1, 1); return toText(ctx.evalScalar(a[0])).length; },
  LEFT: (a, ctx) => {
    requireArgs(a, 1, 2);
    const s = toText(ctx.evalScalar(a[0]));
    const n = a.length > 1 ? Math.floor(ctx.num(a[1])) : 1;
    if (n < 0) throw fnError(FORMULA_ERRORS.VALUE);
    return s.slice(0, n);
  },
  RIGHT: (a, ctx) => {
    requireArgs(a, 1, 2);
    const s = toText(ctx.evalScalar(a[0]));
    const n = a.length > 1 ? Math.floor(ctx.num(a[1])) : 1;
    if (n < 0) throw fnError(FORMULA_ERRORS.VALUE);
    return n === 0 ? '' : s.slice(Math.max(0, s.length - n));
  },
  MID: (a, ctx) => {
    requireArgs(a, 3, 3);
    const s = toText(ctx.evalScalar(a[0]));
    const start = Math.trunc(ctx.num(a[1]));
    const n = Math.floor(ctx.num(a[2]));
    if (start < 1 || n < 0) throw fnError(FORMULA_ERRORS.VALUE);
    return s.substr(start - 1, n);
  },
  CONCAT: (a, ctx) => { requireArgs(a, 1); return flattenTexts(a, ctx).map(toText).join(''); },
  CONCATENATE: (a, ctx) => { requireArgs(a, 1); return a.map(node => toText(ctx.evalScalar(node))).join(''); },
  TEXTJOIN: (a, ctx) => {
    requireArgs(a, 3);
    const ignoreEmpty = a[1].type === 'empty' || ctx.isTruthy(ctx.evalScalar(a[1]));
    const delimiter = toText(ctx.evalScalar(a[0]));
    let parts = flattenTexts(a.slice(2), ctx).map(toText);
    if (ignoreEmpty) parts = parts.filter(p => p !== '');
    return parts.join(delimiter);
  },
  UPPER: (a, ctx) => { requireArgs(a, 1, 1); return upperCase(toText(ctx.evalScalar(a[0]))); },
  LOWER: (a, ctx) => { requireArgs(a, 1, 1); return toText(ctx.evalScalar(a[0])).toLowerCase(); },
  PROPER: (a, ctx) => {
    requireArgs(a, 1, 1);
    return toText(ctx.evalScalar(a[0])).replace(/\p{L}+/gu, w => upperCase(w.charAt(0)) + w.slice(1).toLowerCase());
  },
  TRIM: (a, ctx) => {
    requireArgs(a, 1, 1);
    return toText(ctx.evalScalar(a[0])).replace(/ +/g, ' ').replace(/^ | $/g, '');
  },
  SUBSTITUTE: (a, ctx) => {
    requireArgs(a, 3, 4);
    const text = toText(ctx.evalScalar(a[0]));
    const oldText = toText(ctx.evalScalar(a[1]));
    const newText = toText(ctx.evalScalar(a[2]));
    const instance = a.length > 3 ? Math.trunc(ctx.num(a[3])) : 0;
    if (a.length > 3 && instance < 1) throw fnError(FORMULA_ERRORS.VALUE);
    if (oldText === '') return text;
    if (!instance) return text.split(oldText).join(newText);
    let from = -1;
    for (let i = 0; i < instance; i++) {
      from = text.indexOf(oldText, from + 1);
      if (from < 0) return text;
    }
    return text.slice(0, from) + newText + text.slice(from + oldText.length);
  },
  REPLACE: (a, ctx) => {
    requireArgs(a, 4, 4);
    const text = toText(ctx.evalScalar(a[0]));
    const start = Math.trunc(ctx.num(a[1]));
    const n = Math.floor(ctx.num(a[2]));
    const insert = toText(ctx.evalScalar(a[3]));
    if (start < 1 || n < 0) throw fnError(FORMULA_ERRORS.VALUE);
    return text.slice(0, start - 1) + insert + text.slice(start - 1 + n);
  },
  FIND: (a, ctx) => {
    requireArgs(a, 2, 3);
    const find = toText(ctx.evalScalar(a[0]));
    const within = toText(ctx.evalScalar(a[1]));
    const start = a.length > 2 ? Math.trunc(ctx.num(a[2])) : 1;
    if (start < 1 || start > within.length + (find === '' ? 1 : 0)) throw fnError(FORMULA_ERRORS.VALUE);
    const at = within.indexOf(find, start - 1);
    if (at < 0) throw fnError(FORMULA_ERRORS.VALUE);
    return at + 1;
  },
  SEARCH: (a, ctx) => {
    requireArgs(a, 2, 3);
    const find = toText(ctx.evalScalar(a[0]));
    const within = toText(ctx.evalScalar(a[1]));
    const start = a.length > 2 ? Math.trunc(ctx.num(a[2])) : 1;
    if (start < 1 || start > within.length) throw fnError(FORMULA_ERRORS.VALUE);
    const m = wildcardToRegExp(find, false).exec(within.slice(start - 1));
    if (!m) throw fnError(FORMULA_ERRORS.VALUE);
    return m.index + start;
  },
  REPT: (a, ctx) => {
    requireArgs(a, 2, 2);
    const s = toText(ctx.evalScalar(a[0]));
    const n = Math.floor(ctx.num(a[1]));
    if (n < 0 || s.length * n > 32767) throw fnError(FORMULA_ERRORS.VALUE);
    return s.repeat(n);
  },
  EXACT: (a, ctx) => {
    requireArgs(a, 2, 2);
    return toText(ctx.evalScalar(a[0])) === toText(ctx.evalScalar(a[1])) ? 1 : 0;
  },
  TEXT: (a, ctx) => {
    requireArgs(a, 2, 2);
    return formatTextValue(ctx.evalScalar(a[0]), toText(ctx.evalScalar(a[1])));
  },

  // ---- Дата ----
  YEAR: (a, ctx) => { requireArgs(a, 1, 1); return calendarParts(a, ctx).y; },
  MONTH: (a, ctx) => { requireArgs(a, 1, 1); return calendarParts(a, ctx).m; },
  DAY: (a, ctx) => { requireArgs(a, 1, 1); return calendarParts(a, ctx).d; },
  WEEKDAY: (a, ctx) => {
    requireArgs(a, 1, 2);
    const dow = serialParts(dateValueToSerial(ctx.evalScalar(a[0]))).dow; // 0 = неділя
    const type = a.length > 1 ? Math.trunc(ctx.num(a[1])) : 1;
    // Типи 11–17: тиждень починається з понеділка, вівторка … неділі.
    if (type >= 11 && type <= 17) return (dow - (type - 10) + 7) % 7 + 1;
    if (type === 1) return dow + 1;
    if (type === 2) return (dow + 6) % 7 + 1;
    if (type === 3) return (dow + 6) % 7;
    throw fnError(FORMULA_ERRORS.NUM);
  },
  DATEDIF: (a, ctx) => {
    requireArgs(a, 3, 3);
    const start = dateValueToSerial(ctx.evalScalar(a[0]));
    const end = dateValueToSerial(ctx.evalScalar(a[1]));
    const unit = toText(ctx.evalScalar(a[2])).toLowerCase();
    if (start > end) throw fnError(FORMULA_ERRORS.NUM);
    const s = serialParts(start);
    const e = serialParts(end);
    const months = (e.y - s.y) * 12 + e.m - s.m - (e.d < s.d ? 1 : 0);
    switch (unit) {
      case 'd': return end - start;
      case 'm': return months;
      case 'y': return Math.floor(months / 12);
      case 'ym': return months % 12;
      default: throw fnError(FORMULA_ERRORS.NUM);
    }
  }
});

FORMULA_FUNCTIONS['RANK.EQ'] = FORMULA_FUNCTIONS.RANK;

// ---- Пакет Б2: статистика, тригонометрія, посилання, час, фінанси ----
// Контрольні значення й коди помилок у tests/tables-formula-behavior.html отримано з Excel 16.
//
// Кількість аргументів [мін., макс.]. Інакше Excel не приймає формулу, а ПЛЮС показує #VALUE!.
// Таблиця водночас визначає, які функції цього пакета можна кешувати в XLSX.
const FORMULA_ARITY = {
  STDEV: [1, 255], STDEVP: [1, 255], VAR: [1, 255], VARP: [1, 255], MODE: [1, 255],
  CORREL: [2, 2], QUARTILE: [2, 2], PERCENTILE: [2, 2], SUBTOTAL: [2, 255],
  SIN: [1, 1], COS: [1, 1], TAN: [1, 1], ASIN: [1, 1], ACOS: [1, 1], ATAN: [1, 1], ATAN2: [2, 2],
  RADIANS: [1, 1], DEGREES: [1, 1], FACT: [1, 1], GCD: [1, 255], LCM: [1, 255], QUOTIENT: [2, 2],
  COMBIN: [2, 2], EVEN: [1, 1], ODD: [1, 1], ISEVEN: [1, 1], ISODD: [1, 1], SUMSQ: [1, 255], ROMAN: [1, 2],
  ROW: [0, 1], COLUMN: [0, 1], ROWS: [1, 1], COLUMNS: [1, 1],
  CHOOSE: [2, 255], INDEX: [2, 3], OFFSET: [3, 5], INDIRECT: [1, 2], HYPERLINK: [1, 2],
  TIME: [3, 3], HOUR: [1, 1], MINUTE: [1, 1], SECOND: [1, 1], EDATE: [2, 2], EOMONTH: [2, 2],
  DAYS: [2, 2], WEEKNUM: [1, 2], NETWORKDAYS: [2, 3],
  NPV: [2, 255], IRR: [1, 2], NPER: [3, 5], RATE: [3, 6], CHAR: [1, 1], CODE: [1, 1]
};

// Те саме для решти функцій. Третє число — найменша кількість, яку приймає Excel, коли ПЛЮС заради
// старих файлів дозволяє менше (IF без третього аргументу дає в Excel слово FALSE, а тут 0). Зайвий аргумент — це часто десяткова кома замість крапки:
// ABS(-2,5) мовчки дало б 2.
const CLASSIC_ARITY = {
  SUM: [1, 255], AVERAGE: [1, 255], AVG: [1, 255], MAX: [1, 255], MIN: [1, 255], MEDIAN: [1, 255], COUNT: [1, 255], COUNTA: [1, 255],
  COUNTIF: [2, 2], SUMIF: [2, 3], AVERAGEIF: [2, 3], IF: [1, 3, 3], AND: [1, 255], OR: [1, 255], NOT: [1, 1],
  ABS: [1, 1], INT: [1, 1], FLOOR: [1, 2, 2], CEIL: [1, 1], CEILING: [1, 2, 2], SQRT: [1, 1], ROUND: [1, 2, 2],
  POW: [2, 2], POWER: [2, 2], MOD: [2, 2], TODAY: [0, 0], NOW: [0, 0], DATE: [3, 3], PV: [3, 5], FV: [3, 5], PMT: [3, 5],
  COUNTIFS: [2, 254], SUMIFS: [3, 255], AVERAGEIFS: [3, 255], MAXIFS: [3, 255], MINIFS: [3, 255],
  RANK: [2, 3], 'RANK.EQ': [2, 3], LARGE: [2, 2], SMALL: [2, 2], COUNTBLANK: [1, 1],
  ROUNDUP: [1, 2, 2], ROUNDDOWN: [1, 2, 2], TRUNC: [1, 2], SIGN: [1, 1], PRODUCT: [1, 255], SUMPRODUCT: [1, 255],
  PI: [0, 0], RAND: [0, 0], NA: [0, 0], TRUE: [0, 0], FALSE: [0, 0], EXP: [1, 1], LN: [1, 1], LOG10: [1, 1], LOG: [1, 2]
};

// Межі аркуша Excel: посилання за ними — #REF!.
const EXCEL_MAX_ROW = 1048576;
const EXCEL_MAX_COL = 16384;
// Найбільший аркуш ПЛЮС — 500 × 200. Більший обчислений діапазон лише підвісив би сторінку.
const MAX_COMPUTED_RANGE_CELLS = 500 * 200;
const EXCEL_MAX_DATE_SERIAL = 2958465; // 31.12.9999
const HYPERLINK_SAFE_RE = /^(?:https?:\/\/[^\s/]|mailto:[^\s@]+@[^\s@])/i;

function isReferenceNode(node) {
  return node.type === 'ref' || node.type === 'range';
}

// Числа аргументів за правилами Excel: з клітинок і діапазонів беремо лише числа, а значення,
// записане прямо в дужках, перетворюємо на число (текст «abc» — #VALUE!). Порядок — за рядками.
function statNumbers(argNodes, ctx) {
  const out = [];
  for (const arg of argNodes) {
    const node = ctx.deref(arg);
    if (isReferenceNode(node)) {
      for (const row of ctx.matrix(node)) for (const v of row) if (isFormulaNumber(v)) out.push(v);
    } else out.push(ctx.num(node));
  }
  return out;
}

function sumOf(values) {
  return values.reduce((x, y) => x + y, 0);
}

function varianceOf(values, isSample) {
  const n = values.length;
  if (n < (isSample ? 2 : 1)) throw fnError(FORMULA_ERRORS.DIV0);
  const mean = sumOf(values) / n;
  return values.reduce((acc, v) => acc + (v - mean) * (v - mean), 0) / (isSample ? n - 1 : n);
}

function percentileOf(values, p) {
  if (!values.length || p < 0 || p > 1) throw fnError(FORMULA_ERRORS.NUM);
  const sorted = values.slice().sort((x, y) => x - y);
  const pos = Number((p * (sorted.length - 1)).toPrecision(15));
  const low = Math.floor(pos);
  return low + 1 < sorted.length ? sorted[low] + (pos - low) * (sorted[low + 1] - sorted[low]) : sorted[low];
}

function integerListOf(argNodes, ctx) {
  // GCD і LCM, на відміну від SUM, не пропускають текст: він дає #VALUE!.
  // Порожня клітинка — 0: на GCD це не впливає, а LCM діапазону з нею дорівнює 0, як у Excel.
  const out = [];
  for (const arg of argNodes) {
    const matrix = ctx.matrix(arg);
    const isRange = matrix.length > 1 || matrix[0].length > 1;
    for (const row of matrix) for (const v of row) if (v !== null || isRange) out.push(ctx.toNumber(v));
  }
  if (out.some(v => v < 0 || v >= 2 ** 53)) throw fnError(FORMULA_ERRORS.NUM);
  return out.map(Math.trunc);
}

function gcdOf(a, b) {
  while (b) [a, b] = [b, a % b];
  return a;
}

function awayFromZeroToParity(value, odd) {
  const abs = Number(Math.abs(value).toPrecision(15));
  const rounded = odd ? Math.ceil((abs - 1) / 2) * 2 + 1 : Math.ceil(abs / 2) * 2;
  return (value < 0 ? -1 : 1) * Math.max(rounded, odd ? 1 : 0) + 0;
}

function trigArgument(a, ctx) {
  const v = ctx.num(a[0]);
  if (Math.abs(v) >= 2 ** 27) throw fnError(FORMULA_ERRORS.NUM); // межа Excel
  return v;
}

// Ціла частина невід'ємного числа. Знак перевіряємо до відкидання дробу: FACT(-0,5) — #NUM!.
function wholeNonNegative(value) {
  if (value < 0) throw fnError(FORMULA_ERRORS.NUM);
  return Math.trunc(value);
}

// ROMAN: форми 1–4 скорочують запис (499: CDXCIX → LDVLIV → XDIX → VDIV → ID).
function romanNumeral(number, form) {
  const symbols = [['M', 1000], ['D', 500], ['C', 100], ['L', 50], ['X', 10], ['V', 5], ['I', 1]];
  let rest = number;
  let out = '';
  for (let i = 0; i < symbols.length; i += 2) {
    const [symbol, unit] = symbols[i];
    let digit = Math.floor(rest / unit);
    rest %= unit;
    if (i === 0) { out += symbol.repeat(digit); continue; }
    const [five] = symbols[i - 1];
    const [ten] = symbols[i - 2];
    if (digit % 5 !== 4) {
      out += (digit >= 5 ? five : '') + symbol.repeat(digit % 5);
      continue;
    }
    // Від 4 і 9 віднімаємо щонайменший символ, який дозволяє форма.
    let small = i;
    let value = digit * unit + rest;
    const upper = digit === 9 ? unit * 10 : unit * 5;
    for (let step = 1; step <= form && i + step < symbols.length; step++) {
      if (upper - symbols[i + step][1] <= value) small = i + step;
    }
    out += symbols[small][0] + (digit === 9 ? ten : five);
    rest = value - (upper - symbols[small][1]);
  }
  return out;
}

// ---- Час і дата ----
// Серійний номер із дробом доби: число, дата текстом (див. dateValueToSerial) і/або «год:хв[:с]».
function dateTimeToSerial(v) {
  if (typeof v === 'number') {
    if (v < 0 || v >= EXCEL_MAX_DATE_SERIAL + 1) throw fnError(FORMULA_ERRORS.NUM);
    return v;
  }
  if (v === null || v === undefined) return 0;
  const s = String(v).trim();
  const time = /(?:^|[ T])(\d{1,4}):(\d{1,2})(?::(\d{1,2}(?:[.,]\d+)?))?(?:\s*([AP])M)?$/i.exec(s);
  if (!time) {
    if (s === '') throw fnError(FORMULA_ERRORS.VALUE);
    const n = textToNumber(s);
    return Number.isFinite(n) ? dateTimeToSerial(n) : dateValueToSerial(s);
  }
  let hours = Number(time[1]);
  const minutes = Number(time[2]);
  const seconds = Number(String(time[3] || 0).replace(',', '.'));
  if (minutes > 59 || seconds >= 60) throw fnError(FORMULA_ERRORS.VALUE);
  if (time[4]) {
    if (hours > 12) throw fnError(FORMULA_ERRORS.VALUE);
    hours = (hours % 12) + (time[4].toUpperCase() === 'P' ? 12 : 0);
  }
  const datePart = s.slice(0, time.index).trim();
  return (datePart ? dateValueToSerial(datePart) : 0) + (hours * 3600 + minutes * 60 + seconds) / 86400;
}

// Секунди від початку доби, заокруглені до цілої, як показує Excel.
function secondsOfDay(ctx, node) {
  const serial = dateTimeToSerial(ctx.evalScalar(node));
  return Math.round((serial - Math.floor(serial)) * 86400) % 86400;
}

function wholeDate(ctx, node) {
  const serial = Math.floor(dateTimeToSerial(ctx.evalScalar(node)));
  if (serial > EXCEL_MAX_DATE_SERIAL) throw fnError(FORMULA_ERRORS.NUM);
  return serial;
}

// Excel вважає 1900 рік високосним, тож до 01.03.1900 його номери днів на один менші за справжні,
// а 0 — це «нульове січня 1900». Без цього EOMONTH порожньої клітинки не збігався б з Excel.
function excelMonthParts(serial) {
  if (serial === 0) return { y: 1900, m: 1, d: 0 };
  return serialParts(serial < 60 ? serial + 1 : serial);
}

// Дата через months місяців: day = null — останній день місяця, інакше не далі за нього.
function shiftMonths(serial, months, day) {
  const p = excelMonthParts(serial);
  const first = new Date(Date.UTC(p.y, p.m - 1 + months, 1));
  const y = first.getUTCFullYear();
  const m = first.getUTCMonth() + 1;
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const real = ymdToSerial(y, m, day === null ? last : Math.min(day, last));
  const out = real <= 60 ? real - 1 : real;
  if (y < 1900 || !Number.isFinite(out) || out < 0 || out > EXCEL_MAX_DATE_SERIAL) throw fnError(FORMULA_ERRORS.NUM);
  return out;
}

function isoWeekNumber(serial) {
  const monday = serial - (serialParts(serial).dow + 6) % 7;
  const year = serialParts(monday + 3).y; // тиждень належить року свого четверга
  const jan4 = ymdToSerial(year, 1, 4);
  return (monday - (jan4 - (serialParts(jan4).dow + 6) % 7)) / 7 + 1;
}

// ---- Фінанси: чиста вартість і пошук ставки ----
function npvOf(rate, values) {
  if (rate === -1) throw fnError(FORMULA_ERRORS.DIV0);
  return values.reduce((acc, v, i) => acc + v / Math.pow(1 + rate, i + 1), 0);
}

// Метод Ньютона з початкової оцінки guess; якщо він розбігся — ділення навпіл на проміжку, де
// функція змінює знак, найближчому до guess. Кореня немає — #NUM!, як у Excel.
function solveRate(f, guess) {
  let rate = guess;
  for (let i = 0; i < 100; i++) {
    const [value, slope] = f(rate);
    const next = rate - value / slope;
    if (!Number.isFinite(next) || next <= -1) break;
    if (Math.abs(next - rate) < 1e-13 * Math.max(1, Math.abs(next))) return next;
    rate = next;
  }
  let best = null;
  for (let low = -0.99; low < 10; low += 0.01) {
    const high = low + 0.01;
    if (!(Math.sign(f(low)[0]) * Math.sign(f(high)[0]) < 0)) continue;
    if (best === null || Math.abs(low - guess) < Math.abs(best - guess)) best = low;
  }
  if (best !== null) {
    let [low, high] = [best, best + 0.01];
    const sign = Math.sign(f(low)[0]);
    for (let i = 0; i < 60; i++) {
      const middle = (low + high) / 2;
      if (Math.sign(f(middle)[0]) === sign) low = middle; else high = middle;
    }
    return (low + high) / 2;
  }
  throw fnError(FORMULA_ERRORS.NUM);
}

// ---- CHAR / CODE: таблиця Windows-1251, як в Excel на українському Windows ----
let ansiTable = null;
function ansiCharacters() {
  if (!ansiTable) ansiTable = Array.from(new TextDecoder('windows-1251').decode(Uint8Array.from({ length: 256 }, (_, i) => i)));
  return ansiTable;
}

// ---- Посилання, обчислені формулою ----
function computedReference(sheet, col, row, height, width) {
  const col2 = col + width - 1;
  const row2 = row + height - 1;
  if (row < 1 || col < 0 || row2 > EXCEL_MAX_ROW || col2 >= EXCEL_MAX_COL || height * width > MAX_COMPUTED_RANGE_CELLS) {
    throw fnError(FORMULA_ERRORS.REF);
  }
  const ref = (c, r) => ({ type: 'ref', sheet, col: c, row: r, colAbs: true, rowAbs: true });
  if (height === 1 && width === 1) return ref(col, row);
  return { type: 'range', start: ref(col, row), end: ref(col2, row2) };
}

// Межі посилання: { sheet, col, row, height, width }.
function referenceBox(node) {
  if (node.type === 'ref') return { sheet: node.sheet, col: node.col, row: node.row, height: 1, width: 1 };
  const { start, end } = node;
  return {
    sheet: start.sheet,
    col: Math.min(start.col, end.col),
    row: Math.min(start.row, end.row),
    height: Math.abs(end.row - start.row) + 1,
    width: Math.abs(end.col - start.col) + 1
  };
}

function referenceArgument(node, ctx) {
  const target = ctx.deref(node);
  if (target.type === 'err') throw fnError(target.value);
  if (!isReferenceNode(target)) throw fnError(FORMULA_ERRORS.VALUE);
  return referenceBox(target);
}

// Для ROWS і COLUMNS одне значення — це масив 1 × 1.
function referenceSize(node, ctx) {
  const target = ctx.deref(node);
  if (isReferenceNode(target)) return referenceBox(target);
  ctx.evalScalar(target);
  return { height: 1, width: 1 };
}

// Адреса у стилі R1C1: R2C3, R[-1]C, R1C1:R3C2.
function parseR1C1(text, origin) {
  const m = /^(?:('(?:[^'])+'|[^'!\s]+)!)?(R[^:]*?)(?::(R.*))?$/i.exec(text);
  if (!m) return null;
  const corner = (part) => {
    const p = /^R(\d+|\[-?\d+\])?C(\d+|\[-?\d+\])?$/i.exec(part);
    if (!p) return null;
    const pick = (token, current) => {
      if (token && token[0] !== '[') return Number(token);
      if (!origin) throw fnError(FORMULA_ERRORS.VALUE);
      return current + (token ? Number(token.slice(1, -1)) : 0);
    };
    return { row: pick(p[1], origin?.row), col: pick(p[2], origin?.col + 1) - 1 };
  };
  const a = corner(m[2]);
  const b = m[3] ? corner(m[3]) : a;
  if (!a || !b) return null;
  const sheet = m[1] ? m[1].replace(/^'|'$/g, '') : undefined;
  return computedReference(sheet, Math.min(a.col, b.col), Math.min(a.row, b.row), Math.abs(a.row - b.row) + 1, Math.abs(a.col - b.col) + 1);
}

// Функції, результат яких — посилання (INDEX, OFFSET …): рушій розв'язує їх до читання клітинок, тож вони працюють
// і як значення, і всередині SUM, ROWS чи VLOOKUP. Повертають вузол AST.
const REFERENCE_FUNCTIONS = {
  IF: (a, ctx) => {
    const cond = ctx.isTruthy(ctx.evalScalar(a[0]));
    return a[cond ? 1 : 2] || { type: 'num', value: cond ? 1 : 0 };
  },
  CHOOSE: (a, ctx) => {
    const index = Math.trunc(ctx.num(a[0]));
    if (index < 1 || index >= a.length) throw fnError(FORMULA_ERRORS.VALUE);
    return a[index];
  },
  INDEX: (a, ctx) => {
    const node = ctx.deref(a[0]);
    if (node.type === 'err') throw fnError(node.value);
    const isReference = isReferenceNode(node);
    const box = isReference ? referenceBox(node) : { height: 1, width: 1 };
    let row = Math.trunc(ctx.num(a[1]));
    let col = a.length > 2 ? Math.trunc(ctx.num(a[2])) : null;
    if (col === null) {
      // Один індекс: у рядку-векторі це номер стовпця, у стовпці — номер рядка.
      if (box.height === 1) { col = row; row = 1; }
      else if (box.width === 1) col = 1;
      else throw fnError(FORMULA_ERRORS.REF);
    }
    if (row < 0 || col < 0) throw fnError(FORMULA_ERRORS.VALUE);
    if (row > box.height || col > box.width) throw fnError(FORMULA_ERRORS.REF);
    if (!isReference) return node;
    // Нуль — увесь рядок або стовпець: SUM(INDEX(A1:B4;0;2)).
    return computedReference(box.sheet, box.col + Math.max(col, 1) - 1, box.row + Math.max(row, 1) - 1,
      row ? 1 : box.height, col ? 1 : box.width);
  },
  OFFSET: (a, ctx) => {
    const box = referenceArgument(a[0], ctx);
    const whole = (i, fallback) => (a.length > i && a[i].type !== 'empty' ? Math.trunc(ctx.num(a[i])) : fallback);
    let row = box.row + whole(1, 0);
    let col = box.col + whole(2, 0);
    let height = whole(3, box.height);
    let width = whole(4, box.width);
    if (height === 0 || width === 0) throw fnError(FORMULA_ERRORS.REF);
    // Від'ємний розмір відкладає діапазон угору або ліворуч.
    if (height < 0) { row += height + 1; height = -height; }
    if (width < 0) { col += width + 1; width = -width; }
    return computedReference(box.sheet, col, row, height, width);
  },
  INDIRECT: (a, ctx) => {
    const text = toText(ctx.evalScalar(a[0]));
    if (text !== text.trim()) throw fnError(FORMULA_ERRORS.REF);
    if (a.length > 1 && !ctx.isTruthy(ctx.evalScalar(a[1]))) {
      const target = parseR1C1(text, ctx.origin());
      if (!target) throw fnError(FORMULA_ERRORS.REF);
      return target;
    }
    let ast = null;
    try { ast = parseFormula(text); } catch { /* нижче — #REF! */ }
    if (ast?.type === 'name' && ast.name !== 'TRUE' && ast.name !== 'FALSE') {
      try { return ctx.deref(ast); } catch { throw fnError(FORMULA_ERRORS.REF); }
    }
    if (!ast || !isReferenceNode(ast)) throw fnError(FORMULA_ERRORS.REF);
    const box = referenceBox(ast);
    return computedReference(box.sheet, box.col, box.row, box.height, box.width);
  }
};

// Рядок чи стовпець посилання. Кілька рядків — це масив, якого рушій не має: чесніше #VALUE!,
// ніж мовчки взяти перший і зіпсувати, наприклад, SUMPRODUCT(ROW(A1:A3)).
function referenceIndex(a, ctx, byRow) {
  if (!a.length) {
    const origin = ctx.origin();
    if (!origin) throw fnError(FORMULA_ERRORS.VALUE);
    return byRow ? origin.row : origin.col + 1;
  }
  const box = referenceArgument(a[0], ctx);
  if ((byRow ? box.height : box.width) > 1) throw fnError(FORMULA_ERRORS.VALUE);
  return byRow ? box.row : box.col + 1;
}

// Адреса HYPERLINK, яку ПЛЮС дозволяє відкрити, або ''.
function safeHyperlinkAddress(value) {
  const text = String(value ?? '').trim();
  return HYPERLINK_SAFE_RE.test(text) ? text : '';
}

// Розв’язок біля нуля — це нуль із похибкою наближення.
function zeroRate(rate) {
  return Math.abs(rate) < 1e-9 ? 0 : rate;
}

// Агрегати SUBTOTAL: коди 1–11; 101–111 — те саме, але без рядків, прихованих вручну.
const SUBTOTAL_AGGREGATES = {
  1: (v) => { if (!v.length) throw fnError(FORMULA_ERRORS.DIV0); return excelSum(v) / v.length; },
  2: v => v.length,
  4: v => (v.length ? Math.max(...v) : 0),
  5: v => (v.length ? Math.min(...v) : 0),
  6: v => (v.length ? v.reduce((x, y) => x * y, 1) : 0),
  7: v => Math.sqrt(varianceOf(v, true)),
  8: v => Math.sqrt(varianceOf(v, false)),
  9: excelSum,
  10: v => varianceOf(v, true),
  11: v => varianceOf(v, false)
};

const PACKAGE_B2_FUNCTIONS = {
  // ---- Статистика ----
  STDEV: (a, ctx) => Math.sqrt(varianceOf(statNumbers(a, ctx), true)),
  STDEVP: (a, ctx) => Math.sqrt(varianceOf(statNumbers(a, ctx), false)),
  VAR: (a, ctx) => varianceOf(statNumbers(a, ctx), true),
  VARP: (a, ctx) => varianceOf(statNumbers(a, ctx), false),
  MODE: (a, ctx) => {
    const counts = new Map();
    // На відміну від STDEV, текст у дужках MODE пропускає, а окрема порожня клітинка дає #VALUE!.
    const args = a.filter((arg) => {
      const node = ctx.deref(arg);
      if (node.type === 'empty' || (node.type === 'ref' && ctx.evalScalar(node) === null)) throw fnError(FORMULA_ERRORS.VALUE);
      return node.type !== 'str' && node.type !== 'name';
    });
    for (const v of statNumbers(args, ctx)) counts.set(v, (counts.get(v) || 0) + 1);
    let best = null;
    let bestCount = 1;
    // Map тримає порядок появи: за однакової частоти виграє перше значення.
    for (const [value, count] of counts) if (count > bestCount) { best = value; bestCount = count; }
    if (best === null) throw fnError(FORMULA_ERRORS.NA);
    return best;
  },
  CORREL: (a, ctx) => {
    const x = ctx.matrix(a[0]).flat();
    const y = ctx.matrix(a[1]).flat();
    if (x.length !== y.length) throw fnError(FORMULA_ERRORS.NA);
    // Пара з текстом або порожньою клітинкою випадає цілком.
    const pairs = x.map((v, i) => [v, y[i]]).filter(([p, q]) => isFormulaNumber(p) && isFormulaNumber(q));
    if (!pairs.length) throw fnError(FORMULA_ERRORS.DIV0);
    const meanX = sumOf(pairs.map(p => p[0])) / pairs.length;
    const meanY = sumOf(pairs.map(p => p[1])) / pairs.length;
    let xy = 0;
    let xx = 0;
    let yy = 0;
    for (const [p, q] of pairs) {
      xy += (p - meanX) * (q - meanY);
      xx += (p - meanX) ** 2;
      yy += (q - meanY) ** 2;
    }
    if (xx === 0 || yy === 0) throw fnError(FORMULA_ERRORS.DIV0);
    return xy / Math.sqrt(xx * yy);
  },
  QUARTILE: (a, ctx) => {
    const values = statNumbers([a[0]], ctx);
    return percentileOf(values, wholeNonNegative(ctx.num(a[1])) / 4);
  },
  PERCENTILE: (a, ctx) => {
    const values = statNumbers([a[0]], ctx);
    return percentileOf(values, ctx.num(a[1]));
  },
  SUBTOTAL: (a, ctx) => {
    const code = Math.trunc(ctx.num(a[0]));
    const kind = code > 100 ? code - 100 : code;
    if (kind < 1 || kind > 11) throw fnError(FORMULA_ERRORS.VALUE);
    const values = [];
    for (const arg of a.slice(1)) {
      const node = ctx.deref(arg);
      if (node.type === 'err') throw fnError(node.value);
      if (!isReferenceNode(node)) throw fnError(FORMULA_ERRORS.VALUE);
      // COUNT і COUNTA рахують клітинки з помилками самі, решта підсумків помилку повертає.
      values.push(...ctx.subtotalValues(node, kind === 2 || kind === 3, code > 100));
    }
    if (kind === 3) return values.filter(v => v !== null).length;
    return SUBTOTAL_AGGREGATES[kind](values.filter(isFormulaNumber));
  },

  // ---- Тригонометрія (кути — в радіанах) ----
  SIN: (a, ctx) => Math.sin(trigArgument(a, ctx)),
  COS: (a, ctx) => Math.cos(trigArgument(a, ctx)),
  TAN: (a, ctx) => Math.tan(trigArgument(a, ctx)),
  ASIN: (a, ctx) => Math.asin(ctx.num(a[0])), // поза [−1; 1] — NaN, який рушій показує як #NUM!
  ACOS: (a, ctx) => Math.acos(ctx.num(a[0])),
  ATAN: (a, ctx) => Math.atan(ctx.num(a[0])),
  ATAN2: (a, ctx) => {
    // Порядок аргументів Excel: спершу x, потім y.
    const x = ctx.num(a[0]);
    const y = ctx.num(a[1]);
    if (x === 0 && y === 0) throw fnError(FORMULA_ERRORS.DIV0);
    return Math.atan2(y, x);
  },
  RADIANS: (a, ctx) => ctx.num(a[0]) * Math.PI / 180,
  DEGREES: (a, ctx) => ctx.num(a[0]) * 180 / Math.PI,

  // ---- Арифметика ----
  FACT: (a, ctx) => {
    const n = wholeNonNegative(ctx.num(a[0]));
    if (n > 170) throw fnError(FORMULA_ERRORS.NUM);
    let out = 1;
    for (let i = 2; i <= n; i++) out *= i;
    return out;
  },
  GCD: (a, ctx) => integerListOf(a, ctx).reduce(gcdOf, 0),
  LCM: (a, ctx) => {
    const values = integerListOf(a, ctx);
    const out = values.reduce((x, y) => (x && y ? x / gcdOf(x, y) * y : 0), values.length ? 1 : 0);
    if (out >= 2 ** 53) throw fnError(FORMULA_ERRORS.NUM);
    return out;
  },
  QUOTIENT: (a, ctx) => {
    const numerator = ctx.num(a[0]);
    const divisor = ctx.num(a[1]);
    if (divisor === 0) throw fnError(FORMULA_ERRORS.DIV0);
    return Math.trunc(numerator / divisor) + 0;
  },
  COMBIN: (a, ctx) => {
    const n = wholeNonNegative(ctx.num(a[0]));
    const k = wholeNonNegative(ctx.num(a[1]));
    if (k > n || n >= 2 ** 31 - 1) throw fnError(FORMULA_ERRORS.NUM);
    let out = 1;
    for (let i = 1; i <= Math.min(k, n - k); i++) {
      out = out * (n - Math.min(k, n - k) + i) / i;
      if (!Number.isFinite(out)) throw fnError(FORMULA_ERRORS.NUM);
    }
    return out < 2 ** 53 ? Math.round(out) : out;
  },
  EVEN: (a, ctx) => awayFromZeroToParity(ctx.num(a[0]), false),
  ODD: (a, ctx) => awayFromZeroToParity(ctx.num(a[0]), true),
  ISEVEN: (a, ctx) => (Math.trunc(ctx.num(a[0])) % 2 === 0 ? 1 : 0),
  ISODD: (a, ctx) => (Math.trunc(ctx.num(a[0])) % 2 === 0 ? 0 : 1),
  SUMSQ: (a, ctx) => statNumbers(a, ctx).reduce((acc, v) => acc + v * v, 0),
  ROMAN: (a, ctx) => {
    const n = Math.trunc(ctx.num(a[0]));
    let form = 0;
    if (a.length > 1) {
      // TRUE — класична форма, FALSE — найкоротша.
      if (a[1].type === 'name' && a[1].name === 'TRUE') form = 0;
      else if (a[1].type === 'name' && a[1].name === 'FALSE') form = 4;
      else form = Math.trunc(ctx.num(a[1]));
    }
    if (n < 0 || n > 3999 || form < 0 || form > 4) throw fnError(FORMULA_ERRORS.VALUE);
    return romanNumeral(n, form);
  },

  // ---- Посилання (IF, CHOOSE, INDEX, OFFSET та INDIRECT — у REFERENCE_FUNCTIONS) ----
  ROW: (a, ctx) => referenceIndex(a, ctx, true),
  COLUMN: (a, ctx) => referenceIndex(a, ctx, false),
  ROWS: (a, ctx) => referenceSize(a[0], ctx).height,
  COLUMNS: (a, ctx) => referenceSize(a[0], ctx).width,
  // Значення — напис, як у Excel. Чи можна відкрити адресу, вирішує safeHyperlinkAddress.
  HYPERLINK: (a, ctx) => {
    const address = toText(ctx.evalScalar(a[0]));
    return a.length > 1 ? ctx.evalScalar(a[1]) ?? 0 : address;
  },

  // ---- Час і дата ----
  TIME: (a, ctx) => {
    const [h, m, s] = a.map(node => Math.floor(ctx.num(node)));
    if ([h, m, s].some(v => Math.abs(v) > 32767)) throw fnError(FORMULA_ERRORS.NUM);
    const total = h * 3600 + m * 60 + s;
    if (total < 0) throw fnError(FORMULA_ERRORS.NUM);
    return (total % 86400) / 86400;
  },
  HOUR: (a, ctx) => Math.floor(secondsOfDay(ctx, a[0]) / 3600),
  MINUTE: (a, ctx) => Math.floor(secondsOfDay(ctx, a[0]) / 60) % 60,
  SECOND: (a, ctx) => secondsOfDay(ctx, a[0]) % 60,
  EDATE: (a, ctx) => {
    const serial = wholeDate(ctx, a[0]);
    return shiftMonths(serial, Math.trunc(ctx.num(a[1])), excelMonthParts(serial).d);
  },
  EOMONTH: (a, ctx) => shiftMonths(wholeDate(ctx, a[0]), Math.trunc(ctx.num(a[1])), null),
  DAYS: (a, ctx) => wholeDate(ctx, a[0]) - wholeDate(ctx, a[1]),
  WEEKNUM: (a, ctx) => {
    const serial = wholeDate(ctx, a[0]);
    const type = a.length > 1 && a[1].type !== 'empty' ? Math.trunc(ctx.num(a[1])) : 1;
    if (type === 21) return isoWeekNumber(serial);
    // Перший день тижня: 0 — неділя, 1 — понеділок …
    const first = type === 1 ? 0 : type === 2 ? 1 : type >= 11 && type <= 17 ? (type - 10) % 7 : -1;
    if (first < 0) throw fnError(FORMULA_ERRORS.NUM);
    const jan1 = ymdToSerial(serialParts(serial).y, 1, 1);
    const lead = (serialParts(jan1).dow - first + 7) % 7;
    if (serial === 0) return first === 0 ? 0 : 1; // «0 січня 1900» у Excel
    return Math.floor((serial - jan1 + lead) / 7) + 1;
  },
  NETWORKDAYS: (a, ctx) => {
    const start = wholeDate(ctx, a[0]);
    const end = wholeDate(ctx, a[1]);
    const low = Math.min(start, end);
    const high = Math.max(start, end);
    const isWorkday = serial => { const dow = serialParts(serial).dow; return dow !== 0 && dow !== 6; };
    const holidays = new Set();
    if (a.length > 2) {
      for (const row of ctx.matrix(a[2])) {
        for (const v of row) if (v !== null) holidays.add(Math.floor(dateTimeToSerial(v)));
      }
    }
    const span = high - low + 1;
    let count = Math.floor(span / 7) * 5;
    for (let day = low + Math.floor(span / 7) * 7; day <= high; day++) if (isWorkday(day)) count++;
    for (const day of holidays) if (day >= low && day <= high && isWorkday(day)) count--;
    return (start > end ? -count : count) + 0;
  },

  // ---- Фінанси ----
  NPV: (a, ctx) => {
    const rate = ctx.num(a[0]);
    return financeResult(npvOf(rate, statNumbers(a.slice(1), ctx)));
  },
  IRR: (a, ctx) => {
    const values = statNumbers([a[0]], ctx);
    const guess = a.length > 1 ? ctx.num(a[1]) : 0.1;
    if (guess <= -1) throw fnError(FORMULA_ERRORS.VALUE);
    if (!values.some(v => v > 0) || !values.some(v => v < 0)) throw fnError(FORMULA_ERRORS.NUM);
    return zeroRate(solveRate((rate) => {
      let value = 0;
      let slope = 0;
      values.forEach((v, i) => {
        value += v / Math.pow(1 + rate, i);
        slope -= i * v / Math.pow(1 + rate, i + 1);
      });
      return [value, slope];
    }, guess));
  },
  NPER: (a, ctx) => {
    const { rate, nper: pmt, third: pv, fourth: fv, type } = financeArgs(a, ctx);
    if (rate === 0) {
      if (pmt === 0) throw fnError(FORMULA_ERRORS.DIV0);
      return -(pv + fv) / pmt + 0;
    }
    if (rate <= -1) throw fnError(FORMULA_ERRORS.NUM);
    const due = pmt * (1 + rate * type) / rate;
    const ratio = (due - fv) / (due + pv);
    if (!(ratio > 0) || !Number.isFinite(ratio)) throw fnError(FORMULA_ERRORS.NUM);
    return financeResult(Math.log(ratio) / Math.log1p(rate));
  },
  RATE: (a, ctx) => {
    const { rate: nper, nper: pmt, third: pv, fourth: fv, type } = financeArgs(a.slice(0, 5), ctx);
    const guess = a.length > 5 ? ctx.num(a[5]) : 0.1;
    if (guess === -1) throw fnError(FORMULA_ERRORS.VALUE);
    if (nper <= 0 || guess < -1) throw fnError(FORMULA_ERRORS.NUM);
    return zeroRate(solveRate((rate) => {
      if (Math.abs(rate) < 1e-9) {
        // Границя при ставці 0: просто сума потоків і її похідна.
        return [pv + pmt * nper + fv, nper * pv + pmt * (type * nper + nper * (nper - 1) / 2)];
      }
      const growth = Math.pow(1 + rate, nper);
      const growthSlope = nper * Math.pow(1 + rate, nper - 1);
      const annuity = (growth - 1) / rate;
      const annuitySlope = (growthSlope * rate - growth + 1) / (rate * rate);
      return [
        pv * growth + pmt * (1 + rate * type) * annuity + fv,
        pv * growthSlope + pmt * (type * annuity + (1 + rate * type) * annuitySlope)
      ];
    }, guess));
  },

  // ---- Коди символів ----
  CHAR: (a, ctx) => {
    const code = Math.trunc(ctx.num(a[0]));
    if (code < 1 || code > 255) throw fnError(FORMULA_ERRORS.VALUE);
    return ansiCharacters()[code];
  },
  CODE: (a, ctx) => {
    const first = Array.from(toText(ctx.evalScalar(a[0])))[0];
    if (first === undefined) throw fnError(FORMULA_ERRORS.VALUE);
    const code = ansiCharacters().indexOf(first);
    return code < 0 ? 63 : code; // символу немає в таблиці — код «?», як у Excel
  }
};

for (const name of Object.keys(REFERENCE_FUNCTIONS)) {
  PACKAGE_B2_FUNCTIONS[name] = (a, ctx) => ctx.evalScalar(REFERENCE_FUNCTIONS[name](a, ctx));
}

// Перевірку кількості аргументів додаємо тут, щоб не повторювати її в кожній функції.
function withArity([min, max], fn) {
  return (a, ctx) => { requireArgs(a, min, max); return fn(a, ctx); };
}
const arityOf = name => FORMULA_ARITY[name] || CLASSIC_ARITY[name];
Object.assign(FORMULA_FUNCTIONS, PACKAGE_B2_FUNCTIONS);
for (const registry of [FORMULA_FUNCTIONS, REFERENCE_FUNCTIONS]) {
  for (const [name, fn] of Object.entries(registry)) if (arityOf(name)) registry[name] = withArity(arityOf(name), fn);
}

// Нові назви Excel 2010+ для тих самих обчислень.
const FORMULA_ALIASES = {
  'STDEV.S': 'STDEV', 'STDEV.P': 'STDEVP', 'VAR.S': 'VAR', 'VAR.P': 'VARP', 'MODE.SNGL': 'MODE',
  'QUARTILE.INC': 'QUARTILE', 'PERCENTILE.INC': 'PERCENTILE'
};
for (const [alias, name] of Object.entries(FORMULA_ALIASES)) {
  FORMULA_ARITY[alias] = FORMULA_ARITY[name];
  FORMULA_FUNCTIONS[alias] = FORMULA_FUNCTIONS[name];
}

window.TablesFormulaFunctions = { FORMULA_FUNCTIONS, isFormulaNumber, safeHyperlinkAddress };
