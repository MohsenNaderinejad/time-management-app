// Quick-add input in the topbar with a live parse preview. Enter creates a block, task or rule.
(function () {
  'use strict';
  const { h, icon } = TB.dom;
  const D = TB.dates;
  const st = TB.state;
  let input = null, preview = null;

  function ctx() {
    const s = st.settings;
    return {
      today: D.today(),
      anchor: st.view === 'day' ? st.anchor : D.today(), // spec: today in week/month view
      categories: st.activeCategories(),
      defaultBlockMin: s.default_block_min,
      slotMin: s.slot_min,
      weekStart: s.week_start,
      workDays: s.work_days,
      deadlineTz: s.default_deadline_tz,
      projects: TB.repo.listProjects(),
    };
  }

  function describe(r) {
    const parts = [];
    const chip = (text, cls, style) => h('span', { class: 'chip' + (cls ? ' ' + cls : ''), style }, text);
    const dlText = (d) => TB.deadlines.dueText(d, Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC');
    if (r.kind === 'deadline') {
      parts.push(chip('Deadline'), chip(dlText(r.deadline), 'num'));
      if (r.effort_min) parts.push(chip('~' + D.fmtDuration(r.effort_min) + ' of work'));
    } else if (r.kind === 'task') {
      parts.push(chip(r.repeat ? 'Repeating task' : 'Inbox task'));
      if (r.repeat) parts.push(chip(r.repeatText));
      if (r.estimate_min) parts.push(chip('~' + D.fmtDuration(r.estimate_min)));
      if (r.due_date) parts.push(chip('due ' + D.label(r.due_date)));
    } else {
      parts.push(chip(r.kind === 'rule' ? r.repeatText : 'Block'));
      parts.push(chip(D.label(r.date) + ' · ' + D.fmtMin(r.start_min) + '–' + D.fmtMin(r.end_min), 'num'));
      if (r.deadline) parts.push(chip('for deadline ' + dlText(r.deadline), 'num'));
    }
    if (r.category) parts.push(chip(r.category.name, 'chip-cat', { '--cat': r.category.color }));
    if (r.project) parts.push(chip((r.kind === 'deadline' ? 'Milestone of ' : '') + r.project.title, 'chip-cat', { '--cat': r.project.color }));
    parts.push(h('span', null, '“' + r.title + '”'));
    for (const w of r.warnings) parts.push(h('span', { class: 'warn' }, w));
    parts.push(h('span', { class: 'hint' }, 'Enter to add · Esc to clear'));
    return parts;
  }

  function update() {
    const v = input.value.trim();
    if (!v) { preview.hidden = true; input.removeAttribute('aria-invalid'); return null; }
    const r = TB.quickadd.parse(v, ctx());
    preview.hidden = false;
    if (!r.ok) {
      input.setAttribute('aria-invalid', 'true');
      preview.replaceChildren(h('span', { class: 'err' }, r.error), h('span', { class: 'hint' }, 'Example: OS study 14:00-16:00 #os · press ? for the grammar'));
    } else {
      input.removeAttribute('aria-invalid');
      preview.replaceChildren(...describe(r));
    }
    return r;
  }

  function submit() {
    const r = update();
    if (!r || !r.ok) return;
    try {
      let msg;
      if (r.kind === 'deadline') {
        TB.repo.createDeadline(Object.assign({ title: r.title, category_id: r.category_id, effort_min: r.effort_min || null, project_id: r.project_id }, r.project_id ? { kind: 'milestone' } : {}, r.deadline));
        msg = 'Added deadline';
      } else if (r.kind === 'task') {
        const t = { title: r.title, category_id: r.category_id, estimate_min: r.estimate_min || null, due_date: r.due_date || null, project_id: r.project_id };
        if (r.repeat) TB.repo.group({ kind: 'create', label: 'Added repeating task "' + r.title + '"' }, () => TB.repo.setTaskRepeat(TB.repo.createTask(t), r.repeat));
        else TB.repo.createTask(t);
        msg = 'Added to inbox';
      } else if (r.kind === 'block') {
        const b = { date: r.date, start_min: r.start_min, end_min: r.end_min, title: r.title, category_id: r.category_id, project_id: r.project_id };
        if (r.deadline) TB.repo.group({ kind: 'create', label: 'Added "' + r.title + '" and its deadline' }, () =>
          TB.repo.createBlock(Object.assign(b, { deadline_id: TB.repo.createDeadline(Object.assign({ title: r.title, category_id: r.category_id, project_id: r.project_id }, r.deadline)) })));
        else TB.repo.createBlock(b);
        msg = 'Added ' + D.label(r.date) + ' ' + D.fmtMin(r.start_min);
      } else {
        TB.repo.createRule({ title: r.title, category_id: r.category_id, project_id: r.project_id, rrule: r.rrule, until: r.until, count: r.count, start_min: r.start_min, end_min: r.end_min, dtstart: r.date });
        msg = 'Added repeating block from ' + D.label(r.date);
      }
      input.value = '';
      update();
      if (r.kind === 'deadline') { TB.toast.show({ text: msg, action: { label: 'Show', run: () => TB.inbox.show('deadlines') } }); return; }
      const visible = r.kind !== 'task' && st.dates().includes(r.date);
      TB.toast.show(r.kind === 'task' || visible ? msg : { text: msg, action: { label: 'Show', run: () => st.setAnchor(r.date) } });
    } catch (e) {
      preview.hidden = false;
      preview.replaceChildren(h('span', { class: 'err' }, e.message));
    }
  }

  TB.bus.on('app:mounted', () => {
    const host = document.getElementById('quickadd');
    input = h('input', {
      class: 'input', id: 'quickadd-input', type: 'text', autocomplete: 'off', spellcheck: 'false',
      placeholder: 'Quick add: Read paper @tom 9am ~90m #rl', 'aria-label': 'Quick add', 'aria-describedby': 'quickadd-preview',
    });
    preview = h('div', { class: 'quickadd-preview', id: 'quickadd-preview', role: 'status', 'aria-live': 'polite', hidden: true });
    input.addEventListener('input', update);
    input.addEventListener('focus', update);
    input.addEventListener('blur', () => { preview.hidden = true; });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); submit(); }
      else if (e.key === 'Escape') { e.preventDefault(); input.value = ''; update(); input.blur(); }
    });
    const ic = icon('zap');
    ic.classList.add('quickadd-icon');
    host.append(ic, input, preview);
  });

  TB.quickaddBar = { focus: () => { input.focus(); input.select(); } };
})();
