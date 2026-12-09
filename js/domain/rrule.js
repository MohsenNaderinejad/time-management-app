// Pure RRULE engine (PROMPTv3 6.1, 6.4): parse, format, snap, expand, lastDate, toText. No DOM, no DB, no clock.
// Days are integer day numbers n = Date.UTC(y, m-1, d) / 864e5 (calendar arithmetic, C16); weekday 0 = Sunday.
// Semantics follow python-dateutil: only dates matching the rule are occurrences; BY-part defaults come from dtstart
// only when no day-level BY part is given; BYSETPOS picks from each whole period before clipping to dtstart/window.
(function () {
  'use strict';
  const WD = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
  const FREQS = ['DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY'];
  const MAX_PERIODS = 200000; // hard stop for open-ended walks (COUNT=1000 of a Feb-29 rule needs ~4000 years)

  const pad = (n) => (n < 10 ? '0' : '') + n;
  const dn = (s) => { const [y, m, d] = s.split('-').map(Number); return Date.UTC(y, m - 1, d) / 864e5; };
  const ymd = (n) => { const t = new Date(n * 864e5); return [t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate()]; };
  const ds = (n) => { const [y, m, d] = ymd(n); return y + '-' + pad(m) + '-' + pad(d); };
  const dow = (n) => (((n + 4) % 7) + 7) % 7; // 1970-01-01 was a Thursday
  const dim = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();
  const firstOf = (y, m) => Date.UTC(y, m - 1, 1) / 864e5;
  const weekStart = (n, wkst) => n - ((dow(n) - wkst + 7) % 7);
  const mon = (wd) => (wd + 6) % 7; // Monday-first sort key

  function fail(msg) { return Object.assign(new Error(msg), { name: 'RRuleError' }); }
  function int(v, lo, hi, what) {
    if (!/^[+-]?\d+$/.test(v) || +v < lo || +v > hi || +v === 0) throw fail(what + ' must be a whole number from ' + lo + ' to ' + hi + (lo < 0 ? ' (not 0)' : '') + ', got ' + v);
    return +v;
  }
  function untilDate(v) {
    const m = /^(\d{4})-?(\d{2})-?(\d{2})(T[\dZ]*)?$/.exec(v);
    if (!m) throw fail('UNTIL must be a date like 20270105, got ' + v);
    return m[1] + '-' + m[2] + '-' + m[3];
  }

  // 'FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE' → { freq, interval, bymonth[], bymonthday[], byday[{n, wd}], bysetpos[], wkst, count, until }
  function parse(str) {
    if (typeof str !== 'string' || !str.trim()) throw fail('The repeat rule is empty');
    const r = { freq: null, interval: 1, bymonth: [], bymonthday: [], byday: [], bysetpos: [], wkst: 1, count: null, until: null };
    const seen = new Set();
    for (const part of str.trim().replace(/^RRULE:/i, '').split(';')) {
      if (!part) continue;
      const eq = part.indexOf('=');
      const key = (eq < 0 ? part : part.slice(0, eq)).toUpperCase(), v = eq < 0 ? '' : part.slice(eq + 1).toUpperCase();
      if (seen.has(key)) throw fail(key + ' appears twice');
      seen.add(key);
      if (!v) throw fail(key + ' has no value');
      const list = v.split(',');
      switch (key) {
        case 'FREQ': if (!FREQS.includes(v)) throw fail('Repeat must be daily, weekly, monthly or yearly, got ' + v); r.freq = v; break;
        case 'INTERVAL': r.interval = int(v, 1, 999, 'INTERVAL'); break;
        case 'BYMONTH': r.bymonth = list.map((x) => int(x, 1, 12, 'BYMONTH')); break;
        case 'BYMONTHDAY': r.bymonthday = list.map((x) => int(x, -31, 31, 'BYMONTHDAY')); break;
        case 'BYDAY': r.byday = list.map((x) => {
          const m = /^([+-]?[1-5])?(SU|MO|TU|WE|TH|FR|SA)$/.exec(x);
          if (!m) throw fail('BYDAY must be like MO or 2TU or -1FR, got ' + x);
          return { n: m[1] ? +m[1] : 0, wd: WD.indexOf(m[2]) };
        }); break;
        case 'BYSETPOS': r.bysetpos = list.map((x) => int(x, -366, 366, 'BYSETPOS')); break;
        case 'WKST': if (!WD.includes(v)) throw fail('WKST must be a weekday code like MO, got ' + v); r.wkst = WD.indexOf(v); break;
        case 'COUNT': r.count = int(v, 1, 1000, 'COUNT'); break;
        case 'UNTIL': r.until = untilDate(v); break;
        default: throw fail(key + ' is not supported (supported: FREQ, INTERVAL, BYDAY, BYMONTHDAY, BYMONTH, BYSETPOS, WKST, COUNT, UNTIL)');
      }
    }
    if (!r.freq) throw fail('FREQ is missing');
    if (r.count && r.until) throw fail('Use COUNT or UNTIL, not both');
    if (r.byday.some((d) => d.n) && !(r.freq === 'MONTHLY' || (r.freq === 'YEARLY' && r.bymonth.length))) throw fail('Numbered weekdays (like 2MO) need monthly, or yearly with a month');
    if (r.bymonthday.length && r.freq === 'WEEKLY') throw fail('Days of the month cannot limit a weekly rule');
    if (r.bysetpos.length && !(r.bymonth.length || r.bymonthday.length || r.byday.length)) throw fail('BYSETPOS needs BYDAY, BYMONTHDAY or BYMONTH');
    const uniq = (a, key) => a.filter((x, i) => a.findIndex((y) => key(y) === key(x)) === i);
    r.bymonth = uniq(r.bymonth, String).sort((a, b) => a - b);
    r.bymonthday = uniq(r.bymonthday, String).sort((a, b) => a - b);
    r.bysetpos = uniq(r.bysetpos, String).sort((a, b) => a - b);
    r.byday = uniq(r.byday, (d) => d.n + ':' + d.wd).sort((a, b) => a.n - b.n || mon(a.wd) - mon(b.wd));
    return r;
  }

  // Canonical text, without COUNT/UNTIL (those are columns): FREQ;INTERVAL;BYMONTH;BYMONTHDAY;BYDAY;BYSETPOS;WKST.
  function format(r) {
    const p = ['FREQ=' + r.freq, 'INTERVAL=' + r.interval];
    if (r.bymonth.length) p.push('BYMONTH=' + r.bymonth.join(','));
    if (r.bymonthday.length) p.push('BYMONTHDAY=' + r.bymonthday.join(','));
    if (r.byday.length) p.push('BYDAY=' + r.byday.map((d) => (d.n ? d.n : '') + WD[d.wd]).join(','));
    if (r.bysetpos.length) p.push('BYSETPOS=' + r.bysetpos.join(','));
    p.push('WKST=' + WD[r.wkst]);
    return p.join(';');
  }

  const cache = new Map();
  function parsed(s) {
    let r = cache.get(s);
    if (!r) { r = parse(s); cache.set(s, r); }
    return r;
  }

  // dateutil defaults: with no BYDAY/BYMONTHDAY, take the missing parts from dtstart.
  function effective(r, d0) {
    if (r.bymonthday.length || r.byday.length) return r;
    const [, m, d] = ymd(d0);
    const e = Object.assign({}, r);
    if (r.freq === 'YEARLY') { if (!r.bymonth.length) e.bymonth = [m]; e.bymonthday = [d]; }
    else if (r.freq === 'MONTHLY') e.bymonthday = [d];
    else if (r.freq === 'WEEKLY') e.byday = [{ n: 0, wd: dow(d0) }];
    return e;
  }

  // Day numbers of month (y, m) matching BYMONTHDAY ∩ BYDAY (whichever are set). Invalid days drop out.
  function monthDays(e, y, m) {
    const len = dim(y, m), f = firstOf(y, m), dowF = dow(f), dowL = dow(f + len - 1);
    let a = null, b = null;
    if (e.bymonthday.length) a = e.bymonthday.map((v) => (v > 0 ? v : len + 1 + v)).filter((x) => x >= 1 && x <= len);
    if (e.byday.length) {
      b = [];
      for (const { n, wd } of e.byday) {
        if (!n) for (let x = 1 + ((wd - dowF + 7) % 7); x <= len; x += 7) b.push(x);
        else if (n > 0) { const x = 1 + ((wd - dowF + 7) % 7) + 7 * (n - 1); if (x <= len) b.push(x); }
        else { const x = len - ((dowL - wd + 7) % 7) - 7 * (-n - 1); if (x >= 1) b.push(x); }
      }
    }
    const days = a && b ? a.filter((x) => b.includes(x)) : a || b || [];
    return days.map((x) => f + x - 1);
  }

  function setpos(e, C) {
    if (!e.bysetpos.length || !C.length) return C;
    const out = [];
    for (const p of e.bysetpos) {
      const i = p > 0 ? p - 1 : C.length + p;
      if (i >= 0 && i < C.length) out.push(C[i]);
    }
    return [...new Set(out)].sort((x, y) => x - y);
  }

  // Calls fn(day) for every raw instance with lo ≤ day ≤ hi, in order; stops when fn returns true.
  // Jumps straight to the first period overlapping lo (never walks days before it).
  function walk(r, d0, lo, hi, fn, maxPeriods) {
    const e = effective(r, d0), I = r.interval;
    lo = Math.max(lo, d0);
    if (lo > hi) return;
    const limit = maxPeriods || MAX_PERIODS;
    const [y0, m0] = ymd(d0), [yl, ml] = ymd(lo);
    const okMonth = (n) => !e.bymonth.length || e.bymonth.includes(ymd(n)[1]);
    let k;
    if (r.freq === 'DAILY') k = Math.max(0, Math.ceil((lo - d0) / I));
    else if (r.freq === 'WEEKLY') k = Math.max(0, Math.floor((weekStart(lo, r.wkst) - weekStart(d0, r.wkst)) / (7 * I)));
    else if (r.freq === 'MONTHLY') k = Math.max(0, Math.floor((12 * yl + ml - (12 * y0 + m0)) / I));
    else k = Math.max(0, Math.floor((yl - y0) / I));
    for (let i = 0; i < limit; i++, k++) {
      let start, C;
      if (r.freq === 'DAILY') {
        start = d0 + k * I;
        const [, , dd] = ymd(start), len = dim(...ymd(start).slice(0, 2));
        const okDay = !e.bymonthday.length || e.bymonthday.some((v) => (v > 0 ? v : len + 1 + v) === dd);
        const okWd = !e.byday.length || e.byday.some((d) => d.wd === dow(start));
        C = okMonth(start) && okDay && okWd ? [start] : [];
      } else if (r.freq === 'WEEKLY') {
        start = weekStart(d0, r.wkst) + 7 * I * k;
        C = [];
        for (let x = start; x < start + 7; x++) if (e.byday.some((d) => d.wd === dow(x)) && okMonth(x)) C.push(x);
      } else if (r.freq === 'MONTHLY') {
        const mi = 12 * y0 + m0 - 1 + I * k, y = Math.floor(mi / 12), m = (mi % 12) + 1;
        start = firstOf(y, m);
        C = !e.bymonth.length || e.bymonth.includes(m) ? monthDays(e, y, m) : [];
      } else {
        const y = y0 + I * k;
        start = firstOf(y, 1);
        C = [];
        for (const m of e.bymonth.length ? e.bymonth : [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]) C.push(...monthDays(e, y, m));
      }
      if (start > hi) return;
      C = setpos(e, [...new Set(C)].sort((x, y) => x - y));
      for (const d of C) {
        if (d > hi) return;
        if (d >= lo && fn(d)) return;
      }
    }
  }

  // First match on or after date (the UI saves this as dtstart, so "DTSTART is instance 1" holds). null if none.
  function snapDtstart(rrule, date) {
    let out = null;
    const n = dn(date);
    walk(parsed(rrule), n, n, Infinity, (d) => { out = d; return true; }, 1000);
    return out == null ? null : ds(out);
  }

  // Inclusive end of a rule: UNTIL, or the COUNT-th raw instance (exclusions never extend a series), or null.
  function lastDate(rule) {
    if (rule.until) return rule.until;
    if (!rule.count) return null;
    let i = 0, out = null;
    const d0 = dn(rule.dtstart);
    walk(parsed(rule.rrule), d0, d0, Infinity, (d) => { out = d; return ++i >= rule.count; });
    return out == null ? null : ds(out);
  }

  // Throws a readable error when the rule is malformed or never happens. → canonical rrule text.
  function validate(rrule, dtstart) {
    const r = parse(rrule);
    const d0 = dn(dtstart);
    let any = false;
    walk(r, d0, d0, Infinity, () => (any = true), 1000);
    if (!any) throw fail('This rule never happens');
    return format(r);
  }

  const inPause = (d, pauses) => pauses.some((p) => d >= p.start_date && (!p.end_date || d <= p.end_date));

  // Occurrence dates ('YYYY-MM-DD') of rule in [a, b] (inclusive):
  // raw ∩ [dtstart, last_date] − exdates − pauses − holidays (if skip_holidays) + rdates in [a, b].
  // rule: { rrule, dtstart, until?, count?, last_date?, skip_holidays? }; ctx: { exdates[], rdates[], pauses[], holidays (Set) }.
  function expand(rule, a, b, ctx) {
    ctx = ctx || {};
    const last = rule.last_date !== undefined ? rule.last_date : lastDate(rule);
    const out = [];
    walk(parsed(rule.rrule), dn(rule.dtstart), dn(a), last ? Math.min(dn(b), dn(last)) : dn(b), (d) => { out.push(ds(d)); });
    const ex = new Set(ctx.exdates || []);
    const hol = rule.skip_holidays && ctx.holidays ? ctx.holidays : null;
    const pauses = ctx.pauses || [];
    const kept = out.filter((d) => !ex.has(d) && !inPause(d, pauses) && !(hol && hol.has(d)));
    for (const d of ctx.rdates || []) if (d >= a && d <= b) kept.push(d);
    return [...new Set(kept)].sort();
  }

  const occursOn = (rule, date, ctx) => expand(rule, date, date, ctx).length > 0;

  // First occurrence strictly after date, or null. Looks ahead in yearly windows up to `years`.
  function nextAfter(rule, date, ctx, years) {
    const last = rule.last_date !== undefined ? rule.last_date : lastDate(rule);
    let a = ds(dn(date) + 1);
    for (let i = 0; i < (years || 10); i++) {
      if (last && a > last && !(ctx && (ctx.rdates || []).some((d) => d >= a))) return null;
      const b = ds(dn(a) + 365);
      const hit = expand(rule, a, b, ctx)[0];
      if (hit) return hit;
      a = ds(dn(b) + 1);
    }
    return null;
  }

  // ---------- Text ----------
  const DAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const DAYL = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const MONL = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const J_LATIN = ['Farvardin', 'Ordibehesht', 'Khordad', 'Tir', 'Mordad', 'Shahrivar', 'Mehr', 'Aban', 'Azar', 'Dey', 'Bahman', 'Esfand'];
  const ORD = { 1: 'first', 2: 'second', 3: 'third', 4: 'fourth', 5: 'fifth', '-1': 'last', '-2': 'second-to-last', '-3': 'third-to-last' };
  const ord = (n) => ORD[n] || (n > 0 ? n + 'th' : (-n) + 'th-to-last');
  const sameSet = (a, b) => a.length === b.length && a.every((x) => b.includes(x));
  const WORKWEEK = [1, 2, 3, 4, 5];
  function dayList(byday) {
    const wds = byday.map((d) => d.wd);
    if (sameSet(wds, WORKWEEK)) return 'weekdays (Mon–Fri)';
    return byday.map((d) => DAY[d.wd]).join(', ');
  }
  function nthDays(e) {
    const parts = e.byday.map((d) => (d.n ? 'the ' + ord(d.n) + ' ' + DAYL[d.wd] : 'every ' + DAYL[d.wd]));
    return parts.join(' and ');
  }
  function monthPart(e) {
    if (e.bysetpos.length === 1 && e.byday.length && !e.bymonthday.length && e.byday.every((d) => !d.n)) {
      const wds = e.byday.map((d) => d.wd);
      return 'on the ' + ord(e.bysetpos[0]) + ' ' + (sameSet(wds, WORKWEEK) ? 'weekday' : wds.map((w) => DAY[w]).join(' or '));
    }
    if (e.bymonthday.length && !e.byday.length) {
      if (e.bymonthday.length === 1 && e.bymonthday[0] === -1) return 'on the last day';
      const big = e.bymonthday.some((v) => v >= 29);
      return 'on day ' + e.bymonthday.map((v) => (v > 0 ? v : ord(v) + ' day')).join(', ') + (big ? ' (skips shorter months)' : '');
    }
    return 'on ' + nthDays(e);
  }
  function untilText(date, jalali) {
    const [y, m, d] = date.split('-').map(Number);
    if (!jalali || !TB.dates.jParts) return d + ' ' + MON[m - 1] + ' ' + y;
    const j = TB.dates.jParts(date);
    return j.d + ' ' + J_LATIN[j.m - 1] + ' ' + j.y + ' (' + date + ')';
  }

  // "Every 2 weeks on Mon, Wed", "Monthly on the last Friday", "Yearly on Feb 29 (leap years only)", "Daily, 10 times".
  // opts.jalali: show UNTIL as "15 Dey 1405 (2027-01-05)".
  function toText(rule, opts) {
    const r = parsed(rule.rrule), e = effective(r, dn(rule.dtstart));
    const unit = { DAILY: 'day', WEEKLY: 'week', MONTHLY: 'month', YEARLY: 'year' }[r.freq];
    let s = r.interval === 1 ? { DAILY: 'Daily', WEEKLY: 'Weekly', MONTHLY: 'Monthly', YEARLY: 'Yearly' }[r.freq] : 'Every ' + r.interval + ' ' + unit + 's';
    if (r.freq === 'DAILY') {
      if (e.byday.length) s = (r.interval === 1 ? 'Every ' : s + ', ') + dayList(e.byday);
      if (e.bymonth.length) s += ' in ' + e.bymonth.map((m) => MON[m - 1]).join(', ');
    } else if (r.freq === 'WEEKLY') {
      s += ' on ' + dayList(e.byday);
      if (e.bymonth.length) s += ' in ' + e.bymonth.map((m) => MON[m - 1]).join(', ');
    } else if (r.freq === 'MONTHLY') {
      s += ' ' + monthPart(e);
      if (e.bymonth.length) s += ' in ' + e.bymonth.map((m) => MON[m - 1]).join(', ');
    } else if (e.bymonth.length === 1 && e.bymonthday.length === 1 && !e.byday.length && !e.bysetpos.length) {
      const m = e.bymonth[0], d = e.bymonthday[0];
      s += d > 0 ? ' on ' + MON[m - 1] + ' ' + d + (m === 2 && d === 29 ? ' (leap years only)' : '') : ' on the ' + ord(d) + ' day of ' + MONL[m - 1];
    } else {
      s += ' ' + monthPart(e) + (e.bymonth.length ? ' of ' + e.bymonth.map((m) => MONL[m - 1]).join(', ') : ' of every month');
    }
    if (rule.count) s += ', ' + rule.count + (rule.count === 1 ? ' time' : ' times');
    else if (rule.until) s += ' until ' + untilText(rule.until, opts && opts.jalali);
    return s;
  }

  TB.rrule = { parse, format, validate, snapDtstart, lastDate, expand, occursOn, nextAfter, toText, walk, dn, ds, dow, weekStart, WD };
})();
