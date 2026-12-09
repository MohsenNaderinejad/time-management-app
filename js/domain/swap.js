// Swap, bump, shift and free-slot planners (PROMPTv3 9). Pure: occurrences in, a Plan out; the repo commits it.
// Plan = { ok, errors[], warnings[], moves: [{ key, from, to, sideEffect }], spill: [{ key, from, to | null, overflow }] }
// ctx = { occsOn(date) → displayed occurrences, now: { date, min }, settings, lo, hi (planning window minutes),
//         deadlineOf(o) → { date, min } | null }
(function () {
  'use strict';
  const D = TB.dates;

  const isLocked = (o) => !!o.locked || o.source === 'class';
  const live = (o) => o.status !== 'cancelled';
  const len = (o) => o.end_min - o.start_min;
  const iv = (o) => ({ date: o.date, start: o.start_min, end: o.end_min });
  const hits = (a, b) => a.date === b.date && a.start < b.end && b.start < a.end; // half-open: touching is fine
  const future = (o, now) => o.date > now.date || (o.date === now.date && o.start_min >= now.min);
  // Can the planner move o? Locked, past and non-planned blocks never move.
  function movable(o, now) {
    if (isLocked(o)) return 'Locked (' + (o.source === 'class' ? 'class' : 'locked') + ')';
    if (o.status !== 'planned') return 'Only planned blocks move';
    if (!future(o, now)) return 'Past blocks are triaged, not swapped';
    return '';
  }
  const fmt = (to) => D.fmtMin(to.start);

  // Final positions of every occurrence on the given dates after `moves` (spilled ones removed).
  function after(ctx, moves, spill, dates) {
    const moved = new Map(moves.map((m) => [m.key, m.to]));
    const gone = new Set(spill.map((s) => s.key));
    const out = [];
    for (const d of dates) for (const o of ctx.occsOn(d).filter(live)) {
      if (gone.has(o.key)) continue;
      const to = moved.get(o.key);
      if (to && to.date !== d) continue; // listed on its new day below
      out.push(Object.assign({}, o, to ? { date: to.date, start_min: to.start, end_min: to.end } : {}));
    }
    for (const m of moves) if (m.to.date !== m.from.date && dates.includes(m.to.date)) {
      const o = dates.flatMap((d) => ctx.occsOn(d)).find((x) => x.key === m.key) || ctx.byKey(m.key);
      if (o) out.push(Object.assign({}, o, { date: m.to.date, start_min: m.to.start, end_min: m.to.end }));
    }
    return out;
  }

  // Refuse: overlap with a locked block, crossing midnight, outside [0, 1440]. Warn: overlap with unlocked
  // blocks, outside visible hours, after a linked deadline, a shrink.
  function validate(plan, ctx) {
    const s = ctx.settings;
    const dates = [...new Set(plan.moves.flatMap((m) => [m.from.date, m.to.date]).concat(plan.spill.filter((x) => x.to).map((x) => x.to.date)))];
    const final = after(ctx, plan.moves.concat(plan.spill.filter((x) => x.to).map((x) => ({ key: x.key, from: x.from, to: x.to }))), plan.spill.filter((x) => !x.to), dates);
    const byKey = new Map(final.map((o) => [o.key, o]));
    const name = (k) => (byKey.get(k) || ctx.byKey(k) || { title: 'a block' }).title;
    for (const m of plan.moves.concat(plan.spill.filter((x) => x.to))) {
      const t = m.to;
      if (t.start < 0 || t.end > 1440 || t.end <= t.start) { plan.errors.push('"' + name(m.key) + '" would leave the day'); continue; }
      for (const o of final) {
        if (o.key === m.key || !hits(t, iv(o))) continue;
        if (isLocked(o)) plan.errors.push('"' + name(m.key) + '" would overlap locked "' + o.title + '"');
        else if (!plan.moves.some((x) => x.key === o.key) || o.key > m.key) plan.warnings.push('"' + name(m.key) + '" overlaps "' + o.title + '"');
      }
      if (t.start < s.day_start_hour * 60 || t.end > s.day_end_hour * 60) plan.warnings.push('"' + name(m.key) + '" leaves the visible hours');
      const o = ctx.byKey(m.key);
      const dl = o && ctx.deadlineOf && ctx.deadlineOf(o);
      if (dl && (t.date > dl.date || (t.date === dl.date && dl.min != null && t.end > dl.min))) plan.warnings.push('"' + name(m.key) + '" lands after its deadline');
      if (t.end - t.start < m.from.end - m.from.start) plan.warnings.push('"' + name(m.key) + '" shrinks to ' + (t.end - t.start) + ' min');
    }
    plan.errors = [...new Set(plan.errors)];
    plan.warnings = [...new Set(plan.warnings)];
    plan.ok = !plan.errors.length;
    return plan;
  }
  const empty = () => ({ ok: true, errors: [], warnings: [], moves: [], spill: [] });
  const move = (o, to, side) => ({ key: o.key, from: iv(o), to, sideEffect: !!side, occ: o }); // occ: the plan commits without a lookup

  // First free slot of length L on date in [from, hi), slot-aligned, given busy occurrences.
  function slotOn(date, L, from, hi, busy, slot) {
    const xs = busy.filter((o) => o.date === date && live(o)).map((o) => [o.start_min, o.end_min]).sort((a, b) => a[0] - b[0]);
    let t = Math.ceil(from / slot) * slot;
    for (const [s0, e0] of xs) {
      if (e0 <= t) continue;
      if (s0 - t >= L) break;
      t = Math.max(t, Math.ceil(e0 / slot) * slot);
    }
    return t + L <= hi ? { date, start: t, end: t + L } : null;
  }
  // Overflow for a block that found no slot: next_days (within 7 days) or the inbox.
  function overflow(o, ctx, busyExtra) {
    if (ctx.settings.bump_overflow === 'next_days') {
      for (let i = 1; i <= 7; i++) {
        const d = D.addDays(o.date, i);
        const to = slotOn(d, len(o), ctx.lo, ctx.hi, ctx.occsOn(d).concat(busyExtra.filter((x) => x.date === d)), ctx.settings.slot_min);
        if (to) return { key: o.key, from: iv(o), to, overflow: 'next_days', occ: o };
      }
    }
    return { key: o.key, from: iv(o), to: null, overflow: 'inbox', occ: o };
  }
  const asOcc = (o, to) => Object.assign({}, o, { date: to.date, start_min: to.start, end_min: to.end });

  // Absorb chain (9.4) over `list` (unlocked, by start) on one day: shift₁ = N, shiftᵢ = max(0, shiftᵢ₋₁ − max(0, gapᵢ)).
  // Locked blocks are walls: a block that would hit one or pass the day end spills to the next free slot after the
  // wall (else overflow); blocks after the wall stay. first = { prevEnd } for a push (gap of the first follower).
  function chain(day, list, N, fixed, ctx, placed) {
    const plan = empty();
    const walls = day.filter(isLocked);
    let shift = N, prevEnd = null;
    let wallAt = Infinity;
    for (const o of list) {
      if (o.start_min >= wallAt) break; // blocks after the wall stay
      if (prevEnd != null && !fixed) shift = Math.max(0, shift - Math.max(0, o.start_min - prevEnd));
      prevEnd = o.end_min;
      if (shift <= 0) break;
      const to = { date: o.date, start: o.start_min + shift, end: o.end_min + shift };
      const wall = walls.find((w) => hits(to, iv(w)));
      if (wall || to.end > 1440) {
        if (wall) wallAt = Math.min(wallAt, wall.start_min);
        const busy = day.filter((x) => !list.includes(x) || x.start_min >= wallAt).concat(placed);
        const s = slotOn(o.date, len(o), wall ? wall.end_min : 1440, 1440, busy, ctx.settings.slot_min);
        const sp = s ? { key: o.key, from: iv(o), to: s, overflow: 'after_wall', occ: o } : overflow(o, ctx, placed);
        plan.spill.push(sp);
        if (sp.to) placed.push(asOcc(o, sp.to));
        continue;
      }
      plan.moves.push(move(o, to, true));
      placed.push(asOcc(o, to));
    }
    return plan;
  }

  // ---------- 9.2 Swap ----------
  function neighborsOf(A, B, ctx) {
    if (A.date !== B.date) return null;
    const [P, Q] = A.start_min <= B.start_min ? [A, B] : [B, A];
    if (Q.start_min < P.end_min) return null;
    const between = ctx.occsOn(P.date).filter(live).some((o) => o.key !== P.key && o.key !== Q.key && o.start_min < Q.start_min && o.end_min > P.end_min);
    return between ? null : [P, Q];
  }
  function planSwap(A, B, mode, ctx) {
    const plan = empty();
    if (A.key === B.key) return Object.assign(plan, { ok: false, errors: ['Pick another block'] });
    for (const o of [A, B]) { const why = movable(o, ctx.now); if (why) plan.errors.push('"' + o.title + '": ' + why); }
    if (plan.errors.length) return Object.assign(plan, { ok: false });
    const LA = len(A), LB = len(B);
    if (mode === 'auto') {
      const nb = neighborsOf(A, B, ctx);
      if (nb) return Object.assign(planSwap(A, B, 'neighbors', ctx), { mode: 'neighbors' });
      const an = planSwap(A, B, 'anchor', ctx);
      if (an.ok && !an.warnings.some((w) => w.includes('overlaps'))) return Object.assign(an, { mode: 'anchor' });
      return { ok: false, choose: true, errors: [], warnings: [], moves: [], spill: [], previews: { anchor: an, exact: planSwap(A, B, 'exact', ctx), push: planSwap(A, B, 'push', ctx) } };
    }
    if (mode === 'neighbors') {
      const nb = neighborsOf(A, B, ctx);
      if (!nb) return Object.assign(plan, { ok: false, errors: ['Not neighbors'] });
      const [P, Q] = nb, Lp = len(P), Lq = len(Q), g = Q.start_min - P.end_min;
      plan.moves.push(move(Q, { date: P.date, start: P.start_min, end: P.start_min + Lq }), move(P, { date: P.date, start: P.start_min + Lq + g, end: Q.end_min }));
      plan.mode = 'neighbors';
      return validate(plan, ctx);
    }
    if (mode === 'exact') {
      plan.moves.push(move(A, iv(B)), move(B, iv(A)));
      plan.mode = 'exact';
      return validate(plan, ctx);
    }
    // anchor (and the first half of push): each takes the other's start and keeps its length
    plan.moves.push(move(A, { date: B.date, start: B.start_min, end: B.start_min + LA }), move(B, { date: A.date, start: A.start_min, end: A.start_min + LB }));
    plan.mode = mode === 'push' ? 'push' : 'anchor';
    if (mode === 'push' && LA !== LB) {
      const [big, to] = LA > LB ? [A, plan.moves[0].to] : [B, plan.moves[1].to];
      const day = ctx.occsOn(to.date).filter(live);
      const placed = [asOcc(big, to), ...(plan.moves.filter((m) => m.key !== big.key && m.to.date === to.date).map((m) => asOcc(m.key === A.key ? A : B, m.to)))];
      const followers = day.filter((o) => o.key !== A.key && o.key !== B.key && !isLocked(o) && o.status === 'planned' && o.start_min >= to.start && future(o, ctx.now)).sort((a, b) => a.start_min - b.start_min);
      if (followers.length) {
        const N = Math.max(0, to.end - followers[0].start_min);
        const c = chain(day.filter((o) => o.key !== A.key && o.key !== B.key), followers, N, false, ctx, placed);
        plan.moves.push(...c.moves);
        plan.spill.push(...c.spill);
      }
    }
    return validate(plan, ctx);
  }

  // Task swap (9.4): exchange task links; titles/categories only where a block's title equals its task's title.
  function planTaskSwap(a, b, taskOf) {
    const ta = a.task_id ? taskOf(a.task_id) : null, tb = b.task_id ? taskOf(b.task_id) : null;
    const patch = (blk, from, to) => {
      const p = { task_id: to ? to.id : null };
      if (from && blk.title === from.title && to) Object.assign(p, { title: to.title, category_id: to.category_id });
      return p;
    };
    return { ok: !!(ta || tb), errors: ta || tb ? [] : ['Neither block has a task'], warnings: [], moves: [], spill: [],
      edits: [{ key: a.key, patch: patch(a, ta, tb), occ: a }, { key: b.key, patch: patch(b, tb, ta), occ: b }] };
  }

  // ---------- 9.4 Bump: X (new or moved, at X.date/start/end) pushes overlapped unlocked planned blocks later ----------
  function planBump(X, ctx) {
    const plan = empty();
    const day = ctx.occsOn(X.date).filter((o) => live(o) && o.key !== X.key);
    const xi = { date: X.date, start: X.start_min, end: X.end_min };
    const displaced = day.filter((o) => !isLocked(o) && o.status === 'planned' && hits(xi, iv(o)) && future(o, ctx.now)).sort((a, b) => a.start_min - b.start_min);
    const placed = [Object.assign({}, X)];
    const stay = day.filter((o) => !displaced.includes(o));
    for (const o of displaced) {
      const to = slotOn(X.date, len(o), X.end_min, 1440, stay.concat(placed), ctx.settings.slot_min);
      if (to) { plan.moves.push(move(o, to, true)); placed.push(asOcc(o, to)); } else {
        const sp = overflow(o, ctx, placed);
        plan.spill.push(sp);
        if (sp.to) placed.push(asOcc(o, sp.to));
      }
    }
    plan.displaced = displaced.length;
    return plan;
  }

  // ---------- 9.4 Shift the rest of the day: N minutes from fromMin, fixed or absorb ----------
  function planShift(date, fromMin, N, kind, ctx) {
    const day = ctx.occsOn(date).filter(live);
    const list = day.filter((o) => !isLocked(o) && o.status === 'planned' && o.start_min >= fromMin && future(o, ctx.now)).sort((a, b) => a.start_min - b.start_min);
    if (!N || !list.length) return empty();
    if (N > 0) {
      const plan = chain(day, list, N, kind === 'fixed', ctx, []);
      for (const m of plan.moves) m.sideEffect = false; // a shift is what I asked for
      return validate(plan, ctx);
    }
    // Earlier: never before the start time or into the predecessor (shortcut: absorb behaves like fixed when pulling back).
    const plan = empty();
    const prior = day.filter((o) => !list.includes(o) && o.end_min > fromMin && o.start_min < list[0].start_min);
    let floor = Math.max(fromMin, ...prior.map((o) => o.end_min));
    for (const o of list) {
      const s = Math.max(o.start_min + N, floor);
      if (s !== o.start_min) plan.moves.push(move(o, { date, start: s, end: s + len(o) }));
      floor = s + len(o);
    }
    return validate(plan, ctx);
  }

  // ---------- 9.6 Free slots and partners ----------
  function freeSlots(L, from, days, ctx, k) {
    const out = [];
    for (let i = 0; i < (days || 14) && out.length < (k || 3); i++) {
      const d = D.addDays(from.date, i);
      let t = Math.max(ctx.lo, i === 0 ? from.min : 0);
      while (out.length < (k || 3)) {
        const s = slotOn(d, L, t, ctx.hi, ctx.occsOn(d), ctx.settings.slot_min);
        if (!s) break;
        out.push(s);
        // next gap: skip past the end of this free interval
        const nextBusy = ctx.occsOn(d).filter((o) => live(o) && o.start_min >= s.end).sort((a, b) => a.start_min - b.start_min)[0];
        if (!nextBusy) break;
        t = nextBusy.end_min;
      }
    }
    return out;
  }
  // P1 ranking: unlocked planned future blocks in `dates`, equal length first, then same day, then nearest.
  function suggestPartners(A, dates, ctx, k) {
    const dist = (o) => Math.abs(D.diffDays(A.date, o.date) * 1440 + o.start_min - A.start_min);
    return dates.flatMap((d) => ctx.occsOn(d)).filter((o) => o.key !== A.key && live(o) && !movable(o, ctx.now))
      .sort((a, b) => Math.abs(len(a) - len(A)) - Math.abs(len(b) - len(A)) || (b.date === A.date) - (a.date === A.date) || dist(a) - dist(b))
      .slice(0, k || 3);
  }

  // Previous / next block on the same day (for [ and ]).
  function adjacent(A, dir, ctx) {
    const day = ctx.occsOn(A.date).filter((o) => live(o) && o.key !== A.key).sort((a, b) => a.start_min - b.start_min);
    return dir < 0 ? day.filter((o) => o.start_min < A.start_min).pop() || null : day.find((o) => o.start_min > A.start_min) || null;
  }

  const describe = (plan, byKey) => plan.moves.concat(plan.spill).map((m) => {
    const o = m.occ || byKey(m.key) || { title: 'Block' };
    if (!m.to) return o.title + ' → inbox';
    return o.title + ' ' + (m.to.date !== m.from.date ? D.label(m.from.date) + ' ' : '') + D.fmtMin(m.from.start) + ' → ' + (m.to.date !== m.from.date ? D.label(m.to.date) + ' ' : '') + fmt(m.to) + (m.sideEffect ? ' (pushed)' : '');
  }).join(' · ');

  TB.swap = { isLocked, movable, planSwap, planTaskSwap, planBump, planShift, freeSlots, suggestPartners, adjacent, validate, describe, neighborsOf };
})();
