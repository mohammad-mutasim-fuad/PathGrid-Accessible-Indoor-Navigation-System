/**
 * Visitor packs in dbService against an in-memory fake of the Firestore SDK:
 * publishing writes one, visitors load a published version with one read,
 * and a missing or damaged pack falls back to the version documents.
 */
import {
  clearPackCache, deleteBuilding, loadBuildingGraph, loadCampusForBuilding, publishBuilding, restoreBuildingVersion,
} from './dbService';

const mockStore = new Map();
const mockReads = [];

jest.mock('./firebase', () => ({
  isFirebaseConfigured: true, firebaseConfigError: null, db: {}, requireDb: () => ({}),
}));
jest.mock('./activityLog', () => ({ logActivity: jest.fn() }));

jest.mock('firebase/firestore', () => {
  const snap = (path) => ({
    id: path.split('/')[1], ref: { path }, exists: () => mockStore.has(path), data: () => mockStore.get(path),
  });
  const apply = (op, ref, data) => {
    if (op === 'set') mockStore.set(ref.path, data);
    if (op === 'update') mockStore.set(ref.path, { ...mockStore.get(ref.path), ...data });
    if (op === 'delete') mockStore.delete(ref.path);
  };
  const writer = () => {
    const ops = [];
    return {
      set: (ref, data) => ops.push(['set', ref, data]),
      update: (ref, data) => ops.push(['update', ref, data]),
      delete: (ref) => ops.push(['delete', ref]),
      commit: async () => ops.forEach(([op, ref, data]) => apply(op, ref, data)),
      ops,
    };
  };
  return {
    doc: (_db, name, id) => ({ path: `${name}/${id}` }),
    collection: (_db, name) => ({ name }),
    // where('building_id', '==', id) is the only filter used here.
    where: (field, _op, value) => ({ field, value }),
    query: (col, filter) => ({ ...col, filter }),
    getDocs: async ({ name, filter }) => ({
      docs: [...mockStore.keys()]
        .filter((p) => p.startsWith(`${name}/`))
        .filter((p) => !filter || mockStore.get(p)[filter.field] === filter.value)
        .map(snap),
      size: 0,
    }),
    getDoc: async (ref) => {
      mockReads.push(ref.path);
      return snap(ref.path);
    },
    setDoc: async (ref, data) => apply('set', ref, data),
    writeBatch: writer,
    runTransaction: async (_db, fn) => {
      const w = writer();
      const result = await fn({ get: async (ref) => snap(ref.path), set: w.set, update: w.update });
      await w.commit();
      return result;
    },
    onSnapshot: () => () => {},
  };
});

const topology = (ids) => ({ nodes: ids.map((id, i) => ({ id, name: id, type: 'room', x: i * 10, y: 0 })), edges: [] });
const versionFloorReads = () => mockReads.filter((p) => p.startsWith('building_version_floors/'));

beforeEach(() => {
  mockStore.clear();
  mockReads.length = 0;
  clearPackCache();
  mockStore.set('buildings/LIB', {
    building_id: 'LIB', building_name: 'Library', default_floor: 1, last_updated_timestamp: '2026-12-01T00:00:00.000Z',
  });
  mockStore.set('floors/LIB_FL01', { building_id: 'LIB', floor_number: 1, graph_topology: topology(['A']) });
  mockStore.set('floors/LIB_FL02', { building_id: 'LIB', floor_number: 2, graph_topology: topology(['B', 'C']) });
});

test('publishing writes a pack; visitors then load the version in one read', async () => {
  const result = await publishBuilding('LIB', { publishedBy: 'a@b.c' });
  expect(result).toEqual({ version: 1, floors: 2, packed: true });
  expect(mockStore.get('building_packs/LIB__v1')).toMatchObject({ building_id: 'LIB', version: 1, floor_count: 2 });

  // Later drafts do not leak to visitors.
  mockStore.set('floors/LIB_FL01', { building_id: 'LIB', floor_number: 1, graph_topology: topology(['DRAFT']) });
  mockReads.length = 0;
  const { floors, building, version } = await loadBuildingGraph('LIB');
  expect(version).toBe(1);
  expect(building.building_name).toBe('Library');
  expect(floors.map((f) => f.graph_topology.nodes.map((n) => n.id))).toEqual([['A'], ['B', 'C']]);
  expect(floors[0].id).toBe('LIB__v1__FL01');
  expect(mockReads).toEqual(['buildings/LIB', 'building_packs/LIB__v1']);
});

test('a decoded pack is reused for the session (packs never change)', async () => {
  await publishBuilding('LIB');
  await loadBuildingGraph('LIB');
  mockReads.length = 0;
  await loadBuildingGraph('LIB');
  expect(mockReads).toEqual(['buildings/LIB']);
});

test('no pack (published before packs existed): the version documents are read', async () => {
  await publishBuilding('LIB');
  mockStore.delete('building_packs/LIB__v1');
  mockReads.length = 0;
  const { floors } = await loadBuildingGraph('LIB');
  expect(floors).toHaveLength(2);
  expect(versionFloorReads()).toHaveLength(2);
});

test('a damaged pack falls back to the version documents', async () => {
  const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
  await publishBuilding('LIB');
  mockStore.set('building_packs/LIB__v1', { ...mockStore.get('building_packs/LIB__v1'), data: '{oops' });
  const { floors } = await loadBuildingGraph('LIB');
  expect(floors.map((f) => f.floor_number)).toEqual([1, 2]);
  expect(versionFloorReads()).toHaveLength(2);
  expect(warn).toHaveBeenCalledWith(expect.stringMatching(/unusable/), expect.any(Error));
  warn.mockRestore();
});

test('temporary closures still apply on top of a pack', async () => {
  mockStore.set('floors/LIB_FL01', {
    building_id: 'LIB',
    floor_number: 1,
    graph_topology: { nodes: [{ id: 'L1', type: 'elevator', transition_id: 'LIFT', x: 0, y: 0 }], edges: [] },
  });
  await publishBuilding('LIB');
  mockStore.set('buildings/LIB', {
    ...mockStore.get('buildings/LIB'),
    closures: [{ id: 'c1', kind: 'elevator', elevator: 'LIFT', reason: 'Repairs' }],
  });
  const { floors } = await loadBuildingGraph('LIB');
  expect(floors[0].graph_topology.nodes[0].out_of_service).toBe(true);
});

test('restoring an old version without a pack adds one', async () => {
  await publishBuilding('LIB');
  await publishBuilding('LIB');
  mockStore.delete('building_packs/LIB__v1');
  await restoreBuildingVersion('LIB', 1);
  expect(mockStore.get('building_packs/LIB__v1')).toMatchObject({ building_id: 'LIB', version: 1, floor_count: 2 });
});

test('campus members load from the building list plus one pack each', async () => {
  mockStore.set('buildings/ENG', { building_id: 'ENG', building_name: 'Engineering' });
  mockStore.set('floors/ENG_FL01', { building_id: 'ENG', floor_number: 1, graph_topology: topology(['E']) });
  mockStore.set('campuses/MAIN', { campus_id: 'MAIN', building_ids: ['LIB', 'ENG'], connections: [] });
  await publishBuilding('LIB');
  await publishBuilding('ENG');
  clearPackCache();
  mockReads.length = 0;
  const campus = await loadCampusForBuilding('LIB');
  expect(campus.buildings.map((b) => b.building.building_name)).toEqual(['Library', 'Engineering']);
  expect(mockReads.sort()).toEqual(['building_packs/ENG__v1', 'building_packs/LIB__v1']);
});

test('deleting a building removes its packs', async () => {
  await publishBuilding('LIB');
  await deleteBuilding('LIB');
  expect(mockStore.has('building_packs/LIB__v1')).toBe(false);
});
