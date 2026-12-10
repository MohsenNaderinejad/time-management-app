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

  // ---------- Import (P2) ----------
  // Untrusted text: only parsed into plain values; the UI renders them with textContent.
  const unesc = (s) => s.replace(/\\([\\;,nN])/g, (_, c) => (c === 'n' || c === 'N' ? '\n' : c));
  // "DTSTART;TZID=Europe/Berlin:20270105T090000" → { name, params: {TZID, VALUE}, value }. Quoted params may hold ':'.
  function prop(line) {
    let i = 0, q = false;
    for (; i < line.length; i++) { const ch = line[i]; if (ch === '"') q = !q; else if (ch === ':' && !q) break; }
    const head = line.slice(0, i).split(';');
    const params = {};
    for (const p of head.slice(1)) { const k = p.indexOf('='); if (k > 0) params[p.slice(0, k).toUpperCase()] = p.slice(k + 1).replace(/^"|"$/g, ''); }
    return { name: head[0].toUpperCase(), params, value: line.slice(i + 1) };
  }
  // A DATE or DATE-TIME value → { date, min (null = all day), tz } or { error }. zone = the local IANA zone.
  function when(p, value, zone) {
    const v = value.trim();
    let m = /^(\d{4})(\d{2})(\d{2})$/.exec(v);
    if (m) return { date: m[1] + '-' + m[2] + '-' + m[3], min: null, tz: null };
    m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z?)$/.exec(v);
    if (!m) return { error: 'unreadable date ' + v.slice(0, 40) };
    const date = m[1] + '-' + m[2] + '-' + m[3], min = +m[4] * 60 + +m[5];
    if (!D.isValid(date) || +m[4] > 23 || +m[5] > 59) return { error: 'impossible date ' + v.slice(0, 40) };
    if (m[7]) return Object.assign(TZ.wallOf(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]), zone), { tz: zone }); // instant → local wall time
    if (p.TZID) return TZ.isValidZone(p.TZID) ? { date, min, tz: p.TZID } : { error: 'time zone ' + p.TZID.slice(0, 60) + ' is not supported' };
    return { date, min, tz: zone }; // floating → local
  }

  // text → { items: [{ uid, comp, summary, start {date,min,tz}, endDate (exclusive, all-day), rrule, until, count, exdates[] }],
  //          skipped: [{ summary, reason }] }. VEVENT and VTODO only; alarms and other parts are ignored.
  function parse(text, zone) {
    const lines = String(text).replace(/\r?\n[ \t]/g, '').split(/\r?\n/);
    const items = [], skipped = [];
    let cur = null, depth = 0;
    for (const raw of lines) {
      if (!raw) continue;
      const p = prop(raw);
      if (p.name === 'BEGIN') {
        const v = p.value.toUpperCase();
        if (!cur && (v === 'VEVENT' || v === 'VTODO')) { cur = { comp: v, props: [] }; depth = 0; } else if (cur) depth++;
        continue;
      }
      if (p.name === 'END') {
        if (cur && depth) depth--;
        else if (cur) { finish(cur); cur = null; }
        continue;
      }
      if (cur && !depth) cur.props.push(p);
    }
    function finish(c) {
      const get = (n) => c.props.find((x) => x.name === n);
      const summary = get('SUMMARY') ? unesc(get('SUMMARY').value).trim().slice(0, 200) : '';
      const skip = (reason) => skipped.push({ summary: summary || '(no title)', reason });
      if (!summary) return skip('no title');
      const sp = c.comp === 'VTODO' ? get('DUE') || get('DTSTART') : get('DTSTART');
      if (!sp) return skip('no date');
      const start = when(sp.params, sp.value, zone);
      if (start.error) return skip(start.error);
      if (sp.params.VALUE === 'DATE' && start.min != null) return skip('unreadable date');
      let endDate = D.addDays(start.date, 1);
      const ep = c.comp === 'VEVENT' && get('DTEND');
      if (ep && start.min == null) { const e = when(ep.params, ep.value, zone); if (!e.error && e.date > start.date) endDate = e.date; } // DATE end is exclusive
      const item = { uid: get('UID') ? get('UID').value.trim().slice(0, 300) : null, comp: c.comp, summary, start, endDate, rrule: null, until: null, count: null, exdates: [] };
      const rp = get('RRULE');
      if (rp) {
        try {
          const r = TB.rrule.parse(rp.value.trim());
          item.rrule = TB.rrule.validate(rp.value.trim().split(';').filter((x) => !/^(COUNT|UNTIL)=/i.test(x)).join(';'), start.date);
          item.count = r.count; item.until = r.until;
        } catch (e) { return skip('repeat rule not supported (' + e.message + ')'); }
      }
      for (const x of c.props.filter((q) => q.name === 'EXDATE'))
        for (const v of x.value.split(',')) { const w = when(x.params, v, zone); if (!w.error) item.exdates.push(w.date); }
      items.push(item);
    }
    return { items, skipped };
  }

  TB.ics = { exportDeadlines, fold, esc, trigger, human, parse };
})();
