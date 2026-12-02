// The save/sync status pill in the topbar. In Drive mode the whole pill is a button: tap = sync now / sign in again.
(function () {
  'use strict';
  const { h } = TB.dom;
  const D = TB.dates;
  const hhmm = (d) => (d ? D.pad2(d.getHours()) + ':' + D.pad2(d.getMinutes()) : '');

  function driveText(s) {
    if (s.state === 'error') {
      if (s.errorName === 'AuthError') return 'Sync paused · ' + s.error;
      if (s.errorName === 'OfflineError') return 'Offline · will sync';
      if (s.errorName === 'NotFoundError') return 'Drive file is gone';
      return 'Sync error · Retry';
    }
    if (s.localPending) return 'Saving…';
    if (s.pushing) return 'Syncing…';
    if (s.dirty) return 'Saved on this device';
    return 'Synced · ' + hhmm(s.savedAt);
  }

  function render(s) {
    const pill = document.getElementById('save-pill');
    if (!pill) return;
    pill.dataset.state = s.readOnly ? 'error' : s.state;
    if (s.readOnly) { pill.title = 'Timebox is open in another tab'; pill.replaceChildren(h('span', { class: 'pill-text' }, 'Read-only tab')); return; }
    if (s.mode === 'gdrive') {
      const text = driveText(s);
      // offline is expected, not an error to shout about
      if (s.errorName === 'OfflineError') pill.dataset.state = 'saving';
      pill.title = text + ' · ' + (s.fileName || '') + ' · tap to sync now';
      pill.replaceChildren(h('button', { type: 'button', class: 'pill-btn', onclick: () => TB.storage.syncNow().catch(TB.app.fail) }, text));
      return;
    }
    const text = s.state === 'saving' ? 'Saving…'
      : s.state === 'saved' ? (s.mode === 'local' ? 'Saved on this device' : 'Saved · ' + hhmm(s.savedAt))
        : 'Unsaved (error: ' + s.error + ')';
    pill.title = text + (s.fileName ? ' · ' + s.fileName : '');
    if (s.state !== 'error') pill.replaceChildren(h('span', { class: 'pill-text' }, text));
    else {
      pill.replaceChildren(h('span', { class: 'pill-text' }, text + ' '),
        s.missing && s.mode === 'fsaccess'
          ? h('button', { type: 'button', onclick: () => TB.storage.saveAs().catch(TB.app.fail) }, 'Save as…')
          : h('button', { type: 'button', onclick: () => TB.storage.retry() }, 'Retry'));
    }
  }

  TB.bus.on('save:status', render);
})();
