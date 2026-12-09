// Repeat presets for a start date and the Custom repeat dialog (PROMPTv3 6.9). Builds RRULE text; rrule.js does the math.
(function () {
  'use strict';
  const { h, modal } = TB.dom;
  const D = TB.dates;
  const RR = TB.rrule;
  const st = TB.state;
  const CODE = RR.WD;
  const ORD = ['', 'first', 'second', 'third', 'fourth', 'fifth'];
  const MONTHS = D.MONTHS;

  const wkst = () => CODE[st.settings.week_start];
  const rule = (freq, extra, interval) => 'FREQ=' + freq + ';INTERVAL=' + (interval || 1) + (extra || '') + ';WKST=' + wkst();
  const facts = (date) => {
    const [y, m, d] = date.split('-').map(Number);
    const len = new Date(Date.UTC(y, m, 0)).getUTCDate();
    return { y, m, d, len, wd: D.dow(date), nth: Math.ceil(d / 7), last: d > len - 7 };
  };
  const byday = (wds) => ';BYDAY=' + [...new Set(wds)].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7)).map((x) => CODE[x]).join(',');

  // Presets for a start date, e.g. Tue 2026-12-15 → Daily · Weekly on Tuesday · Monthly on the third Tuesday · …
  function presets(date) {
    const f = facts(date), day = D.DOW_LONG[f.wd];
    const list = [{ id: '', label: 'Does not repeat', rrule: '' }, { id: 'daily', label: 'Daily', rrule: rule('DAILY') },
      { id: 'weekly', label: 'Weekly on ' + day, rrule: rule('WEEKLY', byday([f.wd])) }];
    if (f.nth <= 4) list.push({ id: 'nth', label: 'Monthly on the ' + ORD[f.nth] + ' ' + day, rrule: rule('MONTHLY', ';BYDAY=' + f.nth + CODE[f.wd]) });
    if (f.last) list.push({ id: 'last', label: 'Monthly on the last ' + day, rrule: rule('MONTHLY', ';BYDAY=-1' + CODE[f.wd]) });
    list.push({ id: 'monthday', label: 'Monthly on day ' + f.d + (f.d >= 29 ? ' (skips shorter months)' : ''), rrule: rule('MONTHLY', ';BYMONTHDAY=' + f.d) },
      { id: 'yearly', label: 'Annually on ' + D.MONTHS[f.m - 1] + ' ' + f.d, rrule: rule('YEARLY', ';BYMONTH=' + f.m + ';BYMONTHDAY=' + f.d) });
    const work = st.settings.work_days && st.settings.work_days.length ? st.settings.work_days : [1, 2, 3, 4, 5];
    list.push({ id: 'workday', label: 'Every workday (' + work.slice().sort((a, b) => ((a - st.settings.week_start + 7) % 7) - ((b - st.settings.week_start + 7) % 7)).map((x) => D.DOW_SHORT[x]).join(', ') + ')', rrule: rule('WEEKLY', byday(work)) });
    return list;
  }

  // Reads an rrule back into the custom form, when the form can show it. → state or null.
  function formState(rrule, date) {
    const f = facts(date);
    const base = { n: 1, unit: 'week', days: [f.wd], month: 'day', wkst: st.settings.week_start };
    if (!rrule) return base;
    let p;
    try { p = RR.parse(rrule); } catch (_) { return null; }
    const s = Object.assign(base, { n: p.interval, wkst: p.wkst, unit: { DAILY: 'day', WEEKLY: 'week', MONTHLY: 'month', YEARLY: 'year' }[p.freq] });
    if (p.bysetpos.length || p.bymonth.length > 1) return null;
    if (p.freq === 'DAILY') return p.byday.length || p.bymonthday.length || p.bymonth.length ? null : s;
    if (p.freq === 'WEEKLY') { if (p.bymonth.length) return null; s.days = p.byday.map((x) => x.wd); return s; }
    if (p.freq === 'YEARLY') return p.byday.length ? null : s;
    if (p.bymonth.length) return null;
    if (p.bymonthday.length === 1 && !p.byday.length) { s.month = p.bymonthday[0] === -1 ? 'lastday' : 'day'; return s; }
    if (p.byday.length === 1 && !p.bymonthday.length) { s.month = p.byday[0].n === -1 ? 'lastwd' : 'nth'; return p.byday[0].n ? s : null; }
    return null;
  }

  // → Promise<{ rrule, count, until } | null>
  function open(opts) {
    const date = opts.date, f = facts(date);
    const known = formState(opts.rrule, date);
    const s = known || formState('', date);
    const ws = st.settings.week_start;
    const order = [0, 1, 2, 3, 4, 5, 6].map((i) => (ws + i) % 7);

    const n = h('input', { class: 'input', type: 'number', id: 'rp-n', min: '1', max: '999', value: String(s.n), 'aria-label': 'Repeat every' });
    const unit = h('select', { class: 'select', id: 'rp-unit', 'aria-label': 'Unit' }, ['day', 'week', 'month', 'year'].map((u) => h('option', { value: u, selected: s.unit === u }, u + 's')));
    const dayBtns = order.map((wd) => h('button', { type: 'button', class: 'day-toggle', 'aria-pressed': String(s.days.includes(wd)), 'aria-label': D.DOW_LONG[wd], onclick: (e) => {
      const b = e.currentTarget;
      b.setAttribute('aria-pressed', String(b.getAttribute('aria-pressed') !== 'true'));
      sync();
    } }, D.DOW_SHORT[wd].slice(0, 2)));
    const weekRow = h('div', { class: 'day-toggles', role: 'group', 'aria-label': 'On these days' }, dayBtns);
    const radio = (val, label) => h('label', { class: 'radio-row' }, h('input', { type: 'radio', name: 'rp-month', value: val, checked: s.month === val, onchange: sync }), label);
    const monthRow = h('div', { class: 'stack-sm', role: 'radiogroup', 'aria-label': 'On' },
      radio('day', 'On day ' + f.d), radio('nth', 'On the ' + (ORD[f.nth] || f.nth + 'th') + ' ' + D.DOW_LONG[f.wd]),
      radio('lastwd', 'On the last ' + D.DOW_LONG[f.wd]), radio('lastday', 'On the last day'));
    const yearRow = h('p', { class: 'field-hint' }, 'On ' + MONTHS[f.m - 1] + ' ' + f.d);
    const hint = h('p', { class: 'field-hint', 'aria-live': 'polite' });

    const endSel = h('select', { class: 'select', id: 'rp-end', 'aria-label': 'Ends' }, h('option', { value: 'never' }, 'Never'), h('option', { value: 'until' }, 'On date'), h('option', { value: 'count' }, 'After'));
    const untilIn = h('input', { class: 'input', type: 'date', id: 'rp-until', value: opts.until || D.addMonths(date, 3), 'aria-label': 'End date' });
    const countIn = h('input', { class: 'input', type: 'number', id: 'rp-count', min: '1', max: '1000', value: String(opts.count || 10), 'aria-label': 'Number of occurrences' });
    endSel.value = opts.count ? 'count' : opts.until ? 'until' : 'never';
    const wkstSel = h('select', { class: 'select', id: 'rp-wkst' }, [1, 6, 0, 2, 3, 4, 5].map((x) => h('option', { value: String(x), selected: x === s.wkst }, D.DOW_LONG[x])));
    const text = h('input', { class: 'input mono', id: 'rp-text', value: '', spellcheck: false, autocomplete: 'off' });
    let textEdited = !known && !!opts.rrule;
    text.addEventListener('input', () => { textEdited = true; sync(); });
    const summary = h('p', { class: 'repeat-summary', id: 'rp-summary', 'aria-live': 'polite' });
    const next = h('ul', { class: 'repeat-next', 'aria-label': 'Next dates' });
    const err = h('p', { class: 'field-error', role: 'alert', id: 'rp-error' });

    function built() {
      const k = Math.max(1, Math.min(999, parseInt(n.value, 10) || 1));
      const w = ';WKST=' + CODE[+wkstSel.value];
      const head = (fq) => 'FREQ=' + fq + ';INTERVAL=' + k;
      if (unit.value === 'day') return head('DAILY') + w;
      if (unit.value === 'week') {
        const on = order.filter((wd, i) => dayBtns[i].getAttribute('aria-pressed') === 'true');
        return on.length ? head('WEEKLY') + byday(on) + w : '';
      }
      if (unit.value === 'year') return head('YEARLY') + ';BYMONTH=' + f.m + ';BYMONTHDAY=' + f.d + w;
      const m = (monthRow.querySelector('input:checked') || {}).value;
      return head('MONTHLY') + (m === 'nth' ? ';BYDAY=' + f.nth + CODE[f.wd] : m === 'lastwd' ? ';BYDAY=-1' + CODE[f.wd] : m === 'lastday' ? ';BYMONTHDAY=-1' : ';BYMONTHDAY=' + f.d) + w;
    }
    function current() {
      const r = { rrule: textEdited ? text.value.trim() : built(), count: null, until: null };
      if (endSel.value === 'count') r.count = parseInt(countIn.value, 10) || 0;
      if (endSel.value === 'until') r.until = untilIn.value;
      return r;
    }
    function sync() {
      weekRow.hidden = unit.value !== 'week';
      monthRow.hidden = unit.value !== 'month';
      yearRow.hidden = unit.value !== 'year';
      untilIn.hidden = endSel.value !== 'until';
      countIn.hidden = endSel.value !== 'count';
      const m = (monthRow.querySelector('input:checked') || {}).value;
      hint.textContent = unit.value === 'month' && m === 'day' && f.d >= 29 ? 'Skips months without day ' + f.d + '. Use "last day"?'
        : unit.value === 'month' && m === 'nth' && f.nth === 5 ? 'Most months have no fifth ' + D.DOW_LONG[f.wd] + '. Use "last ' + D.DOW_LONG[f.wd] + '"?' : '';
      if (!textEdited) text.value = built();
      err.textContent = '';
      summary.textContent = '';
      next.replaceChildren();
      const r = current();
      try {
        if (!r.rrule) throw new Error('Pick at least one day.');
        if (endSel.value === 'count' && !(r.count >= 1 && r.count <= 1000)) throw new Error('Occurrences must be 1 to 1000.');
        if (endSel.value === 'until' && !D.isValid(r.until)) throw new Error('Pick an end date.');
        const canon = RR.validate(r.rrule, date);
        const start = RR.snapDtstart(canon, date);
        if (r.until && r.until < start) throw new Error('The end date is before the first occurrence.');
        const full = Object.assign({ rrule: canon, dtstart: start }, r, { rrule: canon });
        summary.textContent = RR.toText(full, { jalali: true });
        const dates = RR.expand(full, start, D.addDays(start, 366 * 30)).slice(0, 5);
        next.replaceChildren(...dates.map((d) => h('li', null, h('span', null, D.label(d, { year: true })), h('span', { class: 'muted' }, D.alt(d)))));
        return Object.assign(r, { rrule: canon });
      } catch (e) {
        err.textContent = e.message;
        return null;
      }
    }
    for (const el of [n, unit, endSel, untilIn, countIn, wkstSel]) { el.addEventListener('input', sync); el.addEventListener('change', sync); }

    let result = null;
    return modal({
      title: 'Custom repeat',
      build(dlg) {
        dlg.append(h('form', { class: 'dlg-body stack', id: 'rp-form', novalidate: true, onsubmit: (e) => { e.preventDefault(); const r = sync(); if (r) { result = r; dlg.close('ok'); } } },
          known ? null : opts.rrule ? h('p', { class: 'field-hint' }, 'This rule was made elsewhere; edit it as text under Advanced.') : null,
          h('div', { class: 'row repeat-every' }, h('label', { for: 'rp-n' }, 'Repeat every'), n, unit),
          weekRow, monthRow, yearRow, hint,
          h('div', { class: 'row' }, h('div', { class: 'field' }, h('label', { for: 'rp-end' }, 'Ends'), endSel), h('div', { class: 'field' }, h('span', { class: 'field-label' }, ' '), untilIn, countIn)),
          h('details', { class: 'repeat-advanced' }, h('summary', null, 'Advanced'),
            h('div', { class: 'field' }, h('label', { for: 'rp-wkst' }, 'Week starts on (fixed for this series)'), wkstSel),
            h('div', { class: 'field' }, h('label', { for: 'rp-text' }, 'Rule (RRULE)'), text)),
          h('div', { class: 'repeat-preview' }, summary, next), err),
        h('div', { class: 'dlg-foot' }, h('span', { class: 'spacer' }),
          h('button', { type: 'button', class: 'btn', onclick: () => dlg.close('') }, 'Cancel'),
          h('button', { type: 'submit', class: 'btn btn-primary', form: 'rp-form' }, 'Done')));
        sync();
      },
    }).then((v) => (v === 'ok' ? result : null));
  }

  TB.repeatDialog = { presets, open, formState };
})();
