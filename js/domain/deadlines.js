// Pure: deadline instants, countdown, urgency tiers and panel groups (PROMPTv3 7.3, 7.4, 7.9). No DOM, no DB.
// A deadline is wall time + IANA zone; the instant T is derived. All-day (due_min NULL) ends at the midnight after due_date.
(function () {
  'use strict';
  const D = TB.dates;
  const TZ = TB.tz;
  const H = 36e5, DAY = 864e5;
  const KINDS = ['exam', 'quiz', 'homework', 'project', 'contest', 'application', 'bill', 'paperwork', 'renewal', 'birthday', 'event', 'milestone', 'other'];
  const CLOSED = ['submitted', 'done', 'missed', 'cancelled'];
  const isOpen = (d) => !CLOSED.includes(d.status);

  const instant = (d) => (d.due_min == null ? TZ.instantOf(D.addDays(d.due_date, 1), 0, d.tz) : TZ.instantOf(d.due_date, d.due_min, d.tz));

  // |r| as d h m s with every field in range (7.3 proof); floors, so it never shows more time than is left.
  function split(r) {
    const s = Math.floor(Math.abs(r) / 1000);
    return { d: Math.floor(s / 86400), h: Math.floor((s % 86400) / 3600), m: Math.floor((s % 3600) / 60), s: s % 60, overdue: r <= 0 };
  }
  const p2 = (n) => (n < 10 ? '0' : '') + n;
  const full = (r) => { const x = split(r); return x.d + 'd ' + p2(x.h) + 'h ' + p2(x.m) + 'm ' + p2(x.s) + 's'; };

  // 7.4 time tier, half-open. Closed → 'closed'; an informational one that has passed → 'past'.
  function tier(d, now) {
    if (!isOpen(d)) return 'closed';
    const r = instant(d) - now;
    if (r <= 0) return d.informational ? 'past' : 'overdue';
    if (r >= 7 * DAY) return 'later';
    if (r >= 72 * H) return 'upcoming';
    if (r >= 24 * H) return 'soon';
    return 'critical';
  }

  // Where it sits on the local calendar (zone = the device's): { date, min } (min null for all-day).
  const localDue = (d, zone) => (d.due_min == null ? { date: d.due_date, min: null } : TZ.wallOf(instant(d), zone));

  // "Fri 15 May · 12 days" · "3 days left" · "31h 05m" · "42:17" · "due today" · "overdue by 2h 05m".
  // "N days" is the calendar-day difference of local dates, which is what people mean near midnight.
  function chip(d, now, zone) {
    const r = instant(d) - now;
    const x = split(r);
    const today = TZ.wallOf(now, zone).date;
    const ld = localDue(d, zone).date;
    const days = D.diffDays(today, ld);
    if (!isOpen(d)) return d.status[0].toUpperCase() + d.status.slice(1);
    if (r <= 0) {
      if (d.informational) return 'Passed';
      return 'overdue by ' + (x.d >= 2 ? x.d + ' days' : (x.d * 24 + x.h) + 'h ' + p2(x.m) + 'm');
    }
    if (r >= 7 * DAY) return D.label(ld) + ' · ' + days + ' days';
    if (d.due_min == null) return days === 0 ? 'due today' : days === 1 ? 'due tomorrow' : days + ' days left';
    if (r >= 48 * H) return days + ' days left';
    if (r >= H) return (x.d * 24 + x.h) + 'h ' + p2(x.m) + 'm';
    return p2(x.m) + ':' + p2(x.s);
  }

  // Panel group: overdue · today · tomorrow · week (to the end of this week) · later · closed.
  function group(d, now, zone, weekEnd) {
    const t = tier(d, now);
    if (t === 'closed' || t === 'past') return 'closed';
    if (t === 'overdue') return 'overdue';
    const today = TZ.wallOf(now, zone).date;
    const ld = localDue(d, zone).date;
    if (ld <= today) return 'today';
    if (ld === D.addDays(today, 1)) return 'tomorrow';
    return ld <= weekEnd ? 'week' : 'later';
  }

  // When it is due, with its date: "Thu 10 Dec · 14:00" · "Thu 10 Dec · all day" in the local zone; from another zone
  // both clocks: "Sat 12 Dec 23:59 AoE · Sun 13 Dec 15:29 Tehran" (the second date only when it differs).
  // The panel's compact pill: "8 days late", "5h late", "19h 46m", "3 days left", "Fri · 9 days". Same tiers as chip().
  function chipShort(d, now, zone) {
    const c = chip(d, now, zone);
    const m = /^overdue by (?:(\d+) days|(\d+)h \d+m)$/.exec(c);
    if (m) return m[1] ? m[1] + ' days late' : m[2] + 'h late';
    return c;
  }
  function dueText(d, zone) {
    if (d.due_min == null) return D.label(d.due_date) + ' · all day';
    const T = instant(d), loc = TZ.wallOf(T, zone);
    if (d.tz === zone || TZ.offsetMin(T, d.tz) === TZ.offsetMin(T, zone)) return D.label(loc.date) + ' · ' + D.fmtMin(loc.min);
    return D.label(d.due_date) + ' ' + D.fmtMin(d.due_min) + ' ' + TZ.label(d.tz) + ' · ' + (loc.date !== d.due_date ? D.label(loc.date) + ' ' : '') + D.fmtMin(loc.min) + ' ' + TZ.label(zone);
  }

  // ---------- Slack, start-by, plan backwards (7.5, 7.6) ----------
  // Days are local wall-clock days; intervals are [start, end) minutes of that day.
  // shortcut: minutes are wall-clock, so a DST change inside the window is off by an hour; Tehran has no DST.

  // Linked work W(D): own deadline_id = D, or own NULL and its task's = D (a set: nothing counts twice).
  const inW = (o, id, taskDl) => (o.deadline_id != null ? o.deadline_id === id : o.task_id != null && taskDl(o.task_id) === id);

  // T' = T − buffer: buffer_min, or for a hard deadline with none, hard_buffer_pct of the effort.
  function bufferMin(d, set) {
    if (d.buffer_min) return d.buffer_min;
    return d.hardness === 'hard' && !d.informational && d.effort_min ? Math.round(d.effort_min * set.hard_buffer_pct / 100) : 0;
  }
  // The local window [t0, T') as { from: {date, min}, to: {date, min} }, or null when it is empty.
  function planWindow(d, now, zone, set) {
    const Tp = instant(d) - bufferMin(d, set) * 6e4;
    const t0 = Math.max(now, d.start_by ? TZ.instantOf(d.start_by, 0, zone) : now);
    if (Tp <= t0) return null;
    const a = TZ.wallOf(t0, zone), b = TZ.wallOf(Tp, zone);
    // wallOf floors to the minute; a window start inside a minute starts at the next one
    if (Math.floor(t0 / 6e4) * 6e4 < t0) a.min += 1;
    return { from: a, to: b };
  }
  // Days of the window, each clipped to the planning hours [lo, hi), at most maxDays.
  function windowDays(win, lo, hi, maxDays) {
    const out = [];
    for (let d = win.from.date, i = 0; d <= win.to.date && i < (maxDays || 180); d = D.addDays(d, 1), i++) {
      const a = Math.max(lo, d === win.from.date ? win.from.min : 0), b = Math.min(hi, d === win.to.date ? win.to.min : 1440);
      if (b > a) out.push({ date: d, lo: a, hi: b });
    }
    return out;
  }
  // Union of intervals clipped to [lo, hi), sorted and merged.
  function merge(list, lo, hi) {
    const xs = list.map(([s, e]) => [Math.max(s, lo), Math.min(e, hi)]).filter(([s, e]) => e > s).sort((x, y) => x[0] - y[0]);
    const out = [];
    for (const x of xs) { const l = out[out.length - 1]; if (l && x[0] <= l[1]) l[1] = Math.max(l[1], x[1]); else out.push(x.slice()); }
    return out;
  }
  // Free intervals of [lo, hi) minus the busy ones.
  function freeOf(lo, hi, busy) {
    const out = [];
    let t = lo;
    for (const [s, e] of merge(busy, lo, hi)) { if (s > t) out.push([t, s]); t = Math.max(t, e); }
    if (hi > t) out.push([t, hi]);
    return out;
  }
  const len = (xs) => xs.reduce((n, [s, e]) => n + e - s, 0);

  // days: [{ date, lo, hi, busy: [[s,e]] (every displayed occurrence), linked: [[s,e]] (planned W(D)) }].
  // → { R, P, F, C, S, U, state, startBy: {date, min} | 'late' | null }
  function slack(E, done, days, k) {
    if (!E) return { state: 'no_estimate' };
    const R = Math.max(0, E - done);
    let P = 0, F = 0;
    for (const x of days) { P += len(merge(x.linked, x.lo, x.hi)); F += len(freeOf(x.lo, x.hi, x.busy)); }
    const C = F + P, S = C - R;
    const state = R === 0 ? 'covered' : S < 0 ? 'cant' : S < k * R ? 'at_risk' : 'on_track';
    // Latest start: walk back from T' over free ∪ linked-planned time until R is covered.
    let startBy = null;
    if (R > 0) {
      let need = R;
      startBy = 'late';
      outer: for (let i = days.length - 1; i >= 0; i--) {
        const x = days[i];
        const avail = merge(freeOf(x.lo, x.hi, x.busy).concat(x.linked), x.lo, x.hi);
        for (let j = avail.length - 1; j >= 0; j--) {
          const [s, e] = avail[j];
          if (e - s >= need) { startBy = { date: x.date, min: e - need }; break outer; }
          need -= e - s;
        }
      }
    }
    return { R, P, F, C, S, U: Math.max(0, R - P), state, startBy };
  }
  // Shown tier: the more severe of the time tier and slack (at risk → at least soon; can't make it → critical).
  const ORDER = ['closed', 'past', 'later', 'upcoming', 'soon', 'critical', 'overdue'];
  function shownTier(t, sl) {
    if (!sl || ORDER.indexOf(t) < ORDER.indexOf('later')) return t;
    const need = sl.state === 'cant' ? 'critical' : sl.state === 'at_risk' ? 'soon' : null;
    return need && ORDER.indexOf(need) > ORDER.indexOf(t) ? need : t;
  }

  // Ghost blocks for U minutes (7.6). days as for slack. opts: { chunkMin, chunkMax, slot, strategy: 'spread'|'asap' }.
  // spread: pass 1 one chunk per day in its earliest fitting free interval; pass 2 first-fit for the rest.
  // → { blocks: [{date, start_min, end_min}], short: minutes that did not fit }
  function planChunks(days, U, o) {
    const free = days.map((x) => ({ date: x.date, iv: freeOf(x.lo, x.hi, x.busy).map(([s, e]) => [Math.ceil(s / o.slot) * o.slot, Math.floor(e / o.slot) * o.slot]).filter(([s, e]) => e > s) }));
    let left = Math.floor(U / o.slot) * o.slot;
    const blocks = [];
    const size = () => Math.min(o.chunkMax, left);
    function take(day, j, want) {
      const iv = day.iv[j];
      blocks.push({ date: day.date, start_min: iv[0], end_min: iv[0] + want });
      iv[0] += want; left -= want;
      if (iv[0] >= iv[1]) day.iv.splice(j, 1);
    }
    if (o.strategy !== 'asap') {
      for (const day of free) {
        if (left <= 0) break;
        const want = size();
        const j = day.iv.findIndex(([s, e]) => e - s >= want);
        if (j >= 0) take(day, j, want);
      }
    }
    for (const day of free) {
      for (let j = 0; j < day.iv.length && left > 0;) {
        const room = Math.floor((day.iv[j][1] - day.iv[j][0]) / o.slot) * o.slot;
        const want = Math.min(size(), room);
        if (want >= Math.min(o.chunkMin, left) && want > 0) take(day, j, want); else j++;
      }
    }
    blocks.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.start_min - b.start_min));
    return { blocks, short: Math.max(0, U - blocks.reduce((n, b) => n + b.end_min - b.start_min, 0)) };
  }

  TB.deadlines = { chipShort, KINDS, CLOSED, isOpen, instant, split, full, tier, localDue, chip, group, dueText,
    inW, bufferMin, planWindow, windowDays, merge, freeOf, slack, shownTier, planChunks };
})();
