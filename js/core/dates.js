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
  function startOfMonth(s) { return mode === 'persian' ? jMonthStart(s) : s.slice(0, 8) + '01'; }
  function addMonths(s, n) { return mode === 'persian' ? jAddMonths(s, n) : addMonthsG(s, n); }
  // Gregorian months whatever the display mode (RRULE math is Gregorian).
  function addMonthsG(s, n) {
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

  // ---------- Persian (Solar Hijri / Jalali) calendar ----------
  // Conversion comes from the browser's ICU data (Intl, calendar 'persian'), so leap years follow the
  // official calendar without a hand-written algorithm. Names and digits are Persian script.
  const J_MONTHS = ['فروردین', 'اردیبهشت', 'خرداد', 'تیر', 'مرداد', 'شهریور', 'مهر', 'آبان', 'آذر', 'دی', 'بهمن', 'اسفند'];
  const DOW_FA = ['یکشنبه', 'دوشنبه', 'سه‌شنبه', 'چهارشنبه', 'پنجشنبه', 'جمعه', 'شنبه']; // indexed like getDay()
  const faDigits = (v) => String(v).replace(/\d/g, (c) => '۰۱۲۳۴۵۶۷۸۹'[c]);
  let jFmt = null;
  const jCache = new Map();
  // 'YYYY-MM-DD' (Gregorian) → { y, m, d } in the Persian calendar. 2026-03-21 → { y: 1405, m: 1, d: 1 }.
  function jParts(s) {
    let r = jCache.get(s);
    if (!r) {
      const m = RE_DATE.exec(s);
      jFmt = jFmt || new Intl.DateTimeFormat('en-u-ca-persian-nu-latn', { timeZone: 'UTC', year: 'numeric', month: 'numeric', day: 'numeric' });
      const p = {};
      for (const x of jFmt.formatToParts(new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], 12)))) p[x.type] = x.value; // noon UTC: no day shift
      r = { y: parseInt(p.year, 10), m: +p.month, d: +p.day };
      jCache.set(s, r);
    }
    return r;
  }
  const jMonthStart = (s) => addDays(s, 1 - jParts(s).d);
  const jNextMonth = (start) => jMonthStart(addDays(start, 32)); // every Persian month has 29–31 days
  function jAddMonths(s, n) {
    const day = jParts(s).d;
    let start = jMonthStart(s);
    for (let i = 0; i < Math.abs(n); i++) start = n > 0 ? jNextMonth(start) : jMonthStart(addDays(start, -1));
    const len = diffDays(start, jNextMonth(start));
    return addDays(start, Math.min(day, len) - 1);
  }
  // Persian text is wrapped in a right-to-left isolate (RLI … PDI), so it reads correctly inside
  // English text anywhere (titles, toasts, inbox) without extra markup.
  const rtl = (t) => '\u2067' + t + '\u2069';
  const short = (s) => faDigits(jParts(s).d) + ' ' + J_MONTHS[jParts(s).m - 1];
  function faLabel(s, opts) {
    const j = jParts(s);
    const base = DOW_FA[dow(s)] + ' ' + short(s);
    return rtl(opts && opts.year ? base + ' ' + faDigits(j.y) : base);
  }
  const faShort = (s) => rtl(short(s));
  const faMonthLabel = (s) => rtl(J_MONTHS[jParts(s).m - 1] + ' ' + faDigits(jParts(s).y));
  function faRangeLabel(a, b) {
    const x = jParts(a), y = jParts(b);
    if (x.y !== y.y) return rtl(short(a) + ' ' + faDigits(x.y) + ' – ' + short(b) + ' ' + faDigits(y.y));
    if (x.m !== y.m) return rtl(short(a) + ' – ' + short(b) + ' ' + faDigits(y.y));
    return rtl(faDigits(x.d) + ' – ' + faDigits(y.d) + ' ' + J_MONTHS[y.m - 1] + ' ' + faDigits(y.y));
  }

  // Main calendar for labels, month grids and month steps: 'gregorian' (default) or 'persian'.
  let mode = 'gregorian';
  function setCalendar(c) { mode = c === 'persian' ? 'persian' : 'gregorian'; }

  function label(s, opts) {
    if (mode === 'persian') return faLabel(s, opts);
    const d = parse(s);
    opts = opts || {};
    const day = (opts.long ? DOW_LONG : DOW_SHORT)[d.getDay()];
    const base = day + ' ' + d.getDate() + ' ' + MONTHS[d.getMonth()].slice(0, 3);
    return opts.year ? base + ' ' + d.getFullYear() : base;
  }
  function monthLabel(s) {
    if (mode === 'persian') return faMonthLabel(s);
    const d = parse(s);
    return MONTHS[d.getMonth()] + ' ' + d.getFullYear();
  }
  function rangeLabel(a, b) {
    if (mode === 'persian') return faRangeLabel(a, b);
    const x = parse(a), y = parse(b);
    const mx = MONTHS[x.getMonth()].slice(0, 3), my = MONTHS[y.getMonth()].slice(0, 3);
    if (x.getFullYear() !== y.getFullYear()) return x.getDate() + ' ' + mx + ' ' + x.getFullYear() + ' – ' + y.getDate() + ' ' + my + ' ' + y.getFullYear();
    if (x.getMonth() !== y.getMonth()) return x.getDate() + ' ' + mx + ' – ' + y.getDate() + ' ' + my + ' ' + y.getFullYear();
    return x.getDate() + ' – ' + y.getDate() + ' ' + mx + ' ' + y.getFullYear();
  }

  const gShort = (s) => parse(s).getDate() + ' ' + MONTHS[parse(s).getMonth()].slice(0, 3);
  function gRange(a, b) { const m = mode; mode = 'gregorian'; try { return rangeLabel(a, b); } finally { mode = m; } }
  // The other calendar, shown small next to the main one.
  const alt = (s) => (mode === 'persian' ? gShort(s) : faShort(s));
  const altRange = (a, b) => (mode === 'persian' ? gRange(a, b) : faRangeLabel(a, b));
  // Day number in the main calendar ('11' or '۱۱') and the alt calendar.
  const dayNum = (s) => (mode === 'persian' ? faDigits(jParts(s).d) : String(parse(s).getDate()));
  const altDayNum = (s) => (mode === 'persian' ? String(parse(s).getDate()) : faDigits(jParts(s).d));
  // Same month in the main calendar (month view: days outside the month are dimmed).
  function sameMonth(a, b) {
    if (mode !== 'persian') return a.slice(0, 7) === b.slice(0, 7);
    const x = jParts(a), y = jParts(b);
    return x.y === y.y && x.m === y.m;
  }
  // Last day of the main-calendar month containing s.
  const endOfMonth = (s) => addDays(addMonths(startOfMonth(s), 1), -1);

  TB.dates = {
    DOW_SHORT, DOW_LONG, MONTHS, J_MONTHS, DOW_FA, pad2, faDigits, jParts, setCalendar,
    get calendar() { return mode; },
    alt, altRange, dayNum, altDayNum, sameMonth, endOfMonth,
    toDateStr, parse, isValid, today, addDays, diffDays, dow,
    startOfWeek, startOfMonth, addMonths, addMonthsG, monthGrid, range, weekDates,
    fmtMin, fmtDuration, fmtHours, nowMin, stamp, label, monthLabel, rangeLabel,
  };
})();
