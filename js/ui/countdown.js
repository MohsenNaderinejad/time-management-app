// One shared ticker for every countdown on screen (PROMPTv3 7.3). Elements carry data-countdown="<deadline id>" and
// data-countdown-mode="full" (12d 04h 31m 09s), "chip" (7.4 chip text) or "short" (panel pill: "8 days late"). Text is recomputed from Date.now() on every
// tick, never decremented, so a sleeping or throttled tab cannot drift. 1 Hz only while a countdown that shows seconds
// is on screen and the page is visible; otherwise once a minute; hidden page → stopped; visible again → tick at once.
// Also keeps the app badge (overdue or due within 24 h) and re-renders when a deadline crosses a tier.
(function () {
  'use strict';
  const DL = TB.deadlines;
  const seen = new WeakSet();
  const onScreen = new Set();
  let timer = null;
  let rate = 'stopped'; // 'second' | 'minute' | 'stopped' (for tests and debugging)
  const io = 'IntersectionObserver' in window ? new IntersectionObserver((entries) => {
    let added = false;
    for (const e of entries) {
      if (e.isIntersecting) { if (!onScreen.has(e.target)) added = true; onScreen.add(e.target); } else onScreen.delete(e.target);
    }
    if (added) schedule(true); // a seconds countdown just scrolled in: switch to 1 Hz now
  }) : null;

  const zone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  // Shows seconds right now? full mode always; a chip only in its last hour.
  const needsSeconds = (el, d, now) => el.dataset.countdownMode === 'full' || (DL.isOpen(d) && d.due_min != null && DL.instant(d) - now > 0 && DL.instant(d) - now < 36e5);

  function text(el, d, now) {
    if (el.dataset.countdownMode === 'chip') return DL.chip(d, now, zone());
    if (el.dataset.countdownMode === 'short') return DL.chipShort(d, now, zone());
    const r = DL.instant(d) - now;
    if (!DL.isOpen(d)) return DL.chip(d, now, zone());
    return (r <= 0 ? (d.informational ? 'Passed ' : 'Overdue by ') : '') + DL.full(r);
  }

  let lastBadge = -1;
  function badge(now) {
    if (!navigator.setAppBadge || !TB.repo || !TB.sqlite.db) return;
    const n = TB.repo.listDeadlines().filter((d) => DL.isOpen(d) && !d.informational && DL.instant(d) - now < 864e5).length;
    if (n === lastBadge) return;
    lastBadge = n;
    (n ? navigator.setAppBadge(n) : navigator.clearAppBadge()).catch(() => { /* not installed: no badge */ });
  }

  function tick() {
    timer = null;
    if (document.hidden) { rate = 'stopped'; return; }
    const now = Date.now();
    const cache = new Map();
    const get = (id) => { if (!cache.has(id)) cache.set(id, TB.repo.getDeadline(id)); return cache.get(id); };
    let fast = false, tierMoved = false;
    for (const el of document.querySelectorAll('[data-countdown]')) {
      if (io && !seen.has(el)) { seen.add(el); io.observe(el); }
      const d = get(el.dataset.countdown);
      if (!d) continue;
      const t = text(el, d, now);
      if (el.textContent !== t) el.textContent = t;
      const t0 = el.dataset.timeTier || el.dataset.tier; // a slack-raised tier keeps the time tier aside
      if (t0 && t0 !== DL.tier(d, now)) tierMoved = true;
      if ((!io || onScreen.has(el)) && needsSeconds(el, d, now)) fast = true;
    }
    for (const el of onScreen) if (!el.isConnected) { onScreen.delete(el); if (io) io.unobserve(el); }
    badge(now);
    if (tierMoved) TB.bus.emit('deadlines:tier'); // regroup panel, recolor markers
    schedule(fast);
  }

  // Next tick on the next second (or minute) boundary so digits flip on time.
  function schedule(fast) {
    if (document.hidden) return;
    clearTimeout(timer);
    rate = fast ? 'second' : 'minute';
    const now = Date.now();
    timer = setTimeout(tick, fast ? 1000 - (now % 1000) : 60000 - (now % 60000));
  }

  document.addEventListener('visibilitychange', () => { if (document.hidden) { clearTimeout(timer); timer = null; rate = 'stopped'; } else tick(); });
  // After any render: fill new countdowns at once and pick the rate.
  const soon = () => requestAnimationFrame(() => requestAnimationFrame(tick));
  for (const evt of ['db:ready', 'data:changed', 'view:changed', 'db:replaced', 'deadlines:rendered']) TB.bus.on(evt, soon);

  TB.countdown = { tick, get rate() { return rate; } };
})();
