// Pure: the quick-add "every" grammar (PROMPTv3 6.10, core part). No DOM, no DB.
//   repeat := ("every" | "every!") body        every! = after completion (tasks only)
//   body   := "day" | "weekday" | "workday" | INT unit ["on" daylist] | "other" unit | unit | daylist
//   unit   := day(s) | week(s) | month(s) | year(s) | quarter(s)
//   daylist:= wday (("," | "and") wday)*        sat..fri and full names
// Greedy: consumes tokens while they parse. If nothing after "every" parses, it is a title word ("Read every paper").
(function () {
  'use strict';
  const RR = TB.rrule;
  const WD = { sun: 0, sunday: 0, mon: 1, monday: 1, tue: 2, tues: 2, tuesday: 2, wed: 3, wednesday: 3, thu: 4, thur: 4, thurs: 4, thursday: 4, fri: 5, friday: 5, sat: 6, saturday: 6 };
  const UNIT = { day: 'DAILY', days: 'DAILY', week: 'WEEKLY', weeks: 'WEEKLY', month: 'MONTHLY', months: 'MONTHLY', year: 'YEARLY', years: 'YEARLY', quarter: 'Q', quarters: 'Q' };
  const CODE = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];

  // Splits "mon,wed" / "mon," into words and commas so the day list reads the same either way.
  function words(toks) {
    const out = [];
    for (let i = 0; i < toks.length; i++)
      for (const w of toks[i].split(/(,)/)) if (w) out.push({ w: w.toLowerCase(), tok: i });
    return out;
  }

  // ctx: { date (the series start), weekStart (0..6), workDays [0..6] }.
  // → { rrule, mode: 'schedule'|'after_completion', end } with end = index of the first token NOT consumed; or null.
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
    if (!rrule) return null;
    const end = j < W.length ? i + 1 + W[j].tok + (W.slice(0, j).some((x) => x.tok === W[j].tok) ? 1 : 0) : toks.length;
    return { rrule, mode: head === 'every!' ? 'after_completion' : 'schedule', end };
  }

  TB.nlrepeat = { parse };
})();
