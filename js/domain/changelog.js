// Pure: plans the undo of one change group. No DOM, no DB.
// A change is { seq, tbl, row_id, op: 'insert'|'update'|'delete', before_json, after_json, side_effect }.
// current(tbl, row_id) returns the row as it is now, or null.
(function () {
  'use strict';

  // Rows compare by value, whatever the key order.
  const canon = (r) => (r == null ? 'null' : JSON.stringify(Object.keys(r).sort().map((k) => [k, r[k]])));
  const parse = (s) => (s == null ? null : JSON.parse(s));

  // → { ok: true, steps } | { ok: false, conflict: change, row }.
  // Refuses the whole undo when any touched row no longer equals what the group left behind (never partial).
  // A row touched twice is checked against its last change only; steps run in reverse seq.
  // sideOnly = "Undo pushes only": revert just the rows the app moved, keep the rest.
  function planUndo(changes, current, sideOnly) {
    const cs = changes.filter((c) => !sideOnly || c.side_effect).sort((a, b) => a.seq - b.seq);
    const last = new Map();
    for (const c of cs) last.set(c.tbl + ':' + c.row_id, c);
    for (const c of last.values()) {
      const want = parse(c.after_json);
      if (canon(current(c.tbl, c.row_id)) !== canon(want)) return { ok: false, conflict: c, row: want || parse(c.before_json) };
    }
    const steps = cs.reverse().map((c) =>
      c.op === 'insert' ? { op: 'delete', tbl: c.tbl, row_id: c.row_id }
        : { op: c.op === 'update' ? 'update' : 'insert', tbl: c.tbl, row_id: c.row_id, row: parse(c.before_json) });
    return { ok: true, steps };
  }

  // Reverting an undo is a redo; reverting anything else (incl. a redo) is an undo.
  // So a group is undone iff the newest group in its revert chain is an 'undo'.
  const revertKind = (kind) => (kind === 'undo' ? 'redo' : 'undo');
  const baseLabel = (label) => label.replace(/^(Undo|Redo): /, '');

  TB.changelog = { planUndo, revertKind, baseLabel, canon };
})();
