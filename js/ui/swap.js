// Swap, bump and shift in the UI (PROMPTv3 9.5, 9.7): picking a partner (tap, Shift+S, Alt-drag), the preview
// sheet with mode chips, the overlap chooser, "Running late", and the toast with Undo / Undo pushes only.
(function () {
  'use strict';
  const { h, icon, modal, choose } = TB.dom;
  const D = TB.dates;
  const st = TB.state;
  const R = TB.repo;
  const SW = TB.swap;
  const q = (s) => '"' + s + '"';

  // Planner context over the displayed occurrences (cached per call).
  function ctx() {
    const cache = new Map();
    const s = st.settings;
    const occsOn = (d) => { if (!cache.has(d)) cache.set(d, st.occurrences(d, d)); return cache.get(d); };
    const byKey = (k) => st.lastOccs.get(k) || [...cache.values()].flat().find((o) => o.key === k) || null;
    const dlMap = R.taskDeadlineMap();
    return {
      occsOn, byKey, settings: s,
      now: { date: D.today(), min: D.nowMin() },
      lo: s.plan_window_start != null ? s.plan_window_start : s.day_start_hour * 60,
      hi: s.plan_window_end != null ? s.plan_window_end : s.day_end_hour * 60,
      deadlineOf(o) {
        const id = o.deadline_id || (o.task_id && dlMap.get(o.task_id));
        const d = id && R.getDeadline(id);
        return d ? { date: d.due_date, min: d.due_min } : null;
      },
    };
  }
  const pushed = (p) => p.moves.filter((m) => m.sideEffect).length + p.spill.length;
  const inboxed = (p) => p.spill.filter((x) => !x.to).length;

  // Commit, then the toast: Undo, and Undo pushes only when the app moved something on its own.
  function commit(plan, meta) {
    let gid;
    try { gid = R.commitPlan(plan, meta); } catch (e) { TB.app.fail(e); return null; }
    toast(meta.text || meta.label, gid, pushed(plan));
    return gid;
  }
  function toast(text, gid, side) {
    const actions = [{ label: 'Undo', run: () => TB.undo.undo(gid) }];
    if (side) actions.push({ label: 'Undo pushes only', run: () => TB.undo.undo(gid, true) });
    actions.push({ label: 'Details', run: () => TB.history.open() });
    TB.toast.show({ text, actions, ms: 10000 });
  }
  const swapText = (A, B, p) => {
    const n = pushed(p), mins = p.moves.filter((m) => m.sideEffect).map((m) => m.to.start - m.from.start);
    return 'Swapped ' + A.title + ' and ' + B.title + (n ? ' · ' + n + ' block' + (n === 1 ? '' : 's') + ' pushed' + (mins.length && mins.every((x) => x === mins[0]) && !p.spill.length ? ' ' + mins[0] + ' min' : '') : '');
  };

  // ---------- Swap ----------
  // Weekly-from-now needs two WEEKLY rules with equal INTERVAL, one BYDAY each, less than one period apart.
  function followingReason(A, B) {
    if (!A.rule_id || !B.rule_id) return 'Only when both blocks repeat';
    if (A.rule_id === B.rule_id) return 'Both are the same series';
    const ra = R.getRule(A.rule_id), rb = R.getRule(B.rule_id);
    let pa, pb;
    try { pa = TB.rrule.parse(ra.rrule); pb = TB.rrule.parse(rb.rrule); } catch (_) { return 'Unusual repeat rule'; }
    if (pa.freq !== 'WEEKLY' || pb.freq !== 'WEEKLY') return 'Only for weekly repeats';
    if (pa.interval !== pb.interval) return 'They repeat at different intervals';
    if (pa.byday.length !== 1 || pb.byday.length !== 1) return 'Only when each repeats on one day';
    if (Math.abs(D.diffDays(A.date, B.date)) >= 7 * pa.interval) return 'They are in different weeks';
    return '';
  }
  async function scopeFor(A, B) {
    if (!A.rule_id && !B.rule_id) return 'only';
    const why = followingReason(A, B);
    const buttons = [{ label: 'Cancel', value: '' }];
    if (!why) buttons.push({ label: 'Every week from now', value: 'following' });
    buttons.push({ label: 'Only this time', value: 'only', kind: 'primary' });
    return choose({ title: 'Swap repeating blocks', text: 'Past weeks keep their history.' + (why ? ' Every week from now: ' + why.toLowerCase() + '.' : ''), buttons });
  }

  // Swap A and B. opts.direct: commit a clean two-block swap without a preview (drag, keys).
  async function run(A, B, opts) {
    opts = opts || {};
    if (!A || !B) return;
    const scope = await scopeFor(A, B);
    if (!scope) return;
    const c = ctx();
    let plan = SW.planSwap(A, B, scope === 'following' ? 'anchor' : st.settings.swap_mode, c);
    if (!plan.choose && !plan.ok) { TB.toast.show({ text: plan.errors[0], error: true }); return; }
    const clean = !plan.choose && plan.moves.length === 2 && !plan.spill.length && !plan.warnings.length;
    if (!(opts.direct && clean)) {
      plan = await preview(A, B, plan, c);
      if (!plan) return;
    }
    if (plan.move) return moveTo(A, plan.move);
    commit(plan, { kind: 'swap', reason: 'swap', scope, label: 'Swapped ' + q(A.title) + ' and ' + q(B.title), text: swapText(A, B, plan) });
  }

  const MODES = [['neighbors', 'Neighbors'], ['anchor', 'Keep lengths'], ['exact', 'Exact slots'], ['push', 'Keep lengths + push']];
  // Preview sheet: mode chips, what moves, warnings, and free slots to move A instead. → the chosen plan or null.
  function preview(A, B, plan, c) {
    const nb = !!SW.neighborsOf(A, B, c);
    const plans = {};
    const planFor = (m) => plans[m] || (plans[m] = SW.planSwap(A, B, m, c));
    let mode = plan.choose ? 'anchor' : plan.mode;
    if (plan.choose) Object.assign(plans, plan.previews); else plans[mode] = plan;
    const slots = SW.freeSlots(A.end_min - A.start_min, c.now, 14, c, 3);
    let out = null; // a dialog's returnValue is a string, so the choice travels here
    const done = (dlg, v) => { out = v; dlg.close('ok'); };
    return modal({
      title: 'Swap ' + A.title + ' and ' + B.title,
      build(dlg) {
        const body = h('div', { class: 'swap-preview', id: 'swap-preview', 'aria-live': 'polite' });
        const go = h('button', { type: 'button', class: 'btn btn-primary', id: 'swap-go', onclick: () => done(dlg, planFor(mode)) }, 'Swap');
        const chips = h('div', { class: 'mode-chips', role: 'radiogroup', 'aria-label': 'How to swap' }, MODES.filter(([m]) => m !== 'neighbors' || nb).map(([m, label]) =>
          h('button', { type: 'button', role: 'radio', 'data-mode': m, onclick: () => { mode = m; show(); } }, label)));
        function show() {
          const p = planFor(mode);
          for (const b of chips.children) b.setAttribute('aria-checked', String(b.dataset.mode === mode));
          body.replaceChildren(
            p.choose ? null : h('p', { class: 'swap-moves num' }, SW.describe(p, c.byKey) || 'Nothing moves'),
            ...p.errors.map((e) => h('p', { class: 'field-error' }, e)),
            ...p.warnings.map((w) => h('p', { class: 'menu-note' }, w)));
          go.disabled = !p.ok;
        }
        dlg.append(h('div', { class: 'dlg-body stack' },
          plan.choose ? h('p', { class: 'muted' }, 'Swapping as they are would overlap other blocks. Pick how:') : null,
          chips, body,
          slots.length ? h('div', { class: 'swap-slots' }, h('span', { class: 'muted' }, 'Or move ' + A.title + ' to: '),
            slots.map((s) => h('button', { type: 'button', class: 'btn btn-ghost btn-sm swap-slot', onclick: () => done(dlg, { move: s }) }, D.label(s.date) + ' ' + D.fmtMin(s.start)))) : null),
        h('div', { class: 'dlg-foot' }, h('span', { class: 'spacer' }), h('button', { type: 'button', class: 'btn', onclick: () => dlg.close('') }, 'Cancel'), go));
        show();
      },
    }).then(() => out);
  }
  const moveTo = (o, s) => TB.blocks.applyChange(o, { date: s.date, start_min: s.start, end_min: s.end });

  // ---------- Picking a partner: tap (touch), Shift+S (keys), the Swap… menu item ----------
  let pick = null; // { A, cursor }
  function startPick(A) {
    const why = SW.movable(A, ctx().now);
    if (why) { TB.toast.show({ text: why, error: true }); return; }
    pick = { A, cursor: null };
    const c = ctx();
    const sugg = SW.suggestPartners(A, st.dates(), c, 3);
    const bar = h('div', { class: 'swap-banner', id: 'swap-banner', role: 'status' },
      h('span', null, 'Tap a block to swap with ', h('strong', null, A.title)),
      sugg.length ? h('span', { class: 'swap-sugg' }, sugg.map((o) => h('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: () => choosePartner(o) }, o.title + ' ' + D.fmtMin(o.start_min)))) : null,
      h('span', { class: 'sr-only', id: 'swap-live' }),
      h('button', { type: 'button', class: 'btn btn-sm', id: 'swap-cancel', onclick: stopPick }, 'Cancel'));
    document.body.append(bar);
    document.body.classList.add('is-swap-picking');
    badges();
  }
  function stopPick() {
    pick = null;
    const b = document.getElementById('swap-banner');
    if (b) b.remove();
    document.body.classList.remove('is-swap-picking');
    for (const el of document.querySelectorAll('.block[data-swap]')) { el.removeAttribute('data-swap'); el.classList.remove('is-swap-cursor'); }
  }
  // Fit badges: green fits, amber pushes others, grey locked / not possible.
  function badges() {
    if (!pick) return;
    const c = ctx();
    for (const el of document.querySelectorAll('.cal-col .block[data-key]')) {
      const o = st.lastOccs.get(el.dataset.key);
      if (!o || o.key === pick.A.key) { el.removeAttribute('data-swap'); continue; }
      el.dataset.swap = fit(pick.A, o, c).kind;
      el.classList.toggle('is-swap-cursor', pick.cursor === o.key);
    }
  }
  // → { kind: 'fit'|'push'|'locked', text }
  function fit(A, B, c) {
    const p = SW.planSwap(A, B, st.settings.swap_mode, c);
    if (p.choose) {
      const n = pushed(p.previews.push);
      return p.previews.push.ok ? { kind: 'push', text: 'Swap + push ' + n } : { kind: 'locked', text: 'Overlaps' };
    }
    if (!p.ok) return { kind: 'locked', text: /Locked/.test(p.errors[0]) ? 'Locked' : 'Can’t swap' };
    return pushed(p) || p.warnings.length ? { kind: 'push', text: pushed(p) ? 'Swap + push ' + pushed(p) : 'Swap' } : { kind: 'fit', text: 'Swap' };
  }
  function choosePartner(B) {
    const A = pick && pick.A;
    const touch = TB.touch.lastType === 'touch';
    stopPick();
    if (A && B && A.key !== B.key) run(A, B, { direct: !touch });
  }
  TB.bus.on('rendered', badges);

  // Keyboard swap mode: ↑↓ same day, ←→ same time on the neighbor day, Enter swaps, Esc leaves.
  document.addEventListener('keydown', (e) => {
    if (!pick || !pick.keys) return;
    const k = e.key;
    if (k === 'Escape') { e.preventDefault(); e.stopPropagation(); stopPick(); return; }
    if (k === 'Enter') { e.preventDefault(); e.stopPropagation(); const B = pick.cursor && st.lastOccs.get(pick.cursor); if (B) choosePartner(B); return; }
    if (!k.startsWith('Arrow')) return;
    e.preventDefault(); e.stopPropagation();
    const from = (pick.cursor && st.lastOccs.get(pick.cursor)) || pick.A;
    const all = [...st.lastOccs.values()].filter((o) => o.key !== pick.A.key && o.status !== 'cancelled');
    let next = null;
    if (k === 'ArrowUp' || k === 'ArrowDown') {
      const day = all.concat([pick.A]).filter((o) => o.date === from.date).sort((a, b) => a.start_min - b.start_min || (a.key < b.key ? -1 : 1));
      const i = day.findIndex((o) => o.key === from.key);
      next = day[i + (k === 'ArrowUp' ? -1 : 1)];
      if (next && next.key === pick.A.key) next = day[i + (k === 'ArrowUp' ? -2 : 2)];
    } else {
      const dates = st.dates();
      for (let i = dates.indexOf(from.date) + (k === 'ArrowLeft' ? -1 : 1); i >= 0 && i < dates.length && !next; i += k === 'ArrowLeft' ? -1 : 1) {
        const day = all.filter((o) => o.date === dates[i]);
        next = day.sort((a, b) => Math.abs(a.start_min - from.start_min) - Math.abs(b.start_min - from.start_min))[0] || null;
      }
    }
    if (!next) return;
    pick.cursor = next.key;
    badges();
    const el = document.querySelector('.block[data-key="' + CSS.escape(next.key) + '"]');
    if (el) el.scrollIntoView({ block: 'nearest' });
    const live = document.getElementById('swap-live');
    if (live) live.textContent = next.title + ' ' + D.fmtMin(next.start_min) + ': ' + fit(pick.A, next, ctx()).text;
  }, true);
  function keyPick(A) {
    startPick(A);
    if (!pick) return;
    pick.keys = true;
    const banner = document.getElementById('swap-banner');
    if (banner) banner.firstChild.replaceChildren('Swap ', h('strong', null, A.title), ' with… ↑↓ same day, ←→ next day, Enter, Esc');
  }

  // [ / ]: swap with the previous / next block of the day.
  function adjacent(A, dir) {
    const B = SW.adjacent(A, dir, ctx());
    if (!B) { TB.toast.show(dir < 0 ? 'No earlier block that day' : 'No later block that day'); return; }
    run(A, B, { direct: true });
  }

  // ---------- Bump ----------
  // Before a move or new block X lands: what does on_overlap say? → 'overlap' | 'bump' | '' (cancel).
  async function overlapChoice(X, force) {
    const p = SW.planBump(X, ctx());
    if (!p.displaced) return { how: 'overlap' };
    const mode = force ? 'bump' : st.settings.on_overlap;
    if (mode !== 'ask') return { how: mode, plan: p };
    const names = p.moves.concat(p.spill).map((m) => m.occ.title);
    const how = await choose({ title: 'Overlaps ' + names.join(', '), text: 'Bump moves ' + (names.length === 1 ? 'it' : 'them') + ' to the next free time that day' + (inboxed(p) ? '; ' + inboxed(p) + ' go' + (inboxed(p) === 1 ? 'es' : '') + ' to the inbox' : '') + '.',
      buttons: [{ label: 'Cancel', value: '' }, { label: 'Keep overlap', value: 'overlap' }, { label: 'Bump others', value: 'bump', kind: 'primary' }] });
    return how ? { how, plan: p } : null;
  }
  // Run `write` (the move itself) and the bump as one 'bump' group.
  function withBump(X, plan, write) {
    let gid;
    try {
      gid = R.group({ kind: 'bump', reason: 'life_happened', label: 'Moved ' + q(X.title) + ', bumped ' + plan.displaced }, () => {
        write();
        return R.commitPlan(plan, { kind: 'bump', reason: 'life_happened', label: '' }); // joins this group → its id
      });
    } catch (e) { TB.app.fail(e); return false; }
    const n = plan.displaced, ib = inboxed(plan);
    toast(X.title + ' placed · ' + n + ' bumped' + (ib ? ' (' + ib + ' to the inbox)' : ''), gid, n);
    return true;
  }
  // b: the selected block bumps whatever it overlaps.
  function bumpSelected(X) {
    const c = ctx();
    const p = SW.planBump(X, c);
    if (!p.displaced) { TB.toast.show('Nothing to bump'); return; }
    const gid = commit(p, { kind: 'bump', reason: 'life_happened', label: 'Bumped ' + p.displaced + ' for ' + q(X.title), text: 'Bumped ' + p.displaced + ' for ' + X.title + (inboxed(p) ? ' (' + inboxed(p) + ' to the inbox)' : '') });
    return gid;
  }

  // ---------- Running late: shift the rest of the day (day header ⋯, l) ----------
  function dayMenu(d) {
    const terms = TB.semesterUI.dayInfo([d]).terms;
    const today = d === D.today();
    const from = h('input', { class: 'input', type: 'time', id: 'sh-from', value: D.fmtMin(today ? Math.min(1435, Math.ceil(D.nowMin() / 5) * 5) : st.settings.day_start_hour * 60), step: 300 });
    const n = h('input', { class: 'input', type: 'number', id: 'sh-n', value: '15', step: '5', min: '-240', max: '240', inputmode: 'numeric' });
    const kind = h('select', { class: 'select', id: 'sh-kind' }, h('option', { value: 'absorb' }, 'Gaps absorb it'), h('option', { value: 'fixed' }, 'Move everything'));
    let plan = null;
    return modal({
      title: 'Running late · ' + D.label(d, { long: true }),
      build(dlg) {
        const out = h('div', { class: 'swap-preview', id: 'sh-preview', 'aria-live': 'polite' });
        const go = h('button', { type: 'button', class: 'btn btn-primary', id: 'sh-go', onclick: () => { dlg.close(''); if (plan) apply(); } }, 'Shift');
        const c = ctx();
        function show() {
          const m = parseTime(from.value), N = Math.round(+n.value || 0);
          plan = m == null || !N ? null : SW.planShift(d, m, N, kind.value, c);
          const nothing = !plan || (!plan.moves.length && !plan.spill.length);
          out.replaceChildren(nothing ? h('p', { class: 'muted' }, 'Nothing to move') : h('p', { class: 'swap-moves num' }, SW.describe(plan, c.byKey)),
            ...(plan ? plan.errors.map((e) => h('p', { class: 'field-error' }, e)).concat(plan.warnings.map((w) => h('p', { class: 'menu-note' }, w))) : []));
          go.disabled = nothing || !plan.ok;
        }
        function apply() {
          const N = Math.round(+n.value);
          commit(plan, { kind: 'shift', reason: 'shift', label: 'Shifted ' + D.label(d) + ' by ' + N + ' min', text: 'Shifted ' + plan.moves.length + ' block' + (plan.moves.length === 1 ? '' : 's') + ' by up to ' + Math.abs(N) + ' min' + (plan.spill.length ? ' · ' + plan.spill.length + ' moved past a locked block' : '') });
        }
        const steps = h('div', { class: 'mode-chips', role: 'group', 'aria-label': 'Minutes' }, [-30, -15, -5, 5, 15, 30, 60].map((x) => h('button', { type: 'button', onclick: () => { n.value = String(x); show(); } }, (x > 0 ? '+' : '−') + Math.abs(x))));
        const field = (id, label, el) => h('div', { class: 'field' }, h('label', { for: id }, label), el);
        for (const el of [from, n, kind]) el.addEventListener('input', show);
        dlg.append(h('div', { class: 'dlg-body stack' },
          h('div', { class: 'row' }, field('sh-from', 'From', from), field('sh-n', 'Minutes', n)), steps,
          field('sh-kind', 'How', kind), out,
          terms ? h('button', { type: 'button', class: 'btn btn-ghost', id: 'sh-uni', onclick: () => { dlg.close(''); TB.semesterUI.dayMenu(d); } }, icon('school', 16), 'University closed, timetable…') : null),
        h('div', { class: 'dlg-foot' }, h('span', { class: 'spacer' }), h('button', { type: 'button', class: 'btn', onclick: () => dlg.close('') }, 'Cancel'), go));
        show();
      },
    });
  }
  function parseTime(v) { const m = /^(\d{1,2}):(\d{2})$/.exec(v || ''); return m ? +m[1] * 60 + +m[2] : null; }

  TB.swapUI = { ctx, run, startPick, keyPick, stopPick, choosePartner, fit, adjacent, overlapChoice, withBump, bumpSelected, dayMenu, followingReason,
    get picking() { return pick; } };
})();
