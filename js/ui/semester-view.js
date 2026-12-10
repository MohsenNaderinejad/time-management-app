// Semester wizard and Semester view (PROMPTv3 8.6). The wizard collects everything, then one createSemester
// ('generate' group). The view edits rows in place afterwards; sessions are virtual, so the calendar just re-renders.
(function () {
  'use strict';
  const { h, icon, modal } = TB.dom;
  const D = TB.dates;
  const R = TB.repo;
  const J = TB.jalali;
  const st = TB.state;
  const AC = TB.academic;
  const PERIOD = TB.semesterUI.PERIOD, TYPE = TB.semesterUI.TYPE;
  const WD_ORDER = [6, 0, 1, 2, 3, 4, 5];
  const PALETTE = ['#2f6f4f', '#b5651d', '#3d5a80', '#8e5572', '#6b8f71', '#c08a2e', '#5c6f91', '#a4553a'];
  const SUPPRESS = ['break', 'reading', 'finals'];
  const minOf = (s) => { const m = /^(\d{1,2}):(\d{2})$/.exec(String(s).trim()); return m && +m[1] < 24 && +m[2] < 60 ? +m[1] * 60 + +m[2] : null; };
  function act(fn) { try { return fn(); } catch (e) { TB.app.fail(e); return null; } }
  const field = (id, label, el, hint) => h('div', { class: 'field' }, h('label', { for: id }, label), el, hint || null);

  // A text date field taking Jalali (1405/06/28, Persian digits) or Gregorian; the hint shows both calendars.
  function dateField(id, label, value, onChange) {
    const input = h('input', { class: 'input', id, value: value || '', placeholder: '1405/06/28 or 2026-09-19', autocomplete: 'off', inputmode: 'numeric' });
    const hint = h('span', { class: 'field-hint', 'aria-live': 'polite' });
    const show = () => {
      const g = J.parseInput(input.value);
      hint.textContent = g ? D.label(g, { year: true }) + ' · ' + D.alt(g) : input.value.trim() ? 'Not a date' : '';
      input.setAttribute('aria-invalid', String(!g && !!input.value.trim()));
      return g;
    };
    input.addEventListener('input', () => onChange(show()));
    if (value) { input.value = value; show(); }
    return field(id, label, input, hint);
  }
  const sel = (id, value, options, onChange, label) => {
    const s = h('select', { class: 'select', id, 'aria-label': label || null }, options.map(([v, l]) => h('option', { value: String(v), selected: String(v) === String(value) }, l)));
    if (onChange) s.addEventListener('change', () => onChange(s.value));
    return s;
  };
  const text = (id, value, onInput, attrs) => {
    const i = h('input', Object.assign({ class: 'input', id, value: value == null ? '' : String(value), autocomplete: 'off' }, attrs));
    i.addEventListener('input', () => onInput(i.value));
    return i;
  };

  // ---------- Solar holidays (8.5): suggested, never added without a tick ----------
  const SOLAR = [[1, 1, 'Nowruz'], [1, 2, 'Nowruz'], [1, 3, 'Nowruz'], [1, 4, 'Nowruz'], [1, 12, 'Islamic Republic Day'], [1, 13, 'Nature Day (Sizdah Bedar)'],
    [3, 14, 'Death of Khomeini'], [3, 15, '15 Khordad uprising'], [11, 22, 'Revolution Day'], [12, 29, 'Oil nationalization day']];
  function solarIn(a, b) {
    const out = [];
    for (let y = D.jParts(a).y; y <= D.jParts(b).y; y++)
      for (const [m, d, title] of SOLAR) { const g = J.toGregorian(y, m, d); if (g && g >= a && g <= b) out.push({ date: g, title }); }
    return out;
  }

  // ---------- CSV: courses `code,title,type,weekday,start,end,room,instructor,parity`; holidays `date,title` ----------
  const WD_NAMES = { sat: 6, sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5 };
  function parseCoursesCsv(textIn) {
    const courses = new Map(), errors = [];
    textIn.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).forEach((line, i) => {
      const f = line.split(',').map((x) => x.trim());
      if (i === 0 && /^code$/i.test(f[0])) return;
      const [code, title, type, wd, start, end, room, instructor, parity] = f;
      const weekday = /^\d$/.test(wd || '') ? +wd : WD_NAMES[String(wd || '').slice(0, 3).toLowerCase()];
      const s = minOf(start || ''), e = minOf(end || '');
      if (!title || weekday == null || s == null || e == null || e <= s) { errors.push('Line ' + (i + 1) + ': ' + line); return; }
      const key = code || title;
      if (!courses.has(key)) courses.set(key, { code: code || '', title, instructor: instructor || '', credits: 3, category: 'auto', meetings: [] });
      courses.get(key).meetings.push({ type: TYPE[String(type || '').toLowerCase()] ? String(type).toLowerCase() : 'lecture', weekday, start_min: s, end_min: e, room: room || '', instructor: instructor || '',
        rotation_slot: /^odd/i.test(parity || '') ? 1 : /^even/i.test(parity || '') ? 2 : null });
    });
    return { courses: [...courses.values()], errors };
  }
  function parseHolidaysCsv(textIn) {
    const out = [], errors = [];
    textIn.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).forEach((line, i) => {
      const k = line.indexOf(',');
      const g = J.parseInput(k < 0 ? line : line.slice(0, k));
      if (!g) { if (!(i === 0 && /date/i.test(line))) errors.push('Line ' + (i + 1) + ': ' + line); return; }
      out.push({ date: g, kind: 'holiday', title: k < 0 ? 'Holiday' : line.slice(k + 1).trim() || 'Holiday', source: 'csv' });
    });
    return { holidays: out, errors };
  }
  // Category for a course: an existing one whose name matches the code or title, else a new one.
  function matchCategory(c) {
    const cats = st.activeCategories();
    const words = [c.code, c.title].filter(Boolean).map((x) => x.toLowerCase());
    const hit = cats.find((k) => words.some((w) => k.name.toLowerCase() === w || k.name.toLowerCase().includes(w) || w.includes(k.name.toLowerCase())));
    return hit ? String(hit.id) : 'new';
  }

  // ---------- Wizard ----------
  function defaults() {
    const today = D.today(), jy = D.jParts(today).y;
    const start = J.toGregorian(jy, 6, 21) > today ? J.toGregorian(jy, 6, 21) : J.toGregorian(jy, 11, 17);
    const y0 = D.jParts(start).m >= 6 ? jy : jy - 1;
    return {
      year: { label: y0 + '-' + (y0 + 1), start_date: J.toGregorian(y0, 6, 1), end_date: J.toGregorian(y0 + 1, 5, 31), id: null },
      term: { name: (D.jParts(start).m >= 6 && D.jParts(start).m <= 10 ? 'Fall ' : 'Spring ') + D.jParts(start).y, kind: 'semester', start_date: start, end_date: D.addDays(start, 140),
        instr_start: D.addDays(start, 7), instr_end: D.addDays(start, 120), wkst: st.settings.week_start, rotation_weeks: 2, week1_slot: 1, week_counting: 'calendar' },
      satWeek: st.settings.week_start !== 6,
      periods: [{ kind: 'add_drop', title: '', start_date: '', end_date: '', suppresses_classes: 0, creates_deadline: true },
        { kind: 'withdrawal', title: '', start_date: '', end_date: '', suppresses_classes: 0, creates_deadline: true },
        { kind: 'finals', title: '', start_date: '', end_date: '', suppresses_classes: 1, creates_deadline: false }],
      overrides: [], solarPicked: new Set(),
      courses: [], assessments: [],
    };
  }
  const STEPS = ['Term', 'Weeks', 'Periods', 'Holidays', 'Courses', 'Assessments', 'Review'];
  const INTRO = ['Name the term and set its dates.', 'Set when classes run and how weeks are counted.', 'Add registration, exams and breaks. Skip any you don\'t need.',
    'Add the days with no classes.', 'Add your courses and when they meet.', 'Add exams and assignments. Each one with a date becomes a deadline.', 'Check everything, then create the semester.'];

  function wizard() {
    const w = defaults();
    let step = 0;
    const err = h('p', { class: 'field-error', role: 'alert', id: 'sw-error' });
    const body = h('div', { class: 'dlg-body stack sw-body', id: 'sw-body' });
    const stepper = h('ol', { class: 'sw-steps', 'aria-label': 'Steps' });
    const back = h('button', { type: 'button', class: 'btn', id: 'sw-back' }, 'Back');
    const next = h('button', { type: 'button', class: 'btn btn-primary', id: 'sw-next' }, 'Next');
    const skip = h('button', { type: 'button', class: 'btn btn-ghost', id: 'sw-skip' }, 'Skip');

    function check() {
      const t = w.term;
      if (step === 0) {
        if (!t.name.trim()) return 'Name the term.';
        if (!D.isValid(t.start_date) || !D.isValid(t.end_date) || t.end_date < t.start_date) return 'Pick the term start and end.';
      }
      if (step === 1 && !(D.isValid(t.instr_start) && D.isValid(t.instr_end) && t.start_date <= t.instr_start && t.instr_start <= t.instr_end && t.instr_end <= t.end_date))
        return 'Classes must start and end inside the term.';
      if (step === 2) for (const p of w.periods) if ((p.start_date || p.end_date) && !(D.isValid(p.start_date) && D.isValid(p.end_date) && p.end_date >= p.start_date)) return (p.title || PERIOD[p.kind]) + ': pick both dates, end on or after start.';
      if (step === 4) for (const c of w.courses) {
        if (!c.title.trim()) return 'Every course needs a title.';
        for (const m of c.meetings) if (!(m.end_min > m.start_min)) return c.title + ': a meeting ends before it starts.';
      }
      if (step === 5) for (const a of w.assessments) if (!a.title.trim() || (a.date && !D.isValid(a.date))) return 'Every assessment needs a title and a valid date.';
      return '';
    }
    function draw() {
      err.textContent = '';
      stepper.replaceChildren(...STEPS.map((s, i) => h('li', { 'aria-current': i === step ? 'step' : null, class: i < step ? 'is-done' : '' },
        h('span', { class: 'sw-dot num', 'aria-hidden': 'true' }, i < step ? icon('check', 12) : String(i + 1)), h('span', { class: 'sw-name' }, s))));
      body.replaceChildren(h('header', { class: 'sw-step-head' }, h('p', { class: 'sw-count num' }, 'Step ' + (step + 1) + ' of ' + STEPS.length), h('h3', null, STEPS[step]), h('p', { class: 'muted' }, INTRO[step])),
        ...[stepTerm, stepWeeks, stepPeriods, stepHolidays, stepCourses, stepAssess, stepReview][step]().filter((x) => x != null));
      back.disabled = step === 0;
      skip.hidden = step === 0 || step === 1 || step === STEPS.length - 1;
      next.textContent = step === STEPS.length - 1 ? 'Create' : 'Next';
      body.scrollTop = 0;
      const cur = stepper.querySelector('[aria-current]');
      if (cur && cur.scrollIntoView) cur.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }

    function stepTerm() {
      const t = w.term, y = w.year;
      return [
        h('div', { class: 'row' }, field('sw-year', 'Academic year', text('sw-year', y.label, (v) => { y.label = v; })),
          field('sw-name', 'Term', text('sw-name', t.name, (v) => { t.name = v; }))),
        field('sw-kind', 'Kind', sel('sw-kind', t.kind, [['semester', 'Semester'], ['quarter', 'Quarter'], ['summer', 'Summer'], ['intersession', 'Intersession']], (v) => { t.kind = v; })),
        h('div', { class: 'row row-top' }, dateField('sw-start', 'Term starts', t.start_date, (g) => { t.start_date = g; }),
          dateField('sw-end', 'Term ends', t.end_date, (g) => { t.end_date = g; })),
      ];
    }
    function weekText() {
      const t = w.term;
      if (!D.isValid(t.instr_start)) return '';
      const a = AC.weekAnchor(t.instr_start, t.wkst);
      return 'Week 1 = ' + D.label(a) + ' (' + D.alt(a) + ') to ' + D.label(D.addDays(a, 6)) + ' (' + D.alt(D.addDays(a, 6)) + ')';
    }
    function stepWeeks() {
      const t = w.term;
      const wk = h('p', { class: 'field-hint', id: 'sw-week1' }, weekText());
      const upd = () => { wk.textContent = weekText(); };
      return [
        h('div', { class: 'row row-top' }, dateField('sw-istart', 'Classes start', t.instr_start, (g) => { t.instr_start = g; upd(); }),
          dateField('sw-iend', 'Last day of classes', t.instr_end, (g) => { t.instr_end = g; })),
        field('sw-wkst', 'Weeks start on', sel('sw-wkst', t.wkst, WD_ORDER.map((x) => [x, D.DOW_LONG[x]]), (v) => { t.wkst = +v; upd(); })),
        wk,
        field('sw-rot', 'Alternating weeks', sel('sw-rot', t.rotation_weeks, [[1, 'None (every week the same)'], [2, 'Odd / even (فرد / زوج)'], [3, '3-week cycle'], [4, '4-week cycle']], (v) => { t.rotation_weeks = +v; t.week1_slot = 1; draw(); })),
        t.rotation_weeks === 2 ? h('label', { class: 'radio-row' }, (() => { const b = h('input', { type: 'checkbox', id: 'sw-odd', checked: t.week1_slot === 1 }); b.addEventListener('change', () => { t.week1_slot = b.checked ? 1 : 2; }); return b; })(),
          'Week 1 is odd (فرد). Universities differ; check your timetable.') : null,
        field('sw-count', 'Count weeks', sel('sw-count', t.week_counting, [['calendar', 'By calendar (breaks count)'], ['skip_breaks', 'Skip whole break weeks']], (v) => { t.week_counting = v; })),
        w.satWeek ? h('label', { class: 'radio-row' }, (() => { const b = h('input', { type: 'checkbox', id: 'sw-satweek' }); b.addEventListener('change', () => { w.useSat = b.checked; if (b.checked) { t.wkst = 6; draw(); } }); b.checked = !!w.useSat; return b; })(),
          'Also start the calendar week on Saturday') : null,
      ];
    }
    function stepPeriods() {
      const rows = w.periods.map((p, i) => h('div', { class: 'sw-card' },
        h('div', { class: 'row' }, field('sw-pk' + i, 'Kind', sel('sw-pk' + i, p.kind, Object.entries(PERIOD), (v) => { p.kind = v; p.suppresses_classes = SUPPRESS.includes(v) ? 1 : 0; draw(); })),
          field('sw-pt' + i, 'Title (optional)', text('sw-pt' + i, p.title, (v) => { p.title = v; }))),
        h('div', { class: 'row row-top' }, dateField('sw-ps' + i, 'From', p.start_date, (g) => { p.start_date = g; }), dateField('sw-pe' + i, 'To', p.end_date, (g) => { p.end_date = g; })),
        h('div', { class: 'sw-checks' },
          h('label', { class: 'radio-row' }, (() => { const b = h('input', { type: 'checkbox', checked: !!p.suppresses_classes }); b.addEventListener('change', () => { p.suppresses_classes = b.checked ? 1 : 0; }); return b; })(), 'No classes'),
          h('label', { class: 'radio-row' }, (() => { const b = h('input', { type: 'checkbox', checked: !!p.creates_deadline }); b.addEventListener('change', () => { p.creates_deadline = b.checked; }); return b; })(), 'Deadline at the end'),
          h('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: () => { w.periods.splice(i, 1); draw(); } }, icon('trash', 14), 'Remove'))));
      return [null, ...rows,
        h('button', { type: 'button', class: 'btn btn-sm', id: 'sw-addperiod', onclick: () => { w.periods.push({ kind: 'break', title: '', start_date: '', end_date: '', suppresses_classes: 1, creates_deadline: false }); draw(); } }, icon('plus', 14), 'Add period')];
    }
    function stepHolidays() {
      const t = w.term;
      const sugg = solarIn(t.start_date, t.end_date);
      const csv = h('textarea', { class: 'textarea', id: 'sw-hcsv', rows: '3', placeholder: '1405/09/30,Yalda (example)\n2027-01-15,Closed' });
      const csvMsg = h('p', { class: 'field-hint', 'aria-live': 'polite' });
      const manualDate = { v: '' }, manualTitle = text('sw-htitle', '', () => {}, { placeholder: 'Title' });
      const fwd = sel('sw-fwd', 1, WD_ORDER.map((x) => [x, D.DOW_LONG[x]]), null, 'Runs the timetable of');
      const fdate = { v: '' };
      const list = w.overrides.map((o, i) => h('li', null, h('span', { class: 'num' }, D.label(o.date) + ' · ' + D.alt(o.date)), ' ', o.kind === 'follows' ? 'follows ' + D.DOW_LONG[o.follows_weekday] : o.title,
        h('button', { type: 'button', class: 'btn btn-ghost btn-sm', 'aria-label': 'Remove ' + o.title, onclick: () => { w.overrides.splice(i, 1); draw(); } }, icon('x', 14))));
      return [
        list.length ? h('ul', { class: 'dl-work', id: 'sw-hlist' }, list) : null,
        sugg.length ? h('fieldset', { class: 'form-group' }, h('legend', null, 'Fixed holidays in this term'),
          sugg.map((x) => h('label', { class: 'radio-row' }, (() => {
            const b = h('input', { type: 'checkbox', 'data-solar': x.date, checked: w.solarPicked.has(x.date) });
            b.addEventListener('change', () => { if (b.checked) w.solarPicked.add(x.date); else w.solarPicked.delete(x.date); });
            return b;
          })(), h('span', null, D.label(x.date) + ' · ' + D.alt(x.date) + ' · ' + x.title)))) : null,
        h('fieldset', { class: 'form-group' }, h('legend', null, 'Add a day off'),
        h('div', { class: 'row row-top' }, dateField('sw-hdate', 'One day', '', (g) => { manualDate.v = g; }), field('sw-htitle', 'Title', manualTitle)),
        h('button', { type: 'button', class: 'btn btn-sm', onclick: () => { if (!manualDate.v) return; w.overrides.push({ date: manualDate.v, kind: 'holiday', title: manualTitle.value.trim() || 'Holiday' }); draw(); } }, icon('plus', 14), 'Add holiday')),
        h('p', { class: 'field-hint' }, 'Religious holidays move each year. Add them here.'),
        TB.dom.more('More ways to add', false,
        h('div', { class: 'row row-top' }, dateField('sw-fdate', 'Day that follows another timetable', '', (g) => { fdate.v = g; }), field('sw-fwd', 'Runs the timetable of', fwd)),
        h('button', { type: 'button', class: 'btn btn-sm', onclick: () => { if (!fdate.v) return; w.overrides.push({ date: fdate.v, kind: 'follows', follows_weekday: +fwd.value, title: D.DOW_LONG[+fwd.value] + ' timetable' }); draw(); } }, icon('plus', 14), 'Add'),
        field('sw-hcsv', 'Paste date,title (Jalali or Gregorian)', csv, csvMsg),
        h('button', { type: 'button', class: 'btn btn-sm', id: 'sw-hcsv-add', onclick: () => {
          const r = parseHolidaysCsv(csv.value);
          w.overrides.push(...r.holidays);
          draw();
          if (r.errors.length) err.textContent = 'Skipped: ' + r.errors.join('; ');
        } }, 'Add pasted')),
      ];
    }

    function stepCourses() {
      const t = w.term;
      const slots = t.rotation_weeks === 1 ? [['', 'Every week']] : t.rotation_weeks === 2 ? [['', 'Every week'], [1, 'Odd weeks'], [2, 'Even weeks']]
        : [['', 'Every week']].concat(Array.from({ length: t.rotation_weeks }, (_, k) => [k + 1, 'Week ' + (k + 1) + ' of ' + t.rotation_weeks]));
      const catOpts = [['new', 'New category']].concat(st.activeCategories().map((k) => [k.id, k.name]));
      const csv = h('textarea', { class: 'textarea', id: 'sw-ccsv', rows: '3', placeholder: 'code,title,type,weekday,start,end,room,instructor,parity\nCS101,Algorithms,lecture,sat,10:00,11:30,B204,Dr. Ahmadi,' });
      const cards = w.courses.map((c, i) => h('div', { class: 'sw-card', 'data-course': String(i) },
        h('div', { class: 'row' }, field('sw-cc' + i, 'Code', text('sw-cc' + i, c.code, (v) => { c.code = v; }, { maxlength: '20' })),
          field('sw-ct' + i, 'Title', text('sw-ct' + i, c.title, (v) => { c.title = v; }))),
        h('div', { class: 'row' }, field('sw-ci' + i, 'Instructor', text('sw-ci' + i, c.instructor, (v) => { c.instructor = v; })),
          field('sw-cr' + i, 'Credits', text('sw-cr' + i, c.credits, (v) => { c.credits = +v; }, { type: 'number', min: '0', step: '0.5' })),
          field('sw-ck' + i, 'Category', sel('sw-ck' + i, c.category === 'auto' ? matchCategory(c) : c.category, catOpts, (v) => { c.category = v; }))),
        h('div', { class: 'sw-meetings' }, c.meetings.map((m, k) => h('div', { class: 'sw-meeting' },
          sel('sw-mt' + i + '-' + k, m.type, Object.entries(TYPE), (v) => { m.type = v; }, 'Type'),
          sel('sw-mw' + i + '-' + k, m.weekday, WD_ORDER.map((x) => [x, D.DOW_SHORT[x]]), (v) => { m.weekday = +v; }, 'Weekday'),
          text('sw-ms' + i + '-' + k, D.fmtMin(m.start_min), (v) => { const x = minOf(v); if (x != null) m.start_min = x; }, { type: 'time', 'aria-label': 'Start' }),
          text('sw-me' + i + '-' + k, D.fmtMin(m.end_min), (v) => { const x = minOf(v); if (x != null) m.end_min = x; }, { type: 'time', 'aria-label': 'End' }),
          text('sw-mr' + i + '-' + k, m.room, (v) => { m.room = v; }, { placeholder: 'Room', 'aria-label': 'Room' }),
          sel('sw-mp' + i + '-' + k, m.rotation_slot == null ? '' : m.rotation_slot, slots, (v) => { m.rotation_slot = v ? +v : null; }, 'Weeks'),
          h('button', { type: 'button', class: 'btn btn-ghost btn-sm btn-icon', 'aria-label': 'Remove meeting', onclick: () => { c.meetings.splice(k, 1); draw(); } }, icon('x', 14))))),
        h('div', { class: 'btn-row' },
          h('button', { type: 'button', class: 'btn btn-sm', onclick: () => { c.meetings.push({ type: 'lecture', weekday: c.meetings.length ? c.meetings[c.meetings.length - 1].weekday : t.wkst, start_min: 600, end_min: 690, room: c.meetings.length ? c.meetings[0].room : '', rotation_slot: null }); draw(); } }, icon('plus', 14), 'Meeting'),
          h('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: () => { w.courses.splice(i, 1); w.assessments = w.assessments.filter((a) => a.course !== c); draw(); } }, icon('trash', 14), 'Remove course'))));
      return [...cards,
        h('button', { type: 'button', class: 'btn btn-sm', id: 'sw-addcourse', onclick: () => { w.courses.push({ code: '', title: '', instructor: '', credits: 3, category: 'new', meetings: [{ type: 'lecture', weekday: t.wkst, start_min: 600, end_min: 690, room: '', rotation_slot: null }] }); draw(); } }, icon('plus', 14), 'Add course'),
        h('details', { class: 'repeat-advanced' }, h('summary', null, 'Paste a timetable (CSV)'),
          h('div', { class: 'stack' }, csv, h('button', { type: 'button', class: 'btn btn-sm', id: 'sw-ccsv-add', onclick: () => {
            const r = parseCoursesCsv(csv.value);
            w.courses.push(...r.courses);
            draw();
            if (r.errors.length) err.textContent = 'Skipped: ' + r.errors.join('; ');
          } }, 'Add pasted')))];
    }
    function stepAssess() {
      if (!w.courses.length) return [h('p', { class: 'empty' }, 'No courses yet. You can add these later.')];
      const rows = w.assessments.map((a, i) => h('div', { class: 'sw-card' },
        h('div', { class: 'row' }, field('sw-ac' + i, 'Course', sel('sw-ac' + i, w.courses.indexOf(a.course), w.courses.map((c, k) => [k, (c.code ? c.code + ' ' : '') + c.title]), (v) => { a.course = w.courses[+v]; })),
          field('sw-ak' + i, 'Kind', sel('sw-ak' + i, a.kind, [['quiz', 'Quiz'], ['midterm', 'Midterm'], ['final', 'Final'], ['assignment', 'Assignment'], ['project', 'Project'], ['presentation', 'Presentation'], ['other', 'Other']], (v) => { a.kind = v; }))),
        h('div', { class: 'row' }, field('sw-at' + i, 'Title', text('sw-at' + i, a.title, (v) => { a.title = v; })), field('sw-aw' + i, 'Weight %', text('sw-aw' + i, a.weight_pct, (v) => { a.weight_pct = +v; }, { type: 'number', min: '0', max: '100' }))),
        h('div', { class: 'row row-top' }, dateField('sw-ad' + i, 'Date', a.date, (g) => { a.date = g; }),
          field('sw-am' + i, 'Time', text('sw-am' + i, a.due_min == null ? '' : D.fmtMin(a.due_min), (v) => { a.due_min = minOf(v); }, { type: 'time' })),
          field('sw-adur' + i, 'Minutes', text('sw-adur' + i, a.duration_min || '', (v) => { a.duration_min = +v || null; }, { type: 'number', min: '0' }))),
        h('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: () => { w.assessments.splice(i, 1); draw(); } }, icon('trash', 14), 'Remove')));
      return [null, ...rows,
        h('button', { type: 'button', class: 'btn btn-sm', id: 'sw-addassess', onclick: () => { w.assessments.push({ course: w.courses[0], kind: 'midterm', title: 'Midterm', weight_pct: 30, date: '', due_min: null, duration_min: null }); draw(); } }, icon('plus', 14), 'Add assessment')];
    }

    // The plan for createSemester, and a dry run of its sessions for the review.
    function planOf() {
      const solar = solarIn(w.term.start_date, w.term.end_date).filter((x) => w.solarPicked.has(x.date)).map((x) => ({ date: x.date, kind: 'holiday', title: x.title, source: 'solar' }));
      return {
        year: w.year, term: Object.assign({}, w.term),
        periods: w.periods.filter((p) => D.isValid(p.start_date) && D.isValid(p.end_date)),
        overrides: w.overrides.concat(solar),
        courses: w.courses.map((c) => {
          const cat = c.category === 'auto' ? matchCategory(c) : c.category;
          return Object.assign({}, c, { category_id: cat === 'new' ? null : +cat, new_category: cat === 'new' ? { name: c.code ? c.code + ' ' + c.title : c.title, color: PALETTE[w.courses.indexOf(c) % PALETTE.length] } : null,
            assessments: w.assessments.filter((a) => a.course === c).map((a) => ({ kind: a.kind, title: a.title, weight_pct: a.weight_pct || 0, date: a.date || null, due_min: a.due_min, duration_min: a.duration_min })) });
        }),
      };
    }
    function dryRun(p) {
      const t = Object.assign({ id: -1 }, p.term, { week_anchor: AC.weekAnchor(p.term.instr_start, p.term.wkst) });
      let id = 0;
      const meetings = p.courses.flatMap((c, ci) => c.meetings.map((m) => Object.assign({ id: ++id, course_id: ci, valid_from: null, valid_to: null }, m, { rotation_slot: m.rotation_slot || null })));
      const ctx = { periods: p.periods, overrides: p.overrides.map((o) => Object.assign({ term_id: null }, o)), meetings, exceptions: [] };
      const all = AC.sessions(t, ctx, t.instr_start, t.instr_end);
      const bare = AC.sessions(t, { periods: [], overrides: ctx.overrides.filter((o) => o.kind === 'follows'), meetings, exceptions: [] }, t.instr_start, t.instr_end);
      const names = p.courses.map((c) => (c.code || c.title));
      const weekOf = (a) => { const out = []; for (let i = 0; i < 7; i++) { const d = D.addDays(a, i); const ss = all.filter((x) => x.date === d); out.push(h('li', null, h('b', null, D.label(d) + ' · ' + D.alt(d)), ': ', ss.length ? ss.map((x) => names[x.course_id] + ' ' + D.fmtMin(x.start_min) + (x.room ? ' ' + x.room : '')).join(', ') : 'no classes')); } return h('ul', { class: 'sw-preview' }, out); };
      const holi = ctx.overrides.find((o) => o.kind !== 'follows' && o.date >= t.instr_start && o.date <= t.instr_end) || p.periods.find((x) => x.suppresses_classes && x.start_date <= t.instr_end && x.end_date >= t.instr_start);
      const holiWeek = holi ? AC.weekAnchor(holi.date || (holi.start_date > t.instr_start ? holi.start_date : t.instr_start), t.wkst) : null;
      return { count: all.length, suppressed: Math.max(0, bare.length - all.length), week1: weekOf(t.week_anchor), holiWeek: holiWeek && holiWeek !== t.week_anchor ? weekOf(holiWeek) : null };
    }
    function stepReview() {
      const p = planOf();
      const r = dryRun(p);
      const dls = p.periods.filter((x) => x.creates_deadline).length + p.courses.reduce((n, c) => n + c.assessments.filter((a) => a.date).length, 0);
      return [
        h('p', { class: 'sw-counts', id: 'sw-counts' }, r.count + ' sessions, ' + r.suppressed + ' suppressed, ' + dls + (dls === 1 ? ' deadline' : ' deadlines') + ' · ' + p.courses.length + (p.courses.length === 1 ? ' course' : ' courses') + ', ' + p.overrides.length + ' special days'),
        h('h3', { class: 'inbox-section-title' }, h('span', null, 'Week 1')), r.week1,
        r.holiWeek ? [h('h3', { class: 'inbox-section-title' }, h('span', null, 'A week with a holiday or break')), r.holiWeek] : null,
      ];
    }

    function create(dlg) {
      const p = planOf();
      act(() => {
        if (w.useSat && st.settings.week_start !== 6) R.setSettings(Object.assign({}, st.settings, { week_start: 6 }));
        R.createSemester(p);
        dlg.close('ok');
        TB.undo.offer('Created ' + p.term.name);
        st.setAnchor(p.term.instr_start);
      });
    }
    back.addEventListener('click', () => { step = Math.max(0, step - 1); draw(); });
    skip.addEventListener('click', () => { if (step === 2) w.periods = []; if (step === 5) w.assessments = []; step++; draw(); });

    return modal({
      title: 'New semester',
      wide: true,
      build(dlg) {
        dlg.classList.add('dlg-tall');
        next.addEventListener('click', () => {
          const e = check();
          if (e) { err.textContent = e; return; }
          if (step === STEPS.length - 1) create(dlg); else { step++; draw(); }
        });
        dlg.append(stepper, body, h('div', { class: 'dlg-foot' }, err, back, h('span', { class: 'spacer' }), skip, next));
        draw();
      },
    });
  }

  // ---------- Semester view: edit terms, periods, special days, courses, meetings, assessments; needs attention ----------
  // Small row editor: fields [key, label, kind ('text'|'date'|'time'|'number'|'check'|[options]), extra] → saves via save(row).
  function editorFields(fields, v) {
    return fields.map(([k, label, kind]) => {
      const id = 'se-' + k;
      if (kind === 'date') return dateField(id, label, v[k], (g) => { v[k] = g; });
      if (kind === 'check') return h('label', { class: 'radio-row' }, (() => { const b = h('input', { type: 'checkbox', id, checked: !!v[k] }); b.addEventListener('change', () => { v[k] = b.checked ? 1 : 0; }); return b; })(), label);
      if (Array.isArray(kind)) return field(id, label, sel(id, v[k] == null ? '' : v[k], kind, (x) => { v[k] = x === '' ? null : /^-?\d+$/.test(x) ? +x : x; }));
      if (kind === 'time') return field(id, label, text(id, v[k] == null ? '' : D.fmtMin(v[k]), (x) => { v[k] = minOf(x); }, { type: 'time' }));
      return field(id, label, text(id, v[k], (x) => { v[k] = kind === 'number' ? (x === '' ? null : +x) : x; }, kind === 'number' ? { type: 'number' } : {}));
    });
  }
  let host = null; // the open Semester window's split view: editors open in its pane
  function rowEditor(title, row, fields, save) {
    const v = Object.assign({}, row);
    const err = h('p', { class: 'field-error', role: 'alert' });
    if (host && host.root.isConnected) return host.edit({ title, body: editorFields(fields, v), formId: 'se-form', saveId: 'se-save', save: () => save(v) });
    return modal({
      title,
      build(dlg) {
        const els = editorFields(fields, v);
        const form = h('form', { class: 'dlg-body stack', id: 'se-form', novalidate: true }, ...els, err);
        form.addEventListener('submit', (e) => { e.preventDefault(); try { save(v); dlg.close('ok'); } catch (ex) { err.textContent = ex.message; } });
        dlg.append(form, h('div', { class: 'dlg-foot' }, h('span', { class: 'spacer' }), h('button', { type: 'button', class: 'btn', onclick: () => dlg.close('') }, 'Cancel'),
          h('button', { type: 'submit', class: 'btn btn-primary', form: 'se-form', id: 'se-save' }, 'Save')));
      },
    });
  }
  const PERIOD_OPTS = Object.entries(PERIOD), TYPE_OPTS = Object.entries(TYPE), WD_OPTS = WD_ORDER.map((x) => [x, D.DOW_LONG[x]]);
  const ASSESS_OPTS = [['quiz', 'Quiz'], ['midterm', 'Midterm'], ['final', 'Final'], ['assignment', 'Assignment'], ['project', 'Project'], ['presentation', 'Presentation'], ['other', 'Other']];
  const range = (a, b) => D.label(a) + (a === b ? '' : ' – ' + D.label(b));
  const rangeY = (a, b) => (a && b ? D.label(a, { year: a.slice(0, 4) !== b.slice(0, 4) }) + ' – ' + D.label(b, { year: true }) : '—');
  const ASSESS_FIELDS = [['kind', 'Kind', ASSESS_OPTS], ['title', 'Title', 'text'], ['weight_pct', 'Weight %', 'number'], ['date', 'Date', 'date'], ['due_min', 'Time', 'time'], ['duration_min', 'Minutes', 'number'], ['room', 'Room', 'text'],
    ['score', 'Score', 'number'], ['max_score', 'Out of', 'number']];
  const COURSE_FIELDS = () => [['code', 'Code', 'text'], ['title', 'Title', 'text'], ['instructor', 'Instructor', 'text'], ['credits', 'Credits', 'number'],
    ['category_id', 'Category', [['', 'None']].concat(st.activeCategories().map((k) => [k.id, k.name]))]];
  const fmtG = (x) => (Math.round(x * 100) / 100).toString();
  const scale = () => Object.assign({ max: 20, pass: 10 }, st.settings.grade_scale);
  // Grade line of a course (8.7): so far, weights check, target and what the rest needs.
  function gradeLine(c, as) {
    const { max, pass } = scale();
    const g = TB.academic.grades(as, max);
    const targets = st.settings.grade_targets || {};
    const t = targets[c.id] != null ? targets[c.id] : pass;
    const target = h('input', { class: 'input num', type: 'number', min: '0', max: String(max), step: '0.25', id: 'sv-target-' + c.id, value: String(t), 'aria-label': 'Target grade for ' + c.title,
      onchange: (e) => { const v = +e.target.value; if (e.target.value !== '' && v >= 0 && v <= max) act(() => R.setSettings({ grade_targets: Object.assign({}, targets, { [c.id]: v }) })); } });
    const n = g.need(t);
    const needText = !as.length ? null : n == null ? null : n.secured ? t + ' is secured.' : n.reachable ? 'Need ' + fmtG(n.need) + ' on average in the remaining ' + fmtG(g.totalW - g.gradedW) + ' %.' : 'Not reachable (needs ' + fmtG(n.need) + ' on average).';
    return h('div', { class: 'sv-grade', 'data-grade-course': String(c.id) },
      h('span', null, c.final_grade != null ? 'Final grade ' + fmtG(c.final_grade) + ' / ' + max : g.grade == null ? 'No scores yet' : 'So far ' + fmtG(g.grade) + ' / ' + max + ' (' + fmtG(g.gradedW) + ' % graded)'),
      as.length && Math.abs(g.totalW - 100) > 1e-9 ? h('span', { class: 'sv-warn' }, 'Weights add up to ' + fmtG(g.totalW) + ' %') : null,
      c.final_grade == null && as.length ? h('label', { class: 'sv-target', for: 'sv-target-' + c.id }, 'Target', target) : null,
      c.final_grade == null && needText ? h('span', { class: n && !n.secured && !n.reachable ? 'sv-warn' : 'muted' }, needText) : null);
  }
  // GPA of a term: the final grade when set, else the grade so far.
  function termGpa(courses) {
    const { max } = scale();
    let soFar = false;
    const cs = courses.map((c) => {
      if (c.final_grade != null) return { credits: c.credits, grade: c.final_grade };
      const g = TB.academic.grades(R.assessmentsOf(c.id), max).grade;
      if (g != null) soFar = true;
      return { credits: c.credits, grade: g };
    });
    const r = TB.academic.gpa(cs);
    return r ? h('span', { class: 'sv-gpa num', title: 'Credit-weighted over ' + r.courses + ' course' + (r.courses === 1 ? '' : 's') + ' with a grade' }, 'GPA ' + fmtG(r.gpa) + (soFar ? ' so far' : '') + ' · ' + fmtG(r.credits) + ' cr') : null;
  }

  // Semester window (redesign 2026-12): per term Overview · Calendar · Grades, then one course at a time.
  const TERM_FIELDS = [['name', 'Name', 'text'], ['start_date', 'Term starts', 'date'], ['end_date', 'Term ends', 'date'], ['instr_start', 'Classes start', 'date'], ['instr_end', 'Last day of classes', 'date'],
    ['rotation_weeks', 'Alternating weeks', [[1, 'None'], [2, 'Odd / even'], [3, '3-week cycle'], [4, '4-week cycle']]], ['week1_slot', 'Week 1 is', [[1, 'Odd / slot 1'], [2, 'Even / slot 2'], [3, 'Slot 3'], [4, 'Slot 4']]],
    ['week_counting', 'Count weeks', [['calendar', 'By calendar'], ['skip_breaks', 'Skip break weeks']]]];
  const PERIOD_FIELDS = [['kind', 'Kind', PERIOD_OPTS], ['title', 'Title', 'text'], ['start_date', 'From', 'date'], ['end_date', 'To', 'date'], ['suppresses_classes', 'No classes', 'check']];
  const MEETING_FIELDS = (t) => [['type', 'Type', TYPE_OPTS], ['weekday', 'Weekday', WD_OPTS], ['start_min', 'Start', 'time'], ['end_min', 'End', 'time'], ['room', 'Room', 'text'],
    ['rotation_slot', 'Weeks', [['', 'Every week']].concat(Array.from({ length: t.rotation_weeks > 1 ? t.rotation_weeks : 0 }, (_, k) => [k + 1, t.rotation_weeks === 2 ? (k ? 'Even' : 'Odd') : 'Week ' + (k + 1)]))]];
  function view(start) {
    return modal({
      title: 'Semester',
      wide: true,
      build(dlg) {
        dlg.classList.add('dlg-tall', 'dlg-split');
        const btn = (label, run, cls, ic, extra) => h('button', Object.assign({ type: 'button', class: 'btn btn-sm ' + (cls || 'btn-ghost'), onclick: run }, extra), ic ? icon(ic, 14) : null, label);
        const del = (table, id, what) => async () => {
          if (!(await TB.dom.confirm('Delete ' + what + '?', 'Everything under it goes too; one Undo brings it back.', 'Delete', 'danger'))) return;
          act(() => { R.deleteAcademic(table, id); TB.undo.offer('Deleted ' + what); });
        };
        const head = (title, hint, ...actions) => h('div', { class: 'pane-head-row' }, h('header', { class: 'pane-head' }, h('h3', null, title), hint ? h('p', { class: 'pane-hint num' }, hint) : null),
          actions.length ? h('div', { class: 'btn-row' }, ...actions) : null);
        const rows = (list, empty) => list.length ? h('ul', { class: 'item-list' }, list) : h('p', { class: 'item-empty' }, empty);
        const item = (main, sub, ...actions) => h('li', { class: 'item' }, h('div', { class: 'item-text' }, h('span', { class: 'item-title' }, main), sub ? h('span', { class: 'item-sub num' }, sub) : null),
          h('div', { class: 'item-actions' }, ...actions));
        const termOf = (id) => R.termsAll().find((t) => t.id === id);
        const courseOf = (id) => TB.sqlite.get('SELECT * FROM courses WHERE id = ?', [id]);
        const nextOf = (as) => as.filter((a) => a.due_date && a.due_date >= D.today() && a.score == null).sort((x, y) => (x.due_date < y.due_date ? -1 : 1))[0];

        // Two levels: first the semesters, then one semester's sections. The shown id says which level.
        const isNow = (t) => t.start_date <= D.today() && D.today() <= t.end_date;
        const termIdOf = (id) => {
          if (!id || id === 'all' || id === 'attention') return null;
          if (id[0] === 'k') { const c = courseOf(+id.slice(1)); return c ? c.term_id : null; }
          return +id.slice(1);
        };
        function items(id) {
          const cur = termIdOf(id);
          const t = cur != null && termOf(cur);
          if (!t) {
            const orph = R.orphansAll();
            // Needs attention comes first, so the window opens on it while something is wrong.
            return (orph.length ? [{ id: 'attention', label: 'Needs attention', meta: orph.length, tone: 'danger' }] : []).concat([{ id: 'all', label: 'All semesters' }],
              R.termsAll().length ? [{ heading: 'Semesters' }] : [], R.termsAll().map((x) => ({ id: 't' + x.id, label: x.name, meta: isNow(x) ? 'Now' : null })));
          }
          const courses = R.coursesOf(t.id);
          return [{ id: 't' + t.id, label: 'Overview' }, { id: 'c' + t.id, label: 'Holidays and breaks' }, { id: 'g' + t.id, label: 'Grades' }]
            .concat(courses.length ? [{ heading: 'Courses' }] : [], courses.map((c) => ({ id: 'k' + c.id, label: c.title })));
        }
        function navHead(id) {
          const t = termIdOf(id) != null && termOf(termIdOf(id));
          return t ? h('div', { class: 'sv-nav-head' },
            h('button', { type: 'button', class: 'btn btn-sm sv-all', onclick: () => host.show('all') }, icon('left', 14), 'All semesters'),
            h('p', { class: 'sv-nav-term' }, t.name), h('p', { class: 'sv-nav-dates num' }, rangeY(t.start_date, t.end_date)))
            : h('button', { type: 'button', class: 'btn btn-sm sv-new', onclick: () => { dlg.close(''); wizard(); } }, icon('plus', 14), 'New semester…');
        }
        function allTerms() {
          const terms = R.termsAll();
          return h('section', { class: 'sv-all-terms' }, head('All semesters', null),
            h('div', { class: 'sv-term-grid' }, terms.map((t) => {
              const n = R.coursesOf(t.id).length;
              return h('button', { type: 'button', class: 'sv-term-card' + (isNow(t) ? ' is-now' : ''), onclick: () => host.show('t' + t.id) },
                h('span', { class: 'sv-tc-top' }, h('span', { class: 'sv-tc-name' }, t.name), isNow(t) ? h('span', { class: 'chip sv-now' }, 'Now') : null),
                h('span', { class: 'sv-tc-dates num' }, rangeY(t.start_date, t.end_date)),
                h('span', { class: 'sv-tc-sub num' }, n + (n === 1 ? ' course' : ' courses')));
            })));
        }
        function render(id) {
          const terms = R.termsAll();
          if (!terms.length) return h('div', { class: 'pane-empty' }, h('h3', null, 'No semester yet'),
            btn('Set up a semester…', () => { dlg.close(''); wizard(); }, 'btn-primary', 'plus'));
          if (id === 'attention') return attention();
          if (id === 'all') return allTerms();
          const kind = id[0], n = +id.slice(1);
          if (kind === 'k') { const c = courseOf(n); return c ? coursePane(c, termOf(c.term_id)) : null; }
          const t = termOf(n);
          if (!t) return null;
          return kind === 'c' ? calendarPane(t) : kind === 'g' ? gradesPane(t) : overview(t);
        }
        function attention() {
          const orph = R.orphansAll();
          return h('section', { class: 'sv-attention', id: 'sv-attention', 'aria-label': 'Needs attention' },
            head('Needs attention', 'Class changes that no longer match a class date'),
            rows(orph.map((x) => item(x.course.title + (x.course.code ? ' (' + x.course.code + ')' : ''), D.label(x.orig_date) + ' · ' + (x.kind === 'cancel' ? 'cancelled' : 'changed'),
              x.kind === 'cancel' ? null : btn('Make a one-off block', () => act(() => { R.resolveOrphan(x, true); TB.undo.offer('Kept as a block'); })),
              btn('Delete', () => act(() => { R.resolveOrphan(x, false); TB.undo.offer('Dropped the change'); })))), 'All clear.'));
        }
        function overview(t) {
          const courses = R.coursesOf(t.id);
          return h('section', { class: 'sv-term', 'data-term': String(t.id) },
            head(t.name, null,
              btn('Edit term', () => rowEditor('Edit ' + t.name, t, TERM_FIELDS, (v) => R.saveAcademic('terms', v)), null, 'edit'),
              btn('Delete…', del('terms', t.id, t.name), 'btn-ghost is-danger', 'trash')),
            h('dl', { class: 'sv-facts' },
              h('div', null, h('dt', null, 'Term'), h('dd', { class: 'num' }, rangeY(t.start_date, t.end_date))),
              h('div', null, h('dt', null, 'Classes'), h('dd', { class: 'num' }, rangeY(t.instr_start, t.instr_end))),
              h('div', null, h('dt', null, 'Courses'), h('dd', { class: 'num' }, String(courses.length))),
              termGpa(courses) ? h('div', null, h('dt', null, 'GPA'), h('dd', { class: 'num' }, termGpa(courses).textContent.replace(/^GPA /, ''))) : null),
            h('div', { class: 'pane-sub-row' }, h('h4', { class: 'pane-sub' }, 'Courses'), btn('Add course', () => rowEditor('New course', { term_id: t.id, code: '', title: '', instructor: '', credits: 3, category_id: null, notes: '' }, COURSE_FIELDS(), (v) => R.saveAcademic('courses', v)), 'btn-primary', 'plus')),
            courses.length ? h('div', { class: 'sv-course-grid' }, courses.map((c) => {
              const as = R.assessmentsOf(c.id), nx = nextOf(as), cat = st.cat(c.category_id), g = TB.academic.grades(as, scale().max).grade;
              return h('button', { type: 'button', class: 'sv-course-card', style: { '--cat': cat ? cat.color : null }, onclick: () => host.show('k' + c.id) },
                h('span', { class: 'sv-cc-title' }, c.title),
                h('span', { class: 'sv-cc-sub' }, [c.code, c.credits + (c.credits === 1 ? ' credit' : ' credits'), c.instructor].filter(Boolean).join(' · ')),
                h('span', { class: 'sv-cc-sub num' }, c.final_grade != null ? 'Final grade ' + fmtG(c.final_grade) : g != null ? 'Grade so far ' + fmtG(g) + ' / ' + scale().max : 'No grades yet'),
                nx ? h('span', { class: 'sv-cc-next num' }, 'Next: ' + nx.title + ' · ' + D.label(nx.due_date)) : null);
            })) : h('p', { class: 'item-empty' }, 'No courses yet.'));
        }
        function calendarPane(t) {
          const ctx = R.termCtx(t);
          const days = ctx.overrides.filter((o) => o.date >= t.start_date && o.date <= t.end_date);
          return h('section', { 'data-term': String(t.id) },
            head('Holidays and breaks', t.name + ' · ' + range(t.start_date, t.end_date)),
            h('section', { class: 'pane-card' },
              h('div', { class: 'pane-sub-row' }, h('h4', null, 'Periods'), btn('Add period', () => rowEditor('New period', { term_id: t.id, kind: 'break', title: '', start_date: '', end_date: '', suppresses_classes: 1 }, PERIOD_FIELDS, (v) => R.saveAcademic('term_periods', v)), 'btn-ghost', 'plus')),
              rows(ctx.periods.map((p) => item(p.title || PERIOD[p.kind], range(p.start_date, p.end_date) + (p.suppresses_classes ? ' · no classes' : ''),
                btn('Edit', () => rowEditor('Edit period', p, PERIOD_FIELDS, (v) => R.saveAcademic('term_periods', v))),
                btn('Delete', del('term_periods', p.id, 'period')))), 'No breaks yet.')),
            h('section', { class: 'pane-card' },
              h('div', { class: 'pane-sub-row' }, h('h4', null, 'Holidays and special days'),
                h('div', { class: 'btn-row' }, btn('Import…', () => TB.deadlinesUI.importDialog('holidays'), 'btn-ghost', 'upload'),
                  btn('Add holiday', () => rowEditor('New holiday', { date: '', kind: 'holiday', title: '', term_id: null, follows_weekday: null, source: 'manual' }, [['date', 'Date', 'date'], ['title', 'Title', 'text'], ['kind', 'Kind', [['holiday', 'Holiday'], ['closure', 'Closure']]]], (v) => R.saveAcademic('day_overrides', v)), 'btn-primary', 'plus'))),
              rows(days.map((o) => item(o.kind === 'follows' ? 'Follows ' + D.DOW_LONG[o.follows_weekday] : o.title || o.kind, D.label(o.date) + ' · ' + D.alt(o.date),
                btn('Delete', () => act(() => { R.deleteOverride(o.id); TB.undo.offer('Removed ' + (o.title || o.kind)); })))), 'No holidays in this term.')));
        }
        function gradesPane(t) {
          const sc = scale(), courses = R.coursesOf(t.id);
          return h('section', { class: 'sv-term', 'data-term': String(t.id) },
            head('Grades', t.name,
              btn('Grades out of ' + sc.max + ', pass ' + sc.pass, () => rowEditor('Grade scale', { max: sc.max, pass: sc.pass }, [['max', 'Highest grade', 'number'], ['pass', 'Pass mark', 'number']], (v) => {
                if (!(v.max > 0) || !(v.pass >= 0 && v.pass <= v.max)) throw new Error('The highest grade must be above 0 and the pass mark between 0 and it.');
                R.setSettings({ grade_scale: { max: +v.max, pass: +v.pass } });
              }), null, 'edit')),
            h('div', { class: 'sv-stats' }, termGpa(courses) || h('span', { class: 'muted' }, 'No GPA yet')),
            courses.map((c) => h('section', { class: 'pane-card' }, h('div', { class: 'pane-sub-row' }, h('h4', null, c.title), btn('Open course', () => host.show('k' + c.id), 'btn-ghost', 'right')), gradeLine(c, R.assessmentsOf(c.id)))));
        }
        function coursePane(c, t) {
          const ms = R.meetingsOf(c.id), as = R.assessmentsOf(c.id), cat = st.cat(c.category_id);
          return h('section', { class: 'sv-course', 'data-course-id': String(c.id), style: { '--cat': cat ? cat.color : null } },
            h('div', { class: 'sv-head' }, head(c.title, [c.code, c.instructor, c.credits + ' credits', cat && cat.name !== c.title ? cat.name : null].filter(Boolean).join(' · '),
              btn('Edit', () => rowEditor('Edit course', c, COURSE_FIELDS().concat([['final_grade', 'Final grade', 'number']]), (v) => {
                if (v.final_grade != null && !(v.final_grade >= 0 && v.final_grade <= scale().max)) throw new Error('The final grade must be between 0 and ' + scale().max + '.');
                R.saveAcademic('courses', v);
              }), null, 'edit'),
              btn('Delete…', del('courses', c.id, c.title), 'btn-ghost is-danger', 'trash'))),
            h('section', { class: 'pane-card' }, h('h4', null, 'Grade'), gradeLine(c, as)),
            h('section', { class: 'pane-card' },
              h('div', { class: 'pane-sub-row' }, h('h4', null, 'Assessments'), btn('Add assessment', () => rowEditor('New assessment', { course_id: c.id, kind: 'midterm', title: '', weight_pct: 0, date: '', due_min: null, duration_min: null, room: '', score: null, max_score: scale().max }, ASSESS_FIELDS, (v) => R.saveAssessment(v)), 'btn-primary', 'plus')),
              rows(as.map((a) => item(a.title, [a.weight_pct + ' %', a.score != null ? fmtG(a.score) + '/' + fmtG(a.max_score) : null, a.due_date ? D.label(a.due_date) + (a.due_min != null ? ' ' + D.fmtMin(a.due_min) : '') : null].filter(Boolean).join(' · '),
                a.kind === 'project' && a.deadline_id && R.getDeadline(a.deadline_id) && !R.getDeadline(a.deadline_id).project_id
                  ? btn('Create a project', () => { const id = act(() => R.projectFromAssessment(a.id)); if (id) { TB.undo.offer('Project created; its deadline is the finish line'); dlg.close(''); TB.projectsUI.open(id); } }, 'btn-ghost sv-mkproj', 'folder') : null,
                btn('Edit', () => rowEditor('Edit assessment', Object.assign({}, a, { date: a.due_date }), ASSESS_FIELDS, (v) => R.saveAssessment(v))),
                btn('Delete', async () => {
                  const linked = a.deadline_id || a.block_id;
                  const v = linked ? await TB.dom.choose({ title: 'Delete ' + a.title + '?', text: 'Its deadline' + (a.block_id ? ' and exam block' : '') + ' can go too.', buttons: [{ label: 'Cancel', value: '' }, { label: 'Keep the deadline', value: 'keep' }, { label: 'Delete both', value: 'both', kind: 'danger' }] }) : 'keep';
                  if (v) act(() => { R.deleteAssessment(a.id, v === 'both'); TB.undo.offer('Deleted ' + a.title); });
                }))), 'No exams or assignments yet.')),
            h('section', { class: 'pane-card' },
              h('div', { class: 'pane-sub-row' }, h('h4', null, 'Class times'), btn('Add meeting', () => rowEditor('New meeting', { course_id: c.id, type: 'lecture', weekday: t.wkst, start_min: 600, end_min: 690, room: '', rotation_slot: null }, MEETING_FIELDS(t).slice(0, 5), (v) => R.saveAcademic('class_meetings', v)), 'btn-ghost', 'plus')),
              rows(ms.map((m) => item(TYPE[m.type] + ' · ' + D.DOW_LONG[m.weekday], D.fmtMin(m.start_min) + '–' + D.fmtMin(m.end_min) + (m.room ? ' · ' + m.room : '') + (m.rotation_slot ? (t.rotation_weeks === 2 ? (m.rotation_slot === 1 ? ' · odd weeks' : ' · even weeks') : ' · week ' + m.rotation_slot) : ''),
                btn('Edit', () => rowEditor('Edit meeting', m, MEETING_FIELDS(t), (v) => R.saveAcademic('class_meetings', v))),
                btn('Delete', del('class_meetings', m.id, 'meeting')))), 'No class times.')));
        }

        const sp = TB.dom.split({ label: 'Semester', items, render, start, navHead });
        sp.root.id = 'sv-body';
        host = sp;
        const unsub = TB.bus.on('data:changed', () => { if (dlg.isConnected) sp.refresh(); });
        dlg.addEventListener('close', () => { unsub(); if (host === sp) host = null; });
        dlg.append(sp.root);
      },
    });
  }

  TB.bus.on('app:mounted', () => {
    const b = document.getElementById('btn-semester');
    if (b) { b.append(icon('school')); b.addEventListener('click', () => view()); }
  });
  TB.semesterView = { open: view, wizard, parseCoursesCsv, parseHolidaysCsv, solarIn };
})();
