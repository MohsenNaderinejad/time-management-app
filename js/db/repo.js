// The only place that writes SQL against app tables. Every write runs in tx() and emits data:changed once.
(function () {
  'use strict';
  const S = TB.sqlite;
  const now = () => TB.dates.stamp();

  let depth = 0;
  function tx(fn) {
    const db = S.db;
    const outer = depth === 0;
    if (outer && TB.storage && TB.storage.readOnly) throw new Error('This tab is read-only: Timebox is open in another tab.');
    if (outer) db.exec('BEGIN;');
    depth++;
    try {
      const r = fn();
      depth--;
      if (outer) { db.exec('COMMIT;'); TB.bus.emit('data:changed'); }
      return r;
    } catch (e) {
      depth--;
      if (outer) { try { db.exec('ROLLBACK;'); } catch (_) { /* nothing to roll back */ } }
      throw e;
    }
  }

  // INSERT/UPDATE builders over the table's real columns (PRAGMA table_info, cached per connection),
  // so callers can pass partial objects or occurrences with extra keys. Tables without an id use rowid.
  const colCache = new WeakMap();
  function cols(tbl) {
    let m = colCache.get(S.db);
    if (!m) colCache.set(S.db, (m = new Map()));
    let c = m.get(tbl);
    if (!c) {
      c = S.all('PRAGMA table_info(' + tbl + ')').map((r) => r.name);
      if (!c.includes('id')) c.push('rowid');
      m.set(tbl, c);
    }
    return c;
  }
  function insert(table, row) {
    const keys = cols(table).filter((c) => row[c] !== undefined);
    return S.run('INSERT INTO ' + table + ' (' + keys.join(',') + ') VALUES (' + keys.map(() => '?').join(',') + ')', keys.map((k) => row[k])).lastId;
  }
  function update(table, id, patch) {
    const keys = cols(table).filter((c) => c !== 'id' && c !== 'rowid' && patch[c] !== undefined);
    if (!keys.length) return;
    S.run('UPDATE ' + table + ' SET ' + keys.map((k) => k + ' = ?').join(', ') + ' WHERE rowid = ?', [...keys.map((k) => patch[k]), id]);
  }
  const rowOf = (tbl, id) => S.get('SELECT ' + (cols(tbl).includes('id') ? '' : 'rowid, ') + '* FROM ' + tbl + ' WHERE rowid = ?', [id]);

  // ---------- Change log (PROMPTv3 5.2) ----------
  // Every user action is one group in one transaction; logged tables are written only through insertRow /
  // updateRow / deleteRow, which record the row before and after. Dependents are handled here explicitly,
  // never by ON DELETE CASCADE / SET NULL, so every changed row is in the log and one undo restores all.
  let cur = null; // { id, seq, side } of the open group
  function group(meta, fn) {
    if (cur) return fn(); // a nested action joins the outer group
    let info = null;
    const out = tx(() => {
      const id = insert('change_groups', { at: now(), kind: meta.kind, reason: meta.reason || 'manual', label: meta.label,
        device: TB.device ? TB.device.label : '', reverts_id: meta.reverts_id == null ? null : meta.reverts_id });
      cur = { id, seq: 0, side: 0 };
      try {
        const r = fn();
        if (cur.seq) info = Object.assign({}, meta, { id, changes: cur.seq, sideEffects: cur.side });
        else S.run('DELETE FROM change_groups WHERE id = ?', [id]); // nothing changed: no history entry
        return r;
      } finally { cur = null; }
    });
    if (info) TB.bus.emit('change:group', info);
    return out;
  }
  function log(tbl, id, op, before, after, side) {
    if (!cur) throw new Error('Write to ' + tbl + ' outside a change group');
    cur.seq++;
    if (side) cur.side++;
    S.run('INSERT INTO changes (group_id, seq, tbl, row_id, op, before_json, after_json, side_effect) VALUES (?,?,?,?,?,?,?,?)',
      [cur.id, cur.seq, tbl, id, op, before && JSON.stringify(before), after && JSON.stringify(after), side ? 1 : 0]);
  }
  function insertRow(tbl, row, side) {
    const id = insert(tbl, row);
    log(tbl, id, 'insert', null, rowOf(tbl, id), side);
    return id;
  }
  function updateRow(tbl, id, patch, side) {
    const before = rowOf(tbl, id);
    if (!before) throw new Error('No ' + tbl + ' row ' + id);
    update(tbl, id, patch);
    const after = rowOf(tbl, id);
    if (TB.changelog.canon(before) !== TB.changelog.canon(after)) log(tbl, id, 'update', before, after, side);
  }
  function deleteRow(tbl, id, side) {
    const before = rowOf(tbl, id);
    if (!before) return;
    S.run('DELETE FROM ' + tbl + ' WHERE rowid = ?', [id]);
    log(tbl, id, 'delete', before, null, side);
  }

  // Undo (or redo) group gid as a new group. Throws "Can't undo: …" and changes nothing when any row moved on since.
  // → the new group's id.
  function revert(gid, sideOnly) {
    const g = S.get('SELECT * FROM change_groups WHERE id = ?', [gid]);
    if (!g) throw new Error("Can't undo: that change is no longer in the history");
    const plan = TB.changelog.planUndo(S.all('SELECT * FROM changes WHERE group_id = ? ORDER BY seq', [gid]), rowOf, sideOnly);
    if (!plan.ok) {
      const r = rowOf(plan.conflict.tbl, plan.conflict.row_id) || plan.row; // name it as it looks now
      throw new Error("Can't undo: '" + (r.title || r.name || 'an item') + "' changed since");
    }
    if (!plan.steps.length) throw new Error('Nothing to undo');
    const kind = TB.changelog.revertKind(g.kind);
    let id = null;
    group({ kind, reason: g.reason, reverts_id: gid, label: (kind === 'redo' ? 'Redo: ' : 'Undo: ') + TB.changelog.baseLabel(g.label) }, () => {
      id = cur.id;
      for (const s of plan.steps) {
        if (s.op === 'delete') deleteRow(s.tbl, s.row_id);
        else if (s.op === 'update') updateRow(s.tbl, s.row_id, s.row);
        else insertRow(s.tbl, s.row);
      }
    });
    return id;
  }
  // Would revert(gid) pass its conflict check right now?
  const canRevert = (gid) => TB.changelog.planUndo(S.all('SELECT * FROM changes WHERE group_id = ? ORDER BY seq', [gid]), rowOf).ok;
  // The newest group in gid's revert chain (gid itself when never reverted).
  function revertTip(gid) {
    for (let r; (r = S.get('SELECT id FROM change_groups WHERE reverts_id = ? ORDER BY id DESC LIMIT 1', [gid]));) gid = r.id;
    return S.get('SELECT * FROM change_groups WHERE id = ?', [gid]);
  }
  // User actions since `from` (a stamp), newest first, each with its undo state.
  function listGroups(from) {
    return S.all("SELECT * FROM change_groups WHERE at >= ? AND reverts_id IS NULL ORDER BY id DESC", [from]).map((g) => {
      const tip = revertTip(g.id);
      return Object.assign(g, { tip: tip.id, undone: tip.kind === 'undo' });
    });
  }
  // Settings → "Compact history": drop user actions older than `before`; their undo/redo groups and changes cascade.
  function compactHistory(before) {
    return tx(() => S.run('DELETE FROM change_groups WHERE at < ? AND reverts_id IS NULL', [before]).changes);
  }

  // ---------- Settings ----------
  function getSettings(db) {
    const out = Object.assign({}, TB.schema.SETTINGS_DEFAULTS);
    for (const r of S.all('SELECT key, value FROM settings', null, db)) {
      try { out[r.key] = JSON.parse(r.value); } catch (_) { /* keep default for a corrupt value */ }
    }
    const D0 = TB.schema.SETTINGS_DEFAULTS;
    const days = out.work_days;
    if (!Array.isArray(days) || !days.length || days.some((x) => !Number.isInteger(x) || x < 0 || x > 6)) out.work_days = D0.work_days;
    if (TB.tz && !TB.tz.isValidZone(out.default_deadline_tz)) out.default_deadline_tz = D0.default_deadline_tz;
    if (!Number.isInteger(out.reminder_hour) || out.reminder_hour < 0 || out.reminder_hour > 23) out.reminder_hour = D0.reminder_hour;
    const isMin = (v) => Number.isInteger(v) && v >= 0 && v <= 1440;
    for (const k of ['plan_window_start', 'plan_window_end']) if (out[k] != null && !isMin(out[k])) out[k] = null;
    const ps = out.plan_window_start != null ? out.plan_window_start : out.day_start_hour * 60, pe = out.plan_window_end != null ? out.plan_window_end : out.day_end_hour * 60;
    if (ps >= pe) { out.plan_window_start = null; out.plan_window_end = null; }
    if (!(typeof out.hard_buffer_pct === 'number' && out.hard_buffer_pct >= 0 && out.hard_buffer_pct <= 100)) out.hard_buffer_pct = D0.hard_buffer_pct;
    if (!(typeof out.risk_k === 'number' && out.risk_k >= 0 && out.risk_k <= 2)) out.risk_k = D0.risk_k;
    const slotOk = (v) => Number.isInteger(v) && v > 0 && v % (out.slot_min || 15) === 0;
    if (!slotOk(out.plan_chunk_min) || !slotOk(out.plan_chunk_max) || out.plan_chunk_min > out.plan_chunk_max) { out.plan_chunk_min = D0.plan_chunk_min; out.plan_chunk_max = D0.plan_chunk_max; }
    if (!['spread', 'asap'].includes(out.plan_strategy)) out.plan_strategy = D0.plan_strategy;
    if (!['auto', 'anchor', 'exact', 'push'].includes(out.swap_mode)) out.swap_mode = D0.swap_mode;
    if (!['ask', 'overlap', 'bump'].includes(out.on_overlap)) out.on_overlap = D0.on_overlap;
    if (!['inbox', 'next_days'].includes(out.bump_overflow)) out.bump_overflow = D0.bump_overflow;
    if (!Array.isArray(out.weekend_days) || out.weekend_days.some((x) => !(Number.isInteger(x) && x >= 0 && x <= 6))) out.weekend_days = D0.weekend_days.slice();
    const rd = out.reminder_defaults;
    if (!rd || typeof rd !== 'object' || Array.isArray(rd) || Object.values(rd).some((l) => !Array.isArray(l) || l.some((o) => !(Number.isInteger(o) && o > 0)))) out.reminder_defaults = D0.reminder_defaults;
    return out;
  }
  function setSettings(patch) {
    tx(() => {
      for (const k in patch) S.run('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', [k, JSON.stringify(patch[k])]);
    });
  }

  // ---------- Categories ----------
  const listCategories = () => S.all('SELECT * FROM categories ORDER BY sort_order, id');
  const CAT_REFS = ['blocks', 'tasks', 'recurrence_rules', 'deadlines']; // tables with category_id, emptied explicitly on delete
  const q = (t) => '"' + t + '"';

  function slugify(name) {
    const base = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'cat';
    let slug = base, n = 2;
    while (S.get('SELECT 1 AS x FROM categories WHERE slug = ?', [slug])) slug = base + '-' + n++;
    return slug;
  }
  function createCategory({ name, color }) {
    return group({ kind: 'create', label: 'Added category ' + q(name.trim()) }, () => {
      const order = S.get('SELECT COALESCE(MAX(sort_order), -1) + 1 AS n FROM categories').n;
      return insertRow('categories', { name: name.trim(), slug: slugify(name), color, sort_order: order, created_at: now() });
    });
  }
  function updateCategory(id, patch) {
    const c = rowOf('categories', id);
    group({ kind: 'edit', label: 'Edited category ' + q(c ? c.name : '') }, () => updateRow('categories', id, patch));
  }
  function moveCategory(id, dir) {
    group({ kind: 'edit', label: 'Reordered categories' }, () => {
      const list = listCategories();
      const i = list.findIndex((c) => c.id === id), j = i + dir;
      if (i < 0 || j < 0 || j >= list.length) return;
      [list[i], list[j]] = [list[j], list[i]];
      list.forEach((c, k) => updateRow('categories', c.id, { sort_order: k }));
    });
  }
  function categoryUsage(id) {
    return CAT_REFS.reduce((n, t) => n + S.get('SELECT count(*) AS n FROM ' + t + ' WHERE category_id = ?', [id]).n, 0);
  }
  // reassignTo = another category id, or null to leave items uncategorized.
  function deleteCategory(id, reassignTo) {
    const c = rowOf('categories', id);
    group({ kind: 'delete', label: 'Deleted category ' + q(c ? c.name : '') }, () => {
      for (const t of CAT_REFS)
        for (const r of S.all('SELECT id FROM ' + t + ' WHERE category_id = ?', [id])) updateRow(t, r.id, { category_id: reassignTo || null });
      deleteRow('categories', id);
    });
  }

  // ---------- Tasks ----------
  const listTasks = () => S.all(`SELECT * FROM tasks WHERE status IN ('open','scheduled','done')
    ORDER BY CASE status WHEN 'done' THEN 1 ELSE 0 END, priority DESC, sort_order, id`);
  const getTask = (id) => S.get('SELECT * FROM tasks WHERE id = ?', [id]);
  // A task's milestone must be a deadline of the task's own project (10.2).
  function checkMilestone(t) {
    if (t.milestone_id == null) return;
    const d = S.get('SELECT project_id FROM deadlines WHERE id = ?', [t.milestone_id]);
    if (!d || d.project_id == null || d.project_id !== t.project_id) throw new Error('That milestone belongs to another project.');
  }
  function createTask(t) {
    checkMilestone(t);
    return group({ kind: 'create', label: 'Added task ' + q(t.title.trim()) }, () => {
      const order = S.get('SELECT COALESCE(MAX(sort_order), -1) + 1 AS n FROM tasks').n;
      const ts = now();
      return insertRow('tasks', Object.assign({ notes: '', status: 'open', sort_order: order, created_at: ts, updated_at: ts }, t, { title: t.title.trim() }));
    });
  }
  function updateTask(id, patch) {
    const t = getTask(id);
    checkMilestone(Object.assign({}, t, patch));
    const verb = patch.status === 'done' && t.status !== 'done' ? 'Completed task ' : 'Edited task ';
    group({ kind: 'edit', label: verb + q(t.title) }, () => {
      // Completing a repeating task logs this one and moves it to the next date (PROMPTv3 6.8).
      if (patch.status === 'done' && t.status !== 'done' && t.rule_id) {
        const rest = Object.assign({}, patch);
        delete rest.status;
        return advanceTask(Object.assign({}, t, rest), 'done', rest);
      }
      updateRow('tasks', id, Object.assign({}, patch, { updated_at: now() }));
      // Title, category and project of the series follow the task.
      if (t.rule_id && ['title', 'category_id', 'project_id'].some((k) => patch[k] !== undefined))
        updateRow('recurrence_rules', t.rule_id, pick(patch, ['title', 'category_id', 'project_id']), true);
    });
  }
  function deleteTask(id) {
    const t = getTask(id);
    group({ kind: 'delete', label: 'Deleted task ' + q(t.title) }, () => {
      // Blocks keep their history and lose the link.
      for (const b of S.all('SELECT id FROM blocks WHERE task_id = ?', [id])) updateRow('blocks', b.id, { task_id: null, updated_at: now() });
      for (const x of S.all('SELECT id FROM checklist_items WHERE task_id = ?', [id])) deleteRow('checklist_items', x.id);
      for (const c of S.all('SELECT id FROM task_completions WHERE task_id = ?', [id])) deleteRow('task_completions', c.id);
      if (t.rule_id) dropTaskRule(t);
      deleteRow('tasks', id);
    });
  }

  // ---------- Blocks ----------
  const blocksInRange = (a, b) => S.all("SELECT * FROM blocks WHERE date BETWEEN ? AND ? AND status <> 'cancelled' ORDER BY date, start_min, id", [a, b]);
  const getBlock = (id) => S.get('SELECT * FROM blocks WHERE id = ?', [id]);
  const countBlocks = (db) => S.get("SELECT count(*) AS n FROM blocks WHERE status <> 'cancelled'", null, db).n;
  const moved = (p) => p.date !== undefined || p.start_min !== undefined || p.end_min !== undefined;

  function createBlock(b) {
    return group({ kind: 'create', label: 'Added ' + q(b.title.trim()) }, () => {
      const ts = now();
      const id = insertRow('blocks', Object.assign({ notes: '', status: 'planned', created_at: ts, updated_at: ts }, b, { title: b.title.trim() }));
      const t = b.task_id && getTask(b.task_id);
      if (t && t.status === 'open') updateRow('tasks', t.id, { status: 'scheduled', updated_at: ts });
      return id;
    });
  }
  function updateBlock(id, patch) {
    const b = getBlock(id);
    group({ kind: 'edit', label: (moved(patch) ? 'Moved ' : 'Edited ') + q(b.title) }, () => updateRow('blocks', id, Object.assign({}, patch, { updated_at: now() })));
  }
  function deleteBlock(id) {
    const b = getBlock(id);
    group({ kind: 'delete', label: 'Deleted ' + q(b.title) }, () => {
      deleteRow('blocks', id);
      reopenTaskIfUnscheduled(b.task_id);
    });
  }
  const taskHasBlocks = (taskId) => !!S.get('SELECT 1 AS x FROM blocks WHERE task_id = ? LIMIT 1', [taskId]);
  function reopenTaskIfUnscheduled(taskId) {
    const t = taskId && getTask(taskId);
    if (t && t.status === 'scheduled' && !taskHasBlocks(taskId)) updateRow('tasks', taskId, { status: 'open', updated_at: now() });
  }

  // ---------- Recurrence ----------
  const RC = () => TB.recurrence;
  const RR = () => TB.rrule;
  const getRule = (id) => S.get('SELECT * FROM recurrence_rules WHERE id = ?', [id]);
  const rulesInRange = (a, b) => S.all(`SELECT * FROM recurrence_rules WHERE kind = 'block' AND ((dtstart <= ? AND (last_date IS NULL OR last_date >= ?))
    OR id IN (SELECT rule_id FROM rule_dates WHERE kind = 'add' AND date BETWEEN ? AND ?))`, [b, a, a, b]);
  // Override rows (incl. tombstones) whose original occurrence falls in [a, b]; used to suppress virtual ones.
  const overridesInRange = (a, b) => S.all('SELECT * FROM blocks WHERE rule_id IS NOT NULL AND rule_date BETWEEN ? AND ?', [a, b]);
  // EXDATE/RDATE rows and pauses of the given rules, shaped for recurrence.expand's ctx.
  function ruleCtx(ids) {
    const dates = new Map(), pauses = new Map();
    const list = ids.filter(Number.isInteger).join(',');
    if (!list) return { dates, pauses };
    const add = (m, k, v) => { if (!m.has(k)) m.set(k, []); m.get(k).push(v); };
    for (const r of S.all('SELECT rowid, * FROM rule_dates WHERE rule_id IN (' + list + ')')) add(dates, r.rule_id, r);
    for (const p of S.all('SELECT * FROM rule_pauses WHERE rule_id IN (' + list + ')')) add(pauses, p.rule_id, p);
    const holidays = S.get('SELECT 1 AS x FROM recurrence_rules WHERE skip_holidays = 1 AND id IN (' + list + ')') ? holidaySet() : null;
    return { dates, pauses, holidays };
  }
  // Dates a "skip holidays" series drops (PROMPTv3 6.7): holiday/closure days and term breaks.
  function holidaySet() {
    const out = new Set(S.all("SELECT date FROM day_overrides WHERE kind IN ('holiday','closure')").map((r) => r.date));
    for (const p of S.all("SELECT start_date, end_date FROM term_periods WHERE kind = 'break'"))
      for (let d = p.start_date; d <= p.end_date; d = TB.dates.addDays(d, 1)) out.add(d);
    return out;
  }
  const hasHolidays = () => !!S.get("SELECT 1 AS x FROM day_overrides WHERE kind IN ('holiday','closure') UNION ALL SELECT 1 FROM term_periods WHERE kind = 'break' LIMIT 1");
  // Canonical rrule, dtstart on its first match, cached last_date. Throws a readable error for a bad rule.
  function ruleRow(r) {
    const row = Object.assign({}, r);
    row.rrule = TB.rrule.validate(row.rrule, row.dtstart);
    row.count = row.count || null;
    row.until = row.until || null;
    if (row.count && row.until) throw new Error('A series ends on a date or after a number of times, not both');
    if (row.until && row.until < row.dtstart) throw new Error('The series would end before it starts');
    row.last_date = TB.rrule.lastDate(row);
    return row;
  }
  function createRule(r) {
    return group({ kind: 'create', label: 'Added repeating ' + q(r.title.trim()) }, () => {
      const ts = now();
      const dtstart = TB.rrule.snapDtstart(TB.rrule.validate(r.rrule, r.dtstart), r.dtstart);
      return insertRow('recurrence_rules', ruleRow(Object.assign({ notes: '', created_at: ts, updated_at: ts }, r, { title: r.title.trim(), dtstart })));
    });
  }

  // ---------- Series options (PROMPTv3 6.7): skip holidays, pauses, extra and skipped dates ----------
  const rulesAll = () => S.all("SELECT r.*, t.id AS task_id FROM recurrence_rules r LEFT JOIN tasks t ON t.rule_id = r.id WHERE r.kind <> 'deadline' ORDER BY r.kind, r.title COLLATE NOCASE");
  const pausesOf = (ruleId) => S.all('SELECT * FROM rule_pauses WHERE rule_id = ? ORDER BY start_date', [ruleId]);
  const ruleDatesOf = (ruleId) => S.all('SELECT rowid, * FROM rule_dates WHERE rule_id = ? ORDER BY date', [ruleId]);
  function setSkipHolidays(ruleId, on) {
    const r = getRule(ruleId);
    group({ kind: 'edit', label: (on ? 'Skipping holidays in ' : 'Not skipping holidays in ') + q(r.title) }, () => updateRow('recurrence_rules', ruleId, { skip_holidays: on ? 1 : 0, updated_at: now() }));
  }
  // "Pause repeats during a vacation": one pause per rule, one group, one Undo.
  function addPause(ruleIds, from, to, reason) {
    if (!TB.dates.isValid(from) || (to && !TB.dates.isValid(to))) throw new Error('Pick a start date (the end is optional)');
    if (to && to < from) throw new Error('The pause ends before it starts');
    if (!ruleIds.length) throw new Error('Pick at least one repeat');
    const label = ruleIds.length === 1 ? 'Paused ' + q(getRule(ruleIds[0]).title) : 'Paused ' + ruleIds.length + ' repeats';
    return group({ kind: 'edit', label }, () => {
      for (const id of ruleIds) insertRow('rule_pauses', { rule_id: id, start_date: from, end_date: to || null, reason: String(reason || '').trim() });
      for (const id of ruleIds) advanceIfBlocked(id);
    });
  }
  function resumePause(pauseId) {
    const p = S.get('SELECT * FROM rule_pauses WHERE id = ?', [pauseId]);
    group({ kind: 'edit', label: 'Resumed ' + q(getRule(p.rule_id).title) }, () => deleteRow('rule_pauses', pauseId));
  }
  function addRuleDate(ruleId, date, kind) {
    if (!TB.dates.isValid(date)) throw new Error('Pick a date');
    const r = getRule(ruleId);
    if (S.get('SELECT 1 AS x FROM rule_dates WHERE rule_id = ? AND date = ? AND kind = ?', [ruleId, date, kind])) throw new Error('That date is already listed');
    group({ kind: 'edit', label: (kind === 'add' ? 'Extra date for ' : 'Skipped a date of ') + q(r.title) }, () => {
      insertRow('rule_dates', { rule_id: ruleId, date, kind });
      if (kind === 'ex') advanceIfBlocked(ruleId);
    });
  }
  function deleteRuleDate(rowid) {
    const x = S.get('SELECT rowid, * FROM rule_dates WHERE rowid = ?', [rowid]);
    group({ kind: 'edit', label: 'Edited dates of ' + q(getRule(x.rule_id).title) }, () => deleteRow('rule_dates', rowid));
  }

  // ---------- Repeating tasks (PROMPTv3 6.8): one task row + a kind='task' rule; due_date is the current one ----------
  const rcFor = (rule) => RC().ruleCtx(ruleCtx([rule.id]), rule.id);
  const taskOfRule = (ruleId) => S.get('SELECT * FROM tasks WHERE rule_id = ?', [ruleId]);
  // A pause or skipped date that now covers a repeating task's due date moves it on (a block series just hides it).
  function advanceIfBlocked(ruleId) {
    const t = taskOfRule(ruleId), rule = getRule(ruleId);
    if (!t || t.status === 'done' || !t.due_date || rule.kind !== 'task') return;
    if (RR().expand(rule, t.due_date, t.due_date, rcFor(rule)).length) return;
    const next = RR().nextAfter(rule, t.due_date, rcFor(rule));
    if (next) updateRow('tasks', t.id, { due_date: next, updated_at: now() }, true);
  }
  // r = { rrule, mode, until, count } to repeat, or null to stop repeating. The task's due date (or today) starts it.
  function setTaskRepeat(taskId, r) {
    const t = getTask(taskId);
    return group({ kind: 'edit', label: (r ? 'Repeat ' : 'Stopped repeating ') + q(t.title) }, () => {
      const ts = now();
      if (!r) {
        if (t.rule_id) dropTaskRule(t);
        return;
      }
      const start = t.due_date || TB.dates.today();
      const dtstart = TB.rrule.snapDtstart(TB.rrule.validate(r.rrule, start), start);
      if (!dtstart) throw new Error('This repeat never happens');
      const row = ruleRow({ kind: 'task', title: t.title, notes: '', category_id: t.category_id, project_id: t.project_id || null,
        rrule: r.rrule, mode: r.mode || 'schedule', until: r.until || null, count: r.count || null, dtstart, updated_at: ts });
      if (t.rule_id) updateRow('recurrence_rules', t.rule_id, row);
      else updateRow('tasks', taskId, { rule_id: insertRow('recurrence_rules', Object.assign(row, { created_at: ts })) });
      updateRow('tasks', taskId, { due_date: dtstart, status: t.status === 'done' ? 'open' : t.status, updated_at: ts });
    });
  }
  function dropTaskRule(t) {
    for (const x of S.all('SELECT rowid FROM rule_dates WHERE rule_id = ?', [t.rule_id])) deleteRow('rule_dates', x.rowid);
    for (const p of S.all('SELECT id FROM rule_pauses WHERE rule_id = ?', [t.rule_id])) deleteRow('rule_pauses', p.id);
    for (const c of S.all('SELECT id FROM task_completions WHERE rule_id = ?', [t.rule_id])) updateRow('task_completions', c.id, { rule_id: null });
    updateRow('tasks', t.id, { rule_id: null, updated_at: now() });
    deleteRow('recurrence_rules', t.rule_id);
  }
  // Complete or skip the current occurrence: log it, then move due_date to the next one, or finish the series.
  function advanceTask(t, status, extra) {
    const rule = getRule(t.rule_id), ts = now(), today = TB.dates.today();
    const current = t.due_date || today;
    insertRow('task_completions', { task_id: t.id, rule_id: rule.id, occurrence_date: current, status, at: ts });
    const done = S.get('SELECT count(*) AS n FROM task_completions WHERE rule_id = ?', [rule.id]).n;
    const next = RC().nextTaskDate(rule, current, today, rcFor(rule), done);
    const patch = Object.assign({}, extra, next ? { due_date: next, status: 'open' } : { status: 'done' }, { updated_at: ts });
    updateRow('tasks', t.id, patch);
    for (const x of S.all('SELECT id FROM checklist_items WHERE task_id = ? AND done = 1', [t.id])) updateRow('checklist_items', x.id, { done: 0, updated_at: ts }, true); // a fresh checklist each time
    return next;
  }
  function skipTask(id) {
    const t = getTask(id);
    return group({ kind: 'edit', label: 'Skipped ' + q(t.title) + ' (' + TB.dates.label(t.due_date || TB.dates.today()) + ')' }, () => advanceTask(t, 'skipped'));
  }
  const completionsOf = (taskId) => S.all('SELECT * FROM task_completions WHERE task_id = ? ORDER BY occurrence_date DESC, id DESC', [taskId]);

  const OCC_FIELDS = ['date', 'start_min', 'end_min', 'title', 'category_id', 'notes', 'status', 'task_id', 'deadline_id', 'project_id'];
  const SERIES_FIELDS = ['title', 'category_id', 'notes', 'start_min', 'end_min', 'project_id'];
  const PATTERN_FIELDS = ['rrule', 'count', 'until'];
  const pick = (o, keys) => { const r = {}; for (const k of keys) if (o[k] !== undefined) r[k] = o[k]; return r; };
  const seriesOf = (ruleId) => ({
    overrides: S.all('SELECT * FROM blocks WHERE rule_id = ?', [ruleId]),
    dates: S.all('SELECT rowid, * FROM rule_dates WHERE rule_id = ?', [ruleId]),
    pauses: S.all('SELECT * FROM rule_pauses WHERE rule_id = ?', [ruleId]),
  });

  // Which scopes make sense for an edit of occ (PROMPTv3 6.6). patch may move it to another day or change the pattern.
  // → { following, all, reason }: "This and following" only after the first occurrence (as Google does).
  function scopesFor(occ, patch) {
    const rule = getRule(occ.rule_id);
    const first = RC().isFirst(rule, occ.rule_date);
    const delta = patch && patch.date ? TB.dates.diffDays(occ.rule_date, patch.date) : 0;
    const shiftable = !delta || (patch && patch.rrule) || RC().shiftRule(rule.rrule, delta) != null;
    return { following: shiftable && !first, all: !!shiftable, first, reason: shiftable ? '' : 'This repeat pattern cannot move to another day, so only this occurrence can.' };
  }
  // Overrides that would stop fitting the series under "All" (for the confirm text).
  function orphansIfAll(occ, patch) {
    const rule = getRule(occ.rule_id);
    const s = seriesOf(rule.id);
    return RC().planAll(rule, allValues(rule, occ, patch), s.overrides.filter((o) => o.id !== occ.id), s.dates).overrides.filter((x) => x.action === 'orphan').length;
  }
  function allValues(rule, occ, patch) {
    const V = Object.assign(pick(patch, SERIES_FIELDS), pick(patch, PATTERN_FIELDS));
    const delta = patch.date ? TB.dates.diffDays(occ.rule_date, patch.date) : 0;
    if (delta && !patch.rrule) { V.rrule = RC().shiftRule(rule.rrule, delta); V.dtstart = TB.dates.addDays(rule.dtstart, delta); }
    return V;
  }

  // Writes a split/all plan from recurrence.js. Returns the id of the rule that now holds the edited occurrence.
  function applyPlan(rule, plan, skipId) {
    const ts = now();
    let target = rule.id;
    if (plan.kind === 'all') {
      updateRow('recurrence_rules', rule.id, Object.assign(ruleRow(plan.rule), { updated_at: ts }));
    } else {
      updateRow('recurrence_rules', rule.id, Object.assign(ruleRow(plan.old), { updated_at: ts }));
      target = insertRow('recurrence_rules', Object.assign(ruleRow(plan.rule), { id: undefined, created_at: ts, updated_at: ts }));
      for (const x of plan.moveDates) updateRow('rule_dates', x.rowid, { rule_id: target });
      for (const op of plan.pauseOps) {
        if (op.op === 'move') updateRow('rule_pauses', op.id, { rule_id: target });
        else {
          const p = rowOf('rule_pauses', op.id);
          updateRow('rule_pauses', op.id, { end_date: op.oldEnd });
          insertRow('rule_pauses', { rule_id: target, start_date: op.newStart, end_date: op.newEnd, reason: p.reason });
        }
      }
    }
    for (const a of plan.overrides) {
      if (a.id === skipId) continue;
      if (a.action === 'repoint') { if (target !== rule.id) updateRow('blocks', a.id, { rule_id: target }); }
      else if (a.action === 'delete') deleteRow('blocks', a.id);
      else updateRow('blocks', a.id, { rule_id: null, rule_date: null, updated_at: ts }); // orphan: a visible one-off block
    }
    return target;
  }

  // Apply a change to one recurring occurrence. scope: 'only' | 'following' | 'all'.
  // patch: occurrence fields (date, times, title, …) and optionally a new pattern (rrule, count, until).
  function saveOccurrence(occ, patch, scope) {
    const pattern = pick(patch, PATTERN_FIELDS);
    patch = pick(patch, OCC_FIELDS);
    const onlyStatus = patch.status !== undefined && Object.keys(patch).length === 1 && !Object.keys(pattern).length;
    const label = (onlyStatus ? 'Marked ' + patch.status + ' ' : patch.date !== undefined || patch.start_min !== undefined ? 'Moved ' : 'Edited ') + q(occ.title)
      + (scope === 'following' ? ' and following' : scope === 'all' ? ' (all)' : '');
    return group({ kind: 'edit', label }, () => {
      if (scope === 'only' || onlyStatus) {
        if (occ.id) updateRow('blocks', occ.id, Object.assign({}, patch, { updated_at: now() }));
        else {
          const ts = now();
          insertRow('blocks', Object.assign(pick(occ, OCC_FIELDS), { status: 'planned', rule_id: occ.rule_id, rule_date: occ.rule_date, created_at: ts, updated_at: ts }, patch));
        }
        return;
      }
      const rule = getRule(occ.rule_id);
      const d = occ.rule_date, d2 = patch.date || d;
      const s = seriesOf(rule.id);
      const others = s.overrides.filter((o) => o.id !== occ.id);
      const all = allValues(rule, occ, Object.assign({}, patch, pattern));
      if (all.rrule === null) throw new Error('This repeat pattern cannot move to another day; only this occurrence can.');
      const plan = scope === 'all' ? RC().planAll(rule, all, others, s.dates)
        : RC().planSplit(rule, d, Object.assign(pick(patch, SERIES_FIELDS), pattern, all.rrule ? { rrule: all.rrule } : {}), d2, others, s.dates, s.pauses);
      const target = applyPlan(rule, plan, occ.id);
      // The edited occurrence's own override row follows the edit, on its new date when that is still an occurrence.
      if (occ.id) {
        const fits = RC().occurs(getRule(target), d2);
        updateRow('blocks', occ.id, Object.assign({}, patch, fits ? { rule_id: target, rule_date: d2 } : { rule_id: null, rule_date: null }, { updated_at: now() }));
      }
    });
  }

  // ---------- Swap, bump, shift (PROMPTv3 9): one Plan, one transaction, one group ----------
  // meta: { kind, reason, label, scope: 'only'|'following' }. Each move carries its occurrence (m.occ).
  // Rows the plan writes get swap_group = the group id and moved_count + 1; app-made moves are side effects.
  function commitPlan(plan, meta) {
    return group({ kind: meta.kind, reason: meta.reason || 'manual', label: meta.label }, () => {
      const gid = cur.id, ts = now();
      if (meta.scope === 'following') {
        for (const m of plan.moves) saveOccurrence(m.occ, { date: m.to.date, start_min: m.to.start, end_min: m.to.end }, 'following');
        return gid;
      }
      const write = (o, patch, side) => {
        if (o.id) return updateRow('blocks', o.id, Object.assign({ updated_at: ts }, patch), side);
        return insertRow('blocks', Object.assign(pick(o, OCC_FIELDS), { status: 'planned', rule_id: o.rule_id, rule_date: o.rule_date, created_at: ts, updated_at: ts }, patch), side);
      };
      const place = (o, to, side) => write(o, { date: to.date, start_min: to.start, end_min: to.end, moved_count: (o.moved_count || 0) + 1, swap_group: gid }, side);
      for (const m of plan.moves) place(m.occ, m.to, m.sideEffect);
      for (const sp of plan.spill) {
        const o = sp.occ;
        if (sp.to) { place(o, sp.to, true); continue; }
        // To the inbox: a block from a task returns that task to open; otherwise a new task keeps what the block knew.
        const t = o.task_id && getTask(o.task_id);
        if (t) updateRow('tasks', t.id, { status: 'open', updated_at: ts }, true);
        else insertRow('tasks', { title: o.title, category_id: o.category_id || null, estimate_min: o.end_min - o.start_min, notes: o.notes || '', status: 'open',
          sort_order: S.get('SELECT COALESCE(MAX(sort_order), -1) + 1 AS n FROM tasks').n, deadline_id: o.deadline_id || null, created_at: ts, updated_at: ts }, true);
        if (o.rule_id) write(o, { status: 'cancelled', swap_group: gid }, true); // tombstone for a recurring occurrence
        else deleteRow('blocks', o.id, true);
      }
      for (const e of plan.edits || []) write(e.occ, Object.assign({ swap_group: gid }, e.patch), false);
      return gid;
    });
  }
  // Lock or unlock a block (a recurring occurrence locks its whole series).
  function setLocked(occ, locked) {
    return group({ kind: 'edit', label: (locked ? 'Locked ' : 'Unlocked ') + q(occ.title) }, () => {
      if (occ.rule_id) updateRow('recurrence_rules', occ.rule_id, { locked: locked ? 1 : 0, updated_at: now() });
      else updateRow('blocks', occ.id, { locked: locked ? 1 : 0, updated_at: now() });
    });
  }

  // Delete a block or occurrence. scope: 'only' (tombstone) | 'following' (end the series before it) | 'all'.
  function deleteOccurrence(occ, scope) {
    if (!occ.rule_id) return deleteBlock(occ.id);
    group({ kind: 'delete', label: 'Deleted ' + q(occ.title) + (scope === 'following' ? ' and following' : scope === 'all' ? ' (all)' : '') }, () => {
      const rule = getRule(occ.rule_id);
      const d = occ.rule_date;
      if (scope === 'only') {
        if (occ.id) updateRow('blocks', occ.id, { status: 'cancelled', updated_at: now() });
        else {
          const ts = now();
          insertRow('blocks', Object.assign(pick(occ, OCC_FIELDS), { status: 'cancelled', rule_id: rule.id, rule_date: d, created_at: ts, updated_at: ts }));
        }
        return;
      }
      const s = seriesOf(rule.id);
      const whole = scope === 'all' || RC().isFirst(rule, d);
      const from = whole ? '0000-00-00' : d;
      for (const o of s.overrides) if (o.rule_date >= from) deleteRow('blocks', o.id);
      for (const x of s.dates) if (x.date >= from) deleteRow('rule_dates', x.rowid);
      for (const p of s.pauses) {
        if (p.start_date >= from) deleteRow('rule_pauses', p.id);
        else if (!p.end_date || p.end_date >= d) updateRow('rule_pauses', p.id, { end_date: TB.dates.addDays(d, -1) });
      }
      if (whole) deleteRow('recurrence_rules', rule.id);
      else updateRow('recurrence_rules', rule.id, Object.assign(ruleRow(Object.assign({}, rule, { until: TB.dates.addDays(d, -1), count: null })), { updated_at: now() }));
    });
  }

  // ---------- Semesters (PROMPTv3 8): sessions are virtual; edits are exceptions keyed (meeting, original date) ----------
  const termsInRange = (a, b) => S.all('SELECT * FROM terms WHERE start_date <= ? AND end_date >= ? ORDER BY start_date', [b, a]);
  const termsAll = () => S.all('SELECT * FROM terms ORDER BY start_date');
  function termCtx(t) {
    const meetings = S.all('SELECT m.* FROM class_meetings m JOIN courses c ON c.id = m.course_id WHERE c.term_id = ?', [t.id]);
    return {
      periods: S.all('SELECT * FROM term_periods WHERE term_id = ? ORDER BY start_date', [t.id]),
      overrides: S.all('SELECT * FROM day_overrides WHERE term_id IS NULL OR term_id = ? ORDER BY date', [t.id]),
      meetings,
      exceptions: S.all('SELECT x.* FROM meeting_exceptions x JOIN class_meetings m ON m.id = x.meeting_id JOIN courses c ON c.id = m.course_id WHERE c.term_id = ?', [t.id]),
    };
  }
  const coursesOf = (termId) => S.all('SELECT * FROM courses WHERE term_id = ? ORDER BY code, title', [termId]);
  // Class sessions in [a, b] as displayed occurrences (locked, source 'class').
  function sessionsInRange(a, b) {
    const out = [];
    for (const t of termsInRange(a, b)) {
      const ctx = termCtx(t);
      if (!ctx.meetings.length) continue;
      const courses = new Map(coursesOf(t.id).map((c) => [c.id, c]));
      for (const x of TB.academic.sessions(t, ctx, a, b)) {
        const c = courses.get(x.course_id);
        out.push({ key: 's' + x.key, id: null, virtual: true, source: 'class', session: x, term_id: t.id,
          date: x.date, start_min: x.start_min, end_min: x.end_min, title: (c.code ? c.code + ' ' : '') + c.title,
          category_id: c.category_id, notes: x.note || '', status: x.status, locked: 1, rule_id: null, task_id: null, deadline_id: null, room: x.room, type: x.type });
      }
    }
    return out;
  }
  const overridesBetween = (a, b) => S.all('SELECT * FROM day_overrides WHERE date BETWEEN ? AND ? ORDER BY date', [a, b]);
  const periodsBetween = (a, b) => S.all('SELECT * FROM term_periods WHERE start_date <= ? AND end_date >= ? ORDER BY start_date', [b, a]);
  // One session's change (status, note, move, room) or cancel, as its exception row; a cancelled make-up is deleted.
  function sessionChange(x, patch, label) {
    return group({ kind: 'edit', label }, () => {
      const cur = x.exception_id ? rowOf('meeting_exceptions', x.exception_id) : null;
      if (cur && cur.kind === 'extra' && patch.kind === 'cancel') return deleteRow('meeting_exceptions', cur.id);
      if (cur) return updateRow('meeting_exceptions', cur.id, patch);
      return insertRow('meeting_exceptions', Object.assign({ meeting_id: x.meeting_id, orig_date: x.orig_date, kind: 'edit', note: '' }, patch));
    });
  }
  // "University closed" for [a, b] (8.3): closure overrides, one group; days already closed are left alone.
  function closeDays(a, b, title) {
    const have = new Set(overridesBetween(a, b).filter((o) => o.kind !== 'follows' && o.term_id == null).map((o) => o.date));
    return group({ kind: 'create', label: 'University closed ' + (a === b ? TB.dates.label(a) : TB.dates.label(a) + '–' + TB.dates.label(b)) }, () => {
      for (let d = a; d <= b; d = TB.dates.addDays(d, 1))
        if (!have.has(d)) insertRow('day_overrides', { date: d, kind: 'closure', follows_weekday: null, term_id: null, title: String(title || '').trim() || 'University closed', source: 'manual' });
    });
  }
  function followsDay(date, weekday, title) {
    return group({ kind: 'create', label: TB.dates.label(date) + ' follows ' + TB.dates.DOW_LONG[weekday] }, () => {
      for (const o of overridesBetween(date, date)) if (o.kind === 'follows') deleteRow('day_overrides', o.id);
      insertRow('day_overrides', { date, kind: 'follows', follows_weekday: weekday, term_id: null, title: title || TB.dates.DOW_LONG[weekday] + ' timetable', source: 'manual' });
    });
  }
  function deleteOverride(id) {
    const o = rowOf('day_overrides', id);
    group({ kind: 'delete', label: 'Removed ' + q(o.title || o.kind) + ' on ' + TB.dates.label(o.date) }, () => deleteRow('day_overrides', id));
  }

  // The wizard's result (8.6) in one 'generate' group: year (new or p.year.id), term, periods (optionally with a
  // deadline at their end), day overrides, courses with meetings and assessments. → term id
  const PERIOD_NAME = { registration: 'Registration', add_drop: 'Add/drop', withdrawal: 'Withdrawal', midterms: 'Midterms', reading: 'Reading days', finals: 'Finals', grading: 'Grading', break: 'Break', other: 'Period' };
  function createSemester(p) {
    return group({ kind: 'generate', label: 'Created ' + q(p.term.name) }, () => {
      const ts = now();
      const yearId = p.year.id || insertRow('academic_years', { label: p.year.label, start_date: p.year.start_date, end_date: p.year.end_date, created_at: ts });
      const t = Object.assign({ kind: 'semester', rotation_weeks: 2, week1_slot: 1, week_counting: 'calendar', notes: '' }, p.term, { year_id: yearId, created_at: ts, updated_at: ts });
      t.week_anchor = TB.academic.weekAnchor(t.instr_start, t.wkst);
      const termId = insertRow('terms', t);
      for (const per of p.periods || []) {
        const deadline_id = per.creates_deadline ? createDeadline({ title: (per.title || PERIOD_NAME[per.kind] || per.kind) + ' ends', kind: 'paperwork', due_date: per.end_date, due_min: null, priority: 2 }) : null;
        insertRow('term_periods', { term_id: termId, kind: per.kind, title: per.title || '', start_date: per.start_date, end_date: per.end_date, suppresses_classes: per.suppresses_classes ? 1 : 0, deadline_id });
      }
      for (const o of p.overrides || []) insertRow('day_overrides', { date: o.date, kind: o.kind, follows_weekday: o.kind === 'follows' ? o.follows_weekday : null, term_id: o.term_wide ? termId : null, title: o.title || '', source: o.source || 'manual' });
      for (const c of p.courses || []) {
        const category_id = c.category_id || (c.new_category ? createCategory(c.new_category) : null);
        const cid = insertRow('courses', { term_id: termId, code: c.code || '', title: c.title, instructor: c.instructor || '', credits: c.credits == null ? 3 : c.credits, category_id, notes: '', created_at: ts, updated_at: ts });
        for (const m of c.meetings || []) insertRow('class_meetings', { course_id: cid, type: m.type || 'lecture', weekday: m.weekday, start_min: m.start_min, end_min: m.end_min, room: m.room || '', instructor: m.instructor || '', rotation_slot: m.rotation_slot || null, valid_from: m.valid_from || null, valid_to: m.valid_to || null });
        for (const x of c.assessments || []) saveAssessment(Object.assign({}, x, { course_id: cid }));
      }
      return termId;
    });
  }
  // ---------- Semester view edits: rows change in place (exceptions are keyed by meeting id) ----------
  const ACADEMIC = ['academic_years', 'terms', 'term_periods', 'day_overrides', 'courses', 'class_meetings', 'meeting_exceptions'];
  const ACADEMIC_NAME = { academic_years: 'year', terms: 'term', term_periods: 'period', day_overrides: 'day', courses: 'course', class_meetings: 'meeting', meeting_exceptions: 'session change' };
  function saveAcademic(table, row) {
    if (!ACADEMIC.includes(table)) throw new Error('Not a semester table: ' + table);
    const r = Object.assign({}, row);
    if ('title' in r && table === 'courses' && !String(r.title).trim()) throw new Error('Title is required.');
    const cur = r.id ? rowOf(table, r.id) : null;
    if (table === 'terms') {
      const t = Object.assign({}, cur, r);
      r.week_anchor = TB.academic.weekAnchor(t.instr_start, t.wkst); // wkst stays as created
      if (!(t.start_date <= t.instr_start && t.instr_start <= t.instr_end && t.instr_end <= t.end_date)) throw new Error('Dates must run: term start ≤ classes start ≤ classes end ≤ term end.');
      if (!(t.week1_slot >= 1 && t.week1_slot <= t.rotation_weeks)) r.week1_slot = 1;
    }
    if (['terms', 'courses'].includes(table)) { r.updated_at = now(); if (!cur) r.created_at = now(); }
    if (table === 'academic_years' && !cur) r.created_at = now();
    return group({ kind: cur ? 'edit' : 'create', label: (cur ? 'Edited ' : 'Added ') + ACADEMIC_NAME[table] + (r.title || r.name || r.label ? ' ' + q(r.title || r.name || r.label) : '') }, () => {
      if (cur) { const id = r.id; delete r.id; updateRow(table, id, r); return id; }
      delete r.id;
      return insertRow(table, r);
    });
  }
  // Explicit cascade: every dependent row is logged so one undo restores the lot (never ON DELETE).
  const CHILDREN = {
    academic_years: [['terms', 'year_id']],
    terms: [['courses', 'term_id'], ['term_periods', 'term_id'], ['day_overrides', 'term_id']],
    courses: [['class_meetings', 'course_id'], ['assessments', 'course_id']],
    class_meetings: [['meeting_exceptions', 'meeting_id']],
  };
  function deleteAcademic(table, id) {
    const r = rowOf(table, id);
    group({ kind: 'delete', label: 'Deleted ' + ACADEMIC_NAME[table] + (r && (r.title || r.name || r.label) ? ' ' + q(r.title || r.name || r.label) : '') }, () => {
      (function del(tbl, id) {
        for (const [child, col] of CHILDREN[tbl] || []) for (const c of S.all('SELECT id FROM ' + child + ' WHERE ' + col + ' = ?', [id])) del(child, c.id);
        if (tbl === 'courses') {
          for (const d of S.all('SELECT id FROM deadlines WHERE course_id = ?', [id])) updateRow('deadlines', d.id, { course_id: null });
          for (const p of S.all('SELECT id FROM projects WHERE course_id = ?', [id])) updateRow('projects', p.id, { course_id: null });
        }
        deleteRow(tbl, id);
      })(table, id);
    });
  }
  const yearsAll = () => S.all('SELECT * FROM academic_years ORDER BY start_date');
  const meetingsOf = (courseId) => S.all('SELECT * FROM class_meetings WHERE course_id = ? ORDER BY weekday, start_min', [courseId]);
  const assessmentsOf = (courseId) => S.all('SELECT a.*, d.due_date, d.due_min FROM assessments a LEFT JOIN deadlines d ON d.id = a.deadline_id WHERE a.course_id = ? ORDER BY d.due_date, a.id', [courseId]);
  // Needs attention (8.1): exceptions whose original session is no longer generated, with their course.
  function orphansAll() {
    const out = [];
    for (const t of termsAll()) {
      const ctx = termCtx(t);
      const byM = new Map(ctx.meetings.map((m) => [m.id, m]));
      const courses = new Map(coursesOf(t.id).map((c) => [c.id, c]));
      for (const x of TB.academic.orphans(t, ctx)) out.push(Object.assign({}, x, { meeting: byM.get(x.meeting_id), course: courses.get(byM.get(x.meeting_id).course_id) }));
    }
    return out;
  }
  // An orphan becomes a one-off block (its moved or original time) or is dropped.
  function resolveOrphan(x, makeBlock) {
    group({ kind: makeBlock ? 'create' : 'delete', label: (makeBlock ? 'Kept ' : 'Dropped ') + q(x.course.title) + ' on ' + TB.dates.label(x.orig_date) }, () => {
      if (makeBlock && x.kind !== 'cancel') insertRow('blocks', { date: x.new_date || x.orig_date, start_min: x.new_start != null ? x.new_start : x.meeting.start_min, end_min: x.new_end != null ? x.new_end : x.meeting.end_min,
        title: (x.course.code ? x.course.code + ' ' : '') + x.course.title, category_id: x.course.category_id, notes: [x.room || x.meeting.room, x.note].filter(Boolean).join(' · '), status: x.status || 'planned', created_at: now(), updated_at: now() });
      deleteRow('meeting_exceptions', x.id);
    });
  }

  // Assessments become deadlines (8.3): saving one with a date upserts its deadline; an exam with a time and a
  // duration also gets a locked one-off block in the course category. a.date / a.due_min / a.tz are not columns.
  const ASSESS_DL = { quiz: 'exam', midterm: 'exam', final: 'exam', assignment: 'homework', project: 'project', presentation: 'project', other: 'homework' };
  function saveAssessment(a) {
    return group({ kind: a.id ? 'edit' : 'create', label: (a.id ? 'Edited ' : 'Added ') + q(a.title) }, () => {
      const c = S.get('SELECT * FROM courses WHERE id = ?', [a.course_id]);
      const cur = a.id ? S.get('SELECT * FROM assessments WHERE id = ?', [a.id]) : null;
      const row = { course_id: a.course_id, kind: a.kind, title: String(a.title || '').trim(), weight_pct: a.weight_pct || 0, max_score: a.max_score || 20,
        score: a.score == null ? null : a.score, duration_min: a.duration_min || null, room: a.room || '', notes: a.notes || '',
        deadline_id: cur ? cur.deadline_id : null, block_id: cur ? cur.block_id : null };
      if (!row.title) throw new Error('Title is required.');
      if (!(row.weight_pct >= 0 && row.weight_pct <= 100)) throw new Error('Weight must be 0 to 100 %.');
      if (!(row.max_score > 0)) throw new Error('"Out of" must be above 0.');
      if (row.score != null && !(row.score >= 0)) throw new Error('Score cannot be negative.');
      const title = c.title + ' ' + row.title; // the course name, not its code: 'Algorithm Design Midterm'
      if (a.date) {
        const dl = { title, kind: ASSESS_DL[a.kind], due_date: a.date, due_min: a.due_min == null ? null : a.due_min, course_id: c.id, category_id: c.category_id, location: row.room };
        if (a.tz) dl.tz = a.tz;
        if (row.deadline_id && getDeadline(row.deadline_id)) updateDeadline(row.deadline_id, dl); else row.deadline_id = createDeadline(dl);
        const exam = ASSESS_DL[a.kind] === 'exam' && a.due_min != null && row.duration_min;
        const blk = exam ? { date: a.date, start_min: a.due_min, end_min: Math.min(1440, a.due_min + row.duration_min), title, category_id: c.category_id, locked: 1, deadline_id: row.deadline_id, notes: row.room } : null;
        if (blk && row.block_id && getBlock(row.block_id)) updateRow('blocks', row.block_id, Object.assign(blk, { updated_at: now() }));
        else if (blk) row.block_id = insertRow('blocks', Object.assign({ status: 'planned', created_at: now(), updated_at: now() }, blk));
        else if (row.block_id && getBlock(row.block_id)) { deleteRow('blocks', row.block_id); row.block_id = null; }
      }
      if (cur) { updateRow('assessments', cur.id, row); return cur.id; }
      return insertRow('assessments', row);
    });
  }
  // Deleting asks whether to remove the deadline and exam block too (withLinked).
  function deleteAssessment(id, withLinked) {
    const a = S.get('SELECT * FROM assessments WHERE id = ?', [id]);
    group({ kind: 'delete', label: 'Deleted ' + q(a.title) }, () => {
      deleteRow('assessments', id);
      if (withLinked && a.block_id && getBlock(a.block_id)) deleteRow('blocks', a.block_id);
      if (withLinked && a.deadline_id && getDeadline(a.deadline_id)) deleteDeadline(a.deadline_id);
    });
  }

  // ---------- Deadlines (PROMPTv3 7) ----------
  const DL = () => TB.deadlines;
  // Recurring deadlines (7.7): a template row (rule_id set) is never listed; its instances are virtual objects with
  // id 'v<template>:<date>' until a change gives one a row (series_id, series_date). Rows carry their ICS uid.
  const uidOf = (r) => (r.series_id ? 'dl-' + r.series_id + '-' + r.series_date + '@timebox' : r.ext_uid || 'dl-' + r.id + '@timebox');
  const withUid = (r) => (r ? Object.assign(r, { uid: uidOf(r) }) : r);
  const VID = /^v(\d+):(\d{4}-\d\d-\d\d)$/;
  const isVirtual = (id) => typeof id === 'string' && VID.test(id);
  const ruleOf = (tpl) => S.get('SELECT * FROM recurrence_rules WHERE id = ?', [tpl.rule_id]);
  const instanceRow = (tplId, date) => withUid(S.get('SELECT * FROM deadlines WHERE series_id = ? AND series_date = ?', [tplId, date]));
  function virtualOf(tpl, date) {
    const v = Object.assign({}, tpl, { id: 'v' + tpl.id + ':' + date, rule_id: null, series_id: tpl.id, series_date: date, due_date: date, series_through: null,
      status: 'open', status_at: null, start_by: tpl.start_by ? TB.dates.addDays(date, TB.dates.diffDays(tpl.due_date, tpl.start_by)) : null });
    v.due_ts = DL().instant(v);
    return withUid(v);
  }
  // Instances of one template with series_date in [a, b] and after series_through: rows where changed, virtual otherwise.
  function instancesOf(tpl, a, b) {
    const rule = ruleOf(tpl);
    if (!rule) return [];
    const from = TB.dates.addDays(tpl.series_through || TB.dates.addDays(rule.dtstart, -1), 1);
    if (b < from) return [];
    const rows = new Map(S.all('SELECT * FROM deadlines WHERE series_id = ?', [tpl.id]).map((r) => [r.series_date, withUid(r)]));
    return TB.rrule.expand(rule, a > from ? a : from, b, rcFor(rule)).map((d) => rows.get(d) || virtualOf(tpl, d));
  }
  const templates = () => S.all('SELECT * FROM deadlines WHERE rule_id IS NOT NULL');
  // Panel set per series: every overdue open instance (not informational) plus the next one.
  function seriesNow(tpl, now) {
    const out = [];
    const today = TB.dates.today();
    for (const x of instancesOf(tpl, '0000-01-01', TB.dates.addDays(today, 800))) {
      if (typeof x.id === 'number') continue; // changed instances are rows, listed on their own
      const over = DL().instant(x) < now;
      if (over && tpl.informational) continue;
      out.push(x);
      if (!over) break;
    }
    return out;
  }
  const getDeadline = (id) => {
    const m = typeof id === 'string' && VID.exec(id);
    if (!m) return withUid(S.get('SELECT * FROM deadlines WHERE id = ?', [+id]));
    const row = instanceRow(+m[1], m[2]);
    if (row) return row;
    const tpl = S.get('SELECT * FROM deadlines WHERE id = ?', [+m[1]]);
    return tpl && tpl.rule_id ? virtualOf(tpl, m[2]) : null;
  };
  // Open and closed deadlines (templates replaced by their current instances), by instant.
  // shortcut: loads every deadline row; fine for hundreds, page it past ~5k.
  const listDeadlines = () => {
    const now = Date.now();
    const rows = S.all('SELECT * FROM deadlines WHERE rule_id IS NULL').map(withUid);
    for (const t of templates()) rows.push(...seriesNow(t, now));
    return rows.sort((x, y) => x.due_ts - y.due_ts || String(x.id).localeCompare(String(y.id)));
  };
  // Deadlines whose instant falls within [a, b] on any clock (a day of margin each side); the caller places them locally.
  const deadlinesInRange = (a, b) => {
    const rows = S.all("SELECT * FROM deadlines WHERE status <> 'cancelled' AND rule_id IS NULL AND due_ts BETWEEN ? AND ?",
      [Date.parse(a + 'T00:00:00Z') - 2 * 864e5, Date.parse(b + 'T00:00:00Z') + 3 * 864e5]).map(withUid);
    for (const t of templates()) rows.push(...instancesOf(t, TB.dates.addDays(a, -2), TB.dates.addDays(b, 2)).filter((x) => typeof x.id !== 'number'));
    return rows.sort((x, y) => x.due_ts - y.due_ts);
  };
  // Give a virtual instance its row (inside the caller's group); returns the numeric id. Numeric ids pass through.
  function materialize(id) {
    if (!isVirtual(id)) return id == null || id === '' ? null : +id;
    return group({ kind: 'edit', label: 'Changed one date of a repeating deadline' }, () => {
      const v = getDeadline(id);
      if (typeof v.id === 'number') return v.id;
      const ts = now();
      const row = Object.assign({}, v, { created_at: ts, updated_at: ts });
      delete row.id; delete row.uid;
      return insertRow('deadlines', row);
    });
  }
  // Closing the earliest open instance moves series_through past every leading closed one.
  function advanceSeries(tplId) {
    const tpl = S.get('SELECT * FROM deadlines WHERE id = ?', [tplId]);
    if (!tpl || !tpl.rule_id) return;
    let through = tpl.series_through;
    for (const x of instancesOf(tpl, '0000-01-01', TB.dates.addDays(TB.dates.today(), 800))) {
      if (typeof x.id === 'number' && !DL().isOpen(x)) through = x.series_date; else break;
    }
    if (through !== tpl.series_through) updateRow('deadlines', tplId, { series_through: through });
  }
  // Validates a full row and fills due_ts. Throws a readable error.
  function deadlineRow(d) {
    const r = Object.assign({}, d, { title: String(d.title || '').trim() });
    delete r.uid; // derived, not a column
    if (!r.title) throw new Error('Title is required.');
    if (!DL().KINDS.includes(r.kind)) throw new Error('Unknown kind ' + r.kind);
    if (!TB.dates.isValid(r.due_date)) throw new Error('Pick a due date.');
    if (r.due_min != null && !(Number.isInteger(r.due_min) && r.due_min >= 0 && r.due_min < 1440)) throw new Error('Bad due time.');
    if (!TB.tz.isValidZone(r.tz)) throw new Error('Unknown time zone ' + r.tz);
    if (!(Number.isInteger(r.priority) && r.priority >= 1 && r.priority <= 4)) throw new Error('Priority must be 1 to 4.');
    if (r.effort_min != null && !(Number.isInteger(r.effort_min) && r.effort_min > 0)) throw new Error('Effort must be a positive number of minutes.');
    if (r.is_final && r.project_id == null) throw new Error('A finish line needs a project.');
    let rem;
    try { rem = JSON.parse(r.reminders); } catch (_) { rem = null; }
    if (!Array.isArray(rem) || rem.some((o) => !(Number.isInteger(o) && o > 0 && o <= 60 * 1440))) throw new Error('Reminders must be minutes before the deadline (up to 60 days).');
    r.due_ts = DL().instant(r);
    return r;
  }
  // d.rrule (optional) makes a series template; d.children (optional) are sub-deadlines sharing d's zone.
  function createDeadline(d) {
    return group({ kind: 'create', label: 'Added deadline ' + q(String(d.title).trim()) }, () => {
      const ts = now();
      const set = getSettings();
      const kind = d.kind || 'other';
      const reminders = JSON.stringify(set.reminder_defaults[kind] || set.reminder_defaults.other || []);
      const row = Object.assign({ kind: 'other', tz: set.default_deadline_tz, reminders, hardness: 'hard', informational: 0, priority: 2, status: 'open', notes: '', url: '', location: '', created_at: ts, updated_at: ts }, d);
      const { rrule, children } = row;
      delete row.rrule; delete row.children;
      if (rrule) {
        const dtstart = TB.rrule.snapDtstart(TB.rrule.validate(rrule, row.due_date), row.due_date);
        if (!dtstart) throw new Error('This repeat never happens.');
        row.rule_id = insertRow('recurrence_rules', ruleRow({ kind: 'deadline', title: String(row.title).trim(), category_id: row.category_id || null, rrule, dtstart, count: d.count || null, until: d.until || null, notes: '', created_at: ts, updated_at: ts }));
        row.due_date = dtstart;
        row.series_through = TB.dates.addDays(dtstart, -1);
        if (row.start_by && row.start_by > dtstart) row.start_by = null;
      }
      delete row.count; delete row.until;
      const id = insertRow('deadlines', deadlineRow(row));
      for (const c of children || []) createDeadline(Object.assign({ tz: row.tz, category_id: row.category_id || null }, c, { parent_id: id }));
      return id;
    });
  }
  // ---------- Calendar file import (PROMPTv3 7.10, P2) ----------
  // What importing `items` (TB.ics.parse) as 'holidays' or 'deadlines' would do: { add: [...], skip: [{ summary, reason }] }.
  // Holidays: all-day dates (a repeat expands over 3 years) → day_overrides; deadlines: one each, a repeat stays a series.
  function icsPlan(items, target) {
    const add = [], skip = [];
    if (target === 'holidays') {
      const taken = new Set(S.all("SELECT date FROM day_overrides WHERE kind IN ('holiday','closure')").map((r) => r.date));
      for (const it of items) {
        if (it.start.min != null) { skip.push({ summary: it.summary, reason: 'has a time; holidays are whole days' }); continue; }
        let dates = [];
        if (it.rrule) dates = TB.rrule.expand({ rrule: it.rrule, dtstart: it.start.date, until: it.until, count: it.count }, it.start.date, TB.dates.addDays(it.start.date, 366 * 3), { exdates: it.exdates });
        else for (let d = it.start.date; d < it.endDate && dates.length < 366; d = TB.dates.addDays(d, 1)) dates.push(d);
        const fresh = dates.filter((d) => !taken.has(d));
        if (!fresh.length) { skip.push({ summary: it.summary, reason: 'already a holiday' }); continue; }
        for (const d of fresh) { taken.add(d); add.push({ date: d, title: it.summary, uid: it.uid }); }
      }
    } else {
      const seen = new Set(S.all('SELECT ext_uid FROM deadlines WHERE ext_uid IS NOT NULL').map((r) => r.ext_uid));
      for (const it of items) {
        if (it.uid && seen.has(it.uid)) { skip.push({ summary: it.summary, reason: 'already imported' }); continue; }
        if (it.uid) seen.add(it.uid);
        add.push(it);
      }
    }
    return { add, skip };
  }
  function importIcs(items, target) {
    const plan = icsPlan(items, target);
    if (!plan.add.length) return 0;
    group({ kind: 'import', label: 'Imported ' + plan.add.length + (target === 'holidays' ? ' holiday' : ' deadline') + (plan.add.length === 1 ? '' : 's') + ' from a calendar file' }, () => {
      if (target === 'holidays') {
        for (const x of plan.add) insertRow('day_overrides', { date: x.date, kind: 'holiday', follows_weekday: null, term_id: null, title: x.title, source: 'ics', ext_uid: x.uid });
        return;
      }
      for (const it of plan.add) {
        const id = createDeadline(Object.assign({ title: it.summary, kind: 'other', due_date: it.start.date, due_min: it.start.min, ext_uid: it.uid },
          it.start.tz ? { tz: it.start.tz } : {}, it.rrule ? { rrule: it.rrule, until: it.until, count: it.count } : {}));
        const rule = S.get('SELECT rule_id FROM deadlines WHERE id = ?', [id]).rule_id;
        if (rule) for (const d of new Set(it.exdates)) insertRow('rule_dates', { rule_id: rule, date: d, kind: 'ex' });
      }
    });
    return plan.add.length;
  }

  function updateDeadline(id, patch) {
    const d0 = getDeadline(id);
    const closing = patch.status && patch.status !== d0.status;
    const label = (closing ? 'Marked ' + patch.status + ' ' : 'Edited deadline ') + q(d0.title);
    group({ kind: 'edit', label }, () => {
      id = materialize(id);
      const d = getDeadline(id);
      const extra = closing ? { status_at: now() } : {};
      const p = Object.assign({}, patch);
      const { rrule, count, until } = p; delete p.rrule; delete p.count; delete p.until;
      updateRow('deadlines', id, Object.assign(deadlineRow(Object.assign({}, d, p)), extra, { updated_at: now() }));
      // A template's date and pattern are its rule's start and pattern.
      if (d.rule_id && (rrule !== undefined || p.due_date || p.title)) {
        const rule = ruleOf(d);
        const nr = Object.assign({}, rule, { rrule: rrule || rule.rrule, title: getDeadline(id).title }, rrule !== undefined ? { count: count || null, until: until || null } : {});
        nr.dtstart = TB.rrule.snapDtstart(TB.rrule.validate(nr.rrule, getDeadline(id).due_date), getDeadline(id).due_date);
        if (!nr.dtstart) throw new Error('This repeat never happens.');
        updateRow('recurrence_rules', rule.id, Object.assign(ruleRow(nr), { updated_at: now() }));
        if (nr.dtstart !== getDeadline(id).due_date) updateRow('deadlines', id, deadlineRow(Object.assign(getDeadline(id), { due_date: nr.dtstart })));
      }
      if (closing && d.series_id) advanceSeries(d.series_id);
    });
    return id;
  }
  // Extend… (7.7): history row, new due, status extended.
  function extendDeadline(id, nd) {
    const d0 = getDeadline(id);
    return group({ kind: 'edit', label: 'Extended ' + q(d0.title) }, () => {
      id = materialize(id);
      const d = getDeadline(id);
      const next = deadlineRow(Object.assign({}, d, { due_date: nd.due_date, due_min: nd.due_min, tz: nd.tz, status: 'extended' }));
      if (next.due_ts <= d.due_ts) throw new Error('The new due time must be later than the current one.');
      insertRow('deadline_extensions', { deadline_id: id, old_due_date: d.due_date, old_due_min: d.due_min, old_tz: d.tz,
        new_due_date: next.due_date, new_due_min: next.due_min, new_tz: next.tz, reason: String(nd.reason || '').trim(), at: now() });
      delete next.uid;
      updateRow('deadlines', id, Object.assign(next, { status_at: now(), updated_at: now() }));
      return id;
    });
  }
  const extensionsOf = (id) => (isVirtual(id) ? [] : S.all('SELECT * FROM deadline_extensions WHERE deadline_id = ? ORDER BY id', [id]));
  const childrenOf = (id) => (isVirtual(id) ? [] : S.all('SELECT * FROM deadlines WHERE parent_id = ? ORDER BY due_ts', [id]).map(withUid));
  const ruleOfDeadline = (d) => (d && d.rule_id ? ruleOf(d) : null);
  // Task → deadline links, for linked work W(D) (an occurrence without its own link inherits its task's).
  const taskDeadlineMap = () => new Map(S.all('SELECT id, deadline_id FROM tasks WHERE deadline_id IS NOT NULL').map((t) => [t.id, t.deadline_id]));
  // done(D): minutes of done blocks in W(D), any date.
  const deadlineDoneMin = (id) => S.get(`SELECT COALESCE(SUM(end_min - start_min), 0) AS n FROM blocks WHERE status = 'done'
    AND (deadline_id = ? OR (deadline_id IS NULL AND task_id IN (SELECT id FROM tasks WHERE deadline_id = ?)))`, [id, id]).n;
  // Blocks in W(D) (own link, or inherited from the task), newest first.
  const blocksForDeadline = (id) => S.all(`SELECT * FROM blocks WHERE status <> 'cancelled'
    AND (deadline_id = ? OR (deadline_id IS NULL AND task_id IN (SELECT id FROM tasks WHERE deadline_id = ?))) ORDER BY date DESC, start_min DESC`, [id, id]);
  // Accepted plan-backwards proposals: planned blocks linked to the deadline, one 'plan' group (one Undo).
  function planBlocks(d, blocks) {
    return group({ kind: 'plan', label: 'Planned ' + blocks.length + (blocks.length === 1 ? ' block for ' : ' blocks for ') + q(d.title) }, () => {
      const ts = now();
      return blocks.map((b) => insertRow('blocks', { date: b.date, start_min: b.start_min, end_min: b.end_min, title: d.title, notes: '', status: 'planned',
        category_id: d.category_id || null, deadline_id: d.id, created_at: ts, updated_at: ts }));
    });
  }
  // One instance of a series is cancelled, not deleted (it would come back as a virtual one); a template takes its rule along.
  function deleteDeadline(id) {
    const d = getDeadline(id);
    if (d.series_id) return updateDeadline(id, { status: 'cancelled' });
    group({ kind: 'delete', label: 'Deleted deadline ' + q(d.title) }, () => {
      (function del(id) {
        // Linked work keeps its history and loses the link; logged here so undo restores it (no silent SET NULL).
        for (const t of ['blocks', 'tasks'])
          for (const r of S.all('SELECT id FROM ' + t + ' WHERE deadline_id = ?', [id])) updateRow(t, r.id, { deadline_id: null });
        for (const r of S.all('SELECT id FROM tasks WHERE milestone_id = ?', [id])) updateRow('tasks', r.id, { milestone_id: null });
        for (const c of S.all('SELECT id FROM deadlines WHERE parent_id = ? OR series_id = ?', [id, id])) del(c.id);
        for (const x of S.all('SELECT id FROM deadline_extensions WHERE deadline_id = ?', [id])) deleteRow('deadline_extensions', x.id);
        const rule = S.get('SELECT rule_id FROM deadlines WHERE id = ?', [id]).rule_id;
        deleteRow('deadlines', id);
        if (rule) deleteRow('recurrence_rules', rule);
      })(d.id);
    });
  }
  // due_ts is a cache of wall time + zone; a tz database update can move it. Writes (one group) only if something moved.
  function recomputeDueTs() {
    const moved = S.all('SELECT * FROM deadlines').filter((d) => d.due_ts !== DL().instant(d));
    if (moved.length) group({ kind: 'edit', label: 'Updated deadline times for new time-zone rules' }, () => {
      for (const d of moved) updateRow('deadlines', d.id, { due_ts: DL().instant(d) });
    });
    return moved.length;
  }

  // ---------- Projects (PROMPTv3 10) ----------
  const PJ = () => TB.projects;
  const listProjects = () => S.all('SELECT * FROM projects ORDER BY sort_order, priority DESC, id');
  const getProject = (id) => S.get('SELECT * FROM projects WHERE id = ?', [id]);
  function freeSlug(title, selfId) {
    const base = PJ().slugify(title);
    for (let i = 1; ; i++) {
      const s = i === 1 ? base : base + '-' + i;
      const hit = S.get('SELECT id FROM projects WHERE slug = ?', [s]);
      if (!hit || hit.id === selfId) return s;
    }
  }
  function projectRow(p) {
    const r = Object.assign({}, p, { title: String(p.title || '').trim() });
    if (!r.title) throw new Error('Title is required.');
    if (r.color != null && !/^#[0-9a-f]{6}$/i.test(r.color)) throw new Error('Pick a color like #3b82f6.');
    if (r.effort_min != null && !(Number.isInteger(r.effort_min) && r.effort_min > 0)) throw new Error('Effort must be a positive number of minutes.');
    if (r.start_date != null && !TB.dates.isValid(r.start_date)) throw new Error('Bad start date.');
    if (!PJ().STATUSES.includes(r.status)) throw new Error('Unknown status ' + r.status);
    return r;
  }
  // p.final: { due_date, due_min, tz, title? } adds the finish-line milestone.
  function createProject(p) {
    return group({ kind: 'create', label: 'Added project ' + q(String(p.title).trim()) }, () => {
      const ts = now();
      const fin = p.final;
      const row = projectRow(Object.assign({ description: '', status: 'active', priority: 2, url: '', color: null, category_id: null, course_id: null, effort_min: null, start_date: null,
        sort_order: S.get('SELECT COALESCE(MAX(sort_order), -1) + 1 AS n FROM projects').n, created_at: ts, updated_at: ts }, p));
      delete row.final;
      row.slug = p.slug || freeSlug(row.title);
      const id = insertRow('projects', row);
      if (fin) createDeadline(Object.assign({ title: fin.title || row.title, kind: 'milestone', category_id: row.category_id }, fin, { project_id: id, is_final: 1 }));
      return id;
    });
  }
  function updateProject(id, patch) {
    const p0 = getProject(id);
    const closing = patch.status && patch.status !== p0.status;
    const label = (closing ? 'Marked ' + PJ().LABEL[patch.status].toLowerCase() + ' ' : 'Edited project ') + q(p0.title);
    return group({ kind: 'edit', label }, () => {
      const extra = { updated_at: now() };
      if (closing) extra.status_at = ['done', 'dropped'].includes(patch.status) ? now() : null;
      if (patch.title && patch.title.trim() !== p0.title) extra.slug = freeSlug(patch.title, id);
      updateRow('projects', id, Object.assign(projectRow(Object.assign({}, p0, patch)), extra));
    });
  }
  // Done flow (10.4): open tasks done or to the inbox, open milestones done or cancelled; one group.
  function finishProject(id, how) {
    const p = getProject(id);
    return group({ kind: 'edit', label: (how.status === 'dropped' ? 'Dropped ' : 'Finished ') + q(p.title) }, () => {
      const ts = now();
      for (const t of S.all("SELECT * FROM tasks WHERE project_id = ? AND status IN ('open','scheduled')", [id]))
        updateRow('tasks', t.id, how.tasks === 'done' ? { status: 'done', updated_at: ts } : { project_id: null, milestone_id: null, status: 'open', updated_at: ts });
      for (const d of S.all("SELECT id FROM deadlines WHERE project_id = ? AND status = 'open'", [id])) updateDeadline(d.id, { status: how.milestones === 'done' ? 'done' : 'cancelled' });
      updateRow('projects', id, { status: how.status || 'done', status_at: ts, updated_at: ts });
    });
  }
  // Delete (10.6): unlink everything (default) or delete tasks, one-off blocks and milestones too. Every write logged.
  function deleteProject(id, withItems) {
    const p = getProject(id);
    return group({ kind: 'delete', label: 'Deleted project ' + q(p.title) + (withItems ? ' and its work' : '') }, () => {
      const ts = now();
      if (withItems) {
        for (const t of S.all('SELECT id FROM tasks WHERE project_id = ?', [id])) deleteTask(t.id);
        for (const b of S.all('SELECT id FROM blocks WHERE project_id = ? AND rule_id IS NULL', [id])) deleteRow('blocks', b.id);
        for (const d of S.all('SELECT id FROM deadlines WHERE project_id = ? AND parent_id IS NULL AND series_id IS NULL', [id])) if (getDeadline(d.id)) deleteDeadline(d.id);
      }
      for (const t of ['tasks', 'blocks', 'recurrence_rules', 'deadlines'])
        for (const r of S.all('SELECT id FROM ' + t + ' WHERE project_id = ?', [id])) updateRow(t, r.id, Object.assign({ project_id: null }, t === 'deadlines' ? { is_final: 0 } : {}, t === 'tasks' ? { milestone_id: null } : {}, { updated_at: ts }));
      deleteRow('projects', id);
    });
  }
  // Blocks in M(p) (rows, not virtual occurrences): own project, else the task's, else the deadline's.
  const projectBlocks = (id, where, args) => S.all(`SELECT b.* FROM blocks b LEFT JOIN tasks t ON t.id = b.task_id LEFT JOIN deadlines d ON d.id = b.deadline_id
    WHERE b.status <> 'cancelled' AND (b.project_id = ? OR (b.project_id IS NULL AND t.project_id = ?) OR (b.project_id IS NULL AND t.project_id IS NULL AND d.project_id = ?))` + (where ? ' AND ' + where : '') + ' ORDER BY b.date, b.start_min', [id, id, id].concat(args || []));
  const projectMaps = () => ({
    task: new Map(S.all('SELECT id, project_id FROM tasks WHERE project_id IS NOT NULL').map((t) => [t.id, t.project_id])),
    deadline: new Map(S.all('SELECT id, project_id FROM deadlines WHERE project_id IS NOT NULL').map((d) => [d.id, d.project_id])),
  });
  const projectTasks = (id) => S.all("SELECT * FROM tasks WHERE project_id = ? AND status <> 'archived' ORDER BY CASE status WHEN 'done' THEN 1 ELSE 0 END, sort_order, id", [id]);
  const milestonesOf = (id) => S.all("SELECT * FROM deadlines WHERE project_id = ? AND status <> 'cancelled' AND series_id IS NULL ORDER BY due_ts, id", [id]);
  const finalOf = (id) => S.get('SELECT * FROM deadlines WHERE project_id = ? AND is_final = 1', [id]);
  // Everything the project card and page need, computed once.
  function projectStats(p, today) {
    const set = getSettings();
    const tasks = projectTasks(p.id);
    const items = checklistCounts(tasks.map((t) => t.id));
    const ms = milestonesOf(p.id);
    const done = projectBlocks(p.id, "b.status = 'done'");
    const spent = done.reduce((n, b) => n + b.end_min - b.start_min, 0);
    const from28 = TB.dates.addDays(today, -28);
    const s28 = done.filter((b) => b.date > from28 && b.date <= today).reduce((n, b) => n + b.end_min - b.start_min, 0);
    const fin = finalOf(p.id);
    const R = PJ().remaining(p.effort_min, spent, tasks.filter((t) => t.status !== 'done'), set.default_block_min, items);
    const lastDone = done.length ? done[done.length - 1].date : null;
    return { tasks, items, milestones: ms, final: fin, spent, s28, remaining: R, lastDone,
      progress: PJ().progress(tasks, items, ms, spent, p.effort_min), forecast: PJ().forecast(R, s28, today, fin && fin.due_date) };
  }

  // ---------- Checklists (task sub-items) ----------
  const checklistOf = (taskId) => S.all('SELECT * FROM checklist_items WHERE task_id = ? ORDER BY sort_order, id', [taskId]);
  function checklistCounts(ids) {
    const out = new Map();
    const rows = ids == null ? S.all('SELECT task_id, SUM(done) AS done, COUNT(*) AS total FROM checklist_items GROUP BY task_id')
      : ids.length ? S.all('SELECT task_id, SUM(done) AS done, COUNT(*) AS total FROM checklist_items WHERE task_id IN (' + ids.map(() => '?').join(',') + ') GROUP BY task_id', ids) : [];
    for (const r of rows) out.set(r.task_id, { done: r.done, total: r.total });
    return out;
  }
  function addChecklistItem(taskId, title) {
    title = String(title || '').trim();
    if (!title) throw new Error('The item needs a title.');
    return group({ kind: 'create', label: 'Added ' + q(title) + ' to ' + q(getTask(taskId).title) }, () => {
      const ts = now();
      return insertRow('checklist_items', { task_id: taskId, title, done: 0, sort_order: S.get('SELECT COALESCE(MAX(sort_order), -1) + 1 AS n FROM checklist_items WHERE task_id = ?', [taskId]).n, created_at: ts, updated_at: ts });
    });
  }
  function updateChecklistItem(id, patch) {
    const x = S.get('SELECT * FROM checklist_items WHERE id = ?', [id]);
    const label = patch.done != null ? (patch.done ? 'Checked ' : 'Unchecked ') + q(x.title) : 'Edited ' + q(x.title);
    group({ kind: 'edit', label }, () => updateRow('checklist_items', id, Object.assign({}, patch, { updated_at: now() })));
  }
  function deleteChecklistItem(id) {
    const x = S.get('SELECT * FROM checklist_items WHERE id = ?', [id]);
    group({ kind: 'delete', label: 'Deleted ' + q(x.title) }, () => deleteRow('checklist_items', id));
  }

  // ---------- Project templates (10.7): built-ins plus saved ones in settings.project_templates ----------
  const templatesAll = () => PJ().TEMPLATES.concat(getSettings().project_templates || []);
  // Milestones at offsets from the final date (same time and zone); tasks with estimates and their milestone.
  function projectFromTemplate(tpl, title, fin) {
    return group({ kind: 'generate', label: 'Added project ' + q(title) + ' from ' + q(tpl.name) }, () => {
      const id = createProject({ title, status: 'active', effort_min: null });
      const ids = tpl.milestones.map((m) => createDeadline({ title: m.title, kind: m.kind || 'milestone', due_date: TB.dates.addDays(fin.due_date, m.offset), due_min: fin.due_min,
        tz: fin.tz || tpl.tz || getSettings().default_deadline_tz, project_id: id, is_final: m.final ? 1 : 0 }));
      for (const t of tpl.tasks) createTask({ title: t.title, estimate_min: t.estimate_min || null, project_id: id, milestone_id: t.m != null ? ids[t.m] : null });
      return id;
    });
  }
  function saveProjectTemplate(id, name) {
    const fin = finalOf(id);
    if (!fin) throw new Error('Set a finish line first: templates count days from it.');
    const ms = milestonesOf(id);
    const tpl = { id: 'u' + Date.now().toString(36), name: String(name || getProject(id).title).trim(), tz: fin.tz,
      milestones: ms.map((d) => ({ title: d.title, kind: d.kind, offset: TB.dates.diffDays(fin.due_date, d.due_date), final: !!d.is_final })),
      tasks: projectTasks(id).map((t) => ({ title: t.title, estimate_min: t.estimate_min, m: t.milestone_id ? ms.findIndex((d) => d.id === t.milestone_id) : null })).map((t) => (t.m < 0 ? Object.assign(t, { m: null }) : t)) };
    setSettings({ project_templates: (getSettings().project_templates || []).concat([tpl]) });
    return tpl;
  }
  // Semester link (10.4): a project for a course's project assessment; its deadline becomes the finish line.
  function projectFromAssessment(aid) {
    const a = S.get('SELECT * FROM assessments WHERE id = ?', [aid]);
    const c = S.get('SELECT * FROM courses WHERE id = ?', [a.course_id]);
    const title = c.title + ' ' + (a.title || 'Project');
    return group({ kind: 'create', label: 'Added project ' + q(title) }, () => {
      const id = createProject({ title, course_id: c.id, category_id: c.category_id || null });
      if (a.deadline_id && getDeadline(a.deadline_id)) updateRow('deadlines', a.deadline_id, { project_id: id, is_final: 1, updated_at: now() });
      return id;
    });
  }

  TB.repo = {
    listProjects, getProject, createProject, updateProject, finishProject, deleteProject, projectBlocks, projectMaps, projectTasks, milestonesOf, finalOf, projectStats,
    checklistOf, checklistCounts, addChecklistItem, updateChecklistItem, deleteChecklistItem, templatesAll, projectFromTemplate, saveProjectTemplate, projectFromAssessment,
    tx, group, insertRow, updateRow, deleteRow, revert, canRevert, revertTip, listGroups, compactHistory, getSettings, setSettings,
    listCategories, createCategory, updateCategory, moveCategory, categoryUsage, deleteCategory,
    listTasks, getTask, createTask, updateTask, deleteTask, taskHasBlocks,
    blocksInRange, getBlock, countBlocks, createBlock, updateBlock, deleteBlock,
    getRule, rulesInRange, overridesInRange, ruleCtx, createRule, saveOccurrence, deleteOccurrence, scopesFor, orphansIfAll,
    commitPlan, setLocked,
    icsPlan, importIcs,
    rulesAll, pausesOf, ruleDatesOf, setSkipHolidays, addPause, resumePause, addRuleDate, deleteRuleDate, hasHolidays, holidaySet,
    setTaskRepeat, skipTask, completionsOf,
    getDeadline, listDeadlines, deadlinesInRange, createDeadline, updateDeadline, deleteDeadline, recomputeDueTs, materialize, isVirtual,
    extendDeadline, extensionsOf, childrenOf, ruleOfDeadline, instancesOf,
    termsInRange, termsAll, termCtx, coursesOf, sessionsInRange, overridesBetween, periodsBetween, sessionChange, closeDays, followsDay, deleteOverride, createSemester, saveAssessment, deleteAssessment,
    saveAcademic, deleteAcademic, yearsAll, meetingsOf, assessmentsOf, orphansAll, resolveOrphan, taskDeadlineMap, deadlineDoneMin, planBlocks, blocksForDeadline,
  };
})();
