// Day + week time grid: header, hour gutter, columns, blocks (overlap layout), now-line.
(function () {
  'use strict';
  const { h, icon } = TB.dom;
  const D = TB.dates;
  const st = TB.state;
  let nowTimer = null;
  let lastViewKey = '';

  // px per minute comes from the --slot-h token (height of 15 min).
  function geometry() {
    const s = st.settings;
    const slotH = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--slot-h')) || 20;
    return { ppm: slotH / 15, dayStart: s.day_start_hour * 60, dayEnd: s.day_end_hour * 60, slot: s.slot_min };
  }

  function blockLabel(o) {
    const c = st.cat(o.category_id);
    return o.title + ', ' + D.fmtMin(o.start_min) + ' to ' + D.fmtMin(o.end_min) + (c ? ', ' + c.name : '') +
      (o.status !== 'planned' ? ', ' + o.status : '') + (o.rule_id ? ', repeats' : '') + (o.locked && o.source !== 'class' ? ', locked' : '') + (o.moved_count >= 3 ? ', moved ' + o.moved_count + ' times' : '') + (o.source === 'class' ? ', class' + (o.room ? ' in ' + o.room : '') : '');
  }

  function blockEl(o, lay, g) {
    const c = st.cat(o.category_id);
    const top = Math.max(o.start_min, g.dayStart), bottom = Math.min(o.end_min, g.dayEnd);
    const height = (bottom - top) * g.ppm;
    const overlap = lay && lay.overlapsWith.length;
    const proj = o.source === 'class' ? null : TB.projectsUI.projectOf(o);
    const tip = o.title + (proj ? ' · ' + proj.title : '') + '\n' + D.fmtMin(o.start_min) + '–' + D.fmtMin(o.end_min) + (c ? ' · ' + c.name : '') +
      (o.notes ? '\n' + o.notes : '') + (overlap ? '\nOverlaps with: ' + lay.overlapsWith.join(', ') : '');
    return h('div', {
      class: 'block' + (height < 36 ? ' is-short' : '') + (overlap ? ' is-overlap' : '') + (st.selected === o.key ? ' is-selected' : '') + (o.source === 'class' ? ' is-class' : '') + (proj ? ' has-proj' : '') + (TB.projectsUI.dimmed(o) ? ' is-dimmed' : ''),
      'data-key': o.key,
      'data-status': o.status,
      tabindex: '0',
      role: 'button',
      'aria-label': blockLabel(o) + (overlap ? ', overlaps with ' + lay.overlapsWith.join(', ') : ''),
      title: tip,
      style: {
        top: (top - g.dayStart) * g.ppm + 'px',
        height: Math.max(height - 1, 10) + 'px',
        '--x': lay ? lay.x : 0,
        '--w': lay ? lay.w : 1,
        zIndex: lay && lay.col ? String(1 + lay.col) : null,
        '--cat': c ? c.color : null,
        '--proj': proj && proj.color ? proj.color : null,
      },
    },
    h('div', { class: 'block-handle top', 'data-handle': 'top' }),
    h('div', { class: 'block-title' },
      o.status === 'done' ? icon('check', 13) : null,
      o.rule_id ? icon('repeat', 13) : null,
      o.locked && o.source !== 'class' ? icon('lock', 13) : null,
      o.source === 'class' && o.type !== 'lecture' ? h('span', { class: 'class-type' }, TB.semesterUI.TYPE[o.type]) : null,
      h('span', null, o.title)),
    h('div', { class: 'block-time' }, D.fmtMin(o.start_min) + '–' + D.fmtMin(o.end_min) + (o.room ? ' · ' + o.room : ''),
      o.moved_count >= 3 ? h('span', { class: 'moved-badge', title: 'Moved ' + o.moved_count + ' times' }, 'moved ' + o.moved_count + '×') : null),
    h('div', { class: 'block-handle bottom', 'data-handle': 'bottom' }));
  }

  function render(main) {
    const g = geometry();
    const dates = st.dates();
    const today = D.today();
    const occs = st.occurrences(dates[0], dates[dates.length - 1]);
    st.lastOccs = new Map(occs.map((o) => [o.key, o]));
    if (st.selected && !st.lastOccs.has(st.selected)) st.select(null);

    const byDate = new Map(dates.map((d) => [d, []]));
    for (const o of occs) if (byDate.has(o.date)) byDate.get(o.date).push(o);
    const dls = TB.deadlinesUI.placed(dates[0], dates[dates.length - 1]);
    const allDay = dls.filter((p) => p.min == null);
    const info = TB.semesterUI.dayInfo(dates);
    const anyBand = dates.some((d) => info.get(d).bands.length);

    // Keep scroll and focus across re-renders of the same view.
    const oldScroll = main.querySelector('.cal-scroll');
    const viewKey = st.view + ':' + g.dayStart + ':' + g.dayEnd;
    const keepScroll = oldScroll && lastViewKey === viewKey ? oldScroll.scrollTop : null;
    const focusedKey = document.activeElement && document.activeElement.dataset ? document.activeElement.dataset.key : null;
    lastViewKey = viewKey;

    const heads = [], cols = [], foots = [];
    let anyAfter = false;
    for (const d of dates) {
      const list = byDate.get(d);
      const before = list.filter((o) => o.end_min <= g.dayStart);
      const after = list.filter((o) => o.start_min >= g.dayEnd);
      const visible = list.filter((o) => o.end_min > g.dayStart && o.start_min < g.dayEnd);
      const lay = TB.layout.layoutDay(visible);
      const planned = list.reduce((t, o) => t + o.end_min - o.start_min, 0);
      const isToday = d === today;
      const outsideChip = (arr, where) => arr.length ? h('span', {
        class: 'chip outside-chip', title: arr.map((o) => D.fmtMin(o.start_min) + ' ' + o.title).join('\n'),
      }, arr.length + (arr.length === 1 ? ' block ' : ' blocks ') + where) : null;

      const di = info.get(d);
      heads.push(h('div', { class: 'cal-dayhead' + (isToday ? ' is-today' : '') + (di.weekend ? ' is-weekend' : '') },
        h('button', {
          type: 'button', 'data-open-day': d,
          'aria-label': D.label(d, { long: true, year: true }) + (st.view === 'week' ? ', open day view' : ''),
          disabled: st.view === 'day',
        },
        h('span', { class: 'dow' }, D.DOW_SHORT[D.dow(d)]),
        h('span', { class: 'dom' }, D.dayNum(d)),
        h('bdi', { class: 'alt-date' }, D.alt(d))),
        h('span', { class: 'meta' }, planned ? D.fmtHours(planned) + ' planned' : ' '),
        h('button', { type: 'button', class: 'btn btn-ghost btn-icon dayhead-more', 'aria-label': 'Day options for ' + D.label(d, { long: true }) + ': running late' + (info.terms ? ', university closed, timetable' : ''), title: 'Running late' + (info.terms ? ', university closed, timetable…' : '…'), onclick: () => TB.swapUI.dayMenu(d) }, icon('more', 14)),
        outsideChip(before, 'before ' + D.fmtMin(g.dayStart))));

      const col = h('div', { class: 'cal-col' + (isToday ? ' is-today' : '') + (di.weekend ? ' is-weekend' : '') + (di.noClass ? ' is-noclass' : ''), 'data-date': d, role: 'group', 'aria-label': D.label(d, { long: true }) });
      for (const o of visible) col.append(blockEl(o, lay.get(o.key), g));
      for (const p of dls) if (p.date === d && p.min != null) col.append(TB.deadlinesUI.markerEl(p, g));
      for (const gh of TB.deadlinesUI.ghostEls(d, g)) col.append(gh);
      cols.push(col);
      if (after.length) anyAfter = true;
      foots.push(h('div', null, outsideChip(after, 'after ' + D.fmtMin(g.dayEnd))));
    }

    const gutter = h('div', { class: 'cal-gutter', 'aria-hidden': 'true' });
    for (let m = g.dayStart; m < g.dayEnd; m += 60) gutter.append(h('div', { class: 'cal-hour', style: { top: (m - g.dayStart) * g.ppm + 'px' } }, D.fmtMin(m)));

    const scroll = h('div', { class: 'cal-scroll' },
      h('div', { class: 'cal-body', style: { '--body-h': (g.dayEnd - g.dayStart) * g.ppm + 'px' } }, gutter, cols));
    const cal = h('div', {
      class: 'cal', style: { '--cols': dates.length, '--slot-min': g.slot },
    },
    // Phone, today: overdue + next deadlines with live countdowns (7.9).
    TB.device.isPhone && st.view === 'day' && dates[0] === today ? TB.deadlinesUI.todayCard() : null,
    h('div', { class: 'cal-head' }, h('div', { class: 'cal-corner' }, info.badge ? h('span', { class: 'week-badge', id: 'week-badge', title: info.badge.text, role: 'img', 'aria-label': info.badge.text }, h('b', null, 'W' + info.badge.week), info.badge.short ? h('span', null, info.badge.short) : null) : null), heads),
    // All-day lane: all-day deadlines, term periods, holidays and breaks. Only shown when something is in it.
    allDay.length || anyBand ? h('div', { class: 'cal-allday', role: 'group', 'aria-label': 'All day' }, h('div', { class: 'cal-corner cal-allday-label' }, 'All day'),
      dates.map((d) => h('div', { class: 'cal-allday-cell' },
        info.get(d).bands.map((b) => h('span', { class: 'term-band', 'data-kind': b.kind, title: b.text }, b.text)),
        allDay.filter((p) => p.date === d).map(TB.deadlinesUI.chipEl)))) : null,
    scroll,
    anyAfter ? h('div', { class: 'cal-foot' }, h('div'), foots) : null);

    main.replaceChildren(cal);
    cal.style.setProperty('--scrollbar-w', (scroll.offsetWidth - scroll.clientWidth) + 'px');

    if (keepScroll != null) scroll.scrollTop = keepScroll;
    else {
      // First paint: show now (if visible) or 08:00, with an hour of context above.
      const target = dates.includes(today) ? D.nowMin() - 90 : 8 * 60 - 30;
      scroll.scrollTop = Math.max(0, (target - g.dayStart) * g.ppm);
    }
    if (focusedKey) {
      const el = cal.querySelector('.block[data-key="' + CSS.escape(focusedKey) + '"]');
      if (el) el.focus({ preventScroll: true });
    }
    placeNowLine(cal, g);
    clearInterval(nowTimer);
    nowTimer = setInterval(() => { if (cal.isConnected) placeNowLine(cal, g); else clearInterval(nowTimer); }, 60000);
  }

  function placeNowLine(cal, g) {
    const old = cal.querySelector('.now-line');
    if (old) old.remove();
    const col = cal.querySelector('.cal-col[data-date="' + D.today() + '"]');
    const now = D.nowMin();
    if (!col || now < g.dayStart || now >= g.dayEnd) return;
    col.append(h('div', { class: 'now-line', style: { top: (now - g.dayStart) * g.ppm + 'px' }, 'aria-hidden': 'true' }));
  }

  // Selection only toggles a class; no re-render.
  TB.bus.on('selection:changed', (key) => {
    for (const el of document.querySelectorAll('.block.is-selected')) el.classList.remove('is-selected');
    if (key) {
      const el = document.querySelector('.block[data-key="' + CSS.escape(key) + '"]');
      if (el) el.classList.add('is-selected');
    }
  });

  // Day header click opens that day.
  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-open-day]');
    if (b && !b.disabled) st.openDay(b.dataset.openDay);
  });

  TB.grid = { render, geometry };
})();
