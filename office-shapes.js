// Контури у квадраті 100 × 100 для піктограми, попереднього перегляду та файла.
(() => {
  'use strict';
  const shapes = {
    pentagon: ['П’ятикутник', '50,0 100,38 81,100 19,100 0,38'],
    hexagon: ['Шестикутник', '25,0 75,0 100,50 75,100 25,100 0,50'],
    octagon: ['Восьмикутник', '30,0 70,0 100,30 100,70 70,100 30,100 0,70 0,30'],
    trapezoid: ['Трапеція', '20,0 80,0 100,100 0,100'],
    slant: ['Паралелограм', '25,0 100,0 75,100 0,100'],
    rightTriangle: ['Кутник', '0,0 100,100 0,100'],
    cross: ['Хрест', '34,0 66,0 66,34 100,34 100,66 66,66 66,100 34,100 34,66 0,66 0,34 34,34'],
    bolt: ['Блискавка', '52,0 100,0 61,41 94,41 15,100 38,55 0,55'],
    house: ['Будинок', '0,43 50,0 100,43 88,43 88,100 12,100 12,43'],
    bubble: ['Репліка', '0,0 100,0 100,74 46,74 18,100 18,74 0,74'],
    blockArrow: ['Вказівник', '0,30 55,30 55,0 100,50 55,100 55,70 0,70'],
    doubleArrow: ['Двобічна', '0,50 30,0 30,31 70,31 70,0 100,50 70,100 70,69 30,69 30,100']
  };
  const entries = Object.entries(shapes).map(([key, [label, coords]]) => {
    const vertices = coords.split(' ').map(pair => pair.split(',').map(Number));
    const points = ({ x, y, w, h, flipX, flipY }) => vertices.map(([u, v]) => ({
      x: x + (flipX ? 100 - u : u) * w / 100,
      y: y + (flipY ? 100 - v : v) * h / 100
    }));
    const svg = '<svg aria-hidden="true" viewBox="-8 -8 116 116" width="22" height="22">' +
      '<polygon points="' + coords + '" fill="none" stroke="currentColor" stroke-width="8" stroke-linejoin="round"/></svg>';
    return [key, { label, svg, points }];
  });
  window.OfficeShapes = Object.freeze(Object.assign(Object.create(null), Object.fromEntries(entries)));
})();
