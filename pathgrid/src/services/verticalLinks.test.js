import { suggestVerticalLinks, unlinkedVerticalNodes } from './verticalLinks';

const v = (id, type, x, y, transitionId, name = id) => ({
  id, type, x, y, transition_id: transitionId, name,
});
const floor = (n, nodes) => ({ floor_number: n, graph_topology: { nodes, edges: [] } });

test('suggests the same-type node within the distance on each other floor', () => {
  const floors = [
    floor(1, [v('S1', 'stairs', 100, 100, 'STAIRS_1'), v('E1', 'elevator', 105, 100, 'ELEV_1')]),
    floor(3, [v('S3', 'stairs', 110, 95, 'STAIRS_9')]),
  ];
  const topology = { nodes: [v('S2', 'stairs', 102, 101, 'STAIRS_7', 'Staircase A')], edges: [] };
  const [suggestion, ...rest] = suggestVerticalLinks({
    floors, floorNumber: 2, topology, unitsPerMeter: 10, maxMeters: 3,
  });
  expect(rest).toEqual([]);
  expect(suggestion.node.id).toBe('S2');
  // Elevators are never suggested for stairs.
  expect(suggestion.targets.map((t) => [t.floor, t.node.id, t.distanceMeters])).toEqual([[1, 'S1', 0.2], [3, 'S3', 1]]);
  expect(suggestion.error).toBeNull();
});

test('merging shafts gives every member one canonical id (the larger shaft wins)', () => {
  const floors = [
    floor(1, [v('S1', 'stairs', 0, 0, 'STAIRS_A')]),
    floor(3, [v('S3', 'stairs', 0, 0, 'STAIRS_B')]),
    floor(4, [v('S4', 'stairs', 900, 900, 'STAIRS_B')]), // far away, but already in shaft B
  ];
  const topology = { nodes: [v('S2', 'stairs', 5, 5, 'STAIRS_NEW')], edges: [] };
  const [suggestion] = suggestVerticalLinks({
    floors, floorNumber: 2, topology, unitsPerMeter: 10,
  });
  expect(suggestion.nodeChanges).toEqual({ transition_id: 'STAIRS_B' });
  // Floor 1 joins shaft B; floors 3 and 4 already use it.
  expect(suggestion.linkedUpdates).toEqual([{ floorNumber: 1, nodeId: 'S1', changes: { transition_id: 'STAIRS_B' } }]);
});

test('floors already linked to the node are not suggested again', () => {
  const floors = [floor(1, [v('S1', 'stairs', 0, 0, 'STAIRS_1')])];
  const topology = { nodes: [v('S2', 'stairs', 0, 0, 'STAIRS_1')], edges: [] };
  expect(suggestVerticalLinks({ floors, floorNumber: 2, topology })).toEqual([]);
  expect(unlinkedVerticalNodes({ floors, floorNumber: 2, topology })).toEqual([]);
});

test('nothing is suggested beyond the distance limit, and the limit is in metres', () => {
  const floors = [floor(1, [v('S1', 'stairs', 0, 0, 'STAIRS_1')])];
  const topology = { nodes: [v('S2', 'stairs', 40, 0, 'STAIRS_2')], edges: [] };
  expect(suggestVerticalLinks({
    floors, floorNumber: 2, topology, unitsPerMeter: 10, maxMeters: 3,
  })).toEqual([]);
  expect(suggestVerticalLinks({
    floors, floorNumber: 2, topology, unitsPerMeter: 10, maxMeters: 5,
  })).toHaveLength(1);
  expect(unlinkedVerticalNodes({ floors, floorNumber: 2, topology }).map((n) => n.id)).toEqual(['S2']);
});

test('each candidate is matched once, to the closest node', () => {
  const floors = [floor(1, [v('S1', 'stairs', 0, 0, 'STAIRS_1')])];
  const topology = {
    nodes: [v('NEAR', 'stairs', 1, 0, 'STAIRS_2'), v('FAR', 'stairs', 20, 0, 'STAIRS_3')],
    edges: [],
  };
  const suggestions = suggestVerticalLinks({ floors, floorNumber: 2, topology });
  expect(suggestions.map((s) => s.node.id)).toEqual(['NEAR']);
});

test('a merge that would put two nodes of one floor in a shaft is refused with a reason', () => {
  const floors = [floor(1, [v('S1', 'stairs', 0, 0, 'STAIRS_B')])];
  // On this floor, S2b is already in shaft B; linking S2 to S1 would add a second floor-2 member.
  const topology = {
    nodes: [v('S2', 'stairs', 2, 0, 'STAIRS_A', 'West stairs'), v('S2b', 'stairs', 800, 0, 'STAIRS_B', 'East stairs')],
    edges: [],
  };
  const [suggestion] = suggestVerticalLinks({ floors, floorNumber: 2, topology });
  expect(suggestion.error).toMatch(/Floor 2 would have two staircases in this shaft \((West stairs and East stairs|East stairs and West stairs)\)/);
  expect(suggestion.linkedUpdates).toEqual([]);
});
