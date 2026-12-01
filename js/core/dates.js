// Local wall-clock date math. Dates are 'YYYY-MM-DD' strings built from local getters.
// Never use toISOString() for a date: it converts to UTC and shifts days in UTC+3:30.
(function () {
  'use strict';
  const DOW_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const DOW_LONG = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const RE_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

  const pad2 = (n) => (n < 10 ? '0' : '') + n;

  function toDateStr(d) {
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  }
  function parse(s) {
    const m = RE_DATE.exec(s);
    if (!m) throw new Error('Bad date: ' + s);
    return new Date(+m[1], +m[2] - 1, +m[3]);
  }
  function isValid(s) {
    const m = typeof s === 'string' && RE_DATE.exec(s);
    if (!m) return false;
    const d = new Date(+m[1], +m[2] - 1, +m[3]);
    return d.getFullYear() === +m[1] && d.getMonth() === +m[2] - 1 && d.getDate() === +m[3];
  }
  const today = () => toDateStr(new Date());

  function addDays(s, n) {
    const d = parse(s);
    return toDateStr(new Date(d.getFullYear(), d.getMonth(), d.getDate() + n));
  }
  // Day difference b - a, immune to DST because it compares calendar fields via UTC.
  function diffDays(a, b) {
    const x = RE_DATE.exec(a), y = RE_DATE.exec(b);
    return Math.round((Date.UTC(+y[1], +y[2] - 1, +y[3]) - Date.UTC(+x[1], +x[2] - 1, +x[3])) / 86400000);
  }
  const dow = (s) => parse(s).getDay();

  function startOfWeek(s, weekStart) {
    return addDays(s, -((dow(s) - weekStart + 7) % 7));
  }
  function startOfMonth(s) { return s.slice(0, 8) + '01'; }
  function addMonths(s, n) {
    const d = parse(s);
    const target = new Date(d.getFullYear(), d.getMonth() + n, 1);
    const last = new Date(target.getFullYear(), target.getMonth() + 1, 0).getDate();
    return toDateStr(new Date(target.getFullYear(), target.getMonth(), Math.min(d.getDate(), last)));
  }
  // 6x7 = 42 dates covering the month of s, starting on weekStart.
  function monthGrid(s, weekStart) {
    const first = startOfWeek(startOfMonth(s), weekStart);
    return range(first, addDays(first, 41));
  }
  function range(a, b) {
    const out = [];
    for (let d = a; d <= b; d = addDays(d, 1)) out.push(d);
    return out;
  }
  function weekDates(s, weekStart) {
    const a = startOfWeek(s, weekStart);
    return range(a, addDays(a, 6));
  }

  // Minutes since midnight → 'HH:MM'. 1440 → '24:00'.
  function fmtMin(m) { return pad2(Math.floor(m / 60)) + ':' + pad2(m % 60); }
  function fmtDuration(m) {
    const h = Math.floor(m / 60), r = m % 60;
    if (!h) return r + 'm';
    return r ? h + 'h ' + r + 'm' : h + 'h';
  }
  function fmtHours(m) {
    const h = m / 60;
    return (Math.round(h * 10) / 10).toString() + 'h';
  }
  function nowMin(d) { d = d || new Date(); return d.getHours() * 60 + d.getMinutes(); }
  function stamp(d) {
    d = d || new Date();
    return toDateStr(d) + 'T' + pad2(d.getHours()) + ':' + pad2(d.getMinutes()) + ':' + pad2(d.getSeconds());
  }

  function label(s, opts) {
    const d = parse(s);
    opts = opts || {};
    const day = (opts.long ? DOW_LONG : DOW_SHORT)[d.getDay()];
    const base = day + ' ' + d.getDate() + ' ' + MONTHS[d.getMonth()].slice(0, 3);
    return opts.year ? base + ' ' + d.getFullYear() : base;
  }
  function monthLabel(s) { const d = parse(s); return MONTHS[d.getMonth()] + ' ' + d.getFullYear(); }
  function rangeLabel(a, b) {
    const x = parse(a), y = parse(b);
    const mx = MONTHS[x.getMonth()].slice(0, 3), my = MONTHS[y.getMonth()].slice(0, 3);
    if (x.getFullYear() !== y.getFullYear()) return x.getDate() + ' ' + mx + ' ' + x.getFullYear() + ' – ' + y.getDate() + ' ' + my + ' ' + y.getFullYear();
    if (x.getMonth() !== y.getMonth()) return x.getDate() + ' ' + mx + ' – ' + y.getDate() + ' ' + my + ' ' + y.getFullYear();
    return x.getDate() + ' – ' + y.getDate() + ' ' + mx + ' ' + y.getFullYear();
  }

  TB.dates = {
    DOW_SHORT, DOW_LONG, MONTHS, pad2,
    toDateStr, parse, isValid, today, addDays, diffDays, dow,
    startOfWeek, startOfMonth, addMonths, monthGrid, range, weekDates,
    fmtMin, fmtDuration, fmtHours, nowMin, stamp, label, monthLabel, rangeLabel,
  };
})();
