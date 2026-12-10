// Inbox sidebar: unscheduled tasks. Drag a task onto the grid (drag.js) or press "Schedule".
(function () {
  'use strict';
  const { h, icon, modal } = TB.dom;
  const D = TB.dates;
  const R = TB.repo;
  const st = TB.state;
  let root = null;
  let showDone = false;
  // Draft of the add form survives re-renders.
  const draft = { title: '', category: '', estimate: '', due: '', priority: '0', description: '' };
  const PRIORITY = ['None', 'Low', 'Medium', 'High'];

  function categorySelect(id, value, label) {
    return h('select', { class: 'select', id, 'aria-label': label },
      h('option', { value: '' }, 'No category'),
      st.activeCategories().map((c) => h('option', { value: String(c.id), selected: String(c.id) === String(value) }, c.name)));
  }

  function prioritySelect(id, value) {
    return h('select', { class: 'select', id, 'aria-label': 'Priority' },
      PRIORITY.map((label, i) => h('option', { value: String(i), selected: String(i) === String(value) }, i ? label + ' priority' : 'No priority')));
  }

  function parseEstimate(v) {
    v = String(v || '').trim();
    if (!v) return null;
    const n = Math.round(+v);
    return n > 0 ? n : NaN;
  }

  // Right-hand pill: "3d late", "Today", "Tomorrow", "Fri", "22 Dec".
  function dueShort(due, today) {
    const n = D.diffDays(today, due);
    if (n < 0) return -n + 'd late';
    if (n === 0) return 'Today';
    if (n === 1) return 'Tomorrow';
    if (n < 7) return D.DOW_SHORT[D.dow(due)];
    return D.label(due).replace(/^\S+ /, ''); // drop the weekday
  }
  // Groups by due date, like the deadlines; folded state remembered on this device.
  const TGROUPS = [['overdue', 'Overdue'], ['today', 'Today'], ['week', 'Next 7 days'], ['later', 'Later'], ['none', 'No date']];
  const tfolded = new Set((() => { try { return JSON.parse(localStorage.getItem('tb.inbox.folded')) || []; } catch (_) { return []; } })());
  function taskGroups(open) {
    const today = D.today();
    const key = (t) => !t.due_date ? 'none' : t.due_date < today ? 'overdue' : t.due_date === today ? 'today' : D.diffDays(today, t.due_date) <= 7 ? 'week' : 'later';
    const by = new Map(TGROUPS.map(([k]) => [k, []]));
    for (const t of open) by.get(key(t)).push(t);
    for (const k of ['overdue', 'today', 'week', 'later']) by.get(k).sort((a, b) => (a.due_date < b.due_date ? -1 : a.due_date > b.due_date ? 1 : 0));
    const used = TGROUPS.filter(([k]) => by.get(k).length);
    if (used.length === 1 && used[0][0] === 'none') return [h('ul', { class: 'task-list' }, open.map(taskEl))]; // nothing dated: no headers
    return used.map(([k, label]) => {
      const isFold = tfolded.has(k);
      const fold = () => { if (isFold) tfolded.delete(k); else tfolded.add(k); try { localStorage.setItem('tb.inbox.folded', JSON.stringify([...tfolded])); } catch (_) { /* private mode */ } render(); };
      return h('section', { class: 'dl-group', 'data-group': k, 'aria-label': label },
        h('div', { class: 'dl-group-head' + (k === 'overdue' ? ' is-overdue' : '') },
          h('button', { type: 'button', class: 'dl-group-toggle', 'aria-expanded': String(!isFold), onclick: fold },
            icon(isFold ? 'right' : 'down', 14), h('span', null, label), h('span', { class: 'dl-count num' }, String(by.get(k).length)))),
        isFold ? null : h('ul', { class: 'task-list' }, by.get(k).map(taskEl)));
    });
  }

  function taskEl(t) {
    const c = st.cat(t.category_id);
    const today = D.today();
    const overdue = t.due_date && t.due_date < today && t.status !== 'done';
    const done = t.status === 'done';
    const rule = t.rule_id ? R.getRule(t.rule_id) : null;
    return h('li', {
      class: 'task' + (done ? ' is-done' : ''),
      'data-task-id': done ? null : String(t.id),
      style: { '--cat': c ? c.color : null },
      title: done ? t.title : 'Drag onto the calendar to schedule',
    },
    h('input', {
      type: 'checkbox', checked: done, 'aria-label': (done ? 'Reopen ' : 'Mark done: ') + t.title, style: { marginTop: '2px' },
      onchange: (e) => complete(t, e.target.checked),
    }),
    h('div', { class: 'task-main', ondblclick: () => edit(t), onclick: () => { if (TB.touch.lastType === 'touch') edit(t); } },
      h('div', { class: 'task-title' }, t.title),
      t.notes ? h('div', { class: 'task-desc' }, t.notes) : null,
      h('div', { class: 'task-meta' },
        t.priority >= 3 ? h('span', { class: 'chip prio prio-' + t.priority, title: PRIORITY[t.priority] + ' priority' }, PRIORITY[t.priority] + ' priority') : null,
        c ? h('span', null, c.name) : null,
        t.estimate_min ? h('span', { class: 'num' }, '~' + D.fmtDuration(t.estimate_min)) : null,
        t.due_date && done ? h('span', null, 'Due ' + D.label(t.due_date)) : null,
        t.status === 'scheduled' ? h('span', { class: 'chip', style: { height: '18px' } }, 'Scheduled') : null,
        rule ? h('span', { class: 'task-repeat', title: 'Repeats: ' + TB.rrule.toText(rule) + (rule.mode === 'after_completion' ? ', after completion' : '') }, icon('repeat', 12), ' ', TB.rrule.toText(rule)) : null)),
    t.due_date && !done ? h('span', { class: 'chip task-due num' + (overdue ? ' is-late' : ''), title: 'Due ' + D.label(t.due_date, { year: true }) }, dueShort(t.due_date, today)) : null,
    h('div', { class: 'task-actions' },
      rule && !done ? h('button', { type: 'button', class: 'btn btn-ghost btn-icon btn-sm task-skip', 'aria-label': 'Skip this time: ' + t.title, title: 'Skip this time (moves to the next date)', onclick: () => skip(t) }, icon('right')) : null,
      done ? null : h('button', { type: 'button', class: 'btn btn-ghost btn-icon btn-sm', 'aria-label': 'Schedule ' + t.title, title: 'Schedule (keyboard alternative to dragging)', onclick: () => schedule(t) }, icon('calendar')),
      h('button', { type: 'button', class: 'btn btn-ghost btn-icon btn-sm', 'aria-label': 'Edit ' + t.title, title: 'Edit', onclick: () => edit(t) }, icon('edit')),
      h('button', { type: 'button', class: 'btn btn-ghost btn-icon btn-sm btn-danger', 'aria-label': 'Delete ' + t.title, title: 'Delete', onclick: () => del(t) }, icon('trash'))));
  }

  // Prefill a block at the next free slot (from now if the day is today), looking up to two weeks ahead.
  function schedule(t) {
    const s = st.settings;
    const dur = t.estimate_min || s.default_block_min;
    const today = D.today();
    let date = st.view === 'month' || st.anchor < today ? today : st.anchor;
    let start = null;
    for (let i = 0; i < 14 && start === null; i++, date = D.addDays(date, 1)) {
      start = TB.stats.nextFree(st.occurrences(date, date), date === today ? D.nowMin() : 0, dur, s.day_start_hour * 60, s.day_end_hour * 60, s.slot_min);
      if (start !== null) break;
    }
    if (start === null) { date = st.anchor; start = Math.min(s.day_start_hour * 60, 1440 - dur); } // no gap: let the human pick
    TB.blocks.openNew({ date, start_min: start, end_min: Math.min(start + dur, 1440), title: t.title, category_id: t.category_id, notes: t.notes, task_id: t.id });
  }

  // A repeating task moves to its next date instead of leaving the list (PROMPTv3 6.8).
  function complete(t, checked) {
    try {
      R.updateTask(t.id, { status: checked ? 'done' : (R.taskHasBlocks(t.id) ? 'scheduled' : 'open') });
      if (checked && t.rule_id) {
        const n = R.getTask(t.id);
        TB.undo.offer(n.status === 'done' ? '"' + t.title + '" done; that was the last one' : '"' + t.title + '" done. Next: ' + D.label(n.due_date));
      }
    } catch (e) { TB.app.fail(e); }
  }
  function skip(t) {
    try {
      R.skipTask(t.id);
      const n = R.getTask(t.id);
      TB.undo.offer(n.status === 'done' ? 'Skipped; "' + t.title + '" has no more dates' : 'Skipped. Next: ' + D.label(n.due_date));
    } catch (e) { TB.app.fail(e); }
  }

  // Repeat picker for the task form: presets from the due date, Custom…, and the task's current rule.
  function repeatPicker(t) {
    const rule = t.rule_id ? R.getRule(t.rule_id) : null;
    let custom = rule ? { rrule: rule.rrule, until: rule.until, count: rule.count } : null;
    const sel = h('select', { class: 'select', id: 'te-repeat' });
    const mode = h('input', { type: 'checkbox', id: 'te-repeat-after', checked: !!(rule && rule.mode === 'after_completion') });
    const modeRow = h('label', { class: 'check', for: 'te-repeat-after' }, mode, h('span', null, 'Count from when I finish it', h('span', { class: 'field-hint' }, ' (every! in quick-add)')));
    const start = () => (document.getElementById('te-due') || {}).value || t.due_date || D.today();
    function fill() {
      const list = TB.repeatDialog.presets(start());
      const cur = custom && !list.some((p) => p.rrule === custom.rrule && !custom.until && !custom.count) ? custom : null;
      sel.replaceChildren(...list.map((p) => h('option', { value: p.rrule, selected: custom ? p.rrule === custom.rrule && !cur : p.rrule === '' }, p.label)),
        cur ? h('option', { value: '=cur', selected: true }, TB.rrule.toText(Object.assign({ dtstart: start() }, cur))) : null,
        h('option', { value: '=custom' }, 'Custom…'));
      modeRow.hidden = !sel.value;
    }
    sel.addEventListener('change', async () => {
      if (sel.value === '=custom') {
        const r = await TB.repeatDialog.open(Object.assign({ date: start() }, custom || {}));
        if (r) custom = { rrule: r.rrule, until: r.until || null, count: r.count || null };
        fill();
        if (custom) sel.value = [...sel.options].some((o) => o.value === '=cur') ? '=cur' : custom.rrule;
      } else custom = sel.value && sel.value !== '=cur' ? { rrule: sel.value, until: null, count: null } : sel.value ? custom : null;
      modeRow.hidden = !sel.value;
    });
    fill();
    return {
      el: h('div', { class: 'field' }, h('label', { for: 'te-repeat' }, 'Repeat'), sel, modeRow,
        rule ? h('button', { type: 'button', class: 'btn btn-sm', id: 'te-series-options', style: { alignSelf: 'flex-start' }, onclick: () => TB.series.open(rule.id) }, 'Pause, skip or add dates…') : null),
      refill: fill,
      // → undefined (no change), null (stop) or { rrule, mode, until, count }
      value() {
        const r = sel.value ? Object.assign({}, custom, { mode: mode.checked ? 'after_completion' : 'schedule' }) : null;
        if (!rule) return r || undefined;
        if (!r) return null;
        const same = r.rrule === rule.rrule && r.mode === rule.mode && (r.until || null) === rule.until && (r.count || null) === rule.count;
        return same ? undefined : r;
      },
    };
  }

  function del(t) {
    try {
      R.deleteTask(t.id);
      TB.undo.offer('Deleted task "' + t.title + '"');
    } catch (e) { TB.app.fail(e); }
  }

  function edit(t) {
    const title = h('input', { class: 'input', id: 'te-title', value: t.title, autofocus: true });
    const cat = categorySelect('te-cat', t.category_id, 'Category');
    const est = h('input', { class: 'input', id: 'te-est', type: 'number', min: '1', value: t.estimate_min || '' });
    const due = h('input', { class: 'input', id: 'te-due', type: 'date', value: t.due_date || '' });
    const prio = prioritySelect('te-prio', t.priority);
    const dl = h('select', { class: 'select', id: 'te-deadline' }, TB.deadlinesUI.deadlineOptions(t.deadline_id || null));
    const proj = h('select', { class: 'select', id: 'te-project' }, TB.projectsUI.projectOptions(t.project_id || null));
    TB.projectsUI.linkCategory(proj, cat);
    const notes = h('textarea', { class: 'textarea', id: 'te-notes', rows: '5' }, t.notes);
    const err = h('p', { class: 'field-error', role: 'alert' });
    const rep = repeatPicker(t);
    due.addEventListener('change', () => rep.refill()); // preset labels follow the date
    return modal({
      title: 'Edit task',
      build(dlg) {
        const form = h('form', { class: 'dlg-body stack', id: 'te-form' },
          h('div', { class: 'field' }, h('label', { for: 'te-title' }, 'Title'), title),
          h('div', { class: 'row' },
            h('div', { class: 'field' }, h('label', { for: 'te-cat' }, 'Category'), cat),
            h('div', { class: 'field' }, h('label', { for: 'te-prio' }, 'Priority'), prio)),
          h('div', { class: 'row' },
            h('div', { class: 'field' }, h('label', { for: 'te-est' }, 'Estimate (min)'), est),
            h('div', { class: 'field' }, h('label', { for: 'te-due' }, 'Due'), due)),
          rep.el,
          h('div', { class: 'field' }, h('label', { for: 'te-project' }, 'Project'), proj),
          h('div', { class: 'field' }, h('label', { for: 'te-deadline' }, 'Work for deadline'), dl, h('span', { class: 'field-hint' }, 'Its blocks count toward the deadline unless they name another one')),
          h('div', { class: 'field' }, h('label', { for: 'te-notes' }, 'Description'), notes),
          err);
        form.addEventListener('submit', (e) => {
          e.preventDefault();
          const e2 = parseEstimate(est.value);
          if (!title.value.trim()) { err.textContent = 'Title is required.'; return; }
          if (Number.isNaN(e2)) { err.textContent = 'Estimate must be a positive number of minutes.'; return; }
          try {
            const repeat = rep.value();
            R.group({ kind: 'edit', label: 'Edited task "' + title.value.trim() + '"' }, () => {
              R.updateTask(t.id, { title: title.value.trim(), category_id: cat.value ? +cat.value : null, estimate_min: e2, due_date: due.value || null, notes: notes.value, priority: +prio.value, deadline_id: TB.repo.materialize(dl.value),
                project_id: proj.value ? +proj.value : null, ...((proj.value ? +proj.value : null) !== (t.project_id || null) ? { milestone_id: null } : {}) });
              if (repeat !== undefined) R.setTaskRepeat(t.id, repeat);
            });
            dlg.close('ok');
          } catch (ex) { err.textContent = ex.message; }
        });
        dlg.append(form, h('div', { class: 'dlg-foot' }, h('span', { class: 'spacer' }),
          h('button', { type: 'button', class: 'btn', onclick: () => dlg.close('') }, 'Cancel'),
          h('button', { type: 'submit', class: 'btn btn-primary', form: 'te-form' }, 'Save')));
      },
    });
  }

  function render() {
    if (!root) return;
    const focusedId = document.activeElement && root.contains(document.activeElement) ? document.activeElement.id : null;
    const tasks = R.listTasks();
    const open = tasks.filter((t) => t.status !== 'done');
    const done = tasks.filter((t) => t.status === 'done');

    const title = h('input', { class: 'input', id: 'inbox-title', placeholder: 'Add a task…', value: draft.title, autocomplete: 'off', maxlength: '200', oninput: (e) => { draft.title = e.target.value; } });
    const cat = categorySelect('inbox-cat', draft.category, 'Category');
    cat.addEventListener('change', () => { draft.category = cat.value; });
    const est = h('input', { class: 'input', id: 'inbox-est', type: 'number', min: '1', placeholder: 'min', value: draft.estimate, 'aria-label': 'Estimate in minutes', oninput: (e) => { draft.estimate = e.target.value; } });
    const due = h('input', { class: 'input', id: 'inbox-due', type: 'date', value: draft.due, 'aria-label': 'Due date', oninput: (e) => { draft.due = e.target.value; } });
    const prio = prioritySelect('inbox-prio', draft.priority);
    prio.addEventListener('change', () => { draft.priority = prio.value; });
    const desc = h('textarea', { class: 'textarea', id: 'inbox-desc', rows: '2', placeholder: 'Description (optional)', 'aria-label': 'Description', oninput: (e) => { draft.description = e.target.value; } }, draft.description);
    // Ctrl/Cmd+Enter adds from the description box (plain Enter makes a new line).
    desc.addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); form.requestSubmit(); } });
    const err = h('p', { class: 'field-error', role: 'alert' });
    const form = h('form', { class: 'inbox-form' },
      h('label', { class: 'sr-only', for: 'inbox-title' }, 'New task title'),
      h('div', { class: 'row' }, title, h('button', { type: 'submit', class: 'btn btn-primary btn-icon', 'aria-label': 'Add task' }, icon('plus'))),
      // Details stay folded until you start typing (CSS), so the inbox opens calm.
      h('div', { class: 'inbox-details' }, desc, h('div', { class: 'row' }, cat, prio), h('div', { class: 'row' }, est, due)),
      err);
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const t = draft.title.trim();
      const estimate = parseEstimate(draft.estimate);
      if (!t) { title.focus(); return; }
      if (Number.isNaN(estimate)) { err.textContent = 'Estimate must be a positive number of minutes.'; return; }
      try {
        R.createTask({ title: t, category_id: draft.category ? +draft.category : null, estimate_min: estimate, due_date: draft.due || null, notes: draft.description.trim(), priority: +draft.priority });
        // Category and priority stay selected for the next task; the rest resets.
        Object.assign(draft, { title: '', estimate: '', due: '', description: '' });
        requestAnimationFrame(() => { const el = document.getElementById('inbox-title'); if (el) el.focus(); });
      } catch (ex) { err.textContent = ex.message; }
    });

    const dlCount = TB.deadlinesUI.openCount();
    const tabBtn = (id, label, n, key) => h('button', { type: 'button', id: 'tab-' + id, 'aria-pressed': String(tab === id), title: label + ' (' + key + ')',
      onclick: () => setTab(id) }, label, ' ', h('span', { class: 'faint num' }, String(n)));
    const head = h('div', { class: 'sidebar-head' },
      h('h2', { class: 'sr-only' }, tab === 'deadlines' ? 'Deadlines' : 'Inbox'),
      h('div', { class: 'seg sidebar-tabs', role: 'group', 'aria-label': 'Sidebar' }, tabBtn('inbox', 'Inbox', open.length, 'i'), tabBtn('deadlines', 'Deadlines', dlCount, 'u')),
      h('button', { type: 'button', class: 'btn btn-ghost btn-icon btn-sm', 'aria-label': 'Hide sidebar', title: 'Hide (i)', onclick: toggle }, icon('x')));
    root.setAttribute('aria-label', tab === 'deadlines' ? 'Deadlines' : 'Inbox');
    if (tab === 'deadlines') {
      root.replaceChildren(resizeHandle(), head, h('div', { class: 'sidebar-body' }, TB.deadlinesUI.panel()));
      if (focusedId) { const el = document.getElementById(focusedId); if (el) el.focus(); }
      return;
    }
    root.replaceChildren(
      resizeHandle(),
      head,
      h('div', { class: 'sidebar-body' },
        form,
        open.length ? taskGroups(open) : h('p', { class: 'empty' }, 'Nothing here. Add a task, or type one in quick-add with no time.'),
        done.length ? h('div', { class: 'inbox-section-title' },
          h('span', null, 'Done · ' + done.length),
          h('button', { type: 'button', class: 'btn btn-ghost btn-sm', 'aria-expanded': String(showDone), onclick: () => { showDone = !showDone; render(); } }, showDone ? 'Hide' : 'Show')) : null,
        showDone && done.length ? h('ul', null, done.map(taskEl)) : null));
    if (focusedId) { const el = document.getElementById(focusedId); if (el) el.focus(); }
  }

  // Sidebar tab: 'inbox' | 'deadlines', remembered per device.
  let tab = (() => { try { return localStorage.getItem('tb.sidebarTab') === 'deadlines' ? 'deadlines' : 'inbox'; } catch (_) { return 'inbox'; } })();
  function setTab(t) {
    tab = t;
    try { localStorage.setItem('tb.sidebarTab', t); } catch (_) { /* private mode */ }
    render();
    const b = document.getElementById('tab-' + t);
    if (b) b.focus();
  }
  // i / u: open the sidebar on that tab; the same key again hides it.
  function show(t) {
    const isOpen = document.getElementById('app').dataset.sidebar === 'open';
    if (isOpen && tab === t) return toggle();
    if (tab !== t) { tab = t; try { localStorage.setItem('tb.sidebarTab', t); } catch (_) { /* private mode */ } render(); }
    if (!isOpen) toggle();
  }

  // Resizable side panel (desktop): drag the left edge, arrow keys on the handle, double-click resets. Remembered here.
  const W_MIN = 280, W_MAX = 560, W_DEF = 320;
  const clampW = (w) => Math.round(Math.max(W_MIN, Math.min(W_MAX, Math.min(w, window.innerWidth * 0.5))));
  function setWidth(w, save) {
    w = clampW(w);
    document.getElementById('app').style.setProperty('--sidebar-w', w + 'px');
    if (save) try { localStorage.setItem('tb.sidebarW', String(w)); } catch (_) { /* private mode */ }
    return w;
  }
  function resizeHandle() {
    const cur = () => root.getBoundingClientRect().width;
    const el = h('div', { class: 'sidebar-resize', role: 'separator', tabindex: '0', 'aria-orientation': 'vertical', 'aria-label': 'Resize panel',
      'aria-valuemin': String(W_MIN), 'aria-valuemax': String(W_MAX), 'aria-valuenow': String(Math.round(cur() || W_DEF)), title: 'Drag to resize · double-click to reset' });
    el.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      el.setPointerCapture(e.pointerId);
      const x0 = e.clientX, w0 = cur();
      document.body.classList.add('is-resizing');
      const move = (ev) => setWidth(w0 + (x0 - ev.clientX), false);
      const up = (ev) => { el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); document.body.classList.remove('is-resizing'); el.setAttribute('aria-valuenow', String(setWidth(w0 + (x0 - ev.clientX), true))); };
      el.addEventListener('pointermove', move);
      el.addEventListener('pointerup', up);
    });
    el.addEventListener('dblclick', () => el.setAttribute('aria-valuenow', String(setWidth(W_DEF, true))));
    el.addEventListener('keydown', (e) => {
      const d = e.key === 'ArrowLeft' ? 24 : e.key === 'ArrowRight' ? -24 : 0;
      if (!d) return;
      e.preventDefault();
      el.setAttribute('aria-valuenow', String(setWidth(cur() + d, true)));
    });
    return el;
  }

  function toggle() {
    const app = document.getElementById('app');
    const open = app.dataset.sidebar !== 'open';
    app.dataset.sidebar = open ? 'open' : 'closed';
    const b = document.getElementById('btn-inbox');
    if (b) b.setAttribute('aria-pressed', String(open));
    if (open && !TB.device.isPhone) { const el = document.getElementById(tab === 'deadlines' ? 'tab-deadlines' : 'inbox-title'); if (el) el.focus(); } // no surprise keyboard on phones
    else if (root.contains(document.activeElement) && b) b.focus();
  }

  TB.bus.on('app:mounted', () => {
    root = document.getElementById('inbox');
    try { const w = +localStorage.getItem('tb.sidebarW'); if (w && !TB.device.isPhone) setWidth(w, false); } catch (_) { /* private mode */ }
    const b = document.getElementById('btn-inbox');
    if (b) { b.append(icon('inbox')); b.addEventListener('click', toggle); b.setAttribute('aria-pressed', 'true'); }
    render();
  });
  for (const evt of ['data:changed', 'db:replaced', 'deadlines:tier']) TB.bus.on(evt, () => requestAnimationFrame(render));

  TB.inbox = { render, toggle, show, get tab() { return tab; }, focusAdd: () => { if (tab !== 'inbox') setTab('inbox'); if (document.getElementById('app').dataset.sidebar !== 'open') toggle(); else document.getElementById('inbox-title').focus(); } };
})();
