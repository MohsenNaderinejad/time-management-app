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

  function taskEl(t) {
    const c = st.cat(t.category_id);
    const today = D.today();
    const overdue = t.due_date && t.due_date < today && t.status !== 'done';
    const done = t.status === 'done';
    return h('li', {
      class: 'task' + (done ? ' is-done' : ''),
      'data-task-id': done ? null : String(t.id),
      style: { '--cat': c ? c.color : null },
      title: done ? t.title : 'Drag onto the calendar to schedule',
    },
    h('input', {
      type: 'checkbox', checked: done, 'aria-label': (done ? 'Reopen ' : 'Mark done: ') + t.title, style: { marginTop: '2px' },
      onchange: (e) => R.updateTask(t.id, { status: e.target.checked ? 'done' : (R.taskHasBlocks(t.id) ? 'scheduled' : 'open') }),
    }),
    h('div', { class: 'task-main', ondblclick: () => edit(t), onclick: () => { if (TB.touch.lastType === 'touch') edit(t); } },
      h('div', { class: 'task-title' }, t.title),
      t.notes ? h('div', { class: 'task-desc' }, t.notes) : null,
      h('div', { class: 'task-meta' },
        t.priority ? h('span', { class: 'chip prio prio-' + t.priority, title: PRIORITY[t.priority] + ' priority' }, PRIORITY[t.priority]) : null,
        c ? h('span', null, c.name) : null,
        t.estimate_min ? h('span', { class: 'num' }, '~' + D.fmtDuration(t.estimate_min)) : null,
        t.due_date ? h('span', { class: overdue ? 'overdue' : '' }, (overdue ? 'Overdue · ' : 'Due ') + D.label(t.due_date)) : null,
        t.status === 'scheduled' ? h('span', { class: 'chip', style: { height: '18px' } }, 'Scheduled') : null)),
    h('div', { class: 'task-actions' },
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
            R.updateTask(t.id, { title: title.value.trim(), category_id: cat.value ? +cat.value : null, estimate_min: e2, due_date: due.value || null, notes: notes.value, priority: +prio.value, deadline_id: TB.repo.materialize(dl.value),
              project_id: proj.value ? +proj.value : null, ...((proj.value ? +proj.value : null) !== (t.project_id || null) ? { milestone_id: null } : {}) });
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
      root.replaceChildren(head, h('div', { class: 'sidebar-body' }, TB.deadlinesUI.panel()));
      if (focusedId) { const el = document.getElementById(focusedId); if (el) el.focus(); }
      return;
    }
    root.replaceChildren(
      head,
      h('div', { class: 'sidebar-body' },
        form,
        open.length ? h('ul', null, open.map(taskEl)) : h('p', { class: 'empty' }, 'Nothing here. Add a task, or type one in quick-add with no time.'),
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
    const b = document.getElementById('btn-inbox');
    if (b) { b.append(icon('inbox')); b.addEventListener('click', toggle); b.setAttribute('aria-pressed', 'true'); }
    render();
  });
  for (const evt of ['data:changed', 'db:replaced', 'deadlines:tier']) TB.bus.on(evt, () => requestAnimationFrame(render));

  TB.inbox = { render, toggle, show, get tab() { return tab; }, focusAdd: () => { if (tab !== 'inbox') setTab('inbox'); if (document.getElementById('app').dataset.sidebar !== 'open') toggle(); else document.getElementById('inbox-title').focus(); } };
})();
