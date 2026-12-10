// Pure: overlap clustering + column assignment for one day's blocks. Intervals are half-open.
(function () {
  'use strict';

  const overlaps = (a, b) => a.start_min < b.end_min && b.start_min < a.end_min;

  // items: [{ key, start_min, end_min, title, status }]. Cancelled items are skipped.
  // Returns Map key → { col, cols, overlapsWith: [titles], x, w } (x, w: share of the column width).
  // A cluster where each later block starts at least STAGGER min after the ones it overlaps is drawn like a stack of cards
  // (each indented a little, nearly full width) so titles stay readable; blocks starting together sit side by side.
  const STAGGER = 30, INDENT = 0.16;
  function layoutDay(items) {
    const list = items.filter((o) => o.status !== 'cancelled')
      .slice().sort((a, b) => a.start_min - b.start_min || b.end_min - a.end_min);
    const out = new Map();
    let cluster = [];
    let colEnds = [];
    let maxEnd = -1;

    function flush() {
      const cols = colEnds.length;
      const stack = cols > 1 && cluster.every((it) => cluster.every((c) => c === it || !overlaps(c.o, it.o) || c.col >= it.col || it.o.start_min - c.o.start_min >= STAGGER));
      for (const it of cluster) {
        const others = cluster.filter((c) => c !== it && overlaps(c.o, it.o)).map((c) => c.o.title);
        const x = stack ? Math.min(it.col * INDENT, 0.5) : it.col / cols;
        out.set(it.o.key, { col: it.col, cols, overlapsWith: others, x, w: stack ? 1 - x : 1 / cols });
      }
      cluster = [];
      colEnds = [];
    }

    for (const o of list) {
      if (o.start_min >= maxEnd && cluster.length) flush();
      let col = colEnds.findIndex((end) => end <= o.start_min);
      if (col < 0) { col = colEnds.length; colEnds.push(o.end_min); } else colEnds[col] = o.end_min;
      cluster.push({ o, col });
      maxEnd = Math.max(maxEnd, o.end_min);
    }
    if (cluster.length) flush();
    return out;
  }

  TB.layout = { layoutDay, overlaps };
})();
