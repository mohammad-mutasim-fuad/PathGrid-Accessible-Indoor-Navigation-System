/**
 * dbService campus reads/writes against an in-memory fake of the Firestore SDK.
 */
import {
  deleteCampus, getCampus, listCampuses, normalizeCampus, saveCampus,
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
      delete: (ref) => mockWrites.push({ op: 'delete', path: ref.path }),
      commit: async () => {},
    }),
    where: jest.fn(),
    query: jest.fn(),
    runTransaction: jest.fn(),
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
  expect(mockWrites).toEqual([{ op: 'delete', path: 'campuses/MAIN' }]);
  await expect(deleteCampus('')).rejects.toThrow(TypeError);
});
