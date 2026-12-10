// Month overview: 6x7 cells, up to 3 category bars per day sized by hours, +N, total hours.
(function () {
  'use strict';
  const { h } = TB.dom;
  const D = TB.dates;
  const st = TB.state;
  const MAX_BARS = 3;

  function render(main) {
    const dates = st.dates();
    const today = D.today();
    const occs = st.occurrences(dates[0], dates[dates.length - 1]);
    st.lastOccs = new Map(occs.map((o) => [o.key, o]));
    const byDate = new Map(dates.map((d) => [d, []]));
    for (const o of occs) if (byDate.has(o.date)) byDate.get(o.date).push(o);
    const dls = TB.deadlinesUI.placed(dates[0], dates[dates.length - 1]);
    const info = TB.semesterUI.dayInfo(dates);

    // Bars are scaled against the busiest day in view, so cells are comparable.
    let maxDay = 60;
    const sums = new Map();
    for (const d of dates) {
      const cats = TB.stats.dayByCategory(byDate.get(d));
      sums.set(d, cats);
      maxDay = Math.max(maxDay, cats.reduce((t, c) => t + c.minutes, 0));
    }

    const head = h('div', { class: 'month-head', 'aria-hidden': 'true' },
      dates.slice(0, 7).map((d) => h('div', null, D.DOW_SHORT[D.dow(d)])));
    const grid = h('div', { class: 'month-grid', role: 'grid', 'aria-label': D.monthLabel(st.anchor) });
    for (const d of dates) {
      const cats = sums.get(d);
      const total = cats.reduce((t, c) => t + c.minutes, 0);
      const shown = cats.slice(0, MAX_BARS);
      const dl = dls.filter((p) => p.date === d);
      const band = info.get(d).bands[0];
      const label = D.label(d, { long: true }) + (band ? ', ' + info.get(d).bands.map((b) => b.text).join(', ') : '') + (dl.length ? ', ' + dl.length + (dl.length === 1 ? ' deadline: ' : ' deadlines: ') + dl.map((p) => p.d.title).join(', ') : '') + (total ? ', ' + D.fmtHours(total) + ' planned: ' + cats.map((c) => (st.cat(c.category_id) || { name: 'Uncategorized' }).name + ' ' + D.fmtHours(c.minutes)).join(', ') : ', nothing planned');
      grid.append(h('button', {
        type: 'button',
        class: 'month-cell' + (D.sameMonth(d, st.anchor) ? '' : ' is-out') + (d === today ? ' is-today' : '') + (info.get(d).weekend ? ' is-weekend' : '') + (info.get(d).noClass ? ' is-noclass' : ''),
        'aria-label': label + '. Open day.',
        onclick: () => st.openDay(d),
      },
      h('div', { class: 'month-top' },
        h('span', { class: 'month-dom' }, D.dayNum(d)),
        h('bdi', { class: 'alt-date' }, D.altDayNum(d) === '1' || D.altDayNum(d) === '۱' ? D.alt(d) : D.altDayNum(d)),
        total ? h('span', { class: 'month-total' }, D.fmtHours(total)) : null),
      shown.map((c) => {
        const cat = st.cat(c.category_id);
        return h('div', { class: 'month-bar', title: (cat ? cat.name : 'Uncategorized') + ' · ' + D.fmtDuration(c.minutes), style: { '--cat': cat ? cat.color : null } },
          h('i', { style: { width: Math.max(8, (c.minutes / maxDay) * 100) + '%' } }),
          h('span', null, (cat ? cat.name : 'Uncategorized')));
      }),
      band ? h('span', { class: 'term-band month-band', 'data-kind': band.kind, 'aria-hidden': 'true' }, band.text) : null,
      cats.length > MAX_BARS ? h('span', { class: 'month-more' }, '+' + (cats.length - MAX_BARS)) : null,
      TB.deadlinesUI.monthChips(dl)));
    }
    main.replaceChildren(h('div', { class: 'month' }, head, grid));
  }

  TB.month = { render };
})();
