// Pure: iCalendar export of deadlines (PROMPTv3 7.10). RFC 5545: CRLF, lines folded at 75 octets, TEXT escaped.
// Alarms come from each deadline's reminder offsets: this file is how reminders reach a phone while Timebox is closed.
(function () {
  'use strict';
  const D = TB.dates;
  const TZ = TB.tz;
  const enc = new TextEncoder();

  const esc = (s) => String(s).replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
  // Fold at 75 octets without splitting a UTF-8 character; continuation lines start with one space (counted).
  function fold(line) {
    const out = [];
    let cur = '', n = 0, limit = 75;
    for (const ch of line) {
      const b = enc.encode(ch).length;
      if (n + b > limit) { out.push(cur); cur = ' '; n = 1; limit = 75; }
      cur += ch; n += b;
    }
    out.push(cur);
    return out.join('\r\n');
  }
  const pad = (n) => String(n).padStart(2, '0');
  const utc = (t) => { const d = new Date(t); return d.getUTCFullYear() + pad(d.getUTCMonth() + 1) + pad(d.getUTCDate()) + 'T' + pad(d.getUTCHours()) + pad(d.getUTCMinutes()) + pad(d.getUTCSeconds()) + 'Z'; };
  const ymd = (s) => s.replace(/-/g, '');
  const dur = (min, hours) => (hours && min % 60 === 0 ? 'PT' + min / 60 + 'H' : 'PT' + min + 'M');
  // "1 day", "3 hours", "30 min" for an offset in minutes.
  const human = (m) => (m % 1440 === 0 ? m / 1440 + (m === 1440 ? ' day' : ' days') : m % 60 === 0 ? m / 60 + (m === 60 ? ' hour' : ' hours') : m + ' min');

  // Minutes before the event start (DTSTART / DUE) for one offset. All-day: whole days, at reminderHour local on
  // due_date − ceil(o/1440), relative to 00:00 of due_date ("1 day before at 09:00" = −15 h).
  const trigger = (d, o, reminderHour) => (d.due_min == null ? Math.ceil(o / 1440) * 1440 - reminderHour * 60 : o);

  // items: deadline rows (+ optional uid). opts: { now (ms), zone (local IANA), vtodo, reminderHour }.
  function exportDeadlines(items, opts) {
    const L = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Timebox//Deadlines//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', 'X-WR-CALNAME:Timebox deadlines'];
    const stamp = utc(opts.now);
    for (const d of items) {
      const T = TB.deadlines.instant(d);
      const allDay = d.due_min == null;
      const comp = opts.vtodo ? 'VTODO' : 'VEVENT';
      L.push('BEGIN:' + comp, 'UID:' + (d.uid || 'dl-' + d.id + '@timebox'), 'DTSTAMP:' + stamp);
      if (opts.vtodo) {
        L.push(allDay ? 'DUE;VALUE=DATE:' + ymd(d.due_date) : 'DUE:' + utc(T));
        L.push('STATUS:' + ({ submitted: 'COMPLETED', done: 'COMPLETED', cancelled: 'CANCELLED' }[d.status] || 'NEEDS-ACTION'));
        if (d.effort_min) L.push('X-TIMEBOX-EFFORT-MIN:' + d.effort_min);
      } else if (allDay) L.push('DTSTART;VALUE=DATE:' + ymd(d.due_date), 'DTEND;VALUE=DATE:' + ymd(D.addDays(d.due_date, 1)));
      else L.push('DTSTART:' + utc(T));
      L.push('SUMMARY:' + esc(d.title + ' (deadline)'));
      L.push('DESCRIPTION:' + esc(describe(d, T, opts.zone)));
      L.push('X-TIMEBOX-TZ:' + d.tz);
      if (d.location) L.push('LOCATION:' + esc(d.location));
      if (d.url) L.push('URL:' + d.url.replace(/[\r\n]/g, ''));
      let rem = [];
      try { rem = JSON.parse(d.reminders || '[]'); } catch (_) { /* a bad value exports no alarms */ }
      for (const o of rem) {
        if (!(Number.isInteger(o) && o > 0)) continue;
        L.push('BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:' + esc(human(o) + ' left: ' + d.title),
          (opts.vtodo ? 'TRIGGER;RELATED=END:-' : 'TRIGGER:-') + dur(trigger(d, o, opts.reminderHour), allDay), 'END:VALARM');
      }
      L.push('END:' + comp);
    }
    L.push('END:VCALENDAR');
    return L.map(fold).join('\r\n') + '\r\n';
  }

  // "Due 2027-05-15 23:59 AoE = 2027-05-16 15:29 Tehran" (second clock only when the zones differ).
  function describe(d, T, zone) {
    if (d.due_min == null) return 'Due by the end of ' + d.due_date + ' (' + TZ.label(d.tz) + ')';
    const src = 'Due ' + d.due_date + ' ' + D.fmtMin(d.due_min) + ' ' + TZ.label(d.tz);
    if (!zone || zone === d.tz || TZ.offsetMin(T, zone) === TZ.offsetMin(T, d.tz)) return src;
    const w = TZ.wallOf(T, zone);
    return src + ' = ' + w.date + ' ' + D.fmtMin(w.min) + ' ' + TZ.label(zone);
  }

  TB.ics = { exportDeadlines, fold, esc, trigger, human };
})();
