// Semester display (PROMPTv3 8.3): class sessions (sheet, status, cancel, move), the week badge, term bands and
// holidays in the all-day lane, no-class shading, and "University closed" from the day header.
(function () {
  'use strict';
  const { h, icon, modal } = TB.dom;
  const D = TB.dates;
  const R = TB.repo;
  const st = TB.state;
  const PERIOD = { registration: 'Registration', add_drop: 'Add/drop', withdrawal: 'Withdrawal', midterms: 'Midterms', reading: 'Reading days',
    finals: 'Finals', grading: 'Grading', break: 'Break', other: 'Other' };
  const TYPE = { lecture: 'Lecture', lab: 'Lab', ta: 'TA', tutorial: 'Tutorial', other: 'Class' };
  const STATUS = { planned: 'Planned', done: 'Attended', skipped: 'Skipped' };

  function act(fn) { try { return fn(); } catch (e) { TB.app.fail(e); return null; } }
  const fresh = (occ) => st.occurrences(occ.date, occ.date).find((o) => o.key === occ.key) || occ;

  // ---------- Session sheet: Attended / Skipped · Note · Move or change room · Cancel session ----------
  function session(occ) {
    occ = fresh(occ);
    const x = occ.session;
    const t = R.termsInRange(occ.date, occ.date).find((tt) => tt.id === occ.term_id);
    const wk = t ? TB.academic.weekLabel(t, x.orig_date || occ.date, R.termCtx(t)) : null;
    const c = st.cat(occ.category_id);
    const f = {
      date: h('input', { class: 'input', id: 'ss-date', type: 'date', value: occ.date }),
      start: h('input', { class: 'input', id: 'ss-start', type: 'time', step: '60', value: D.fmtMin(occ.start_min) }),
      end: h('input', { class: 'input', id: 'ss-end', type: 'time', step: '60', value: D.fmtMin(occ.end_min) }),
      room: h('input', { class: 'input', id: 'ss-room', value: occ.room || '', autocomplete: 'off' }),
      note: h('textarea', { class: 'textarea', id: 'ss-note', rows: '2' }, x.note || ''),
    };
    const err = h('p', { class: 'field-error', role: 'alert' });
    const minOf = (s) => { const m = /^(\d{2}):(\d{2})$/.exec(s); return m ? +m[1] * 60 + +m[2] : null; };
    return modal({
      title: occ.title,
      build(dlg) {
        const done = (msg) => { dlg.close('ok'); TB.undo.offer(msg); };
        const status = (s) => act(() => { R.sessionChange(x, { status: s }, (s === 'done' ? 'Attended ' : s === 'skipped' ? 'Skipped ' : 'Reset ') + '"' + occ.title + '"'); done('"' + occ.title + '" ' + STATUS[s].toLowerCase()); });
        const field = (id, label, el) => h('div', { class: 'field' }, h('label', { for: id }, label), el);
        dlg.append(h('div', { class: 'dlg-body stack' },
          h('p', { class: 'ss-when num' }, D.label(occ.date, { long: true }) + ' · ' + D.fmtMin(occ.start_min) + '–' + D.fmtMin(occ.end_min)),
          h('p', { class: 'muted num' }, [TYPE[occ.type], occ.room, c && !occ.title.includes(c.name) ? c.name : null, wk ? wk.text : null,
            x.orig_date && x.orig_date !== occ.date ? 'moved from ' + D.label(x.orig_date) : null, x.kind === 'extra' ? 'make-up' : null].filter(Boolean).join(' · ')),
          h('div', { class: 'seg', role: 'group', 'aria-label': 'Attendance' },
            ['done', 'skipped', 'planned'].map((s) => h('button', { type: 'button', class: 'seg-btn', id: 'ss-' + s, 'aria-pressed': String(occ.status === s), onclick: () => status(s) }, STATUS[s]))),
          field('ss-note', 'Note', f.note),
          h('details', { class: 'more-opts', id: 'ss-move' }, h('summary', null, icon('right', 14), h('span', null, 'Move or change room')),
            h('div', { class: 'more-opts-body' }, h('div', { class: 'row' }, field('ss-date', 'Date', f.date), field('ss-start', 'Start', f.start), field('ss-end', 'End', f.end)), field('ss-room', 'Room', f.room))),
          err),
        h('div', { class: 'dlg-foot' },
          h('button', { type: 'button', class: 'btn btn-danger', id: 'ss-cancel', title: 'No class this day', onclick: () => act(() => { R.sessionChange(x, { kind: 'cancel' }, 'Cancelled "' + occ.title + '" on ' + D.label(occ.date)); done('"' + occ.title + '" cancelled on ' + D.label(occ.date)); }) }, 'No class'),
          h('span', { class: 'spacer' }),
          h('button', { type: 'button', class: 'btn', onclick: () => dlg.close('') }, 'Close'),
          h('button', { type: 'button', class: 'btn btn-primary', id: 'ss-save', onclick: () => {
            const p = {}, s0 = minOf(f.start.value), e0 = minOf(f.end.value);
            if (!D.isValid(f.date.value) || s0 == null || e0 == null || e0 <= s0) { err.textContent = 'Pick a date and an end after the start.'; return; }
            if (f.date.value !== occ.date || s0 !== occ.start_min || e0 !== occ.end_min) Object.assign(p, { new_date: f.date.value, new_start: s0, new_end: e0 });
            if (f.room.value.trim() !== (occ.room || '')) p.room = f.room.value.trim();
            if (f.note.value !== (x.note || '')) p.note = f.note.value;
            if (!Object.keys(p).length) { dlg.close(''); return; }
            act(() => { R.sessionChange(x, p, (p.new_date ? 'Moved ' : 'Edited ') + '"' + occ.title + '" on ' + D.label(x.orig_date || occ.date)); done('Changed "' + occ.title + '" (this session only)'); });
          } }, 'Save')));
      },
    });
  }

  // Block actions on a session (TB.blocks routes here, after "Locked (class). Move anyway?" for a move): both write
  // this session's exception.
  function applyChange(occ, patch) {
    if (Object.keys(patch).length === 1 && patch.status) {
      act(() => R.sessionChange(occ.session, { status: patch.status === 'cancelled' ? 'skipped' : patch.status }, STATUS[patch.status] + ' "' + occ.title + '"'));
      return Promise.resolve(true);
    }
    const to = { new_date: patch.date || occ.date, new_start: patch.start_min != null ? patch.start_min : occ.start_min, new_end: patch.end_min != null ? patch.end_min : occ.end_min };
    act(() => { R.sessionChange(occ.session, to, 'Moved "' + occ.title + '" on ' + D.label(occ.session.orig_date || occ.date)); TB.undo.offer('Moved "' + occ.title + '" (this session only)'); });
    return Promise.resolve(true);
  }
  function remove(occ) {
    act(() => { R.sessionChange(occ.session, { kind: 'cancel' }, 'Cancelled "' + occ.title + '" on ' + D.label(occ.date)); TB.undo.offer('"' + occ.title + '" cancelled on ' + D.label(occ.date)); });
    return Promise.resolve(true);
  }

  // ---------- Day info for the grid: bands, holidays, no-class days, week badge ----------
  // → Map date → { bands: [{ text, kind }], noClass, weekend }, plus .badge for the first date's week.
  function dayInfo(dates) {
    const a = dates[0], b = dates[dates.length - 1];
    const out = new Map(dates.map((d) => [d, { bands: [], noClass: false, weekend: (st.settings.weekend_days || []).includes(D.dow(d)) }]));
    const all = R.termsAll();
    out.terms = all.length > 0;
    out.badge = null;
    if (!all.length) return out;
    const terms = R.termsInRange(a, b);
    const ctxs = new Map(terms.map((t) => [t.id, R.termCtx(t)]));
    for (const p of R.periodsBetween(a, b)) for (const d of dates) if (p.start_date <= d && d <= p.end_date) out.get(d).bands.push({ text: p.title || PERIOD[p.kind], kind: p.kind });
    for (const o of R.overridesBetween(a, b)) out.get(o.date).bands.push({ text: o.title || (o.kind === 'follows' ? D.DOW_LONG[o.follows_weekday] + ' timetable' : 'Closed'), kind: o.kind, id: o.id });
    for (const d of dates) {
      const t = terms.find((tt) => tt.start_date <= d && d <= tt.end_date);
      if (t) out.get(d).noClass = TB.academic.noClasses(t, d, ctxs.get(t.id));
      else if (all.some((tt) => tt.end_date < d) && all.some((tt) => tt.start_date > d)) out.get(d).bands.push({ text: 'Break', kind: 'between' });
    }
    const t0 = terms.find((tt) => tt.instr_start <= b && tt.instr_end >= a);
    const ref = t0 ? (dates.find((d) => d >= t0.instr_start && d <= t0.instr_end) || a) : null;
    out.badge = t0 ? TB.academic.weekLabel(t0, ref, ctxs.get(t0.id)) : null;
    return out;
  }

  // ---------- Day header menu: University closed (day or range), follows another weekday, remove ----------
  function dayMenu(d) {
    const until = h('input', { class: 'input', id: 'dm-until', type: 'date', value: d, min: d });
    const title = h('input', { class: 'input', id: 'dm-title', placeholder: 'University closed', autocomplete: 'off' });
    const wd = h('select', { class: 'select', id: 'dm-follows' }, [6, 0, 1, 2, 3, 4, 5].map((x) => h('option', { value: String(x), selected: x === 1 }, D.DOW_LONG[x])));
    const existing = R.overridesBetween(d, d);
    return modal({
      title: D.label(d, { long: true }),
      build(dlg) {
        const field = (id, label, el) => h('div', { class: 'field' }, h('label', { for: id }, label), el);
        dlg.append(h('div', { class: 'dlg-body stack' },
          existing.length ? h('ul', { class: 'dl-work' }, existing.map((o) => h('li', null, o.title || o.kind, ' ',
            h('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: () => { dlg.close(''); act(() => { R.deleteOverride(o.id); TB.undo.offer('Removed ' + (o.title || o.kind)); }); } }, 'Remove')))) : null,
          h('h3', { class: 'inbox-section-title' }, h('span', null, 'Day off')),
          h('div', { class: 'row' }, field('dm-until', 'Until', until), field('dm-title', 'Reason', title)),
          h('button', { type: 'button', class: 'btn', id: 'dm-close', onclick: () => {
            if (!D.isValid(until.value) || until.value < d) return;
            dlg.close(''); act(() => { R.closeDays(d, until.value, title.value); TB.undo.offer('University closed; classes removed'); });
          } }, 'Cancel classes'),
          h('h3', { class: 'inbox-section-title' }, h('span', null, 'Swap timetable')),
          h('div', { class: 'row row-end' }, field('dm-follows', 'Run the classes of', wd),
            h('button', { type: 'button', class: 'btn', id: 'dm-follow', onclick: () => { dlg.close(''); act(() => { R.followsDay(d, +wd.value); TB.undo.offer(D.label(d) + ' follows ' + D.DOW_LONG[+wd.value]); }); } }, 'Set'))),
        h('div', { class: 'dlg-foot' }, h('span', { class: 'spacer' }), h('button', { type: 'button', class: 'btn', onclick: () => dlg.close('') }, 'Done')));
      },
    });
  }

  TB.semesterUI = { session, applyChange, remove, dayInfo, dayMenu, PERIOD, TYPE };
})();
