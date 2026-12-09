// Bootstrap: load sql.js → onboarding (open/create DB) → migrate → render → wire events.
(function () {
  'use strict';
  const { h, icon, qs } = TB.dom;
  const D = TB.dates;
  const st = TB.state;
  let mounted = false;
  let renderQueued = false;

  // [main calendar, the other calendar (small)]
  function periodTitle() {
    if (st.view === 'day') return [D.label(st.anchor, { long: true, year: true }), D.alt(st.anchor)];
    if (st.view === 'month') { const a = D.startOfMonth(st.anchor); return [D.monthLabel(st.anchor), D.altRange(a, D.endOfMonth(a))]; }
    const ds = st.dates();
    return [D.rangeLabel(ds[0], ds[6]), D.altRange(ds[0], ds[6])];
  }

  function render() {
    renderQueued = false;
    if (!mounted) return;
    const [title, alt] = periodTitle();
    qs('#period-title').replaceChildren(h('bdi', null, title), h('bdi', { class: 'period-alt' }, alt));
    for (const b of document.querySelectorAll('#view-switch button')) b.setAttribute('aria-pressed', String(b.dataset.view === st.view));
    const main = qs('#view');
    const view = st.view === 'month' ? TB.month : TB.grid;
    if (view) view.render(main);
    TB.bus.emit('rendered');
  }
  // Coalesce bursts of events (a write emits data:changed, maybe settings:changed too) into one frame.
  function queueRender() {
    if (renderQueued) return;
    renderQueued = true;
    requestAnimationFrame(render);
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
    openFromUrl();
  }

  // Home-screen shortcuts: ?view=day|week|month|today and ?action=add.
  function openFromUrl() {
    const q = new URLSearchParams(location.search);
    const v = q.get('view');
    if (v === 'today') st.setView('day'); // shortcut: until the Today view exists (step 10)
    else if (['day', 'week', 'month'].includes(v)) st.setView(v);
    if (q.get('action') === 'add') {
      const add = document.getElementById('nav-add');
      if (add && add.offsetParent) add.click(); else TB.quickaddBar.focus();
    }
    if (v || q.has('action')) history.replaceState(null, '', location.pathname); // don't re-run on reload
  }

  // shortcut: a sticky toast stands in for a banner; a full banner comes with the redesigned shell.
  TB.bus.on('storage:readonly', () => TB.toast.show({ text: 'Timebox is open in another tab. This tab is read-only.', ms: 864e5, action: { label: 'Use this tab instead', run: () => TB.storage.takeOver() } }));
  TB.bus.on('storage:newer', () => TB.toast.show({ text: 'Saved by a newer Timebox. Reload to update. Nothing here is saved until then.', ms: 864e5, action: { label: 'Reload', run: () => location.reload() } }));
  TB.bus.on('db:ready', () => {
    // A tz database update can move deadline instants; due_ts is only a cache of wall time + zone.
    if (!TB.storage.readOnly) try { TB.repo.recomputeDueTs(); } catch (e) { console.warn('due_ts recompute skipped:', e.message); }
    st.load(); mount();
    let warned = false;
    try { warned = localStorage.getItem('tb.tzwarned') === '1'; localStorage.setItem('tb.tzwarned', TB.tz.staleTzdata() ? '1' : '0'); } catch (_) { /* private mode: warn every launch */ }
    if (TB.tz.staleTzdata() && !warned) TB.toast.show({ text: "This device's time zone data is outdated: Tehran deadline times may be off by an hour. Update the system or browser.", ms: 15000 });
  });
  TB.bus.on('db:replaced', () => { st.load(); TB.bus.emit('settings:changed'); queueRender(); });
  for (const evt of ['data:changed', 'view:changed', 'settings:changed', 'deadlines:tier']) TB.bus.on(evt, queueRender);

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
    TB.onboarding.start();
  });

  TB.app = { render: queueRender, fail };
})();
