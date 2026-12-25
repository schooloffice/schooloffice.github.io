// Анімація появи об'єктів: порядок, запуск і переклад у розмітку PowerPoint та назад.
// Модель лежить на самому об'єкті: animation: { effect, start, order }, тож копія, видалення
// й Undo діють на неї разом з об'єктом. order — 1…n у межах слайда.

export const ANIMATION_EFFECTS = ['appear', 'fade', 'fly', 'zoom'];
export const ANIMATION_STARTS = ['click', 'with', 'after'];
export const ANIMATION_EFFECT_LABELS = { appear: 'Одразу', fade: 'Проявлення', fly: 'Виліт знизу', zoom: 'Збільшення' };
export const ANIMATION_START_LABELS = { click: 'Після клацання', with: 'Разом із попереднім', after: 'Після попереднього' };
export const DEFAULT_ANIMATION = { effect: 'fade', start: 'click' };
export const ANIMATION_MS = 500;

export function normalizeAnimation(value) {
  if (!value || typeof value !== 'object') return null;
  if (!ANIMATION_EFFECTS.includes(value.effect) || !ANIMATION_STARTS.includes(value.start)) return null;
  return { effect: value.effect, start: value.start, order: Number.isFinite(value.order) ? Math.min(9999, Math.max(1, value.order)) : 9999 };
}

export function animatedElements(slide) {
  return (slide?.elements || []).map((element, index) => ({ element, index }))
    .filter(item => item.element.animation)
    .sort((a, b) => a.element.animation.order - b.element.animation.order || a.index - b.index)
    .map(item => item.element);
}

// Після видалення, вставки чи копіювання порядок знову 1…n. Мутує й повертає слайд.
export function normalizeSlideAnimations(slide) {
  animatedElements(slide).forEach((element, index) => {
    element.animation = { ...element.animation, order: index + 1 };
  });
  return slide;
}

const effectDuration = effect => (effect === 'appear' ? 0 : ANIMATION_MS);

// auto — з'являються самі, щойно відкрито слайд; clicks[i] — усе, що запускає i-те клацання.
export function buildAnimationTimeline(slide) {
  const auto = [];
  const clicks = [];
  let step = auto;
  let begin = 0;
  let end = 0;
  animatedElements(slide).forEach(({ id, animation }) => {
    if (animation.start === 'click') {
      step = [];
      clicks.push(step);
      begin = 0;
      end = 0;
    } else if (animation.start === 'after') {
      begin = end;
    }
    step.push({ id, effect: animation.effect, start: animation.start, delay: begin });
    end = Math.max(end, begin + effectDuration(animation.effect));
  });
  return { auto, clicks };
}

// --- PowerPoint ------------------------------------------------------------------------------

const P = 'http://schemas.openxmlformats.org/presentationml/2006/main';
// presetID ефектів входу; у чужих файлах інші номери зводимо до найближчого власного.
const PRESETS = { appear: [1, 0], fade: [10, 0], fly: [2, 4], zoom: [23, 16] };
const EFFECT_BY_PRESET = { 1: 'appear', 10: 'fade', 2: 'fly', 23: 'zoom', 53: 'zoom' };
const NEAREST_BY_PRESET = { 12: 'fly', 7: 'fly', 37: 'fly', 42: 'fly', 47: 'fly', 31: 'zoom', 17: 'zoom', 50: 'zoom', 55: 'zoom' };

// Розмітка <p:timing> для слайда. items: [{ shapeId, shape, id, effect, start }] у порядку появи.
export function timingXml({ auto, clicks }, shapeIds) {
  let nextId = 3;
  const id = () => nextId++;
  const target = spid => `<p:tgtEl><p:spTgt spid="${spid}"/></p:tgtEl>`;
  const start = delay => `<p:stCondLst><p:cond delay="${delay}"/></p:stCondLst>`;
  const behavior = (spid, attr) => `<p:cBhvr additive="base"><p:cTn id="${id()}" dur="${ANIMATION_MS}" fill="hold"/>${target(spid)}<p:attrNameLst><p:attrName>${attr}</p:attrName></p:attrNameLst></p:cBhvr>`;
  const anim = (spid, attr, from, to) => `<p:anim calcmode="lin" valueType="num">${behavior(spid, attr)}<p:tavLst><p:tav tm="0"><p:val>${from}</p:val></p:tav><p:tav tm="100000"><p:val>${to}</p:val></p:tav></p:tavLst></p:anim>`;
  const text = value => `<p:strVal val="${value}"/>`;
  const zero = '<p:fltVal val="0"/>';
  const motion = {
    appear: () => '',
    fade: spid => `<p:animEffect transition="in" filter="fade"><p:cBhvr><p:cTn id="${id()}" dur="${ANIMATION_MS}"/>${target(spid)}</p:cBhvr></p:animEffect>`,
    fly: spid => anim(spid, 'ppt_x', text('#ppt_x'), text('#ppt_x')) + anim(spid, 'ppt_y', text('1+#ppt_h/2'), text('#ppt_y')),
    zoom: spid => anim(spid, 'ppt_w', zero, text('#ppt_w')) + anim(spid, 'ppt_h', zero, text('#ppt_h'))
  };
  const effect = (item, nodeType) => {
    const { spid, shape } = shapeIds.get(item.id);
    const [preset, subtype] = PRESETS[item.effect];
    return `<p:par><p:cTn id="${id()}" presetID="${preset}" presetClass="entr" presetSubtype="${subtype}" fill="hold"${shape ? ' grpId="0"' : ''} nodeType="${nodeType}">${start(0)}<p:childTnLst>`
      + `<p:set><p:cBhvr><p:cTn id="${id()}" dur="1" fill="hold">${start(0)}</p:cTn>${target(spid)}<p:attrNameLst><p:attrName>style.visibility</p:attrName></p:attrNameLst></p:cBhvr><p:to>${text('visible')}</p:to></p:set>`
      + `${motion[item.effect](spid)}</p:childTnLst></p:cTn></p:par>`;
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
  const builds = [...auto, ...clicks.flat()].map(item => shapeIds.get(item.id)).filter(entry => entry?.shape)
    .map(entry => `<p:bldP spid="${entry.spid}" grpId="0" animBg="1"/>`).join('');
  const edge = (tag, event) => `<p:${tag}><p:cond evt="${event}" delay="0"><p:tgtEl><p:sldTgt/></p:tgtEl></p:cond></p:${tag}>`;
  return `<p:timing xmlns:p="${P}"><p:tnLst><p:par><p:cTn id="1" dur="indefinite" restart="never" nodeType="tmRoot"><p:childTnLst>`
    + `<p:seq concurrent="1" nextAc="seek"><p:cTn id="2" dur="indefinite" nodeType="mainSeq"><p:childTnLst>${steps}</p:childTnLst></p:cTn>`
    + `${edge('prevCondLst', 'onPrev')}${edge('nextCondLst', 'onNext')}</p:seq></p:childTnLst></p:cTn></p:par></p:tnLst>${builds ? `<p:bldLst>${builds}</p:bldLst>` : ''}</p:timing>`;
}

// Читає появу об'єктів зі слайда PPTX. shapeIds: номер фігури у файлі → ID імпортованих об'єктів
// (у групи їх кілька). Повертає анімації за ID і кількість спрощень для звіту.
export function readAnimations(doc, shapeIds) {
  const result = { animations: new Map(), lost: 0, changed: 0, paragraphs: 0 };
  const timing = doc.getElementsByTagNameNS(P, 'timing')[0];
  if (!timing) return result;
  const paragraphShapes = new Set();
  // Для ефекту без перенесеного об'єкта клацання переходить до наступного ефекту цього кроку.
  let pendingClick = false;
  [...timing.getElementsByTagNameNS(P, 'cTn')].filter(node => node.hasAttribute('presetClass')).forEach(node => {
    let owner = node.parentElement;
    while (owner && !['mainSeq', 'interactiveSeq'].includes(owner.getAttribute('nodeType'))) owner = owner.parentElement;
    const target = node.getElementsByTagNameNS(P, 'spTgt')[0];
    const nodeType = node.getAttribute('nodeType');
    if (nodeType === 'clickEffect') pendingClick = true;
    const targets = shapeIds.get(target?.getAttribute('spid')) || [];
    if (node.getAttribute('presetClass') !== 'entr' || owner?.getAttribute('nodeType') !== 'mainSeq' || !targets.length) {
      result.lost += 1;
      return;
    }
    if (target.getElementsByTagNameNS(P, 'txEl').length) paragraphShapes.add(target.getAttribute('spid'));
    const fresh = targets.filter(id => !result.animations.has(id));
    if (!fresh.length) return;
    const preset = node.getAttribute('presetID');
    const effect = EFFECT_BY_PRESET[preset] || NEAREST_BY_PRESET[preset] || 'fade';
    if (!EFFECT_BY_PRESET[preset]) result.changed += 1;
    fresh.forEach((id, index) => {
      const start = index ? 'with' : pendingClick ? 'click' : nodeType === 'afterEffect' ? 'after' : 'with';
      pendingClick = false;
      result.animations.set(id, { effect, start, order: result.animations.size + 1 });
    });
  });
  result.paragraphs = paragraphShapes.size;
  return result;
}
