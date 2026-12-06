import {
  buildNavigationSteps,
  FLOOR_CHANGE_SECONDS,
  formatDuration,
  remainingDistance,
  remainingSeconds,
  spokenInstruction,
  stepSegments,
  WALKING_SPEED,
} from './navigationSteps';
import { findShortestPath } from './aStarEngine';

/**
 * Floor 1: Lobby -> two walkway points -> Stairs (straight east, then a
 * left turn north); the stairs climb to floor 2 and floor 3; on floor 3 a
 * corridor leads to the Library.
 */
const n = (id, x, y, floor, type = 'corridor', name) => ({
  id, x, y, floor, type, name: name ?? id,
});
const GRAPH = {
  nodes: [
    n('LOBBY', 0, 0, 1, 'entrance', 'Lobby'),
    n('W1', 100, 0, 1, 'corridor', 'Walkway point'),
    n('W2', 200, 0, 1, 'corridor', 'Walkway point'),
    n('W3', 200, -100, 1, 'corridor', 'Walkway point'),
    n('S1', 200, -200, 1, 'stairs', 'Stairs A'),
    n('S2', 200, -200, 2, 'stairs', 'Stairs A'),
    n('S3', 200, -200, 3, 'stairs', 'Stairs A'),
    n('W4', 300, -200, 3, 'corridor', 'Walkway point'),
    n('LIB', 400, -200, 3, 'room', 'Library'),
  ],
  edges: [
    ['LOBBY', 'W1', 10], ['W1', 'W2', 10], ['W2', 'W3', 10], ['W3', 'S1', 10],
    ['S1', 'S2', 15], ['S2', 'S3', 15], ['S3', 'W4', 10], ['W4', 'LIB', 10],
  ].map(([source, target, weight]) => ({
    source, target, weight, type: source.startsWith('S') && target.startsWith('S') ? 'stairs' : 'corridor', is_accessible: true,
  })),
};

const route = findShortestPath(GRAPH, 'LOBBY', 'LIB');
const steps = buildNavigationSteps(route);

test('walks along several path points become one step; a multi-floor climb becomes one step', () => {
  expect(route.directions.length).toBeGreaterThan(steps.length);
  expect(steps.map((s) => s.maneuver)).toEqual(['depart', 'left', 'change-floor', 'continue', 'arrive']);
  const [depart, left, climb, walk, arrive] = steps;
  expect(depart).toMatchObject({ distance: 20, fromNodeId: 'LOBBY', toNodeId: 'W2', nodeIds: ['LOBBY', 'W1', 'W2'] });
  expect(left).toMatchObject({ distance: 20, nodeIds: ['W2', 'W3', 'S1'] });
  expect(climb).toMatchObject({
    instruction: 'Take Stairs A to floor 3', distance: 30, fromNodeId: 'S1', toNodeId: 'S3', floor: 1,
  });
  expect(walk).toMatchObject({ floor: 3, distance: 20, focus: { x: 200, y: -200 } });
  expect(arrive).toMatchObject({ instruction: 'Arrive at Library', distance: 0, nodeIds: ['LIB'] });
  expect(steps.map((s) => s.index)).toEqual([0, 1, 2, 3, 4]);
});

test('no route, no steps', () => {
  expect(buildNavigationSteps(null)).toEqual([]);
  expect(buildNavigationSteps({ path: [], directions: [] })).toEqual([]);
});

test('remaining distance and time, with a fixed time per floor change', () => {
  expect(remainingDistance(steps, 0)).toBe(90);
  expect(remainingDistance(steps, 3)).toBe(20);
  expect(remainingSeconds(steps, 0)).toBeCloseTo(60 / WALKING_SPEED.walk + FLOOR_CHANGE_SECONDS);
  expect(remainingSeconds(steps, 0, { wheelchair: true })).toBeCloseTo(60 / WALKING_SPEED.wheelchair + FLOOR_CHANGE_SECONDS);
  expect(remainingSeconds(steps, 4)).toBe(0);
});

test('formatDuration rounds to whole minutes', () => {
  expect(formatDuration(10)).toBe('less than a minute');
  expect(formatDuration(70)).toBe('about 1 min');
  expect(formatDuration(725)).toBe('about 12 min');
  expect(formatDuration(NaN)).toBe('less than a minute');
});

test('spokenInstruction adds the walking distance for walks only', () => {
  expect(spokenInstruction(steps[0])).toBe(`${steps[0].instruction}. Walk 20 metres.`);
  expect(spokenInstruction(steps[2])).toBe('Take Stairs A to floor 3.');
  expect(spokenInstruction(null)).toBe('');
});

test('stepSegments returns the step’s segments on the shown floor only', () => {
  expect(stepSegments(steps[1], route.path, { floor: 1 }).map(([a, b]) => `${a.id}-${b.id}`)).toEqual(['W2-W3', 'W3-S1']);
  expect(stepSegments(steps[2], route.path, { floor: 1 })).toEqual([]);
  expect(stepSegments(steps[3], route.path, { floor: 3 })).toHaveLength(2);
  expect(stepSegments(null, route.path, { floor: 1 })).toEqual([]);
});
