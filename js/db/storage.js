// Persistence: File System Access handle (kept in IndexedDB), debounced autosave with an mtime
// conflict check, export/import and daily local snapshots.
// Emits: db:ready (first DB of the session), db:replaced (DB swapped), save:status, toast.
(function () {
  'use strict';
  const D = TB.dates;
  const TYPES = [{ description: 'SQLite', accept: { 'application/x-sqlite3': ['.sqlite'] } }];
  const DEBOUNCE_MS = 1000;
  const SNAPSHOT_KEEP = 7;

  let handle = null;
  let lastKnownMtime = 0;
  let dirty = false;
  let saving = false;
  let again = false;
  let timer = null;
  let savedAt = null;
  let lastError = null;
  let started = false;

  // ---------- IndexedDB ----------
  let idbPromise = null;
  function idb() {
    if (!idbPromise) {
      idbPromise = new Promise((resolve, reject) => {
        const r = indexedDB.open('timebox', 1);
        r.onupgradeneeded = () => {
          r.result.createObjectStore('handles');
          r.result.createObjectStore('snapshots');
        };
        r.onsuccess = () => resolve(r.result);
        r.onerror = () => reject(r.error);
      });
    }
    return idbPromise;
  }
  async function idbDo(store, mode, fn) {
    const db = await idb();
    return new Promise((resolve, reject) => {
      const t = db.transaction(store, mode);
      const req = fn(t.objectStore(store));
      t.oncomplete = () => resolve(req && req.result);
      t.onerror = () => reject(t.error);
      t.onabort = () => reject(t.error);
    });
  }
  const idbGet = (store, key) => idbDo(store, 'readonly', (s) => s.get(key));
  const idbPut = (store, key, val) => idbDo(store, 'readwrite', (s) => s.put(val, key));
  const idbDel = (store, key) => idbDo(store, 'readwrite', (s) => s.delete(key));
  const idbKeys = (store) => idbDo(store, 'readonly', (s) => s.getAllKeys());

  // ---------- Helpers ----------
  function notTimebox() {
    const e = new Error('Not a Timebox database');
    e.name = 'NotTimeboxError';
    return e;
  }
  const isAbort = (e) => e && e.name === 'AbortError';

  // Validates and migrates bytes into a new connection (not yet current).
  function loadValidated(bytes) {
    let db;
    try { db = TB.sqlite.load(bytes); } catch (_) { throw notTimebox(); }
    if (!TB.schema.hasSchema(db)) { db.close(); throw notTimebox(); }
    try {
      return { db, migrated: TB.schema.migrate(db) };
    } catch (e) {
      db.close();
      throw e;
    }
  }

  function status() {
    let state = 'saved';
    if (lastError) state = 'error';
    else if (saving || dirty) state = 'saving';
    TB.bus.emit('save:status', { state, savedAt, error: lastError && lastError.message, missing: lastError && lastError.name === 'NotFoundError', fileName: handle && handle.name });
  }

  // Makes db current. First time emits db:ready, after that db:replaced.
  function activate(db, h, mtime) {
    TB.sqlite.use(db);
    handle = h;
    lastKnownMtime = mtime;
    dirty = false;
    lastError = null;
    savedAt = new Date();
    status();
    TB.bus.emit(started ? 'db:replaced' : 'db:ready');
    started = true;
  }

  async function writeTo(h, db) {
    const bytes = TB.sqlite.exportBytes(db);
    const w = await h.createWritable(); // Chrome writes a temp file and swaps on close
    await w.write(bytes);
    await w.close();
    return (await h.getFile()).lastModified;
  }

  // ---------- Launch flow ----------
  // Returns { state: 'none'|'ready'|'prompt'|'denied'|'missing'|'invalid'|'error', name?, message? }
  async function probe() {
    let h;
    try { h = await idbGet('handles', 'main'); } catch (e) { return { state: 'error', message: 'IndexedDB unavailable: ' + e.message }; }
    if (!h) return { state: 'none' };
    let perm;
    try { perm = await h.queryPermission({ mode: 'readwrite' }); } catch (e) { return { state: 'error', message: e.message }; }
    if (perm === 'prompt') return { state: 'prompt', name: h.name };
    if (perm !== 'granted') return { state: 'denied', name: h.name };
    return openHandle(h);
  }

  // Needs a user gesture (button click), never call on load.
  async function reconnect() {
    const h = await idbGet('handles', 'main');
    if (!h) return { state: 'none' };
    const p = await h.requestPermission({ mode: 'readwrite' });
    if (p !== 'granted') return { state: 'denied', name: h.name };
    return openHandle(h);
  }

  async function openHandle(h) {
    try {
      const f = await h.getFile();
      const { db, migrated } = loadValidated(new Uint8Array(await f.arrayBuffer()));
      activate(db, h, f.lastModified);
      await idbPut('handles', 'main', h);
      if (migrated) markDirty();
      return { state: 'ready' };
    } catch (e) {
      if (e.name === 'NotFoundError') return { state: 'missing', name: h.name };
      if (e.name === 'NotTimeboxError') return { state: 'invalid', name: h.name };
      return { state: 'error', message: e.message };
    }
  }

  async function createNew() {
    let h;
    try { h = await showSaveFilePicker({ suggestedName: 'timebox.sqlite', types: TYPES }); } catch (e) { if (isAbort(e)) return false; throw e; }
    const db = TB.sqlite.load();
    TB.schema.migrate(db);
    TB.schema.seed(db);
    return adoptNewFile(db, h);
  }

  async function openExisting() {
    let h;
    try { [h] = await showOpenFilePicker({ types: TYPES, multiple: false }); } catch (e) { if (isAbort(e)) return null; throw e; }
    return openHandle(h);
  }

  // Fallback: load a read-only copy, then force "Save as…" to a writable file.
  async function importCopy(file) {
    const { db } = loadValidated(new Uint8Array(await file.arrayBuffer()));
    let h;
    try { h = await showSaveFilePicker({ suggestedName: file.name.endsWith('.sqlite') ? file.name : 'timebox.sqlite', types: TYPES }); } catch (e) {
      db.close();
      if (isAbort(e)) return false;
      throw e;
    }
    return adoptNewFile(db, h);
  }

  // Writes db to h, then makes both current. On a failed write the current DB stays untouched.
  async function adoptNewFile(db, h) {
    let mtime;
    try { mtime = await writeTo(h, db); } catch (e) { if (db !== TB.sqlite.db) db.close(); throw e; }
    activate(db, h, mtime);
    await idbPut('handles', 'main', h);
    return true;
  }

  // ---------- Autosave ----------
  function markDirty() {
    dirty = true;
    status();
    clearTimeout(timer);
    timer = setTimeout(save, DEBOUNCE_MS);
  }

  async function save() {
    clearTimeout(timer);
    if (!handle || !dirty) return;
    if (saving) { again = true; return; }
    saving = true;
    again = false;
    status();
    try {
      const f = await handle.getFile();
      if (f.lastModified > lastKnownMtime) {
        const choice = await TB.dom.choose({
          title: 'The file changed on disk',
          text: handle.name + ' was modified outside this tab (another machine, Google Drive, or another tab). Your unsaved changes are still in memory. What should happen?',
          buttons: [
            { label: 'Reload from disk', value: 'reload' },
            { label: 'Save my version as copy…', value: 'copy' },
            { label: 'Overwrite disk', value: 'overwrite', kind: 'danger' },
          ],
        });
        if (choice === 'reload') {
          saving = false;
          dirty = false;
          await reloadFromDisk('Reloaded from disk. Your unsaved changes were discarded.');
          return;
        }
        if (choice === 'copy') {
          saving = false;
          await saveAs('-copy');
          return;
        }
        if (choice !== 'overwrite') throw new Error('file changed on disk');
      }
      dirty = false;
      lastKnownMtime = await writeTo(handle);
      savedAt = new Date();
      lastError = null;
      maybeSnapshot().catch((e) => console.warn('[TB.storage] snapshot failed', e));
    } catch (e) {
      dirty = true;
      lastError = e;
      console.error('[TB.storage] save failed', e);
    } finally {
      saving = false;
      status();
    }
    if (again && dirty && !lastError) save();
  }

  async function reloadFromDisk(msg) {
    const r = await openHandle(handle);
    if (r.state !== 'ready') {
      lastError = new Error(r.state === 'missing' ? 'File moved or deleted' : (r.message || 'reload failed'));
      if (r.state === 'missing') lastError.name = 'NotFoundError';
      status();
      return;
    }
    TB.bus.emit('toast', { text: msg });
  }

  // "Save as…": write the current DB to a new file and keep working in it.
  async function saveAs(suffix) {
    const base = handle ? handle.name.replace(/\.sqlite$/, '') : 'timebox';
    let h;
    try { h = await showSaveFilePicker({ suggestedName: base + (suffix || '') + '.sqlite', types: TYPES }); } catch (e) {
      if (isAbort(e)) { status(); return false; }
      throw e;
    }
    await adoptNewFile(TB.sqlite.db, h);
    TB.bus.emit('toast', { text: 'Saved. Now working in ' + h.name });
    return true;
  }

  // Picks up edits made elsewhere when the tab regains focus, if nothing local is pending.
  async function checkDisk() {
    if (!handle || dirty || saving || lastError) return;
    try {
      const f = await handle.getFile();
      if (f.lastModified > lastKnownMtime && !dirty && !saving) await reloadFromDisk('Reloaded changes from disk');
    } catch (e) {
      lastError = e;
      if (e.name === 'NotFoundError') lastError = Object.assign(new Error('File moved or deleted'), { name: 'NotFoundError' });
      status();
    }
  }

  // ---------- Export / import ----------
  function exportFile() {
    const blob = new Blob([TB.sqlite.exportBytes()], { type: 'application/x-sqlite3' });
    const a = TB.dom.h('a', { href: URL.createObjectURL(blob), download: 'timebox-' + D.today() + '.sqlite' });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  }

  // Replace the current DB with an imported one, after confirming with both block counts.
  async function importReplace(file) {
    let loaded;
    try { loaded = loadValidated(new Uint8Array(await file.arrayBuffer())); } catch (e) {
      await TB.dom.alert('Import failed', e.name === 'NotTimeboxError' ? file.name + ' is not a Timebox database.' : e.message);
      return false;
    }
    return replaceWith(loaded.db, 'Import ' + file.name + '?', 'Current database: ' + TB.repo.countBlocks() + ' blocks. ' + file.name + ': ' + TB.repo.countBlocks(loaded.db) + ' blocks. The current data in ' + handle.name + ' will be replaced.');
  }

  async function replaceWith(db, title, text) {
    const ok = await TB.dom.confirm(title, text, 'Replace', 'danger');
    if (!ok) { db.close(); return false; }
    const mtime = lastKnownMtime;
    activate(db, handle, mtime);
    markDirty();
    return true;
  }

  // ---------- Snapshots (one per day, last 7) ----------
  async function maybeSnapshot() {
    const key = D.today();
    if (await idbGet('snapshots', key)) return;
    await idbPut('snapshots', key, { bytes: TB.sqlite.exportBytes(), blocks: TB.repo.countBlocks(), file: handle.name, at: D.stamp() });
    const keys = (await idbKeys('snapshots')).sort();
    for (const k of keys.slice(0, Math.max(0, keys.length - SNAPSHOT_KEEP))) await idbDel('snapshots', k);
  }
  async function listSnapshots() {
    const keys = (await idbKeys('snapshots')).sort().reverse();
    const out = [];
    for (const k of keys) {
      const s = await idbGet('snapshots', k);
      out.push({ date: k, blocks: s.blocks, size: s.bytes.length, file: s.file, at: s.at });
    }
    return out;
  }
  async function restoreSnapshot(date) {
    const s = await idbGet('snapshots', date);
    if (!s) return false;
    const { db } = loadValidated(s.bytes);
    return replaceWith(db, 'Restore snapshot from ' + date + '?', 'Snapshot: ' + s.blocks + ' blocks. Current: ' + TB.repo.countBlocks() + ' blocks. The current data will be replaced (you can Export first to keep a copy).');
  }

  // ---------- Wiring ----------
  TB.bus.on('data:changed', markDirty);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden' && dirty) save(); });
  window.addEventListener('focus', checkDisk);
  window.addEventListener('beforeunload', (e) => {
    if (dirty || saving || lastError) { e.preventDefault(); e.returnValue = ''; }
  });

  TB.storage = {
    probe, reconnect, createNew, openExisting, importCopy, saveAs,
    retry: () => { lastError = null; dirty = true; return save(); },
    exportFile, importReplace, listSnapshots, restoreSnapshot,
    get fileName() { return handle ? handle.name : ''; },
  };
})();
