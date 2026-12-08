/**
 * Offline campus download end to end: dbService + offlineDownload against an
 * in-memory Firestore SDK and an in-memory IndexedDB. A saved campus opens
 * with no network at all, and Firestore failures fall back to it.
 */
import { createFakeIndexedDB } from '../test-utils/fakeIndexedDB';
import {
  clearPackCache, getFloorPlan, getSavedHomeBuildingId, loadBuildingGraph, loadCampusForBuilding, publishBuilding,
} from './dbService';
import { getSavedSiteStatus, removeSavedSite, saveSiteForOffline } from './offlineDownload';
import { getAllSites, resetOfflineStore } from './offlineStore';

const mockStore = new Map();
const mockReads = [];
const mockNetwork = { down: false };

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
    getDocs: async ({ name, filter }) => {
      if (mockNetwork.down) throw new Error('Failed to get documents because the client is offline.');
      return {
      docs: [...mockStore.keys()]
        .filter((p) => p.startsWith(`${name}/`))
        .filter((p) => !filter || mockStore.get(p)[filter.field] === filter.value)
        .map(snap),
        size: 0,
      };
    },
    getDoc: async (ref) => {
      if (mockNetwork.down) throw new Error('Failed to get document because the client is offline.');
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
const PLAN = { mime_type: 'image/png', data: 'iVBORw0KGgo=', width: 10, height: 10 };

let fake;
let online;

const goOffline = () => { online = false; mockNetwork.down = true; };

beforeEach(async () => {
  mockStore.clear();
  mockReads.length = 0;
  mockNetwork.down = false;
  online = true;
  jest.spyOn(window.navigator, 'onLine', 'get').mockImplementation(() => online);
  clearPackCache();
  fake = createFakeIndexedDB();
  global.indexedDB = fake.indexedDB;
  resetOfflineStore();
  mockStore.set('buildings/LIB', { building_id: 'LIB', building_name: 'Library', last_updated_timestamp: 't0' });
  mockStore.set('floors/LIB_FL01', {
    building_id: 'LIB',
    floor_number: 1,
    floor_plan_image_url: 'firestore:floor_plans/LIB_FL01#1',
    graph_topology: {
      nodes: [{ id: 'L1', name: 'Lift', type: 'elevator', transition_id: 'LIFT', x: 0, y: 0 }, { id: 'A', name: 'A', type: 'room', x: 10, y: 0 }],
      edges: [{ source: 'L1', target: 'A', weight: 10 }],
    },
  });
  mockStore.set('floor_plans/LIB_FL01', PLAN);
  mockStore.set('buildings/LAB', { building_id: 'LAB', building_name: 'Lab', last_updated_timestamp: 't0' });
  mockStore.set('floors/LAB_FL01', { building_id: 'LAB', floor_number: 1, graph_topology: topology(['X']) });
  mockStore.set('campuses/MAIN', {
    campus_id: 'MAIN', campus_name: 'Main', building_ids: ['LIB', 'LAB'], connections: [], editors: ['uid1'], last_updated_timestamp: 'c0',
  });
  await publishBuilding('LIB');
  jest.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  jest.restoreAllMocks();
  delete global.indexedDB;
});

test('saving a campus stores every building and plan, with progress', async () => {
  const progress = [];
  const record = await saveSiteForOffline('LIB', { onProgress: (p) => progress.push(p) });
  expect(record).toMatchObject({ key: 'campus:MAIN', home_building_id: 'LIB', campus_stamp: 'c0' });
  expect(record.campus.editors).toBeUndefined();
  expect(record.buildings.map((b) => [b.building_id, b.version])).toEqual([['LIB', 1], ['LAB', null]]);
  expect(record.plans).toEqual([{ collection: 'floor_plans', doc_id: 'LIB_FL01', plan: PLAN }]);
  expect(progress[progress.length - 1]).toEqual({ done: 3, total: 3 });
  expect(fake.rows('pathgrid-offline', 'sites')).toHaveLength(1);
  expect(await getSavedHomeBuildingId()).toBe('LIB');
});

test('published buildings are saved from their visitor pack', async () => {
  mockReads.length = 0;
  await saveSiteForOffline('LIB');
  expect(mockReads.filter((p) => p.startsWith('building_versions') || p.startsWith('building_version_floors'))).toEqual([]);
  expect(mockReads).toContain('building_packs/LIB__v1');
});

test('offline, the saved campus opens without touching Firestore, closures applied', async () => {
  mockStore.set('buildings/LIB', {
    ...mockStore.get('buildings/LIB'),
    closures: [{ id: 'c1', kind: 'elevator', elevator: 'LIFT', reason: 'Repairs' }],
    closures_updated_at: 'k1',
  });
  await saveSiteForOffline('LIB');
  goOffline();
  mockReads.length = 0;

  const data = await loadBuildingGraph('LIB');
  expect(data.source).toBe('offline');
  expect(data.version).toBe(1);
  expect(data.floors[0].graph_topology.nodes[0].out_of_service).toBe(true);
  expect(data.graph.nodes.length).toBeGreaterThan(0);

  const campus = await loadCampusForBuilding('LIB');
  expect(campus.campus.campus_name).toBe('Main');
  expect(campus.buildings.map((b) => b.building.building_name)).toEqual(['Library', 'Lab']);
  expect(await getFloorPlan('LIB_FL01', 'floor_plans')).toEqual(PLAN);
  expect(mockReads).toEqual([]);
});

test('online but Firestore failing: the saved copy is used', async () => {
  await saveSiteForOffline('LIB');
  mockNetwork.down = true;
  expect((await loadBuildingGraph('LAB')).source).toBe('offline');
  expect((await loadCampusForBuilding('LAB')).buildings).toHaveLength(2);
  expect(await getFloorPlan('LIB_FL01')).toEqual(PLAN);
});

test('nothing saved: offline loading fails as before', async () => {
  goOffline();
  await expect(loadBuildingGraph('LIB')).rejects.toThrow(/offline/);
  await expect(loadCampusForBuilding('LIB')).rejects.toThrow(/offline/);
  await expect(getFloorPlan('LIB_FL01')).rejects.toThrow(/offline/);
  expect(await getSavedHomeBuildingId()).toBeNull();
});

test('a building in no campus is saved alone, and replaced once it joins one', async () => {
  mockStore.delete('campuses/MAIN');
  const alone = await saveSiteForOffline('LAB');
  expect(alone.key).toBe('building:LAB');
  expect(alone.campus).toBeNull();
  mockStore.set('campuses/MAIN', { campus_id: 'MAIN', building_ids: ['LIB', 'LAB'], connections: [] });
  await saveSiteForOffline('LAB');
  expect((await getAllSites()).map((r) => r.key)).toEqual(['campus:MAIN']);
});

test('the saved copy goes stale after a publish, and can be removed', async () => {
  const record = await saveSiteForOffline('LIB');
  const current = async () => {
    const campus = await loadCampusForBuilding('LIB');
    return { campus: campus.campus, buildings: campus.buildings.map((b) => b.building) };
  };
  expect(await getSavedSiteStatus('LIB', await current())).toMatchObject({ stale: false });
  await publishBuilding('LIB');
  expect(await getSavedSiteStatus('LIB', await current())).toMatchObject({ stale: true });
  await removeSavedSite(record.key);
  expect(await getSavedSiteStatus('LIB', null)).toBeNull();
});

test('the building the visitor is in must save; other members are best effort', async () => {
  mockStore.set('campuses/MAIN', { ...mockStore.get('campuses/MAIN'), building_ids: ['LIB', 'LAB', 'GONE'] });
  const record = await saveSiteForOffline('LIB');
  expect(record.buildings.map((b) => b.building_id)).toEqual(['LIB', 'LAB']);
  await expect(saveSiteForOffline('GONE')).rejects.toThrow(/not found/);
});

test('a full device gives a plain message', async () => {
  fake.failNextWrite(Object.assign(new Error('Quota exceeded'), { name: 'QuotaExceededError' }));
  await expect(saveSiteForOffline('LIB')).rejects.toThrow('There is not enough free space on this device to save the map.');
});
