// Pure: the quick-add "every" grammar (PROMPTv3 6.10, core part). No DOM, no DB.
//   repeat := ("every" | "every!") body        every! = after completion (tasks only)
//   body   := "day" | "weekday" | "workday" | INT unit ["on" daylist] | "other" unit | unit | daylist
//   unit   := day(s) | week(s) | month(s) | year(s) | quarter(s)
//   daylist:= wday (("," | "and") wday)*        sat..fri and full names
//   P2:  | ordinal wday (3rd fri, last fri, 2nd last fri) | "last" "day" | NTH ["of" "the" "month"] (15th)
//   bounds := ("until"|"ending") date | "for" INT unit | "x" INT | ("starting"|"from") date   (any order, each once)
// Greedy: consumes tokens while they parse. If nothing after "every" parses, it is a title word ("Read every paper").
(function () {
  'use strict';
  const RR = TB.rrule;
  const WD = { sun: 0, sunday: 0, mon: 1, monday: 1, tue: 2, tues: 2, tuesday: 2, wed: 3, wednesday: 3, thu: 4, thur: 4, thurs: 4, thursday: 4, fri: 5, friday: 5, sat: 6, saturday: 6 };
  const UNIT = { day: 'DAILY', days: 'DAILY', week: 'WEEKLY', weeks: 'WEEKLY', month: 'MONTHLY', months: 'MONTHLY', year: 'YEARLY', years: 'YEARLY', quarter: 'Q', quarters: 'Q' };
  const CODE = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
  const ORD = { first: 1, second: 2, third: 3, fourth: 4, fifth: 5, last: -1 };
  const NTH = /^(\d{1,2})(st|nd|rd|th)$/; // 3rd, 15th

  // Splits "mon,wed" / "mon," into words and commas so the day list reads the same either way.
  function words(toks) {
    const out = [];
    for (let i = 0; i < toks.length; i++)
      for (const w of toks[i].split(/(,)/)) if (w) out.push({ w: w.toLowerCase(), tok: i });
    return out;
  }

  // ctx: { date (the series start), weekStart (0..6), workDays [0..6], parseDate(word) → 'YYYY-MM-DD'|null }.
  // → { rrule, mode: 'schedule'|'after_completion', end, until, count, start } with end = index of the first
  // token NOT consumed; or null. start is set only by "starting …"; the caller makes it the series start.
  function parse(toks, i, ctx) {
    const head = (toks[i] || '').toLowerCase();
    if (head !== 'every' && head !== 'every!') return null;
    const W = words(toks.slice(i + 1));
    let j = 0;
    const peek = () => (W[j] ? W[j].w : '');
    const wkst = CODE[ctx.weekStart == null ? 1 : ctx.weekStart];
    const dow = RR.dow(RR.dn(ctx.date));
    const [, m, d] = ctx.date.split('-').map(Number);
    const rule = (freq, interval, extra) => 'FREQ=' + freq + ';INTERVAL=' + interval + (extra || '') + ';WKST=' + wkst;
    const days = (list) => ';BYDAY=' + [...new Set(list)].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7)).map((x) => CODE[x]).join(',');
    function daylist() {
      const out = [];
      while (peek() in WD) {
        out.push(WD[peek()]);
        j++;
        if ((peek() === ',' || peek() === 'and') && W[j + 1] && W[j + 1].w in WD) j++;
        else break;
      }
      return out;
    }
    function unitRule(u, n) {
      if (u === 'DAILY') return rule('DAILY', n);
      if (u === 'WEEKLY') {
        if (peek() === 'on' && W[j + 1] && W[j + 1].w in WD) { j++; return rule('WEEKLY', n, days(daylist())); }
        return rule('WEEKLY', n, days([dow]));
      }
      if (u === 'MONTHLY') return rule('MONTHLY', n, ';BYMONTHDAY=' + d);
      if (u === 'Q') return rule('MONTHLY', 3 * n, ';BYMONTHDAY=' + d);
      return rule('YEARLY', n, ';BYMONTH=' + m + ';BYMONTHDAY=' + d);
    }

    let rrule = null;
    const w = peek();
    if (w === 'day') { j++; rrule = rule('DAILY', 1); }
    else if (w === 'weekday') { j++; rrule = rule('WEEKLY', 1, days([1, 2, 3, 4, 5])); }
    else if (w === 'workday') { j++; rrule = rule('WEEKLY', 1, days(ctx.workDays && ctx.workDays.length ? ctx.workDays : [1, 2, 3, 4, 5])); }
    else if (/^\d{1,3}$/.test(w) && +w >= 1 && W[j + 1] && UNIT[W[j + 1].w]) { const n = +w; j++; const u = UNIT[peek()]; j++; rrule = unitRule(u, n); }
    else if (w === 'other' && W[j + 1] && UNIT[W[j + 1].w]) { j++; const u = UNIT[peek()]; j++; rrule = unitRule(u, 2); }
    else if (UNIT[w]) { j++; rrule = unitRule(UNIT[w], 1); }
    else if (w in WD) rrule = rule('WEEKLY', 1, days(daylist()));
    else rrule = ordinal();
    if (!rrule) return null;

    let end = j < W.length ? i + 1 + W[j].tok + (W.slice(0, j).some((x) => x.tok === W[j].tok) ? 1 : 0) : toks.length;
    const b = bounds(toks, end, ctx) || {};
    // "starting" changes the series start, and the start feeds the rule (monthly on day D): parse again from it.
    if (b.start && b.start !== ctx.date) return parse(toks, i, Object.assign({}, ctx, { date: b.start }));
    if (b.end) end = b.end;
    const until = b.until || (b.forN ? forUntil(b.start || ctx.date, b.forN) : null);
    return { rrule, mode: head === 'every!' ? 'after_completion' : 'schedule', end, until, count: b.count || null, start: b.start || null };

    // every 3rd fri · every last fri · every 2nd last fri · every last day [of the month] · every 15th [of the month]
    function ordinal() {
      const k = j;
      let n = ORD[peek()] != null ? ORD[peek()] : NTH.test(peek()) ? +NTH.exec(peek())[1] : null;
      if (n == null) return null;
      j++;
      if (n > 0 && peek() === 'last' && W[j + 1] && W[j + 1].w in WD) { n = -n; j++; } // 2nd last fri
      if (peek() in WD && Math.abs(n) > 5) { j = k; return null; } // no 6th Friday
      if (peek() in WD) { const wd = WD[peek()]; j++; ofMonth(); return rule('MONTHLY', 1, ';BYDAY=' + n + CODE[wd]); }
      if (n === -1 && peek() === 'day') { j++; ofMonth(); return rule('MONTHLY', 1, ';BYMONTHDAY=-1'); }
      if (n > 0 && n <= 31 && NTH.test(W[k].w)) { ofMonth(); return rule('MONTHLY', 1, ';BYMONTHDAY=' + n); } // "every 3rd" alone is a day of month
      j = k; // "every last page": not a repeat
      return null;
    }
    function ofMonth() { if (peek() === 'of' && W[j + 1] && W[j + 1].w === 'the' && W[j + 2] && W[j + 2].w === 'month') j += 3; }
  }

  // Bounds at toks[i]: until/ending DATE · starting/from DATE · for N unit · x N. Each once; one end only.
  // A word that does not complete a bound stays in the title. → { until, count, start, forN, end } or null.
  function bounds(toks, i, ctx) {
    let j = i, until = null, count = null, start = null, forN = null;
    const w = (k) => (toks[k] || '').toLowerCase();
    const date = (k) => (toks[k] && ctx.parseDate ? ctx.parseDate(toks[k]) : null);
    const free = () => until == null && forN == null && count == null;
    const n = (s, max) => (/^\d{1,4}$/.test(s) && +s >= 1 && +s <= max ? +s : null);
    for (;;) {
      const b = w(j);
      if ((b === 'until' || b === 'ending') && free() && date(j + 1)) { until = date(j + 1); j += 2; }
      else if ((b === 'starting' || b === 'from') && start == null && date(j + 1)) { start = date(j + 1); j += 2; }
      else if (b === 'for' && free() && n(w(j + 1), 999) && UNIT[w(j + 2)]) { forN = [+w(j + 1), UNIT[w(j + 2)]]; j += 3; }
      else if (b === 'x' && free() && n(w(j + 1), 1000)) { count = +w(j + 1); j += 2; }
      else if (/^x\d+$/.test(b) && free() && n(b.slice(1), 1000)) { count = +b.slice(1); j++; }
      else break;
    }
    return j === i ? null : { until, count, start, forN, end: j };
  }
  // "for 6 weeks" from `from`: the last day inside those 6 weeks.
  function forUntil(from, [n, u]) {
    const D = TB.dates;
    const next = u === 'DAILY' ? D.addDays(from, n) : u === 'WEEKLY' ? D.addDays(from, 7 * n) : D.addMonthsG(from, (u === 'MONTHLY' ? 1 : u === 'Q' ? 3 : 12) * n);
    return D.addDays(next, -1);
  }

  TB.nlrepeat = { parse, bounds, forUntil };
})();
