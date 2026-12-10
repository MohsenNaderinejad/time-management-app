// Pure: quick-add parser. Tokens in any order; everything else is the title.
//   time   14:00 | 9am | 9:30pm           (a bare "3" is NOT a time)
//   range  14-16 | 14:00-15:30 | 9am-11am | 9 to 11
//   date   @today @tod @tomorrow @tom @mon..@sunday @2026-12-01 @01/12
//   cat    #os  (exact slug, else unique prefix of slug or name)
//   project +paper (slug or unique prefix among open projects; '+1' and 'C+' stay text)
//   dur    ~90m ~1.5h ~1h30m
//   repeat *daily *weekdays *weekly, or an "every …" phrase (nlrepeat.js): every 2 weeks on mon, wed · every workday
//   deadline {sun 23:59} {2027-05-15 23:59 aoe} {fri}: with a time → a block linked to it, without → the deadline alone
// ctx: { today, anchor, categories (active only), defaultBlockMin, slotMin, weekStart, workDays, deadlineTz }
(function () {
  'use strict';
  const D = TB.dates;
  const WEEKDAYS = { sun: 0, sunday: 0, mon: 1, monday: 1, tue: 2, tues: 2, tuesday: 2, wed: 3, wednesday: 3, thu: 4, thur: 4, thurs: 4, thursday: 4, fri: 5, friday: 5, sat: 6, saturday: 6 };
  const T = '\\d{1,2}(?::\\d{2})?(?:am|pm)?';
  const RE_RANGE = new RegExp('^(' + T + ')(?:-|–|to)(' + T + ')$', 'i');
  const RE_SEP = /^(-|–|to)$/i;

  // → { h, m, mer, bare } or null
  function lex(s) {
    const m = /^(\d{1,2})(?::(\d{2}))?(am|pm)?$/i.exec(s);
    if (!m) return null;
    return { h: +m[1], m: m[2] ? +m[2] : 0, mer: m[3] ? m[3].toLowerCase() : null, bare: !m[2] && !m[3] };
  }
  function toMin(t, mer) {
    mer = mer || t.mer;
    if (t.m > 59) return null;
    if (mer) {
      if (t.h < 1 || t.h > 12) return null;
      return ((t.h % 12) + (mer === 'pm' ? 12 : 0)) * 60 + t.m;
    }
    if (t.h > 24 || (t.h === 24 && t.m)) return null;
    return t.h * 60 + t.m;
  }
  const isTimeLike = (s) => { const t = lex(s); return !!t && toMin(t) != null; };

  function parseRange(a, b) {
    const s = lex(a), e = lex(b);
    if (!s || !e) return null;
    let start, end;
    if (s.mer || !e.mer) start = toMin(s);
    else {
      // "2-4pm": a bare start borrows the end's am/pm when that keeps it before the end
      const borrowed = toMin(s, e.mer);
      start = borrowed != null && borrowed < toMin(e) ? borrowed : toMin(s);
    }
    if (e.mer || !s.mer) end = toMin(e);
    else {
      const borrowed = toMin(e, s.mer);
      end = borrowed != null && borrowed > start ? borrowed : toMin(e, s.mer === 'am' ? 'pm' : 'am');
    }
    if (start == null || end == null) return null;
    if (end === 0 && start > 0) end = 1440; // "10pm-12am" ends at midnight
    return { start, end };
  }

  function parseDate(v, today) {
    v = v.toLowerCase();
    if (v === 'today' || v === 'tod') return today;
    if (v === 'tomorrow' || v === 'tom') return D.addDays(today, 1);
    if (v in WEEKDAYS) return D.addDays(today, (WEEKDAYS[v] - D.dow(today) + 7) % 7);
    if (D.isValid(v)) return v;
    const m = /^(\d{1,2})\/(\d{1,2})$/.exec(v);
    if (m) {
      const s = today.slice(0, 4) + '-' + D.pad2(+m[2]) + '-' + D.pad2(+m[1]);
      if (D.isValid(s)) return s;
    }
    return null;
  }

  function parseDur(v) {
    const m = /^(?:(\d+)h(\d+)m|(\d+(?:\.\d+)?)h|(\d+)m)$/i.exec(v);
    if (!m) return null;
    const min = m[1] ? +m[1] * 60 + +m[2] : m[3] ? Math.round(parseFloat(m[3]) * 60) : +m[4];
    return min > 0 ? min : null;
  }

  function findCategory(ident, cats) {
    const q = ident.toLowerCase();
    const exact = cats.filter((c) => c.slug.toLowerCase() === q);
    if (exact.length === 1) return { cat: exact[0] };
    const norm = (s) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
    const hits = cats.filter((c) => c.slug.toLowerCase().startsWith(q) || norm(c.name).startsWith(norm(q)));
    if (hits.length === 1) return { cat: hits[0] };
    if (!hits.length) return { error: 'Unknown category #' + ident };
    return { error: 'Ambiguous #' + ident + ': ' + hits.map((c) => c.name + ' (#' + c.slug + ')').join(', ') };
  }

  // +name: exact slug, else a unique slug or title prefix among projects not done or dropped (ctx.projects).
  function findProject(ident, projects) {
    const q = ident.toLowerCase();
    const list = (projects || []).filter((p) => p.status !== 'done' && p.status !== 'dropped');
    const exact = list.filter((p) => p.slug === q);
    if (exact.length === 1) return exact[0];
    const norm = (s) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
    const hits = list.filter((p) => p.slug.startsWith(q) || norm(p.title).startsWith(norm(q)));
    if (hits.length === 1) return hits[0];
    if (!hits.length) throw new Error('Unknown project +' + ident);
    throw new Error('Ambiguous +' + ident + ': ' + hits.map((p) => p.title + ' (+' + p.slug + ')').join(', '));
  }

  function snap(m, slot) { return Math.round(m / slot) * slot; }

  const ZONES = { aoe: 'Etc/GMT+12', utc: 'UTC', tehran: 'Asia/Tehran', irst: 'Asia/Tehran' };
  // Inside {…}: [date] [time] [zone], any order; no date = today, no time = all day, no zone = ctx.deadlineTz.
  function parseDeadline(body, ctx) {
    let date = null, min = null, tz = null;
    for (const w of body.trim().split(/\s+/).filter(Boolean)) {
      const lw = w.toLowerCase();
      const t = lex(w);
      if (t && !t.bare && toMin(t) != null && toMin(t) < 1440 && min == null) min = toMin(t);
      else if (date == null && parseDate(w, ctx.today)) date = parseDate(w, ctx.today);
      else if (tz == null && (ZONES[lw] || (w.includes('/') && TB.tz.isValidZone(w)))) tz = ZONES[lw] || w;
      else throw new Error('Unknown "' + w + '" in {' + body.trim() + '} (try {sun 23:59} or {2027-05-15 23:59 aoe})');
    }
    if (date == null && min == null) throw new Error('A deadline needs a date or a time: {fri 23:59}');
    return { due_date: date || ctx.today, due_min: min, tz: tz || ctx.deadlineTz || 'Asia/Tehran' };
  }

  function parse(input, ctx) {
    const fail = (error) => ({ ok: false, error });
    let text0 = String(input || '');
    // {…} holds spaces, so it is cut out before splitting into tokens.
    let deadline = null;
    const braces = text0.match(/\{[^{}]*\}/g) || [];
    if (braces.length > 1) return fail('Only one deadline {…} allowed');
    if (/[{}]/.test(text0.replace(braces[0] || '', ''))) return fail('Close the deadline with } (e.g. {sun 23:59})');
    if (braces.length) {
      try { deadline = parseDeadline(braces[0].slice(1, -1), ctx); } catch (e) { return fail(e.message); }
      text0 = text0.replace(braces[0], ' ');
    }
    const raw = text0.trim().split(/\s+/).filter(Boolean);

    // Merge spaced ranges: "9 to 11", "14:00 - 15:30"
    const toks = [];
    for (let i = 0; i < raw.length; i++) {
      if (i + 2 < raw.length && RE_SEP.test(raw[i + 1]) && isTimeLike(raw[i]) && isTimeLike(raw[i + 2])) {
        toks.push(raw[i] + '-' + raw[i + 2]);
        i += 2;
      } else toks.push(raw[i]);
    }

    let range = null, time = null, date = null, cat = null, dur = null, repeat = null, every = null, project = null, late = null;
    const title = [];
    const once = (cur, what) => { if (cur != null) throw new Error('Only one ' + what + ' allowed'); };
    const rctx = (day) => ({ date: day, weekStart: ctx.weekStart, workDays: ctx.workDays, parseDate: (v) => parseDate(v, ctx.today) });
    // The every-phrase as a rule from `day`, with its bounds (in the phrase or later in the line).
    const repeatOf = (day) => {
      let ev = TB.nlrepeat.parse(toks, every, rctx(day));
      const start = ev.start || (late && late.start);
      if (start && start !== day) ev = TB.nlrepeat.parse(toks, every, rctx(start));
      let { until, count } = ev;
      if (late && (late.until || late.forN || late.count)) {
        if (until || count) throw new Error('Only one end for the repeat');
        until = late.until || (late.forN ? TB.nlrepeat.forUntil(start || day, late.forN) : null);
        count = late.count;
      }
      return { rrule: ev.rrule, mode: ev.mode, until, count, from: start || day };
    };
    try {
      for (let i = 0; i < toks.length; i++) {
        const t = toks[i];
        const first = t[0];
        const ev = /^every!?$/i.test(t) ? TB.nlrepeat.parse(toks, i, rctx(ctx.anchor)) : null;
        if (ev) {
          once(repeat || every, 'repeat');
          every = i;
          i = ev.end - 1;
          continue;
        }
        // A bound later in the line: "OS review every mon 9-10 until 2027-01-05".
        const xb = every != null && /^(until|ending|starting|from|for|x\d*)$/i.test(t) ? TB.nlrepeat.bounds(toks, i, rctx(ctx.anchor)) : null;
        if (xb) {
          once(late, 'end or start for the repeat');
          late = xb;
          i = xb.end - 1;
          continue;
        }
        if (first === '@') {
          once(date, 'date');
          date = parseDate(t.slice(1), ctx.today);
          if (!date) throw new Error('Unknown date ' + t);
        } else if (first === '#' && t.length > 1) {
          once(cat, 'category');
          const r = findCategory(t.slice(1), ctx.categories);
          if (r.error) throw new Error(r.error);
          cat = r.cat;
        } else if (first === '+' && /^\+[a-z]/i.test(t)) { // "+1" or "C+" stay text
          once(project, 'project');
          project = findProject(t.slice(1), ctx.projects);
        } else if (first === '~') {
          once(dur, 'duration');
          dur = parseDur(t.slice(1));
          if (!dur) throw new Error('Bad duration ' + t + ' (try ~90m, ~1.5h, ~1h30m)');
        } else if (first === '*') {
          once(repeat, 'repeat');
          once(every, 'repeat');
          repeat = t.slice(1).toLowerCase();
          if (!['daily', 'weekdays', 'weekly'].includes(repeat)) throw new Error('Repeat must be *daily, *weekdays or *weekly (or "every …")');
        } else if (RE_RANGE.test(t)) {
          const m = RE_RANGE.exec(t);
          const r = parseRange(m[1], m[2]);
          if (!r) throw new Error('Bad time range ' + t);
          once(range || time, 'time');
          range = r;
        } else if (/^\d{1,2}(:\d{2}|(:\d{2})?(am|pm))$/i.test(t)) {
          const min = toMin(lex(t));
          if (min == null || min >= 1440) throw new Error('Bad time ' + t);
          once(range || time, 'time');
          time = min;
        } else title.push(t);
      }
    } catch (e) {
      return fail(e.message);
    }

    const text = title.join(' ').trim();
    if (!text) return fail('Title is empty');
    const warnings = [];
    const base = { ok: true, title: text, category_id: cat ? cat.id : null, category: cat, warnings, project_id: project ? project.id : null, project };
    if (project && !cat && project.category_id) base.category_id = project.category_id; // the project's category fills in

    if (deadline) base.deadline = deadline;
    if (range == null && time == null) {
      if (repeat) return fail('A repeat needs a time (e.g. 9-11)');
      if (every != null) { // no time → a repeating task (PROMPTv3 6.10)
        if (deadline) return fail('A repeating task cannot carry a deadline {…}; add the deadline on its own');
        let ev;
        try { ev = repeatOf(date || ctx.today); } catch (e) { return fail(e.message); }
        const due = TB.rrule.snapDtstart(ev.rrule, ev.from);
        if (!due) return fail('This repeat never happens');
        if (ev.until && ev.until < due) return fail('The repeat ends before it starts');
        const rp = { rrule: ev.rrule, mode: ev.mode, until: ev.until, count: ev.count };
        return Object.assign(base, { kind: 'task', estimate_min: dur, due_date: due, repeat: rp,
          repeatText: TB.rrule.toText(Object.assign({ dtstart: due }, rp)) + (ev.mode === 'after_completion' ? ' after completion' : '') });
      }
      if (deadline) return Object.assign(base, { kind: 'deadline', effort_min: dur });
      return Object.assign(base, { kind: 'task', estimate_min: dur, due_date: date });
    }

    const day = date || ctx.anchor;
    let start, end;
    if (range) {
      start = range.start;
      end = range.end;
      if (start >= 1440) return fail('Start must be before midnight');
      if (end <= start) return fail('End must be after start');
      if (dur) warnings.push('~duration ignored because a range was given');
    } else {
      start = time;
      end = start + (dur || ctx.defaultBlockMin);
      if (end > 1440) return fail('Block would run past midnight');
    }
    const slot = ctx.slotMin;
    if (start % slot || end % slot) {
      const s = Math.min(snap(start, slot), 1440 - slot);
      const e = Math.min(Math.max(snap(end, slot), s + slot), 1440);
      warnings.push('Off the ' + slot + '-min grid, will snap to ' + D.fmtMin(s) + '–' + D.fmtMin(e));
      start = s;
      end = e;
    }
    Object.assign(base, { date: day, start_min: start, end_min: end });
    if (!repeat && every == null) return Object.assign(base, { kind: 'block' });
    if (deadline) return fail('A repeating block cannot carry a deadline {…}; add the deadline on its own');
    let rrule, mode = 'schedule', until = null, count = null, from = day;
    if (every != null) {
      try { ({ rrule, mode, until, count, from } = repeatOf(day)); } catch (e) { return fail(e.message); }
    }
    else {
      const wkst = TB.rrule.WD[ctx.weekStart == null ? 1 : ctx.weekStart];
      const byday = repeat === 'daily' ? '' : ';BYDAY=' + (repeat === 'weekdays' ? 'MO,TU,WE,TH,FR' : TB.rrule.WD[D.dow(day)]);
      rrule = 'FREQ=' + (repeat === 'daily' ? 'DAILY' : 'WEEKLY') + ';INTERVAL=1' + byday + ';WKST=' + wkst;
    }
    if (mode === 'after_completion') return fail('every! (repeat after completion) is for tasks; drop the time or the !');
    const dtstart = TB.rrule.snapDtstart(rrule, from);
    if (!dtstart) return fail('This repeat never happens');
    if (until && until < dtstart) return fail('The repeat ends before it starts');
    return Object.assign(base, { kind: 'rule', rrule, date: dtstart, until, count, repeatText: TB.rrule.toText({ rrule, dtstart, until, count }) });
  }

  TB.quickadd = { parse };
})();
