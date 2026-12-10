// Pure: recurring blocks on top of rrule.js. No DOM, no DB.
// expand() keeps the v1 output shape: keys r<id>:<date>, override rows replace their occurrence, tombstones
// (status 'cancelled') suppress it, moved overrides show on their new date (they come in as real blocks).
// planSplit / planAll turn an edit scope into the rows to write (PROMPTv3 6.6); the repo applies them.
(function () {
  'use strict';
  const D = TB.dates;
  const RR = TB.rrule;

  // Occurrence shape shared by real blocks and virtual ones.
  function fromBlock(b) {
    return {
      key: 'b' + b.id, id: b.id, virtual: false,
      date: b.date, start_min: b.start_min, end_min: b.end_min,
      title: b.title, category_id: b.category_id, task_id: b.task_id, notes: b.notes, status: b.status,
      rule_id: b.rule_id, rule_date: b.rule_date, locked: b.locked || 0, deadline_id: b.deadline_id || null, moved_count: b.moved_count || 0, project_id: b.project_id || null,
    };
  }

  // ctx: { dates: Map rule_id → [{date, kind:'ex'|'add'}], pauses: Map rule_id → [{start_date, end_date}], holidays: Set }
  function ruleCtx(ctx, id) {
    const ds = (ctx && ctx.dates && ctx.dates.get(id)) || [];
    return {
      exdates: ds.filter((x) => x.kind === 'ex').map((x) => x.date),
      rdates: ds.filter((x) => x.kind === 'add').map((x) => x.date),
      pauses: (ctx && ctx.pauses && ctx.pauses.get(id)) || [],
      holidays: ctx && ctx.holidays,
    };
  }

  // overrides: blocks rows with rule_id set (any status, incl. tombstones) whose rule_date is in [a, b].
  function expand(rules, overrides, a, b, ctx) {
    const taken = new Set(overrides.map((o) => o.rule_id + ':' + o.rule_date));
    const out = [];
    for (const r of rules) {
      for (const d of RR.expand(r, a, b, ruleCtx(ctx, r.id))) {
        if (taken.has(r.id + ':' + d)) continue;
        out.push({
          key: 'r' + r.id + ':' + d, id: null, virtual: true,
          date: d, start_min: r.start_min, end_min: r.end_min,
          title: r.title, category_id: r.category_id, task_id: null, notes: r.notes, status: 'planned',
          rule_id: r.id, rule_date: d, locked: r.locked || 0, project_id: r.project_id || null,
        });
      }
    }
    return out;
  }

  // Raw instances in [from, to] (no exclusions), honouring COUNT/UNTIL.
  const rawIn = (rule, from, to) => (from > to ? [] : RR.expand(rule, from, to));
  const first = (rule) => rawIn(rule, rule.dtstart, rule.last_date || D.addDays(rule.dtstart, 366 * 5))[0] || rule.dtstart;
  const isFirst = (rule, d) => d <= first(rule);
  const withLast = (r) => Object.assign(r, { last_date: RR.lastDate(r) });
  const occurs = (rule, d, rdates) => rawIn(rule, d, d).length > 0 || (rdates || []).includes(d);

  // The same pattern moved by delta days, for "this and following"/"all" after a drag to another day.
  // Weekly days rotate; daily is unchanged; a single month day shifts within 1..28. Anything else → null (only this).
  function shiftRule(rrule, delta) {
    if (!delta) return rrule;
    const p = RR.parse(rrule);
    if (p.freq === 'DAILY' && !p.byday.length && !p.bymonthday.length) return rrule;
    if (p.freq === 'WEEKLY' && p.byday.every((d) => !d.n) && !p.bysetpos.length) {
      const k = ((delta % 7) + 7) % 7;
      return RR.format(Object.assign({}, p, { byday: p.byday.map((d) => ({ n: 0, wd: (d.wd + k) % 7 })) }));
    }
    if ((p.freq === 'MONTHLY' || p.freq === 'YEARLY') && p.bymonthday.length === 1 && !p.byday.length && !p.bysetpos.length) {
      const v = p.bymonthday[0] + delta;
      if (p.bymonthday[0] > 0 && v >= 1 && v <= 28) return RR.format(Object.assign({}, p, { bymonthday: [v] }));
    }
    return null;
  }

  // What happens to each override once the series becomes nr (only those with rule_date ≥ from are considered):
  // still an occurrence → repoint; tombstone → delete; anything else → orphan (a standalone block, never hidden).
  function overrideActions(nr, overrides, from, rdates) {
    return overrides.filter((o) => o.rule_date >= from).map((o) => ({
      id: o.id,
      action: occurs(nr, o.rule_date, rdates) ? 'repoint' : o.status === 'cancelled' ? 'delete' : 'orphan',
    }));
  }

  const PATTERN = ['rrule', 'dtstart', 'count', 'until'];

  // "All": update in place. V = new values (any of title, category_id, notes, start_min, end_min, rrule, dtstart, count, until).
  function planAll(rule, V, overrides, dates) {
    const nr = Object.assign({}, rule, V);
    if (V.rrule !== undefined || V.dtstart !== undefined) nr.dtstart = RR.snapDtstart(nr.rrule, nr.dtstart) || nr.dtstart;
    withLast(nr);
    const changed = PATTERN.some((k) => nr[k] !== rule[k]);
    const rdates = (dates || []).filter((x) => x.kind === 'add').map((x) => x.date);
    return { kind: 'all', rule: nr, overrides: changed ? overrideActions(nr, overrides, '0000-00-00', rdates).filter((x) => x.action !== 'repoint') : [] };
  }

  // "This and following" at original date d. d2 = the edited occurrence's new date (d when not moved).
  // dates: rule_dates rows [{rowid, date, kind}]; pauses: rule_pauses rows.
  function planSplit(rule, d, V, d2, overrides, dates, pauses) {
    if (isFirst(rule, d)) {
      const vv = Object.assign({}, V);
      if (d2 !== d && V.rrule) vv.dtstart = D.addDays(rule.dtstart, D.diffDays(d, d2));
      return planAll(rule, vv, overrides, dates);
    }
    const k = rule.count ? rawIn(rule, rule.dtstart, D.addDays(d, -1)).length : 0;
    const old = withLast(Object.assign({}, rule, { until: D.addDays(d, -1), count: null }));
    const nr = Object.assign({}, rule, V, { id: undefined });
    nr.dtstart = RR.snapDtstart(nr.rrule, d2) || d2;
    if (V.count === undefined && V.until === undefined) {
      nr.count = rule.count ? rule.count - k : null;
      nr.until = rule.count ? null : rule.until;
    }
    withLast(nr);
    const moved = (dates || []).filter((x) => x.date >= d);
    const rdates = moved.filter((x) => x.kind === 'add').map((x) => x.date);
    const pauseOps = [];
    for (const p of pauses || []) {
      if (p.start_date >= d) pauseOps.push({ op: 'move', id: p.id });
      else if (!p.end_date || p.end_date >= d) pauseOps.push({ op: 'split', id: p.id, oldEnd: D.addDays(d, -1), newStart: d, newEnd: p.end_date });
    }
    return { kind: 'split', old, rule: nr, moveDates: moved, pauseOps, overrides: overrideActions(nr, overrides, d, rdates) };
  }

  // Repeating task (PROMPTv3 6.8): the due date after completing or skipping `current` on `today`, or null when
  // the series is over. rc = ruleCtx(...) for the rule; done = completions so far, this one included (COUNT for every!).
  function nextTaskDate(rule, current, today, rc, done) {
    if (rule.mode !== 'after_completion') {
      // Future dates only, no back-fill (Todoist).
      const from = current >= today ? current : D.addDays(today, -1);
      return RR.nextAfter(rule, from, rc);
    }
    if (rule.count && done >= rule.count) return null;
    const p = RR.parse(rule.rrule), I = p.interval;
    const step = (d) => {
      if (p.freq === 'DAILY') return D.addDays(d, I);
      if (p.freq === 'WEEKLY') {
        let x = D.addDays(d, 7 * I);
        const want = p.byday.map((b) => b.wd);
        if (want.length) while (!want.includes(RR.dow(RR.dn(x)))) x = D.addDays(x, 1); // first BYDAY match on or after
        return x;
      }
      return D.addMonthsG(d, p.freq === 'MONTHLY' ? I : 12 * I); // clamped to the month's last day
    };
    const ex = new Set(rc.exdates || []), hol = rule.skip_holidays && rc.holidays;
    const blocked = (d) => ex.has(d) || (rc.pauses || []).some((q) => d >= q.start_date && (!q.end_date || d <= q.end_date)) || (hol && hol.has(d));
    let d = step(today);
    for (let i = 0; i < 1000 && blocked(d); i++) d = step(d);
    if (blocked(d) || (rule.until && d > rule.until)) return null; // COUNT here counts completions, not dates
    return d;
  }

  TB.recurrence = { expand, fromBlock, ruleCtx, planSplit, planAll, shiftRule, isFirst, occurs, nextTaskDate };
})();
