import * as dbService from './dbService';
import {
  createDemoAdminRepository,
  describeFirestoreError,
  formatTimestamp,
  getDemoAdminRepository,
  listElevators,
  listFloorEdges,
  liveAdminRepository,
  normalizeBuildingList,
  resetDemoAdminRepository,
  resolveBuildingId,
  summarizeBuilding,
  withTimeout,
} from './adminService';
import mockMapData from '../data/mockMapData.json';
import { buildBuildingGraph } from './graphBuilder';

jest.mock('./dbService', () => {
  const actual = jest.requireActual('./dbService');
  const mocked = jest.createMockFromModule('./dbService');
  // Keep the pure normalizer real; mock everything that touches Firestore.
  return { ...mocked, normalizeBuilding: actual.normalizeBuilding };
});

describe('minimal / partial Firestore documents', () => {
  test('normalizeBuildingList falls back to the doc id and "name"', () => {
    expect(normalizeBuildingList([{ id: 'ENG_MAIN', name: 'Engineering Main Building' }])).toEqual([
      {
        id: 'ENG_MAIN', name: 'Engineering Main Building', building_id: 'ENG_MAIN', building_name: 'Engineering Main Building',
      },
    ]);
    expect(normalizeBuildingList(null)).toEqual([]);
    expect(normalizeBuildingList([null, {}])).toEqual([]);
  });

  test('resolveBuildingId picks the requested building or the first one', () => {
    const list = [{ building_id: 'A' }, { id: 'B' }];
    expect(resolveBuildingId(list, 'B')).toBe('B');
    expect(resolveBuildingId(list, 'MISSING')).toBe('A');
    expect(resolveBuildingId([], 'A')).toBeNull();
  });

  test('live loadBuilding resolves for a building with no floors yet', async () => {
    dbService.getBuilding.mockResolvedValue({ id: 'ENG_MAIN', name: 'Engineering Main Building' });
    dbService.getBuildingFloors.mockResolvedValue([]);
    await expect(liveAdminRepository.loadBuilding('ENG_MAIN')).resolves.toEqual({
      building: expect.objectContaining({ building_id: 'ENG_MAIN', building_name: 'Engineering Main Building' }),
      floors: [],
    });
  });

  test('live listBuildings normalizes raw documents', async () => {
    dbService.listBuildings.mockResolvedValue([{ id: 'ENG_MAIN', name: 'Engineering Main Building' }]);
    const [building] = await liveAdminRepository.listBuildings();
    expect(building).toMatchObject({ building_id: 'ENG_MAIN', building_name: 'Engineering Main Building' });
  });

  test('withTimeout rejects stalled promises and passes through settled ones', async () => {
    jest.useFakeTimers();
    const stalled = withTimeout(new Promise(() => {}), 1000, 'Loading timed out.');
    jest.advanceTimersByTime(1000);
    await expect(stalled).rejects.toThrow('Loading timed out.');
    jest.useRealTimers();
    await expect(withTimeout(Promise.resolve(7), 1000)).resolves.toBe(7);
  });

  test('describeFirestoreError explains permission problems', () => {
    expect(describeFirestoreError({ code: 'permission-denied' })).toMatch(/admins\/\{uid\}.*building_id/);
    expect(describeFirestoreError(new Error('boom'))).toBe('boom');
  });

  test('live seedSampleData calls dbService.seedMockData', async () => {
    dbService.seedMockData.mockResolvedValue({ buildings: 1, floors: 3 });
    await expect(liveAdminRepository.seedSampleData()).resolves.toEqual({ buildings: 1, floors: 3 });
  });

  test('demo seedSampleData restores the sample building', async () => {
    const repo = createDemoAdminRepository();
    await repo.saveFloorTopology('ENG_MAIN', 1, { nodes: [], edges: [] });
    await repo.seedSampleData();
    const { floors } = await repo.loadBuilding('ENG_MAIN');
    expect(floors[0].graph_topology.nodes.length).toBe(18);
  });
});

describe('liveAdminRepository delegates to dbService', () => {
  beforeEach(() => jest.clearAllMocks());

  test('setElevatorOutOfService', async () => {
    dbService.setElevatorOutOfService.mockResolvedValue(3);
    await expect(liveAdminRepository.setElevatorOutOfService('ENG_MAIN', 'ELEV_1', true)).resolves.toBe(3);
    expect(dbService.setElevatorOutOfService).toHaveBeenCalledWith('ENG_MAIN', 'ELEV_1', true);
  });

  test('setEdgeOutOfService', async () => {
    await liveAdminRepository.setEdgeOutOfService('ENG_MAIN', 2, 'F2_HALL_1', 'F2_HALL_2', true);
    expect(dbService.setEdgeOutOfService).toHaveBeenCalledWith('ENG_MAIN', 2, 'F2_HALL_1', 'F2_HALL_2', true);
  });

  test('saveFloorTopology', async () => {
    const topology = { nodes: [], edges: [] };
    await liveAdminRepository.saveFloorTopology('ENG_MAIN', 1, topology);
    expect(dbService.saveFloorTopology).toHaveBeenCalledWith('ENG_MAIN', 1, topology, {});
  });

  test('floor plan and scale methods', async () => {
    const plan = { mime_type: 'image/webp', data: 'QUJD', width: 10, height: 10 };
    dbService.getFloorPlan.mockResolvedValue(plan);
    await expect(liveAdminRepository.getFloorPlan('ENG_MAIN_FL01')).resolves.toBe(plan);
    await liveAdminRepository.saveFloorPlan('ENG_MAIN', 1, plan);
    expect(dbService.saveFloorPlan).toHaveBeenCalledWith('ENG_MAIN', 1, plan);
    await liveAdminRepository.removeFloorPlan('ENG_MAIN', 1);
    expect(dbService.removeFloorPlan).toHaveBeenCalledWith('ENG_MAIN', 1);
    await liveAdminRepository.saveBuildingScale('ENG_MAIN', 25);
    expect(dbService.saveBuildingScale).toHaveBeenCalledWith('ENG_MAIN', 25);
  });

  test('loadBuilding reads building and floors without mock fallback', async () => {
    dbService.getBuilding.mockResolvedValue({ building_id: 'B' });
    dbService.getBuildingFloors.mockResolvedValue([{ floor_number: 1 }]);
    await expect(liveAdminRepository.loadBuilding('B')).resolves.toEqual({
      building: { id: 'B', building_id: 'B', building_name: 'B' }, floors: [{ floor_number: 1 }],
    });

    dbService.getBuilding.mockResolvedValue(null);
    await expect(liveAdminRepository.loadBuilding('B')).rejects.toThrow(/not found/);
  });
});

describe('demo repository', () => {
  beforeEach(() => resetDemoAdminRepository());

  test('toggles an elevator on every floor and stamps the building', async () => {
    const repo = createDemoAdminRepository();
    const before = (await repo.loadBuilding('ENG_MAIN')).building.last_updated_timestamp;
    await expect(repo.setElevatorOutOfService('ENG_MAIN', 'ELEV_1', true)).resolves.toBe(3);

    const { building, floors } = await repo.loadBuilding('ENG_MAIN');
    expect(listElevators(floors).find((e) => e.key === 'ELEV_1').outOfService).toBe(true);
    expect(building.isMapUpdated).toBe(true);
    expect(building.last_updated_timestamp).not.toBe(before);
  });

  test('rejects unknown elevators and buildings', async () => {
    const repo = createDemoAdminRepository();
    await expect(repo.setElevatorOutOfService('ENG_MAIN', 'NOPE', true)).rejects.toThrow(/No elevator/);
    await expect(repo.loadBuilding('NOPE')).rejects.toThrow(/not found/);
  });

  test('closes an edge on one floor', async () => {
    const repo = createDemoAdminRepository();
    await repo.setEdgeOutOfService('ENG_MAIN', 1, 'F1_HALL_2', 'F1_HALL_1', true);
    const { floors } = await repo.loadBuilding('ENG_MAIN');
    const edge = listFloorEdges(floors[0]).find((e) => e.source === 'F1_HALL_1' && e.target === 'F1_HALL_2');
    expect(edge.outOfService).toBe(true);
  });

  test('saves a topology and never mutates the seed data', async () => {
    const repo = createDemoAdminRepository();
    await repo.saveFloorTopology('ENG_MAIN', 2, { nodes: [], edges: [] });
    const { floors } = await repo.loadBuilding('ENG_MAIN');
    expect(floors.find((f) => f.floor_number === 2).graph_topology.nodes).toEqual([]);
    expect(mockMapData.floors[1].graph_topology.nodes.length).toBeGreaterThan(0);
  });

  test('the shared demo repository persists until reset', async () => {
    await getDemoAdminRepository().setElevatorOutOfService('ENG_MAIN', 'ELEV_1', true);
    let floors = (await getDemoAdminRepository().loadBuilding('ENG_MAIN')).floors;
    expect(listElevators(floors)[0].outOfService).toBe(true);

    resetDemoAdminRepository();
    floors = (await getDemoAdminRepository().loadBuilding('ENG_MAIN')).floors;
    expect(listElevators(floors)[0].outOfService).toBe(false);
  });
});

describe('dashboard read models', () => {
  const [building] = mockMapData.buildings;

  test('summarizeBuilding counts nodes, edges and elevators', () => {
    expect(summarizeBuilding(building, mockMapData.floors)).toMatchObject({
      buildingName: 'Engineering Complex',
      floorCount: 3,
      totalNodes: 51,
      totalEdges: 49,
      elevatorCount: 2,
      elevatorsOutOfService: 1,
      closedPassages: 0,
      lastUpdated: '2026-08-01T10:30:00Z',
    });
  });

  test('listElevators groups shafts across floors', () => {
    expect(listElevators(mockMapData.floors)).toEqual([
      {
        key: 'ELEV_1', name: 'Elevator 1 (Central)', floors: [1, 2, 3], outOfService: false,
      },
      {
        key: 'ELEV_2', name: 'Elevator 2 (East)', floors: [1, 2, 3], outOfService: true,
      },
    ]);
  });

  test('listFloorEdges labels endpoints by name', () => {
    expect(listFloorEdges(mockMapData.floors[0])[0]).toMatchObject({
      label: 'Hallway 1-A ↔ Hallway 1-B', type: 'corridor', isAccessible: true, outOfService: false,
    });
    expect(listFloorEdges(null)).toEqual([]);
  });

  test('formatTimestamp handles missing and invalid values', () => {
    expect(formatTimestamp(null)).toBe('Never');
    expect(formatTimestamp('garbage', '—')).toBe('—');
    expect(formatTimestamp('2026-08-01T10:30:00Z')).toMatch(/2026/);
  });
});

describe('addFloor', () => {
  test('live addFloor delegates to dbService.addFloor', async () => {
    dbService.addFloor.mockResolvedValue(4);
    await expect(liveAdminRepository.addFloor('ENG_MAIN')).resolves.toBe(4);
    expect(dbService.addFloor).toHaveBeenCalledWith('ENG_MAIN');
  });

  test('demo addFloor creates the next empty floor and leaves existing floors intact', async () => {
    const repo = createDemoAdminRepository();
    const before = await repo.loadBuilding('ENG_MAIN');

    await expect(repo.addFloor('ENG_MAIN')).resolves.toBe(4);

    const { building, floors } = await repo.loadBuilding('ENG_MAIN');
    expect(floors.map((f) => f.floor_number)).toEqual([1, 2, 3, 4]);
    expect(floors[3]).toEqual({
      building_id: 'ENG_MAIN', floor_number: 4, floor_plan_image_url: '', graph_topology: { nodes: [], edges: [] },
    });
    expect(floors.slice(0, 3)).toEqual(before.floors);
    expect(building).toMatchObject({ total_floors: 4, default_floor: 1, isMapUpdated: true });
  });

  test('demo addFloor on a building without floors creates floor 1 and sets default_floor', async () => {
    const repo = createDemoAdminRepository({ buildings: [{ building_id: 'LIB' }], floors: [] });
    await expect(repo.addFloor('LIB')).resolves.toBe(1);
    const { building, floors } = await repo.loadBuilding('LIB');
    expect(floors.map((f) => f.floor_number)).toEqual([1]);
    expect(building).toMatchObject({ total_floors: 1, default_floor: 1 });
  });

  test('demo addFloor keeps a larger total_floors and an existing default_floor', async () => {
    const repo = createDemoAdminRepository({
      buildings: [{ building_id: 'LIB', total_floors: 10, default_floor: 2 }],
      floors: [{ building_id: 'LIB', floor_number: 2, graph_topology: { nodes: [], edges: [] } }],
    });
    await expect(repo.addFloor('LIB')).resolves.toBe(3);
    expect((await repo.loadBuilding('LIB')).building).toMatchObject({ total_floors: 10, default_floor: 2 });
  });

  test('the added floor still builds into a routable building graph', async () => {
    const repo = createDemoAdminRepository();
    await repo.addFloor('ENG_MAIN');
    const { floors } = await repo.loadBuilding('ENG_MAIN');

    expect(() => buildBuildingGraph(floors)).not.toThrow();
  });
});

describe('saveFloorTopology with cross-floor link updates', () => {
  test('live repository passes linkedNodeUpdates through to dbService', async () => {
    const topology = { nodes: [], edges: [] };
    const linkedNodeUpdates = [{ floorNumber: 2, nodeId: 'X', changes: { transition_id: 'T' } }];
    await liveAdminRepository.saveFloorTopology('ENG_MAIN', 1, topology, { linkedNodeUpdates });
    expect(dbService.saveFloorTopology).toHaveBeenLastCalledWith('ENG_MAIN', 1, topology, { linkedNodeUpdates });
  });

  test('demo: patches the linked floor together with the saved floor', async () => {
    const repo = createDemoAdminRepository();
    const { floors } = await repo.loadBuilding('ENG_MAIN');
    await repo.saveFloorTopology('ENG_MAIN', 1, floors[0].graph_topology, {
      linkedNodeUpdates: [{ floorNumber: 2, nodeId: 'F2_STAIRS_B', changes: { transition_id: 'STAIRS_Z' } }],
    });
    const after = await repo.loadBuilding('ENG_MAIN');
    expect(after.floors[1].graph_topology.nodes.find((n) => n.id === 'F2_STAIRS_B').transition_id).toBe('STAIRS_Z');
    expect(after.floors[2]).toEqual(floors[2]);
  });

  test('demo: all-or-nothing, a missing linked node saves nothing', async () => {
    const repo = createDemoAdminRepository();
    const before = await repo.loadBuilding('ENG_MAIN');
    await expect(repo.saveFloorTopology('ENG_MAIN', 1, { nodes: [], edges: [] }, {
      linkedNodeUpdates: [{ floorNumber: 2, nodeId: 'GHOST', changes: { transition_id: 'X' } }],
    })).rejects.toThrow(/no longer exists/);
    expect((await repo.loadBuilding('ENG_MAIN')).floors).toEqual(before.floors);
  });
});

describe('deleteFloor', () => {
  test('live deleteFloor delegates to dbService.deleteFloor', async () => {
    const result = { deletedFloor: 2, remainingFloors: [1, 3], nextActiveFloor: 1 };
    dbService.deleteFloor.mockResolvedValue(result);
    await expect(liveAdminRepository.deleteFloor('ENG_MAIN', 2)).resolves.toEqual(result);
    expect(dbService.deleteFloor).toHaveBeenCalledWith('ENG_MAIN', 2);
  });

  test('demo: deleting the top floor updates total_floors and leaves other floors intact', async () => {
    const repo = createDemoAdminRepository();
    const before = await repo.loadBuilding('ENG_MAIN');

    await expect(repo.deleteFloor('ENG_MAIN', 3)).resolves.toEqual({
      deletedFloor: 3, remainingFloors: [1, 2], nextActiveFloor: 2,
    });

    const { building, floors } = await repo.loadBuilding('ENG_MAIN');
    expect(floors.map((f) => f.floor_number)).toEqual([1, 2]);
    expect(floors).toEqual(before.floors.slice(0, 2));
    expect(building).toMatchObject({ total_floors: 2, default_floor: 1, isMapUpdated: true });
  });

  test('demo: deleting the default floor moves default_floor', async () => {
    const repo = createDemoAdminRepository();
    await repo.deleteFloor('ENG_MAIN', 1);
    expect((await repo.loadBuilding('ENG_MAIN')).building).toMatchObject({ total_floors: 3, default_floor: 2 });
  });

  test('demo: refuses to delete the last floor', async () => {
    const repo = createDemoAdminRepository();
    await repo.deleteFloor('ENG_MAIN', 3);
    await repo.deleteFloor('ENG_MAIN', 2);
    await expect(repo.deleteFloor('ENG_MAIN', 1)).rejects.toThrow(/must keep at least one floor/);
    expect((await repo.loadBuilding('ENG_MAIN')).floors).toHaveLength(1);
  });

  test('demo: Add Floor after a deletion continues from the highest remaining floor', async () => {
    const repo = createDemoAdminRepository();
    await repo.deleteFloor('ENG_MAIN', 3);
    await expect(repo.addFloor('ENG_MAIN')).resolves.toBe(3);
    expect((await repo.loadBuilding('ENG_MAIN')).building.total_floors).toBe(3);
  });

  test('demo: the remaining floors still build into a valid graph', async () => {
    const repo = createDemoAdminRepository();
    await repo.deleteFloor('ENG_MAIN', 2);
    const { floors } = await repo.loadBuilding('ENG_MAIN');
    expect(() => buildBuildingGraph(floors)).not.toThrow();
  });
});

describe('demo floor plans and scale', () => {
  const plan = {
    mime_type: 'image/webp', data: 'QUJD', width: 3000, height: 900,
  };

  test('saving a plan stores it, points the floor at it and grows the canvas', async () => {
    const repo = createDemoAdminRepository();
    const result = await repo.saveFloorPlan('ENG_MAIN', 2, plan);
    expect(result.pointer).toMatch(/^firestore:floor_plans\/ENG_MAIN_FL02#\d+$/);

    const { building, floors } = await repo.loadBuilding('ENG_MAIN');
    expect(floors.find((f) => f.floor_number === 2).floor_plan_image_url).toBe(result.pointer);
    expect(building.canvas_width).toBe(3000);
    expect(building.isMapUpdated).toBe(true);
    await expect(repo.getFloorPlan('ENG_MAIN_FL02')).resolves.toMatchObject(plan);
  });

  test('replacing a plan changes the pointer so maps reload it', async () => {
    const repo = createDemoAdminRepository();
    const first = await repo.saveFloorPlan('ENG_MAIN', 1, plan);
    const second = await repo.saveFloorPlan('ENG_MAIN', 1, { ...plan, data: 'WFla' });
    expect(second.pointer).not.toBe(first.pointer);
    await expect(repo.getFloorPlan('ENG_MAIN_FL01')).resolves.toMatchObject({ data: 'WFla' });
  });

  test('plans need a saved floor; removing and deleting the floor clear them', async () => {
    const repo = createDemoAdminRepository();
    await expect(repo.saveFloorPlan('ENG_MAIN', 9, plan)).rejects.toThrow(/Save the floor first/);

    await repo.saveFloorPlan('ENG_MAIN', 1, plan);
    await repo.removeFloorPlan('ENG_MAIN', 1);
    await expect(repo.getFloorPlan('ENG_MAIN_FL01')).resolves.toBeNull();
    expect((await repo.loadBuilding('ENG_MAIN')).floors[0].floor_plan_image_url).toBe('');

    await repo.saveFloorPlan('ENG_MAIN', 3, plan);
    await repo.deleteFloor('ENG_MAIN', 3);
    await expect(repo.getFloorPlan('ENG_MAIN_FL03')).resolves.toBeNull();
  });

  test('setting the scale re-weights every floor and keeps distances entered by hand', async () => {
    const repo = createDemoAdminRepository();
    const before = (await repo.loadBuilding('ENG_MAIN')).floors;
    const result = await repo.saveBuildingScale('ENG_MAIN', 20);
    expect(result.unitsPerMeter).toBe(20);
    expect(result.rescaled).toBeGreaterThan(0);

    const { building, floors } = await repo.loadBuilding('ENG_MAIN');
    expect(building.units_per_meter).toBe(20);
    const [edgeBefore] = before[0].graph_topology.edges;
    const [edgeAfter] = floors[0].graph_topology.edges;
    expect(edgeAfter.weight).toBeCloseTo(edgeBefore.weight / 2, 0);
    await expect(repo.saveBuildingScale('ENG_MAIN', -1)).rejects.toThrow(RangeError);
  });
});

describe('floor change costs', () => {
  test('live repository delegates to dbService', async () => {
    await liveAdminRepository.saveTransitionWeights('ENG_MAIN', { elevator: 8, stairs: 30 });
    expect(dbService.saveTransitionWeights).toHaveBeenCalledWith('ENG_MAIN', { elevator: 8, stairs: 30 });
  });

  test('demo repository validates and stores them, and routing uses them', async () => {
    const repo = createDemoAdminRepository();
    await expect(repo.saveTransitionWeights('ENG_MAIN', { elevator: 0, stairs: 15 })).rejects.toThrow(/elevator cost/);
    await repo.saveTransitionWeights('ENG_MAIN', { elevator: 8, stairs: 300 });
    const { building, floors } = await repo.loadBuilding('ENG_MAIN');
    expect(building.transition_weights).toEqual({ elevator: 8, stairs: 300 });
    const graph = buildBuildingGraph(floors, building.transition_weights);
    const stairsEdge = graph.edges.find((e) => e.type === 'stairs' && e.source !== e.target && /STAIRS/i.test(e.source));
    expect(stairsEdge.weight % 300).toBe(0);
  });
});

describe('campuses', () => {
  const twoBuildings = {
    buildings: [{ building_id: 'ENG', building_name: 'Engineering' }, { building_id: 'LIB', building_name: 'Library' }],
    floors: [],
  };
  const campus = {
    campus_id: 'MAIN', campus_name: ' Main ', building_ids: ['ENG', 'LIB'], connections: [],
  };

  test('live repository checks other campuses before saving', async () => {
    dbService.listCampuses.mockResolvedValue([{ campus_id: 'SOUTH', campus_name: 'South', building_ids: ['LIB'] }]);
    await liveAdminRepository.saveCampus(campus);
    expect(dbService.saveCampus).toHaveBeenCalledWith(campus, {
      otherCampuses: [{ campus_id: 'SOUTH', campus_name: 'South', building_ids: ['LIB'] }],
    });
    await liveAdminRepository.deleteCampus('MAIN');
    expect(dbService.deleteCampus).toHaveBeenCalledWith('MAIN');
  });

  test('demo repository saves, validates and deletes campuses', async () => {
    const repo = createDemoAdminRepository(twoBuildings);
    await expect(repo.listCampuses()).resolves.toEqual([]);
    await repo.saveCampus(campus);
    const [saved] = await repo.listCampuses();
    expect(saved).toMatchObject({ campus_id: 'MAIN', campus_name: 'Main', building_ids: ['ENG', 'LIB'], isMapUpdated: true });
    await expect(repo.saveCampus({ ...campus, campus_id: 'OTHER', building_ids: ['LIB'] }))
      .rejects.toThrow(/already belongs to Main/);
    await repo.deleteCampus('MAIN');
    await expect(repo.listCampuses()).resolves.toEqual([]);
  });
});

describe('demo site map', () => {
  const seed = {
    buildings: [{ building_id: 'ENG', building_name: 'Engineering' }],
    floors: [],
    campuses: [{
      campus_id: 'MAIN', campus_name: 'Main', building_ids: ['ENG'], connections: [],
    }],
  };
  const plan = {
    mime_type: 'image/webp', data: 'QUJD', width: 1600, height: 900,
  };

  test('site plans are stored, read back by collection, replaced and removed', async () => {
    const repo = createDemoAdminRepository(seed);
    const first = await repo.saveSitePlan('MAIN', plan);
    expect(first.pointer).toMatch(/^firestore:site_plans\/MAIN#\d+$/);
    await expect(repo.getFloorPlan('MAIN', 'site_plans')).resolves.toMatchObject(plan);
    await expect(repo.getFloorPlan('MAIN', 'floor_plans')).resolves.toBeNull();
    const second = await repo.saveSitePlan('MAIN', { ...plan, data: 'WFla' });
    expect(second.pointer).not.toBe(first.pointer);
    const [campus] = await repo.listCampuses();
    expect(campus).toMatchObject({ site_plan_image_url: second.pointer, site_canvas_width: 1600 });
    await repo.removeSitePlan('MAIN');
    await expect(repo.getFloorPlan('MAIN', 'site_plans')).resolves.toBeNull();
    await expect(repo.saveSitePlan('NOPE', plan)).rejects.toThrow(/Save the campus first/);
  });

  test('site topology is saved with the campus and the site scale re-weights it', async () => {
    const repo = createDemoAdminRepository(seed);
    await repo.saveCampus({
      ...seed.campuses[0],
      site_topology: {
        nodes: [{ id: 'A', type: 'corridor', x: 0, y: 0 }, { id: 'B', type: 'corridor', x: 0, y: 100 }],
        edges: [{ source: 'A', target: 'B', weight: 10 }],
      },
    });
    await expect(repo.saveSiteScale('MAIN', 20)).resolves.toMatchObject({ rescaled: 1 });
    const [campus] = await repo.listCampuses();
    expect(campus.site_topology.edges[0].weight).toBe(5);
    expect(campus.site_units_per_meter).toBe(20);
  });
});
