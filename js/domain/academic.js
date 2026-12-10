// Class sessions from a term's timetable (PROMPTv3 8.3). Pure: rows in, virtual sessions out.
// ctx: { periods: term_periods of t, overrides: day_overrides (term_id NULL or t.id), meetings, exceptions }
(function () {
  'use strict';
  const D = TB.dates;

  const suppressing = (ctx) => ctx.periods.filter((p) => p.suppresses_classes);
  const inPeriods = (ps, d) => ps.some((p) => p.start_date <= d && d <= p.end_date);
  const overridesOn = (t, ctx, d) => ctx.overrides.filter((o) => o.date === d && (o.term_id == null || o.term_id === t.id));

  // 1-based week of d; skip_breaks drops whole earlier weeks that lie entirely in class-suppressing periods.
  function weekIndex(t, d, ctx) {
    const w = Math.floor(D.diffDays(t.week_anchor, d) / 7) + 1;
    if (t.week_counting !== 'skip_breaks' || w <= 1) return w;
    const ps = suppressing(ctx);
    let skipped = 0;
    for (let k = 0; k < w - 1; k++) {
      const s = D.addDays(t.week_anchor, 7 * k);
      let all = true;
      for (let i = 0; i < 7 && all; i++) all = inPeriods(ps, D.addDays(s, i));
      if (all) skipped++;
    }
    return w - skipped;
  }
  const mod = (a, n) => ((a % n) + n) % n;
  const slot = (t, d, ctx) => mod(weekIndex(t, d, ctx) - 1 + t.week1_slot - 1, t.rotation_weeks) + 1;
  function noClasses(t, d, ctx) {
    if (d < t.instr_start || d > t.instr_end) return true;
    if (inPeriods(suppressing(ctx), d)) return true;
    return overridesOn(t, ctx, d).some((o) => o.kind === 'holiday' || o.kind === 'closure');
  }
  function effWeekday(t, d, ctx) {
    const f = overridesOn(t, ctx, d).find((o) => o.kind === 'follows');
    return f ? f.follows_weekday : D.dow(d);
  }
  // Does meeting m generate a session on date d?
  function generates(t, m, d, ctx) {
    return !noClasses(t, d, ctx) && m.weekday === effWeekday(t, d, ctx)
      && (m.rotation_slot == null || m.rotation_slot === slot(t, d, ctx))
      && (!m.valid_from || d >= m.valid_from) && (!m.valid_to || d <= m.valid_to);
  }

  function emit(m, orig, x) {
    return {
      key: x && x.kind === 'extra' ? 'x' + x.id : 'm' + m.id + ':' + orig, meeting_id: m.id, course_id: m.course_id, type: m.type,
      orig_date: orig, exception_id: x ? x.id : null,
      date: (x && x.new_date) || orig, start_min: x && x.new_start != null ? x.new_start : m.start_min, end_min: x && x.new_end != null ? x.new_end : m.end_min,
      room: (x && x.room) || m.room, status: (x && x.status) || 'planned', note: x ? x.note : '', locked: true, source: 'class',
    };
  }

  // Sessions with their final date in [a, b], sorted by date and start.
  function sessions(t, ctx, a, b) {
    const ex = new Map(ctx.exceptions.filter((x) => x.orig_date).map((x) => [x.meeting_id + ':' + x.orig_date, x]));
    const out = [];
    const lo = a > t.instr_start ? a : t.instr_start, hi = b < t.instr_end ? b : t.instr_end;
    for (let d = lo; d <= hi; d = D.addDays(d, 1)) {
      if (noClasses(t, d, ctx)) continue;
      for (const m of ctx.meetings) {
        if (!generates(t, m, d, ctx)) continue;
        const x = ex.get(m.id + ':' + d);
        if (x && x.kind === 'cancel') continue;
        const s = emit(m, d, x);
        if (s.date >= a && s.date <= b) out.push(s);
      }
    }
    const byId = new Map(ctx.meetings.map((m) => [m.id, m]));
    for (const x of ctx.exceptions) {
      const m = byId.get(x.meeting_id);
      if (!m) continue;
      // an edit moved into [a, b] from outside it, while its original session is still generated
      if (x.kind === 'edit' && x.new_date && x.new_date >= a && x.new_date <= b && (x.orig_date < lo || x.orig_date > hi) && generates(t, m, x.orig_date, ctx)) out.push(emit(m, x.orig_date, x));
      // a make-up: holidays do not suppress it
      if (x.kind === 'extra' && x.new_date >= a && x.new_date <= b) out.push(emit(m, null, x));
    }
    return out.sort((p, q) => (p.date < q.date ? -1 : p.date > q.date ? 1 : p.start_min - q.start_min));
  }

  // Cancel/edit exceptions whose original date no longer generates a session ("Needs attention", never hidden).
  function orphans(t, ctx) {
    const byId = new Map(ctx.meetings.map((m) => [m.id, m]));
    return ctx.exceptions.filter((x) => x.orig_date && byId.has(x.meeting_id) && !generates(t, byId.get(x.meeting_id), x.orig_date, ctx));
  }

  const weekAnchor = (instrStart, wkst) => D.startOfWeek(instrStart, wkst);
  // "Week 7 · odd": the rotation name for 2-week terms, "slot 3 of 4" otherwise; null outside instruction.
  function weekLabel(t, d, ctx) {
    if (d < t.instr_start || d > t.instr_end) return null;
    const w = weekIndex(t, d, ctx);
    if (t.rotation_weeks === 1) return { week: w, text: 'Week ' + w };
    const s = slot(t, d, ctx);
    const name = t.rotation_weeks === 2 ? (s === 1 ? 'odd (فرد)' : 'even (زوج)') : 'slot ' + s + ' of ' + t.rotation_weeks;
    return { week: w, slot: s, text: 'Week ' + w + ' · ' + name, short: t.rotation_weeks === 2 ? (s === 1 ? 'odd' : 'even') : s + '/' + t.rotation_weeks };
  }

  // Grades (PROMPTv3 8.7). as: assessments {weight_pct, max_score, score|null}; graded G = those with a score.
  // → { grade (0..max, null when nothing is graded), secured (weight points), gradedW, totalW, need(t) }.
  // need(t): average (0..max) needed on the ungraded rest for a final t; { secured: true } when already there,
  // { reachable: false, need } when above max, null when nothing is left to grade.
  function grades(as, max) {
    const G = as.filter((a) => a.score != null);
    const totalW = as.reduce((s, a) => s + (+a.weight_pct || 0), 0);
    const gradedW = G.reduce((s, a) => s + (+a.weight_pct || 0), 0);
    const secured = G.reduce((s, a) => s + (+a.weight_pct || 0) * a.score / a.max_score, 0);
    const restW = totalW - gradedW;
    return {
      grade: gradedW > 0 ? max * secured / gradedW : null,
      secured, gradedW, totalW,
      need(t) {
        if (restW <= 0) return null;
        const n = max * ((t / max) * totalW - secured) / restW;
        if (n <= 0) return { secured: true, need: 0 };
        return { need: n, reachable: n <= max };
      },
    };
  }
  // Term GPA = Σ credits·grade / Σ credits over courses with a grade. cs: [{credits, grade|null}].
  function gpa(cs) {
    const g = cs.filter((c) => c.grade != null && c.credits > 0);
    const cr = g.reduce((s, c) => s + c.credits, 0);
    return cr ? { gpa: g.reduce((s, c) => s + c.credits * c.grade, 0) / cr, credits: cr, courses: g.length } : null;
  }

  TB.academic = { weekIndex, slot, noClasses, effWeekday, generates, sessions, orphans, weekAnchor, weekLabel, grades, gpa };
})();
