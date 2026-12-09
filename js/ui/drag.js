// Pointer interactions on the time grid: drag-create, move (across days in week view), resize from
// either edge, dropping inbox tasks; plus the keyboard alternative (Alt+arrows). Commits on pointerup.
(function () {
  'use strict';
  const { h } = TB.dom;
  const D = TB.dates;
  const st = TB.state;
  const THRESHOLD = 4;
  const TOUCH_SLOP = 8, HOLD_MS = 400; // touch: hold still 400 ms to drag, else it's a scroll or a tap
  const EDGE = 32; // px from the scroll edge that starts auto-scroll

  let drag = null;

  const snap = (m, g) => Math.round(m / g.slot) * g.slot;
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

  function columns() { return [...document.querySelectorAll('.cal-col')]; }
  function colAt(x, fallback) {
    const cols = columns();
    if (!cols.length) return null;
    for (const c of cols) { const r = c.getBoundingClientRect(); if (x >= r.left && x < r.right) return c; }
    if (fallback) return x < cols[0].getBoundingClientRect().left ? cols[0] : cols[cols.length - 1];
    return null;
  }
  function minAt(col, y, g) { return g.dayStart + (y - col.getBoundingClientRect().top) / g.ppm; }

  function autoScroll(y) {
    const sc = document.querySelector('.cal-scroll');
    if (!sc) return;
    const r = sc.getBoundingClientRect();
    if (y < r.top + EDGE) sc.scrollTop -= 12;
    else if (y > r.bottom - EDGE) sc.scrollTop += 12;
  }

  function placeEl(el, s, e, g) {
    el.style.top = (s - g.dayStart) * g.ppm + 'px';
    el.style.height = Math.max((e - s) * g.ppm - 1, 10) + 'px';
    const t = el.querySelector('.block-time');
    if (t) t.textContent = D.fmtMin(s) + '–' + D.fmtMin(e);
  }

  function ghost(col, s, e, g, label) {
    let el = document.querySelector('.block.is-ghost');
    if (!el) el = h('div', { class: 'block is-ghost', 'aria-hidden': 'true' }, h('div', { class: 'block-title' }, h('span', null, label || '')), h('div', { class: 'block-time' }));
    if (el.parentNode !== col) col.append(el);
    placeEl(el, s, e, g);
    return el;
  }
  // Alt-drag: the block under the pointer is the swap partner; its hint says Swap / Swap + push N / Locked.
  function swapTarget(e) {
    if (!e.altKey) return null;
    const el = document.elementsFromPoint(e.clientX, e.clientY).find((x) => x.matches && x.matches('.cal-col .block[data-key]:not(.is-dragging):not(.is-ghost)'));
    return el ? { el, occ: st.lastOccs.get(el.dataset.key) } : null;
  }
  function swapHint(t) {
    for (const el of document.querySelectorAll('.block[data-swap-hint]')) if (!t || el !== t.el) { el.removeAttribute('data-swap-hint'); el.removeAttribute('data-swap'); }
    if (!t || !t.occ || t.el.dataset.swapHint) return;
    const f = TB.swapUI.fit(drag.occ, t.occ, TB.swapUI.ctx());
    t.el.dataset.swap = f.kind;
    t.el.dataset.swapHint = f.text;
  }
  function clearGhosts() {
    swapHint(null);
    for (const el of document.querySelectorAll('.block.is-ghost, .drag-ghost')) el.remove();
    for (const el of document.querySelectorAll('.cal-col.is-drop')) el.classList.remove('is-drop');
  }

  // ---------- pointerdown ----------
  document.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || drag || document.querySelector('dialog[open]')) return;
    const touch = e.pointerType === 'touch';
    const task = e.target.closest('.task[data-task-id]');
    if (task && !e.target.closest('button, input, select, a')) return touch ? undefined : begin(e, task, 'task'); // phone: Schedule button
    const blockEl = e.target.closest('.cal-col .block:not(.is-ghost)');
    if (blockEl) {
      const occ = st.lastOccs.get(blockEl.dataset.key);
      if (!occ) return;
      const handle = e.target.closest('[data-handle]');
      const resize = handle && (!touch || st.selected === occ.key); // touch: handles only on the selected block, no hold
      if (!touch) st.select(occ.key);
      return begin(e, blockEl, resize ? 'resize-' + handle.dataset.handle : 'move', occ, touch && !resize);
    }
    const col = e.target.closest('.cal-col');
    if (col) begin(e, col, 'create', null, touch);
  });

  function begin(e, el, mode, occ, hold) {
    const g = TB.grid.geometry();
    drag = { mode, el, occ, g, x0: e.clientX, y0: e.clientY, pid: e.pointerId, active: false };
    if (mode === 'create') {
      drag.col = el;
      drag.anchor = clamp(snap(minAt(el, e.clientY, g), g), g.dayStart, g.dayEnd);
    } else if (mode === 'move' || mode.startsWith('resize')) {
      drag.col = el.closest('.cal-col');
      drag.grab = minAt(drag.col, e.clientY, g) - occ.start_min;
      drag.cur = { date: occ.date, start_min: occ.start_min, end_min: occ.end_min };
    } else if (mode === 'task') {
      drag.task = TB.repo.getTask(+el.dataset.taskId);
      if (!drag.task) { drag = null; return; }
    }
    drag.cap = document.getElementById('app');
    if (e.pointerType === 'touch') {
      drag.touch = true;
      drag.held = !hold;
      if (hold) {
        const d = drag;
        d.timer = setTimeout(() => {
          if (drag !== d) return;
          d.held = true;
          if (navigator.vibrate) navigator.vibrate(10);
          activate();
        }, HOLD_MS);
      }
    }
  }

  function activate() {
    drag.active = true;
    // Capture only once it is a real drag (plain clicks keep their dblclick target), and on the
    // app shell: a block re-parented across day columns would otherwise lose the capture.
    try { drag.cap.setPointerCapture(drag.pid); } catch (_) { /* pointer already gone */ }
    if (drag.mode === 'move' || drag.mode.startsWith('resize')) {
      st.select(drag.occ.key);
      drag.el.classList.add('is-dragging');
      drag.el.style.setProperty('--x', 0);
      drag.el.style.setProperty('--w', 1);
    }
    if (drag.mode === 'task') {
      drag.el.classList.add('is-dragging');
      const c = st.cat(drag.task.category_id);
      drag.floater = h('div', { class: 'drag-ghost', style: { '--cat': c ? c.color : null } }, drag.task.title);
      document.body.append(drag.floater);
    }
    if (drag.touch) {
      if (drag.mode === 'create') {
        const s = Math.min(drag.anchor, drag.g.dayEnd - drag.g.slot);
        drag.cur = { date: drag.col.dataset.date, start_min: s, end_min: s + drag.g.slot };
        ghost(drag.col, s, s + drag.g.slot, drag.g, 'New block');
      }
      // A second finger can't press Esc: give it a button. pointerdown so it wins over the drag.
      drag.cancelBtn = h('button', { type: 'button', class: 'btn drag-cancel', onpointerdown: (ev) => { ev.stopPropagation(); cancel(); } }, 'Cancel');
      document.body.append(drag.cancelBtn);
    }
  }
  function cleanup(d) {
    clearTimeout(d.timer);
    if (d.cancelBtn) d.cancelBtn.remove();
  }

  // Touch: while a hold-drag runs, the finger must not scroll the page (touch-action is fixed at
  // pointerdown, so block the scroll here instead). Also no long-press context menu.
  document.addEventListener('touchmove', (e) => { if (drag && drag.touch && drag.held) e.preventDefault(); }, { passive: false });
  document.addEventListener('contextmenu', (e) => { if (drag && drag.touch) e.preventDefault(); });
  let eatClick = false; // a tap that opened a sheet must not also click whatever the sheet put under the finger
  document.addEventListener('touchend', (e) => { if (eatClick) { eatClick = false; e.preventDefault(); } }, { passive: false });

  // ---------- pointermove ----------
  document.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.pid) return;
    if (drag.touch && !drag.held) {
      if (Math.hypot(e.clientX - drag.x0, e.clientY - drag.y0) > TOUCH_SLOP) { cleanup(drag); drag = null; } // a scroll
      return;
    }
    if (!drag.active) {
      if (Math.hypot(e.clientX - drag.x0, e.clientY - drag.y0) < THRESHOLD) return;
      activate();
    }
    e.preventDefault();
    autoScroll(e.clientY);
    const g = drag.g;

    if (drag.mode === 'create') {
      const cur = clamp(snap(minAt(drag.col, e.clientY, g), g), g.dayStart, g.dayEnd);
      let s = Math.min(drag.anchor, cur), en = Math.max(drag.anchor, cur);
      if (en - s < g.slot) { if (s + g.slot <= g.dayEnd) en = s + g.slot; else s = en - g.slot; }
      drag.cur = { date: drag.col.dataset.date, start_min: s, end_min: en };
      ghost(drag.col, s, en, g, 'New block');
    } else if (drag.mode === 'move') {
      drag.swap = swapTarget(e);
      swapHint(drag.swap);
      drag.el.classList.toggle('is-swapping', !!drag.swap);
      if (drag.swap) { // stay home so the target and its hint stay visible
        if (drag.el.parentNode !== drag.col) drag.col.append(drag.el);
        placeEl(drag.el, drag.occ.start_min, drag.occ.end_min, g);
        return;
      }
      const col = colAt(e.clientX, true);
      const dur = drag.occ.end_min - drag.occ.start_min;
      const s = clamp(snap(minAt(col, e.clientY, g) - drag.grab, g), g.dayStart, Math.max(g.dayStart, g.dayEnd - dur));
      drag.cur = { date: col.dataset.date, start_min: s, end_min: Math.min(s + dur, 1440) };
      if (drag.el.parentNode !== col) col.append(drag.el);
      placeEl(drag.el, s, drag.cur.end_min, g);
    } else if (drag.mode === 'resize-top') {
      const s = clamp(snap(minAt(drag.col, e.clientY, g), g), g.dayStart, drag.occ.end_min - g.slot);
      drag.cur = { date: drag.occ.date, start_min: s, end_min: drag.occ.end_min };
      placeEl(drag.el, s, drag.occ.end_min, g);
    } else if (drag.mode === 'resize-bottom') {
      const en = clamp(snap(minAt(drag.col, e.clientY, g), g), drag.occ.start_min + g.slot, g.dayEnd);
      drag.cur = { date: drag.occ.date, start_min: drag.occ.start_min, end_min: en };
      placeEl(drag.el, Math.max(drag.occ.start_min, g.dayStart), en, g);
    } else if (drag.mode === 'task') {
      drag.floater.style.left = e.clientX + 12 + 'px';
      drag.floater.style.top = e.clientY + 8 + 'px';
      const col = colAt(e.clientX, false);
      const overGrid = col && e.clientY >= document.querySelector('.cal-scroll').getBoundingClientRect().top;
      for (const c of document.querySelectorAll('.cal-col.is-drop')) if (c !== col) c.classList.remove('is-drop');
      if (!overGrid) { drag.cur = null; const gh = document.querySelector('.block.is-ghost'); if (gh) gh.remove(); return; }
      col.classList.add('is-drop');
      const dur = drag.task.estimate_min || st.settings.default_block_min;
      const s = clamp(snap(minAt(col, e.clientY, g), g), g.dayStart, Math.max(g.dayStart, g.dayEnd - dur));
      drag.cur = { date: col.dataset.date, start_min: s, end_min: Math.min(s + dur, 1440) };
      ghost(col, s, drag.cur.end_min, g, drag.task.title);
    }
  });

  // ---------- pointerup / cancel ----------
  document.addEventListener('pointerup', (e) => {
    if (!drag || e.pointerId !== drag.pid) return;
    const d = drag;
    drag = null;
    cleanup(d);
    try { d.cap.releasePointerCapture(d.pid); } catch (_) { /* already released */ }
    if (!d.active) {
      if (TB.swapUI.picking && d.occ) { TB.swapUI.choosePartner(d.occ); return; }
      if (d.touch) return tap(d);
      if (d.mode === 'create') st.select(null); // plain click on empty grid
      return;
    }
    clearGhosts();
    d.el.classList.remove('is-dragging');
    if (d.mode === 'create') {
      TB.blocks.openNew(d.cur);
    } else if (d.mode === 'task') {
      if (d.floater) d.floater.remove();
      if (d.cur) TB.blocks.createFromTask(d.task, d.cur, { bump: e.shiftKey });
    } else {
      const o = d.occ, c = d.cur;
      d.el.classList.remove('is-swapping');
      if (d.mode === 'move' && e.altKey && d.swap && d.swap.occ) { TB.app.render(); TB.swapUI.run(o, d.swap.occ, { direct: true }); return; }
      if (c.date === o.date && c.start_min === o.start_min && c.end_min === o.end_min) return;
      TB.blocks.applyChange(o, c, { bump: e.shiftKey }).then((ok) => { if (!ok) TB.app.render(); });
    }
  });

  // Touch tap: block → action sheet; empty grid → new block at that day and time.
  function tap(d) {
    eatClick = true;
    setTimeout(() => { eatClick = false; }, 500); // touchend follows pointerup at once; never eat a later tap
    if (d.occ) { st.select(d.occ.key); TB.touch.actions(d.occ); return; }
    if (d.mode !== 'create') return;
    st.select(null);
    const s = Math.min(d.anchor, d.g.dayEnd - d.g.slot);
    TB.blocks.openNew({ date: d.col.dataset.date, start_min: s, end_min: Math.min(s + st.settings.default_block_min, 1440), touchHint: true });
  }

  function cancel() {
    if (!drag) return false;
    const d = drag;
    drag = null;
    cleanup(d);
    try { d.cap.releasePointerCapture(d.pid); } catch (_) { /* already released */ }
    clearGhosts();
    if (d.el) d.el.classList.remove('is-dragging');
    if (d.active && d.mode !== 'create' && d.mode !== 'task') TB.app.render(); // restore the original
    return true;
  }
  document.addEventListener('pointercancel', cancel);
  // Only our own capture counts: touch starts with an implicit capture on the touched element, which is lost when we move it to the app shell.
  document.addEventListener('lostpointercapture', (e) => { if (drag && drag.active && e.pointerId === drag.pid && e.target === drag.cap) cancel(); });

  // Esc during any drag restores the original (capture phase, before other Esc handlers).
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && drag) { e.preventDefault(); e.stopPropagation(); cancel(); }
  }, true);

  // ---------- Selection by focus, edit by double-click ----------
  document.addEventListener('focusin', (e) => {
    const b = e.target.closest && e.target.closest('.cal-col .block[data-key]');
    if (b) st.select(b.dataset.key);
  });
  document.addEventListener('dblclick', (e) => {
    const b = e.target.closest('.cal-col .block[data-key]');
    if (b) { const occ = st.lastOccs.get(b.dataset.key); if (occ) TB.blocks.openEdit(occ); }
  });

  // ---------- Keyboard alternative ----------
  // Alt+↑/↓ move one slot, Alt+Shift+↑/↓ resize end one slot, Alt+←/→ move a day (week view).
  function nudge(key, shift) {
    const occ = st.selectedOcc();
    if (!occ || (st.view !== 'day' && st.view !== 'week')) return false;
    const g = TB.grid.geometry();
    const p = { date: occ.date, start_min: occ.start_min, end_min: occ.end_min };
    const dur = occ.end_min - occ.start_min;
    if (key === 'ArrowUp' || key === 'ArrowDown') {
      const step = key === 'ArrowUp' ? -g.slot : g.slot;
      if (shift) p.end_min = clamp(occ.end_min + step, occ.start_min + g.slot, 1440);
      else {
        p.start_min = clamp(occ.start_min + step, 0, 1440 - dur);
        p.end_min = p.start_min + dur;
      }
    } else if ((key === 'ArrowLeft' || key === 'ArrowRight') && !shift) {
      if (st.view !== 'week') return false;
      p.date = D.addDays(occ.date, key === 'ArrowLeft' ? -1 : 1);
      if (!st.dates().includes(p.date)) return true; // stay inside the visible week
    } else return false;
    if (p.date === occ.date && p.start_min === occ.start_min && p.end_min === occ.end_min) return true;
    TB.blocks.applyChange(occ, p).then((ok) => {
      if (!ok) return;
      // Keep the moved block selected: a materialized occurrence gets a new key.
      requestAnimationFrame(() => {
        const found = [...st.lastOccs.values()].find((o) => o.title === occ.title && o.date === p.date && o.start_min === p.start_min && o.end_min === p.end_min);
        if (found) {
          st.select(found.key);
          const el = document.querySelector('.block[data-key="' + CSS.escape(found.key) + '"]');
          if (el) el.focus({ preventScroll: true });
        }
      });
    });
    return true;
  }

  TB.drag = { cancel, nudge, get active() { return !!drag; } };
})();
