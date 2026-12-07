import { findShortestPath, normalizeRouteOptions } from './aStarEngine';

const n = (id, type, x, y, floor = 1, extra = {}) => ({
  id, name: id, type, x, y, floor, ...extra,
});
const e = (source, target, weight, type = 'corridor') => ({
  source, target, weight, type,
});

describe('avoid stairs', () => {
  // Stairs: 30 m in all. Lift: 70 m in all.
  const graph = (liftWorks = true) => ({
    nodes: [
      n('A', 'room', 0, 0), n('S1', 'stairs', 10, 0), n('S2', 'stairs', 10, 0, 2), n('B', 'room', 20, 0, 2),
      n('E1', 'elevator', 0, 40, 1, { out_of_service: !liftWorks }), n('E2', 'elevator', 0, 40, 2, { out_of_service: !liftWorks }),
    ],
    edges: [
      e('A', 'S1', 10), e('S1', 'S2', 10, 'stairs'), e('S2', 'B', 10),
      e('A', 'E1', 30), e('E1', 'E2', 10, 'elevator'), e('E2', 'B', 30),
    ],
  });
  const ids = (result) => result.path.map((node) => node.id);

  test('the shortest route uses the stairs; "avoid stairs" takes the lift, reporting real metres', () => {
    expect(ids(findShortestPath(graph(), 'A', 'B'))).toEqual(['A', 'S1', 'S2', 'B']);
    const avoiding = findShortestPath(graph(), 'A', 'B', { avoidStairs: true });
    expect(ids(avoiding)).toEqual(['A', 'E1', 'E2', 'B']);
    expect(avoiding.totalDistance).toBe(70);
    expect(avoiding.directions.reduce((sum, d) => sum + d.distance, 0)).toBe(70);
  });

  test('stairs are still used when there is no other way (unlike wheelchair mode)', () => {
    expect(ids(findShortestPath(graph(false), 'A', 'B', { avoidStairs: true }))).toEqual(['A', 'S1', 'S2', 'B']);
    expect(findShortestPath(graph(false), 'A', 'B', { wheelchair: true }).found).toBe(false);
  });
});

describe('fewer turns', () => {
  // A zig-zag of 40 m with three turns, or an L of 44 m with one turn.
  const graph = {
    nodes: [
      n('S', 'room', 0, 0), n('a', 'corridor', 10, 0), n('b', 'corridor', 10, 10), n('c', 'corridor', 20, 10),
      n('K', 'corridor', 22, 0), n('T', 'room', 22, 20),
    ],
    edges: [
      e('S', 'a', 10), e('a', 'b', 10), e('b', 'c', 10), e('c', 'T', 10.2),
      e('S', 'K', 22), e('K', 'T', 22),
    ],
  };

  test('the shortest route zig-zags; "fewer turns" takes the L', () => {
    expect(findShortestPath(graph, 'S', 'T').path.map((x) => x.id)).toEqual(['S', 'a', 'b', 'c', 'T']);
    const simple = findShortestPath(graph, 'S', 'T', { fewerTurns: true });
    expect(simple.path.map((x) => x.id)).toEqual(['S', 'K', 'T']);
    expect(simple.totalDistance).toBe(44);
  });

  test('works together with wheelchair mode and finds the same route when there is no choice', () => {
    const line = { nodes: [n('X', 'room', 0, 0), n('Y', 'corridor', 10, 0), n('Z', 'room', 10, 10)], edges: [e('X', 'Y', 10), e('Y', 'Z', 10)] };
    expect(findShortestPath(line, 'X', 'Z', { fewerTurns: true, wheelchair: true }).path.map((x) => x.id)).toEqual(['X', 'Y', 'Z']);
  });
});

test('options: the old true/false argument still means wheelchair mode', () => {
  expect(normalizeRouteOptions(true)).toEqual({ wheelchair: true, avoidStairs: false, fewerTurns: false });
  expect(normalizeRouteOptions(undefined)).toEqual({ wheelchair: false, avoidStairs: false, fewerTurns: false });
  expect(normalizeRouteOptions({ fewerTurns: 1 })).toEqual({ wheelchair: false, avoidStairs: false, fewerTurns: true });
});
