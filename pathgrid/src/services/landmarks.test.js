import { findShortestPath } from './aStarEngine';
import { buildNavigationSteps } from './navigationSteps';
import { sideOf, withArticle } from './landmarks';

/*
 * A corridor running east (C1 → C2 → C3 → C4), rooms opening onto it, then
 * a turn south at C4 toward the destination:
 *
 *        Library(L)   Room 105(R5)   Store(S)
 *            |            |             |
 *   D ── C1 ──── C2 ────── C3 ───────── C4
 *                |                      |      Stairs(ST) off C3, south
 *              Toilets(T)           Office(O) ← destination, south of C4
 */
const node = (id, name, type, x, y) => ({
  id, name, type, x, y, floor: 1,
});
const graph = {
  nodes: [
    node('D', 'Main Door', 'entrance', 0, 100),
    node('C1', 'Hallway 1', 'corridor', 100, 100),
    node('C2', 'Corridor point 2', 'corridor', 200, 100),
    node('C3', 'Hallway 3', 'corridor', 300, 100),
    node('C4', 'Hallway 4', 'corridor', 400, 100),
    node('L', 'Library', 'room', 100, 20),
    node('R5', 'Room 105', 'room', 200, 20),
    node('T', 'Toilets', 'restroom', 200, 180),
    node('ST', 'Stairs B', 'stairs', 300, 180),
    node('S', 'Store', 'room', 400, 20),
    node('O', 'Office', 'room', 400, 200),
  ],
  edges: [
    ['D', 'C1'], ['C1', 'C2'], ['C2', 'C3'], ['C3', 'C4'], ['C4', 'O'],
    ['C1', 'L'], ['C2', 'R5'], ['C2', 'T'], ['C3', 'ST'], ['C4', 'S'],
  ].map(([source, target]) => ({ source, target, weight: 10, type: 'corridor' })),
};

test('"the" for plain names, none for numbered ones', () => {
  expect(withArticle('Cafeteria')).toBe('the Cafeteria');
  expect(withArticle('Lecture Hall 101')).toBe('Lecture Hall 101');
  expect(withArticle('The Atrium')).toBe('The Atrium');
  expect(withArticle('Stairs B')).toBe('Stairs B');
  expect(withArticle('Staircase A (West)')).toBe('Staircase A (West)');
  expect(withArticle('Main Entrance (West)')).toBe('the Main Entrance (West)');
});

test('side of a place, walking east on a canvas where y grows downward', () => {
  const at = { x: 0, y: 0 };
  expect(sideOf(at, { x: 0, y: -10 }, 1, 0)).toBe('left');
  expect(sideOf(at, { x: 0, y: 10 }, 1, 0)).toBe('right');
  expect(sideOf(at, { x: 10, y: 1 }, 1, 0)).toBeNull(); // straight ahead
});

test('places along the corridor and at the turn become landmarks; the best one wins', () => {
  const { directions } = findShortestPath(graph, 'D', 'O');
  expect(directions.map((d) => d.instruction)).toEqual([
    'Start at Main Door and head toward Hallway 1',
    'Continue straight to Hallway 3, passing the Library on your left',
    // At C2: the Toilets (distinctive name) beat "Room 105".
    'Continue straight to Hallway 3, passing the Toilets on your right',
    'Continue straight to Hallway 4, passing Stairs B on your right',
    'Turn right at the Store toward Office',
    'Arrive at Office',
  ]);
});

test('navigation mode merges the walk and keeps its first landmark', () => {
  const steps = buildNavigationSteps(findShortestPath(graph, 'D', 'O'));
  expect(steps.map((s) => s.instruction)).toEqual([
    'Start at Main Door and head toward Hallway 1, passing the Library on your left',
    'Turn right at the Store toward Office',
    'Arrive at Office',
  ]);
  expect(steps[0].landmark).toMatchObject({ name: 'Library', side: 'left', relation: 'passing' });
});

test('no landmarks from places on the route, generic points, or other floors', () => {
  const g = {
    nodes: [
      ...graph.nodes.filter((n) => !['L', 'T', 'R5', 'ST', 'S'].includes(n.id)),
      node('P', 'Path point 7', 'room', 200, 20),
      { ...node('UP', 'Lab Upstairs', 'room', 200, 180), floor: 2 },
    ],
    edges: [
      ...graph.edges.filter((e) => ['D', 'C1', 'C2', 'C3', 'C4', 'O'].includes(e.target)),
      { source: 'C2', target: 'P', weight: 10 },
      { source: 'C2', target: 'UP', weight: 10 },
    ],
  };
  const { directions } = findShortestPath(g, 'D', 'O');
  expect(directions.some((d) => d.landmark)).toBe(false);
});
