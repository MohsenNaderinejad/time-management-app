// ⋯ → Changes: today's actions, newest first, each with Undo (or Redo once undone) when its rows are unchanged since.
(function () {
  'use strict';
  const { h, icon, modal } = TB.dom;
  const D = TB.dates;
  const R = TB.repo;

  function row(g, list) {
    const msg = h('span', { class: 'field-error', role: 'alert' });
    const act = (label, run) => h('button', { type: 'button', class: 'btn btn-sm', 'aria-label': label + ': ' + g.label, onclick: () => {
      try { run(); draw(list); } catch (e) { msg.textContent = e.message; }
    } }, label);
    let control;
    if (g.undone) control = R.canRevert(g.tip) ? act('Redo', () => TB.undo.redo(g.tip)) : h('span', { class: 'muted' }, 'Undone');
    else control = R.canRevert(g.tip) ? act('Undo', () => TB.undo.undo(g.tip)) : h('span', { class: 'muted', title: 'Something it touched was edited afterwards' }, 'Changed since');
    return h('li', { class: g.undone ? 'is-undone' : '' },
      h('span', { class: 'change-text' },
        h('span', { class: 'num muted' }, g.at.slice(11, 16)), ' ',
        h('span', { class: 'change-label' }, g.label),
        g.device && g.device !== TB.device.label ? h('span', { class: 'muted' }, ' · ' + g.device) : null, msg),
      control);
  }

  function draw(list) {
    const groups = R.listGroups(D.today() + 'T00:00:00');
    list.replaceChildren(...(groups.length ? groups.map((g) => row(g, list)) : [h('li', { class: 'muted' }, 'No changes today.')]));
  }

  let isOpen = false;
  function open() {
    if (isOpen) return;
    isOpen = true;
    const list = h('ul', { class: 'snap-list change-list', 'aria-label': "Today's changes" });
    draw(list);
    modal({ title: 'Changes today', build(dlg) {
      dlg.append(h('div', { class: 'dlg-body' }, list,
        h('p', { class: 'field-hint' }, 'Undo works on any change whose items were not edited since. Older history: Settings → Compact history.')));
    } }).then(() => { isOpen = false; });
  }

  TB.bus.on('app:mounted', () => {
    const b = document.getElementById('btn-changes');
    if (b) { b.append(icon('history')); b.addEventListener('click', open); }
  });

  TB.history = { open };
})();
