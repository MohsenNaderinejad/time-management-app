// ⋯ → Changes: today's actions, newest first, each with Undo (or Redo once undone) when its rows are unchanged since.
(function () {
  'use strict';
  const { h, icon, modal } = TB.dom;
  const D = TB.dates;
  const R = TB.repo;

  // 'Added deadline "Homework 4"' → icon + verb + the item name in bold.
  const KIND = [[/^(added|created|imported|copied|duplicated)/i, 'plus', 'add'], [/^(deleted|removed|dropped|cleared)/i, 'trash', 'del'],
    [/^(moved|swapped|pushed|rescheduled|extended)/i, 'swap', 'move'], [/^(done|finished|completed|checked|submitted)/i, 'check', 'done']];
  function parts(label) {
    const m = /^(.*?)\s*"(.+)"(.*)$/.exec(label);
    return m ? { verb: m[1], name: m[2], rest: m[3].trim() } : { verb: label, name: '', rest: '' };
  }
  function row(g, list) {
    const msg = h('span', { class: 'field-error', role: 'alert' });
    const act = (label, ic, run) => h('button', { type: 'button', class: 'btn btn-sm', 'aria-label': label + ': ' + g.label, onclick: () => {
      try { run(); draw(list); } catch (e) { msg.textContent = e.message; }
    } }, icon(ic, 14), label);
    let control;
    if (g.undone) control = R.canRevert(g.tip) ? act('Redo', 'repeat', () => TB.undo.redo(g.tip)) : h('span', { class: 'change-state' }, 'Undone');
    else control = R.canRevert(g.tip) ? act('Undo', 'history', () => TB.undo.undo(g.tip)) : h('span', { class: 'change-state', title: 'Something it touched was edited afterwards' }, 'Edited since');
    const k = KIND.find(([re]) => re.test(g.label)) || [null, 'edit', 'edit'];
    const p = parts(g.label);
    return h('li', { class: g.undone ? 'is-undone' : '', 'data-kind': k[2] },
      h('span', { class: 'change-ic', 'aria-hidden': 'true' }, icon(k[1], 14)),
      h('span', { class: 'change-text' },
        h('span', { class: 'change-label' }, p.verb ? h('span', { class: 'change-verb' }, p.verb + ' ') : null, p.name ? h('strong', null, p.name) : null, p.rest ? ' ' + p.rest : null),
        h('span', { class: 'change-sub num' }, g.at.slice(11, 16) + (g.device && g.device !== TB.device.label ? ' · on ' + g.device : '')), msg),
      control);
  }

  function draw(list) {
    const groups = R.listGroups(D.today() + 'T00:00:00');
    list.replaceChildren(...(groups.length ? groups.map((g) => row(g, list)) : [h('li', { class: 'change-empty' }, 'Nothing changed today.')]));
  }

  let isOpen = false;
  function open() {
    if (isOpen) return;
    isOpen = true;
    const list = h('ul', { class: 'snap-list change-list', 'aria-label': "Today's changes" });
    draw(list);
    modal({ title: 'Changes today', build(dlg) {
      dlg.append(h('div', { class: 'dlg-body' }, list,
        h('p', { class: 'field-hint' }, 'You can undo a change until its item is edited again.')));
    } }).then(() => { isOpen = false; });
  }

  TB.bus.on('app:mounted', () => {
    const b = document.getElementById('btn-changes');
    if (b) { b.append(icon('history')); b.addEventListener('click', open); }
  });

  TB.history = { open };
})();
