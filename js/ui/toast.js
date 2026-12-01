// Toasts and the single undo slot ("Deleted · Undo" for 8 s, also Ctrl/Cmd+Z).
(function () {
  'use strict';
  const { h } = TB.dom;
  let host = null;
  let undoSlot = null; // { label, run }

  function show(opts) {
    if (typeof opts === 'string') opts = { text: opts };
    if (!host) host = document.getElementById('toasts');
    const el = h('div', { class: 'toast' + (opts.error ? ' is-error' : ''), role: 'status' },
      h('span', null, opts.text),
      opts.action ? h('button', { type: 'button', onclick: () => { close(); opts.action.run(); } }, opts.action.label) : null);
    let t = null;
    function close() { clearTimeout(t); el.remove(); }
    host.append(el);
    while (host.children.length > 3) host.firstChild.remove();
    t = setTimeout(close, opts.ms || (opts.action ? 8000 : 3500));
    return close;
  }

  // Remember how to undo the last destructive action and offer it in a toast.
  let closeUndoToast = null;
  function offerUndo(text, run) {
    if (closeUndoToast) closeUndoToast();
    const slot = { run, fresh: true };
    undoSlot = slot;
    queueMicrotask(() => { slot.fresh = false; });
    closeUndoToast = show({ text, action: { label: 'Undo', run: () => runUndo() } });
  }
  // Any later write invalidates the slot: SQLite may reuse a deleted rowid, so restoring
  // "with the same ids" is only safe while nothing else has been written.
  TB.bus.on('data:changed', () => { if (undoSlot && !undoSlot.fresh) { undoSlot = null; if (closeUndoToast) closeUndoToast(); } });
  TB.bus.on('db:replaced', () => { undoSlot = null; });
  function runUndo() {
    if (!undoSlot) return false;
    const slot = undoSlot;
    undoSlot = null;
    if (closeUndoToast) { closeUndoToast(); closeUndoToast = null; }
    try {
      slot.run();
      show('Restored');
    } catch (e) {
      console.error(e);
      show({ text: 'Undo failed: ' + e.message, error: true });
    }
    return true;
  }

  TB.bus.on('toast', show);
  TB.toast = { show, offerUndo, runUndo, get canUndo() { return !!undoSlot; } };
})();
