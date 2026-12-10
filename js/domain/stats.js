// Pure: weekly planned/done aggregates, free time, month-cell summaries.
(function () {
  'use strict';
  const len = (o) => o.end_min - o.start_min;

  // occs: displayed occurrences in the week (cancelled already excluded, re-checked here).
  // categories: all categories (archived ones still count). Returns rows in category order,
  // plus an 'Uncategorized' row (id null) when it has any minutes.
  function weekStats(occs, categories) {
    const rows = new Map(categories.map((c) => [c.id, { id: c.id, name: c.name, color: c.color, planned: 0, done: 0, skipped: 0 }]));
    const none = { id: null, name: 'Uncategorized', color: null, planned: 0, done: 0, skipped: 0 };
    for (const o of occs) {
      if (o.status === 'cancelled') continue;
      const r = (o.category_id != null && rows.get(o.category_id)) || none;
      r.planned += len(o);
      if (o.status === 'done') r.done += len(o);
      else if (o.status === 'skipped') r.skipped += len(o);
    }
    const list = [...rows.values(), none].filter((r) => r.planned > 0);
    for (const r of list) r.rate = r.planned ? r.done / r.planned : null;
    const total = list.reduce((t, r) => ({ planned: t.planned + r.planned, done: t.done + r.done, skipped: t.skipped + r.skipped }), { planned: 0, done: 0, skipped: 0 });
    total.rate = total.planned ? total.done / total.planned : null;
    return { rows: list, total };
  }

  // Length of the union of [start, end) intervals, clipped to [lo, hi).
  function unionMinutes(items, lo, hi) {
    const iv = items.map((o) => [Math.max(lo, o.start_min), Math.min(hi, o.end_min)]).filter(([s, e]) => e > s).sort((a, b) => a[0] - b[0]);
    let total = 0, curS = -1, curE = -1;
    for (const [s, e] of iv) {
      if (s > curE) { total += curE - curS; curS = s; curE = e; } else if (e > curE) curE = e;
    }
    return total + (curE - curS);
  }
  function freeMinutes(dayOccs, dayStartHour, dayEndHour) {
    const lo = dayStartHour * 60, hi = dayEndHour * 60;
    return (hi - lo) - unionMinutes(dayOccs.filter((o) => o.status !== 'cancelled'), lo, hi);
  }

  // Earliest slot-aligned start ≥ from where [s, s + dur) hits no block and fits in [lo, hi); null if none.
  function nextFree(dayOccs, from, dur, lo, hi, slot) {
    const iv = dayOccs.filter((o) => o.status !== 'cancelled').map((o) => [o.start_min, o.end_min]).sort((a, b) => a[0] - b[0]);
    let s = Math.ceil(Math.max(lo, from) / slot) * slot;
    for (const [a, b] of iv) {
      if (s + dur <= a) break;            // fits before this block (later ones start even later)
      if (b > s) s = Math.ceil(b / slot) * slot;
    }
    return s + dur <= hi ? s : null;
  }

  // Any overlapping pair among one day's occurrences.
  function hasOverlap(dayOccs) {
    const s = dayOccs.filter((o) => o.status !== 'cancelled').slice().sort((a, b) => a.start_min - b.start_min);
    let maxEnd = -1;
    for (const o of s) { if (o.start_min < maxEnd) return true; maxEnd = Math.max(maxEnd, o.end_min); }
    return false;
  }

  // Minutes per category for one day, largest first.
  function dayByCategory(dayOccs) {
    const m = new Map();
    for (const o of dayOccs) if (o.status !== 'cancelled') m.set(o.category_id, (m.get(o.category_id) || 0) + len(o));
    return [...m.entries()].map(([category_id, minutes]) => ({ category_id, minutes })).sort((a, b) => b.minutes - a.minutes);
  }

  // Minutes per date: { date: { planned, done } }. Cancelled blocks don't count.
  function byDate(occs) {
    const out = {};
    for (const o of occs) {
      if (o.status === 'cancelled') continue;
      const r = out[o.date] || (out[o.date] = { planned: 0, done: 0 });
      r.planned += len(o);
      if (o.status === 'done') r.done += len(o);
    }
    return out;
  }

  // Weekly totals for the weeks starting at each date in weekStarts (7 days each).
  function weekly(occs, weekStarts, addDays) {
    const days = byDate(occs);
    return weekStarts.map((ws) => {
      let planned = 0, done = 0;
      for (let i = 0; i < 7; i++) { const r = days[addDays(ws, i)]; if (r) { planned += r.planned; done += r.done; } }
      return { start: ws, planned, done, rate: planned ? done / planned : null };
    });
  }

  // Closed deadlines per month of their due date: done = on time, submitted = late, missed.
  // Informational ones and cancelled ones never count.
  function deadlineRecord(rows, months) {
    const out = months.map((m) => ({ month: m, onTime: 0, late: 0, missed: 0 }));
    const at = new Map(out.map((r) => [r.month, r]));
    for (const d of rows) {
      if (d.informational) continue;
      const r = at.get(String(d.due_date).slice(0, 7));
      if (!r) continue;
      if (d.status === 'done') r.onTime++;
      else if (d.status === 'submitted') r.late++;
      else if (d.status === 'missed') r.missed++;
    }
    return out;
  }

  TB.stats = { weekStats, unionMinutes, freeMinutes, nextFree, hasOverlap, dayByCategory, byDate, weekly, deadlineRecord };
})();
