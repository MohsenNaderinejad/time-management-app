// Series options (PROMPTv3 6.7) for a repeating block or task: skip holidays, pauses (Resume), extra and skipped
// dates; and "Pause repeats during a vacation" over several series in one Undo. Every change saves at once.
(function () {
  'use strict';
  const { h, icon, modal } = TB.dom;
  const D = TB.dates;
  const R = TB.repo;

  const span = (p) => D.label(p.start_date, { year: true }) + (p.end_date ? ' – ' + D.label(p.end_date, { year: true }) : ' onward');
  const act = (fn, err, after) => { try { fn(); err.textContent = ''; after(); } catch (e) { err.textContent = e.message; } };

  function open(ruleId) {
    const rule = R.getRule(ruleId);
    const err = h('p', { class: 'field-error', role: 'alert' });
    const body = h('div', { class: 'stack' });
    const pFrom = h('input', { class: 'input', type: 'date', id: 'so-pause-from', value: D.today(), 'aria-label': 'Pause from' });
    const pTo = h('input', { class: 'input', type: 'date', id: 'so-pause-to', 'aria-label': 'Pause until (optional)' });
    const pWhy = h('input', { class: 'input', id: 'so-pause-why', placeholder: 'Reason (optional)', maxlength: '80', 'aria-label': 'Reason' });
    const addIn = h('input', { class: 'input', type: 'date', id: 'so-add-date', 'aria-label': 'Extra date' });
    const exIn = h('input', { class: 'input', type: 'date', id: 'so-ex-date', 'aria-label': 'Date to skip' });

    function draw() {
      const r = R.getRule(ruleId);
      if (!r) return body.replaceChildren(h('p', { class: 'empty' }, 'This series is gone.'));
      const pauses = R.pausesOf(ruleId), dates = R.ruleDatesOf(ruleId);
      const today = D.today();
      const list = (rows, label) => (rows.length
        ? h('ul', { class: 'so-list' }, ...rows.map(label))
        : h('p', { class: 'field-hint' }, 'None'));
      const dateRow = (x) => h('li', { class: 'so-item' }, h('span', { class: 'num' }, D.label(x.date, { year: true })),
        h('button', { type: 'button', class: 'btn btn-ghost btn-icon btn-sm', 'aria-label': 'Remove ' + x.date, onclick: () => act(() => R.deleteRuleDate(x.rowid), err, draw) }, icon('x')));
      const kids = [
        h('p', { class: 'field-hint' }, TB.rrule.toText(r) + (r.mode === 'after_completion' ? ', counted from when you finish it' : '')),
        R.hasHolidays() || r.skip_holidays ? h('label', { class: 'check' },
          h('input', { type: 'checkbox', id: 'so-holidays', checked: !!r.skip_holidays, onchange: (e) => act(() => R.setSkipHolidays(ruleId, e.target.checked), err, draw) }),
          h('span', null, 'Skip holidays', h('span', { class: 'field-hint' }, ' Drops dates on a holiday, a closure or a term break. It does not move them to the next workday.'))) : null,
        h('section', { class: 'so-sec' }, h('h3', null, 'Pauses'),
          h('p', { class: 'field-hint' }, 'A pause hides dates for a while and keeps the series. Resume removes it.'),
          list(pauses, (p) => h('li', { class: 'so-item' },
            h('span', null, h('span', { class: 'num' }, span(p)), p.reason ? h('span', { class: 'field-hint' }, ' · ' + p.reason) : null,
              p.start_date <= today && (!p.end_date || p.end_date >= today) ? h('span', { class: 'chip', style: { marginLeft: '6px' } }, 'Paused now') : null),
            h('button', { type: 'button', class: 'btn btn-sm', onclick: () => act(() => R.resumePause(p.id), err, draw) }, icon('play', 14), 'Resume'))),
          h('div', { class: 'row so-add' },
            h('div', { class: 'field' }, h('label', { for: 'so-pause-from' }, 'From'), pFrom),
            h('div', { class: 'field' }, h('label', { for: 'so-pause-to' }, 'Until (optional)'), pTo)),
          h('div', { class: 'row so-add' }, pWhy,
            h('button', { type: 'button', class: 'btn btn-sm', id: 'so-pause', onclick: () => act(() => R.addPause([ruleId], pFrom.value, pTo.value, pWhy.value), err, () => { pTo.value = ''; pWhy.value = ''; draw(); }) }, icon('pause', 14), 'Pause'))),
        h('section', { class: 'so-sec' }, h('h3', null, 'Extra dates'),
          list(dates.filter((x) => x.kind === 'add'), dateRow),
          h('div', { class: 'row so-add' }, addIn, h('button', { type: 'button', class: 'btn btn-sm', id: 'so-add', onclick: () => act(() => R.addRuleDate(ruleId, addIn.value, 'add'), err, () => { addIn.value = ''; draw(); }) }, icon('plus', 14), 'Add'))),
        h('section', { class: 'so-sec' }, h('h3', null, 'Skipped dates'),
          r.kind === 'block' ? h('p', { class: 'field-hint' }, 'Deleting one block of the series also skips its date; those show on the calendar, not here.') : null,
          list(dates.filter((x) => x.kind === 'ex'), dateRow),
          h('div', { class: 'row so-add' }, exIn, h('button', { type: 'button', class: 'btn btn-sm', id: 'so-ex', onclick: () => act(() => R.addRuleDate(ruleId, exIn.value, 'ex'), err, () => { exIn.value = ''; draw(); }) }, icon('plus', 14), 'Skip'))),
        err,
      ];
      body.replaceChildren(...kids.filter(Boolean));
    }

    return modal({
      title: 'Repeat options · ' + rule.title,
      build(dlg) {
        draw();
        dlg.append(h('div', { class: 'dlg-body' }, body), h('div', { class: 'dlg-foot' }, h('span', { class: 'spacer' }),
          h('button', { type: 'button', class: 'btn btn-primary', onclick: () => dlg.close('') }, 'Done')));
      },
    });
  }

  // Vacation: one pause on each picked series, one group, one Undo.
  function pauseMany() {
    const rules = R.rulesAll();
    const err = h('p', { class: 'field-error', role: 'alert' });
    const from = h('input', { class: 'input', type: 'date', id: 'pm-from', value: D.today() });
    const to = h('input', { class: 'input', type: 'date', id: 'pm-to' });
    const why = h('input', { class: 'input', id: 'pm-why', value: 'Vacation', maxlength: '80' });
    const boxes = rules.map((r) => h('input', { type: 'checkbox', value: String(r.id), checked: true, 'aria-label': r.title }));
    return modal({
      title: 'Pause repeats',
      build(dlg) {
        const form = h('form', { class: 'dlg-body stack', id: 'pm-form' },
          h('p', { class: 'field-hint' }, 'Hides the picked repeats between these dates. Each series stays; Resume it from its Repeat options, or Undo.'),
          h('div', { class: 'row' },
            h('div', { class: 'field' }, h('label', { for: 'pm-from' }, 'From'), from),
            h('div', { class: 'field' }, h('label', { for: 'pm-to' }, 'Until (optional)'), to)),
          h('div', { class: 'field' }, h('label', { for: 'pm-why' }, 'Reason'), why),
          rules.length ? h('fieldset', { class: 'so-pick' }, h('legend', null, 'Repeats'),
            ...rules.map((r, i) => h('label', { class: 'check' }, boxes[i], h('span', null, r.title, h('span', { class: 'field-hint' }, ' · ' + (r.kind === 'task' ? 'task, ' : '') + TB.rrule.toText(r))))))
            : h('p', { class: 'empty' }, 'Nothing repeats yet.'),
          err);
        form.addEventListener('submit', (e) => {
          e.preventDefault();
          try {
            R.addPause(boxes.filter((b) => b.checked).map((b) => +b.value), from.value, to.value, why.value);
            dlg.close('ok');
            TB.undo.offer('Paused repeats');
          } catch (ex) { err.textContent = ex.message; }
        });
        dlg.append(form, h('div', { class: 'dlg-foot' }, h('span', { class: 'spacer' }),
          h('button', { type: 'button', class: 'btn', onclick: () => dlg.close('') }, 'Cancel'),
          h('button', { type: 'submit', class: 'btn btn-primary', form: 'pm-form', disabled: !rules.length }, 'Pause')));
      },
    });
  }

  TB.series = { open, pauseMany };
})();
