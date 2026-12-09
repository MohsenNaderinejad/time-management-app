// Multi-step undo/redo over the change log: a session stack of the last 50 actions (Ctrl/Cmd+Z, Ctrl/Cmd+Shift+Z,
// Ctrl+Y, toast Undo, the Changes panel). Each undo is itself a logged group, so it syncs and can be redone.
(function () {
  'use strict';
  const MAX = 50;
  let undos = []; // group ids to revert, newest last
  let redos = []; // ids of undo groups to revert (= redo)

  TB.bus.on('change:group', (g) => {
    if (g.kind === 'undo' || g.kind === 'redo') return;
    undos.push(g.id);
    if (undos.length > MAX) undos.shift();
    redos = [];
  });
  TB.bus.on('db:replaced', () => { undos = []; redos = []; }); // another file: these ids mean nothing there

  // Reverts gid (default: the newest action). → true when there was something to try.
  // sideOnly: Undo pushes only (keep my change, revert what the app moved).
  function undo(gid, sideOnly) {
    if (gid == null) gid = undos[undos.length - 1];
    if (gid == null) return false;
    try {
      const id = TB.repo.revert(gid, sideOnly);
      undos = undos.filter((x) => x !== gid);
      redos.push(id);
      TB.toast.show({ text: sideOnly ? 'Pushes undone' : 'Undone', action: { label: 'Redo', run: () => redo(id) } });
    } catch (e) {
      TB.toast.show({ text: e.message, error: true });
    }
    return true;
  }
  function redo(uid) {
    if (uid == null) uid = redos[redos.length - 1];
    if (uid == null) return false;
    try {
      const id = TB.repo.revert(uid);
      redos = redos.filter((x) => x !== uid);
      undos.push(id);
    } catch (e) {
      TB.toast.show({ text: e.message, error: true });
    }
    return true;
  }

  // "Deleted 'X' · Undo" for the action that just happened. One such toast at a time, so Undo is never ambiguous.
  let closeOffer = null;
  function offer(text) {
    const gid = undos[undos.length - 1];
    if (closeOffer) closeOffer();
    closeOffer = TB.toast.show({ text, action: gid == null ? null : { label: 'Undo', run: () => undo(gid) } });
  }

  TB.undo = { undo, redo, offer, get canUndo() { return undos.length > 0; }, get canRedo() { return redos.length > 0; } };
  TB.toast.runUndo = () => undo(); // older callers and tests
})();
