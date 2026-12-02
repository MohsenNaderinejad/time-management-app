// IndexedDB 'timebox' v2: handles (fs handle), snapshots (daily copies), state (bytes + sync meta).
(function () {
  'use strict';
  let idbPromise = null;
  function idb() {
    if (!idbPromise) {
      idbPromise = new Promise((resolve, reject) => {
        const r = indexedDB.open('timebox', 2);
        r.onupgradeneeded = () => {
          const names = r.result.objectStoreNames;
          for (const s of ['handles', 'snapshots', 'state']) if (!names.contains(s)) r.result.createObjectStore(s);
        };
        r.onsuccess = () => resolve(r.result);
        r.onerror = () => reject(r.error);
      });
    }
    return idbPromise;
  }
  async function run(store, mode, fn) {
    const db = await idb();
    return new Promise((resolve, reject) => {
      const t = db.transaction(store, mode);
      const req = fn(t.objectStore(store));
      t.oncomplete = () => resolve(req && req.result);
      t.onerror = () => reject(t.error);
      t.onabort = () => reject(t.error);
    });
  }

  TB.cache = {
    get: (store, key) => run(store, 'readonly', (s) => s.get(key)),
    put: (store, key, val) => run(store, 'readwrite', (s) => s.put(val, key)),
    del: (store, key) => run(store, 'readwrite', (s) => s.delete(key)),
    keys: (store) => run(store, 'readonly', (s) => s.getAllKeys()),
    // bytes and meta in one transaction, so a crash never leaves one without the other.
    saveState: (bytes, meta) => run('state', 'readwrite', (s) => { s.put(bytes, 'bytes'); return s.put(meta, 'meta'); }),
  };
})();
