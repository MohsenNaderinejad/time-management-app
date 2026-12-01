// Tiny pub/sub. UI modules talk only through these events:
// data:changed, view:changed, selection:changed, settings:changed, db:ready, db:replaced, save:status
(function () {
  'use strict';
  const handlers = new Map();
  TB.bus = {
    on(evt, fn) {
      if (!handlers.has(evt)) handlers.set(evt, new Set());
      handlers.get(evt).add(fn);
      return () => TB.bus.off(evt, fn);
    },
    off(evt, fn) {
      const set = handlers.get(evt);
      if (set) set.delete(fn);
    },
    emit(evt, payload) {
      const set = handlers.get(evt);
      if (!set) return;
      for (const fn of [...set]) {
        try { fn(payload); } catch (e) { console.error('[TB.bus] handler for ' + evt + ' failed', e); }
      }
    },
  };
})();
