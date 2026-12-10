// First-run / reconnect screen. Panels: 'start' (pick a storage mode), 'fs' (v1 local-file flow),
// 'drive-empty' (no file in Drive yet), 'drive-pick' (several files: let the human pick).
(function () {
  'use strict';
  const { h, icon } = TB.dom;
  let root = null;

  const MESSAGES = {
    denied: 'Permission denied. Pick the file again.',
    missing: 'File moved or deleted. Open it from its new place or create a new database.',
    invalid: 'Not a Timebox database.',
  };
  const FS_STATES = ['prompt', 'denied', 'missing'];

  async function start() {
    root = document.getElementById('onboarding');
    let r;
    try { r = await TB.storage.probe(); } catch (e) { r = { state: 'error', message: e.message }; }
    if (r.state !== 'ready') render(Object.assign({ panel: FS_STATES.includes(r.state) || r.state === 'invalid' ? 'fs' : 'start' }, r));
  }

  function fileInput(onFile) {
    const el = h('input', { type: 'file', accept: '.sqlite,.db,application/x-sqlite3', hidden: true, onchange: () => { if (el.files[0]) onFile(el.files[0]); } });
    return el;
  }

  // A big choice button: title + one line of explanation.
  function choice(label, sub, onclick, opts) {
    opts = opts || {};
    return h('button', { class: 'btn onboarding-choice' + (opts.primary ? ' btn-primary' : ''), type: 'button', disabled: opts.disabled, onclick },
      opts.icon ? icon(opts.icon) : null,
      h('span', { class: 'onboarding-choice-text' }, h('strong', null, label), sub ? h('span', null, sub) : null));
  }
  const back = () => h('button', { class: 'btn btn-ghost', type: 'button', onclick: () => render({ panel: 'start' }) }, icon('left'), 'Back');

  function panelStart() {
    const drive = TB.adapters.gdrive;
    const backup = fileInput((f) => run(() => TB.storage.startLocal(f)));
    return [
      h('p', { class: 'muted' }, 'Plan your days in time blocks. Where should your data live?'),
      h('div', { class: 'onboarding-actions' },
        choice('Sync with Google Drive', drive.configured() ? 'Works on your phone and laptops. Your data stays in your own Drive.' : 'Not configured: see README → "Set up Drive sync".',
          () => run(() => TB.storage.startDrive()), { primary: true, icon: 'link', disabled: !drive.configured() }),
        choice('Keep it on this device only', 'No account. Nothing leaves this browser. You can switch to Drive later.', () => run(() => TB.storage.startLocal()), { icon: 'download' }),
        TB.adapters.fsaccess.available() ? choice('Use a local file', 'Desktop Chrome or Edge: one .sqlite file you pick (v1 mode).', () => render({ panel: 'fs' }), { icon: 'file' }) : null),
      drive.configured() ? h('p', { class: 'onboarding-foot' }, 'Already using a .sqlite file on your laptop? Open Timebox there first and choose Settings → "Switch to Google Drive sync". This app can only see Drive files it made itself, so it can\'t find the laptop\'s file on its own.') : null,
      h('button', { class: 'onboarding-link', type: 'button', onclick: () => backup.click() }, 'Import a backup (.sqlite)'),
      h('p', { class: 'onboarding-guide' }, 'New here? Read how to use it: ',
        h('a', { href: 'https://github.com/MohsenNaderinejad/time-management-app/blob/main/docs/guide.en.md', target: '_blank', rel: 'noopener' }, 'English'), ' · ',
        h('a', { href: 'https://github.com/MohsenNaderinejad/time-management-app/blob/main/docs/guide.fa.md', target: '_blank', rel: 'noopener', lang: 'fa' }, 'فارسی')),
      backup,
    ];
  }

  // v1 flow, unchanged: create / open / reconnect / import a copy.
  function panelFs(r) {
    const copy = fileInput((f) => run(() => TB.storage.importCopy(f), 'fs'));
    return [
      h('p', { class: 'muted' }, 'Your plans live in one SQLite file you own. Put it in your Google Drive folder to use it on both laptops.'),
      h('div', { class: 'onboarding-actions' },
        r.state === 'prompt' ? h('button', { class: 'btn btn-primary', type: 'button', autofocus: true, onclick: () => run(() => TB.storage.reconnect(), 'fs') }, icon('link'), 'Reconnect ' + r.name) : null,
        h('button', { class: 'btn' + (r.state === 'prompt' ? '' : ' btn-primary'), type: 'button', onclick: () => run(() => TB.storage.createNew(), 'fs') }, icon('plus'), 'Create new database'),
        h('button', { class: 'btn', type: 'button', onclick: () => run(() => TB.storage.openExisting(), 'fs') }, icon('folder'), 'Open existing database'),
        h('button', { class: 'btn', type: 'button', onclick: () => copy.click() }, icon('upload'), 'Import a copy…'),
        copy),
      h('p', { class: 'onboarding-foot' }, '"Import a copy" loads a read-only file and then asks where to save a writable one.'),
      back(),
    ];
  }

  function panelDriveEmpty() {
    const up = fileInput((f) => run(() => TB.storage.createInDrive(f), 'drive-empty'));
    return [
      h('p', { class: 'muted' }, 'Signed in. There is no Timebox file in your Drive yet.'),
      h('div', { class: 'onboarding-actions' },
        choice('Create Timebox/timebox.sqlite in Drive', 'Start fresh with the default categories.', () => run(() => TB.storage.createInDrive(), 'drive-empty'), { primary: true, icon: 'plus' }),
        choice('Upload my existing file', 'Pick a timebox .sqlite; it becomes the Drive copy.', () => up.click(), { icon: 'upload' }),
        up),
      back(),
    ];
  }

  function panelDrivePick(r) {
    const kb = (n) => (n ? Math.round(n / 1024) + ' KB' : '');
    return [
      h('p', { class: 'muted' }, 'Several Timebox files are in your Drive. Which one is yours?'),
      h('div', { class: 'onboarding-actions' }, r.files.map((f) => choice(f.name, [new Date(f.modifiedTime).toLocaleString(), kb(+f.size)].filter(Boolean).join(' · '), () => run(() => TB.storage.openDrive(f), 'drive-pick'), { icon: 'file' }))),
      back(),
    ];
  }

  function render(r) {
    root = root || document.getElementById('onboarding');
    const panel = r.panel || (r.state === 'drive-empty' || r.state === 'drive-pick' ? r.state : 'start');
    const msg = r.state === 'error' ? r.message : MESSAGES[r.state];
    const body = panel === 'fs' ? panelFs(r) : panel === 'drive-empty' ? panelDriveEmpty() : panel === 'drive-pick' ? panelDrivePick(r) : panelStart();
    root.replaceChildren(h('div', { class: 'onboarding-card', role: 'region', 'aria-label': 'Open a Timebox database' },
      h('img', { class: 'logo', src: 'assets/logo.svg', alt: '' }),
      h('h1', null, 'Timebox'),
      msg ? h('div', { class: 'onboarding-msg', role: 'alert' }, msg + (r.name ? ' (' + r.name + ')' : '')) : null,
      body));
    root.hidden = false;
    const first = root.querySelector('.btn-primary:not(:disabled)');
    if (first) first.focus();
  }

  async function run(fn, panel) {
    try {
      const r = await fn();
      if (r === false || r === null) return; // picker cancelled
      if (r && typeof r === 'object' && r.state !== 'ready') return render(Object.assign({ panel: r.state === 'drive-empty' || r.state === 'drive-pick' ? r.state : panel }, r));
    } catch (e) {
      console.error(e);
      return render({ panel: panel || 'start', state: e.name === 'NotTimeboxError' ? 'invalid' : 'error', message: e.message });
    }
  }

  // Hide once a DB is active.
  TB.bus.on('db:ready', () => { if (root) root.hidden = true; });
  TB.bus.on('db:replaced', () => { if (root) root.hidden = true; });

  TB.onboarding = { start, show: render };
})();
