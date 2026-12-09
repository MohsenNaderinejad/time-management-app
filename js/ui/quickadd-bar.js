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
    };
  }

  function describe(r) {
    const parts = [];
    const chip = (text, cls, style) => h('span', { class: 'chip' + (cls ? ' ' + cls : ''), style }, text);
    if (r.kind === 'task') {
      parts.push(chip('Inbox task'));
      if (r.estimate_min) parts.push(chip('~' + D.fmtDuration(r.estimate_min)));
      if (r.due_date) parts.push(chip('due ' + D.label(r.due_date)));
    } else {
      parts.push(chip(r.kind === 'rule' ? r.repeatText : 'Block'));
      parts.push(chip(D.label(r.date) + ' · ' + D.fmtMin(r.start_min) + '–' + D.fmtMin(r.end_min), 'num'));
    }
    if (r.category) parts.push(chip(r.category.name, 'chip-cat', { '--cat': r.category.color }));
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
      if (r.kind === 'task') {
        TB.repo.createTask({ title: r.title, category_id: r.category_id, estimate_min: r.estimate_min || null, due_date: r.due_date || null });
        msg = 'Added to inbox';
      } else if (r.kind === 'block') {
        TB.repo.createBlock({ date: r.date, start_min: r.start_min, end_min: r.end_min, title: r.title, category_id: r.category_id });
        msg = 'Added ' + D.label(r.date) + ' ' + D.fmtMin(r.start_min);
      } else {
        TB.repo.createRule({ title: r.title, category_id: r.category_id, rrule: r.rrule, start_min: r.start_min, end_min: r.end_min, dtstart: r.date });
        msg = 'Added repeating block from ' + D.label(r.date);
      }
      input.value = '';
      update();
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
