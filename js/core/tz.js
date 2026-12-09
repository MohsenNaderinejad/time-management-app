// Time zones for deadlines (the only zoned entity, PROMPTv3 C12): wall time + IANA zone → instant (epoch ms) and back.
// One path everywhere: instantOf resolves DST gaps and overlaps like Temporal's 'compatible' disambiguation.
(function () {
  'use strict';
  const fmts = new Map();
  function fmt(tz) {
    let f = fmts.get(tz);
    if (!f) {
      f = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' });
      fmts.set(tz, f);
    }
    return f;
  }
  function parts(t, tz) {
    const p = {};
    for (const x of fmt(tz).formatToParts(new Date(t))) p[x.type] = x.value;
    return p;
  }

  // Minutes the zone is ahead of UTC at instant t (Tehran +210, AoE −720).
  function offsetMin(t, tz) {
    const p = parts(t, tz);
    const wall = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour % 24, +p.minute, +p.second);
    return (wall - Math.floor(t / 1000) * 1000) / 60000;
  }

  // Wall clock (date 'YYYY-MM-DD', minute of day) in tz → instant. No zone changes offset twice within 48 h, so the
  // offsets a day either side are the only candidates. Two valid (fall back) → the earlier; none (spring forward) → after the gap.
  function instantOf(date, min, tz) {
    const [y, m, d] = date.split('-').map(Number);
    const g = Date.UTC(y, m - 1, d, 0, min);
    const o1 = offsetMin(g - 864e5, tz), o2 = offsetMin(g + 864e5, tz);
    const c1 = g - o1 * 60000, c2 = g - o2 * 60000;
    if (o1 === o2) return c1;
    const v1 = offsetMin(c1, tz) === o1, v2 = offsetMin(c2, tz) === o2;
    if (v1 && v2) return Math.min(c1, c2);
    if (v2 && !v1) return c2;
    return c1;
  }

  // Instant → { date, min } on the wall clock of tz.
  function wallOf(t, tz) {
    const p = parts(t, tz);
    const pad = (n) => String(n).padStart(2, '0');
    return { date: p.year + '-' + pad(p.month) + '-' + pad(p.day), min: (+p.hour % 24) * 60 + +p.minute };
  }

  function isValidZone(tz) {
    if (!tz || typeof tz !== 'string') return false;
    try { fmt(tz); return true; } catch (_) { return false; }
  }

  // AoE ("Anywhere on Earth", UTC−12) is Etc/GMT+12: POSIX inverts the sign.
  const AOE = 'Etc/GMT+12';
  const label = (tz) => (tz === AOE ? 'AoE' : tz === 'UTC' || tz === 'Etc/UTC' ? 'UTC' : tz.split('/').pop().replace(/_/g, ' '));

  // Iran dropped DST in Sept 2022; an old tz database still shifts Tehran by an hour in summer.
  const staleTzdata = () => offsetMin(Date.UTC(2026, 6, 1), 'Asia/Tehran') !== 210;

  TB.tz = { offsetMin, instantOf, wallOf, isValidZone, label, staleTzdata, AOE };
})();
