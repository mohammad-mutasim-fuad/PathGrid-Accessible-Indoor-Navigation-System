/**
 * Device storage for maps saved for offline use (offline campus download).
 *
 * One IndexedDB database, `pathgrid-offline`, with one object store, `sites`,
 * holding one record per saved campus (or single building), keyed by
 * `key` (see offlineMaps.offlineSiteKey). Records are built and read by
 * offlineMaps.js; this module only stores them.
 *
 * Kept apart from Firestore's own cache on purpose: that cache keeps
 * whatever was viewed recently and may evict it, while a saved site stays
 * until the visitor removes it (or the browser clears site data).
 */
const DB_NAME = 'pathgrid-offline';
const DB_VERSION = 1;
const STORE = 'sites';

/** True when this browser can store saved maps (IndexedDB exists). */
export const isOfflineStoreAvailable = () => {
  try {
    return typeof indexedDB !== 'undefined' && indexedDB !== null;
  } catch {
    return false;
  }
};

let dbPromise = null;

/** Test hook: forget the open connection (e.g. after swapping indexedDB). */
export const resetOfflineStore = () => {
  dbPromise = null;
};

const openDatabase = () => {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const database = request.result;
        if (!database.objectStoreNames.contains(STORE)) database.createObjectStore(STORE, { keyPath: 'key' });
      };
      request.onsuccess = () => {
        const database = request.result;
        // Another tab upgrading the database: let it, and reopen next time.
        database.onversionchange = () => {
          database.close();
          dbPromise = null;
        };
        resolve(database);
      };
      request.onerror = () => reject(request.error ?? new Error('Offline storage could not be opened.'));
      request.onblocked = () => reject(new Error('Offline storage is busy in another tab.'));
    });
    dbPromise.catch(() => {
      dbPromise = null;
    });
  }
  return dbPromise;
};

/** Runs one request in a transaction and resolves with its result once committed. */
const runRequest = async (mode, makeRequest) => {
  const database = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(STORE, mode);
    const request = makeRequest(transaction.objectStore(STORE));
    let result;
    request.onsuccess = () => {
      result = request.result;
    };
    transaction.oncomplete = () => resolve(result);
    transaction.onerror = () => reject(transaction.error ?? request.error ?? new Error('Offline storage failed.'));
    transaction.onabort = () => reject(transaction.error ?? new Error('Offline storage was interrupted.'));
  });
};

/** Every saved site record ([] when none). */
export const getAllSites = async () => (await runRequest('readonly', (store) => store.getAll())) ?? [];

/** Saves (or replaces) a site record. */
export const putSite = async (record) => {
  if (!record?.key) throw new TypeError('A saved site needs a key.');
  await runRequest('readwrite', (store) => store.put(record));
};

/** Removes a saved site (no-op when it is not there). */
export const deleteSite = async (key) => {
  await runRequest('readwrite', (store) => store.delete(key));
};
