// Block create/edit dialog and every block mutation that starts in the UI
// (drag commits, status toggles, deletes with undo, recurrence scope prompts).
(function () {
  'use strict';
  const { h, icon, modal, choose } = TB.dom;
  const D = TB.dates;
  const st = TB.state;
  const R = TB.repo;
  const FREQ_LABEL = { daily: 'every day', weekdays: 'on weekdays (Mon–Fri)', weekly: 'weekly' };

  const toTime = (m) => D.fmtMin(m === 1440 ? 0 : m);
  function fromTime(v, isEnd) {
    const m = /^(\d{2}):(\d{2})$/.exec(v || '');
    if (!m) return null;
    const min = +m[1] * 60 + +m[2];
    return isEnd && min === 0 ? 1440 : min;
  }

  function ruleText(rule) {
    if (!rule) return '';
    let s = 'Repeats ' + FREQ_LABEL[rule.freq];
    if (rule.freq === 'weekly') s += ' on ' + D.DOW_SHORT.filter((_, i) => (rule.by_weekday >> i) & 1).join(', ');
    s += ' from ' + D.label(rule.dtstart, { year: true });
    if (rule.until) s += ' until ' + D.label(rule.until, { year: true });
    return s;
  }

  function categoryOptions(selectedId) {
    const opts = st.categories.filter((c) => !c.archived || c.id === selectedId);
    return [h('option', { value: '' }, 'No category')].concat(opts.map((c) => h('option', { value: String(c.id), selected: c.id === selectedId }, c.name + (c.archived ? ' (archived)' : ''))));
  }

  // ---------- Scope prompt for recurring occurrences ----------
  // Returns 'only' | 'following' | '' (cancelled).
  async function askScope(occ, verb, patch) {
    const rule = R.getRule(occ.rule_id);
    const dayMoved = patch && patch.date && patch.date !== occ.date;
    const allowFollowing = !(dayMoved && rule.freq !== 'weekly');
    const text = ruleText(rule) + '.' + (allowFollowing ? '' : ' Moving a ' + rule.freq + ' block to another day can only change this occurrence.');
    const buttons = [{ label: 'Cancel', value: '' }];
    if (allowFollowing) buttons.push({ label: 'This and following', value: 'following', kind: verb === 'Delete' ? 'danger' : undefined });
    buttons.push({ label: 'Only this', value: 'only', kind: 'primary' });
    return choose({ title: verb + ' recurring block', text, buttons });
  }

  // ---------- Mutations ----------
  // Apply field changes to an occurrence. Resolves true if something was saved.
  async function applyChange(occ, patch) {
    try {
      if (!occ.rule_id) {
        R.updateBlock(occ.id, patch);
        return true;
      }
      const onlyStatus = Object.keys(patch).length === 1 && patch.status !== undefined;
      const scope = onlyStatus ? 'only' : await askScope(occ, 'Edit', patch);
      if (!scope) return false;
      R.saveOccurrence(occ, patch, scope);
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

  function createFromTask(task, cur) {
    try {
      R.createBlock({ date: cur.date, start_min: cur.start_min, end_min: cur.end_min, title: task.title, category_id: task.category_id, task_id: task.id, notes: task.notes || '' });
    } catch (e) { TB.app.fail(e); }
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
      repeat: h('select', { class: 'select', id: 'bd-repeat' },
        h('option', { value: '' }, 'Does not repeat'),
        h('option', { value: 'daily' }, 'Every day'),
        h('option', { value: 'weekdays' }, 'Weekdays (Mon–Fri)'),
        h('option', { value: 'weekly' }, 'Weekly on this weekday')),
    };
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
          rule ? h('p', { class: 'field-hint' }, icon('repeat', 12), ' ', ruleText(rule)) : null,
          isNew ? null : h('div', { class: 'field' }, h('span', { class: 'field-label' }, 'Status'), statusPills),
          task ? h('p', { class: 'field-hint' }, 'Scheduled from inbox task: ', h('strong', null, task.title), task.status === 'done' ? ' (done)' : '') : null,
          h('div', { class: 'field' }, h('label', { for: 'bd-notes' }, 'Notes'), f.notes),
          err);
        form.addEventListener('submit', (e) => { e.preventDefault(); save(); });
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
            category_id: f.cat.value ? +f.cat.value : null, notes: f.notes.value,
          };
          if (isNew && v.task_id) vals.task_id = v.task_id;
          const statusEl = dlg.querySelector('input[name="bd-status"]:checked');
          if (!isNew && statusEl) vals.status = statusEl.value;
          const repeat = rule ? '' : f.repeat.value;
          try {
            if (repeat) {
              const ruleRow = { title, category_id: vals.category_id, notes: vals.notes, freq: repeat, by_weekday: repeat === 'weekly' ? TB.recurrence.weekdayBit(vals.date) : 0, start_min: start, end_min: end, dtstart: vals.date };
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
            if (!Object.keys(patch).length) { dlg.close(''); return; }
            dlg.close('ok');
            if (await applyChange(occ, patch) && patch.status === 'done') offerTaskDone(occ);
          } catch (e) {
            err.textContent = e.message;
          }
        }
      },
    });
  }

  TB.blocks = {
    openNew: (prefill) => open(null, prefill),
    openEdit: (occ) => open(occ),
    applyChange, toggleDone, setStatus, remove, createFromTask, askScope, ruleText,
  };
})();
