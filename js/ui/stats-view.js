// Stats: four views, each answering one question.
//   Week      how did this week go, per category?
//   Trends    am I doing more or less than before? (12 weeks)
//   Heatmap   which days did I actually work? (36 weeks)
//   Deadlines do I hand things in on time? (6 months)
// Charts are hand-written SVG; colors come from CSS tokens, so every theme works. Each chart has a hidden table twin.
(function () {
  'use strict';
  const { h, icon, modal } = TB.dom;
  const D = TB.dates;
  const st = TB.state;
  const NS = 'http://www.w3.org/2000/svg';
  const pct = (r) => (r == null ? '—' : Math.round(r * 100) + '%');
  const hrs = (min) => D.fmtHours(min);

  function svg(tag, attrs, ...kids) {
    const el = document.createElementNS(NS, tag);
    for (const k in attrs || {}) if (attrs[k] != null) el.setAttribute(k, attrs[k]);
    for (const c of kids.flat()) if (c != null) el.append(c instanceof Node ? c : document.createTextNode(String(c)));
    return el;
  }
  const tile = (label, value, sub) => h('div', { class: 'stat-tile' }, h('div', { class: 'label' }, label), h('div', { class: 'value num' }, value), sub ? h('div', { class: 'sub' }, sub) : null);
  const table = (caption, head, rows) => h('table', { class: 'sr-only' }, h('caption', null, caption),
    h('thead', null, h('tr', null, head.map((x) => h('th', { scope: 'col' }, x)))),
    h('tbody', null, rows.map((r) => h('tr', null, r.map((x, i) => (i ? h('td', null, x) : h('th', { scope: 'row' }, x)))))));
  const legend = (items) => h('ul', { class: 'stats-legend' }, items.map(([cls, label]) => h('li', null, h('i', { class: 'sw ' + cls, 'aria-hidden': 'true' }), label)));
  const weekShort = (ws) => { const [, m, d] = ws.split('-'); return +d + '/' + +m; };

  // Vertical bars: one value axis from 0. Series in the same unit are drawn overlaid (back to front) or stacked.
  function bars({ labels, series, stacked, fmt, title }) {
    const W = 640, H = 200, L = 40, B = 24, T = 10, plotH = H - B - T, n = labels.length;
    const slot = (W - L) / n, bw = Math.min(28, slot * 0.6);
    const totals = labels.map((_, i) => (stacked ? series.reduce((t, s) => t + s.values[i], 0) : Math.max(...series.map((s) => s.values[i]))));
    const max = Math.max(1, ...totals);
    const y = (v) => T + plotH - (v / max) * plotH;
    const root = svg('svg', { class: 'stats-chart', viewBox: '0 0 ' + W + ' ' + H, role: 'img', 'aria-label': title });
    for (const f of [0, 0.5, 1]) root.append(svg('line', { class: 'grid', x1: L, x2: W, y1: y(max * f), y2: y(max * f) }),
      svg('text', { x: L - 6, y: y(max * f) + 4, 'text-anchor': 'end', class: 'muted' }, fmt(max * f)));
    labels.forEach((lab, i) => {
      const x = L + i * slot + (slot - bw) / 2;
      let base = 0;
      const g = svg('g', { class: 'bar' }, svg('title', null, lab + ': ' + series.map((s) => s.name + ' ' + fmt(s.values[i])).join(', ')),
        svg('rect', { class: 'hit', x: L + i * slot, y: T, width: slot, height: plotH }));
      for (const s of series) {
        const v = s.values[i];
        if (!v) continue;
        const top = y(stacked ? base + v : v), bottom = y(stacked ? base : 0);
        // 2 px gap between stacked segments; rounded data-end only on the top segment.
        g.append(svg('rect', { class: s.cls, x, y: top, width: bw, height: Math.max(bottom - top - (stacked && base ? 2 : 0), 1), rx: 3 }));
        if (stacked) base += v;
      }
      root.append(g, svg('text', { x: L + i * slot + slot / 2, y: H - 6, 'text-anchor': 'middle', class: 'muted' }, lab));
    });
    return root;
  }

  // A rate line, 0–100 %, with dots you can hover.
  function rateLine({ labels, values, title }) {
    const W = 640, H = 150, L = 40, B = 24, T = 10, plotH = H - B - T, n = labels.length, slot = (W - L) / n;
    const x = (i) => L + i * slot + slot / 2, y = (v) => T + plotH - v * plotH;
    const root = svg('svg', { class: 'stats-chart', viewBox: '0 0 ' + W + ' ' + H, role: 'img', 'aria-label': title });
    for (const f of [0, 0.5, 1]) root.append(svg('line', { class: 'grid', x1: L, x2: W, y1: y(f), y2: y(f) }), svg('text', { x: L - 6, y: y(f) + 4, 'text-anchor': 'end', class: 'muted' }, pct(f)));
    const pts = values.map((v, i) => (v == null ? null : [x(i), y(v)]));
    let d = '';
    pts.forEach((p, i) => { if (p) d += (d && pts[i - 1] ? 'L' : 'M') + p[0].toFixed(1) + ' ' + p[1].toFixed(1); });
    root.append(svg('path', { class: 'line', d }));
    pts.forEach((p, i) => {
      root.append(svg('text', { x: x(i), y: H - 6, 'text-anchor': 'middle', class: 'muted' }, labels[i]));
      if (p) root.append(svg('g', { class: 'dot' }, svg('title', null, labels[i] + ': ' + pct(values[i])), svg('circle', { class: 'hit', cx: p[0], cy: p[1], r: 12 }), svg('circle', { cx: p[0], cy: p[1], r: 4.5 })));
    });
    return root;
  }

  // ---------- Week ----------
  function weekView(ws) {
    const s = st.settings;
    const dates = D.range(ws, D.addDays(ws, 6));
    const occs = st.occurrences(dates[0], dates[6]);
    const { rows, total } = TB.stats.weekStats(occs, st.categories);
    const byDay = dates.map((d) => occs.filter((o) => o.date === d));
    const free = byDay.map((list) => TB.stats.freeMinutes(list, s.day_start_hour, s.day_end_hour));
    const max = Math.max(1, ...rows.map((r) => r.planned));
    return [
      h('div', { class: 'stats-summary' }, tile('Planned', hrs(total.planned)), tile('Done', hrs(total.done)), tile('Completion', pct(total.rate)), tile('Free time', hrs(free.reduce((a, b) => a + b, 0)))),
      rows.length ? h('section', null,
        h('div', { class: 'stats-sec-head' }, h('h3', null, 'By category'), legend([['planned', 'Planned'], ['done', 'Done']])),
        // HTML rows, not SVG, so long category names wrap instead of being cut off.
        h('ul', { class: 'cat-bars' }, rows.map((r) => h('li', { style: { '--cat': r.color || 'var(--text-faint)' }, title: r.name + ': ' + hrs(r.done) + ' done of ' + hrs(r.planned) },
          h('span', { class: 'cat-bars-name' }, h('i', { class: 'cat-dot', 'aria-hidden': 'true' }), r.name),
          h('span', { class: 'cat-bars-track', 'aria-hidden': 'true' },
            h('span', { class: 'planned', style: { width: (r.planned / max) * 100 + '%' } }), h('span', { class: 'done', style: { width: (r.done / max) * 100 + '%' } })),
          h('span', { class: 'cat-bars-num num' }, hrs(r.done) + ' / ' + hrs(r.planned)),
          h('span', { class: 'cat-bars-pct num' }, pct(r.rate))))),
        table('Planned and done per category', ['Category', 'Planned', 'Done', 'Rate'], rows.map((r) => [r.name, hrs(r.planned), hrs(r.done), pct(r.rate)])))
        : h('p', { class: 'empty' }, 'Nothing planned this week.'),
      byDay.some(TB.stats.hasOverlap) ? h('p', { class: 'stats-note' }, 'Overlapping blocks count twice.') : null,
      h('section', null, h('div', { class: 'stats-sec-head' }, h('h3', null, 'Free time per day'), h('span', { class: 'muted num' }, D.fmtMin(s.day_start_hour * 60) + '–' + D.fmtMin(s.day_end_hour * 60))),
        h('ul', { class: 'free-days' }, dates.map((d, i) => h('li', null, h('span', { class: 'muted' }, D.label(d)),
          h('b', { class: 'num' }, hrs(free[i])), h('span', { class: 'muted num' }, hrs(byDay[i].reduce((t, o) => t + o.end_min - o.start_min, 0)) + ' planned'))))),
    ];
  }

  // ---------- Trends (12 weeks) ----------
  function trendsView() {
    const end = D.startOfWeek(D.today(), st.settings.week_start);
    const starts = Array.from({ length: 12 }, (_, i) => D.addDays(end, (i - 11) * 7));
    const w = TB.stats.weekly(st.occurrences(starts[0], D.addDays(end, 6)), starts, D.addDays);
    const labels = starts.map(weekShort);
    const last4 = w.slice(-4), prev4 = w.slice(-8, -4);
    const sum = (a, k) => a.reduce((t, x) => t + x[k], 0);
    const change = sum(prev4, 'done') ? (sum(last4, 'done') - sum(prev4, 'done')) / sum(prev4, 'done') : null;
    return [
      h('div', { class: 'stats-summary' },
        tile('Done, 12 weeks', hrs(sum(w, 'done'))),
        tile('Weekly average', hrs(sum(w, 'done') / 12)),
        tile('Last 4 weeks', hrs(sum(last4, 'done')), change == null ? null : (change >= 0 ? '+' : '−') + Math.abs(Math.round(change * 100)) + '% vs the 4 before'),
        tile('Completion', pct(sum(w, 'planned') ? sum(w, 'done') / sum(w, 'planned') : null))),
      h('section', null, h('div', { class: 'stats-sec-head' }, h('h3', null, 'Hours per week'), legend([['planned', 'Planned'], ['done', 'Done']])),
        bars({ labels, title: 'Planned and done hours per week', fmt: (m) => hrs(m), series: [{ name: 'Planned', cls: 'planned', values: w.map((x) => x.planned) }, { name: 'Done', cls: 'done', values: w.map((x) => x.done) }] }),
        table('Hours per week', ['Week of', 'Planned', 'Done', 'Completion'], w.map((x, i) => [labels[i], hrs(x.planned), hrs(x.done), pct(x.rate)]))),
      h('section', null, h('div', { class: 'stats-sec-head' }, h('h3', null, 'Completion per week')),
        rateLine({ labels, values: w.map((x) => x.rate), title: 'Completion rate per week' })),
    ];
  }

  // ---------- Heatmap (36 weeks) ----------
  const LEVELS = [[0, 'None'], [60, 'Under 1 h'], [120, '1–2 h'], [240, '2–4 h'], [Infinity, '4 h or more']];
  const levelOf = (min) => (min <= 0 ? 0 : LEVELS.findIndex(([lim]) => min < lim) === -1 ? 4 : Math.max(1, LEVELS.findIndex(([lim]) => min < lim)));
  function heatView() {
    const WEEKS = 36, ws = st.settings.week_start;
    const end = D.startOfWeek(D.today(), ws), start = D.addDays(end, -(WEEKS - 1) * 7), today = D.today();
    const days = TB.stats.byDate(st.occurrences(start, D.addDays(end, 6)));
    const C = 14, G = 3, L = 38, T = 18;
    const VW = L + WEEKS * (C + G) + 24, VH = T + 7 * (C + G);
    // Drawn at its real size (cells stay 14 px); the wrapper scrolls on narrow screens.
    const root = svg('svg', { class: 'stats-chart heat', viewBox: '0 0 ' + VW + ' ' + VH, width: VW, height: VH, role: 'img', 'aria-label': 'Hours done per day, last 36 weeks' });
    for (let r = 0; r < 7; r += 2) root.append(svg('text', { x: L - 6, y: T + r * (C + G) + C - 3, 'text-anchor': 'end', class: 'muted' }, D.DOW_SHORT[(ws + r) % 7]));
    let lastMonth = '', active = 0, best = null;
    for (let w = 0; w < WEEKS; w++) {
      const wk = D.addDays(start, w * 7);
      if (wk.slice(5, 7) !== lastMonth) { lastMonth = wk.slice(5, 7); root.append(svg('text', { x: L + w * (C + G), y: 11, class: 'muted' }, D.MONTHS[+lastMonth - 1].slice(0, 3))); }
      for (let r = 0; r < 7; r++) {
        const d = D.addDays(wk, r);
        if (d > today) continue;
        const v = days[d] || { planned: 0, done: 0 };
        if (v.done) { active++; if (!best || v.done > best.done) best = { d, done: v.done }; }
        root.append(svg('g', { class: 'cell' }, svg('title', null, D.label(d, { year: true }) + ': ' + hrs(v.done) + ' done' + (v.planned ? ' of ' + hrs(v.planned) : '')),
          svg('rect', { x: L + w * (C + G), y: T + r * (C + G), width: C, height: C, rx: 3, 'data-level': levelOf(v.done) })));
      }
    }
    let streak = 0;
    for (let d = days[today] && days[today].done ? today : D.addDays(today, -1); days[d] && days[d].done; d = D.addDays(d, -1)) streak++;
    return [
      h('div', { class: 'stats-summary' }, tile('Days with work', String(active)), tile('Current streak', streak + (streak === 1 ? ' day' : ' days')),
        tile('Best day', best ? hrs(best.done) : '—', best ? D.label(best.d) : null)),
      h('section', null, h('div', { class: 'stats-sec-head' }, h('h3', null, 'Hours done per day'),
        h('ul', { class: 'stats-legend heat-legend' }, LEVELS.map(([, label], i) => h('li', null, h('i', { class: 'sw', 'data-level': i, 'aria-hidden': 'true' }), label)))),
        h('div', { class: 'heat-wrap' }, root)),
    ];
  }

  // ---------- Deadlines (6 months) ----------
  function deadlinesView() {
    const months = Array.from({ length: 6 }, (_, i) => { const t = D.today(); const dt = new Date(+t.slice(0, 4), +t.slice(5, 7) - 1 - (5 - i), 1); return dt.getFullYear() + '-' + String(dt.getMonth() + 1).padStart(2, '0'); });
    const rows = TB.sqlite.all("SELECT due_date, status, informational FROM deadlines WHERE status IN ('done','submitted','missed') AND due_date >= ?", [months[0] + '-01']);
    const rec = TB.stats.deadlineRecord(rows, months);
    const sum = (k) => rec.reduce((t, r) => t + r[k], 0);
    const all = sum('onTime') + sum('late') + sum('missed');
    const label = (m) => D.MONTHS[+m.slice(5) - 1].slice(0, 3);
    return [
      h('div', { class: 'stats-summary' }, tile('On time', all ? pct(sum('onTime') / all) : '—', all ? sum('onTime') + ' of ' + all : null),
        tile('Late', String(sum('late'))), tile('Missed', String(sum('missed'))), tile('Still open', String(TB.sqlite.get("SELECT COUNT(*) n FROM deadlines WHERE status = 'open' AND informational = 0 AND rule_id IS NULL").n))),
      all ? h('section', null, h('div', { class: 'stats-sec-head' }, h('h3', null, 'Closed deadlines per month'), legend([['ok', 'On time'], ['late', 'Late'], ['miss', 'Missed']])),
        bars({ labels: months.map(label), stacked: true, title: 'Deadlines on time, late and missed per month', fmt: (v) => String(Math.round(v)),
          series: [{ name: 'On time', cls: 'ok', values: rec.map((r) => r.onTime) }, { name: 'Late', cls: 'late', values: rec.map((r) => r.late) }, { name: 'Missed', cls: 'miss', values: rec.map((r) => r.missed) }] }),
        table('Deadlines per month', ['Month', 'On time', 'Late', 'Missed'], rec.map((r) => [label(r.month), r.onTime, r.late, r.missed])))
        : h('p', { class: 'empty' }, 'No closed deadlines in the last 6 months.'),
    ];
  }

  let isOpen = false;
  function open(startTab) {
    if (isOpen) return;
    isOpen = true;
    let tab = typeof startTab === 'string' ? startTab : 'week';
    let week = D.startOfWeek(st.view === 'month' ? D.today() : st.anchor, st.settings.week_start);
    const body = h('div', { class: 'dlg-body stats-body' });
    const TABS = [['week', 'Week'], ['trends', 'Trends'], ['heat', 'Heatmap'], ['deadlines', 'Deadlines']];
    const tabs = h('div', { class: 'seg stats-tabs', role: 'tablist', 'aria-label': 'Stats views' });
    const weekNav = () => h('div', { class: 'stats-weeknav' },
      h('button', { type: 'button', class: 'btn btn-icon btn-sm', 'aria-label': 'Previous week', onclick: () => { week = D.addDays(week, -7); draw(); } }, icon('left')),
      h('span', { class: 'num' }, D.rangeLabel(week, D.addDays(week, 6))),
      h('button', { type: 'button', class: 'btn btn-icon btn-sm', 'aria-label': 'Next week', onclick: () => { week = D.addDays(week, 7); draw(); } }, icon('right')));
    function draw() {
      tabs.replaceChildren(...TABS.map(([id, label]) => h('button', { type: 'button', role: 'tab', id: 'stats-tab-' + id, class: 'seg-btn', 'aria-selected': String(id === tab), onclick: () => { tab = id; draw(); } }, label)));
      const view = tab === 'week' ? weekView(week) : tab === 'trends' ? trendsView() : tab === 'heat' ? heatView() : deadlinesView();
      body.replaceChildren(h('div', { class: 'stats-top' }, tabs, tab === 'week' ? weekNav() : null), ...view.filter(Boolean));
    }
    draw();
    modal({ title: 'Stats', wide: true, build(dlg) { dlg.append(body); } }).then(() => { isOpen = false; });
  }

  TB.bus.on('app:mounted', () => {
    const b = document.getElementById('btn-stats');
    if (b) { b.append(icon('chart')); b.addEventListener('click', () => open()); }
  });

  TB.statsView = { open };
})();
