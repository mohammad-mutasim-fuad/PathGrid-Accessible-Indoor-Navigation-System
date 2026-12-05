import {
  buildBuildingGraph,
  floorDocId,
  validateTopology,
  DEFAULT_TRANSITION_WEIGHTS,
  MAX_FLOOR_NUMBER,
  getNextFloorNumber,
  findLinkedNodes,
  planFloorDeletion,
} from './graphBuilder';

const floor = (floorNumber, nodes, edges = []) => ({
  building_id: 'B',
  floor_number: floorNumber,
  graph_topology: { nodes, edges },
});

describe('floorDocId', () => {
  test('zero-pads the floor number', () => {
    expect(floorDocId('ENG_MAIN', 1)).toBe('ENG_MAIN_FL01');
    expect(floorDocId('ENG_MAIN', 12)).toBe('ENG_MAIN_FL12');
  });

  test('rejects invalid input', () => {
    expect(() => floorDocId('', 1)).toThrow(TypeError);
    expect(() => floorDocId('ENG_MAIN', 1.5)).toThrow(TypeError);
  });
});

describe('validateTopology', () => {
  test('accepts a well-formed topology', () => {
    const result = validateTopology({
      nodes: [
        { id: 'A', x: 0, y: 0, type: 'room' },
        { id: 'E', x: 5, y: 5, type: 'elevator', transition_id: 'ELEV_1' },
      ],
      edges: [{ source: 'A', target: 'E', weight: 3 }],
    });
    expect(result).toEqual({ valid: true, errors: [] });
  });

  test('reports every problem it finds', () => {
    const { valid, errors } = validateTopology({
      nodes: [
        { id: 'A', x: 0, y: 0, type: 'room' },
        { id: 'A', x: 1, y: 1, type: 'room' },
        { id: 'S', x: 'bad', y: 0, type: 'stairs' },
      ],
      edges: [
        { source: 'A', target: 'MISSING' },
        { source: 'A', target: 'A' },
        { source: 'A', target: 'S', weight: -1 },
      ],
    });
    expect(valid).toBe(false);
    expect(errors.join('\n')).toMatch(/Duplicate node id "A"/);
    expect(errors.join('\n')).toMatch(/numeric "x" and "y"/);
    expect(errors.join('\n')).toMatch(/needs a "transition_id"/);
    expect(errors.join('\n')).toMatch(/unknown target "MISSING"/);
    expect(errors.join('\n')).toMatch(/self-loop/);
    expect(errors.join('\n')).toMatch(/non-negative/);
  });

  test('rejects missing arrays', () => {
    expect(validateTopology(null).valid).toBe(false);
    expect(validateTopology({ nodes: [] }).valid).toBe(false);
  });
});

describe('buildBuildingGraph', () => {
  const elevator = (id, accessible = true) => ({
    id, x: 0, y: 0, type: 'elevator', transition_id: 'ELEV', is_accessible: accessible,
  });
  const stairs = (id) => ({ id, x: 9, y: 9, type: 'stairs', transition_id: 'ST', is_accessible: false });

  test('tags nodes with their floor and links consecutive floors', () => {
    const graph = buildBuildingGraph([
      floor(2, [elevator('E2'), stairs('S2')]),
      floor(1, [elevator('E1'), stairs('S1')]),
      floor(3, [elevator('E3')]),
    ]);

    expect(graph.nodes.map((n) => [n.id, n.floor])).toEqual([
      ['E1', 1], ['S1', 1], ['E2', 2], ['S2', 2], ['E3', 3],
    ]);
    expect(graph.edges).toEqual(expect.arrayContaining([
      expect.objectContaining({
        source: 'E1', target: 'E2', type: 'elevator', is_accessible: true,
        weight: DEFAULT_TRANSITION_WEIGHTS.elevator,
      }),
      expect.objectContaining({ source: 'E2', target: 'E3', type: 'elevator' }),
      expect.objectContaining({
        source: 'S1', target: 'S2', type: 'stairs', is_accessible: false,
        weight: DEFAULT_TRANSITION_WEIGHTS.stairs,
      }),
    ]));
    expect(graph.edges).toHaveLength(3);
  });

  test('scales weight by floors skipped and honours custom weights', () => {
    const graph = buildBuildingGraph(
      [floor(1, [elevator('E1')]), floor(4, [elevator('E4')])],
      { elevator: 7 },
    );
    expect(graph.edges[0].weight).toBe(21);
  });

  test('an inaccessible elevator node produces an inaccessible vertical edge', () => {
    const graph = buildBuildingGraph([floor(1, [elevator('E1')]), floor(2, [elevator('E2', false)])]);
    expect(graph.edges[0].is_accessible).toBe(false);
  });

  test('rejects node ids repeated across floors', () => {
    expect(() => buildBuildingGraph([
      floor(1, [{ id: 'X', x: 0, y: 0, type: 'room' }]),
      floor(2, [{ id: 'X', x: 0, y: 0, type: 'room' }]),
    ])).toThrow(/unique per building/);
  });

  test('does not mutate the input documents', () => {
    const docs = [floor(1, [elevator('E1')]), floor(2, [elevator('E2')])];
    const snapshot = JSON.stringify(docs);
    buildBuildingGraph(docs);
    expect(JSON.stringify(docs)).toBe(snapshot);
  });
});

describe('getNextFloorNumber', () => {
  test('is one above the highest existing floor', () => {
    expect(getNextFloorNumber([1, 2, 3])).toBe(4);
    expect(getNextFloorNumber([3, 1])).toBe(4);
    expect(getNextFloorNumber([0])).toBe(1);
    expect(getNextFloorNumber([1, 5])).toBe(6);
  });

  test('starts at 1 for a building without floors', () => {
    expect(getNextFloorNumber([])).toBe(1);
    expect(getNextFloorNumber(undefined)).toBe(1);
    expect(getNextFloorNumber([null, NaN])).toBe(1);
  });

  test('refuses to exceed the limit enforced by firestore.rules', () => {
    expect(getNextFloorNumber([MAX_FLOOR_NUMBER - 1])).toBe(MAX_FLOOR_NUMBER);
    expect(() => getNextFloorNumber([MAX_FLOOR_NUMBER])).toThrow(RangeError);
  });
});

describe('cross-floor links only join same-type vertical nodes', () => {
  const vnode = (id, type, transitionId) => ({
    id, x: 0, y: 0, type, transition_id: transitionId, is_accessible: type !== 'stairs',
  });

  test('regression: an elevator and a staircase sharing a transition_id are NOT linked', () => {
    const graph = buildBuildingGraph([
      floor(1, [vnode('E1', 'elevator', 'SHAFT')]),
      floor(2, [vnode('S2', 'stairs', 'SHAFT')]),
    ]);
    expect(graph.edges).toEqual([]);
  });

  test('regression: non-vertical nodes with a stray transition_id are ignored', () => {
    const graph = buildBuildingGraph([
      floor(1, [vnode('R1', 'room', 'X')]),
      floor(2, [vnode('R2', 'room', 'X')]),
    ]);
    expect(graph.edges).toEqual([]);
  });

  test('same id and type link; a different-type namesake in between is skipped', () => {
    const graph = buildBuildingGraph([
      floor(1, [vnode('E1', 'elevator', 'A')]),
      floor(2, [vnode('S2', 'stairs', 'A')]),
      floor(3, [vnode('E3', 'elevator', 'A')]),
    ]);
    expect(graph.edges).toEqual([
      expect.objectContaining({
        source: 'E1', target: 'E3', type: 'elevator', is_accessible: true, weight: 20,
      }),
    ]);
  });
});

describe('findLinkedNodes', () => {
  const floors = [
    floor(1, [{ id: 'S1', type: 'stairs', transition_id: 'ST' }, { id: 'E1', type: 'elevator', transition_id: 'ST' }]),
    floor(2, [{ id: 'S2', type: 'stairs', transition_id: 'ST' }]),
    floor(3, [{ id: 'S3', type: 'stairs', transition_id: 'ST' }, { id: 'S3b', type: 'stairs', transition_id: 'OTHER' }]),
  ];

  test('lists same-type nodes with the same id on other floors, by floor', () => {
    expect(findLinkedNodes(floors, 1, floors[0].graph_topology.nodes[0]).map((e) => [e.floor, e.node.id]))
      .toEqual([[2, 'S2'], [3, 'S3']]);
  });

  test('ignores other types and nodes without an id', () => {
    expect(findLinkedNodes(floors, 1, floors[0].graph_topology.nodes[1])).toEqual([]);
    expect(findLinkedNodes(floors, 1, { id: 'X', type: 'stairs' })).toEqual([]);
    expect(findLinkedNodes(floors, 1, { id: 'R', type: 'room', transition_id: 'ST' })).toEqual([]);
  });
});

describe('planFloorDeletion', () => {
  test('deleting the top floor lowers total_floors and keeps the default', () => {
    expect(planFloorDeletion({ floorNumbers: [1, 2, 3], floorNumber: 3, building: { default_floor: 1 } })).toEqual({
      remainingFloors: [1, 2], buildingChanges: { total_floors: 2 }, nextActiveFloor: 2,
    });
  });

  test('deleting a middle floor keeps total_floors as the highest remaining floor', () => {
    expect(planFloorDeletion({ floorNumbers: [1, 2, 3], floorNumber: 2, building: { default_floor: 1 } })).toEqual({
      remainingFloors: [1, 3], buildingChanges: { total_floors: 3 }, nextActiveFloor: 1,
    });
  });

  test('deleting the default floor moves default_floor to the lowest remaining floor', () => {
    expect(planFloorDeletion({ floorNumbers: [3, 1, 2], floorNumber: 1, building: { default_floor: 1 } })).toEqual({
      remainingFloors: [2, 3], buildingChanges: { total_floors: 3, default_floor: 2 }, nextActiveFloor: 2,
    });
  });

  test('a missing or invalid default_floor is repaired', () => {
    expect(planFloorDeletion({ floorNumbers: [1, 2], floorNumber: 2, building: {} }).buildingChanges)
      .toEqual({ total_floors: 1, default_floor: 1 });
    expect(planFloorDeletion({ floorNumbers: [1, 2, 3], floorNumber: 3, building: { default_floor: 9 } }).buildingChanges)
      .toEqual({ total_floors: 2, default_floor: 1 });
  });

  test('refuses to delete the last floor or a floor that does not exist', () => {
    expect(() => planFloorDeletion({ floorNumbers: [1], floorNumber: 1, building: {} }))
      .toThrow(/must keep at least one floor/);
    expect(() => planFloorDeletion({ floorNumbers: [1, 2], floorNumber: 5, building: {} }))
      .toThrow(/Floor 5 does not exist/);
  });
});
