// FROZEN copy of js/domain/recurrence.js as shipped in v2 (commit 02aa16b), used only to prove the v5 migration
// is lossless (PROMPTv3 6.3). Never edit. Exposed as TB.recurrenceV1.
// Pure: expand recurrence rules into occurrences for a date range. No DOM, no DB.
// Weekday convention: JS getDay() (Sun = 0). 'weekdays' = Mon–Fri. by_weekday bit (1 << dow).
(function () {
  'use strict';
  const D = TB.dates;

  function matches(rule, date) {
    const dow = D.dow(date);
    if (rule.freq === 'daily') return true;
    if (rule.freq === 'weekdays') return dow >= 1 && dow <= 5;
    if (rule.freq === 'weekly') return ((rule.by_weekday >> dow) & 1) === 1;
    return false;
  }

  // Occurrence shape shared by real blocks and virtual ones.
  function fromBlock(b) {
    return {
      key: 'b' + b.id, id: b.id, virtual: false,
      date: b.date, start_min: b.start_min, end_min: b.end_min,
      title: b.title, category_id: b.category_id, task_id: b.task_id, notes: b.notes, status: b.status,
      rule_id: b.rule_id, rule_date: b.rule_date,
    };
  }

  // overrides: blocks rows with rule_id set (any status, incl. 'cancelled' tombstones).
  // An override row (or tombstone) for (rule, date) replaces that virtual occurrence.
  function expand(rules, overrides, a, b) {
    const taken = new Set(overrides.map((o) => o.rule_id + ':' + o.rule_date));
    const out = [];
    for (const r of rules) {
      const from = a > r.dtstart ? a : r.dtstart;
      const to = r.until && r.until < b ? r.until : b;
      for (let d = from; d <= to; d = D.addDays(d, 1)) {
        if (!matches(r, d) || taken.has(r.id + ':' + d)) continue;
        out.push({
          key: 'r' + r.id + ':' + d, id: null, virtual: true,
          date: d, start_min: r.start_min, end_min: r.end_min,
          title: r.title, category_id: r.category_id, task_id: null, notes: r.notes, status: 'planned',
          rule_id: r.id, rule_date: d,
        });
      }
    }
    return out;
  }

  // Bitmask for a weekly rule on the weekday of date.
  const weekdayBit = (date) => 1 << D.dow(date);

  TB.recurrenceV1 = { matches, expand, fromBlock, weekdayBit };
})();
