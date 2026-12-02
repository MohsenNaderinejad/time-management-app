// Storage adapter 'fsaccess': the v1 File System Access file (desktop Chrome/Edge). Behavior unchanged from v1.
// rev = String(file.lastModified).
(function () {
  'use strict';
  const TYPES = [{ description: 'SQLite', accept: { 'application/x-sqlite3': ['.sqlite'] } }];
  const isAbort = (e) => e && e.name === 'AbortError';
  let handle = null;

  async function write(h, bytes) {
    const w = await h.createWritable(); // Chrome writes a temp file and swaps on close
    await w.write(bytes);
    await w.close();
    return String((await h.getFile()).lastModified);
  }

  // Pickers return null when the user cancels.
  async function pick(fn) {
    try { return await fn(); } catch (e) { if (isAbort(e)) return null; throw e; }
  }

  TB.adapters = TB.adapters || {};
  TB.adapters.fsaccess = {
    kind: 'fsaccess',
    pushDelay: 1000, // a local file: v1 saved ~1 s after a change
    pulledText: 'Reloaded changes from disk',
    available: () => typeof window.showSaveFilePicker === 'function',
    label: () => 'Local file · ' + (handle ? handle.name : '—'),
    get name() { return handle ? handle.name : ''; },

    // → { state: 'ready' | 'none' | 'prompt' | 'denied' | 'error', name?, message? }
    // interactive = true needs a user gesture (button click).
    async connect(interactive) {
      let h;
      try { h = await TB.cache.get('handles', 'main'); } catch (e) { return { state: 'error', message: 'IndexedDB unavailable: ' + e.message }; }
      if (!h) return { state: 'none' };
      let perm;
      try { perm = interactive ? await h.requestPermission({ mode: 'readwrite' }) : await h.queryPermission({ mode: 'readwrite' }); } catch (e) { return { state: 'error', message: e.message }; }
      if (perm === 'prompt') return { state: 'prompt', name: h.name };
      if (perm !== 'granted') return { state: 'denied', name: h.name };
      handle = h;
      return { state: 'ready', name: h.name };
    },
    // null when the file is gone.
    async head() {
      try { return { rev: String((await handle.getFile()).lastModified) }; } catch (e) { if (e.name === 'NotFoundError') return null; throw e; }
    },
    async pull() {
      const f = await handle.getFile();
      return { bytes: new Uint8Array(await f.arrayBuffer()), rev: String(f.lastModified) };
    },
    // Pre-check right before writing: → { rev } | { conflict: true, rev } | { gone: true }
    async push(bytes, baseRev) {
      const hd = await this.head();
      if (!hd) return { gone: true };
      if (hd.rev !== baseRev) return { conflict: true, rev: hd.rev };
      return { rev: await write(handle, bytes) };
    },
    // Makes h the current file: writes bytes to it, remembers it. → rev
    async adopt(h, bytes) {
      const rev = await write(h, bytes);
      handle = h;
      await TB.cache.put('handles', 'main', h);
      return rev;
    },
    async remember(h) { handle = h; await TB.cache.put('handles', 'main', h); },
    pickNew: (name) => pick(() => showSaveFilePicker({ suggestedName: name || 'timebox.sqlite', types: TYPES })),
    pickOpen: () => pick(async () => (await showOpenFilePicker({ types: TYPES, multiple: false }))[0]),
    // v1 conflict dialog. → 'theirs' | 'copy' | 'mine' | ''
    conflict: () => TB.dom.choose({
      title: 'The file changed on disk',
      text: handle.name + ' was modified outside this tab (another machine, Google Drive, or another tab). Your unsaved changes are still in memory. What should happen?',
      buttons: [
        { label: 'Reload from disk', value: 'theirs' },
        { label: 'Save my version as copy…', value: 'copy' },
        { label: 'Overwrite disk', value: 'mine', kind: 'danger' },
      ],
    }),
  };
})();
