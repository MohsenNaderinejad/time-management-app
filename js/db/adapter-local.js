// Storage adapter 'local': IndexedDB only, no remote copy. The orchestrator's cache is the whole store.
(function () {
  'use strict';
  TB.adapters = TB.adapters || {};
  TB.adapters.local = {
    kind: 'local',
    name: '',
    label: () => 'This device only',
    connect: async () => ({ state: 'ready' }),
    // no head/pull/push: nothing to sync
  };
})();
