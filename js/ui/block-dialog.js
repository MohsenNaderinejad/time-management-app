// Block create/edit dialog and every block mutation that starts in the UI
// (drag commits, status toggles, deletes with undo, recurrence scope prompts).
(function () {
  'use strict';
  const { h, icon, modal, choose } = TB.dom;
  const D = TB.dates;
  const st = TB.state;
  const R = TB.repo;

  const toTime = (m) => D.fmtMin(m === 1440 ? 0 : m);
  function fromTime(v, isEnd) {
    const m = /^(\d{2}):(\d{2})$/.exec(v || '');
    if (!m) return null;
    const min = +m[1] * 60 + +m[2];
    return isEnd && min === 0 ? 1440 : min;
  }

  function ruleText(rule) {
    if (!rule) return '';
    return 'Repeats: ' + TB.rrule.toText(rule, { jalali: true }) + ' · from ' + D.label(rule.dtstart, { year: true });
  }

  function categoryOptions(selectedId) {
    const opts = st.categories.filter((c) => !c.archived || c.id === selectedId);
    return [h('option', { value: '' }, 'No category')].concat(opts.map((c) => h('option', { value: String(c.id), selected: c.id === selectedId }, c.name + (c.archived ? ' (archived)' : ''))));
  }

  // ---------- Scope prompt for recurring occurrences (PROMPTv3 6.6) ----------
  // Returns 'only' | 'following' | 'all' | '' (cancelled). A new repeat pattern has no "only this".
  async function askScope(occ, verb, patch) {
    const rule = R.getRule(occ.rule_id);
    const sc = R.scopesFor(occ, patch);
    const pattern = !!(patch && patch.rrule !== undefined);
    const danger = verb === 'Delete' ? 'danger' : undefined;
    const buttons = [{ label: 'Cancel', value: '' }];
    if (sc.following) buttons.push({ label: 'This and following', value: 'following', kind: danger });
    if (sc.all) buttons.push({ label: sc.first ? 'All' : 'All, past ones too', value: 'all', kind: danger });
    if (!pattern) buttons.push({ label: 'Only this', value: 'only', kind: 'primary' });
    else if (buttons.length > 1) buttons[buttons.length - 1].kind = 'primary';
    const v = await choose({ title: verb + ' recurring block', text: ruleText(rule) + '.' + (sc.reason ? ' ' + sc.reason : ''), buttons });
    if (v !== 'all' || verb === 'Delete' || rule.dtstart >= D.today()) return v;
    const orphans = R.orphansIfAll(occ, patch || {});
    const ok = await TB.dom.confirm('Change every occurrence?', 'Also changes past occurrences.' +
      (orphans ? ' ' + orphans + ' edited occurrence' + (orphans === 1 ? ' no longer fits' : 's no longer fit') + ' the new pattern and become' + (orphans === 1 ? 's a one-off block.' : ' one-off blocks.') : ''), 'Change all');
    return ok ? v : '';
  }

  // ---------- Mutations ----------
  // Apply field changes to an occurrence. Resolves true if something was saved.
  // opts.bump: Shift-drop, bump whatever the moved block lands on without asking.
  async function applyChange(occ, patch, opts) {
    opts = opts || {};
    const moving = ['date', 'start_min', 'end_min'].some((k) => patch[k] !== undefined && patch[k] !== occ[k]);
    if (moving && TB.swap.isLocked(occ) && !opts.unlocking) {
      const cls = occ.source === 'class';
      if (!(await TB.dom.confirm(cls ? 'Locked (class). Move anyway?' : 'Locked. Move anyway?', cls ? 'Only this session moves.' : 'It stays locked at its new time.', 'Move'))) return false;
    }
    if (occ.source === 'class') return TB.semesterUI.applyChange(occ, patch);
    try {
      let scope = 'only';
      if (occ.rule_id) {
        const onlyStatus = Object.keys(patch).length === 1 && patch.status !== undefined;
        scope = onlyStatus ? 'only' : await askScope(occ, 'Edit', patch);
        if (!scope) return false;
      }
      const write = () => (occ.rule_id ? R.saveOccurrence(occ, patch, scope) : R.updateBlock(occ.id, patch));
      const X = Object.assign({}, occ, patch);
      if (moving && X.status === 'planned') {
        const ch = await TB.swapUI.overlapChoice(X, opts.bump);
        if (!ch) return false;
        if (ch.how === 'bump') return TB.swapUI.withBump(X, ch.plan, write);
      }
      write();
      return true;
    } catch (e) {
      TB.app.fail(e);
      return false;
    }
  }

  function offerTaskDone(occ) {
    if (!occ.task_id) return;
    const task = R.getTask(occ.task_id);
    if (!task || task.status === 'done') return;
    TB.toast.show({ text: 'Block done. "' + task.title + '" is linked to it.', action: { label: 'Mark task done too', run: () => R.updateTask(task.id, { status: 'done' }) } });
  }

  async function setStatus(occ, status) {
    if (await applyChange(occ, { status }) && status === 'done') offerTaskDone(occ);
  }
  const toggleDone = (occ) => setStatus(occ, occ.status === 'done' ? 'planned' : 'done');

  async function remove(occ) {
    if (occ.source === 'class') return TB.semesterUI.remove(occ);
    let scope = 'only';
    if (occ.rule_id) {
      scope = await askScope(occ, 'Delete');
      if (!scope) return false;
    }
    try {
      R.deleteOccurrence(occ, scope);
      if (st.selected === occ.key) st.select(null);
      TB.undo.offer('Deleted "' + occ.title + '"');
      return true;
    } catch (e) {
      TB.app.fail(e);
      return false;
    }
  }

  // A task dropped on the grid; landing on planned blocks asks to bump them like a move does (opts.bump: Shift-drop).
  async function createFromTask(task, cur, opts) {
    const write = () => R.createBlock({ date: cur.date, start_min: cur.start_min, end_min: cur.end_min, title: task.title, category_id: task.category_id, task_id: task.id, notes: task.notes || '' });
    const X = Object.assign({ key: 'new', title: task.title, status: 'planned' }, cur);
    const ch = await TB.swapUI.overlapChoice(X, opts && opts.bump);
    if (!ch) return;
    if (ch.how === 'bump') return TB.swapUI.withBump(X, ch.plan, write);
    try { write(); } catch (e) { TB.app.fail(e); }
  }

  // ---------- Dialog ----------
  function open(occ, prefill) {
    const isNew = !occ;
    const v = occ || Object.assign({ title: '', notes: '', category_id: null, status: 'planned' }, prefill);
    const rule = occ && occ.rule_id ? R.getRule(occ.rule_id) : null;
    const task = occ && occ.task_id ? R.getTask(occ.task_id) : null;

    const f = {
      title: h('input', { class: 'input', id: 'bd-title', value: v.title, autofocus: true, required: true, maxlength: '200', autocomplete: 'off' }),
      date: h('input', { class: 'input', id: 'bd-date', type: 'date', value: v.date, required: true }),
      start: h('input', { class: 'input', id: 'bd-start', type: 'time', value: toTime(v.start_min), step: '60', required: true }),
      end: h('input', { class: 'input', id: 'bd-end', type: 'time', value: toTime(v.end_min), step: '60', required: true }),
      cat: h('select', { class: 'select', id: 'bd-cat' }, categoryOptions(v.category_id)),
      notes: h('textarea', { class: 'textarea', id: 'bd-notes', rows: '3' }, v.notes),
      repeat: h('select', { class: 'select', id: 'bd-repeat' }),
      // One-off blocks only: a link set on one occurrence would be lost by a series edit.
      project: h('select', { class: 'select', id: 'bd-project' }, TB.projectsUI.projectOptions(rule ? rule.project_id || null : v.project_id || null)),
      locked: h('input', { type: 'checkbox', id: 'bd-locked', checked: !!(rule ? rule.locked : v.locked) }),
      deadline: rule ? null : h('select', { class: 'select', id: 'bd-deadline' }, TB.deadlinesUI.deadlineOptions(v.deadline_id || null)),
    };
    // Repeat: presets for the start date + Custom… for a new or one-off block; "Change…" for a series.
    let custom = null;   // { rrule, count, until } from the Custom dialog
    let pattern = null;  // a series' new pattern, set by Change…
    const repeatText = h('span', { class: 'field-hint', id: 'bd-repeat-text' });
    function fillPresets() {
      const keep = f.repeat.value;
      const list = TB.repeatDialog.presets(D.isValid(f.date.value) ? f.date.value : v.date);
      f.repeat.replaceChildren(...list.map((p) => h('option', { value: p.id }, p.label)),
        custom ? h('option', { value: 'custom' }, TB.rrule.toText(Object.assign({ dtstart: f.date.value }, custom))) : null,
        h('option', { value: 'pick' }, 'Custom…'));
      f.repeat.value = [...f.repeat.options].some((o) => o.value === keep) ? keep : custom ? 'custom' : '';
    }
    async function pickCustom(prev) {
      const r = await TB.repeatDialog.open(Object.assign({ date: f.date.value }, custom || {}));
      if (r) custom = r;
      fillPresets();
      f.repeat.value = r ? 'custom' : prev;
    }
    function repeatValue() {
      if (f.repeat.value === 'custom') return custom;
      const p = TB.repeatDialog.presets(f.date.value).find((x) => x.id === f.repeat.value);
      return p && p.rrule ? { rrule: p.rrule, count: null, until: null } : null;
    }
    const err = h('p', { class: 'field-error', role: 'alert', id: 'bd-error' });
    const statusPills = h('div', { class: 'radio-pills', role: 'radiogroup', 'aria-label': 'Status' },
      ['planned', 'done', 'skipped'].map((s) => h('label', null,
        h('input', { type: 'radio', name: 'bd-status', value: s, checked: v.status === s }),
        s === 'done' ? icon('check', 14) : null, s[0].toUpperCase() + s.slice(1))));

    return modal({
      title: isNew ? 'New block' : 'Edit block',
      build(dlg) {
        const form = h('form', { class: 'dlg-body stack', novalidate: true, id: 'bd-form' },
          isNew && v.touchHint ? h('p', { class: 'field-hint', id: 'bd-touch-hint' }, 'Tip: to pick the time on the calendar, press and hold for a moment until the block appears, then drag.') : null,
          h('div', { class: 'field' }, h('label', { for: 'bd-title' }, 'Title'), f.title),
          h('div', { class: 'row' },
            h('div', { class: 'field' }, h('label', { for: 'bd-date' }, 'Date'), f.date),
            h('div', { class: 'field' }, h('label', { for: 'bd-start' }, 'Start'), f.start),
            h('div', { class: 'field' }, h('label', { for: 'bd-end' }, 'End'), f.end)),
          h('div', { class: 'row' },
            h('div', { class: 'field' }, h('label', { for: 'bd-cat' }, 'Category'), f.cat),
            rule ? null : h('div', { class: 'field' }, h('label', { for: 'bd-repeat' }, 'Repeat'), f.repeat)),
          h('div', { class: 'row' }, h('div', { class: 'field' }, h('label', { for: 'bd-project' }, 'Project'), f.project),
            f.deadline ? h('div', { class: 'field' }, h('label', { for: 'bd-deadline' }, 'Work for deadline'), f.deadline) : null),
          rule ? h('p', { class: 'field-hint repeat-line' }, icon('repeat', 12), ' ', repeatText, ' ',
            h('button', { type: 'button', class: 'btn btn-sm', id: 'bd-repeat-change', onclick: async () => {
              const r = await TB.repeatDialog.open({ date: occ.rule_date, rrule: (pattern || rule).rrule, count: (pattern || rule).count, until: (pattern || rule).until });
              if (r) { pattern = r; repeatText.textContent = 'Repeats: ' + TB.rrule.toText(Object.assign({ dtstart: rule.dtstart }, r), { jalali: true }) + ' (not saved yet)'; }
            } }, 'Change…'), ' ',
            h('button', { type: 'button', class: 'btn btn-sm', id: 'bd-series-options', title: 'Pause, skip holidays, extra or skipped dates', onclick: () => TB.series.open(rule.id) }, 'Options…')) : null,
          isNew ? null : h('div', { class: 'field' }, h('span', { class: 'field-label' }, 'Status'), statusPills),
          h('label', { class: 'radio-row', for: 'bd-locked' }, f.locked, icon('lock', 14), ' Locked', h('span', { class: 'field-hint' }, rule ? ' · every occurrence; never swapped, bumped or shifted' : ' · never swapped, bumped or shifted')),
          task ? h('p', { class: 'field-hint' }, 'Scheduled from inbox task: ', h('strong', null, task.title), task.status === 'done' ? ' (done)' : '') : null,
          h('div', { class: 'field' }, h('label', { for: 'bd-notes' }, 'Notes'), f.notes),
          err);
        form.addEventListener('submit', (e) => { e.preventDefault(); save(); });
        TB.projectsUI.linkCategory(f.project, f.cat);
        if (rule) repeatText.textContent = ruleText(rule);
        else {
          fillPresets();
          let prev = '';
          f.repeat.addEventListener('focus', () => { prev = f.repeat.value; });
          f.repeat.addEventListener('change', () => { if (f.repeat.value === 'pick') pickCustom(prev); else prev = f.repeat.value; });
          f.date.addEventListener('change', fillPresets);
        }
        // Enter in single-line inputs submits; Ctrl/Cmd+Enter submits from the textarea.
        f.notes.addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); save(); } });

        dlg.append(form, h('div', { class: 'dlg-foot' },
          isNew ? null : h('button', { type: 'button', class: 'btn btn-danger', onclick: async () => { dlg.close(''); await remove(occ); } }, icon('trash'), 'Delete'),
          h('span', { class: 'spacer' }),
          h('button', { type: 'button', class: 'btn', onclick: () => dlg.close('') }, 'Cancel'),
          h('button', { type: 'submit', class: 'btn btn-primary', form: 'bd-form' }, isNew ? 'Create' : 'Save')));

        async function save() {
          const title = f.title.value.trim();
          const start = fromTime(f.start.value, false), end = fromTime(f.end.value, true);
          const problem = !title ? 'Title is required.' : !D.isValid(f.date.value) ? 'Pick a valid date.'
            : start == null || end == null ? 'Enter start and end times.' : end <= start ? 'End must be after start.' : '';
          f.title.setAttribute('aria-invalid', String(!title));
          f.end.setAttribute('aria-invalid', String(!!(start != null && end != null && end <= start)));
          if (problem) { err.textContent = problem; return; }
          const vals = {
            title, date: f.date.value, start_min: start, end_min: end,
            category_id: f.cat.value ? +f.cat.value : null, notes: f.notes.value, project_id: f.project.value ? +f.project.value : null,
          };
          if (isNew && v.task_id) vals.task_id = v.task_id;
          const locked = f.locked.checked ? 1 : 0;
          if (isNew) vals.locked = locked;
          const lockChanged = !isNew && locked !== ((rule ? rule.locked : occ.locked) ? 1 : 0);
          if (f.deadline && !(f.repeat.value)) vals.deadline_id = TB.repo.materialize(f.deadline.value); // shortcut: a repeating deadline's date gets its row in its own undo step
          const statusEl = dlg.querySelector('input[name="bd-status"]:checked');
          if (!isNew && statusEl) vals.status = statusEl.value;
          const repeat = rule ? null : repeatValue();
          try {
            if (repeat) {
              const ruleRow = { locked, project_id: vals.project_id, title, category_id: vals.category_id, notes: vals.notes, rrule: repeat.rrule, count: repeat.count, until: repeat.until, start_min: start, end_min: end, dtstart: vals.date };
              R.group({ kind: 'create', label: 'Added repeating "' + title + '"' }, () => {
                R.createRule(ruleRow);
                if (!isNew) R.deleteBlock(occ.id); // a one-off turned into a series
              });
              dlg.close('ok');
              return;
            }
            if (isNew) {
              R.createBlock(vals);
              dlg.close('ok');
              return;
            }
            const patch = {};
            for (const k in vals) if (vals[k] !== occ[k]) patch[k] = vals[k];
            if (pattern) Object.assign(patch, pattern);
            if (lockChanged) R.setLocked(occ, locked);
            if (!Object.keys(patch).length) { dlg.close(lockChanged ? 'ok' : ''); return; }
            dlg.close('ok');
            if (await applyChange(occ, patch, { unlocking: lockChanged }) && patch.status === 'done') offerTaskDone(occ);
          } catch (e) {
            err.textContent = e.message;
          }
        }
      },
    });
  }

  TB.blocks = {
    openNew: (prefill) => open(null, prefill),
    openEdit: (occ) => (occ.source === 'class' ? TB.semesterUI.session(occ) : open(occ)),
    applyChange, toggleDone, setStatus, remove, createFromTask, askScope, ruleText,
  };
})();
