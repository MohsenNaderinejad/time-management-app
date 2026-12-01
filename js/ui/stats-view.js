// Weekly stats: planned vs done per category (hand-written SVG), free time per day.
(function () {
  'use strict';
  const { h, icon, modal } = TB.dom;
  const D = TB.dates;
  const st = TB.state;
  const NS = 'http://www.w3.org/2000/svg';
  const pct = (r) => (r == null ? '—' : Math.round(r * 100) + '%');

  function svg(tag, attrs, ...kids) {
    const el = document.createElementNS(NS, tag);
    for (const k in attrs || {}) if (attrs[k] != null) el.setAttribute(k, attrs[k]);
    for (const c of kids) if (c != null) el.append(c instanceof Node ? c : document.createTextNode(String(c)));
    return el;
  }

  function chart(rows, total) {
    const W = 680, LABEL = 150, RIGHT = 120, ROW = 30, BAR = 14;
    const plotW = W - LABEL - RIGHT;
    const max = Math.max(...rows.map((r) => r.planned), 1);
    const all = rows.concat([Object.assign({ name: 'Total', total: true }, total)]);
    const H = all.length * ROW + 8;
    const root = svg('svg', { class: 'stats-chart', viewBox: '0 0 ' + W + ' ' + H, role: 'img', 'aria-labelledby': 'stats-chart-title' },
      svg('title', { id: 'stats-chart-title' }, 'Planned vs done hours per category'));
    all.forEach((r, i) => {
      const y = i * ROW + 6 + (r.total ? 8 : 0);
      const scale = r.total ? plotW / Math.max(total.planned, 1) : plotW / max;
      const style = r.color ? '--cat:' + r.color : '--cat: var(--text-faint)';
      const desc = r.name + ': ' + D.fmtHours(r.done) + ' done of ' + D.fmtHours(r.planned) + ' planned (' + pct(r.rate) + ')' + (r.skipped ? ', ' + D.fmtHours(r.skipped) + ' skipped' : '');
      if (r.total) root.append(svg('line', { class: 'rule', x1: 0, x2: W, y1: y - 7, y2: y - 7 }));
      root.append(
        svg('text', { x: 0, y: y + BAR - 2, class: r.total ? '' : '' }, r.name.length > 20 ? r.name.slice(0, 19) + '…' : r.name),
        svg('g', { style },
          svg('title', null, desc),
          svg('rect', { class: 'track', x: LABEL, y, width: plotW, height: BAR, rx: 3 }),
          svg('rect', { class: 'planned', x: LABEL, y, width: Math.max(r.planned * scale, 2), height: BAR, rx: 3 }),
          r.done ? svg('rect', { class: 'done', x: LABEL, y, width: Math.max(r.done * scale, 2), height: BAR, rx: 3 }) : null),
        svg('text', { x: W - RIGHT + 10, y: y + BAR - 2 }, D.fmtHours(r.done) + ' / ' + D.fmtHours(r.planned)),
        svg('text', { x: W, y: y + BAR - 2, 'text-anchor': 'end', class: 'muted' }, pct(r.rate)));
    });
    return root;
  }

  function content(weekStart) {
    const s = st.settings;
    const dates = D.range(weekStart, D.addDays(weekStart, 6));
    const occs = st.occurrences(dates[0], dates[6]);
    const { rows, total } = TB.stats.weekStats(occs, st.categories);
    const byDay = dates.map((d) => occs.filter((o) => o.date === d));
    const free = byDay.map((list) => TB.stats.freeMinutes(list, s.day_start_hour, s.day_end_hour));
    const overlaps = byDay.some(TB.stats.hasOverlap);
    const freeTotal = free.reduce((a, b) => a + b, 0);

    const tile = (label, value) => h('div', { class: 'stat-tile' }, h('div', { class: 'label' }, label), h('div', { class: 'value' }, value));
    return [
      h('div', { class: 'stats-summary' },
        tile('Planned', D.fmtHours(total.planned)),
        tile('Done', D.fmtHours(total.done)),
        tile('Completion', pct(total.rate)),
        tile('Free time', D.fmtHours(freeTotal))),
      rows.length ? chart(rows, total) : h('p', { class: 'empty' }, 'Nothing planned this week.'),
      h('table', { class: 'sr-only' },
        h('caption', null, 'Planned vs done per category'),
        h('thead', null, h('tr', null, ['Category', 'Planned hours', 'Done hours', 'Skipped hours', 'Rate'].map((x) => h('th', { scope: 'col' }, x)))),
        h('tbody', null, rows.concat([Object.assign({ name: 'Total' }, total)]).map((r) => h('tr', null,
          h('th', { scope: 'row' }, r.name), h('td', null, D.fmtHours(r.planned)), h('td', null, D.fmtHours(r.done)), h('td', null, D.fmtHours(r.skipped)), h('td', null, pct(r.rate)))))),
      overlaps ? h('p', { class: 'stats-note' }, 'Some blocks overlap this week. Overlaps count in full per block, so planned hours can exceed clock hours.') : null,
      h('div', { class: 'stats-free' },
        h('h3', null, 'Free time per day'),
        h('p', { class: 'field-hint', style: { margin: '2px 0 8px' } }, 'Visible hours ' + D.fmtMin(s.day_start_hour * 60) + '–' + D.fmtMin(s.day_end_hour * 60) + ' minus time covered by blocks.'),
        h('table', null,
          h('thead', null, h('tr', null, h('th', { scope: 'col' }, 'Day'), h('th', { scope: 'col' }, 'Planned'), h('th', { scope: 'col' }, 'Free'))),
          h('tbody', null, dates.map((d, i) => h('tr', null,
            h('td', null, D.label(d)),
            h('td', null, D.fmtHours(byDay[i].reduce((t, o) => t + o.end_min - o.start_min, 0))),
            h('td', null, D.fmtHours(free[i])))),
          h('tr', null, h('th', { scope: 'row' }, 'Week'), h('td', null, D.fmtHours(total.planned)), h('td', null, D.fmtHours(freeTotal)))))),
    ];
  }

  let isOpen = false;
  function open() {
    if (isOpen) return;
    isOpen = true;
    let week = D.startOfWeek(st.view === 'month' ? D.today() : st.anchor, st.settings.week_start);
    const title = h('span', { class: 'muted num', style: { fontWeight: '500', fontSize: '13px' } });
    const body = h('div', { class: 'dlg-body' });
    const draw = () => {
      title.textContent = D.rangeLabel(week, D.addDays(week, 6));
      body.replaceChildren(...content(week).filter(Boolean));
    };
    const nav = h('div', { class: 'stats-head' },
      title,
      h('button', { type: 'button', class: 'btn btn-ghost btn-icon btn-sm', 'aria-label': 'Previous week', onclick: () => { week = D.addDays(week, -7); draw(); } }, icon('left')),
      h('button', { type: 'button', class: 'btn btn-ghost btn-icon btn-sm', 'aria-label': 'Next week', onclick: () => { week = D.addDays(week, 7); draw(); } }, icon('right')));
    draw();
    modal({ title: 'Weekly stats', wide: true, headExtra: nav, build(dlg) { dlg.append(body); } }).then(() => { isOpen = false; });
  }

  TB.bus.on('app:mounted', () => {
    const b = document.getElementById('btn-stats');
    if (b) { b.append(icon('chart')); b.addEventListener('click', open); }
  });

  TB.statsView = { open };
})();
