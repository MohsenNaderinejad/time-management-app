// Storage adapter 'gdrive': Google Identity Services token (drive.file scope) + Drive REST v3.
// The access token lives only in this closure: never in storage, the URL or logs.
// rev = md5Checksum (a content hash, so a rename does not look like a conflict).
(function () {
  'use strict';
  const SCOPE = 'https://www.googleapis.com/auth/drive.file';
  const FOLDER_MIME = 'application/vnd.google-apps.folder';
  const DB_MIME = 'application/x-sqlite3';
  const META_FIELDS = 'id,name,md5Checksum,modifiedTime,trashed,size';
  const BACKOFF_S = [2, 4, 8, 16, 32];

  let token = null;
  let hadToken = false;
  let file = null; // { id, name }
  let gisPromise = null;

  function err(name, message) { return Object.assign(new Error(message), { name }); }
  const authErr = () => err('AuthError', hadToken ? 'Tap to reconnect' : 'Tap to connect');

  // Loaded lazily, only in Drive mode. Preloaded by connect(false) so a later tap can open the popup synchronously.
  function loadGis() {
    if (window.google && google.accounts && google.accounts.oauth2) return Promise.resolve();
    if (!gisPromise) {
      gisPromise = new Promise((resolve, reject) => {
        const s = document.createElement('script');
        s.src = 'https://accounts.google.com/gsi/client';
        s.async = true;
        s.onload = resolve;
        s.onerror = () => { gisPromise = null; reject(err('OfflineError', 'Could not load Google sign-in')); };
        document.head.append(s);
      });
    }
    return gisPromise;
  }

  // Must run inside a user gesture (popup blockers, iOS).
  function requestToken(hint) {
    return new Promise((resolve, reject) => {
      const client = google.accounts.oauth2.initTokenClient({
        client_id: TB.config.GOOGLE_CLIENT_ID,
        scope: SCOPE,
        login_hint: hint || undefined,
        callback: (r) => {
          if (r.error) return reject(err('AuthError', 'Google sign-in failed: ' + r.error));
          token = r.access_token;
          hadToken = true;
          resolve();
        },
        error_callback: (e) => reject(err('AuthError', 'Google sign-in was closed' + (e && e.type ? ' (' + e.type + ')' : ''))),
      });
      client.requestAccessToken({ prompt: '' });
    });
  }

  // fetch with auth, offline detection and exponential backoff on rate limits / server errors.
  async function api(method, path, opts) {
    opts = opts || {};
    if (!token) throw authErr();
    const url = TB.config.DRIVE_BASE + path + (opts.query ? '?' + new URLSearchParams(opts.query) : '');
    for (let attempt = 0; ; attempt++) {
      if (navigator.onLine === false) throw err('OfflineError', 'Offline');
      let r;
      try {
        r = await fetch(url, { method, body: opts.body, headers: Object.assign({ Authorization: 'Bearer ' + token }, opts.headers) });
      } catch (e) {
        throw err('OfflineError', 'Offline');
      }
      if (r.ok) return opts.raw ? r : r.status === 204 ? null : r.json();
      if (r.status === 401) { token = null; throw authErr(); }
      if (r.status === 404) throw err('NotFoundError', 'The Drive file is gone');
      let reason = '';
      if (r.status === 403) { try { reason = ((await r.json()).error.errors || [])[0].reason || ''; } catch (_) { /* no body */ } }
      const retry = r.status === 429 || r.status >= 500 || /rateLimitExceeded|userRateLimitExceeded/.test(reason);
      if (!retry || attempt >= BACKOFF_S.length) throw err('SyncError', 'Drive error ' + r.status + (reason ? ' (' + reason + ')' : ''));
      await new Promise((res) => setTimeout(res, BACKOFF_S[attempt] * 1000));
    }
  }

  function list(query) {
    return api('GET', '/drive/v3/files', { query: { q: query + ' and trashed=false', fields: 'files(' + META_FIELDS + ')', spaces: 'drive', orderBy: 'modifiedTime desc' } }).then((r) => r.files);
  }

  function multipart(metadata, bytes) {
    const b = 'timebox' + Math.random().toString(36).slice(2);
    const body = new Blob(['--' + b + '\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n' + JSON.stringify(metadata) + '\r\n--' + b + '\r\nContent-Type: ' + DB_MIME + '\r\n\r\n', bytes, '\r\n--' + b + '--']);
    return api('POST', '/upload/drive/v3/files', { query: { uploadType: 'multipart', fields: META_FIELDS }, body, headers: { 'Content-Type': 'multipart/related; boundary=' + b } });
  }

  async function folderId() {
    const found = await list("appProperties has { key='timebox' and value='folder' }");
    if (found.length) return found[0].id;
    const f = await api('POST', '/drive/v3/files', {
      query: { fields: 'id' },
      body: JSON.stringify({ name: 'Timebox', mimeType: FOLDER_MIME, appProperties: { timebox: 'folder' } }),
      headers: { 'Content-Type': 'application/json' },
    });
    return f.id;
  }

  async function create(bytes, name, role) {
    return multipart({ name, parents: [await folderId()], mimeType: DB_MIME, appProperties: { timebox: role } }, bytes);
  }

  function stampName() {
    const d = new Date();
    return TB.dates.today() + '-' + TB.dates.pad2(d.getHours()) + TB.dates.pad2(d.getMinutes());
  }

  async function summary(db) {
    const s = TB.repo.getSettings(db);
    const last = TB.sqlite.get('SELECT max(updated_at) AS t FROM blocks', null, db).t;
    return { blocks: TB.repo.countBlocks(db), last: last ? last.slice(11, 16) : '—', writer: s.last_writer || '' };
  }

  TB.adapters = TB.adapters || {};
  TB.adapters.gdrive = {
    kind: 'gdrive',
    pushDelay: 8000, // Drive keeps a revision per upload: don't push on every keystroke
    recordsWriter: true,
    pulledText: 'Updated from Drive',
    discardedText: "Loaded Drive's version. This device's unsynced changes were discarded.",
    configured: () => !!TB.config.GOOGLE_CLIENT_ID,
    label: () => 'Google Drive · ' + (file ? file.name : '—'),
    get name() { return file ? file.name : ''; },
    get fileId() { return file ? file.id : null; },
    get connected() { return !!token; },
    use(f) { file = f && f.id ? { id: f.id, name: f.name } : null; },

    // → { state: 'ready' } | { state: 'prompt' } (needs a tap) | { state: 'error', message }
    async connect(interactive, hint) {
      if (!this.configured()) return { state: 'error', message: 'Google Drive sync is not configured: see README → "Set up Drive sync".' };
      try { await loadGis(); } catch (e) { return { state: 'error', message: e.message }; }
      if (token) return { state: 'ready' };
      if (!interactive) return { state: 'prompt' };
      try { await requestToken(hint); } catch (e) { return { state: 'error', message: e.message }; }
      return { state: 'ready' };
    },
    find: () => list("appProperties has { key='timebox' and value='db' }"),
    listCopies: () => list("appProperties has { key='timebox' and value='conflict' }"),
    remove: (id) => api('DELETE', '/drive/v3/files/' + encodeURIComponent(id)),
    async head(id) {
      try {
        const m = await api('GET', '/drive/v3/files/' + encodeURIComponent(id || file.id), { query: { fields: META_FIELDS } });
        return m.trashed ? null : { rev: m.md5Checksum, modified: m.modifiedTime, name: m.name };
      } catch (e) { if (e.name === 'NotFoundError') return null; throw e; }
    },
    async pull(id) {
      id = id || file.id;
      const hd = await this.head(id);
      if (!hd) throw err('NotFoundError', 'The Drive file is gone');
      const r = await api('GET', '/drive/v3/files/' + encodeURIComponent(id), { query: { alt: 'media' }, raw: true });
      return { bytes: new Uint8Array(await r.arrayBuffer()), rev: hd.rev };
    },
    // Drive has no compare-and-swap: head() runs right before the upload to keep the race window to one round trip.
    async push(bytes, baseRev) {
      const hd = await this.head();
      if (!hd) return { gone: true };
      if (hd.rev !== baseRev) return { conflict: true, rev: hd.rev };
      const m = await api('PATCH', '/upload/drive/v3/files/' + encodeURIComponent(file.id), { query: { uploadType: 'media', fields: 'md5Checksum,modifiedTime' }, body: bytes, headers: { 'Content-Type': DB_MIME } });
      return { rev: m.md5Checksum };
    },
    // New main file in Timebox/. → { rev }
    async create(bytes, name) {
      const m = await create(bytes, name || 'timebox.sqlite', 'db');
      file = { id: m.id, name: m.name };
      return { rev: m.md5Checksum };
    },
    // Listed with the conflict copies in Settings, so a pre-migration backup can be opened or restored the same way.
    pushCopy: (bytes, name) => create(bytes, name || 'timebox-conflict-' + TB.device.label.replace(/[^\w-]+/g, '_') + '-' + stampName() + '.sqlite', 'conflict'),
    signOut() {
      if (token && window.google) google.accounts.oauth2.revoke(token, () => {});
      token = null;
      hadToken = false;
    },

    // Both sides changed: show real counts from both copies. → 'both' | 'mine' | 'theirs' | ''
    async conflict() {
      const { bytes } = await this.pull();
      const remote = TB.sqlite.load(bytes);
      let here, there;
      try { here = await summary(); there = await summary(remote); } finally { remote.close(); }
      const { h } = TB.dom;
      return TB.dom.choose({
        title: 'This device and Drive both changed since the last sync',
        text: h('div', null,
          h('p', { class: 'dlg-text' }, 'This device: ' + here.blocks + ' blocks, last change ' + here.last + ' · Drive: ' + there.blocks + ' blocks, last change ' + there.last + (there.writer ? ' (' + there.writer + ')' : '')),
          h('ul', { class: 'dlg-list' },
            h('li', null, h('strong', null, 'Keep both (recommended): '), "upload this device's version as a conflict copy, then load Drive's version here. Nothing is lost; open the copy later from Settings → Conflict copies."),
            h('li', null, h('strong', null, "Keep this device's version: "), "overwrite Drive. Drive's version stays in Drive's version history."),
            h('li', null, h('strong', null, "Use Drive's version: "), "discard this device's unsynced changes."))),
        buttons: [
          { label: "Use Drive's version", value: 'theirs', kind: 'danger' },
          { label: "Keep this device's", value: 'mine' },
          { label: 'Keep both', value: 'both', kind: 'primary' },
        ],
      });
    },
    // → 'recreate' | 'pick' | ''
    gone: () => TB.dom.choose({
      title: 'The Drive file is gone',
      text: 'Timebox/' + (file ? file.name : 'timebox.sqlite') + ' was deleted or moved to the trash. Your data is still on this device.',
      buttons: [
        { label: 'Pick another', value: 'pick' },
        { label: 'Re-create it from this device', value: 'recreate', kind: 'primary' },
      ],
    }),
  };
})();
