// node tests/flowcharts-routing-stress.cjs
// Однакові позиції й порядок зв’язків для обох способів прокладання.
'use strict';
const assert = require('node:assert/strict');
const core = require('../flowcharts/js/core.js');
const obstacleRouter = require('../flowcharts/js/obstacle-routing.js');
global.window = {};
require('../flowcharts/js/routing.js');
require('../flowcharts/js/shape-arrange.js');
const arrange = window.FlowchartsShapeArrange;

let seed = 42;
function random(n) {
  seed = seed * 16807 % 2147483647;
  return seed % n;
}

function makeGraph() {
  const shapes = Array.from({ length: 24 }, (_, i) => {
    const width = 130 + random(40);
    return {
      id: 'n' + i, left: 0, top: 0, width, height: i % 7 === 0 ? width : 56 + random(25),
      type: i % 7 === 0 ? 'decision' : i % 8 === 0 ? 'input-output' : 'process'
    };
  });
  const connections = [];
  function add(i, j) {
    const from = shapes[i].id, to = shapes[j].id;
    if (i === j || connections.some(c => c.from === from && c.to === to)) return;
    connections.push({ id: 'e' + connections.length, from, to, type: i % 7 === 0 ? 'yes' : null });
  }
  for (let i = 1; i < shapes.length; i++) add(random(i), i);
  for (let i = 0; i < 12; i++) add(random(24), random(24));
  const moves = arrange.planLayout(shapes, connections);
  assert.equal(moves.length, shapes.length);
  for (const move of moves) Object.assign(shapes.find(s => s.id === move.id), move);
  return { shapes, connections };
}

// Враховуємо перетин усередині обох відрізків, без дотиків і спільних кінців.
function crosses(a, b, p, q) {
  const dx = b.x - a.x, dy = b.y - a.y, ux = q.x - p.x, uy = q.y - p.y;
  const det = dx * uy - dy * ux;
  if (!det) return false;
  const t = ((p.x - a.x) * uy - (p.y - a.y) * ux) / det;
  const u = ((p.x - a.x) * dy - (p.y - a.y) * dx) / det;
  return t > 0 && t < 1 && u > 0 && u < 1;
}

function measure({ shapes, connections }, routeMode) {
  const byId = new Map(shapes.map(s => [s.id, {
    ...s, offsetLeft: s.left, offsetTop: s.top, offsetWidth: s.width, offsetHeight: s.height,
    classList: { contains: type => type === s.type }
  }]));
  global.document = { getElementById: id => byId.get(id) };
  const state = { shapes, connections: connections.map(c => ({ ...c, routeMode })) };
  const routing = window.FlowchartsRouting.createRouting({
    state, core, obstacleRouter, domShapeToBox: el => el,
    decisionVertexDistance: core.decisionVertexDistance,
    onSmartRouteFailure: c => assert.fail('No route for ' + c.id)
  });
  const merge = routing.buildMergeContext();
  const segments = [];
  let count = 0;
  for (const c of state.connections) {
    const { pts } = routing.computeConnectionGeometry(byId.get(c.from), byId.get(c.to), c, merge);
    assert.ok(pts.length >= 2);
    for (let k = 1; k < pts.length; k++) {
      const a = pts[k - 1], b = pts[k];
      for (const [p, q] of segments) if (crosses(a, b, p, q)) count++;
      segments.push([a, b]);
      if (routeMode !== 'smart') continue;
      assert.ok(a.x === b.x || a.y === b.y);
      for (const s of shapes) {
        if (s.id === c.from || s.id === c.to) continue;
        const { minX: left, minY: top, maxX: right, maxY: bottom } = arrange.visualBox(s);
        assert.ok(!obstacleRouter.segmentHitsRect(a.x, a.y, b.x, b.y, { left, top, right, bottom }),
          c.id + ' crosses ' + s.id);
      }
    }
  }
  return count;
}

let auto = 0, smart = 0, routes = 0;
for (let i = 0; i < 36; i++) {
  const graph = makeGraph();
  routes += graph.connections.length;
  auto += measure(graph, 'auto');
  smart += measure(graph, 'smart');
}
console.log({ routes, auto, smart });
assert.ok(smart < auto);
