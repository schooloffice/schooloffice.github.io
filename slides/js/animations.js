// Анімація об'єктів: порядок, запуск, стан показу й переклад у розмітку PowerPoint та назад.
// Модель лежить на самому об'єкті: animations: [{ kind, effect, start, duration, order }] — щонайбільше
// по одній появі ('in'), виділенню ('emphasis') й виходу ('out'). Копія, видалення й Undo діють на неї
// разом з об'єктом. order — 1…n у межах слайда.

export const ANIMATION_KINDS = ['in', 'emphasis', 'out'];
export const ANIMATION_KIND_LABELS = { in: 'Поява', emphasis: 'Виділення', out: 'Вихід' };
export const ANIMATION_EFFECT_LABELS = {
  in: { appear: 'Одразу', fade: 'Проявлення', fly: 'Виліт знизу', zoom: 'Збільшення' },
  emphasis: { pulse: 'Пульсація', spin: 'Обертання' },
  out: { appear: 'Одразу', fade: 'Згасання', fly: 'Відліт донизу', zoom: 'Зменшення' }
};
export const ANIMATION_STARTS = ['click', 'with', 'after'];
export const ANIMATION_START_LABELS = { click: 'Після клацання', with: 'Разом із попереднім', after: 'Після попереднього' };
export const DEFAULT_ANIMATION = {
  in: { effect: 'fade', duration: 500 },
  emphasis: { effect: 'pulse', duration: 1000 },
  out: { effect: 'fade', duration: 500 }
};
export const ANIMATION_DURATIONS = [250, 500, 1000, 2000, 3000, 5000];
const DURATION_LIMITS = [100, 10000];

export const clampAnimationDuration = (value, fallback) => (Number.isFinite(value)
  ? Math.round(Math.min(DURATION_LIMITS[1], Math.max(DURATION_LIMITS[0], value))) : fallback);

function normalizeAnimation(value) {
  if (!value || typeof value !== 'object' || !ANIMATION_KINDS.includes(value.kind)) return null;
  if (!Object.hasOwn(ANIMATION_EFFECT_LABELS[value.kind], value.effect) || !ANIMATION_STARTS.includes(value.start)) return null;
  return {
    kind: value.kind,
    effect: value.effect,
    start: value.start,
    duration: clampAnimationDuration(value.duration, DEFAULT_ANIMATION[value.kind].duration),
    order: Number.isFinite(value.order) ? Math.min(9999, Math.max(1, value.order)) : 9999
  };
}

// Старі презентації мають лише появу в полі animation: { effect, start, order }.
export function normalizeAnimations(element) {
  const source = Array.isArray(element?.animations) ? element.animations
    : element?.animation && typeof element.animation === 'object' ? [{ ...element.animation, kind: 'in', duration: DEFAULT_ANIMATION.in.duration }] : [];
  const kinds = new Set();
  return source.slice(0, 30).map(normalizeAnimation)
    .filter(item => item && !kinds.has(item.kind) && kinds.add(item.kind))
    .sort((a, b) => a.order - b.order);
}

// Усі ефекти слайда в порядку показу: [{ element, animation }].
export function slideAnimations(slide) {
  return (slide?.elements || []).flatMap(element => (element.animations || []).map(animation => ({ element, animation })))
    .sort((a, b) => a.animation.order - b.animation.order);
}

// Після видалення, вставки чи копіювання порядок знову 1…n. Мутує й повертає слайд.
export function normalizeSlideAnimations(slide) {
  const ordered = slideAnimations(slide);
  ordered.forEach(({ element }) => { element.animations = []; });
  ordered.forEach(({ element, animation }, index) => { element.animations.push({ ...animation, order: index + 1 }); });
  return slide;
}

// auto — грають самі, щойно відкрито слайд; clicks[i] — усе, що запускає i-те клацання.
// delay і duration — мілісекунди від початку кроку.
export function buildAnimationTimeline(slide) {
  const auto = [];
  const clicks = [];
  let step = auto;
  let begin = 0;
  let end = 0;
  slideAnimations(slide).forEach(({ element, animation }) => {
    if (animation.start === 'click') {
      step = [];
      clicks.push(step);
      begin = 0;
      end = 0;
    } else if (animation.start === 'after') {
      begin = end;
    }
    const duration = animation.effect === 'appear' ? 0 : animation.duration;
    // Той самий об'єкт не може одночасно з'являтися й зникати: друга зміна чекає кінця першої.
    let start = animation.start;
    const busy = animation.kind === 'emphasis' ? null : step.find(item => item.id === element.id && item.kind !== 'emphasis');
    if (start === 'with' && busy && busy.delay + busy.duration > begin) {
      start = 'after';
      begin = end;
    }
    step.push({ id: element.id, kind: animation.kind, effect: animation.effect, start, delay: begin, duration });
    end = Math.max(end, begin + duration);
  });
  return { auto, clicks };
}

// Чи сховано об'єкти після auto і перших step клацань; step = -1 — стан до auto. До першої появи об'єкт
// прихований, до першого виходу видимий (якщо не прихований дією). Лише виділення видимості не змінює.
export function hiddenAtStep(slide, { auto, clicks }, step) {
  const hidden = new Map();
  const startHidden = new Set((slide?.elements || []).filter(element => element.startHidden).map(element => element.id));
  const changes = [auto, ...clicks].map(items => items.filter(item => item.kind !== 'emphasis'));
  changes.flat().forEach(item => {
    if (!hidden.has(item.id)) hidden.set(item.id, item.kind === 'in' || startHidden.has(item.id));
  });
  changes.slice(0, step + 1).flat().forEach(item => hidden.set(item.id, item.kind === 'out'));
  return hidden;
}

// --- Показ -----------------------------------------------------------------------------------

const PLAYBACK = {
  'in:fade': { frames: [{ opacity: 0 }, {}], easing: 'ease-out' },
  'in:fly': { frames: [{ translate: '0 540px' }, { translate: '0 0' }], easing: 'ease-out' },
  'in:zoom': { frames: [{ scale: 0 }, { scale: 1 }], easing: 'ease-out' },
  'emphasis:pulse': { frames: [{ scale: 1 }, { scale: 1.15 }, { scale: 1 }], easing: 'ease-in-out' },
  'emphasis:spin': { frames: [{ rotate: '0deg' }, { rotate: '360deg' }], easing: 'ease-in-out' },
  'out:fade': { frames: [{}, { opacity: 0 }], easing: 'ease-in' },
  'out:fly': { frames: [{ translate: '0 0' }, { translate: '0 540px' }], easing: 'ease-in' },
  'out:zoom': { frames: [{ scale: 1 }, { scale: 0 }], easing: 'ease-in' }
};

// Грає ефекти одного кроку на вузлі показу, який уже має кінцевий стан: після завершення чи скасування
// лишається саме він. wasHidden — видимість до кроку. translate, scale і rotate не зачіпають transform,
// у якому лежить поворот об'єкта. reduced (prefers-reduced-motion) лишає тільки появу й зникнення в свій час.
export function playEffects(node, items, { wasHidden, reduced = false }) {
  node.getAnimations().forEach(animation => animation.cancel());
  const changes = items.filter(item => item.kind !== 'emphasis')
    .map(item => ({ time: item.delay + (item.kind === 'out' && !reduced ? item.duration : 0), hidden: item.kind === 'out' }))
    .sort((a, b) => a.time - b.time);
  const total = changes.at(-1)?.time || 0;
  if (total) {
    const state = (time, hidden) => ({ offset: time / total, visibility: hidden ? 'hidden' : 'visible' });
    let hidden = wasHidden;
    const frames = [state(0, hidden)];
    changes.forEach(change => {
      frames.push(state(change.time, hidden), state(change.time, change.hidden));
      hidden = change.hidden;
    });
    node.animate(frames, { duration: total });
  }
  if (reduced) return;
  items.forEach(item => {
    const playback = PLAYBACK[`${item.kind}:${item.effect}`];
    if (playback) node.animate(playback.frames, { duration: item.duration, delay: item.delay, easing: playback.easing });
  });
}

// --- PowerPoint ------------------------------------------------------------------------------

const P = 'http://schemas.openxmlformats.org/presentationml/2006/main';
const CLASSES = { in: 'entr', emphasis: 'emph', out: 'exit' };
const KIND_BY_CLASS = { entr: 'in', emph: 'emphasis', exit: 'out' };
// [presetID, presetSubtype]; у чужих файлах інші номери зводимо до найближчого власного.
const PRESETS = {
  in: { appear: [1, 0], fade: [10, 0], fly: [2, 4], zoom: [23, 16] },
  emphasis: { pulse: [26, 0], spin: [8, 0] },
  out: { appear: [1, 0], fade: [10, 0], fly: [2, 4], zoom: [23, 32] }
};
const EFFECT_BY_PRESET = { 1: 'appear', 10: 'fade', 2: 'fly', 23: 'zoom', 53: 'zoom' };
const EMPHASIS_BY_PRESET = { 26: 'pulse', 8: 'spin' };
// Ключі нижче приходять із чужого файла: «constructor» не має знайти нічого.
const lookup = (table, key) => (Object.hasOwn(table, key) ? table[key] : undefined);
const NEAREST_BY_PRESET = { 12: 'fly', 7: 'fly', 37: 'fly', 42: 'fly', 47: 'fly', 31: 'zoom', 17: 'zoom', 50: 'zoom', 55: 'zoom' };

// Розмітка <p:timing> для слайда за послідовністю показу. shapeIds: ID об'єкта → { spid, shape }.
export function timingXml({ auto, clicks }, shapeIds) {
  let nextId = 3;
  const id = () => nextId++;
  const target = spid => `<p:tgtEl><p:spTgt spid="${spid}"/></p:tgtEl>`;
  const start = delay => `<p:stCondLst><p:cond delay="${delay}"/></p:stCondLst>`;
  const attrs = name => `<p:attrNameLst><p:attrName>${name}</p:attrName></p:attrNameLst>`;
  const text = value => `<p:strVal val="${value}"/>`;
  const zero = '<p:fltVal val="0"/>';
  const anim = (item, spid, attr, from, to) => `<p:anim calcmode="lin" valueType="num"><p:cBhvr additive="base"><p:cTn id="${id()}" dur="${item.duration}" fill="hold"/>${target(spid)}${attrs(attr)}</p:cBhvr>`
    + `<p:tavLst><p:tav tm="0"><p:val>${from}</p:val></p:tav><p:tav tm="100000"><p:val>${to}</p:val></p:tav></p:tavLst></p:anim>`;
  const fade = (item, spid, direction) => `<p:animEffect transition="${direction}" filter="fade"><p:cBhvr><p:cTn id="${id()}" dur="${item.duration}"/>${target(spid)}</p:cBhvr></p:animEffect>`;
  const motion = {
    'in:appear': () => '',
    'in:fade': (item, spid) => fade(item, spid, 'in'),
    'in:fly': (item, spid) => anim(item, spid, 'ppt_x', text('#ppt_x'), text('#ppt_x')) + anim(item, spid, 'ppt_y', text('1+#ppt_h/2'), text('#ppt_y')),
    'in:zoom': (item, spid) => anim(item, spid, 'ppt_w', zero, text('#ppt_w')) + anim(item, spid, 'ppt_h', zero, text('#ppt_h')),
    'emphasis:pulse': (item, spid) => `<p:animScale><p:cBhvr><p:cTn id="${id()}" dur="${Math.round(item.duration / 2)}" autoRev="1" fill="hold"/>${target(spid)}</p:cBhvr><p:by x="115000" y="115000"/></p:animScale>`,
    'emphasis:spin': (item, spid) => `<p:animRot by="21600000"><p:cBhvr><p:cTn id="${id()}" dur="${item.duration}" fill="hold"/>${target(spid)}${attrs('r')}</p:cBhvr></p:animRot>`,
    'out:appear': () => '',
    'out:fade': (item, spid) => fade(item, spid, 'out'),
    'out:fly': (item, spid) => anim(item, spid, 'ppt_x', text('ppt_x'), text('ppt_x')) + anim(item, spid, 'ppt_y', text('ppt_y'), text('1+ppt_h/2')),
    'out:zoom': (item, spid) => anim(item, spid, 'ppt_w', text('ppt_w'), zero) + anim(item, spid, 'ppt_h', text('ppt_h'), zero)
  };
  const visibility = (value, delay, spid) => `<p:set><p:cBhvr><p:cTn id="${id()}" dur="1" fill="hold">${start(delay)}</p:cTn>${target(spid)}${attrs('style.visibility')}</p:cBhvr><p:to>${text(value)}</p:to></p:set>`;
  // Кожен ефект тієї самої фігури має власний grpId і власний запис у списку побудов.
  const builds = [];
  const effect = (item, nodeType) => {
    const { spid, shape } = shapeIds.get(item.id);
    const [preset, subtype] = PRESETS[item.kind][item.effect];
    const group = builds.filter(build => build.spid === spid).length;
    if (shape) builds.push({ spid, group });
    const open = `<p:par><p:cTn id="${id()}" presetID="${preset}" presetClass="${CLASSES[item.kind]}" presetSubtype="${subtype}" fill="hold"${shape ? ` grpId="${group}"` : ''} nodeType="${nodeType}">${start(0)}<p:childTnLst>`;
    const move = () => motion[`${item.kind}:${item.effect}`](item, spid);
    const body = item.kind === 'in' ? visibility('visible', 0, spid) + move()
      : item.kind === 'out' ? move() + visibility('hidden', Math.max(0, item.duration - 1), spid)
        : move();
    return `${open}${body}</p:childTnLst></p:cTn></p:par>`;
  };
  const step = (items, isAuto) => {
    const known = items.filter(item => shapeIds.has(item.id));
    if (!known.length) return '';
    // Об'єкти з однаковим початком лежать в одній групі, кожне «після» відкриває наступну.
    const groups = [];
    known.forEach(item => {
      const last = groups[groups.length - 1];
      if (last && item.start !== 'after') last.push(item);
      else groups.push([item]);
    });
    const begin = isAuto ? '<p:cond evt="onBegin" delay="0"><p:tn val="2"/></p:cond>' : '';
    return `<p:par><p:cTn id="${id()}" fill="hold"><p:stCondLst><p:cond delay="indefinite"/>${begin}</p:stCondLst><p:childTnLst>${groups.map(group =>
      `<p:par><p:cTn id="${id()}" fill="hold">${start(group[0].delay)}<p:childTnLst>${group.map((item, index) => effect(item,
        !isAuto && group === groups[0] && index === 0 ? 'clickEffect' : item.start === 'after' ? 'afterEffect' : 'withEffect')).join('')}</p:childTnLst></p:cTn></p:par>`).join('')
    }</p:childTnLst></p:cTn></p:par>`;
  };
  const steps = step(auto, true) + clicks.map(items => step(items, false)).join('');
  if (!steps) return '';
  const buildList = builds.map(({ spid, group }) => `<p:bldP spid="${spid}" grpId="${group}" animBg="1"/>`).join('');
  const edge = (tag, event) => `<p:${tag}><p:cond evt="${event}" delay="0"><p:tgtEl><p:sldTgt/></p:tgtEl></p:cond></p:${tag}>`;
  return `<p:timing xmlns:p="${P}"><p:tnLst><p:par><p:cTn id="1" dur="indefinite" restart="never" nodeType="tmRoot"><p:childTnLst>`
    + `<p:seq concurrent="1" nextAc="seek"><p:cTn id="2" dur="indefinite" nodeType="mainSeq"><p:childTnLst>${steps}</p:childTnLst></p:cTn>`
    + `${edge('prevCondLst', 'onPrev')}${edge('nextCondLst', 'onNext')}</p:seq></p:childTnLst></p:cTn></p:par></p:tnLst>${buildList ? `<p:bldLst>${buildList}</p:bldLst>` : ''}</p:timing>`;
}

// Тривалість ефекту — кінець найдовшої з його внутрішніх дій; null, коли ефект миттєвий.
function readDuration(effectNode) {
  const ends = [...effectNode.getElementsByTagNameNS(P, 'cTn')].map(node => {
    const duration = Number(node.getAttribute('dur'));
    if (!(duration > 1)) return 0;
    const delay = Number([...node.children].find(child => child.localName === 'stCondLst')?.firstElementChild?.getAttribute('delay')) || 0;
    return delay + duration * (node.getAttribute('autoRev') === '1' ? 2 : 1);
  });
  return Math.max(0, ...ends) || null;
}

// Читає анімацію об'єктів зі слайда PPTX. shapeIds: номер фігури у файлі → ID імпортованих об'єктів
// (у групи їх кілька). Повертає анімації за ID і кількість спрощень для звіту.
export function readAnimations(doc, shapeIds) {
  const result = { animations: new Map(), lost: 0, changed: 0, paragraphs: 0 };
  const timing = doc.getElementsByTagNameNS(P, 'timing')[0];
  if (!timing) return result;
  const paragraphShapes = new Set();
  // Для ефекту без перенесеного об'єкта клацання переходить до наступного ефекту цього кроку.
  let pendingClick = false;
  let order = 0;
  [...timing.getElementsByTagNameNS(P, 'cTn')].filter(node => node.hasAttribute('presetClass')).forEach(node => {
    let owner = node.parentElement;
    while (owner && !['mainSeq', 'interactiveSeq'].includes(owner.getAttribute('nodeType'))) owner = owner.parentElement;
    const target = node.getElementsByTagNameNS(P, 'spTgt')[0];
    const nodeType = node.getAttribute('nodeType');
    if (nodeType === 'clickEffect') pendingClick = true;
    const targets = shapeIds.get(target?.getAttribute('spid')) || [];
    const kind = lookup(KIND_BY_CLASS, node.getAttribute('presetClass'));
    if (!kind || owner?.getAttribute('nodeType') !== 'mainSeq' || !targets.length) {
      result.lost += 1;
      return;
    }
    const byParagraph = target.getElementsByTagNameNS(P, 'txEl').length > 0;
    if (byParagraph) paragraphShapes.add(target.getAttribute('spid'));
    const fresh = targets.filter(id => !result.animations.get(id)?.some(item => item.kind === kind));
    if (!fresh.length) {
      // Наступні абзаци того самого тексту враховано окремо; другий ефект того ж виду — втрата.
      if (!byParagraph) result.lost += 1;
      return;
    }
    const preset = node.getAttribute('presetID');
    const exact = lookup(kind === 'emphasis' ? EMPHASIS_BY_PRESET : EFFECT_BY_PRESET, preset);
    const effect = exact || (kind === 'emphasis' ? 'pulse' : lookup(NEAREST_BY_PRESET, preset) || 'fade');
    if (!exact) result.changed += 1;
    const duration = clampAnimationDuration(readDuration(node) ?? NaN, DEFAULT_ANIMATION[kind].duration);
    fresh.forEach((id, index) => {
      const start = index ? 'with' : pendingClick ? 'click' : nodeType === 'afterEffect' ? 'after' : 'with';
      pendingClick = false;
      order += 1;
      if (!result.animations.has(id)) result.animations.set(id, []);
      result.animations.get(id).push({ kind, effect, start, duration, order });
    });
  });
  result.paragraphs = paragraphShapes.size;
  return result;
}
