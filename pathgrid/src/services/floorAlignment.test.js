import {
  alignedPoint, alignmentOf, describeAlignment, normalizeAlignment, referenceFloorFor, suggestAlignment,
} from './floorAlignment';
import { suggestVerticalLinks } from './verticalLinks';
import { checkMapHealth } from './mapHealth';
import { buildVersion } from './publishService';
import { buildBuildingGraph } from './graphBuilder';
import { findShortestPath } from './aStarEngine';

const n = (id, type, x, y, extra = {}) => ({
  id, name: id, type, x, y, ...extra,
});
// Floor 1 as drawn; floor 2's plan was cropped differently: everything is 200 left and 50 up.
const floor1 = {
  floor_number: 1,
  graph_topology: {
    nodes: [n('S1', 'stairs', 300, 300), n('E1', 'elevator', 600, 300), n('S1b', 'stairs', 900, 500), n('C1', 'corridor', 450, 300), n('D1', 'entrance', 100, 300)],
    edges: [{ source: 'D1', target: 'S1' }, { source: 'S1', target: 'C1' }, { source: 'C1', target: 'E1' }, { source: 'E1', target: 'S1b' }],
  },
};
const shifted = (dx, dy) => ({
  floor_number: 2,
  graph_topology: {
    nodes: [n('S2', 'stairs', 300 - dx, 300 - dy), n('E2', 'elevator', 600 - dx, 300 - dy), n('S2b', 'stairs', 900 - dx, 500 - dy), n('C2', 'corridor', 450 - dx, 300 - dy)],
    edges: [{ source: 'S2', target: 'C2' }, { source: 'C2', target: 'E2' }, { source: 'E2', target: 'S2b' }],
  },
});

test('offsets: read, validated, applied, described', () => {
  expect(alignmentOf({})).toEqual({ dx: 0, dy: 0 });
  expect(alignmentOf({ alignment: { dx: 5, dy: -2 } })).toEqual({ dx: 5, dy: -2 });
  expect(normalizeAlignment({ dx: 1.234, dy: -9.87 })).toEqual({ dx: 1.2, dy: -9.9 });
  expect(() => normalizeAlignment({ dx: 'x', dy: 0 })).toThrow(RangeError);
  expect(() => normalizeAlignment({ dx: 1e6, dy: 0 })).toThrow(RangeError);
  expect(alignedPoint({ x: 1, y: 2 }, { dx: 10, dy: 20 })).toEqual({ x: 11, y: 22 });
  expect(describeAlignment({ dx: 200, dy: -50 }, 10)).toBe('20 m right and 5 m up');
  expect(describeAlignment({ dx: 0, dy: 0 }, 10)).toBe('no shift');
});

test('the reference is the nearest floor below; the lowest floor anchors the grid', () => {
  const floors = [{ floor_number: 0 }, { floor_number: 1 }, { floor_number: 3 }];
  expect(referenceFloorFor(floors, 3).floor_number).toBe(1);
  expect(referenceFloorFor(floors, 0)).toBeNull();
  expect(referenceFloorFor([{ floor_number: 1 }], 1)).toBeNull();
});

test('matching stairs and lifts finds the shift, ignoring a decoy', () => {
  const floor2 = shifted(200, 50);
  floor2.graph_topology.nodes.push(n('X2', 'stairs', 40, 40)); // an extra staircase only on floor 2
  const s = suggestAlignment({ floors: [floor1, floor2], floorNumber: 2, topology: floor2.graph_topology });
  expect(s).toMatchObject({ alignment: { dx: 200, dy: 50 }, reference: 1, matched: 3, total: 4, method: 'matched' });
});

test('stairs already linked give the shift directly', () => {
  const f1 = { ...floor1, graph_topology: { ...floor1.graph_topology, nodes: floor1.graph_topology.nodes.map((x) => (x.id === 'E1' ? { ...x, transition_id: 'LIFT' } : x)) } };
  const f2 = shifted(-30, 10);
  f2.graph_topology.nodes = f2.graph_topology.nodes.map((x) => (x.id === 'E2' ? { ...x, transition_id: 'LIFT' } : x));
  expect(suggestAlignment({ floors: [f1, f2], floorNumber: 2, topology: f2.graph_topology })).toMatchObject({
    alignment: { dx: -30, dy: 10 }, matched: 1, method: 'linked',
  });
});

test('link suggestions use the alignment: none before, all three after', () => {
  const floor2 = shifted(200, 50);
  expect(suggestVerticalLinks({ floors: [floor1, floor2], floorNumber: 2, topology: floor2.graph_topology })).toEqual([]);
  const aligned = { ...floor2, alignment: { dx: 200, dy: 50 } };
  const links = suggestVerticalLinks({ floors: [floor1, aligned], floorNumber: 2, topology: aligned.graph_topology });
  expect(links.map((l) => `${l.node.id}->${l.targets[0].node.id}`).sort()).toEqual(['E2->E1', 'S2->S1', 'S2b->S1b']);
});

test('map health flags a shifted floor until it is aligned', () => {
  const building = { building_id: 'B', units_per_meter: 10 };
  const floor2 = shifted(200, 50);
  const warning = checkMapHealth({ building, floors: [floor1, floor2] }).issues.find((i) => i.kind === 'misaligned-floor');
  expect(warning).toMatchObject({ severity: 'warning', floor: 2 });
  expect(warning.title).toBe('Floor 2 looks shifted from Floor 1');
  expect(warning.detail).toMatch(/shifted 20 m right and 5 m down/);
  const aligned = { ...floor2, alignment: { dx: 200, dy: 50 } };
  expect(checkMapHealth({ building, floors: [floor1, aligned] }).issues.some((i) => i.kind === 'misaligned-floor')).toBe(false);
});

test('published versions keep the alignment; the route graph carries it', () => {
  const aligned = { ...shifted(200, 50), alignment: { dx: 200, dy: 50 } };
  const { floors } = buildVersion({
    building: { building_id: 'B', building_name: 'B' }, floors: [floor1, aligned], version: 1, publishedAt: 'now',
  });
  expect(floors.map((f) => f.alignment ?? null)).toEqual([null, { dx: 200, dy: 50 }]);
  const graph = buildBuildingGraph([floor1, aligned]);
  expect(graph.nodes.find((x) => x.id === 'S2')).toMatchObject({ align_dx: 200, align_dy: 50 });
  expect(graph.nodes.find((x) => x.id === 'S1')).not.toHaveProperty('align_dx');
  // Routes are unchanged by the alignment (it only sharpens the search's estimate).
  expect(findShortestPath(graph, 'D1', 'S1b').found).toBe(true);
});

test('map health reports only the first wrong floor of a chain', () => {
  const building = { building_id: 'B', units_per_meter: 10 };
  const lift = (id) => n(id, 'elevator', 600, 300, { transition_id: 'LIFT' });
  const stair = (id) => n(id, 'stairs', 300, 300, { transition_id: 'ST' });
  const floor = (number, alignment) => ({
    floor_number: number,
    ...(alignment ? { alignment } : {}),
    graph_topology: { nodes: [lift(`L${number}`), stair(`S${number}`)], edges: [{ source: `L${number}`, target: `S${number}` }] },
  });
  // Floor 2 was shifted by mistake; floor 3 lines up with floor 2's plan.
  const issues = checkMapHealth({ building, floors: [floor(1), floor(2, { dx: 150, dy: 60 }), floor(3)] }).issues
    .filter((i) => i.kind === 'misaligned-floor');
  expect(issues.map((i) => i.floor)).toEqual([2]);
  expect(issues[0].detail).toMatch(/^Its stairs and lifts line up with no shift\./);
});
