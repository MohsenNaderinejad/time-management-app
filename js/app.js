// Bootstrap: load sql.js → onboarding (open/create DB) → migrate → render → wire events.
(function () {
  'use strict';
  const { h, icon, qs } = TB.dom;
  const D = TB.dates;
  const st = TB.state;
  let mounted = false;
  let renderQueued = false;

  function periodTitle() {
    if (st.view === 'day') return D.label(st.anchor, { long: true, year: true });
    if (st.view === 'month') return D.monthLabel(st.anchor);
    const ds = st.dates();
    return D.rangeLabel(ds[0], ds[6]);
  }

  function render() {
    renderQueued = false;
    if (!mounted) return;
    qs('#period-title').textContent = periodTitle();
    for (const b of document.querySelectorAll('#view-switch button')) b.setAttribute('aria-pressed', String(b.dataset.view === st.view));
    const main = qs('#view');
    const view = st.view === 'month' ? TB.month : TB.grid;
    if (view) view.render(main);
  }
  // Coalesce bursts of events (a write emits data:changed, maybe settings:changed too) into one frame.
  function queueRender() {
    if (renderQueued) return;
    renderQueued = true;
    requestAnimationFrame(render);
  }

  function renderSavePill(s) {
    const pill = qs('#save-pill');
    if (!pill) return;
    pill.dataset.state = s.state;
    const text = s.state === 'saving' ? 'Saving…'
      : s.state === 'saved' ? 'Saved · ' + (s.savedAt ? D.pad2(s.savedAt.getHours()) + ':' + D.pad2(s.savedAt.getMinutes()) : '')
        : 'Unsaved (error: ' + s.error + ')';
    pill.title = text + (s.fileName ? ' · ' + s.fileName : '');
    if (s.state !== 'error') pill.replaceChildren(h('span', { class: 'pill-text' }, text));
    else {
      pill.replaceChildren(h('span', { class: 'pill-text' }, text + ' '),
        s.missing
          ? h('button', { type: 'button', onclick: () => TB.storage.saveAs().catch(fail) }, 'Save as…')
          : h('button', { type: 'button', onclick: () => TB.storage.retry() }, 'Retry'));
    }
  }

  function fail(e) {
    console.error(e);
    TB.toast.show({ text: e.message, error: true });
  }

  function mount() {
    if (mounted) return;
    mounted = true;
    qs('#app').hidden = false;
    qs('#btn-prev').append(icon('left'));
    qs('#btn-next').append(icon('right'));
    qs('#btn-prev').addEventListener('click', () => st.shift(-1));
    qs('#btn-next').addEventListener('click', () => st.shift(1));
    qs('#btn-today').addEventListener('click', () => st.goToday());
    for (const b of document.querySelectorAll('#view-switch button')) b.addEventListener('click', () => st.setView(b.dataset.view));
    TB.bus.emit('app:mounted');
    render();
  }

  TB.bus.on('save:status', renderSavePill);
  // shortcut: a sticky toast stands in for a banner; a full banner comes with the redesigned shell.
  TB.bus.on('storage:readonly', () => TB.toast.show({ text: 'Timebox is open in another tab. This tab is read-only.', ms: 864e5, action: { label: 'Use this tab instead', run: () => TB.storage.takeOver() } }));
  TB.bus.on('db:ready', () => { st.load(); mount(); });
  TB.bus.on('db:replaced', () => { st.load(); TB.bus.emit('settings:changed'); queueRender(); });
  for (const evt of ['data:changed', 'view:changed', 'settings:changed']) TB.bus.on(evt, queueRender);

  // The grid repaints its now-line itself; re-render at midnight so "today" moves.
  let lastDay = D.today();
  setInterval(() => { if (D.today() !== lastDay) { lastDay = D.today(); queueRender(); } }, 60000);

  window.addEventListener('DOMContentLoaded', async () => {
    try {
      await TB.sqlite.init();
    } catch (e) {
      console.error(e);
      qs('#onboarding').replaceChildren(h('div', { class: 'onboarding-card' }, h('h1', null, 'Timebox could not start'), h('div', { class: 'onboarding-msg' }, 'SQLite failed to load: ' + e.message)));
      return;
    }
    if (!window.showSaveFilePicker) {
      qs('#onboarding').replaceChildren(h('div', { class: 'onboarding-card' }, h('h1', null, 'Use Chrome or Edge'),
        h('p', { class: 'muted' }, 'Timebox saves to a real file with the File System Access API, which this browser does not support.')));
      return;
    }
    TB.onboarding.start();
  });

  TB.app = { render: queueRender, fail };
})();
