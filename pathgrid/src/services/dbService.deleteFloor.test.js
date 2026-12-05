/**
 * dbService.deleteFloor against an in-memory fake of the Firestore SDK, to
 * check the exact transaction it runs (the emulator rules tests check that
 * firestore.rules accepts these writes).
 */
import { deleteFloor } from './dbService';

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
    runTransaction: async (_db, fn) => fn({
      get: async (ref) => snap(ref.path),
      delete: (ref) => mockWrites.push({ op: 'delete', path: ref.path }),
      update: (ref, data) => mockWrites.push({ op: 'update', path: ref.path, data }),
      set: (ref, data) => mockWrites.push({ op: 'set', path: ref.path, data }),
    }),
    onSnapshot: jest.fn(),
    getDoc: jest.fn(),
    writeBatch: jest.fn(),
  };
});

const seed = (building, floorNumbers) => {
  mockStore.clear();
  mockWrites.length = 0;
  mockStore.set('buildings/ENG_MAIN', { building_id: 'ENG_MAIN', ...building });
  floorNumbers.forEach((n) => mockStore.set(`floors/ENG_MAIN_FL0${n}`, {
    building_id: 'ENG_MAIN', floor_number: n, graph_topology: { nodes: [], edges: [] },
  }));
};

const buildingUpdate = () => mockWrites.find((write) => write.op === 'update' && write.path === 'buildings/ENG_MAIN');

describe('dbService.deleteFloor (live transaction)', () => {
  test('deletes the floor and updates total_floors and the map-updated flag', async () => {
    seed({ total_floors: 3, default_floor: 1 }, [1, 2, 3]);

    await expect(deleteFloor('ENG_MAIN', 3)).resolves.toEqual({
      deletedFloor: 3, remainingFloors: [1, 2], nextActiveFloor: 2,
    });

    expect(mockWrites).toEqual([
      { op: 'delete', path: 'floors/ENG_MAIN_FL03' },
      // Its floor plan image (if any) is deleted with it.
      { op: 'delete', path: 'floor_plans/ENG_MAIN_FL03' },
      {
        op: 'update',
        path: 'buildings/ENG_MAIN',
        data: { total_floors: 2, isMapUpdated: true, last_updated_timestamp: expect.any(String) },
      },
    ]);
  });

  test('moves default_floor when the default floor is deleted', async () => {
    seed({ total_floors: 3, default_floor: 1 }, [1, 2, 3]);
    await deleteFloor('ENG_MAIN', 1);
    expect(buildingUpdate().data).toMatchObject({ total_floors: 3, default_floor: 2 });
  });

  test('only writes fields firestore.rules allows on buildings', async () => {
    seed({ total_floors: 2 }, [1, 2]);
    await deleteFloor('ENG_MAIN', 2);
    expect(Object.keys(buildingUpdate().data).sort())
      .toEqual(['default_floor', 'isMapUpdated', 'last_updated_timestamp', 'total_floors']);
  });

  test('refuses to delete the last floor and writes nothing', async () => {
    seed({ total_floors: 1, default_floor: 1 }, [1]);
    await expect(deleteFloor('ENG_MAIN', 1)).rejects.toThrow(/must keep at least one floor/);
    expect(mockWrites).toEqual([]);
  });

  test('refuses a floor that no longer exists', async () => {
    seed({ total_floors: 2 }, [1, 2]);
    await expect(deleteFloor('ENG_MAIN', 7)).rejects.toThrow(/Floor 7 no longer exists/);
    expect(mockWrites).toEqual([]);
  });

  test('rejects invalid input before touching Firestore', async () => {
    await expect(deleteFloor('ENG_MAIN', '2')).rejects.toThrow(TypeError);
    await expect(deleteFloor('', 2)).rejects.toThrow(TypeError);
  });
});
