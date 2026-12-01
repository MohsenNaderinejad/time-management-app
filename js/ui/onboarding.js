// First-run / reconnect screen: create, open, import a copy, or reconnect the stored file.
(function () {
  'use strict';
  const { h, icon } = TB.dom;
  let root = null;

  const MESSAGES = {
    denied: 'Permission denied. Pick the file again.',
    missing: 'File moved or deleted. Open it from its new place or create a new database.',
    invalid: 'Not a Timebox database.',
  };

  async function start() {
    root = document.getElementById('onboarding');
    let r;
    try { r = await TB.storage.probe(); } catch (e) { r = { state: 'error', message: e.message }; }
    if (r.state !== 'ready') render(r);
  }

  function render(r) {
    const msg = r.state === 'error' ? r.message : MESSAGES[r.state];
    const fileInput = h('input', { type: 'file', accept: '.sqlite,.db,application/x-sqlite3', hidden: true, onchange: () => {
      const f = fileInput.files[0];
      if (f) run(() => TB.storage.importCopy(f));
    } });
    root.replaceChildren(h('div', { class: 'onboarding-card', role: 'region', 'aria-label': 'Open a Timebox database' },
      h('img', { class: 'logo', src: 'assets/logo.svg', alt: '' }),
      h('h1', null, 'Timebox'),
      h('p', { class: 'muted' }, 'Your plans live in one SQLite file you own. Put it in your Google Drive folder to use it on both laptops.'),
      msg ? h('div', { class: 'onboarding-msg', role: 'alert' }, msg + (r.name ? ' (' + r.name + ')' : '')) : null,
      h('div', { class: 'onboarding-actions' },
        r.state === 'prompt' ? h('button', { class: 'btn btn-primary', type: 'button', autofocus: true, onclick: () => run(() => TB.storage.reconnect()) }, icon('link'), 'Reconnect ' + r.name) : null,
        h('button', { class: 'btn' + (r.state === 'prompt' ? '' : ' btn-primary'), type: 'button', onclick: () => run(() => TB.storage.createNew()) }, icon('plus'), 'Create new database'),
        h('button', { class: 'btn', type: 'button', onclick: () => run(() => TB.storage.openExisting()) }, icon('folder'), 'Open existing database'),
        h('button', { class: 'btn', type: 'button', onclick: () => fileInput.click() }, icon('upload'), 'Import a copy…'),
        fileInput),
      h('p', { class: 'onboarding-foot' }, 'Chrome or Edge only. "Import a copy" loads a read-only file and then asks where to save a writable one.')));
    root.hidden = false;
    const first = root.querySelector('.btn-primary');
    if (first) first.focus();
  }

  async function run(fn) {
    try {
      const r = await fn();
      if (r === false || r === null) return; // picker cancelled
      if (r && typeof r === 'object' && r.state !== 'ready') return render(r);
    } catch (e) {
      console.error(e);
      return render({ state: e.name === 'NotTimeboxError' ? 'invalid' : 'error', message: e.message });
    }
  }

  // Hide once a DB is active.
  TB.bus.on('db:ready', () => { if (root) root.hidden = true; });
  TB.bus.on('db:replaced', () => { if (root) root.hidden = true; });

  TB.onboarding = { start, show: render };
})();
