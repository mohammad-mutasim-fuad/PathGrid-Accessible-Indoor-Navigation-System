/**
 * dbService campus reads/writes against an in-memory fake of the Firestore SDK.
 */
import {
  deleteCampus, getCampus, getFloorPlan, listCampuses, normalizeCampus, removeSitePlan, saveCampus, saveSitePlan, saveSiteScale,
} from './dbService';

const mockStore = new Map();
const mockWrites = [];

jest.mock('./firebase', () => ({
  isFirebaseConfigured: true, firebaseConfigError: null, db: {}, requireDb: () => ({}),
}));

jest.mock('firebase/firestore', () => {
  const snap = (path) => ({
    id: path.split('/')[1], ref: { path }, exists: () => mockStore.has(path), data: () => mockStore.get(path),
  });
  return {
    doc: (_db, collectionName, id) => ({ path: `${collectionName}/${id}` }),
    collection: (_db, name) => ({ name }),
    getDocs: async ({ name }) => ({ docs: [...mockStore.keys()].filter((p) => p.startsWith(`${name}/`)).map(snap) }),
    getDoc: async (ref) => snap(ref.path),
    writeBatch: () => ({
      set: (ref, data) => mockWrites.push({ op: 'set', path: ref.path, data }),
      update: (ref, data) => mockWrites.push({ op: 'update', path: ref.path, data }),
      delete: (ref) => mockWrites.push({ op: 'delete', path: ref.path }),
      commit: async () => {},
    }),
    where: jest.fn(),
    query: jest.fn(),
    runTransaction: async (_db, fn) => fn({
      get: async (ref) => snap(ref.path),
      set: (ref, data) => mockWrites.push({ op: 'set', path: ref.path, data }),
      update: (ref, data) => mockWrites.push({ op: 'update', path: ref.path, data }),
    }),
    onSnapshot: jest.fn(),
  };
});

const CAMPUS = {
  campus_id: 'MAIN', campus_name: ' Main ', building_ids: ['ENG'], connections: [], extra: 'dropped',
};

beforeEach(() => {
  mockStore.clear();
  mockWrites.length = 0;
});

test('normalizeCampus fills safe defaults', () => {
  expect(normalizeCampus('X', {})).toEqual({
    campus_id: 'X', campus_name: 'X', building_ids: [], connections: [],
  });
});

test('listCampuses and getCampus read and normalise documents', async () => {
  mockStore.set('campuses/MAIN', { campus_name: 'Main' });
  await expect(listCampuses()).resolves.toEqual([{
    campus_id: 'MAIN', campus_name: 'Main', building_ids: [], connections: [],
  }]);
  await expect(getCampus('MAIN')).resolves.toMatchObject({ campus_id: 'MAIN' });
  await expect(getCampus('NOPE')).resolves.toBeNull();
});

test('saveCampus writes only the allowed fields plus the update flag', async () => {
  await saveCampus(CAMPUS);
  expect(mockWrites).toEqual([{
    op: 'set',
    path: 'campuses/MAIN',
    data: {
      campus_id: 'MAIN', campus_name: 'Main', building_ids: ['ENG'], connections: [], isMapUpdated: true, last_updated_timestamp: expect.any(String),
    },
  }]);
});

test('saveCampus refuses invalid campuses and buildings owned by another campus', async () => {
  await expect(saveCampus({ ...CAMPUS, campus_name: '' })).rejects.toThrow(/Give the campus a name/);
  await expect(saveCampus(CAMPUS, { otherCampuses: [{ campus_id: 'S', campus_name: 'South', building_ids: ['ENG'] }] }))
    .rejects.toThrow(/already belongs to South/);
  expect(mockWrites).toEqual([]);
});

test('deleteCampus removes the document', async () => {
  await deleteCampus('MAIN');
  expect(mockWrites).toEqual([
    { op: 'delete', path: 'campuses/MAIN' },
    { op: 'delete', path: 'site_plans/MAIN' },
  ]);
  await expect(deleteCampus('')).rejects.toThrow(TypeError);
});

describe('site map writes (step 6b)', () => {
  const PLAN = {
    mime_type: 'image/webp', data: 'QUJD', width: 1600, height: 900,
  };

  test('saveCampus keeps site fields when present and omits them otherwise', async () => {
    await saveCampus({ ...CAMPUS, site_topology: { nodes: [], edges: [] }, site_units_per_meter: 5 });
    expect(mockWrites[0].data).toMatchObject({ site_topology: { nodes: [], edges: [] }, site_units_per_meter: 5 });
    expect(mockWrites[0].data).not.toHaveProperty('site_plan_image_url');
  });

  test('saveSitePlan stores the plan, points the campus at it and grows the site canvas', async () => {
    mockStore.set('campuses/MAIN', {
      campus_name: 'Main', building_ids: [], connections: [], site_canvas_width: 1000, site_canvas_height: 1200,
    });
    const result = await saveSitePlan('MAIN', PLAN);
    expect(result).toEqual({
      pointer: expect.stringMatching(/^firestore:site_plans\/MAIN#\d+$/), site_canvas_width: 1600, site_canvas_height: 1200,
    });
    expect(mockWrites.find((w) => w.path === 'site_plans/MAIN')).toEqual({
      op: 'set', path: 'site_plans/MAIN', data: { campus_id: 'MAIN', ...PLAN, updated_at: expect.any(String) },
    });
    expect(mockWrites.find((w) => w.path === 'campuses/MAIN').data).toMatchObject({
      site_plan_image_url: result.pointer, site_canvas_width: 1600, isMapUpdated: true,
    });
  });

  test('saveSitePlan needs a saved campus and a valid plan', async () => {
    await expect(saveSitePlan('NOPE', PLAN)).rejects.toThrow(/Save the campus first/);
    await expect(saveSitePlan('MAIN', { ...PLAN, data: '' })).rejects.toThrow(RangeError);
  });

  test('removeSitePlan deletes the image and clears the pointer', async () => {
    await removeSitePlan('MAIN');
    expect(mockWrites).toEqual([
      { op: 'delete', path: 'site_plans/MAIN' },
      { op: 'update', path: 'campuses/MAIN', data: { site_plan_image_url: '', isMapUpdated: true, last_updated_timestamp: expect.any(String) } },
    ]);
  });

  test('saveSiteScale re-weights measured site paths', async () => {
    mockStore.set('campuses/MAIN', {
      campus_name: 'Main',
      site_units_per_meter: 10,
      site_topology: {
        nodes: [{ id: 'A', x: 0, y: 0 }, { id: 'B', x: 0, y: 200 }],
        edges: [{ source: 'A', target: 'B', weight: 20 }],
      },
    });
    await expect(saveSiteScale('MAIN', 40)).resolves.toEqual({ unitsPerMeter: 40, rescaled: 1, kept: 0 });
    expect(mockWrites[0].data.site_topology.edges[0].weight).toBe(5);
    await expect(saveSiteScale('MAIN', 0)).rejects.toThrow(RangeError);
  });

  test('getFloorPlan reads site plans and refuses unknown collections', async () => {
    mockStore.set('site_plans/MAIN', PLAN);
    await expect(getFloorPlan('MAIN', 'site_plans')).resolves.toEqual(PLAN);
    await expect(getFloorPlan('MAIN', 'admins')).resolves.toBeNull();
  });
});
