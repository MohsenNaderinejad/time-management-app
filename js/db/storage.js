// Storage orchestrator: the open DB lives in memory, is saved to the IndexedDB cache ~800 ms after a change
// (crash-safe local save) and pushed to the adapter's remote copy after adapter.pushDelay.
// Adapters: TB.adapters.fsaccess | local | gdrive. One writer tab per device (Web Locks).
// Emits: db:ready (first DB of the session), db:replaced (DB swapped), save:status, storage:readonly, toast.
(function () {
  'use strict';
  const D = TB.dates;
  const C = TB.cache;
  const A = TB.adapters;
  const LOCAL_MS = 800;
  const SNAPSHOT_KEEP = 7;

  let adapter = null;
  let meta = {};              // { mode, fileId, fileName, baseRev, dirty, lastPushAt, lastPullAt }
  let writes = 0;             // bumped by every change; a push clears dirty only if no change happened meanwhile
  let localTimer = null;
  let pushTimer = null;
  let localPending = false;
  let pushing = false;
  let again = false;
  let lastError = null;
  let savedAt = null;
  let started = false;
  let readOnly = false;
  let releaseLock = null;
  let askedPersist = false;
  let backupDone = Promise.resolve(); // a pushed file never replaces the remote before its pre-migration copy exists
  let driveBackup = null;             // { bytes, name }: pre-migration copy still to upload before the first Drive push

  // ---------- Sync decision ----------
  // Why this never loses data silently:
  // - Local data is discarded only by 'pull' (or the user choosing Drive's / the disk's version). 'pull' happens
  //   only when dirty = false, i.e. every local change was already pushed: local is a prefix of the remote history.
  // - Remote data is overwritten only by 'push' (or the user choosing "keep mine"). 'push' happens only when
  //   remoteRev = baseRev, i.e. the remote is exactly the version local changes were built on, so its content
  //   is already contained in the local copy.
  // - Every other case ('conflict', 'gone') goes to a human.
  function decide(local, remote) {
    if (!remote) return 'gone';
    if (remote.rev === local.baseRev) return local.dirty ? 'push' : 'none';
    return local.dirty ? 'conflict' : 'pull';
  }

  // ---------- Helpers ----------
  function notTimebox() {
    const e = new Error('Not a Timebox database');
    e.name = 'NotTimeboxError';
    return e;
  }
  function gone() {
    return Object.assign(new Error('File moved or deleted'), { name: 'NotFoundError' });
  }
  // Offline / Drive hiccups: retried on the next trigger, never a reason to stop checking.
  const transient = (e) => e && (e.name === 'OfflineError' || e.name === 'SyncError');
  const quiet = (e) => transient(e) || (e && e.name === 'AuthError');

  // Validates and migrates bytes into a new connection (not yet current).
  // kind = the adapter kind when these bytes are the working file (not an import or a preview). Then:
  // - pending migrations keep the untouched bytes first (snapshot + Drive copy or download);
  // - a file from a newer Timebox opens read-only, unmigrated, and is never pushed (an old cached shell must not damage it).
  // Imports of a newer file throw NewerSchemaError instead.
  function loadValidated(bytes, kind) {
    let db;
    try { db = TB.sqlite.load(bytes); } catch (_) { throw notTimebox(); }
    if (!TB.schema.hasSchema(db)) { db.close(); throw notTimebox(); }
    const from = TB.schema.currentVersion(db);
    if (kind && from > TB.schema.LATEST) {
      readOnly = true;
      TB.bus.emit('storage:newer');
      return { db, migrated: 0 };
    }
    if (kind && from < TB.schema.LATEST) backupDone = keepPreMigration(bytes, from + 1, TB.repo.countBlocks(db), kind);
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
    else if (localPending || pushing || (meta.dirty && adapter && adapter.push)) state = 'saving';
    TB.bus.emit('save:status', { state, savedAt, mode: adapter && adapter.kind, readOnly, dirty: !!meta.dirty, pushing, localPending, errorName: lastError && lastError.name, error: lastError && lastError.message, missing: lastError && lastError.name === 'NotFoundError', fileName: adapter && adapter.name });
  }

  // Makes db current. First time emits db:ready, after that db:replaced.
  function activate(db, ad, rev, dirty) {
    TB.sqlite.use(db);
    adapter = ad;
    meta = Object.assign({}, meta, { mode: ad.kind, fileId: ad.fileId || null, fileName: ad.name, baseRev: rev, dirty: !!dirty });
    lastError = null;
    savedAt = new Date();
    status();
    TB.bus.emit(started ? 'db:replaced' : 'db:ready');
    started = true;
  }

  // Cache the current DB without marking it changed (after open / pull).
  function persist() {
    return C.saveState(TB.sqlite.exportBytes(), Object.assign({}, meta)).catch((e) => console.warn('[TB.storage] cache write failed', e));
  }

  // ---------- Launch flow ----------
  // → { state: 'none'|'ready'|'prompt'|'denied'|'missing'|'invalid'|'error', name?, message? }
  async function probe() {
    try { meta = (await C.get('state', 'meta')) || {}; } catch (e) { return { state: 'error', message: 'IndexedDB unavailable: ' + e.message }; }
    if (!(await lock())) {
      readOnly = true;
      TB.bus.emit('storage:readonly', true);
    }
    const mode = meta.mode || 'fsaccess'; // v1 installs have a stored handle but no meta
    if (mode === 'fsaccess') {
      const r = await A.fsaccess.connect(false);
      return r.state === 'ready' ? openRemote(A.fsaccess) : r;
    }
    const bytes = await C.get('state', 'bytes');
    if (!bytes || !A[mode]) return { state: 'none' };
    if (mode === 'gdrive') A.gdrive.use({ id: meta.fileId, name: meta.fileName });
    // Open the cached copy right away (instant, offline); syncing happens afterwards.
    const { db, migrated } = loadValidated(bytes, mode);
    activate(db, A[mode], meta.baseRev, meta.dirty);
    if (migrated) markChanged();
    if (adapter.head) background();
    return { state: 'ready' };
  }

  // Connect without a gesture; without a token the app keeps running from the cache ("Sync paused · Tap to connect").
  async function background() {
    const r = await adapter.connect(false);
    if (r.state === 'ready') return sync();
    lastError = r.state === 'prompt' ? Object.assign(new Error('Tap to connect'), { name: 'AuthError' }) : new Error(r.message);
    status();
  }

  // The sync pill / "Sync now": sign in again if needed (this is the user gesture), then sync.
  async function syncNow() {
    if (!adapter || !adapter.head) return;
    if (adapter.connect && !adapter.connected) {
      const r = await adapter.connect(true);
      if (r.state !== 'ready') { lastError = Object.assign(new Error(r.message || 'Tap to connect'), { name: 'AuthError' }); status(); return; }
    }
    if (lastError && lastError.name !== 'NotFoundError') lastError = null;
    status();
    return sync();
  }
  function sync() { return meta.dirty ? push() : check(); }

  // Needs a user gesture (button click), never call on load.
  async function reconnect() {
    const r = await A.fsaccess.connect(true);
    return r.state === 'ready' ? openRemote(A.fsaccess) : r;
  }

  async function openRemote(ad) {
    try {
      const { bytes, rev } = await ad.pull();
      const { db, migrated } = loadValidated(bytes, ad.kind);
      activate(db, ad, rev);
      await persist();
      if (migrated) markChanged();
      return { state: 'ready' };
    } catch (e) {
      if (e.name === 'NotFoundError') return { state: 'missing', name: ad.name };
      if (e.name === 'NotTimeboxError') return { state: 'invalid', name: ad.name };
      return { state: 'error', message: e.message };
    }
  }

  // ---------- fsaccess entry points (pickers) ----------
  async function createNew() {
    const h = await A.fsaccess.pickNew();
    if (!h) return false;
    const db = TB.sqlite.load();
    TB.schema.migrate(db);
    TB.schema.seed(db);
    return adoptNewFile(db, h);
  }

  async function openExisting() {
    const h = await A.fsaccess.pickOpen();
    if (!h) return null;
    try {
      const f = await h.getFile();
      const { db, migrated } = loadValidated(new Uint8Array(await f.arrayBuffer()), 'fsaccess');
      await A.fsaccess.remember(h);
      activate(db, A.fsaccess, String(f.lastModified));
      await persist();
      if (migrated) markChanged();
      return { state: 'ready' };
    } catch (e) {
      if (e.name === 'NotFoundError') return { state: 'missing', name: h.name };
      if (e.name === 'NotTimeboxError') return { state: 'invalid', name: h.name };
      return { state: 'error', message: e.message };
    }
  }

  // Fallback: load a read-only copy, then force "Save as…" to a writable file.
  async function importCopy(file) {
    const { db } = loadValidated(new Uint8Array(await file.arrayBuffer()));
    let h;
    try { h = await A.fsaccess.pickNew(file.name.endsWith('.sqlite') ? file.name : 'timebox.sqlite'); } catch (e) { db.close(); throw e; }
    if (!h) { db.close(); return false; }
    return adoptNewFile(db, h);
  }

  // Writes db to h, then makes both current. On a failed write the current DB stays untouched.
  async function adoptNewFile(db, h) {
    let rev;
    try { rev = await A.fsaccess.adopt(h, TB.sqlite.exportBytes(db)); } catch (e) { if (db !== TB.sqlite.db) db.close(); throw e; }
    activate(db, A.fsaccess, rev);
    await persist();
    return true;
  }

  // "Save as…": write the current DB to a new file and keep working in it.
  async function saveAs(suffix) {
    const base = (A.fsaccess.name || 'timebox').replace(/\.sqlite$/, '');
    const h = await A.fsaccess.pickNew(base + (suffix || '') + '.sqlite');
    if (!h) { status(); return false; }
    await adoptNewFile(TB.sqlite.db, h);
    TB.bus.emit('toast', { text: 'Saved. Now working in ' + h.name });
    return true;
  }

  // 'local' mode: a database kept only in this browser. Fresh, or from a backup .sqlite (File).
  async function startLocal(file) {
    let db;
    if (file) db = loadValidated(new Uint8Array(await file.arrayBuffer())).db;
    else { db = TB.sqlite.load(); TB.schema.migrate(db); TB.schema.seed(db); }
    activate(db, A.local, null);
    await persist();
    return true;
  }

  // ---------- gdrive entry points ----------
  // Sign in (needs a tap), then find Timebox/timebox.sqlite.
  // → { state: 'ready' | 'drive-empty' | 'drive-pick', files? } | { state: 'error', message }
  async function startDrive() {
    const r = await A.gdrive.connect(true);
    if (r.state !== 'ready') return r.state === 'prompt' ? { state: 'error', message: 'Google sign-in needs a tap.' } : r;
    const files = await A.gdrive.find();
    if (files.length === 0) return { state: 'drive-empty' };
    if (files.length === 1) return openDrive(files[0]);
    return { state: 'drive-pick', files }; // never guess between several
  }
  function openDrive(f) {
    A.gdrive.use(f);
    return openRemote(A.gdrive);
  }
  // Create the Drive file from a fresh database, or from an uploaded .sqlite (File).
  async function createInDrive(file) {
    let db;
    if (file) db = loadValidated(new Uint8Array(await file.arrayBuffer())).db;
    else { db = TB.sqlite.load(); TB.schema.migrate(db); TB.schema.seed(db); }
    let r;
    try { r = await A.gdrive.create(TB.sqlite.exportBytes(db)); } catch (e) { db.close(); throw e; }
    activate(db, A.gdrive, r.rev);
    await persist();
    return { state: 'ready' };
  }

  // Settings → Storage → "Switch to Google Drive sync" (from a local file or this-device mode). Needs a tap.
  // → { name, from } or false when cancelled.
  async function switchToDrive() {
    const r = await A.gdrive.connect(true);
    if (r.state !== 'ready') throw new Error(r.message || 'Google sign-in needs a tap.');
    if (localPending) await saveLocal();
    const from = adapter.kind;
    const w = writes;
    const bytes = TB.sqlite.exportBytes();
    const existing = await A.gdrive.find();
    let rev;
    if (existing.length) {
      const f = existing[0]; // newest first
      const ok = await TB.dom.confirm('Drive already has a Timebox file',
        f.name + ' in Drive was last changed ' + new Date(f.modifiedTime).toLocaleString() + '. Replace it with the data open here (' + TB.repo.countBlocks() + ' blocks)? Drive keeps the old content in its version history.', 'Replace it', 'danger');
      if (!ok) return false;
      A.gdrive.use(f);
      const hd = await A.gdrive.head();
      const p = await A.gdrive.push(bytes, hd && hd.rev);
      if (!p.rev) throw new Error('The Drive file changed during the switch. Try again.');
      rev = p.rev;
    } else {
      // A v1 file may sit in the Drive desktop folder: a different name avoids two look-alike files.
      rev = (await A.gdrive.create(bytes, from === 'fsaccess' ? 'timebox-sync.sqlite' : 'timebox.sqlite')).rev;
    }
    adapter = A.gdrive; // the fs handle stays in IndexedDB, so switching back stays possible
    meta = Object.assign({}, meta, { mode: 'gdrive', fileId: A.gdrive.fileId, fileName: A.gdrive.name, baseRev: rev, dirty: writes !== w, lastPushAt: D.stamp() });
    lastError = null;
    savedAt = new Date();
    await persist();
    status();
    return { name: A.gdrive.name, from };
  }

  // Revoke the token; optionally drop this browser's copy. Unsynced changes are pushed first when possible.
  async function signOut() {
    try { await flush(); } catch (_) { /* reported below */ }
    const unsynced = meta.dirty;
    A.gdrive.signOut();
    lastError = Object.assign(new Error('Tap to connect'), { name: 'AuthError' });
    status();
    const clear = await TB.dom.confirm('Signed out of Google Drive',
      (unsynced ? 'This device has changes that are NOT in Drive yet; removing the local copy loses them. ' : 'Everything is in Drive. ') + 'Also remove Timebox data from this browser? Keep it to keep working offline and sync after signing in again.',
      'Remove from this browser', 'danger');
    if (!clear) return;
    await C.del('state', 'bytes');
    await C.del('state', 'meta');
    readOnly = true; // nothing may write the cache back before the reload
    location.reload();
  }

  // Conflict copies in Drive (Settings).
  const listCopies = () => A.gdrive.listCopies();
  async function copyDb(f) {
    const { bytes } = await A.gdrive.pull(f.id);
    return loadValidated(bytes).db;
  }
  async function previewCopy(f) {
    const db = await copyDb(f);
    let text;
    try { text = f.name + ': ' + TB.repo.countBlocks(db) + ' blocks, ' + TB.sqlite.get('SELECT count(*) AS n FROM tasks', null, db).n + ' tasks, saved ' + new Date(f.modifiedTime).toLocaleString() + '. Current: ' + TB.repo.countBlocks() + ' blocks.'; } finally { db.close(); }
    await TB.dom.alert('Conflict copy (read-only)', text);
  }
  async function replaceWithCopy(f) {
    const db = await copyDb(f);
    return replaceWith(db, 'Replace current data with ' + f.name + '?', f.name + ': ' + TB.repo.countBlocks(db) + ' blocks. Current: ' + TB.repo.countBlocks() + ' blocks. The current data is replaced and synced to Drive (Drive keeps the old version in its history).');
  }
  async function deleteCopy(f) {
    if (!(await TB.dom.confirm('Delete ' + f.name + '?', 'The conflict copy is deleted from Drive (it stays in the Drive trash only if Drive keeps it there).', 'Delete', 'danger'))) return false;
    await A.gdrive.remove(f.id);
    return true;
  }

  // ---------- Save path ----------
  function markChanged() {
    if (!adapter || readOnly) return;
    writes++;
    meta.dirty = true;
    localPending = true;
    status();
    clearTimeout(localTimer);
    localTimer = setTimeout(saveLocal, LOCAL_MS);
    if (adapter.push) {
      clearTimeout(pushTimer);
      pushTimer = setTimeout(push, adapter.pushDelay);
    }
  }

  // Crash-safe local save: bytes + meta to IndexedDB in one transaction.
  async function saveLocal() {
    clearTimeout(localTimer);
    if (!localPending) return;
    localPending = false;
    if (!adapter.push) meta.dirty = false; // nothing to push: the cache is the store
    try {
      await C.saveState(TB.sqlite.exportBytes(), Object.assign({}, meta));
      if (!adapter.push) { savedAt = new Date(); lastError = null; }
      maybeSnapshot().catch((e) => console.warn('[TB.storage] snapshot failed', e));
      if (!askedPersist && navigator.storage && navigator.storage.persist) { askedPersist = true; navigator.storage.persist().catch(() => {}); }
    } catch (e) {
      localPending = true;
      lastError = e;
      console.error('[TB.storage] local save failed', e);
    }
    status();
  }

  async function push() {
    clearTimeout(pushTimer);
    if (!adapter || !adapter.push || !meta.dirty || readOnly) return;
    if (pushing) { again = true; return; }
    pushing = true;
    again = false;
    status();
    // Lets the other device's conflict dialog say who wrote last. This write is part of the push, not a new change.
    if (adapter.recordsWriter) TB.repo.setSettings({ last_writer: TB.device.label, last_write_at: D.stamp() });
    const w = writes;
    try {
      await backupDone;
      if (driveBackup && adapter.kind === 'gdrive') {
        await adapter.pushCopy(driveBackup.bytes, driveBackup.name);
        TB.bus.emit('toast', { text: 'Backup saved in Drive: ' + driveBackup.name });
        driveBackup = null;
      }
      if (localPending) await saveLocal(); // the cache is never behind the remote
      const r = await adapter.push(TB.sqlite.exportBytes(), meta.baseRev);
      if (r.gone) {
        pushing = false;
        await resolveGone();
        return;
      }
      if (r.conflict) {
        pushing = false;
        await resolveConflict(r.rev);
        return;
      }
      meta.baseRev = r.rev;
      if (writes === w) meta.dirty = false;
      meta.lastPushAt = D.stamp();
      savedAt = new Date();
      lastError = null;
      await C.put('state', 'meta', Object.assign({}, meta));
    } catch (e) {
      lastError = e;
      if (!quiet(e)) console.error('[TB.storage] save failed', e.name, e.message);
    } finally {
      pushing = false;
      status();
    }
    if ((again || meta.dirty) && !lastError && writes !== w) push();
  }

  // Both sides changed. The adapter asks the human. → choice handled here.
  async function resolveConflict(remoteRev) {
    const choice = await adapter.conflict();
    if (choice === 'theirs') {
      meta.dirty = false;
      await pullAndActivate(adapter.discardedText || 'Reloaded from disk. Your unsaved changes were discarded.');
    } else if (choice === 'both') {
      await adapter.pushCopy(TB.sqlite.exportBytes());
      meta.dirty = false;
      await pullAndActivate("Kept both: this device's version is saved as a conflict copy in Drive.");
    } else if (choice === 'mine') {
      meta.baseRev = remoteRev; // overwrite exactly the version the human saw
      await push();
    } else if (choice === 'copy') {
      await saveAs('-copy');
    } else {
      lastError = new Error('file changed on disk');
      status();
    }
  }

  // The remote file was deleted or trashed (gdrive asks; fsaccess shows the v1 error with "Save as…").
  async function resolveGone() {
    if (!adapter.gone) { lastError = gone(); status(); return; }
    const choice = await adapter.gone();
    if (choice === 'recreate') {
      const w = writes;
      const r = await adapter.create(TB.sqlite.exportBytes());
      meta = Object.assign(meta, { fileId: adapter.fileId, fileName: adapter.name, baseRev: r.rev, dirty: writes !== w });
      lastError = null;
      await C.put('state', 'meta', Object.assign({}, meta));
      status();
    } else if (choice === 'pick') {
      TB.onboarding.show({ state: 'drive-pick', files: await adapter.find() });
    } else {
      lastError = gone();
      status();
    }
  }

  async function pullAndActivate(msg) {
    try {
      const { bytes, rev } = await adapter.pull();
      const { db, migrated } = loadValidated(bytes, adapter.kind);
      activate(db, adapter, rev);
      meta.lastPullAt = D.stamp();
      await persist();
      if (migrated) markChanged();
      TB.bus.emit('toast', { text: msg });
    } catch (e) {
      lastError = e.name === 'NotFoundError' ? gone() : e;
      status();
    }
  }

  // Picks up changes made elsewhere when nothing local is pending.
  let checking = false, lastCheck = 0;
  async function check() {
    if (checking || !adapter || !adapter.head || meta.dirty || pushing || readOnly) return;
    if (lastError && !transient(lastError)) return;
    checking = true;
    lastCheck = Date.now();
    try {
      const hd = await adapter.head();
      if (meta.dirty || pushing) return;
      if (lastError) { lastError = null; status(); }
      const d = decide(meta, hd);
      if (d === 'pull') await pullAndActivate(adapter.pulledText);
      else if (d === 'gone') await resolveGone();
    } catch (e) {
      lastError = e.name === 'NotFoundError' ? gone() : e;
      if (!quiet(e)) console.warn('[TB.storage] check failed', e.name, e.message);
      status();
    } finally {
      checking = false;
    }
  }
  // Periodic check (one small metadata request): only on screen and online, and never under an open
  // dialog or a drag, so a pull can't swap the data out from under an edit in progress.
  setInterval(() => {
    if (Date.now() - lastCheck < TB.config.SYNC_CHECK_MS || document.visibilityState !== 'visible' || !navigator.onLine) return;
    if (document.querySelector('dialog[open]') || (TB.drag && TB.drag.active)) return;
    check();
  }, 1000);

  // Save everything now (before handing the tab over, closing, or updating the app).
  async function flush() {
    if (localPending) await saveLocal();
    if (meta.dirty) await push();
  }

  // ---------- One writer per device ----------
  const channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel('timebox') : null;
  function lock() {
    if (!navigator.locks) return Promise.resolve(true);
    return new Promise((resolve) => {
      navigator.locks.request('timebox-writer', { ifAvailable: true }, (l) => {
        resolve(!!l);
        if (l) return new Promise((r) => { releaseLock = r; }); // held until this tab hands over or closes
      });
    });
  }
  if (channel) {
    channel.onmessage = async (e) => {
      if (e.data !== 'release' || !releaseLock) return;
      try { await flush(); } catch (_) { /* the cache already holds every change */ }
      readOnly = true;
      TB.bus.emit('storage:readonly', true);
      status();
      releaseLock();
      releaseLock = null;
    };
  }
  // "Use this tab instead": ask the writer to flush and let go, then reload as the writer.
  async function takeOver() {
    if (channel) channel.postMessage('release');
    await navigator.locks.request('timebox-writer', () => {});
    location.reload();
  }

  // ---------- Export / import ----------
  function exportFile() { download(TB.sqlite.exportBytes(), 'timebox-' + D.today() + '.sqlite'); }
  function download(bytes, name, type) {
    const blob = new Blob([bytes], { type: type || 'application/x-sqlite3' });
    const a = TB.dom.h('a', { href: URL.createObjectURL(blob), download: name });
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
    return replaceWith(loaded.db, 'Import ' + file.name + '?', 'Current database: ' + TB.repo.countBlocks() + ' blocks. ' + file.name + ': ' + TB.repo.countBlocks(loaded.db) + ' blocks. The current data in ' + (adapter.name || 'this device') + ' will be replaced.');
  }

  async function replaceWith(db, title, text) {
    const ok = await TB.dom.confirm(title, text, 'Replace', 'danger');
    if (!ok) { db.close(); return false; }
    activate(db, adapter, meta.baseRev);
    markChanged();
    return true;
  }

  // v = the first migration about to run. Drive mode uploads the copy right before the first push; other modes download it.
  async function keepPreMigration(bytes, v, blocks, kind) {
    const name = 'timebox-pre-v' + v + '-' + D.today() + '.sqlite';
    if (kind === 'gdrive') driveBackup = { bytes, name };
    else { download(bytes, name); TB.bus.emit('toast', { text: 'Backup downloaded: ' + name }); }
    try { await C.put('snapshots', D.today() + '-pre-v' + v, { bytes, blocks, file: name, at: D.stamp() }); } catch (e) { console.warn('[TB.storage] pre-migration snapshot failed', e); }
  }

  // ---------- Snapshots (one per day, last 7) ----------
  async function maybeSnapshot() {
    const key = D.today();
    if (await C.get('snapshots', key)) return;
    await C.put('snapshots', key, { bytes: TB.sqlite.exportBytes(), blocks: TB.repo.countBlocks(), file: adapter.name || adapter.label(), at: D.stamp() });
    const keys = (await C.keys('snapshots')).filter((k) => !k.includes('-pre-v')).sort(); // pre-migration copies are kept
    for (const k of keys.slice(0, Math.max(0, keys.length - SNAPSHOT_KEEP))) await C.del('snapshots', k);
  }
  async function listSnapshots() {
    const keys = (await C.keys('snapshots')).sort().reverse();
    const out = [];
    for (const k of keys) {
      const s = await C.get('snapshots', k);
      out.push({ date: k, blocks: s.blocks, size: s.bytes.length, file: s.file, at: s.at });
    }
    return out;
  }
  async function restoreSnapshot(date) {
    const s = await C.get('snapshots', date);
    if (!s) return false;
    const { db } = loadValidated(s.bytes);
    return replaceWith(db, 'Restore snapshot from ' + date + '?', 'Snapshot: ' + s.blocks + ' blocks. Current: ' + TB.repo.countBlocks() + ' blocks. The current data will be replaced (you can Export first to keep a copy).');
  }

  // ---------- Wiring ----------
  const pushNow = () => { if (localPending) saveLocal(); if (meta.dirty) push(); };
  TB.bus.on('data:changed', markChanged);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') pushNow(); });
  window.addEventListener('pagehide', pushNow);
  window.addEventListener('online', () => { if (adapter && adapter.head) sync(); });
  window.addEventListener('focus', check);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') check(); });
  window.addEventListener('beforeunload', (e) => {
    // The local file is the only copy in fsaccess mode; elsewhere the cache already holds every saved change.
    const risky = localPending || (adapter && adapter.kind === 'fsaccess' && (meta.dirty || lastError));
    if (risky && !readOnly) { e.preventDefault(); e.returnValue = ''; }
  });

  TB.storage = {
    probe, reconnect, createNew, openExisting, importCopy, saveAs, startLocal, startDrive, openDrive, createInDrive, syncNow,
    retry: () => { lastError = null; if (!adapter.push) { localPending = true; return saveLocal(); } meta.dirty = true; return push(); },
    exportFile, download, importReplace, listSnapshots, restoreSnapshot, flush, takeOver, decide,
    switchToDrive, signOut, listCopies, previewCopy, replaceWithCopy, deleteCopy,
    get fileName() { return adapter ? adapter.name : ''; },
    get mode() { return adapter ? adapter.kind : null; },
    get label() { return adapter ? adapter.label() : ''; },
    get readOnly() { return readOnly; },
  };
})();
