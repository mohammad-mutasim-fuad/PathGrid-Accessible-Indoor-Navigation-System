import {
  applyEdgeOutOfService,
  applyElevatorOutOfService,
  applyLinkedNodeUpdates,
  planVerticalLink,
  planVerticalUnlink,
  computeEdgeWeight,
  computeUnitsPerMeter,
  rescaleTopology,
  createNode,
  editorReducer,
  initEditorState,
  isTopologyChanged,
  nextNodeId,
  nextTransitionId,
  typeChangeDefaults,
  validateFloorForBuilding,
} from './topologyEditor';
import { buildScanDraft, corridorNodeIds } from './scanDraft';
import mockMapData from '../data/mockMapData.json';

const node = (id, x, y, extra = {}) => ({
  id, name: id, x, y, type: 'corridor', is_accessible: true, ...extra,
});

const baseTopology = () => ({
  nodes: [node('A', 0, 0), node('B', 100, 0), node('C', 100, 50)],
  edges: [{ source: 'A', target: 'B', weight: 10, type: 'corridor', is_accessible: true }],
});

const run = (actions, topology = baseTopology()) =>
  actions.reduce((state, action) => editorReducer(state, action), initEditorState(topology));

describe('id and weight helpers', () => {
  test('nextNodeId picks the first free id for the floor and type', () => {
    expect(nextNodeId(2, 'room', new Set())).toBe('F2_ROOM_1');
    expect(nextNodeId(2, 'room', new Set(['F2_ROOM_1', 'F2_ROOM_2']))).toBe('F2_ROOM_3');
    expect(nextNodeId(1, 'elevator', new Set())).toBe('F1_ELEV_1');
  });

  test('nextTransitionId uses ELEV_/STAIRS_ prefixes', () => {
    expect(nextTransitionId('elevator', new Set(['ELEV_1']))).toBe('ELEV_2');
    expect(nextTransitionId('stairs', new Set(['ELEV_1']))).toBe('STAIRS_1');
  });

  test('computeEdgeWeight converts map units to metres', () => {
    expect(computeEdgeWeight({ x: 0, y: 0 }, { x: 30, y: 40 }, 10)).toBe(5);
    expect(computeEdgeWeight({ x: 0, y: 0 }, { x: 33, y: 0 }, 10)).toBe(3.3);
    expect(computeEdgeWeight({ x: 0, y: 0 }, { x: 50, y: 0 }, 0)).toBe(5);
  });
});

describe('createNode / typeChangeDefaults', () => {
  test('stairs are inaccessible and get a transition id', () => {
    expect(createNode({ id: 'S', type: 'stairs', x: 1.4, y: 2.6, transitionId: 'STAIRS_9' })).toEqual({
      id: 'S', name: 'New staircase', x: 1, y: 3, type: 'stairs', is_accessible: false, transition_id: 'STAIRS_9',
    });
  });

  test('elevators start in service', () => {
    expect(createNode({ id: 'E', type: 'elevator', x: 0, y: 0, transitionId: 'ELEV_4' })).toMatchObject({
      type: 'elevator', is_accessible: true, transition_id: 'ELEV_4', out_of_service: false,
    });
  });

  test('changing away from a transition type clears its fields', () => {
    const changes = typeChangeDefaults({ type: 'stairs', transition_id: 'STAIRS_1', is_accessible: false }, 'room');
    expect(changes).toEqual({
      type: 'room', transition_id: undefined, out_of_service: undefined, is_accessible: true,
    });
  });

  test('an existing elevator keeps its transition id', () => {
    const changes = typeChangeDefaults({ type: 'elevator', transition_id: 'ELEV_1' }, 'elevator', { transitionId: 'ELEV_7' });
    expect(changes.transition_id).toBe('ELEV_1');
  });
});

describe('editorReducer', () => {
  test('addNode appends and records history', () => {
    const state = run([{ type: 'addNode', node: node('D', 5, 5) }]);
    expect(state.topology.nodes.map((n) => n.id)).toEqual(['A', 'B', 'C', 'D']);
    expect(state.past).toHaveLength(1);
  });

  test('addNode ignores duplicate ids without touching history', () => {
    const initial = initEditorState(baseTopology());
    expect(editorReducer(initial, { type: 'addNode', node: node('A', 9, 9) })).toBe(initial);
  });

  test('addEdge computes weight and refuses self-loops and duplicates', () => {
    const state = run([
      { type: 'addEdge', source: 'B', target: 'C', unitsPerMeter: 10 },
      { type: 'addEdge', source: 'C', target: 'B', unitsPerMeter: 10 },
      { type: 'addEdge', source: 'A', target: 'A', unitsPerMeter: 10 },
    ]);
    expect(state.topology.edges).toHaveLength(2);
    expect(state.topology.edges[1]).toEqual({
      source: 'B', target: 'C', weight: 5, type: 'corridor', is_accessible: true,
    });
    expect(state.past).toHaveLength(1);
  });

  test('edges touching stairs default to inaccessible stairs edges', () => {
    const topology = baseTopology();
    topology.nodes.push(node('S', 0, 50, { type: 'stairs', is_accessible: false, transition_id: 'STAIRS_1' }));
    const state = run([{ type: 'addEdge', source: 'A', target: 'S', unitsPerMeter: 10 }], topology);
    expect(state.topology.edges[1]).toMatchObject({ type: 'stairs', is_accessible: false });
  });

  test('moving a node re-weights its connected edges only', () => {
    const state = run([
      { type: 'addEdge', source: 'B', target: 'C', unitsPerMeter: 10 },
      {
        type: 'updateNode', id: 'B', changes: { x: 0, y: 30 }, unitsPerMeter: 10,
      },
    ]);
    const weights = Object.fromEntries(state.topology.edges.map((e) => [`${e.source}${e.target}`, e.weight]));
    expect(weights).toEqual({ AB: 3, BC: 10.2 });
  });

  test('updateNode removes keys set to undefined and keeps the id', () => {
    const topology = baseTopology();
    topology.nodes[0] = node('A', 0, 0, { type: 'elevator', transition_id: 'ELEV_1', out_of_service: true });
    const state = run([{
      type: 'updateNode', id: 'A', changes: { id: 'HACK', type: 'room', transition_id: undefined, out_of_service: undefined },
    }], topology);
    expect(state.topology.nodes[0]).toEqual({
      id: 'A', name: 'A', x: 0, y: 0, type: 'room', is_accessible: true,
    });
  });

  test('deleteNode cascades to its edges', () => {
    const state = run([{ type: 'deleteNode', id: 'B' }]);
    expect(state.topology.nodes.map((n) => n.id)).toEqual(['A', 'C']);
    expect(state.topology.edges).toEqual([]);
  });

  test('updateEdge and deleteEdge match either direction', () => {
    const updated = run([{
      type: 'updateEdge', source: 'B', target: 'A', changes: { out_of_service: true, source: 'X' },
    }]);
    expect(updated.topology.edges[0]).toMatchObject({ source: 'A', target: 'B', out_of_service: true });
    expect(run([{ type: 'deleteEdge', source: 'B', target: 'A' }]).topology.edges).toEqual([]);
  });

  test('undo and redo walk the history; a new edit clears redo', () => {
    let state = run([{ type: 'addNode', node: node('D', 5, 5) }, { type: 'deleteNode', id: 'A' }]);
    state = editorReducer(state, { type: 'undo' });
    expect(state.topology.nodes.map((n) => n.id)).toEqual(['A', 'B', 'C', 'D']);
    state = editorReducer(state, { type: 'redo' });
    expect(state.topology.nodes.map((n) => n.id)).toEqual(['B', 'C', 'D']);
    state = editorReducer(state, { type: 'undo' });
    state = editorReducer(state, { type: 'addNode', node: node('E', 1, 1) });
    expect(state.future).toEqual([]);
    expect(editorReducer(initEditorState(baseTopology()), { type: 'undo' }).past).toEqual([]);
  });

  test('reset replaces the topology and clears history', () => {
    const state = editorReducer(run([{ type: 'deleteNode', id: 'A' }]), { type: 'reset', topology: baseTopology() });
    expect(state).toEqual(initEditorState(baseTopology()));
  });

  test('never mutates the previous topology', () => {
    const initial = initEditorState(baseTopology());
    const snapshot = JSON.stringify(initial);
    run([{ type: 'deleteNode', id: 'A' }, { type: 'addEdge', source: 'B', target: 'C' }], initial.topology);
    expect(JSON.stringify(initial)).toBe(snapshot);
    expect(isTopologyChanged(initial.topology, baseTopology())).toBe(false);
  });
});

describe('out-of-service helpers', () => {
  test('applyElevatorOutOfService updates every floor sharing the transition id', () => {
    const { floors, updated } = applyElevatorOutOfService(mockMapData.floors, 'ELEV_1', true);
    expect(updated).toBe(3);
    floors.forEach((floor) => {
      expect(floor.graph_topology.nodes.find((n) => n.transition_id === 'ELEV_1').out_of_service).toBe(true);
    });
    expect(mockMapData.floors[0].graph_topology.nodes.find((n) => n.id === 'F1_ELEV_1').out_of_service).toBe(false);
  });

  test('applyElevatorOutOfService reports zero matches for unknown keys', () => {
    expect(applyElevatorOutOfService(mockMapData.floors, 'NOPE', true).updated).toBe(0);
  });

  test('applyEdgeOutOfService matches either direction and throws for unknown edges', () => {
    const result = applyEdgeOutOfService(baseTopology(), 'B', 'A', true);
    expect(result.edges[0].out_of_service).toBe(true);
    expect(() => applyEdgeOutOfService(baseTopology(), 'A', 'C', true)).toThrow(/No edge/);
  });
});

describe('validateFloorForBuilding', () => {
  const floors = mockMapData.floors;
  const floor1 = floors[0].graph_topology;

  test('the mock floors are valid', () => {
    expect(validateFloorForBuilding(floors, 1, floor1)).toEqual([]);
  });

  test('rejects ids already used on another floor', () => {
    const topology = { ...floor1, nodes: [...floor1.nodes, node('F2_HALL_1', 5, 5)] };
    expect(validateFloorForBuilding(floors, 1, topology)).toEqual([
      'Node id "F2_HALL_1" is already used on another floor.',
    ]);
  });

  test('rejects a transition id used twice on one floor', () => {
    const topology = {
      ...floor1,
      nodes: [...floor1.nodes, node('F1_ELEV_9', 5, 5, { type: 'elevator', transition_id: 'ELEV_1' })],
    };
    expect(validateFloorForBuilding(floors, 1, topology)[0]).toMatch(/Transition id "ELEV_1" is used by 2 nodes/);
  });

  test('passes through single-floor validation errors', () => {
    expect(validateFloorForBuilding(floors, 1, { nodes: [{ id: 'X' }], edges: [] })[0]).toMatch(/numeric/);
  });
});

describe('cross-floor link planning', () => {
  const stairs = (id, transitionId) => ({
    id, name: id, x: 0, y: 0, type: 'stairs', is_accessible: false, transition_id: transitionId,
  });
  const elevator = (id, transitionId) => ({
    id, name: id, x: 0, y: 0, type: 'elevator', is_accessible: true, transition_id: transitionId,
  });
  const floorDoc = (number, nodes) => ({ floor_number: number, graph_topology: { nodes, edges: [] } });

  const floors = [
    floorDoc(1, [stairs('S1', 'STAIRS_1'), elevator('E1', 'ELEV_1')]),
    floorDoc(2, [stairs('S2', 'STAIRS_2'), stairs('S2b', undefined), elevator('E2', 'ELEV_2')]),
  ];
  const taken = new Set(['STAIRS_1', 'STAIRS_2', 'ELEV_1', 'ELEV_2']);
  const [S1, E1] = floors[0].graph_topology.nodes;
  const [S2, S2b, E2] = floors[1].graph_topology.nodes;
  const plan = (node, floorNumber, target, topology = floors[0].graph_topology) => planVerticalLink({
    floors, floorNumber: 1, topology, node, target: { floor: floorNumber, node: target }, takenTransitionIds: taken,
  });

  test('linking to a node that has an id adopts that id (current floor only)', () => {
    expect(plan(S1, 2, S2)).toEqual({ nodeChanges: { transition_id: 'STAIRS_2' }, linkedUpdate: null, error: null });
  });

  test('linking to a node without an id queues an update for the other floor', () => {
    expect(plan(S1, 2, S2b)).toEqual({
      nodeChanges: null,
      linkedUpdate: { floorNumber: 2, nodeId: 'S2b', changes: { transition_id: 'STAIRS_1' } },
      error: null,
    });
  });

  test('a node without an id gets a fresh one shared with the target', () => {
    expect(plan(stairs('S1x', undefined), 2, S2b)).toEqual({
      nodeChanges: { transition_id: 'STAIRS_3' },
      linkedUpdate: { floorNumber: 2, nodeId: 'S2b', changes: { transition_id: 'STAIRS_3' } },
      error: null,
    });
  });

  test('stairs cannot link to elevators, to the same floor, or from other node types', () => {
    expect(plan(S1, 2, E2).error).toMatch(/staircase can only link to another staircase/);
    expect(plan(E1, 2, S2).error).toMatch(/elevator can only link to another elevator/);
    expect(plan(S1, 1, S1).error).toMatch(/another floor/);
    expect(plan({ id: 'R', type: 'room' }, 2, S2).error).toMatch(/Only stairs and elevators/);
  });

  test('refuses to put two nodes of one floor into the same shaft', () => {
    const topology = { nodes: [stairs('S1', 'STAIRS_1'), stairs('S1b', 'STAIRS_2')], edges: [] };
    expect(plan(topology.nodes[0], 2, S2, topology).error)
      .toMatch(/"S1b" on this floor is already part of that staircase/);
  });

  test('unlinking assigns a fresh, unused id', () => {
    expect(planVerticalUnlink({ node: E1, takenTransitionIds: taken })).toEqual({ transition_id: 'ELEV_3' });
  });

  test('applyLinkedNodeUpdates patches only the targeted nodes', () => {
    const result = applyLinkedNodeUpdates(floors, [{ floorNumber: 2, nodeId: 'S2b', changes: { transition_id: 'STAIRS_1' } }]);
    expect(result[0]).toBe(floors[0]);
    expect(result[1].graph_topology.nodes[1].transition_id).toBe('STAIRS_1');
    expect(S2b.transition_id).toBeUndefined();
    expect(applyLinkedNodeUpdates(floors, [])).toBe(floors);
  });

  test('validation rejects an elevator and a staircase sharing an id across floors', () => {
    const others = [floorDoc(2, [stairs('S2', 'SHAFT')])];
    const topology = { nodes: [elevator('E1', 'SHAFT')], edges: [] };
    expect(validateFloorForBuilding(others, 1, topology).join('\n'))
      .toMatch(/Elevators and stairs cannot share an id/);
  });
});

describe('scale calibration', () => {
  test('computeUnitsPerMeter turns a measured line into map units per metre', () => {
    expect(computeUnitsPerMeter(412, 12)).toBe(34.333);
    expect(computeUnitsPerMeter(100, 10)).toBe(10);
  });

  test('computeUnitsPerMeter rejects unusable measurements', () => {
    expect(() => computeUnitsPerMeter(0, 5)).toThrow(/two different points/);
    expect(() => computeUnitsPerMeter(100, 0)).toThrow(/real length/);
    expect(() => computeUnitsPerMeter(100, Number.NaN)).toThrow(/real length/);
    expect(() => computeUnitsPerMeter(1, 1000)).toThrow(/outside the supported range/);
    expect(() => computeUnitsPerMeter(100000, 1)).toThrow(/outside the supported range/);
  });

  const topology = {
    nodes: [
      { id: 'A', x: 0, y: 0, type: 'corridor' },
      { id: 'B', x: 300, y: 400, type: 'corridor' },
      { id: 'C', x: 300, y: 0, type: 'room' },
    ],
    edges: [
      { source: 'A', target: 'B', type: 'corridor', weight: 50 }, // auto at 10 u/m (500 units)
      { source: 'A', target: 'C', type: 'corridor', weight: 99 }, // typed in by hand
      { source: 'B', target: 'C', type: 'corridor' }, // no weight yet
      { source: 'A', target: 'GONE', type: 'corridor', weight: 3 },
    ],
  };

  test('rescaleTopology recomputes auto distances and keeps hand-entered ones', () => {
    const result = rescaleTopology(topology, 10, 20);
    expect(result.topology.edges.map((e) => e.weight)).toEqual([25, 99, 20, 3]);
    expect(result).toMatchObject({ rescaled: 2, kept: 1 });
    expect(result.topology.nodes).toBe(topology.nodes);
    // Input is not mutated.
    expect(topology.edges[0].weight).toBe(50);
  });

  test('rescaleTopology tolerates rounding and empty floors', () => {
    const rounded = { nodes: topology.nodes, edges: [{ source: 'A', target: 'B', weight: 50.1 }] };
    expect(rescaleTopology(rounded, 10, 5).topology.edges[0].weight).toBe(100);
    expect(rescaleTopology(undefined, 10, 5)).toEqual({ topology: { nodes: [], edges: [] }, rescaled: 0, kept: 0 });
    // Same scale: only the edge that had no weight yet gets one.
    const same = rescaleTopology(topology, 10, 10);
    expect(same.rescaled).toBe(1);
    expect(same.topology.edges.map((e) => e.weight)).toEqual([50, 99, 40, 3]);
  });
});

describe('scan drafts', () => {
  const walkways = {
    nodes: [{ x: 0, y: 0 }, { x: 300, y: 400 }, { x: 600, y: 400 }],
    edges: [[0, 1], [1, 2], [2, 1], [1, 1], [0, 9]],
  };

  test('buildScanDraft creates corridor nodes with free ids and weighted edges', () => {
    const draft = buildScanDraft({
      scan: { walkways }, floorNumber: 2, takenIds: new Set(['F2_HALL_1']), unitsPerMeter: 10,
    });
    expect(draft.nodes.map((n) => [n.id, n.type, n.x, n.y])).toEqual([
      ['F2_HALL_2', 'corridor', 0, 0], ['F2_HALL_3', 'corridor', 300, 400], ['F2_HALL_4', 'corridor', 600, 400],
    ]);
    expect(draft.nodes[0].name).toBe('Walkway point');
    expect(draft.edges).toEqual([
      { source: 'F2_HALL_2', target: 'F2_HALL_3', weight: 50, type: 'corridor', is_accessible: true },
      { source: 'F2_HALL_3', target: 'F2_HALL_4', weight: 30, type: 'corridor', is_accessible: true },
    ]);
  });

  test('buildScanDraft tolerates an empty scan', () => {
    expect(buildScanDraft({ scan: {}, floorNumber: 1 })).toMatchObject({ nodes: [], edges: [], removeEdges: [] });
  });

  test('applyDraft adds a whole scan as one undo step', () => {
    const start = initEditorState({ nodes: [node('R1', 0, 0, { type: 'room' })], edges: [] });
    const draft = buildScanDraft({ scan: { walkways }, floorNumber: 1, takenIds: new Set(['R1']) });
    const next = editorReducer(start, { type: 'applyDraft', ...draft });
    expect(next.topology.nodes).toHaveLength(4);
    expect(next.topology.edges).toHaveLength(2);
    expect(editorReducer(next, { type: 'undo' }).topology).toEqual(start.topology);
  });

  test('applyDraft can replace existing corridor nodes and their edges', () => {
    const topology = {
      nodes: [node('R1', 0, 0, { type: 'room' }), node('H1', 10, 0), node('H2', 20, 0)],
      edges: [{ source: 'R1', target: 'H1', weight: 1 }, { source: 'H1', target: 'H2', weight: 1 }],
    };
    expect(corridorNodeIds(topology)).toEqual(['H1', 'H2']);
    const draft = buildScanDraft({ scan: { walkways }, floorNumber: 1, takenIds: new Set(['R1']) });
    const next = editorReducer(initEditorState(topology), {
      type: 'applyDraft', ...draft, removeNodeIds: corridorNodeIds(topology),
    });
    expect(next.topology.nodes.map((n) => n.id)).toEqual(['R1', 'F1_HALL_1', 'F1_HALL_2', 'F1_HALL_3']);
    expect(next.topology.edges.every((e) => e.source !== 'H1' && e.target !== 'H1')).toBe(true);
  });

  test('applyDraft skips clashing ids, dangling and duplicate edges, and no-ops', () => {
    const start = initEditorState({ nodes: [node('A', 0, 0), node('B', 5, 0)], edges: [{ source: 'A', target: 'B' }] });
    const next = editorReducer(start, {
      type: 'applyDraft',
      nodes: [node('A', 99, 99), node('C', 9, 0)],
      edges: [{ source: 'B', target: 'A' }, { source: 'C', target: 'Z' }, { source: 'B', target: 'C' }],
    });
    expect(next.topology.nodes.find((n) => n.id === 'A').x).toBe(0);
    expect(next.topology.edges).toEqual([{ source: 'A', target: 'B' }, { source: 'B', target: 'C' }]);
    expect(editorReducer(start, { type: 'applyDraft', nodes: [], edges: [] })).toBe(start);
  });
});

describe('hand-entered distances', () => {
  const start = () => initEditorState({
    nodes: [node('A', 0, 0), node('B', 100, 0), node('C', 0, 100)],
    edges: [
      { source: 'A', target: 'B', weight: 10 }, // measured (100 units at 10/m)
      { source: 'A', target: 'C', weight: 42 }, // typed in by hand
    ],
  });

  test('moving a node re-measures measured edges but keeps typed-in distances', () => {
    const moved = editorReducer(start(), {
      type: 'updateNode', id: 'A', changes: { x: 0, y: 50 }, unitsPerMeter: 10,
    });
    const weight = (target) => moved.topology.edges.find((e) => e.target === target).weight;
    expect(weight('B')).toBeCloseTo(11.2, 1);
    expect(weight('C')).toBe(42);
  });
});
