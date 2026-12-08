/**
 * A small in-memory IndexedDB for tests (jsdom has none). Supports what
 * offlineStore.js uses: open with onupgradeneeded, object stores with a
 * keyPath, and readonly/readwrite transactions running put, getAll and
 * delete. Values are copied with structuredClone-like JSON copies, as real
 * IndexedDB copies them.
 *
 *   const fake = createFakeIndexedDB();
 *   global.indexedDB = fake.indexedDB;
 *   fake.failNextWrite(Object.assign(new Error('full'), { name: 'QuotaExceededError' }));
 */
const later = (fn) => setTimeout(fn, 0);
const copy = (value) => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));

export const createFakeIndexedDB = () => {
  const databases = new Map(); // name -> { version, stores: Map(name -> { keyPath, rows: Map }) }
  let nextWriteError = null;

  const makeDatabase = (state) => ({
    objectStoreNames: { contains: (name) => state.stores.has(name) },
    createObjectStore: (name, { keyPath }) => {
      state.stores.set(name, { keyPath, rows: new Map() });
    },
    close: () => {},
    transaction: (storeName, mode = 'readonly') => {
      const store = state.stores.get(storeName);
      if (!store) throw new Error(`No object store "${storeName}".`);
      const transaction = {
        oncomplete: null, onerror: null, onabort: null, error: null,
      };
      const pending = [];
      const request = (run, writes) => {
        const req = { onsuccess: null, onerror: null, result: undefined };
        pending.push(() => {
          if (writes && mode !== 'readwrite') throw new Error('ReadOnlyError');
          if (writes && nextWriteError) {
            const error = nextWriteError;
            nextWriteError = null;
            throw error;
          }
          req.result = run();
          req.onsuccess?.();
        });
        return req;
      };
      transaction.objectStore = () => ({
        put: (value) => request(() => {
          store.rows.set(value[store.keyPath], copy(value));
          return value[store.keyPath];
        }, true),
        getAll: () => request(() => [...store.rows.values()].map(copy), false),
        delete: (key) => request(() => {
          store.rows.delete(key);
        }, true),
      });
      later(() => {
        try {
          pending.forEach((run) => run());
          transaction.oncomplete?.();
        } catch (error) {
          transaction.error = error;
          transaction.onerror?.();
          transaction.onabort?.();
        }
      });
      return transaction;
    },
  });

  const indexedDB = {
    open: (name, version = 1) => {
      const req = {
        onupgradeneeded: null, onsuccess: null, onerror: null, onblocked: null, result: null,
      };
      later(() => {
        let state = databases.get(name);
        const upgrade = !state || state.version < version;
        if (!state) {
          state = { version, stores: new Map() };
          databases.set(name, state);
        }
        state.version = Math.max(state.version, version);
        req.result = makeDatabase(state);
        if (upgrade) req.onupgradeneeded?.();
        req.onsuccess?.();
      });
      return req;
    },
  };

  return {
    indexedDB,
    /** Makes the next write in any transaction fail with `error`. */
    failNextWrite: (error) => {
      nextWriteError = error;
    },
    /** Rows of a store, for assertions. */
    rows: (dbName, storeName) => [...(databases.get(dbName)?.stores.get(storeName)?.rows.values() ?? [])],
  };
};
