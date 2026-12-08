import { createFakeIndexedDB } from '../test-utils/fakeIndexedDB';
import {
  deleteSite, getAllSites, isOfflineStoreAvailable, putSite, resetOfflineStore,
} from './offlineStore';

let fake;

beforeEach(() => {
  fake = createFakeIndexedDB();
  global.indexedDB = fake.indexedDB;
  resetOfflineStore();
});

afterAll(() => {
  delete global.indexedDB;
});

test('reports whether the device can store maps', () => {
  expect(isOfflineStoreAvailable()).toBe(true);
  delete global.indexedDB;
  expect(isOfflineStoreAvailable()).toBe(false);
});

test('saves, lists, replaces and removes site records', async () => {
  expect(await getAllSites()).toEqual([]);
  await putSite({ key: 'campus:MAIN', saved_at: '1' });
  await putSite({ key: 'building:LIB', saved_at: '1' });
  await putSite({ key: 'campus:MAIN', saved_at: '2' });
  expect((await getAllSites()).sort((a, b) => a.key.localeCompare(b.key)))
    .toEqual([{ key: 'building:LIB', saved_at: '1' }, { key: 'campus:MAIN', saved_at: '2' }]);
  await deleteSite('campus:MAIN');
  await deleteSite('campus:MISSING');
  expect(await getAllSites()).toEqual([{ key: 'building:LIB', saved_at: '1' }]);
});

test('a record needs a key', async () => {
  await expect(putSite({ saved_at: '1' })).rejects.toThrow(/key/);
});

test('a failed write rejects with the browser error and stores nothing', async () => {
  fake.failNextWrite(Object.assign(new Error('Quota exceeded'), { name: 'QuotaExceededError' }));
  await expect(putSite({ key: 'campus:MAIN' })).rejects.toMatchObject({ name: 'QuotaExceededError' });
  expect(await getAllSites()).toEqual([]);
});
