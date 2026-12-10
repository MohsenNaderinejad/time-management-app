// Deadlines UI (PROMPTv3 7.9, core): the sidebar panel (Inbox · Deadlines), the deadline dialog, a detail sheet,
// and the calendar pieces (all-day lane chips, timed markers, month chips). Countdowns are computed per render;
// the live 1 Hz ticker comes with step 7.
(function () {
  'use strict';
  const { h, icon, modal } = TB.dom;
  const D = TB.dates;
  const DL = TB.deadlines;
  const TZ = TB.tz;
  const R = TB.repo;
  const st = TB.state;
  const KIND_LABEL = { exam: 'Exam', quiz: 'Quiz', homework: 'Homework', project: 'Project', contest: 'Contest', application: 'Application', bill: 'Bill',
    paperwork: 'Paperwork', renewal: 'Renewal', birthday: 'Birthday', event: 'Event', milestone: 'Milestone', other: 'Other' };
  const GROUPS = [['overdue', 'Overdue'], ['today', 'Today'], ['tomorrow', 'Tomorrow'], ['week', 'This week'], ['later', 'Later']];
  const PRIO = ['', 'Highest', 'High', 'Normal', 'Low'];
  const REM_PRESETS = [10080, 4320, 1440, 360, 120, 60, 30];
  const remLabel = (m) => (m % 1440 === 0 ? m / 1440 + 'd' : m % 60 === 0 ? m / 60 + 'h' : m + 'm');
  let showClosed = false;
  // Dialog templates (7.7, plus homework, meeting and seminar). Steps are children dated relative to the main date
  // (days, time or null = all day); umbrellas are informational so their steps carry the work.
  const T = (title, kind, min, extra) => Object.assign({ title, kind, min }, extra);
  const TEMPLATES = {
    competition: { label: 'Competition', kind: 'contest', min: null, informational: 1, steps: [T('Registration', 'application', 1439, { days: -14 }), T('Submission', 'contest', 1439, { days: -2 }), T('Event day', 'event', null, { days: 0, informational: 1 })] },
    cfp: { label: 'Call for papers', kind: 'milestone', min: 1439, informational: 1, tz: TZ.AOE, steps: [T('Abstract', 'milestone', 1439, { days: -7 }), T('Paper', 'project', 1439, { days: 0 }), T('Camera-ready', 'milestone', 1439, { days: 30 }), T('Conference', 'event', null, { days: 60, informational: 1 })] },
    job: { label: 'Job application', kind: 'application', min: 1439, informational: 1, steps: [T('Application', 'application', 1439, { days: 0 }), T('Interview', 'event', 600, { days: 14, informational: 1 })] },
    homework: { label: 'Homework', kind: 'homework', min: 1439, effort: 180, reminders: [1440, 360] },
    professor: { label: 'Meeting with a professor', kind: 'event', min: 600, informational: 1, reminders: [1440, 60], steps: [T('Send agenda and questions', 'other', 1080, { days: -1 })] },
    seminar: { label: 'Seminar or talk', kind: 'event', min: 840, informational: 1, reminders: [1440, 120], steps: [T('Slides ready', 'project', 1439, { days: -2, effort: 240 }), T('Rehearse the talk', 'other', 1200, { days: -1, effort: 60 })] },
    bill: { label: 'Bill (monthly)', kind: 'bill', min: null, repeat: 'monthday', reminders: [4320, 1440] },
    birthday: { label: 'Birthday (yearly)', kind: 'birthday', min: null, informational: 1, repeat: 'yearly', reminders: [10080, 1440] },
  };
  const isOpenNum = (d) => typeof d.id === 'number';
  // "2/3 steps done": closed / actionable children (not informational, not cancelled).
  function stepsText(d) {
    const kids = R.childrenOf(d.id).filter((c) => !c.informational && c.status !== 'cancelled');
    return kids.length ? kids.filter((c) => !DL.isOpen(c)).length + '/' + kids.length + ' steps done' : '';
  }
  function extendedFrom(d) {
    if (d.status !== 'extended') return '';
    const x = R.extensionsOf(d.id).pop();
    return x ? 'extended from ' + DL.dueText({ due_date: x.old_due_date, due_min: x.old_due_min, tz: x.old_tz }, zone()).split(' · ')[0] : '';
  }
  const repeatText = (d) => { const t = d.series_id && R.getDeadline(d.series_id); const r = t && R.ruleOfDeadline(t); return r ? TB.rrule.toText(r) : ''; };

  const zone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  const weekEnd = (today) => D.addDays(D.startOfWeek(today, st.settings.week_start), 6);

  function act(fn) { try { fn(); } catch (e) { TB.app.fail(e); } }
  function setStatus(d, status) {
    act(() => {
      R.updateDeadline(d.id, { status });
      TB.undo.offer('"' + d.title + '" marked ' + status);
    });
  }
  function showOnCalendar(d) {
    st.setAnchor(DL.localDue(d, zone()).date);
    if (TB.device.isPhone && document.getElementById('app').dataset.sidebar === 'open') TB.inbox.toggle();
  }

  // ---------- Slack for the open deadlines (7.5), one occurrence query for all of them ----------
  const SLACK_LABEL = { on_track: 'On track', at_risk: 'At risk', cant: "Can't make it", covered: 'Covered', no_estimate: 'No estimate' };
  function planHours() {
    const s = st.settings;
    return { lo: s.plan_window_start != null ? s.plan_window_start : s.day_start_hour * 60, hi: s.plan_window_end != null ? s.plan_window_end : s.day_end_hour * 60 };
  }
  // → Map id → slack result (+ days, done, E) for open, non-informational deadlines.
  function slackAll(list, now) {
    const z = zone(), set = st.settings, { lo, hi } = planHours();
    // A project's finish line (10.3): W(D) is the project's work M(p), E = R + S, done = S.
    const proj = new Map();
    for (const d of list) {
      const p = d.is_final && d.project_id && DL.isOpen(d) ? R.getProject(d.project_id) : null;
      if (!p) continue;
      const s = R.projectStats(p, D.today());
      if (s.remaining > 0) proj.set(d.id, { E: s.remaining + s.spent, done: s.spent, pid: p.id });
    }
    const pm = proj.size ? R.projectMaps() : null;
    const eff = (d) => (proj.has(d.id) ? Object.assign({}, d, { effort_min: proj.get(d.id).E }) : d);
    const todo = list.filter((d) => d.id != null && DL.isOpen(d) && !d.informational && eff(d).effort_min).map(eff);
    const wins = new Map(todo.map((d) => [d, DL.planWindow(d, now, z, set)]));
    const ws = [...wins.values()].filter(Boolean);
    const out = new Map();
    if (!todo.length) return out;
    const byDate = new Map();
    if (ws.length) {
      const a = ws.reduce((m, w) => (w.from.date < m ? w.from.date : m), ws[0].from.date);
      const b = D.addDays(a, 179) < ws.reduce((m, w) => (w.to.date > m ? w.to.date : m), ws[0].to.date) ? D.addDays(a, 179) : ws.reduce((m, w) => (w.to.date > m ? w.to.date : m), ws[0].to.date);
      for (const o of st.occurrences(a, b)) { if (!byDate.has(o.date)) byDate.set(o.date, []); byDate.get(o.date).push(o); }
    }
    const taskDl = R.taskDeadlineMap();
    const tdl = (id) => taskDl.get(id);
    for (const d of todo) {
      const w = wins.get(d);
      const days = w ? DL.windowDays(w, lo, hi).map((x) => {
        const os = (byDate.get(x.date) || []).filter((o) => o.status !== 'cancelled');
        const mine = proj.has(d.id) ? (o) => TB.projects.memberOf(o, pm.task, pm.deadline) === proj.get(d.id).pid : (o) => DL.inW(o, d.id, tdl);
        return Object.assign(x, { busy: os.map((o) => [o.start_min, o.end_min]), linked: os.filter((o) => o.status === 'planned' && mine(o)).map((o) => [o.start_min, o.end_min]) });
      }) : [];
      const done = proj.has(d.id) ? proj.get(d.id).done : R.deadlineDoneMin(d.id);
      out.set(d.id, Object.assign(DL.slack(d.effort_min, done, days, set.risk_k), { days, done, E: d.effort_min }));
    }
    return out;
  }
  const startByText = (sb) => (sb === 'late' ? 'Start now: already late' : sb ? 'Start by ' + D.label(sb.date) + ' ' + D.fmtMin(sb.min) : '');
  function slackLine(sl) {
    if (!sl || sl.state === 'no_estimate') return null;
    const pct = Math.round(Math.min(1, sl.done / sl.E) * 100);
    return h('div', { class: 'dl-slack' },
      h('span', { class: 'chip dl-slack-chip', 'data-slack': sl.state }, SLACK_LABEL[sl.state]),
      sl.U ? h('span', null, D.fmtDuration(sl.U) + ' unplanned') : null,
      sl.state !== 'covered' && sl.startBy ? h('span', null, startByText(sl.startBy)) : null,
      h('span', { class: 'dl-progress' },
        h('span', { class: 'dl-effort', 'aria-hidden': 'true' }, h('i', { style: { width: pct + '%' } })),
        h('span', { class: 'num', 'aria-label': D.fmtDuration(sl.done) + ' of ' + D.fmtDuration(sl.E) + ' done' }, D.fmtDuration(sl.done) + ' / ' + D.fmtDuration(sl.E))));
  }

  // ---------- Panel ----------
  let sortBy = 'due';   // 'due' | 'slack' | 'priority'
  let filter = '';      // '' | 'kind:<k>' | 'cat:<id>' | 'hard' | 'soft' | 'unplanned'
  // Compact row (redesign 2026-12): one line + a quiet meta line, ONE status pill. Tap to expand details and
  // actions inline; Details opens the full sheet. Slack only shows when it adds news (at risk / can't make it).
  const expanded = new Set();
  const store = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (_) { /* private mode */ } };
  const recall = (k, v) => { try { return JSON.parse(localStorage.getItem(k)) || v; } catch (_) { return v; } };
  const folded = new Set(recall('tb.dl.folded', []));
  let overdueAll = false;
  const OVERDUE_PEEK = 3;
  // "Fri 11 Dec 23:59" in your zone; "Sun 13 Dec 23:59 AoE" when the deadline keeps another zone (yours shows expanded).
  // Meta line time: "23:59" in your zone, "All day", or "23:59 AoE · 02:29 yours" when the deadline keeps another zone.
  const dueShort = (d) => {
    if (d.due_min == null) return 'All day';
    const p = DL.dueText(d, zone()).split(' · ');
    return p.length > 1 && /^\d\d:\d\d$/.test(p[1].trim()) ? p[1] : DL.dueText(d, zone()).replace(/^\S+ \S+ \S+ /, '');
  };
  // Calendar-page tile with the local due day: "TUE / 1", tinted by how close it is (like an event card's date).
  function dateTile(d) {
    const ld = DL.localDue(d, zone()).date;
    const parts = D.label(ld).split(' ');
    return h('span', { class: 'dl-date', 'aria-hidden': 'true', title: D.label(ld, { year: true }) }, h('small', null, parts[0]), h('b', { class: 'num' }, parts[1]), h('small', null, parts[2] || ''));
  }
  function rowEl(d, now, sl) {
    const t = DL.shownTier(DL.tier(d, now), sl);
    const c = st.cat(d.category_id);
    const course = d.course_id && TB.sqlite.get('SELECT title FROM courses WHERE id = ?', [d.course_id]);
    const open = DL.isOpen(d);
    const key = String(d.id);
    const isX = expanded.has(key);
    const late = t === 'overdue';
    const news = open && !late && sl && (sl.state === 'at_risk' || sl.state === 'cant');
    const btn = (label, ic, run, cls) => h('button', { type: 'button', class: 'btn btn-sm' + (cls ? ' ' + cls : ' btn-ghost'), 'aria-label': label + ': ' + d.title, title: label, onclick: run }, ic ? icon(ic, 14) : null, label);
    const toggle = () => { if (isX) expanded.delete(key); else expanded.add(key); TB.inbox.render(); };
    return h('li', { class: 'deadline' + (isX ? ' is-open' : ''), 'data-deadline-id': key, 'data-tier': t, 'data-prio': String(d.priority), style: { '--cat': c ? c.color : null } },
      h('button', { type: 'button', class: 'deadline-main dl-row', 'aria-expanded': String(isX), onclick: toggle },
        dateTile(d),
        h('span', { class: 'dl-text' },
          h('span', { class: 'deadline-title' }, d.priority === 1 && open ? h('span', { class: 'dl-prio', role: 'img', 'aria-label': 'Highest priority', title: 'Highest priority' }, icon('flag', 13)) : null, d.title),
          h('span', { class: 'deadline-meta' },
            h('span', { class: 'num' }, dueShort(d)),
            h('span', null, c ? h('i', { class: 'cat-dot', 'aria-hidden': 'true' }) : null, [course ? course.title : c ? c.name : null, KIND_LABEL[d.kind]].filter(Boolean).join(' · ')),
            d.series_id ? h('span', { class: 'dl-repeat', title: repeatText(d) }, icon('repeat', 12), repeatText(d)) : null,
            stepsText(d) ? h('span', { class: 'dl-steps' }, stepsText(d)) : null,
            extendedFrom(d) ? h('span', { class: 'dl-extended' }, extendedFrom(d)) : null,
            news ? h('span', { class: 'dl-news', 'data-slack': sl.state }, SLACK_LABEL[sl.state] + (sl.U ? ' · ' + D.fmtDuration(sl.U) + ' to plan' : '')) : null)),
        h('span', { class: 'chip dl-chip num', 'data-tier': t, 'data-time-tier': DL.tier(d, now), 'data-countdown': key, 'data-countdown-mode': 'short', title: DL.chip(d, now, zone()) }, DL.chipShort(d, now, zone())),
        h('span', { class: 'dl-caret', 'aria-hidden': 'true' }, icon('down', 16))),
      isX ? h('div', { class: 'dl-expand' },
        h('p', { class: 'dl-due' }, open ? [h('span', { class: 'dl-live num', 'data-countdown': key, 'data-countdown-mode': 'full' }, ''), late ? '' : ' left'] : null,
          d.informational ? ' · for information' : d.hardness === 'soft' ? ' · soft deadline' : '',
          d.tz !== zone() && d.due_min != null ? ' · ' + DL.dueText(d, zone()) : ''),
        open && !late ? slackLine(sl) : null,
        h('div', { class: 'deadline-actions' },
          late ? [btn('Submitted late', 'check', () => setStatus(d, 'submitted'), 'btn-primary'), btn('Mark missed', null, () => setStatus(d, 'missed'))]
            : open ? btn('Mark done', 'check', () => setStatus(d, 'done'), 'btn-primary') : btn('Reopen', null, () => setStatus(d, 'open')),
          open && sl && sl.U ? btn('Plan', null, () => plan(d)) : null,
          open && !d.informational ? btn('Extend…', null, () => extendDialog(d)) : null,
          btn('Edit', 'edit', () => openDialog(d)),
          btn('Details', 'right', () => detail(d)),
          btn('Show on calendar', 'calendar', () => showOnCalendar(d)))) : null);
  }
  // One Undo for a whole group ("everything overdue was handed in late").
  function bulk(list, status, label) {
    act(() => {
      R.group({ kind: 'edit', label: label + ' (' + list.length + ')' }, () => { for (const d of list) R.updateDeadline(d.id, { status }); });
      TB.undo.offer(label + ': ' + list.length);
    });
  }
  function groupEl(k, label, list, now, slacks) {
    const isFold = folded.has(k);
    const fold = () => { if (isFold) folded.delete(k); else folded.add(k); store('tb.dl.folded', [...folded]); TB.inbox.render(); };
    const peek = k === 'overdue' && !overdueAll && list.length > OVERDUE_PEEK + 1;
    const shown = peek ? list.slice(0, OVERDUE_PEEK) : list;
    return h('section', { class: 'dl-group', 'data-group': k, 'aria-label': label },
      h('div', { class: 'dl-group-head' + (k === 'overdue' ? ' is-overdue' : '') },
        h('button', { type: 'button', class: 'dl-group-toggle', 'aria-expanded': String(!isFold), onclick: fold },
          icon(isFold ? 'right' : 'down', 14), h('span', null, label), h('span', { class: 'dl-count num' }, String(list.length))),
        k === 'overdue' && list.length > 1 ? h('details', { class: 'dmenu dl-bulk' },
          h('summary', { class: 'btn btn-ghost btn-sm', 'aria-label': 'Actions for all overdue' }, icon('more', 14)),
          h('div', { class: 'menu-pop', role: 'menu' },
            h('button', { type: 'button', class: 'btn btn-ghost btn-sm', role: 'menuitem', id: 'dl-bulk-submitted', onclick: () => bulk(list.filter((d) => !d.informational), 'submitted', 'Marked handed in late') }, 'Mark all handed in late'),
            h('button', { type: 'button', class: 'btn btn-ghost btn-sm', role: 'menuitem', id: 'dl-bulk-missed', onclick: () => bulk(list.filter((d) => !d.informational), 'missed', 'Marked missed') }, 'Mark all missed'))) : null),
      isFold ? null : h('ul', { class: 'dl-list' }, shown.map((d) => rowEl(d, now, slacks.get(d.id)))),
      !isFold && peek ? h('button', { type: 'button', class: 'btn btn-ghost btn-sm dl-more', id: 'dl-more-overdue', onclick: () => { overdueAll = true; TB.inbox.render(); } }, 'Show ' + (list.length - OVERDUE_PEEK) + ' more') : null);
  }

  function filterSelect(all) {
    const kinds = [...new Set(all.map((d) => d.kind))];
    const cats = [...new Set(all.map((d) => d.category_id).filter((x) => x != null))].map((id) => st.cat(id)).filter(Boolean);
    const sel = h('select', { class: 'select select-sm', id: 'dl-filter', 'aria-label': 'Filter deadlines' },
      h('option', { value: '' }, 'All'),
      h('optgroup', { label: 'Kind' }, kinds.map((k) => h('option', { value: 'kind:' + k }, KIND_LABEL[k]))),
      cats.length ? h('optgroup', { label: 'Category' }, cats.map((c) => h('option', { value: 'cat:' + c.id }, c.name))) : null,
      h('optgroup', { label: 'Type' }, h('option', { value: 'hard' }, 'Hard'), h('option', { value: 'soft' }, 'Soft')),
      h('optgroup', { label: 'Work' }, h('option', { value: 'unplanned' }, 'No planned work')));
    sel.value = [...sel.querySelectorAll('option')].some((o) => o.value === filter) ? filter : '';
    sel.addEventListener('change', () => { filter = sel.value; TB.inbox.render(); });
    return sel;
  }
  function keep(d, sl) {
    if (!filter) return true;
    if (filter.startsWith('kind:')) return d.kind === filter.slice(5);
    if (filter.startsWith('cat:')) return d.category_id === +filter.slice(4);
    if (filter === 'hard' || filter === 'soft') return d.hardness === filter && !d.informational;
    return !d.informational && (!sl || sl.P === 0); // no planned work
  }

  function panel() {
    const now = Date.now();
    const z = zone(), today = TZ.wallOf(now, z).date, we = weekEnd(today);
    const all = R.listDeadlines();
    const slacks = slackAll(all, now);
    const by = new Map([...GROUPS.map(([k]) => [k, []]), ['closed', []]]);
    for (const d of all) if (keep(d, slacks.get(d.id))) by.get(DL.group(d, now, z, we)).push(d);
    const order = {
      due: (a, b) => a.due_ts - b.due_ts,
      slack: (a, b) => ((slacks.get(a.id) || {}).S ?? Infinity) - ((slacks.get(b.id) || {}).S ?? Infinity) || a.due_ts - b.due_ts,
      priority: (a, b) => a.priority - b.priority || a.due_ts - b.due_ts,
    }[sortBy] || ((a, b) => a.due_ts - b.due_ts);
    for (const [k, list] of by) if (k !== 'closed') list.sort(order);
    const closed = by.get('closed').sort((a, b) => b.due_ts - a.due_ts);
    const shown = [...by.values()].reduce((n, l) => n + l.length, 0) - closed.length;
    TB.bus.emit('deadlines:rendered');
    // Group by project (10.4): one section per project, open deadlines by due time, then those without one.
    const projGroups = () => {
      const open = [...by.entries()].filter(([k]) => k !== 'closed').flatMap(([, l]) => l).sort((a, b) => a.due_ts - b.due_ts);
      const ps = R.listProjects().filter((p) => open.some((d) => d.project_id === p.id));
      return ps.map((p) => [p.title, open.filter((d) => d.project_id === p.id)]).concat([['No project', open.filter((d) => !d.project_id)]]).filter(([, l]) => l.length)
        .map(([label, l]) => groupEl('proj:' + label, label, l, now, slacks));
    };
    const sections = sortBy === 'project' ? projGroups() : GROUPS.filter(([k]) => by.get(k).length).map(([k, label]) => groupEl(k, label, by.get(k), now, slacks));
    const sortSel = h('select', { class: 'select select-sm', id: 'dl-sort', 'aria-label': 'Sort deadlines' },
      [['due', 'By due time'], ['slack', 'Least slack first'], ['priority', 'By priority'], ['project', 'By project']].map(([v, l]) => h('option', { value: v, selected: v === sortBy }, l)));
    sortSel.addEventListener('change', () => { sortBy = sortSel.value; TB.inbox.render(); });
    const fsel = all.length ? filterSelect(all) : null;
    const active = [sortBy !== 'due' ? sortSel.selectedOptions[0].textContent : null, filter && fsel ? fsel.selectedOptions[0].textContent : null].filter(Boolean);
    return [
      h('div', { class: 'dl-toolbar' },
        h('button', { type: 'button', class: 'btn btn-primary btn-sm', id: 'dl-new', onclick: () => openDialog(null) }, icon('plus', 14), 'New deadline'),
        h('span', { class: 'spacer' }),
        h('details', { class: 'dmenu dl-menu' },
          h('summary', { class: 'btn btn-ghost btn-sm', 'aria-label': 'View, import and export', title: 'Sort, filter, import, export' }, icon('more', 16)),
          h('div', { class: 'menu-pop menu-pop-wide', role: 'menu' },
            h('label', { class: 'menu-label', for: 'dl-sort' }, 'Sort'), sortSel,
            fsel ? [h('label', { class: 'menu-label', for: 'dl-filter' }, 'Show'), fsel] : null,
            h('hr'),
            all.length ? h('button', { type: 'button', class: 'btn btn-ghost btn-sm', role: 'menuitem', id: 'dl-export', onclick: exportDialog }, icon('download', 14), 'Export to calendar…') : null,
            h('button', { type: 'button', class: 'btn btn-ghost btn-sm', role: 'menuitem', id: 'dl-import', onclick: () => importDialog('deadlines') }, icon('upload', 14), 'Import a calendar file…')))),
      active.length ? h('div', { class: 'dl-active' }, h('span', { class: 'muted' }, 'Showing: '), active.join(' · '), ' ',
        h('button', { type: 'button', class: 'btn btn-ghost btn-sm', id: 'dl-reset-view', onclick: () => { sortBy = 'due'; filter = ''; TB.inbox.render(); } }, 'Reset')) : null,
      shown ? sections : h('p', { class: 'empty' }, filter ? 'Nothing matches this filter.' : 'Nothing due. Try typing "HW3 {sun 23:59} ~4h" in quick-add.'),
      closed.length ? h('section', { class: 'dl-group', 'data-group': 'closed' }, h('div', { class: 'dl-group-head' },
        h('button', { type: 'button', class: 'dl-group-toggle', 'aria-expanded': String(showClosed), onclick: () => { showClosed = !showClosed; TB.inbox.render(); } },
          icon(showClosed ? 'down' : 'right', 14), h('span', null, 'Closed'), h('span', { class: 'dl-count num' }, String(closed.length)))),
        showClosed ? h('ul', { class: 'dl-list' }, closed.map((d) => rowEl(d, now, null))) : null) : null,
    ];
  }
  const openCount = () => R.listDeadlines().filter(DL.isOpen).length;

  // ---------- Detail (tap a marker or a row) ----------
  function detail(d) {
    d = R.getDeadline(d.id);
    if (!d) return;
    const now = Date.now(), sl = slackAll([d], now).get(d.id), t = DL.shownTier(DL.tier(d, now), sl), x = DL.split(DL.instant(d) - now);
    const buf = DL.bufferMin(d, st.settings);
    const work = isOpenNum(d) ? R.blocksForDeadline(d.id) : [];
    const exts = R.extensionsOf(d.id), kids = R.childrenOf(d.id);
    return modal({
      title: d.title,
      build(dlg) {
        dlg.append(h('div', { class: 'dlg-body stack' },
          h('p', { class: 'dl-countdown num', 'data-tier': t, 'data-time-tier': DL.tier(d, now), 'data-countdown': String(d.id), 'data-countdown-mode': 'full', role: 'timer', 'aria-live': 'off' }, !DL.isOpen(d) ? DL.chip(d, now, zone()) : (x.overdue && !d.informational ? 'Overdue by ' : x.overdue ? 'Passed ' : '') + DL.full(DL.instant(d) - now)),
          h('p', null, DL.dueText(d, zone())),
          h('p', { class: 'field-hint' }, [KIND_LABEL[d.kind], d.informational ? 'informational' : d.hardness, PRIO[d.priority] + ' priority', d.effort_min ? '~' + D.fmtDuration(d.effort_min) : '',
            buf ? D.fmtDuration(buf) + ' buffer' : '', d.start_by ? 'start ' + D.label(d.start_by) : ''].filter(Boolean).join(' · ')),
          DL.isOpen(d) ? slackLine(sl) : null,
          d.series_id ? h('p', { class: 'field-hint' }, icon('repeat', 12), ' ' + repeatText(d)) : null,
          exts.length ? h('div', null, h('h3', { class: 'inbox-section-title' }, h('span', null, 'Extensions · ' + exts.length)),
            h('ul', { class: 'dl-work', id: 'dl-ext-history' }, exts.map((x) => h('li', null,
              h('span', { class: 'num' }, DL.dueText({ due_date: x.old_due_date, due_min: x.old_due_min, tz: x.old_tz }, zone()).split(' · ')[0] + ' → ' + DL.dueText({ due_date: x.new_due_date, due_min: x.new_due_min, tz: x.new_tz }, zone()).split(' · ')[0]),
              x.reason ? ' · ' + x.reason : '')))) : null,
          kids.length ? h('div', null, h('h3', { class: 'inbox-section-title' }, h('span', null, 'Steps · ' + (stepsText(d) || kids.length))),
            h('ul', { class: 'dl-work' }, kids.map((k) => h('li', { 'data-status': DL.isOpen(k) ? 'planned' : 'done' },
              h('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: () => { dlg.close(''); detail(k); } }, k.title),
              h('span', { class: 'num' }, ' ' + DL.dueText(k, zone()).split(' · ')[0] + (DL.isOpen(k) ? '' : ' · ' + k.status)))))) : null,
          work.length ? h('div', null, h('h3', { class: 'inbox-section-title' }, h('span', null, 'Linked work · ' + work.length)),
            h('ul', { class: 'dl-work' }, work.map((b) => h('li', { 'data-status': b.status }, h('span', { class: 'num' }, D.label(b.date) + ' ' + D.fmtMin(b.start_min) + '–' + D.fmtMin(b.end_min)), ' ', b.title, b.status !== 'planned' ? ' · ' + b.status : '')))) : null,
          d.location ? h('p', null, d.location) : null,
          d.url ? h('p', null, h('a', { href: d.url, target: '_blank', rel: 'noopener' }, d.url)) : null,
          d.notes ? h('p', { class: 'dl-notes' }, d.notes) : null),
        h('div', { class: 'dlg-foot' },
          DL.isOpen(d) && sl && sl.U ? h('button', { type: 'button', class: 'btn', onclick: () => { dlg.close(''); plan(d); } }, 'Plan ' + D.fmtDuration(sl.U)) : null,
          DL.isOpen(d) && !d.informational ? h('button', { type: 'button', class: 'btn', id: 'dl-extend', onclick: () => { dlg.close(''); extendDialog(d); } }, 'Extend…') : null,
          h('span', { class: 'spacer' }),
          h('button', { type: 'button', class: 'btn', onclick: () => { dlg.close(''); openDialog(d); } }, 'Edit'),
          DL.isOpen(d) ? h('button', { type: 'button', class: 'btn btn-primary', autofocus: true, onclick: () => { dlg.close(''); setStatus(d, 'done'); } }, 'Mark done')
            : h('button', { type: 'button', class: 'btn btn-primary', autofocus: true, onclick: () => dlg.close('') }, 'Close')));
        TB.bus.emit('deadlines:rendered');
      },
    });
  }

  // ---------- Plan backwards (7.6): ghost blocks, nothing is placed without a tap ----------
  let planning = null; // { d, ghosts: [{key, date, start_min, end_min}], short }
  function plan(d) {
    if (!isOpenNum(d)) { try { d = { id: R.materialize(d.id) }; } catch (e) { TB.app.fail(e); return; } }
    d = R.getDeadline(d.id);
    const sl = slackAll([d], Date.now()).get(d.id);
    if (!sl || !sl.U) { TB.toast.show('Nothing to plan: the work is already planned.'); return; }
    const s = st.settings;
    const res = DL.planChunks(sl.days, sl.U, { chunkMin: s.plan_chunk_min, chunkMax: s.plan_chunk_max, slot: s.slot_min, strategy: s.plan_strategy });
    if (!res.blocks.length) { TB.toast.show({ text: "Can't fit " + D.fmtDuration(sl.U) + ' before the deadline. Free some time or extend the planning hours in Settings.', ms: 8000 }); return; }
    planning = { d, ghosts: res.blocks.map((b, i) => Object.assign({ key: 'g' + i }, b)), short: res.short };
    if (TB.device.isPhone && document.getElementById('app').dataset.sidebar === 'open') TB.inbox.toggle();
    if (!st.dates().includes(planning.ghosts[0].date)) st.setAnchor(planning.ghosts[0].date); else TB.bus.emit('view:changed');
    drawBar();
  }
  function accept(keys) {
    if (!planning) return;
    const take = planning.ghosts.filter((g) => keys.includes(g.key));
    if (!take.length) return;
    try { R.planBlocks(planning.d, take); } catch (e) { TB.app.fail(e); return; }
    planning.ghosts = planning.ghosts.filter((g) => !keys.includes(g.key));
    TB.undo.offer('Planned ' + take.length + (take.length === 1 ? ' block' : ' blocks') + ' for "' + planning.d.title + '"');
    if (!planning.ghosts.length) dismiss(); else drawBar();
  }
  function dismiss(keys) {
    if (!planning) return;
    planning.ghosts = keys ? planning.ghosts.filter((g) => !keys.includes(g.key)) : [];
    if (!planning.ghosts.length) planning = null;
    drawBar();
    TB.bus.emit('view:changed');
  }
  function drawBar() {
    let bar = document.getElementById('plan-bar');
    if (!planning) { if (bar) bar.remove(); return; }
    const total = planning.ghosts.reduce((n, g) => n + g.end_min - g.start_min, 0);
    const content = [
      h('div', { class: 'plan-bar-text' }, h('strong', null, 'Plan for ' + planning.d.title), ' · ' + planning.ghosts.length + (planning.ghosts.length === 1 ? ' block · ' : ' blocks · ') + D.fmtDuration(total),
        planning.short ? h('span', { class: 'plan-short' }, " · Can't fit " + D.fmtDuration(planning.short) + ' before the deadline') : null),
      h('div', { class: 'btn-row' },
        h('button', { type: 'button', class: 'btn btn-sm', id: 'plan-review', onclick: review }, 'Review'),
        h('button', { type: 'button', class: 'btn btn-sm', id: 'plan-dismiss', onclick: () => dismiss() }, 'Dismiss'),
        h('button', { type: 'button', class: 'btn btn-primary btn-sm', id: 'plan-accept', onclick: () => accept(planning.ghosts.map((g) => g.key)) }, 'Accept all')),
    ];
    if (!bar) { bar = h('div', { class: 'plan-bar', id: 'plan-bar', role: 'region', 'aria-label': 'Proposed blocks' }); document.body.append(bar); }
    bar.replaceChildren(...content);
  }
  // Checklist of the proposals (the phone's way to accept; also on desktop).
  function review() {
    if (!planning) return;
    const boxes = planning.ghosts.map((g) => ({ g, box: h('input', { type: 'checkbox', checked: true, id: 'pg-' + g.key }) }));
    return modal({
      title: 'Proposed blocks for ' + planning.d.title,
      build(dlg) {
        dlg.append(h('div', { class: 'dlg-body stack' },
          h('ul', { class: 'plan-list' }, boxes.map(({ g, box }) => h('li', null,
            h('label', { class: 'radio-row', for: 'pg-' + g.key }, box, h('span', { class: 'num' }, D.label(g.date) + ' · ' + D.fmtMin(g.start_min) + '–' + D.fmtMin(g.end_min) + ' · ' + D.fmtDuration(g.end_min - g.start_min))),
            h('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: () => { dlg.close(''); st.setAnchor(g.date); } }, 'Show on calendar')))),
          planning.short ? h('p', { class: 'field-hint' }, "Can't fit " + D.fmtDuration(planning.short) + ' before the deadline.') : null),
        h('div', { class: 'dlg-foot' }, h('span', { class: 'spacer' }),
          h('button', { type: 'button', class: 'btn', onclick: () => { dlg.close(''); dismiss(); } }, 'Dismiss all'),
          h('button', { type: 'button', class: 'btn btn-primary', id: 'plan-accept-selected', onclick: () => { dlg.close(''); accept(boxes.filter((x) => x.box.checked).map((x) => x.g.key)); } }, 'Accept selected')));
      },
    });
  }
  // Grid: dashed ghosts in their day columns; a click asks Accept / Dismiss for that one.
  function ghostEls(date, g0) {
    if (!planning) return [];
    return planning.ghosts.filter((g) => g.date === date && g.end_min > g0.dayStart && g.start_min < g0.dayEnd).map((g) => h('button', {
      type: 'button', class: 'plan-ghost', 'data-ghost': g.key, 'aria-label': 'Proposed block for ' + planning.d.title + ', ' + D.fmtMin(g.start_min) + ' to ' + D.fmtMin(g.end_min) + '. Accept or dismiss.',
      style: { top: (Math.max(g.start_min, g0.dayStart) - g0.dayStart) * g0.ppm + 'px', height: Math.max((Math.min(g.end_min, g0.dayEnd) - Math.max(g.start_min, g0.dayStart)) * g0.ppm - 1, 10) + 'px' },
      onpointerdown: (e) => e.stopPropagation(),
      onclick: async () => {
        const v = await TB.dom.choose({ title: 'Proposed block', text: planning.d.title + ' · ' + D.label(g.date) + ' ' + D.fmtMin(g.start_min) + '–' + D.fmtMin(g.end_min),
          buttons: [{ label: 'Dismiss', value: 'dismiss' }, { label: 'Accept', value: 'accept', kind: 'primary' }] });
        if (v === 'accept') accept([g.key]); else if (v === 'dismiss') dismiss([g.key]);
      },
    }, h('span', { class: 'block-title' }, h('span', null, planning.d.title)), h('span', { class: 'block-time' }, D.fmtMin(g.start_min) + '–' + D.fmtMin(g.end_min))));
  }

  // Options for "Deadline" pickers in the block and task dialogs: open deadlines, plus the current one.
  function deadlineOptions(cur) {
    const list = R.listDeadlines().filter((d) => DL.isOpen(d) || d.id === cur);
    return [h('option', { value: '' }, 'No deadline')].concat(list.map((d) => h('option', { value: String(d.id), selected: d.id === cur }, d.title + ' · ' + D.label(DL.localDue(d, zone()).date))));
  }

  // ---------- Export to calendar (7.10) ----------
  // The only way reminders reach a closed app: the phone calendar rings the VALARMs.
  function exportDialog() {
    const fmt = h('select', { class: 'select', id: 'ics-format' },
      h('option', { value: 'event' }, 'Events (alarms work on most phones)'), h('option', { value: 'todo' }, 'To-dos (VTODO; support varies)'));
    return modal({
      title: 'Export to calendar',
      build(dlg) {
        dlg.append(h('div', { class: 'dlg-body stack' },
          h('p', null, 'Your open deadlines, with reminders, for your phone\'s calendar.'),
          h('p', { class: 'field-hint' }, 'Export again after changes.'),
          h('div', { class: 'field' }, h('label', { for: 'ics-format' }, 'Format'), fmt)),
        h('div', { class: 'dlg-foot' }, h('span', { class: 'spacer' }),
          h('button', { type: 'button', class: 'btn', onclick: () => dlg.close('') }, 'Cancel'),
          h('button', { type: 'button', class: 'btn btn-primary', id: 'ics-go', onclick: () => { dlg.close(''); exportIcs(fmt.value === 'todo').catch(TB.app.fail); } }, 'Export')));
      },
    });
  }
  // ---------- Import a calendar file (7.10, P2) ----------
  // The file is untrusted: parsed into plain values and shown with text nodes only (h() never sets HTML).
  const MAX_BYTES = 5 * 1024 * 1024, MAX_ITEMS = 5000;
  function importDialog(target) {
    let parsed = null;
    const file = h('input', { type: 'file', id: 'ics-file', accept: '.ics,text/calendar', class: 'input' });
    const radios = ['holidays', 'deadlines'].map((v) => h('input', { type: 'radio', name: 'ics-target', id: 'ics-target-' + v, value: v, checked: v === target }));
    const preview = h('div', { class: 'stack ics-preview', id: 'ics-preview', 'aria-live': 'polite' });
    const err = h('p', { class: 'field-error', role: 'alert' });
    const go = h('button', { type: 'button', class: 'btn btn-primary', id: 'ics-import', disabled: true }, 'Import');
    const pick = () => radios.find((r) => r.checked).value;
    function draw() {
      go.disabled = true;
      if (!parsed) return preview.replaceChildren();
      const plan = R.icsPlan(parsed.items, pick());
      const skip = parsed.skipped.concat(plan.skip);
      const line = (x) => pick() === 'holidays' ? D.label(x.date, { year: true }) + ' · ' + x.title
        : D.label(x.start.date, { year: true }) + (x.start.min != null ? ' ' + D.fmtMin(x.start.min) + (x.start.tz !== zone() ? ' (' + x.start.tz + ')' : '') : '') + ' · ' + x.summary + (x.rrule ? ' · repeats' : '');
      preview.replaceChildren(
        h('p', null, h('strong', null, plan.add.length ? 'Will add ' + plan.add.length + (pick() === 'holidays' ? ' holiday' : ' deadline') + (plan.add.length === 1 ? '' : 's') : 'Nothing to add'), skip.length ? ' · ' + skip.length + ' skipped' : ''),
        plan.add.length ? h('ul', { class: 'dl-work ics-list' }, ...plan.add.slice(0, 100).map((x) => h('li', null, line(x))), plan.add.length > 100 ? h('li', { class: 'muted' }, '… and ' + (plan.add.length - 100) + ' more') : null) : null,
        skip.length ? h('details', null, h('summary', null, 'Skipped (' + skip.length + ')'),
          h('ul', { class: 'dl-work ics-list' }, ...skip.slice(0, 100).map((x) => h('li', null, x.summary + ' — ' + x.reason)))) : null);
      go.disabled = !plan.add.length;
    }
    file.addEventListener('change', async () => {
      parsed = null; err.textContent = '';
      const f = file.files[0];
      if (f) {
        if (f.size > MAX_BYTES) err.textContent = 'That file is over 5 MB; export a shorter range.';
        else {
          parsed = TB.ics.parse(await f.text(), zone());
          if (!parsed.items.length && !parsed.skipped.length) err.textContent = 'No events or to-dos found in that file.';
          if (parsed.items.length > MAX_ITEMS) { parsed.skipped.push({ summary: (parsed.items.length - MAX_ITEMS) + ' more', reason: 'over ' + MAX_ITEMS + ' items' }); parsed.items.length = MAX_ITEMS; }
        }
      }
      draw();
    });
    for (const r of radios) r.addEventListener('change', draw);
    return modal({
      title: 'Import a calendar file',
      build(dlg) {
        go.addEventListener('click', () => {
          try {
            const n = R.importIcs(parsed.items, pick());
            dlg.close('ok');
            TB.undo.offer('Imported ' + n + (pick() === 'holidays' ? ' holiday' : ' deadline') + (n === 1 ? '' : 's'));
          } catch (e) { err.textContent = e.message; }
        });
        dlg.append(h('div', { class: 'dlg-body stack' },
          h('p', { class: 'field-hint' }, 'Pick an .ics file (a university calendar, a holiday list, a conference\'s dates). Nothing changes until you press Import; one Undo removes it all.'),
          h('div', { class: 'field' }, h('label', { for: 'ics-file' }, 'File'), file),
          h('fieldset', { class: 'ics-target' }, h('legend', null, 'Add as'),
            h('label', { class: 'check', for: 'ics-target-holidays' }, radios[0], h('span', null, 'Holidays', h('span', { class: 'field-hint' }, ' · whole days; classes and skip-holiday repeats stop on them'))),
            h('label', { class: 'check', for: 'ics-target-deadlines' }, radios[1], h('span', null, 'Deadlines', h('span', { class: 'field-hint' }, ' · each event or to-do; repeats stay repeats')))),
          preview, err),
        h('div', { class: 'dlg-foot' }, h('span', { class: 'spacer' }), h('button', { type: 'button', class: 'btn', onclick: () => dlg.close('') }, 'Cancel'), go));
      },
    });
  }

  // Open deadlines due in the next 12 months (overdue open ones too: they still need doing).
  function icsText(vtodo, now) {
    const until = now + 366 * 864e5;
    const byId = new Map();
    for (const d of R.listDeadlines().concat(R.deadlinesInRange(D.today(), D.addDays(D.today(), 366))))
      if (DL.isOpen(d) && (d.due_ts || DL.instant(d)) <= until ) byId.set(String(d.id), d);
    const items = [...byId.values()].sort((a, b) => a.due_ts - b.due_ts);
    return TB.ics.exportDeadlines(items, { now, zone: zone(), vtodo, reminderHour: st.settings.reminder_hour });
  }
  async function exportIcs(vtodo) {
    const name = 'timebox-deadlines-' + D.today() + '.ics';
    const text = icsText(vtodo, Date.now());
    const file = typeof File === 'function' ? new File([text], name, { type: 'text/calendar' }) : null;
    if (file && navigator.canShare && navigator.canShare({ files: [file] })) {
      try { await navigator.share({ files: [file], title: 'Timebox deadlines' }); return; } catch (e) { if (e.name === 'AbortError') return; }
    }
    TB.storage.download(text, name, 'text/calendar');
  }

  // ---------- Phone: Today card (overdue + next 3, live) ----------
  function todayCard() {
    const now = Date.now();
    const list = R.listDeadlines().filter((d) => DL.isOpen(d) && !(d.informational && DL.instant(d) <= now));
    const overdue = list.filter((d) => DL.instant(d) <= now);
    const next = list.filter((d) => DL.instant(d) > now && DL.instant(d) - now < 7 * 864e5).slice(0, 3);
    if (!overdue.length && !next.length) return null;
    return h('section', { class: 'dl-today', 'aria-label': 'Deadlines' },
      overdue.concat(next).map((d) => h('button', { type: 'button', class: 'dl-today-row', 'data-tier': DL.tier(d, now), onclick: () => detail(d) },
        icon('flag', 12), h('span', { class: 'dl-today-title' }, d.title),
        h('span', { class: 'num', 'data-countdown': String(d.id), 'data-countdown-mode': 'chip', 'data-tier': DL.tier(d, now) }, DL.chip(d, now, zone())))));
  }

  // ---------- Dialog ----------
  function zoneOptions(cur) {
    const list = [['Asia/Tehran', 'Tehran'], [TZ.AOE, 'AoE (Anywhere on Earth, UTC−12)'], ['UTC', 'UTC']];
    const dev = zone();
    if (!list.some(([v]) => v === dev)) list.push([dev, TZ.label(dev) + ' (this device)']);
    for (const v of ['Europe/London', 'Europe/Berlin', 'America/New_York', 'America/Los_Angeles', 'Asia/Tokyo'])
      if (!list.some(([x]) => x === v)) list.push([v, TZ.label(v)]);
    if (cur && !list.some(([v]) => v === cur)) list.push([cur, cur]);
    list.push(['other', 'Other…']);
    return list;
  }

  // ---------- Extend… (7.7) ----------
  function extendDialog(d) {
    d = R.getDeadline(d.id);
    const z = zone(), base = D.addDays(d.due_date < D.today() ? D.today() : d.due_date, 1);
    const f = {
      date: h('input', { class: 'input', id: 'ext-date', type: 'date', value: base }),
      time: h('input', { class: 'input', id: 'ext-time', type: 'time', step: '60', value: d.due_min == null ? '' : D.fmtMin(d.due_min) }),
      tz: h('select', { class: 'select', id: 'ext-tz' }, zoneOptions(d.tz).filter(([v]) => v !== 'other').map(([val, label]) => h('option', { value: val, selected: val === d.tz }, label))),
      reason: h('input', { class: 'input', id: 'ext-reason', maxlength: '200', placeholder: 'e.g. the professor moved it', autocomplete: 'off' }),
    };
    const err = h('p', { class: 'field-error', role: 'alert', id: 'ext-error' });
    return modal({
      title: 'Extend ' + d.title,
      build(dlg) {
        const field = (id, label, el) => h('div', { class: 'field' }, h('label', { for: id }, label), el);
        const form = h('form', { class: 'dlg-body stack', id: 'ext-form', novalidate: true },
          h('p', { class: 'field-hint' }, 'Now due ' + DL.dueText(d, z)),
          h('div', { class: 'row' }, field('ext-date', 'New date', f.date), field('ext-time', 'Time', f.time)),
          field('ext-tz', 'Time zone', f.tz), field('ext-reason', 'Reason (optional)', f.reason), err);
        form.addEventListener('submit', (e) => {
          e.preventDefault();
          const m = /^(\d{2}):(\d{2})$/.exec(f.time.value);
          try {
            R.extendDeadline(d.id, { due_date: f.date.value, due_min: m ? +m[1] * 60 + +m[2] : null, tz: f.tz.value, reason: f.reason.value });
            dlg.close('ok');
            TB.undo.offer('"' + d.title + '" extended');
          } catch (ex) { err.textContent = ex.message; }
        });
        dlg.append(form, h('div', { class: 'dlg-foot' }, h('span', { class: 'spacer' }),
          h('button', { type: 'button', class: 'btn', onclick: () => dlg.close('') }, 'Cancel'),
          h('button', { type: 'submit', class: 'btn btn-primary', form: 'ext-form', id: 'ext-go' }, 'Extend')));
      },
    });
  }

  function openDialog(d, prefill) {
    const isNew = !d;
    // One date of a series is edited on its own; the series itself through its template.
    const tplOf = d && d.series_id ? R.getDeadline(d.series_id) : null;
    const rule = d && d.rule_id ? R.ruleOfDeadline(d) : null;
    const v = d || Object.assign({ title: '', kind: 'homework', due_date: st.anchor >= D.today() ? st.anchor : D.today(), due_min: 1439, tz: st.settings.default_deadline_tz,
      hardness: 'hard', informational: 0, priority: 2, effort_min: null, category_id: null, url: '', location: '', notes: '' }, prefill);
    const f = {
      title: h('input', { class: 'input', id: 'dl-title', value: v.title, autofocus: true, maxlength: '200', autocomplete: 'off', placeholder: 'e.g. Homework 4' }),
      kind: h('select', { class: 'select', id: 'dl-kind' }, DL.KINDS.map((k) => h('option', { value: k, selected: k === v.kind }, KIND_LABEL[k]))),
      date: h('input', { class: 'input', id: 'dl-date', type: 'date', value: v.due_date }),
      time: h('input', { class: 'input', id: 'dl-time', type: 'time', step: '60', value: v.due_min == null ? '' : D.fmtMin(v.due_min) }),
      tz: h('select', { class: 'select', id: 'dl-tz' }, zoneOptions(v.tz).map(([val, label]) => h('option', { value: val, selected: val === v.tz }, label))),
      tzOther: h('input', { class: 'input', id: 'dl-tz-other', placeholder: 'e.g. Europe/Paris', hidden: true, autocomplete: 'off', 'aria-label': 'Time zone (IANA name)' }),
      hard: h('select', { class: 'select', id: 'dl-hard' }, h('option', { value: 'hard', selected: v.hardness === 'hard' }, 'Hard (cannot slip)'), h('option', { value: 'soft', selected: v.hardness === 'soft' }, 'Soft (only warns)')),
      info: h('input', { type: 'checkbox', id: 'dl-info', checked: !!v.informational }),
      prio: h('select', { class: 'select', id: 'dl-prio' }, [1, 2, 3, 4].map((p) => h('option', { value: String(p), selected: p === v.priority }, PRIO[p]))),
      effort: h('input', { class: 'input', id: 'dl-effort', type: 'number', min: '1', placeholder: 'minutes', value: v.effort_min || '' }),
      startBy: h('input', { class: 'input', id: 'dl-startby', type: 'date', value: v.start_by || '' }),
      buffer: h('input', { class: 'input', id: 'dl-buffer', type: 'number', min: '0', placeholder: 'auto', value: v.buffer_min || '' }),
      project: h('select', { class: 'select', id: 'dl-project' }, TB.projectsUI.projectOptions(v.project_id || null)),
      final: h('input', { type: 'checkbox', id: 'dl-final', checked: !!v.is_final }),
      cat: h('select', { class: 'select', id: 'dl-cat' }, h('option', { value: '' }, 'No category'),
        st.activeCategories().map((c) => h('option', { value: String(c.id), selected: c.id === v.category_id }, c.name))),
      url: h('input', { class: 'input', id: 'dl-url', type: 'url', value: v.url, placeholder: 'https://…' }),
      location: h('input', { class: 'input', id: 'dl-loc', value: v.location }),
      notes: h('textarea', { class: 'textarea', id: 'dl-notes', rows: '3' }, v.notes),
      tpl: isNew ? h('select', { class: 'select', id: 'dl-template' }, h('option', { value: '' }, 'None'),
        Object.entries(TEMPLATES).map(([k, t]) => h('option', { value: k }, t.label))) : null,
      repeat: tplOf ? null : h('select', { class: 'select', id: 'dl-repeat' }),
      parent: h('select', { class: 'select', id: 'dl-parent' }, h('option', { value: '' }, 'None'),
        R.listDeadlines().filter((x) => typeof x.id === 'number' && !x.series_id && (!d || x.id !== d.id) && (DL.isOpen(x) || x.id === v.parent_id))
          .map((x) => h('option', { value: String(x.id), selected: x.id === v.parent_id }, x.title))),
    };
    // Repeat: presets for the due date, Custom… through the repeat dialog. A template shows its pattern.
    let customRule = rule ? rule.rrule : null;
    let customEnd = rule ? { count: rule.count, until: rule.until } : { count: null, until: null };
    let prevRepeat = '';
    function fillRepeat() {
      if (!f.repeat) return;
      const keep = f.repeat.value === 'pick' ? prevRepeat : f.repeat.value || (rule ? 'custom' : '');
      const list = D.isValid(f.date.value) ? TB.repeatDialog.presets(f.date.value).filter((p) => p.id !== 'workday') : [{ id: '', label: 'Does not repeat', rrule: '' }];
      const hit = customRule && list.find((p) => p.rrule === customRule);
      f.repeat.replaceChildren(...list.map((p) => h('option', { value: p.id }, p.label)),
        customRule && !hit ? h('option', { value: 'custom' }, TB.rrule.toText({ rrule: customRule, dtstart: f.date.value })) : null,
        h('option', { value: 'pick' }, 'Custom…'));
      f.repeat.value = hit ? hit.id : keep === 'custom' && customRule ? 'custom' : [...f.repeat.options].some((o) => o.value === keep) ? keep : '';
    }
    const repeatRule = () => {
      if (!f.repeat || !f.repeat.value) return '';
      if (f.repeat.value === 'custom') return customRule;
      const p = TB.repeatDialog.presets(f.date.value).find((x) => x.id === f.repeat.value);
      return p ? p.rrule : '';
    };
    if (f.repeat) f.repeat.addEventListener('change', async () => {
      if (f.repeat.value !== 'pick') { prevRepeat = f.repeat.value; return; }
      const r = await TB.repeatDialog.open({ date: f.date.value, rrule: customRule || '', count: customEnd.count, until: customEnd.until });
      if (r && r.rrule) { customRule = r.rrule; customEnd = { count: r.count || null, until: r.until || null }; }
      fillRepeat();
      if (r && r.rrule) { const hit = TB.repeatDialog.presets(f.date.value).find((p) => p.rrule === r.rrule); f.repeat.value = hit ? hit.id : 'custom'; }
      prevRepeat = f.repeat.value;
    });
    // Steps (children) from a template: title, date, time; dates follow the main date until edited.
    let steps = [];
    const stepsBox = h('div', { class: 'dl-steps-edit', id: 'dl-steps' });
    function drawSteps() {
      stepsBox.replaceChildren(...(steps.length ? [h('span', { class: 'field-label' }, 'Steps (sub-deadlines)')] : []), ...steps.map((st0, i) => {
        const t = h('input', { class: 'input', value: st0.title, 'aria-label': 'Step ' + (i + 1) + ' title', 'data-step': String(i) });
        const dt = h('input', { class: 'input', type: 'date', value: st0.date, 'aria-label': 'Step ' + (i + 1) + ' date' });
        const tm = h('input', { class: 'input', type: 'time', step: '60', value: st0.min == null ? '' : D.fmtMin(st0.min), 'aria-label': 'Step ' + (i + 1) + ' time' });
        t.addEventListener('input', () => { st0.title = t.value; });
        dt.addEventListener('change', () => { st0.date = dt.value; st0.touched = true; });
        tm.addEventListener('change', () => { st0.min = minOf(tm.value); });
        return h('div', { class: 'dl-step-row' }, t, dt, tm, h('button', { type: 'button', class: 'btn btn-ghost btn-sm btn-icon', 'aria-label': 'Remove step ' + st0.title, onclick: () => { steps.splice(i, 1); drawSteps(); } }, icon('x', 14)));
      }));
    }
    function applyTemplate(key) {
      const t = TEMPLATES[key];
      if (!t) { steps = []; drawSteps(); return; }
      f.kind.value = t.kind;
      f.time.value = t.min == null ? '' : D.fmtMin(t.min);
      f.info.checked = !!t.informational;
      if (t.tz) { f.tz.value = [...f.tz.options].some((o) => o.value === t.tz) ? t.tz : f.tz.value; }
      if (t.effort) f.effort.value = String(t.effort);
      rem = new Set(t.reminders || kindDefaults(t.kind)); remTouched = !!t.reminders; drawRem();
      if (f.repeat) { fillRepeat(); f.repeat.value = t.repeat || ''; }
      steps = (t.steps || []).map((x) => Object.assign({}, x, { date: D.isValid(f.date.value) ? D.addDays(f.date.value, x.days) : '' }));
      drawSteps(); hints();
    }
    if (f.tpl) f.tpl.addEventListener('change', () => applyTemplate(f.tpl.value));
    f.date.addEventListener('change', () => {
      fillRepeat();
      if (D.isValid(f.date.value)) for (const x of steps) if (!x.touched) x.date = D.addDays(f.date.value, x.days);
      drawSteps();
    });
    // Reminders: offsets in minutes before the deadline. They become alarms in the exported calendar file (7.10).
    const kindDefaults = (k) => (st.settings.reminder_defaults[k] || st.settings.reminder_defaults.other || [1440]).slice();
    let rem = new Set(d ? JSON.parse(d.reminders || '[]') : kindDefaults(v.kind));
    let remTouched = !!d;
    const remBox = h('div', { class: 'chip-toggles', role: 'group', 'aria-labelledby': 'dl-rem-label' });
    const remCustom = h('input', { class: 'input', id: 'dl-rem-n', type: 'number', min: '1', placeholder: 'e.g. 4', 'aria-label': 'Custom reminder amount' });
    const remUnit = h('select', { class: 'select', id: 'dl-rem-unit', 'aria-label': 'Custom reminder unit' }, [['1440', 'days'], ['60', 'hours'], ['1', 'minutes']].map(([v2, l]) => h('option', { value: v2 }, l)));
    function drawRem() {
      const all = [...new Set([...REM_PRESETS, ...rem])].sort((a, b) => b - a);
      remBox.replaceChildren(...all.map((o) => h('button', { type: 'button', class: 'day-toggle rem-toggle', 'aria-pressed': String(rem.has(o)), 'data-min': String(o),
        onclick: () => { remTouched = true; if (rem.has(o)) rem.delete(o); else rem.add(o); drawRem(); } }, remLabel(o))));
    }
    f.kind.addEventListener('change', () => { if (!remTouched) { rem = new Set(kindDefaults(f.kind.value)); drawRem(); } });
    const addCustom = () => {
      const n = Math.round(+remCustom.value) * +remUnit.value;
      if (!(n > 0 && n <= 60 * 1440)) return;
      remTouched = true; rem.add(n); remCustom.value = ''; drawRem();
    };
    remCustom.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); addCustom(); } });
    drawRem();
    const dateHint = h('span', { class: 'field-hint', id: 'dl-date-hint', 'aria-live': 'polite' });
    const zoneHint = h('span', { class: 'field-hint', id: 'dl-zone-hint', 'aria-live': 'polite' });
    const err = h('p', { class: 'field-error', role: 'alert', id: 'dl-error' });

    const tzValue = () => (f.tz.value === 'other' ? f.tzOther.value.trim() : f.tz.value);
    const minOf = (s) => { const m = /^(\d{2}):(\d{2})$/.exec(s); return m ? +m[1] * 60 + +m[2] : null; };
    function hints() {
      f.tzOther.hidden = f.tz.value !== 'other';
      const day = f.date.value;
      if (D.isValid(day)) {
        const same = R.listDeadlines().filter((x) => x.due_date === day && (!d || x.id !== d.id) && DL.isOpen(x)).length;
        dateHint.textContent = D.alt(day) + (same ? ' · ' + same + (same === 1 ? ' deadline' : ' deadlines') + ' already due that day' : '');
      } else dateHint.textContent = '';
      const tz = tzValue();
      if (D.isValid(day) && TZ.isValidZone(tz)) {
        const tmp = { due_date: day, due_min: f.time.value ? minOf(f.time.value) : null, tz };
        zoneHint.textContent = f.time.value ? (tz === zone() ? '' : 'Your time: ' + DL.dueText(tmp, zone()).split(' · ').pop()) : 'All day';
      } else zoneHint.textContent = tz && f.tz.value === 'other' ? 'Unknown zone. Use a name like Europe/Paris.' : '';
    }
    for (const el of [f.date, f.time, f.tz, f.tzOther]) { el.addEventListener('input', hints); el.addEventListener('change', hints); }

    async function remove(dlg) {
      if (tplOf) { act(() => { R.deleteDeadline(d.id); dlg.close('deleted'); TB.undo.offer('Skipped "' + d.title + '" on ' + D.label(d.series_date)); }); return; }
      const what = rule ? 'Every date of "' + d.title + '" is deleted.' : '"' + d.title + '" is deleted' + (R.childrenOf(d.id).length ? ' with its steps' : '') + '.';
      if (!(await TB.dom.confirm(rule ? 'Delete repeating deadline?' : 'Delete deadline?', what + ' Linked work keeps its history.', 'Delete', 'danger'))) return;
      act(() => { R.deleteDeadline(d.id); dlg.close('deleted'); TB.undo.offer('Deleted deadline "' + d.title + '"'); });
    }

    // "More options" starts open only when something in it is already set.
    const advanced = !isNew && !!(rule || v.effort_min || v.project_id || v.parent_id || v.start_by || v.buffer_min || v.url || v.location || v.notes ||
      v.informational || v.hardness === 'soft' || v.priority !== 2 || v.tz !== st.settings.default_deadline_tz);
    return modal({
      title: isNew ? 'New deadline' : rule ? 'Edit repeating deadline' : 'Edit deadline',
      build(dlg) {
        const field = (id, label, el, hint) => h('div', { class: 'field' }, h('label', { for: id }, label), el, hint || null);
        const form = h('form', { class: 'dlg-body stack', id: 'dl-form', novalidate: true },
          tplOf ? h('p', { class: 'dl-series-note' }, 'Only ' + D.label(d.series_date) + ' of a repeating deadline. ',
            h('button', { type: 'button', class: 'btn btn-ghost btn-sm', id: 'dl-edit-series', onclick: () => { dlg.close(''); openDialog(tplOf); } }, 'Edit the series')) : null,
          field('dl-title', 'Title', f.title),
          h('div', { class: 'row' }, field('dl-date', 'Due', f.date, dateHint), field('dl-time', 'Time', f.time, zoneHint)),
          h('div', { class: 'row' }, field('dl-kind', 'Kind', f.kind), field('dl-cat', 'Category', f.cat)),
          stepsBox,
          TB.dom.more('More options', advanced,
            f.tpl ? field('dl-template', 'Start from a template', f.tpl) : null,
            f.repeat ? field('dl-repeat', 'Repeat', f.repeat) : null,
            h('div', { class: 'row' }, h('div', { class: 'field' }, h('label', { for: 'dl-tz' }, 'Time zone'), f.tz, f.tzOther), field('dl-prio', 'Priority', f.prio)),
            h('div', { class: 'row' }, field('dl-effort', 'Work needed (min)', f.effort), field('dl-hard', 'Can it slip?', f.hard)),
            h('div', { class: 'row' }, field('dl-startby', 'Start from', f.startBy), field('dl-buffer', 'Finish early by (min)', f.buffer)),
            h('label', { class: 'radio-row' }, f.info, 'Just a date to count down to'),
            rule || tplOf ? null : h('div', { class: 'row' }, field('dl-project', 'Project', f.project), field('dl-parent', 'Part of', f.parent)),
            rule || tplOf ? null : h('label', { class: 'radio-row pj-final-row' }, f.final, 'Project finish line'),
            h('div', { class: 'field', title: 'Rings in your calendar app after Export' }, h('span', { class: 'field-label', id: 'dl-rem-label' }, 'Remind me'), remBox,
              h('div', { class: 'row rem-custom' }, remCustom, remUnit, h('button', { type: 'button', class: 'btn btn-sm', onclick: addCustom }, 'Add'))),
            field('dl-url', 'Link', f.url), field('dl-loc', 'Place', f.location), field('dl-notes', 'Notes', f.notes)),
          err);
        form.addEventListener('submit', (e) => {
          e.preventDefault();
          err.textContent = '';
          const effort = f.effort.value.trim() ? Math.round(+f.effort.value) : null;
          if (effort !== null && !(effort > 0)) { err.textContent = 'Effort must be a positive number of minutes.'; return; }
          const buffer = f.buffer.value.trim() ? Math.round(+f.buffer.value) : 0;
          if (!(buffer >= 0)) { err.textContent = 'Buffer must be 0 or more minutes.'; return; }
          if (f.startBy.value && f.startBy.value > f.date.value) { err.textContent = 'Start date must be on or before the due date.'; return; }
          const row = {
            title: f.title.value, kind: f.kind.value, due_date: f.date.value, due_min: f.time.value ? minOf(f.time.value) : null, tz: tzValue(),
            hardness: f.hard.value, informational: f.info.checked ? 1 : 0, priority: +f.prio.value, effort_min: effort,
            category_id: f.cat.value ? +f.cat.value : null, url: f.url.value.trim(), location: f.location.value.trim(), notes: f.notes.value,
            reminders: JSON.stringify([...rem].sort((a, b) => b - a)),
            start_by: f.startBy.value || null, buffer_min: buffer,
          };
          if (!rule && !tplOf) {
            row.parent_id = f.parent.value ? +f.parent.value : null;
            row.project_id = f.project.value ? +f.project.value : null;
            row.is_final = row.project_id && f.final.checked ? 1 : 0;
            if (row.is_final) { const cur = R.finalOf(row.project_id); if (cur && (!d || cur.id !== d.id)) { err.textContent = '"' + cur.title + '" is already that project\'s finish line.'; return; } }
          }
          const rr = repeatRule();
          if (rr && row.parent_id) { err.textContent = 'A repeating deadline cannot be part of another one.'; return; }
          // The end (count or date) belongs to the Custom… pattern only; presets repeat without end.
          const end = f.repeat && f.repeat.value === 'custom' ? customEnd : { count: null, until: null };
          if (isNew && rr) Object.assign(row, { rrule: rr }, end);
          if (rule) { if (!rr) { err.textContent = 'To stop repeating, delete the series or end it with Custom… (an end date).'; return; } Object.assign(row, { rrule: rr }, end); }
          if (isNew && steps.length) {
            if (steps.some((x) => !x.title.trim() || !D.isValid(x.date))) { err.textContent = 'Every step needs a title and a date.'; return; }
            if (rr) { err.textContent = 'Steps and repeat do not mix; pick one.'; return; }
            row.children = steps.map((x) => ({ title: x.title, kind: x.kind, due_date: x.date, due_min: x.min, informational: x.informational || 0, effort_min: x.effort || null }));
          }
          try {
            if (isNew) {
              R.createDeadline(row);
              TB.toast.show({ text: 'Deadline added', action: { label: 'Show', run: () => showOnCalendar(row) } });
            } else R.updateDeadline(d.id, row);
            dlg.close('ok');
          } catch (ex) { err.textContent = ex.message; }
        });
        dlg.append(form, h('div', { class: 'dlg-foot' },
          isNew ? null : h('button', { type: 'button', class: 'btn btn-danger', onclick: () => remove(dlg) }, icon('trash', 14), 'Delete'),
          h('span', { class: 'spacer' }),
          h('button', { type: 'button', class: 'btn', onclick: () => dlg.close('') }, 'Cancel'),
          h('button', { type: 'submit', class: 'btn btn-primary', form: 'dl-form' }, isNew ? 'Add' : 'Save')));
        TB.projectsUI.linkCategory(f.project, f.cat);
        fillRepeat();
        hints();
      },
    });
  }

  // ---------- Calendar pieces ----------
  // Deadlines placed on local dates in [a, b]: [{ d, date, min (null = all day), tier }].
  function placed(a, b) {
    const z = zone(), now = Date.now();
    return R.deadlinesInRange(a, b).map((d) => { const l = DL.localDue(d, z); return { d, date: l.date, min: l.min, tier: DL.tier(d, now) }; })
      .filter((p) => p.date >= a && p.date <= b);
  }
  const ariaOf = (p) => 'Deadline: ' + p.d.title + ', ' + DL.dueText(p.d, zone()) + ', ' + DL.chip(p.d, Date.now(), zone());
  function chipEl(p) {
    return h('button', { type: 'button', class: 'dl-allday', 'data-tier': p.tier, 'data-deadline-id': String(p.d.id), 'aria-label': ariaOf(p), title: ariaOf(p),
      onclick: () => detail(p.d) }, icon('flag', 12), h('span', null, p.d.title));
  }
  // A thin tier-colored line at the local minute with a flag; clamped into the visible hours (the label keeps the real time).
  function markerEl(p, g) {
    const top = (Math.min(Math.max(p.min, g.dayStart), g.dayEnd - 1) - g.dayStart) * g.ppm;
    return h('div', { class: 'dl-marker', 'data-tier': p.tier, style: { top: top + 'px' } },
      h('button', { type: 'button', class: 'dl-marker-flag', 'data-deadline-id': String(p.d.id), 'aria-label': ariaOf(p), title: ariaOf(p),
        onpointerdown: (e) => e.stopPropagation(), onclick: () => detail(p.d) },
      icon('flag', 11), h('span', { class: 'num' }, D.fmtMin(p.min)), h('span', null, p.d.title)));
  }
  // Month: up to 2 flag chips, then +N.
  function monthChips(list) {
    if (!list.length) return null;
    return h('div', { class: 'dl-month' }, list.slice(0, 2).map((p) => h('span', { class: 'dl-month-chip', 'data-tier': p.tier, title: ariaOf(p) }, icon('flag', 10), h('span', null, p.d.title))),
      list.length > 2 ? h('span', { class: 'month-more' }, '+' + (list.length - 2)) : null);
  }

  TB.deadlinesUI = { TEMPLATES, extendDialog, panel, openCount, openDialog, detail, placed, chipEl, markerEl, monthChips, todayCard, icsText, exportDialog, importDialog, plan, ghostEls, deadlineOptions, slackAll, get planning() { return planning; } };
})();
