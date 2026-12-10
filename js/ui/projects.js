// Projects (PROMPTv3 10.4): the projects view (cards by status), a project's page (milestone timeline, tasks by
// milestone or as a To do · Scheduled · Done board, checklists, schedule, time per week), the edit, template, finish
// and delete dialogs, the project picker for other dialogs, and the calendar stripe and dimming.
(function () {
  'use strict';
  const { h, icon, modal, choose } = TB.dom;
  const D = TB.dates;
  const st = TB.state;
  const R = TB.repo;
  const PJ = TB.projects;
  const DL = TB.deadlines;
  const zone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  const act = (fn, msg) => { try { const r = fn(); if (msg) TB.undo.offer(msg); return r; } catch (e) { TB.app.fail(e); return null; } };
  const pct = (v) => (v == null ? '—' : Math.round(v * 100) + '%');
  const COLORS = ['#3b82f6', '#0d9488', '#e5484d', '#d97706', '#8b5cf6', '#db2777', '#4d7c0f', '#64748b'];

  // ---------- Membership for the calendar (cached until the data changes) ----------
  let cache = null;
  TB.bus.on('data:changed', () => { cache = null; });
  TB.bus.on('db:replaced', () => { cache = null; });
  function projectOf(o) {
    if (!TB.sqlite.db) return null;
    if (!cache) cache = Object.assign(R.projectMaps(), { byId: new Map(R.listProjects().map((p) => [p.id, p])) });
    const id = PJ.memberOf(o, cache.task, cache.deadline);
    return id != null ? cache.byId.get(id) || null : null;
  }
  // Calendar filter: dim everything outside one project (state lives here; the grid asks).
  let focus = null;
  function setFocus(id) {
    focus = id;
    const chip = document.getElementById('pj-focus');
    if (chip) chip.remove();
    if (id != null) {
      const p = R.getProject(id);
      document.body.append(h('div', { class: 'pj-focus', id: 'pj-focus', role: 'status' }, h('span', { class: 'pj-swatch', style: { '--proj': p.color || 'var(--accent)' } }),
        'Project: ' + p.title, h('button', { type: 'button', class: 'btn btn-ghost btn-sm', 'aria-label': 'Show all blocks', onclick: () => setFocus(null) }, icon('x', 14))));
    }
    TB.bus.emit('view:changed');
  }
  const dimmed = (o) => focus != null && (projectOf(o) || {}).id !== focus;

  // Picker options for the block, task and deadline dialogs: open projects first.
  function projectOptions(sel) {
    const all = R.listProjects();
    const open = all.filter((p) => !['done', 'dropped'].includes(p.status) || p.id === sel);
    const order = (p) => (PJ.isOpen(p) ? 0 : 1);
    return [h('option', { value: '' }, 'No project')].concat(open.sort((a, b) => order(a) - order(b) || a.title.localeCompare(b.title))
      .map((p) => h('option', { value: String(p.id), selected: p.id === sel }, p.title + (PJ.isOpen(p) ? '' : ' (' + PJ.LABEL[p.status].toLowerCase() + ')'))));
  }
  // Picking a project fills an empty category select with the project's category.
  function linkCategory(projSel, catSel) {
    projSel.addEventListener('change', () => {
      const p = projSel.value && R.getProject(+projSel.value);
      if (p && p.category_id && catSel && !catSel.value) catSel.value = String(p.category_id);
    });
  }

  // ---------- Small pieces ----------
  const bar = (v, label) => h('div', { class: 'pj-bar', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': v == null ? null : String(Math.round(v * 100)), 'aria-label': label },
    h('span', { style: { width: (v == null ? 0 : v * 100) + '%' } }));
  function forecastChip(f) {
    if (f.state === 'none') return null; // "no recent work" is noise on a fresh project; Stalled covers the real case
    const cls = f.state === 'behind' ? 'chip chip-danger' : f.state === 'none' ? 'chip chip-warn' : 'chip';
    return h('span', { class: cls + ' pj-forecast', title: f.eta ? 'At your recent pace: done ' + D.label(f.eta, { year: true }) : '' }, f.text);
  }
  const measurable = (p, s) => p.effort_min > 0 || s.tasks.length > 0; // the forecast needs work to count
  const nextMilestone = (ms) => ms.filter((d) => DL.isOpen(d)).sort((a, b) => a.due_ts - b.due_ts)[0] || null;
  function countdownChip(d) {
    const now = Date.now();
    return h('span', { class: 'chip dl-chip num', 'data-tier': DL.tier(d, now), 'data-time-tier': DL.tier(d, now), 'data-countdown': String(d.id), 'data-countdown-mode': 'chip' }, DL.chip(d, now, zone()));
  }
  function weekMinutes(id, weeks) {
    const s0 = D.startOfWeek(D.today(), st.settings.week_start);
    const starts = Array.from({ length: weeks }, (_, i) => D.addDays(s0, -7 * (weeks - 1 - i)));
    const rows = R.projectBlocks(id, "b.status = 'done' AND b.date >= ?", [starts[0]]);
    return starts.map((w) => ({ w, min: rows.filter((b) => b.date >= w && b.date < D.addDays(w, 7)).reduce((n, b) => n + b.end_min - b.start_min, 0) }));
  }
  function stalledOf(p, s) {
    const next = upcoming(p.id, 7)[0];
    return PJ.stalled(p, s.lastDone, next ? next.date : null, D.today(), st.settings.project_stall_days || 14);
  }
  // M(p) occurrences in the next `days` days, recurring ones included.
  function upcoming(id, days) {
    const t = D.today(), now = D.nowMin();
    return st.occurrences(t, D.addDays(t, days)).filter((o) => o.status === 'planned' && (o.date > t || o.end_min > now) && (projectOf(o) || {}).id === id);
  }

  // ---------- Projects view ----------
  // Projects window (redesign 2026-12): the list on the left, the open project on the right; forms open in the pane.
  let host = null;
  const inPane = () => host && host.root.isConnected;
  function open(id) {
    return modal({
      title: 'Projects',
      wide: true,
      build(dlg) {
        dlg.classList.add('dlg-tall', 'dlg-split');
        const items = () => {
          const all = R.listProjects(), today = D.today();
          const out = [{ id: 'all', label: 'All projects', meta: all.length }];
          for (const status of PJ.STATUSES) {
            const group = all.filter((p) => p.status === status);
            if (group.length) out.push({ heading: PJ.LABEL[status] }, ...group.map((p) => { const v = R.projectStats(p, today).progress.value; return { id: 'p' + p.id, label: p.title, meta: v == null ? null : pct(v) }; }));
          }
          return out;
        };
        const sp = TB.dom.split({ label: 'Projects', items, start: id == null ? undefined : 'p' + id,
          render: (k) => { const out = k === 'all' || k == null ? list(dlg) : pageView(dlg, +k.slice(1)); requestAnimationFrame(() => TB.bus.emit('deadlines:rendered')); return out; },
          navHead: () => h('div', { class: 'pj-nav-new' },
            h('button', { type: 'button', class: 'btn btn-primary btn-sm', id: 'pj-new', onclick: () => edit(null).then((nid) => { if (nid) go(dlg, nid); }) }, icon('plus', 14), 'New project'),
            h('button', { type: 'button', class: 'btn btn-sm', id: 'pj-new-tpl', onclick: () => fromTemplate().then((nid) => { if (nid) go(dlg, nid); }) }, 'From template…')) });
        sp.root.id = 'pj-body';
        host = sp;
        dlg.redraw = () => sp.refresh();
        const unsub = TB.bus.on('data:changed', () => { if (dlg.isConnected) sp.refresh(); });
        dlg.addEventListener('close', () => { unsub(); if (host === sp) host = null; });
        dlg.append(sp.root);
      },
    });
  }
  const go = (dlg, id) => host.show(id == null ? 'all' : 'p' + id);

  function list(dlg) {
    const today = D.today();
    const all = R.listProjects();
    const wk0 = D.startOfWeek(today, st.settings.week_start);
    const out = [h('header', { class: 'pane-head' }, h('h3', null, 'All projects'))];
    if (!all.length) out.push(h('p', { class: 'empty' }, 'No projects yet. A project holds the tasks, blocks and milestones of one finite piece of work, like a course project or contest prep. Type ', h('code', null, '+name'), ' in quick-add to link things to it.'));
    const rows = all.map((p) => {
      const s = R.projectStats(p, today);
      const next = nextMilestone(s.milestones);
      return { p, s, next, week: R.projectBlocks(p.id, "b.status = 'done' AND b.date >= ?", [wk0]).reduce((n, b) => n + b.end_min - b.start_min, 0) };
    });
    rows.sort((a, b) => b.p.priority - a.p.priority || (a.next ? a.next.due_ts : Infinity) - (b.next ? b.next.due_ts : Infinity));
    for (const status of PJ.STATUSES) {
      const group = rows.filter((r) => r.p.status === status);
      if (!group.length) continue;
      const cards = h('div', { class: 'pj-cards' }, group.map((r) => card(dlg, r)));
      const title = h('h3', { class: 'inbox-section-title' }, h('span', null, PJ.LABEL[status] + ' · ' + group.length));
      out.push(['done', 'dropped'].includes(status) ? h('details', { class: 'pj-closed' }, h('summary', null, title), cards) : h('section', null, title, cards));
    }
    return out;
  }
  function card(dlg, { p, s, next, week }) {
    const pr = s.progress;
    return h('article', { class: 'pj-card', 'data-project': String(p.id), style: { '--proj': p.color || 'var(--border-strong)' } },
      h('button', { type: 'button', class: 'pj-card-open', onclick: () => go(dlg, p.id), 'aria-label': 'Open ' + p.title },
        h('span', { class: 'pj-card-title' }, p.title)),
      pr.value != null ? h('div', { class: 'pj-progress' }, bar(pr.value, 'Progress of ' + p.title), h('span', { class: 'num' }, pct(pr.value))) : null,
      pr.shown ? h('p', { class: 'pj-sub muted num' }, pr[pr.shown + 'Text']) : null,
      h('div', { class: 'pj-chips' },
        next ? h('span', { class: 'pj-next' }, next.title.startsWith(p.title) ? null : next.title + ' ', countdownChip(next)) : null,
        PJ.isOpen(p) && measurable(p, s) && pr.value !== 1 ? forecastChip(s.forecast) : null,
        stalledOf(p, s) ? h('span', { class: 'chip chip-warn pj-stalled' }, 'Stalled') : null,
        week ? h('span', { class: 'chip num', title: 'This week' }, D.fmtHours(week)) : null));
  }

  // ---------- Project page ----------
  let mode = 'list'; // 'list' | 'board'
  let openChecklists = new Set();
  function pageView(dlg, id) {
    const p = R.getProject(id);
    if (!p) return list(dlg);
    const today = D.today();
    const s = R.projectStats(p, today);
    const btn = (label, run, extra, ic) => h('button', Object.assign({ type: 'button', class: 'btn btn-sm btn-ghost', onclick: run }, extra), ic ? icon(ic, 14) : null, label);
    const status = h('select', { class: 'select select-sm', id: 'pj-status', 'aria-label': 'Status' }, PJ.STATUSES.map((x) => h('option', { value: x, selected: x === p.status }, PJ.LABEL[x] === 'Ideas' ? 'Idea' : PJ.LABEL[x])));
    status.addEventListener('change', () => {
      if (status.value === 'done' || status.value === 'dropped') { finish(p, status.value).then((ok) => { if (!ok) status.value = p.status; }); return; }
      act(() => R.updateProject(p.id, { status: status.value }));
    });
    const course = p.course_id && TB.sqlite.get('SELECT code, title FROM courses WHERE id = ?', [p.course_id]);
    const cat = p.category_id && st.cat(p.category_id);
    const out = [
      h('div', { class: 'pj-head', style: { '--proj': p.color || 'var(--border-strong)' } },
        btn('All projects', () => go(dlg, null), { id: 'pj-back' }, 'left'),
        h('h3', { class: 'pj-title' }, p.title),
        h('div', { class: 'pj-meta muted' }, [course ? (course.code ? course.code + ' ' : '') + course.title : null, cat ? cat.name : null, '+' + p.slug].filter(Boolean).join(' · '),
          p.url ? h('a', { href: p.url, target: '_blank', rel: 'noopener', class: 'pj-link' }, icon('link', 12), ' Link') : null),
        h('div', { class: 'pj-actions' }, status,
          h('details', { class: 'dmenu' },
            h('summary', { class: 'btn btn-ghost btn-sm', 'aria-label': 'More actions', title: 'More' }, icon('more', 16)),
            h('div', { class: 'menu-pop', role: 'menu' },
              btn('Edit', () => edit(p), { id: 'pj-edit', role: 'menuitem' }, 'edit'),
              btn(focus === p.id ? 'Show everything' : 'Focus calendar', () => { setFocus(focus === p.id ? null : p.id); dlg.redraw(); }, { id: 'pj-dim', role: 'menuitem', 'aria-pressed': String(focus === p.id) }, 'calendar'),
              btn('Save as template', () => saveTemplate(p), { id: 'pj-save-tpl', role: 'menuitem' }, 'copy'),
              h('hr'),
              btn('Delete…', () => remove(p).then((ok) => { if (ok) go(dlg, null); }), { id: 'pj-delete', role: 'menuitem', class: 'btn btn-sm btn-ghost is-danger' }, 'trash'))))),
      h('div', { class: 'pj-progress pj-progress-lg' }, bar(s.progress.value, 'Progress'), h('span', { class: 'num' }, pct(s.progress.value))),
      s.progress.shown || stalledOf(p, s) ? h('p', { class: 'pj-sub muted num' }, s.progress.shown ? s.progress[s.progress.shown + 'Text'] : null,
        ' ', PJ.isOpen(p) && measurable(p, s) ? forecastChip(s.forecast) : null, stalledOf(p, s) ? h('span', { class: 'chip chip-warn pj-stalled' }, 'Stalled') : null) : null,
      p.description ? h('p', { class: 'pj-desc' }, p.description) : null,
      timeline(p, s),
      h('div', { class: 'pj-section-head' }, h('h3', { class: 'inbox-section-title' }, h('span', null, 'Tasks')),
        h('div', { class: 'seg', role: 'group', 'aria-label': 'Task view' },
          h('button', { type: 'button', id: 'pj-view-list', 'aria-pressed': String(mode === 'list'), onclick: () => { mode = 'list'; dlg.redraw(); } }, 'By milestone'),
          h('button', { type: 'button', id: 'pj-view-board', 'aria-pressed': String(mode === 'board'), onclick: () => { mode = 'board'; dlg.redraw(); } }, 'Board'))),
      addTask(p),
      mode === 'board' ? board(p, s) : byMilestone(p, s),
      schedule(p, s),
      weeks(p),
    ];
    return out;
  }

  function timeline(p, s) {
    const now = Date.now();
    const ms = s.milestones.slice().sort((a, b) => a.due_ts - b.due_ts);
    const add = h('button', { type: 'button', class: 'btn btn-sm btn-ghost', id: 'pj-add-ms', onclick: () => TB.deadlinesUI.openDialog(null, { project_id: p.id, kind: 'milestone', category_id: p.category_id }) }, icon('plus', 14), 'Milestone');
    if (!ms.length) return h('section', { class: 'pj-tl-wrap' }, h('div', { class: 'pj-section-head' }, h('h3', { class: 'inbox-section-title' }, h('span', null, 'Milestones')), add),
      h('p', { class: 'muted' }, 'No milestones yet.'));
    const items = [];
    let todayPut = false;
    for (const d of ms) {
      if (!todayPut && d.due_ts > now) { items.push(h('li', { class: 'pj-today', 'aria-label': 'Today' }, h('span', null, 'Today'))); todayPut = true; }
      items.push(h('li', { class: 'pj-dot' + (d.is_final ? ' is-final' : ''), 'data-tier': DL.tier(d, now) },
        h('button', { type: 'button', class: 'pj-dot-btn', onclick: () => TB.deadlinesUI.detail(d) }, h('span', { class: 'pj-dot-mark', 'aria-hidden': 'true' }),
          h('span', { class: 'pj-dot-title' }, d.is_final ? 'Finish' : d.title), countdownChip(d))));
    }
    if (!todayPut) items.push(h('li', { class: 'pj-today', 'aria-label': 'Today' }, h('span', null, 'Today')));
    return h('section', { class: 'pj-tl-wrap' }, h('div', { class: 'pj-section-head' }, h('h3', { class: 'inbox-section-title' }, h('span', null, 'Milestones')), add),
      h('ol', { class: 'pj-timeline' }, items));
  }

  function addTask(p) {
    const inp = h('input', { class: 'input', id: 'pj-add-task', placeholder: 'Add a task', title: 'End with ~2h to set an estimate', autocomplete: 'off', 'aria-label': 'New task' });
    inp.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' || !inp.value.trim()) return;
      e.preventDefault();
      const m = /\s~(\d+(?:\.\d+)?)(h|m)\s*$/i.exec(inp.value);
      const est = m ? Math.round(+m[1] * (m[2].toLowerCase() === 'h' ? 60 : 1)) : null;
      act(() => R.createTask({ title: m ? inp.value.slice(0, m.index) : inp.value, estimate_min: est || null, project_id: p.id, category_id: p.category_id || null }));
      setTimeout(() => { const el = document.getElementById('pj-add-task'); if (el) el.focus(); }, 0);
    });
    return inp;
  }

  function taskRow(p, t, s, opts) {
    const items = s.items.get(t.id);
    const ms = s.milestones;
    const done = h('input', { type: 'checkbox', class: 'pj-task-done', checked: t.status === 'done', 'aria-label': 'Done: ' + t.title, onchange: (e) => act(() => R.updateTask(t.id, { status: e.target.checked ? 'done' : 'open' })) });
    const msSel = opts.milestoneSelect ? h('select', { class: 'select select-sm pj-ms-select', 'aria-label': 'Milestone for ' + t.title, onchange: (e) => act(() => R.updateTask(t.id, { milestone_id: e.target.value ? +e.target.value : null })) },
      h('option', { value: '' }, 'No milestone'), ms.map((d) => h('option', { value: String(d.id), selected: d.id === t.milestone_id }, d.title))) : null;
    const expanded = openChecklists.has(t.id);
    const row = h('li', { class: 'pj-task' + (t.status === 'done' ? ' is-done' : ''), 'data-task': String(t.id), draggable: 'true' },
      h('div', { class: 'pj-task-line' }, done,
        h('span', { class: 'pj-task-title' }, t.title),
        t.estimate_min ? h('span', { class: 'muted num' }, '~' + D.fmtDuration(t.estimate_min)) : null,
        h('button', { type: 'button', class: 'btn btn-ghost btn-sm pj-check-toggle' + (items ? ' has-items' : ''), 'aria-expanded': String(expanded), onclick: () => { if (expanded) openChecklists.delete(t.id); else openChecklists.add(t.id); TB.bus.emit('data:changed'); } },
          items ? items.done + '/' + items.total : 'Checklist'),
        t.status === 'open' && !opts.board ? h('button', { type: 'button', class: 'btn btn-ghost btn-sm pj-sched', onclick: () => scheduleTask(p, t) }, 'Schedule') : null,
        msSel),
      expanded ? checklist(t) : null);
    row.addEventListener('dragstart', (e) => { e.dataTransfer.setData('text/x-task', String(t.id)); e.dataTransfer.effectAllowed = 'move'; });
    return row;
  }
  function checklist(t) {
    const add = h('input', { class: 'input input-sm pj-item-add', placeholder: 'Add an item', 'aria-label': 'New checklist item for ' + t.title, autocomplete: 'off' });
    add.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' || !add.value.trim()) return;
      e.preventDefault();
      act(() => R.addChecklistItem(t.id, add.value));
      setTimeout(() => { const el = document.querySelector('.pj-task[data-task="' + t.id + '"] .pj-item-add'); if (el) el.focus(); }, 0);
    });
    return h('div', { class: 'pj-checklist' }, h('ul', null, R.checklistOf(t.id).map((x) => h('li', { class: 'pj-item' },
      h('label', { class: 'radio-row' }, h('input', { type: 'checkbox', checked: !!x.done, onchange: (e) => act(() => R.updateChecklistItem(x.id, { done: e.target.checked ? 1 : 0 })) }), x.title),
      h('button', { type: 'button', class: 'btn btn-ghost btn-icon btn-sm', 'aria-label': 'Remove ' + x.title, onclick: () => act(() => R.deleteChecklistItem(x.id), 'Removed "' + x.title + '"') }, icon('x', 12))))), add);
  }
  // Drop target: a task dropped here gets this patch.
  function dropZone(el, patchFor) {
    el.addEventListener('dragover', (e) => { if ([...e.dataTransfer.types].includes('text/x-task')) { e.preventDefault(); el.classList.add('is-drop'); } });
    el.addEventListener('dragleave', () => el.classList.remove('is-drop'));
    el.addEventListener('drop', (e) => {
      el.classList.remove('is-drop');
      const id = +e.dataTransfer.getData('text/x-task');
      if (id) { e.preventDefault(); patchFor(R.getTask(id)); }
    });
    return el;
  }
  function byMilestone(p, s) {
    const groups = s.milestones.map((d) => ({ id: d.id, title: d.title, d })).concat([{ id: null, title: 'No milestone' }]);
    return h('div', { class: 'pj-groups' }, groups.map((g) => {
      const tasks = s.tasks.filter((t) => (t.milestone_id || null) === g.id);
      if (!tasks.length && g.id == null && s.milestones.length) return null;
      return dropZone(h('section', { class: 'pj-group', 'data-milestone': g.id == null ? '' : String(g.id) },
        h('h4', { class: 'pj-group-title' }, g.title, g.d ? h('span', { class: 'muted num' }, ' · ' + D.label(g.d.due_date)) : null, h('span', { class: 'muted num' }, ' · ' + tasks.filter((t) => t.status === 'done').length + '/' + tasks.length)),
        tasks.length ? h('ul', { class: 'pj-tasks' }, tasks.map((t) => taskRow(p, t, s, { milestoneSelect: TB.device.isPhone }))) : h('div', { class: 'pj-drop-empty', 'aria-hidden': 'true' })),
      (t) => { if ((t.milestone_id || null) !== g.id) act(() => R.updateTask(t.id, { milestone_id: g.id })); });
    }));
  }
  const COLS = [['todo', 'To do'], ['scheduled', 'Scheduled'], ['done', 'Done']];
  function moveTo(p, t, col) {
    if (PJ.column(t) === col) return;
    if (col === 'done') act(() => R.updateTask(t.id, { status: 'done' }));
    else if (col === 'todo') act(() => R.updateTask(t.id, { status: 'open' }));
    else scheduleTask(p, t);
  }
  function board(p, s) {
    return h('div', { class: 'pj-board' }, COLS.map(([col, label]) => {
      const tasks = s.tasks.filter((t) => PJ.column(t) === col);
      return dropZone(h('section', { class: 'pj-col', 'data-col': col, 'aria-label': label },
        h('h4', { class: 'pj-group-title' }, label, h('span', { class: 'muted num' }, ' · ' + tasks.length)),
        h('ul', { class: 'pj-tasks' }, tasks.map((t) => {
          const row = taskRow(p, t, s, { board: true });
          const i = COLS.findIndex((c) => c[0] === col);
          row.querySelector('.pj-task-line').append(...[
            i > 0 ? h('button', { type: 'button', class: 'btn btn-ghost btn-icon btn-sm pj-move', 'aria-label': 'Move ' + t.title + ' to ' + COLS[i - 1][1], onclick: () => moveTo(p, t, COLS[i - 1][0]) }, icon('left', 14)) : null,
            i < 2 ? h('button', { type: 'button', class: 'btn btn-ghost btn-icon btn-sm pj-move', 'aria-label': 'Move ' + t.title + ' to ' + COLS[i + 1][1], onclick: () => moveTo(p, t, COLS[i + 1][0]) }, icon('right', 14)) : null].filter(Boolean));
          return row;
        }))), (t) => moveTo(p, t, col));
    }));
  }
  // To Scheduled: a block in the first free slot (9.6) of the task's estimate, linked to the task and project.
  function scheduleTask(p, t) {
    const len = t.estimate_min || st.settings.default_block_min;
    const c = TB.swapUI.ctx();
    const slot = TB.swap.freeSlots(Math.min(len, c.hi - c.lo), c.now, 14, c, 1)[0];
    if (!slot) { TB.toast.show({ text: 'No free ' + D.fmtDuration(len) + ' in the next 14 days.', error: true }); return; }
    act(() => R.createBlock({ date: slot.date, start_min: slot.start, end_min: slot.end, title: t.title, category_id: t.category_id || p.category_id || null, task_id: t.id, project_id: p.id }),
      'Scheduled "' + t.title + '" ' + D.label(slot.date) + ' ' + D.fmtMin(slot.start));
  }
  function schedule(p, s) {
    const next = upcoming(p.id, 7);
    const fin = s.final && DL.isOpen(s.final) ? s.final : null;
    if (!next.length && !fin) return null;
    return h('section', { class: 'pj-schedule', id: 'pj-schedule' },
      h('div', { class: 'pj-section-head' }, h('h3', { class: 'inbox-section-title' }, h('span', null, 'Next 7 days')),
        fin ? h('button', { type: 'button', class: 'btn btn-sm', id: 'pj-plan', title: 'Plan work back from ' + fin.title, onclick: () => { const d = document.querySelector('dialog[open]'); if (d) d.close(''); TB.deadlinesUI.plan(fin); } }, 'Plan backwards') : null),
      next.length ? h('ul', { class: 'dl-work' }, next.map((o) => h('li', { class: 'num' }, D.label(o.date) + ' ' + D.fmtMin(o.start_min) + '–' + D.fmtMin(o.end_min) + ' · ' + o.title)))
        : h('p', { class: 'muted' }, 'Nothing planned yet.'));
  }
  function weeks(p) {
    const ws = weekMinutes(p.id, 8);
    if (!ws.some((w) => w.min)) return null;
    const max = Math.max(60, ...ws.map((w) => w.min));
    return h('section', { class: 'pj-time' }, h('h3', { class: 'inbox-section-title' }, h('span', null, 'Hours per week')),
      h('div', { class: 'pj-weeks', role: 'list' }, ws.map((w, i) => h('div', { class: 'pj-week', role: 'listitem', 'aria-label': 'Week of ' + D.label(w.w) + ': ' + D.fmtHours(w.min) },
        h('span', { class: 'pj-week-val num' }, w.min ? D.fmtHours(w.min) : ''),
        h('span', { class: 'pj-week-bar', style: { height: Math.round((w.min / max) * 100) + '%' } }),
        h('span', { class: 'pj-week-lbl num' }, i === ws.length - 1 ? 'This' : D.label(w.w).replace(/^\w+ /, ''))))));
  }

  // ---------- Dialogs ----------
  // New (p = null) or edit. → the project id, or null.
  function edit(p) {
    const isNew = !p;
    const v = p || { title: '', status: 'active', priority: 2, color: COLORS[R.listProjects().length % COLORS.length], category_id: null, course_id: null, effort_min: null, start_date: null, url: '', description: '' };
    const field = (id, label, el, hint) => h('div', { class: 'field' }, h('label', { for: id }, label), el, hint ? h('span', { class: 'field-hint' }, hint) : null);
    const f = {
      title: h('input', { class: 'input', id: 'pe-title', value: v.title, required: true, autofocus: true, maxlength: '120', autocomplete: 'off', placeholder: 'e.g. Compiler project' }),
      status: h('select', { class: 'select', id: 'pe-status' }, PJ.STATUSES.filter((x) => isNew ? !['done', 'dropped'].includes(x) : true).map((x) => h('option', { value: x, selected: x === v.status }, PJ.LABEL[x] === 'Ideas' ? 'Idea' : PJ.LABEL[x]))),
      priority: h('select', { class: 'select', id: 'pe-priority' }, [[4, 'Urgent'], [3, 'High'], [2, 'Normal'], [1, 'Low']].map(([x, l]) => h('option', { value: String(x), selected: x === v.priority }, l))),
      color: h('input', { class: 'input input-color', id: 'pe-color', type: 'color', value: v.color || COLORS[0] }),
      cat: h('select', { class: 'select', id: 'pe-cat' }, [h('option', { value: '' }, 'No category')].concat(st.activeCategories().map((c) => h('option', { value: String(c.id), selected: c.id === v.category_id }, c.name)))),
      course: h('select', { class: 'select', id: 'pe-course' }, [h('option', { value: '' }, 'No course')].concat(TB.sqlite.all('SELECT id, code, title FROM courses ORDER BY id DESC').map((c) => h('option', { value: String(c.id), selected: c.id === v.course_id }, (c.code ? c.code + ' ' : '') + c.title)))),
      effort: h('input', { class: 'input', id: 'pe-effort', type: 'number', min: '0', step: '0.5', inputmode: 'decimal', value: v.effort_min ? String(v.effort_min / 60) : '' }),
      start: h('input', { class: 'input', id: 'pe-start', type: 'date', value: v.start_date || '' }),
      url: h('input', { class: 'input', id: 'pe-url', type: 'url', value: v.url, placeholder: 'https://…' }),
      desc: h('textarea', { class: 'textarea', id: 'pe-desc', rows: '3' }, v.description),
      fdate: isNew ? h('input', { class: 'input', id: 'pe-fdate', type: 'date' }) : null,
      ftime: isNew ? h('input', { class: 'input', id: 'pe-ftime', type: 'time', value: '23:59' }) : null,
    };
    const err = h('p', { class: 'field-error', role: 'alert', id: 'pe-error' });
    let out = null;
    // Order (2026-12): what it is, when it ends, where it belongs. Everything else is folded.
    const group = (title, ...kids) => h('fieldset', { class: 'form-group' }, h('legend', null, title), ...kids);
    const fieldsOf = () => [
      field('pe-title', 'Project name', f.title),
      isNew ? group('Finish line', h('div', { class: 'row' }, field('pe-fdate', 'Finish by', f.fdate), field('pe-ftime', 'Time', f.ftime))) : null,
      group('Belongs to', h('div', { class: 'row' }, field('pe-cat', 'Category', f.cat), field('pe-course', 'Course', f.course))),
      TB.dom.more('More options', !isNew && !!(v.effort_min || v.start_date || v.url || v.description || v.status !== 'active' || v.priority !== 2),
        h('div', { class: 'row' }, field('pe-status', 'Status', f.status), field('pe-priority', 'Priority', f.priority), field('pe-color', 'Color', f.color)),
        h('div', { class: 'row' }, field('pe-effort', 'Total hours', f.effort), field('pe-start', 'Starts', f.start)),
        field('pe-url', 'Link', f.url),
        field('pe-desc', 'Notes', f.desc))];
    // Throws a message for the form to show.
    function save() {
      const title = f.title.value.trim();
      if (!title) { f.title.setAttribute('aria-invalid', 'true'); throw new Error('Title is required.'); }
      const effort = f.effort.value ? Math.round(+f.effort.value * 60) : null;
      const row = { title, status: f.status.value, priority: +f.priority.value, color: f.color.value, category_id: f.cat.value ? +f.cat.value : null,
        course_id: f.course.value ? +f.course.value : null, effort_min: effort || null, start_date: f.start.value || null, url: f.url.value.trim(), description: f.desc.value };
      if (isNew) {
        if (f.fdate.value) {
          const m = /^(\d{2}):(\d{2})$/.exec(f.ftime.value);
          row.final = { due_date: f.fdate.value, due_min: m ? +m[1] * 60 + +m[2] : null, tz: st.settings.default_deadline_tz };
        }
        out = R.createProject(row);
      } else { R.updateProject(p.id, row); out = p.id; }
    }
    if (inPane()) return host.edit({ title: isNew ? 'New project' : 'Edit project', body: fieldsOf(), formId: 'pe-form', saveId: 'pe-save', saveLabel: isNew ? 'Create project' : 'Save', save }).then(() => out);
    return modal({
      title: isNew ? 'New project' : 'Edit project',
      build(dlg) {
        const form = h('form', { class: 'dlg-body stack', id: 'pe-form', novalidate: true }, ...fieldsOf(), err);
        form.addEventListener('submit', (e) => {
          e.preventDefault();
          try { save(); dlg.close('ok'); } catch (ex) { err.textContent = ex.message; }
        });
        dlg.append(form, h('div', { class: 'dlg-foot' }, h('span', { class: 'spacer' }), h('button', { type: 'button', class: 'btn', onclick: () => dlg.close('') }, 'Cancel'),
          h('button', { type: 'submit', class: 'btn btn-primary', id: 'pe-save', form: 'pe-form' }, isNew ? 'Create' : 'Save')));
      },
    }).then(() => out);
  }

  function fromTemplate() {
    const tpls = R.templatesAll();
    const sel = h('select', { class: 'select', id: 'pt-tpl' }, tpls.map((t, i) => h('option', { value: String(i) }, t.name)));
    const title = h('input', { class: 'input', id: 'pt-title', autocomplete: 'off', autofocus: true });
    const date = h('input', { class: 'input', id: 'pt-date', type: 'date', value: D.addDays(D.today(), 42) });
    const time = h('input', { class: 'input', id: 'pt-time', type: 'time', value: '23:59' });
    const tz = h('select', { class: 'select', id: 'pt-tz' });
    const what = h('p', { class: 'field-hint', id: 'pt-what' });
    const err = h('p', { class: 'field-error', role: 'alert' });
    const fillTz = () => {
      const t = tpls[+sel.value];
      const zs = [...new Set([t.tz || st.settings.default_deadline_tz, st.settings.default_deadline_tz, TB.tz.AOE, 'UTC'])];
      tz.replaceChildren(...zs.map((z) => h('option', { value: z }, z === TB.tz.AOE ? 'AoE (UTC−12)' : TB.tz.label(z))));
      what.textContent = t.milestones.map((m) => m.title + (m.offset ? ' (' + (m.offset > 0 ? '+' : '−') + Math.abs(m.offset) + ' d)' : ' (finish)')).join(' · ') + ' · ' + t.tasks.length + ' tasks';
      if (!title.value || tpls.some((x) => x.name === title.value)) title.value = t.name;
    };
    sel.addEventListener('change', fillTz);
    let out = null;
    const field = (id, label, el) => h('div', { class: 'field' }, h('label', { for: id }, label), el);
    const body = () => [field('pt-tpl', 'Template', sel), what, field('pt-title', 'Title', title),
      h('div', { class: 'row' }, field('pt-date', 'Finish line', date), field('pt-time', 'Time', time), field('pt-tz', 'Zone', tz))];
    function create() {
      const m = /^(\d{2}):(\d{2})$/.exec(time.value);
      if (!title.value.trim() || !D.isValid(date.value)) throw new Error('A title and a finish date, please.');
      out = R.projectFromTemplate(tpls[+sel.value], title.value.trim(), { due_date: date.value, due_min: m ? +m[1] * 60 + +m[2] : null, tz: tz.value });
      TB.undo.offer('Added "' + title.value.trim() + '"');
    }
    if (inPane()) { const pr = host.edit({ title: 'New project from a template', body: body(), saveId: 'pt-go', saveLabel: 'Create project', save: create }); fillTz(); return pr.then(() => out); }
    return modal({
      title: 'New project from a template',
      build(dlg) {
        dlg.append(h('div', { class: 'dlg-body stack' }, ...body(), err),
        h('div', { class: 'dlg-foot' }, h('span', { class: 'spacer' }), h('button', { type: 'button', class: 'btn', onclick: () => dlg.close('') }, 'Cancel'),
          h('button', { type: 'button', class: 'btn btn-primary', id: 'pt-go', onclick: () => { try { create(); dlg.close('ok'); } catch (e) { err.textContent = e.message; } } }, 'Create')));
        fillTz();
      },
    }).then(() => out);
  }
  function saveTemplate(p) {
    try { const t = R.saveProjectTemplate(p.id, p.title); TB.toast.show('Saved template "' + t.name + '": ' + t.milestones.length + ' milestones, ' + t.tasks.length + ' tasks'); } catch (e) { TB.toast.show({ text: e.message, error: true }); }
  }
  // Done / dropped: what happens to open tasks and milestones. → true when it happened.
  async function finish(p, status) {
    const open = R.projectTasks(p.id).filter((t) => t.status !== 'done').length;
    const ms = R.milestonesOf(p.id).filter((d) => DL.isOpen(d)).length;
    const what = [open ? open + ' open task' + (open === 1 ? '' : 's') : null, ms ? ms + ' open milestone' + (ms === 1 ? '' : 's') : null].filter(Boolean).join(' and ');
    let how = { status, tasks: 'inbox', milestones: status === 'done' ? 'done' : 'cancelled' };
    if (open || ms) {
      const v = await choose({ title: (status === 'done' ? 'Finish ' : 'Drop ') + p.title + '?', text: what + ' left.', buttons: [{ label: 'Cancel', value: '' },
        open ? { label: 'Tasks to the inbox', value: 'inbox' } : null, { label: open ? 'Mark them done' : status === 'done' ? 'Mark them done' : 'Cancel them', value: 'done', kind: 'primary' }].filter(Boolean) });
      if (!v) return false;
      how = { status, tasks: v === 'done' ? 'done' : 'inbox', milestones: v === 'done' && status === 'done' ? 'done' : 'cancelled' };
    }
    act(() => R.finishProject(p.id, how), (status === 'done' ? 'Finished "' : 'Dropped "') + p.title + '"');
    return true;
  }
  async function remove(p) {
    const v = await choose({ title: 'Delete ' + p.title + '?', text: 'Its tasks, blocks and milestones can stay, without the project, or go with it. One Undo brings everything back.',
      buttons: [{ label: 'Cancel', value: '' }, { label: 'Delete them too', value: 'all', kind: 'danger' }, { label: 'Keep tasks and blocks', value: 'keep', kind: 'primary' }] });
    if (!v) return false;
    if (focus === p.id) setFocus(null);
    act(() => R.deleteProject(p.id, v === 'all'), 'Deleted "' + p.title + '"');
    return true;
  }

  TB.bus.on('app:mounted', () => {
    const b = document.getElementById('btn-projects');
    if (b) { b.append(icon('folder')); b.addEventListener('click', () => open()); }
  });

  TB.projectsUI = { open, projectOf, dimmed, setFocus, projectOptions, linkCategory, edit, fromTemplate, finish, remove, scheduleTask, get focus() { return focus; } };
})();
