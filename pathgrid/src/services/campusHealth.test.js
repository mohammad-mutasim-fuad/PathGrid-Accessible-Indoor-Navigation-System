import { checkCampusHealth } from './campusHealth';
import {
  CAMPUS, ENGINEERING, LIBRARY, SITE_CAMPUS,
} from '../test-utils/campusFixtures';

const buildings = [ENGINEERING, LIBRARY];
const kinds = (result) => result.issues.map((i) => `${i.severity}:${i.kind}`);

test('a well-connected campus is healthy (direct link or outdoor paths)', () => {
  expect(checkCampusHealth({ campus: CAMPUS, buildings }).issues).toEqual([]);
  expect(checkCampusHealth({ campus: SITE_CAMPUS, buildings }).issues).toEqual([]);
});

test('a building nobody can walk to is an error, reported once', () => {
  const campus = { ...CAMPUS, connections: [] };
  const result = checkCampusHealth({ campus, buildings });
  expect(kinds(result)).toEqual(['error:unreachable-building']);
  expect(result.issues[0].title).toBe('Library cannot be reached from the rest of the campus');
  expect(result.counts).toEqual({ error: 1, warning: 0, info: 0 });
});

test('a closed connection is reported, and what it cuts off', () => {
  const campus = { ...CAMPUS, connections: [{ ...CAMPUS.connections[0], out_of_service: true }] };
  expect(kinds(checkCampusHealth({ campus, buildings }))).toEqual(['error:unreachable-building', 'info:closed-connection']);
});

test('reachable only with steps is a warning', () => {
  const campus = { ...CAMPUS, connections: [{ ...CAMPUS.connections[0], is_accessible: false }] };
  const result = checkCampusHealth({ campus, buildings });
  expect(kinds(result)).toEqual(['warning:no-step-free-building']);
  expect(result.issues[0].title).toMatch(/^No step-free route between (Engineering Complex|Library) and the rest of the campus$/);
});

test('campus map problems: doors to deleted entrances, loose points, separate pieces', () => {
  const site = SITE_CAMPUS.site_topology;
  const campus = {
    ...SITE_CAMPUS,
    site_topology: {
      nodes: [
        ...site.nodes.map((node) => (node.id === 'D_LIB' ? { ...node, node_id: 'GONE' } : node)),
        { id: 'LOOSE', name: 'Bench', type: 'corridor', x: 900, y: 700 },
        { id: 'Q1', name: 'Q1', type: 'corridor', x: 800, y: 100 }, { id: 'Q2', name: 'Q2', type: 'corridor', x: 850, y: 100 },
      ],
      edges: [...site.edges, { source: 'Q1', target: 'Q2', weight: 5, type: 'corridor' }],
    },
  };
  const result = checkCampusHealth({ campus, buildings });
  expect(kinds(result)).toEqual(['error:unreachable-building', 'warning:site-door', 'warning:site-loose-point', 'warning:site-pieces']);
  expect(result.issues.find((i) => i.kind === 'site-door').title).toBe('"Library door" points at "GONE", which no longer exists in Library.');
  expect(result.issues.find((i) => i.kind === 'site-pieces').title).toBe('The campus map’s paths are in 2 separate pieces');
});

test('one building alone: nothing to connect', () => {
  expect(checkCampusHealth({ campus: { ...CAMPUS, building_ids: ['ENG_MAIN'], connections: [] }, buildings: [ENGINEERING] }).issues).toEqual([]);
});
