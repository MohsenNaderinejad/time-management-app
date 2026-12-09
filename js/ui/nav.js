// Phone shell: bottom tab bar (Calendar · + · Inbox), the ⋯ menu, tap-the-title date picker,
// and quick-add as a sheet that sits above the on-screen keyboard. Desktop ignores all of it (CSS).
(function () {
  'use strict';
  const { h, icon } = TB.dom;
  const st = TB.state;
  let app = null, nav = null;

  function tab(id, label, ic, onclick) {
    return h('button', { type: 'button', class: 'nav-tab', id, onclick }, icon(ic, 22), h('span', null, label));
  }

  function showCalendar() {
    if (app.dataset.sidebar === 'open') TB.inbox.toggle();
    sync();
  }
  function showInbox() {
    if (app.dataset.sidebar !== 'open') TB.inbox.toggle();
    sync();
  }
  function sync() {
    const inbox = app.dataset.sidebar === 'open';
    nav.querySelector('#nav-calendar').setAttribute('aria-current', inbox ? 'false' : 'page');
    nav.querySelector('#nav-inbox').setAttribute('aria-current', inbox ? 'page' : 'false');
  }

  function openQuickAdd() {
    app.dataset.quickadd = 'open';
    TB.quickaddBar.focus();
  }

  // ⋯: views and the topbar actions that don't fit on a phone (their desktop buttons do the work).
  function more() {
    const item = (label, ic, run, current) => h('button', { type: 'button', class: 'menu-item', 'aria-current': current ? 'true' : null, onclick: run }, icon(ic, 20), label);
    return TB.dom.modal({
      title: 'Menu',
      build(dlg) {
        const go = (fn) => () => { dlg.close(''); fn(); };
        const click = (id) => go(() => document.getElementById(id).click());
        const view = (v) => go(() => { showCalendar(); st.setView(v); });
        dlg.append(h('div', { class: 'dlg-body menu-list' },
          h('div', { class: 'menu-label' }, 'Calendar'),
          item('Day', 'calendar', view('day'), st.view === 'day'),
          item('Week', 'calendar', view('week'), st.view === 'week'),
          item('Month', 'calendar', view('month'), st.view === 'month'),
          h('div', { class: 'menu-label' }, 'More'),
          item('Stats', 'chart', click('btn-stats')),
          item('Changes', 'history', click('btn-changes')),
          item('Projects', 'folder', click('btn-projects')),
          item('Semester', 'school', click('btn-semester')),
          item('Categories', 'tag', click('btn-categories')),
          item('Settings', 'settings', click('btn-settings')),
          item('Help', 'help', click('btn-help')),
          TB.pwa.canInstall ? item('Install app', 'download', go(() => TB.pwa.install())) : null));
      },
    });
  }

  // Tap the period title → native date picker → jump there.
  function pickDate() {
    const input = h('input', { type: 'date', class: 'sr-only', value: st.anchor, 'aria-label': 'Go to date' });
    document.body.append(input);
    input.addEventListener('change', () => { if (input.value) st.setAnchor(input.value); input.remove(); });
    input.addEventListener('blur', () => setTimeout(() => input.remove(), 500));
    try { input.showPicker(); } catch (_) { input.focus(); }
  }

  // Keep the quick-add sheet above the keyboard (iOS does not resize the layout viewport).
  function trackKeyboard() {
    const vv = window.visualViewport;
    if (!vv) return;
    const set = () => document.documentElement.style.setProperty('--kb', Math.max(0, window.innerHeight - vv.height - vv.offsetTop) + 'px');
    vv.addEventListener('resize', set);
    vv.addEventListener('scroll', set);
    set();
  }

  TB.bus.on('app:mounted', () => {
    app = document.getElementById('app');
    nav = h('nav', { class: 'bottomnav', id: 'bottomnav', 'aria-label': 'Main' },
      tab('nav-calendar', 'Calendar', 'calendar', showCalendar),
      h('button', { type: 'button', class: 'nav-add', id: 'nav-add', 'aria-label': 'Quick add', onclick: openQuickAdd }, icon('plus', 26)),
      tab('nav-inbox', 'Inbox', 'inbox', showInbox));
    app.append(nav);

    const moreBtn = document.getElementById('btn-more');
    moreBtn.append(icon('more'));
    moreBtn.addEventListener('click', more);
    document.getElementById('period-title').addEventListener('click', () => { if (TB.device.isPhone) pickDate(); });

    const qa = document.getElementById('quickadd-input');
    qa.addEventListener('blur', () => { delete app.dataset.quickadd; });

    if (TB.device.isPhone && app.dataset.sidebar === 'open') TB.inbox.toggle(); // the calendar comes first on a phone
    new MutationObserver(sync).observe(app, { attributes: true, attributeFilter: ['data-sidebar'] });
    sync();
    trackKeyboard();
  });
})();
