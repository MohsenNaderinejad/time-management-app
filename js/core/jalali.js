// Jalali → Gregorian for date input (PROMPTv3 8.4). Display uses Intl (dates.js); input needs the reverse.
// Borkowski's algorithm, ported from jalaali-js (MIT, github.com/jalaali/jalaali-js).
(function () {
  'use strict';
  const BREAKS = [-61, 9, 38, 199, 426, 686, 756, 818, 1111, 1181, 1210, 1635, 2060, 2097, 2192, 2262, 2324, 2394, 2456, 3178];
  const div = (a, b) => ~~(a / b);
  const mod = (a, b) => a - ~~(a / b) * b;

  // → { leap (0 = leap year), gy, march (day in March of gy that is 1 Farvardin) }
  function jalCal(jy) {
    if (jy < BREAKS[0] || jy >= BREAKS[BREAKS.length - 1]) throw new Error('Jalali year out of range: ' + jy);
    const gy = jy + 621;
    let leapJ = -14, jp = BREAKS[0], jump = 0;
    for (let i = 1; i < BREAKS.length; i++) {
      const jm = BREAKS[i];
      jump = jm - jp;
      if (jy < jm) break;
      leapJ += div(jump, 33) * 8 + div(mod(jump, 33), 4);
      jp = jm;
    }
    let n = jy - jp;
    leapJ += div(n, 33) * 8 + div(mod(n, 33) + 3, 4);
    if (mod(jump, 33) === 4 && jump - n === 4) leapJ += 1;
    const leapG = div(gy, 4) - div((div(gy, 100) + 1) * 3, 4) - 150;
    const march = 20 + leapJ - leapG;
    if (jump - n < 6) n = n - jump + div(jump + 4, 33) * 33;
    let leap = mod(mod(n + 1, 33) - 1, 4);
    if (leap === -1) leap = 4;
    return { leap, gy, march };
  }
  const monthLength = (jy, jm) => (jm <= 6 ? 31 : jm <= 11 ? 30 : jalCal(jy).leap === 0 ? 30 : 29);
  const pad = (n) => String(n).padStart(2, '0');

  // 'YYYY-MM-DD' (Gregorian) or null when the Jalali date does not exist.
  function toGregorian(jy, jm, jd) {
    if (!(jm >= 1 && jm <= 12 && jd >= 1 && jd <= monthLength(jy, jm))) return null;
    const c = jalCal(jy);
    const t = new Date(Date.UTC(c.gy, 2, c.march + (jm - 1) * 31 - div(jm, 7) * (jm - 7) + jd - 1));
    return t.getUTCFullYear() + '-' + pad(t.getUTCMonth() + 1) + '-' + pad(t.getUTCDate());
  }

  // Persian (۰-۹) and Arabic-Indic (٠-٩) digits → Latin.
  const latin = (s) => String(s).replace(/[۰-۹]/g, (c) => c.charCodeAt(0) - 0x6f0).replace(/[٠-٩]/g, (c) => c.charCodeAt(0) - 0x660);

  // A typed date: 1405/06/28, 1405-06-28, ۱۴۰۵/۰۶/۲۸ (Jalali: year below 1700) or 2026-09-19 → 'YYYY-MM-DD' or null.
  function parseInput(s) {
    const m = /^\s*(\d{4})[/\-.](\d{1,2})[/\-.](\d{1,2})\s*$/.exec(latin(s));
    if (!m) return null;
    const [y, mo, d] = [+m[1], +m[2], +m[3]];
    if (y < 1700) return y >= 1200 ? toGregorian(y, mo, d) : null;
    const iso = y + '-' + pad(mo) + '-' + pad(d);
    return TB.dates.isValid(iso) ? iso : null;
  }

  TB.jalali = { jalCal, monthLength, toGregorian, latin, parseInput };
})();
