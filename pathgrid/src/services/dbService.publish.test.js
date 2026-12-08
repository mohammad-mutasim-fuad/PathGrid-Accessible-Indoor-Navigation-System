/**
 * Draft and publish in dbService against an in-memory fake of the Firestore
 * SDK: visitors load the published version (not the draft), publishing
 * writes a version and moves the pointer, restoring copies a version back.
 */
import {
  clearPackCache, listBuildingVersions, loadBuildingGraph, publishBuilding, restoreBuildingVersion, saveClosures, subscribeToMapUpdates,
} from './dbService';
import { localDay } from './closures';

const mockStore = new Map();
let mockSnapshotListener = null;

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
    getDoc: async (ref) => snap(ref.path),
    writeBatch: writer,
    runTransaction: async (_db, fn) => {
      const w = writer();
      const result = await fn({ get: async (ref) => snap(ref.path), set: w.set, update: w.update });
      await w.commit();
      return result;
    },
    onSnapshot: (_ref, onNext) => {
      mockSnapshotListener = onNext;
      return () => {};
    },
  };
});

const topology = (ids) => ({ nodes: ids.map((id, i) => ({ id, name: id, type: 'room', x: i * 10, y: 0 })), edges: [] });

beforeEach(() => {
  clearPackCache();
  mockStore.clear();
  mockStore.set('buildings/LIB', {
    building_id: 'LIB', building_name: 'Library', default_floor: 1, last_updated_timestamp: '2026-12-01T00:00:00.000Z',
  });
  mockStore.set('floors/LIB_FL01', { building_id: 'LIB', floor_number: 1, graph_topology: topology(['A']) });
});

test('never published: visitors see the building as it is edited', async () => {
  const { floors, version } = await loadBuildingGraph('LIB');
  expect(floors[0].graph_topology.nodes.map((n) => n.id)).toEqual(['A']);
  expect(version).toBeUndefined();
});

test('after publishing, visitors see the published version, not later edits', async () => {
  await expect(publishBuilding('LIB', { note: 'First', publishedBy: 'ana@uni.edu' })).resolves.toEqual({ version: 1, floors: 1, packed: true });
  expect(mockStore.get('buildings/LIB')).toMatchObject({ published_version: 1, latest_version: 1, published_by: 'ana@uni.edu' });
  expect(mockStore.get('building_versions/LIB__v1')).toMatchObject({ version: 1, note: 'First', floor_numbers: [1] });
  expect(mockStore.has('building_version_floors/LIB__v1__FL01')).toBe(true);

  // A draft edit after publishing.
  mockStore.set('floors/LIB_FL01', { building_id: 'LIB', floor_number: 1, graph_topology: topology(['A', 'B']) });
  const visitor = await loadBuildingGraph('LIB');
  expect(visitor.version).toBe(1);
  expect(visitor.floors[0].graph_topology.nodes.map((n) => n.id)).toEqual(['A']);
  expect(visitor.graph.nodes).toHaveLength(1);
});

test('versions are listed newest first; restoring points visitors back and copies the floors to the editor', async () => {
  await publishBuilding('LIB');
  mockStore.set('floors/LIB_FL01', { building_id: 'LIB', floor_number: 1, graph_topology: topology(['A', 'B']) });
  await publishBuilding('LIB', { note: 'Added B' });
  expect((await listBuildingVersions('LIB')).map((v) => [v.version, v.note])).toEqual([[2, 'Added B'], [1, '']]);

  await expect(restoreBuildingVersion('LIB', 1, { restoredBy: 'ana@uni.edu' })).resolves.toEqual({ version: 1, floors: 1 });
  expect(mockStore.get('buildings/LIB')).toMatchObject({ published_version: 1, latest_version: 2 });
  expect(mockStore.get('floors/LIB_FL01').graph_topology.nodes.map((n) => n.id)).toEqual(['A']);
  expect((await loadBuildingGraph('LIB')).floors[0].graph_topology.nodes).toHaveLength(1);
  await expect(restoreBuildingVersion('LIB', 9)).rejects.toThrow(/not found/);
});

test('publishing needs floors', async () => {
  mockStore.delete('floors/LIB_FL01');
  await expect(publishBuilding('LIB')).rejects.toThrow(/no floors to publish/);
});

test('visitors of a published building are refreshed by publishes, not by draft saves', () => {
  const onUpdate = jest.fn();
  subscribeToMapUpdates('LIB', onUpdate);
  mockSnapshotListener({ id: 'LIB', exists: () => true, data: () => ({ published_version: 1, last_updated_timestamp: 'a' }) });
  mockSnapshotListener({ id: 'LIB', exists: () => true, data: () => ({ published_version: 1, isMapUpdated: true, last_updated_timestamp: 'b' }) });
  expect(onUpdate).not.toHaveBeenCalled();
  mockSnapshotListener({ id: 'LIB', exists: () => true, data: () => ({ published_version: 2, last_updated_timestamp: 'c' }) });
  expect(onUpdate).toHaveBeenCalledTimes(1);
});

describe('temporary closures', () => {
  const withPath = () => mockStore.set('floors/LIB_FL01', {
    building_id: 'LIB',
    floor_number: 1,
    graph_topology: { ...topology(['A', 'B']), edges: [{ source: 'A', target: 'B', weight: 1 }] },
  });
  const closure = (until) => ({
    id: 'X1', kind: 'path', path: { floor: 1, source: 'B', target: 'A' }, reason: 'Cleaning', until,
  });

  test('apply to what visitors load, published or not, and stop after their last day', async () => {
    withPath();
    mockStore.set('buildings/LIB', { ...mockStore.get('buildings/LIB'), closures: [closure(null)] });
    expect((await loadBuildingGraph('LIB')).graph.edges[0].out_of_service).toBe(true);

    await publishBuilding('LIB');
    expect((await loadBuildingGraph('LIB')).floors[0].graph_topology.edges[0].out_of_service).toBe(true);

    mockStore.set('buildings/LIB', { ...mockStore.get('buildings/LIB'), closures: [closure('2000-01-01')] });
    expect((await loadBuildingGraph('LIB')).graph.edges[0].out_of_service).toBeUndefined();
  });

  test('saving closures is live at once and is not an unpublished map change', async () => {
    await publishBuilding('LIB');
    const before = mockStore.get('buildings/LIB').last_updated_timestamp;
    await saveClosures('LIB', [closure(localDay())], 'Closed A–B');
    const building = mockStore.get('buildings/LIB');
    expect(building.closures).toHaveLength(1);
    expect(typeof building.closures_updated_at).toBe('string');
    expect(building.last_updated_timestamp).toBe(before);
    await expect(saveClosures('LIB', [{ kind: 'path' }])).rejects.toThrow(/id and a kind/);
  });

  test('visitors are refreshed when closures change', () => {
    const onUpdate = jest.fn();
    subscribeToMapUpdates('LIB', onUpdate);
    mockSnapshotListener({ id: 'LIB', exists: () => true, data: () => ({ published_version: 1 }) });
    mockSnapshotListener({ id: 'LIB', exists: () => true, data: () => ({ published_version: 1, closures_updated_at: 't1' }) });
    expect(onUpdate).toHaveBeenCalledTimes(1);
  });
});
