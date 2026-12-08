import { drawFloor, getRenderScale } from './mapRenderer';

/** A 2D context that records what is drawn (jsdom has no canvas). */
const recordingContext = () => {
  const calls = [];
  const ctx = {
    calls,
    font: '',
    lineWidth: 1,
    measureText: (text) => {
      const size = Number(/(\d+(?:\.\d+)?)px/.exec(ctx.font)?.[1] ?? 10);
      return { width: text.length * size * 0.6 };
    },
  };
  ['fillRect', 'drawImage', 'beginPath', 'moveTo', 'lineTo', 'arc', 'arcTo', 'closePath', 'bezierCurveTo', 'fill',
    'save', 'restore', 'translate', 'rotate', 'setLineDash'].forEach((name) => {
    ctx[name] = (...args) => calls.push([name, ...args]);
  });
  ctx.scale = (...args) => calls.push(['scale', ...args]);
  ctx.stroke = () => calls.push(['stroke', ctx.lineWidth]);
  ctx.fillText = (text, x, y) => calls.push(['fillText', text, x, y, ctx.font]);
  ctx.strokeText = () => {};
  return ctx;
};

const room = (id, x, y, name = id) => ({
  id, name, type: 'room', x, y, floor: 1,
});
const scene = (extra) => ({
  width: 1000, height: 800, nodes: [], edges: [], routeSegments: [], startNodeId: null, targetNodeId: null, image: null, ...extra,
});
const texts = (ctx) => ctx.calls.filter(([name]) => name === 'fillText');

test('labels, symbols and route lines grow with the symbol scale', () => {
  const nodes = [room('A', 100, 100, 'Room A'), room('B', 600, 400, 'Room B')];
  const routeSegments = [[nodes[0], nodes[1]]];
  const normal = recordingContext();
  drawFloor(normal, scene({ nodes, routeSegments }));
  const large = recordingContext();
  drawFloor(large, scene({ nodes, routeSegments, symbolScale: 3 }));

  expect(texts(normal)[0][4]).toMatch(/ 13px /);
  expect(texts(large)[0][4]).toMatch(/ 39px /);
  const widest = (ctx) => Math.max(...ctx.calls.filter(([name]) => name === 'stroke').map(([, width]) => width));
  expect(widest(large)).toBe(widest(normal) * 3);
  expect(large.calls).toContainEqual(['scale', 3, 3]);
});

test('labels of crowded rooms are left out instead of overlapping; the destination is always named', () => {
  const nodes = [0, 1, 2, 3, 4, 5].map((i) => room(`R${i}`, 300 + i * 6, 300, `Lecture room ${i}`));
  const ctx = recordingContext();
  drawFloor(ctx, scene({ nodes, targetNodeId: 'R3' }));
  const named = texts(ctx).map(([, text]) => text);
  expect(named).toContain('Lecture room 3');
  expect(named.length).toBeLessThan(nodes.length);
});

test('places on the route are named before other rooms', () => {
  const nodes = [room('R1', 300, 300, 'Seminar room'), room('R2', 302, 300, 'Store'), room('X', 900, 700, 'Far')];
  const ctx = recordingContext();
  drawFloor(ctx, scene({ nodes, routeSegments: [[nodes[1], nodes[2]]] }));
  const named = texts(ctx).map(([, text]) => text);
  expect(named[0]).toBe('Store');
});

test('the canvas resolution respects browser limits for large plans', () => {
  window.devicePixelRatio = 3;
  expect(getRenderScale(800, 600)).toBe(3);
  expect(2400 * 1800 * getRenderScale(2400, 1800) ** 2).toBeLessThanOrEqual(16000000);
  window.devicePixelRatio = 1;
});
