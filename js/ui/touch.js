// Touch equivalents of hover and keyboard things: the block action sheet and swipe on the day
// headers to change period. The hold-to-drag gesture itself lives in drag.js (it shares the drag state).
(function () {
  'use strict';
  const { h, icon } = TB.dom;
  const D = TB.dates;
  const st = TB.state;
  let lastType = 'mouse';

  document.addEventListener('pointerdown', (e) => { lastType = e.pointerType; }, true);

  // Tap on a block: what you'd get from hover (overlaps), double-click (edit) and the shortcuts.
  function actions(occ) {
    if (occ.source === 'class') return TB.semesterUI.session(occ);
    const c = st.cat(occ.category_id);
    const overlaps = [...st.lastOccs.values()].filter((o) => o.key !== occ.key && o.date === occ.date && o.status !== 'cancelled' && o.start_min < occ.end_min && occ.start_min < o.end_min).map((o) => o.title);
    const item = (label, ic, run, cls) => h('button', { type: 'button', class: 'menu-item' + (cls ? ' ' + cls : ''), onclick: run }, icon(ic, 20), label);
    return TB.dom.modal({
      title: occ.title,
      build(dlg) {
        const go = (fn) => () => { dlg.close(''); fn(); };
        dlg.append(h('div', { class: 'dlg-body menu-list' },
          h('p', { class: 'muted num' }, [D.label(occ.date), D.fmtMin(occ.start_min) + '–' + D.fmtMin(occ.end_min), c ? c.name : null, occ.status !== 'planned' ? occ.status : null].filter(Boolean).join(' · ')),
          overlaps.length ? h('p', { class: 'menu-note' }, 'Overlaps with ' + overlaps.join(', ')) : null,
          item('Edit', 'edit', go(() => TB.blocks.openEdit(occ))),
          item(occ.status === 'done' ? 'Mark as planned' : 'Mark done', 'check', go(() => TB.blocks.toggleDone(occ))),
          occ.status === 'skipped' ? null : item('Skip', 'x', go(() => TB.blocks.setStatus(occ, 'skipped'))),
          item('Swap…', 'swap', go(() => TB.swapUI.startPick(occ))),
          item(occ.locked ? 'Unlock' : 'Lock', occ.locked ? 'unlock' : 'lock', go(() => { try { TB.repo.setLocked(occ, !occ.locked); } catch (e) { TB.app.fail(e); } })),
          item('Focus', 'timer', go(() => { st.select(occ.key); TB.focus.start(); })),
          item('Duplicate', 'copy', go(() => TB.blocks.openNew({ date: occ.date, start_min: occ.start_min, end_min: occ.end_min, title: occ.title, category_id: occ.category_id, notes: occ.notes }))),
          item('Delete', 'trash', go(() => TB.blocks.remove(occ)), 'is-danger')));
      },
    });
  }

  // Swipe left/right on the day headers → next/previous period (the grid body scrolls instead).
  let sw = null;
  document.addEventListener('pointerdown', (e) => {
    sw = e.pointerType === 'touch' && e.target.closest('.cal-head, .month-head') ? { x: e.clientX, y: e.clientY, id: e.pointerId } : null;
  });
  document.addEventListener('pointerup', (e) => {
    if (!sw || e.pointerId !== sw.id) return;
    const dx = e.clientX - sw.x, dy = e.clientY - sw.y;
    sw = null;
    if (Math.abs(dx) > 50 && Math.abs(dx) > 2 * Math.abs(dy)) st.shift(dx < 0 ? 1 : -1);
  });
  document.addEventListener('pointercancel', () => { sw = null; });

  TB.touch = { actions, get lastType() { return lastType; } };
})();
