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
  function dueText(d, zone) {
    if (d.due_min == null) return D.label(d.due_date) + ' · all day';
    const T = instant(d), loc = TZ.wallOf(T, zone);
    if (d.tz === zone || TZ.offsetMin(T, d.tz) === TZ.offsetMin(T, zone)) return D.label(loc.date) + ' · ' + D.fmtMin(loc.min);
    return D.label(d.due_date) + ' ' + D.fmtMin(d.due_min) + ' ' + TZ.label(d.tz) + ' · ' + (loc.date !== d.due_date ? D.label(loc.date) + ' ' : '') + D.fmtMin(loc.min) + ' ' + TZ.label(zone);
  }

  TB.deadlines = { KINDS, CLOSED, isOpen, instant, split, full, tier, localDue, chip, group, dueText };
})();
