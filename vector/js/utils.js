'use strict';

window.ArtVector = window.ArtVector || {};

window.ArtVector.utils = {
  $(id) {
    return document.getElementById(id);
  },

  $$(selector, root = document) {
    return Array.from(root.querySelectorAll(selector));
  },

  uid(prefix = 'obj') {
    return `${prefix}_${Math.random().toString(36).slice(2, 10)}`;
  },

  clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
  },

  snap(value, step) {
    return Math.round(value / step) * step;
  },

  deepClone(value) {
    return JSON.parse(JSON.stringify(value));
  },

  normalizeRect(x1, y1, x2, y2) {
    return {
      x: Math.min(x1, x2),
      y: Math.min(y1, y2),
      w: Math.abs(x2 - x1),
      h: Math.abs(y2 - y1)
    };
  },

  downloadText(text, fileName, mime = 'application/json;charset=utf-8') {
    const blob = new Blob([text], { type: mime });
    this.downloadBlob(blob, fileName);
  },

  downloadBlob(blob, fileName) {
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = fileName;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  },

  hexToRgb(hex) {
    let normalized = String(hex || '').replace('#', '').trim();
    if (normalized === 'none') return null;
    if (normalized.length === 3) normalized = normalized.split('').map((char) => char + char).join('');
    if (normalized.length !== 6) return { r: 31, g: 41, b: 55 };
    return {
      r: parseInt(normalized.slice(0, 2), 16),
      g: parseInt(normalized.slice(2, 4), 16),
      b: parseInt(normalized.slice(4, 6), 16)
    };
  },

  rgbToHex(r, g, b) {
    const toHex = (value) => this.clamp(Number(value), 0, 255).toString(16).padStart(2, '0');
    return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
  },

  getSvgPoint(event, svg, width, height) {
    const rect = svg.getBoundingClientRect();
    return {
      x: this.clamp((event.clientX - rect.left) * (width / rect.width), 0, width),
      y: this.clamp((event.clientY - rect.top) * (height / rect.height), 0, height)
    };
  },

  distance(a, b) {
    const dx = a.x - b.x;
    const dy = a.y - b.y;
    return Math.sqrt(dx * dx + dy * dy);
  },

  pointsBounds(points = []) {
    if (!points.length) return { x: 0, y: 0, w: 0, h: 0 };
    const xs = points.map((item) => item.x);
    const ys = points.map((item) => item.y);
    const minX = Math.min(...xs);
    const maxX = Math.max(...xs);
    const minY = Math.min(...ys);
    const maxY = Math.max(...ys);
    return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
  },

  scalePoints(points, fromBounds, toBounds) {
    const scaleX = fromBounds.w === 0 ? 1 : toBounds.w / fromBounds.w;
    const scaleY = fromBounds.h === 0 ? 1 : toBounds.h / fromBounds.h;
    return points.map((point) => ({
      x: toBounds.x + (point.x - fromBounds.x) * scaleX,
      y: toBounds.y + (point.y - fromBounds.y) * scaleY
    }));
  },

  serializeLines(text) {
    const lines = String(text || '').replace(/\r/g, '').split('\n');
    return lines.length ? lines : ['Текст'];
  },

  fileToText(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = reject;
      reader.readAsText(file);
    });
  }
};

// Геометрія об'єктів моделі. Група — контейнер { type: 'group', objects: [...] } без власних
// координат і повороту: переміщення, масштаб і поворот одразу записуються в її членів. Тому
// розгрупування нічого не перераховує, а вкладеність не потребує вкладених перетворень.
// `rotation` (градуси за годинниковою) мають лише фігури з x/y/w/h — навколо свого центру —
// і текст — навколо точки (x, y). Лінії, олівець і багатокутник повертаються своїми точками.
(() => {
  const { constants, utils } = window.ArtVector;

  const isGroup = (obj) => obj?.type === 'group';
  const isRectLike = (obj) => constants.RECT_LIKE_TYPES.includes(obj.type);
  const isLine = (obj) => constants.LINE_TYPES.includes(obj.type);
  const isPoints = (obj) => constants.POINT_TYPES.includes(obj.type);

  // Усі об'єкти разом із групами та їхніми членами.
  function flatten(objects) {
    return objects.flatMap((obj) => (isGroup(obj) ? [obj, ...flatten(obj.objects)] : [obj]));
  }

  // Лише фігури, без груп.
  function leaves(objects) {
    return flatten(objects).filter((obj) => !isGroup(obj));
  }

  // Скільки рівнів груп містить об'єкт: 0 — фігура, 1 — група без вкладених груп.
  function groupDepth(obj) {
    return isGroup(obj) ? 1 + Math.max(0, ...obj.objects.map(groupDepth)) : 0;
  }

  // Члени групи як самостійні об'єкти; прихованість групи переходить до них.
  function releaseMembers(group) {
    return group.objects.map((member) => ({ ...member, hidden: !!(member.hidden || group.hidden) }));
  }

  function rotatePoint(point, pivot, degrees) {
    const angle = degrees * Math.PI / 180;
    const dx = point.x - pivot.x;
    const dy = point.y - pivot.y;
    return {
      x: pivot.x + dx * Math.cos(angle) - dy * Math.sin(angle),
      y: pivot.y + dx * Math.sin(angle) + dy * Math.cos(angle)
    };
  }

  // Кут у межах [0, 360) із точністю до сотих.
  function normalizeAngle(degrees) {
    const angle = Math.round((((degrees % 360) + 360) % 360) * 100) / 100;
    return angle === 360 ? 0 : angle;
  }

  // Нульовий поворот у моделі не зберігається: файли без поворотів лишаються як були.
  function setRotation(obj, degrees) {
    const angle = normalizeAngle(degrees);
    if (angle) obj.rotation = angle;
    else delete obj.rotation;
  }

  const boxCenter = (box) => ({ x: box.x + box.w / 2, y: box.y + box.h / 2 });

  // Навколо чого повернуто сам об'єкт.
  function anchor(obj) {
    return isRectLike(obj) ? boxCenter(obj) : { x: obj.x, y: obj.y };
  }

  // Рамка фігури до власного повороту.
  function localBox(obj) {
    if (isLine(obj)) return utils.normalizeRect(obj.x1, obj.y1, obj.x2, obj.y2);
    if (isPoints(obj)) return utils.pointsBounds(obj.points);
    if (obj.type === 'text') {
      const box = geometry.measureText(obj);
      return { x: obj.x + box.x, y: obj.y + box.y, w: box.w, h: box.h };
    }
    if (obj.type === 'star') {
      // Видимі краї п'ятикутної зірки, вписаної в коло меншої сторони.
      const { x, y } = boxCenter(obj);
      const outer = Math.min(obj.w, obj.h) / 2;
      const half = outer * Math.cos(Math.PI / 10);
      return { x: x - half, y: y - outer, w: half * 2, h: outer * (1 + Math.cos(Math.PI / 5)) };
    }
    return { x: obj.x, y: obj.y, w: obj.w, h: obj.h };
  }

  // Крайні точки фігури до повороту: за ними рамка повернутої фігури прилягає щільно.
  function extremePoints(obj, box) {
    const { x, y, w, h } = box;
    if (obj.type === 'triangle') return [{ x: x + w / 2, y }, { x: x + w, y: y + h }, { x, y: y + h }];
    if (obj.type === 'diamond') return [{ x: x + w / 2, y }, { x: x + w, y: y + h / 2 }, { x: x + w / 2, y: y + h }, { x, y: y + h / 2 }];
    if (obj.type === 'star') {
      const center = boxCenter(obj);
      const top = { x: center.x, y: center.y - Math.min(obj.w, obj.h) / 2 };
      return [0, 72, 144, 216, 288].map((angle) => rotatePoint(top, center, angle));
    }
    return [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }];
  }

  function union(boxes) {
    if (!boxes.length) return null;
    const x = Math.min(...boxes.map((box) => box.x));
    const y = Math.min(...boxes.map((box) => box.y));
    return {
      x,
      y,
      w: Math.max(...boxes.map((box) => box.x + box.w)) - x,
      h: Math.max(...boxes.map((box) => box.y + box.h)) - y
    };
  }

  // Рамка на полотні вздовж його осей. Приховані члени групи враховуються, лише коли видимих немає.
  function bounds(obj) {
    if (isGroup(obj)) {
      const visible = obj.objects.filter((member) => !member.hidden);
      return union((visible.length ? visible : obj.objects).map(bounds));
    }
    const box = localBox(obj);
    if (!obj.rotation) return box;
    if (obj.type === 'ellipse') {
      const angle = obj.rotation * Math.PI / 180;
      const { x, y } = boxCenter(obj);
      const halfW = Math.hypot(obj.w / 2 * Math.cos(angle), obj.h / 2 * Math.sin(angle));
      const halfH = Math.hypot(obj.w / 2 * Math.sin(angle), obj.h / 2 * Math.cos(angle));
      return { x: x - halfW, y: y - halfH, w: halfW * 2, h: halfH * 2 };
    }
    const pivot = anchor(obj);
    return utils.pointsBounds(extremePoints(obj, box).map((point) => rotatePoint(point, pivot, obj.rotation)));
  }

  // Точка, навколо якої об'єкт повертає користувач.
  function pivotOf(obj) {
    if (isGroup(obj)) return boxCenter(bounds(obj));
    if (isRectLike(obj)) return boxCenter(obj);
    const center = boxCenter(localBox(obj));
    return obj.rotation ? rotatePoint(center, anchor(obj), obj.rotation) : center;
  }

  // Застосовує перетворення точки до всіх координат об'єкта; фігури з x/y/w/h переносяться центром.
  function mapPoints(obj, map) {
    if (isGroup(obj)) {
      obj.objects.forEach((member) => mapPoints(member, map));
    } else if (isLine(obj)) {
      const start = map({ x: obj.x1, y: obj.y1 });
      const end = map({ x: obj.x2, y: obj.y2 });
      Object.assign(obj, { x1: start.x, y1: start.y, x2: end.x, y2: end.y });
    } else if (isPoints(obj)) {
      obj.points = obj.points.map(map);
    } else if (isRectLike(obj)) {
      const center = map(boxCenter(obj));
      obj.x = center.x - obj.w / 2;
      obj.y = center.y - obj.h / 2;
    } else {
      Object.assign(obj, map({ x: obj.x, y: obj.y }));
    }
    return obj;
  }

  function translate(obj, dx, dy) {
    return mapPoints(obj, (point) => ({ x: point.x + dx, y: point.y + dy }));
  }

  function rotate(obj, pivot, degrees) {
    mapPoints(obj, (point) => rotatePoint(point, pivot, degrees));
    leaves([obj]).forEach((item) => {
      if (isRectLike(item) || item.type === 'text') setRotation(item, (item.rotation || 0) + degrees);
    });
    return obj;
  }

  // Пропорційний масштаб відносно origin. Товщина контуру не змінюється, як і в окремої фігури.
  function scale(obj, origin, factor) {
    mapPoints(obj, (point) => ({ x: origin.x + (point.x - origin.x) * factor, y: origin.y + (point.y - origin.y) * factor }));
    leaves([obj]).forEach((item) => {
      if (isRectLike(item)) {
        const center = boxCenter(item);
        item.w *= factor;
        item.h *= factor;
        item.x = center.x - item.w / 2;
        item.y = center.y - item.h / 2;
      } else if (item.type === 'text') {
        item.fontSize *= factor;
      }
    });
    return obj;
  }

  const geometry = {
    // Розмір тексту відносно (x, y) знає лише браузер: editor.js підставляє вимірювання через getBBox.
    measureText(obj) {
      const lines = utils.serializeLines(obj.text);
      const longest = Math.max(...lines.map((line) => line.length), 1);
      return { x: 0, y: -obj.fontSize, w: longest * obj.fontSize * 0.6, h: lines.length * obj.fontSize * 1.25 };
    },
    isGroup, isRectLike, isLine, isPoints, flatten, leaves, groupDepth, releaseMembers,
    rotatePoint, normalizeAngle, setRotation, boxCenter, anchor, localBox, union, bounds, pivotOf,
    translate, rotate, scale
  };

  window.ArtVector.geometry = geometry;
})();
