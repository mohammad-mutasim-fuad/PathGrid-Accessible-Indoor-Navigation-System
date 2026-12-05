/**
 * dbService floor plan + scale writes against an in-memory fake of the
 * Firestore SDK, checking the exact writes (the emulator rules tests check
 * that firestore.rules accepts them).
 */
import {
  getFloorPlan, removeFloorPlan, saveBuildingScale, saveFloorPlan,
} from './dbService';

const mockStore = new Map();
const mockWrites = [];

jest.mock('./firebase', () => ({
  isFirebaseConfigured: true,
  firebaseConfigError: null,
  db: {},
  requireDb: () => ({}),
}));

jest.mock('firebase/firestore', () => {
  const snap = (path) => ({
    id: path.split('/')[1],
    ref: { path },
    exists: () => mockStore.has(path),
    data: () => mockStore.get(path),
  });
  const writer = () => ({
    delete: (ref) => mockWrites.push({ op: 'delete', path: ref.path }),
    update: (ref, data) => mockWrites.push({ op: 'update', path: ref.path, data }),
    set: (ref, data) => mockWrites.push({ op: 'set', path: ref.path, data }),
  });
  return {
    doc: (_db, collectionName, id) => ({ path: `${collectionName}/${id}` }),
    collection: (_db, name) => ({ name }),
    where: (field, op, value) => ({ field, value }),
    query: (coll, filter) => ({ coll, filter }),
    getDocs: async ({ coll, filter }) => ({
      docs: [...mockStore.keys()]
        .filter((path) => path.startsWith(`${coll.name}/`) && mockStore.get(path)[filter.field] === filter.value)
        .map(snap),
    }),
    getDoc: async (ref) => snap(ref.path),
    runTransaction: async (_db, fn) => fn({ get: async (ref) => snap(ref.path), ...writer() }),
    writeBatch: () => ({ ...writer(), commit: async () => {} }),
    onSnapshot: jest.fn(),
  };
});

const PLAN = {
  mime_type: 'image/webp', data: 'QUJD', width: 1600, height: 900,
};

const seed = (building = {}, floors = [1]) => {
  mockStore.clear();
  mockWrites.length = 0;
  mockStore.set('buildings/ENG_MAIN', { building_id: 'ENG_MAIN', ...building });
  floors.forEach((floor) => {
    const { number, topology } = typeof floor === 'number' ? { number: floor, topology: undefined } : floor;
    mockStore.set(`floors/ENG_MAIN_FL0${number}`, {
      building_id: 'ENG_MAIN', floor_number: number, graph_topology: topology ?? { nodes: [], edges: [] },
    });
  });
};

const writeTo = (path) => mockWrites.find((write) => write.path === path);

describe('saveFloorPlan', () => {
  test('stores the plan, points the floor at it and grows the canvas in one transaction', async () => {
    seed({ canvas_width: 1000, canvas_height: 1200 });
    const result = await saveFloorPlan('ENG_MAIN', 1, PLAN);

    expect(result).toEqual({
      pointer: expect.stringMatching(/^firestore:floor_plans\/ENG_MAIN_FL01#\d+$/),
      canvas_width: 1600,
      canvas_height: 1200,
    });
    expect(writeTo('floor_plans/ENG_MAIN_FL01')).toEqual({
      op: 'set',
      path: 'floor_plans/ENG_MAIN_FL01',
      data: {
        building_id: 'ENG_MAIN', floor_number: 1, ...PLAN, updated_at: expect.any(String),
      },
    });
    expect(writeTo('floors/ENG_MAIN_FL01')).toEqual({
      op: 'update', path: 'floors/ENG_MAIN_FL01', data: { floor_plan_image_url: result.pointer },
    });
    expect(Object.keys(writeTo('buildings/ENG_MAIN').data).sort())
      .toEqual(['canvas_height', 'canvas_width', 'isMapUpdated', 'last_updated_timestamp']);
  });

  test('refuses a floor that has not been saved yet and writes nothing', async () => {
    seed({}, [1]);
    await expect(saveFloorPlan('ENG_MAIN', 2, PLAN)).rejects.toThrow(/Save the floor first/);
    expect(mockWrites).toEqual([]);
  });

  test('validates the plan before touching Firestore', async () => {
    seed();
    await expect(saveFloorPlan('ENG_MAIN', 1, { ...PLAN, mime_type: 'image/gif' })).rejects.toThrow(TypeError);
    await expect(saveFloorPlan('ENG_MAIN', 1, { ...PLAN, data: '' })).rejects.toThrow(RangeError);
    await expect(saveFloorPlan('ENG_MAIN', 1, { ...PLAN, width: 0 })).rejects.toThrow(RangeError);
    expect(mockWrites).toEqual([]);
  });
});

test('removeFloorPlan deletes the image and clears the pointer', async () => {
  seed();
  await removeFloorPlan('ENG_MAIN', 1);
  expect(mockWrites).toEqual([
    { op: 'delete', path: 'floor_plans/ENG_MAIN_FL01' },
    { op: 'update', path: 'floors/ENG_MAIN_FL01', data: { floor_plan_image_url: '' } },
    { op: 'update', path: 'buildings/ENG_MAIN', data: { isMapUpdated: true, last_updated_timestamp: expect.any(String) } },
  ]);
});

test('getFloorPlan returns the stored document or null', async () => {
  seed();
  mockStore.set('floor_plans/ENG_MAIN_FL01', { ...PLAN });
  await expect(getFloorPlan('ENG_MAIN_FL01')).resolves.toEqual(PLAN);
  await expect(getFloorPlan('ENG_MAIN_FL09')).resolves.toBeNull();
  await expect(getFloorPlan('')).resolves.toBeNull();
});

describe('saveBuildingScale', () => {
  const topology = {
    nodes: [{ id: 'A', x: 0, y: 0 }, { id: 'B', x: 0, y: 200 }],
    edges: [{ source: 'A', target: 'B', weight: 20 }],
  };

  test('re-weights floors from the old scale and stores the new one', async () => {
    seed({ units_per_meter: 10 }, [{ number: 1, topology }, 2]);
    await expect(saveBuildingScale('ENG_MAIN', 40)).resolves.toEqual({ unitsPerMeter: 40, rescaled: 1, kept: 0 });
    expect(writeTo('floors/ENG_MAIN_FL01').data.graph_topology.edges[0].weight).toBe(5);
    // Floors with nothing to change are not rewritten.
    expect(writeTo('floors/ENG_MAIN_FL02')).toBeUndefined();
    expect(writeTo('buildings/ENG_MAIN').data).toMatchObject({ units_per_meter: 40, isMapUpdated: true });
  });

  test('assumes the default scale of 10 when none was set', async () => {
    seed({}, [{ number: 1, topology }]);
    await saveBuildingScale('ENG_MAIN', 20);
    expect(writeTo('floors/ENG_MAIN_FL01').data.graph_topology.edges[0].weight).toBe(10);
  });

  test('rejects out-of-range scales without writing', async () => {
    seed();
    await expect(saveBuildingScale('ENG_MAIN', 0)).rejects.toThrow(RangeError);
    await expect(saveBuildingScale('ENG_MAIN', 5000)).rejects.toThrow(RangeError);
    expect(mockWrites).toEqual([]);
  });
});
