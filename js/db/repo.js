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
    return out;
  }
  function setSettings(patch) {
    tx(() => {
      for (const k in patch) S.run('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', [k, JSON.stringify(patch[k])]);
    });
  }

  // ---------- Categories ----------
  const listCategories = () => S.all('SELECT * FROM categories ORDER BY sort_order, id');
  const CAT_REFS = ['blocks', 'tasks', 'recurrence_rules']; // tables with category_id, emptied explicitly on delete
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
  function createTask(t) {
    return group({ kind: 'create', label: 'Added task ' + q(t.title.trim()) }, () => {
      const order = S.get('SELECT COALESCE(MAX(sort_order), -1) + 1 AS n FROM tasks').n;
      const ts = now();
      return insertRow('tasks', Object.assign({ notes: '', status: 'open', sort_order: order, created_at: ts, updated_at: ts }, t, { title: t.title.trim() }));
    });
  }
  function updateTask(id, patch) {
    const t = getTask(id);
    const verb = patch.status === 'done' && t.status !== 'done' ? 'Completed task ' : 'Edited task ';
    group({ kind: 'edit', label: verb + q(t.title) }, () => updateRow('tasks', id, Object.assign({}, patch, { updated_at: now() })));
  }
  function deleteTask(id) {
    const t = getTask(id);
    group({ kind: 'delete', label: 'Deleted task ' + q(t.title) }, () => {
      // Blocks keep their history and lose the link.
      for (const b of S.all('SELECT id FROM blocks WHERE task_id = ?', [id])) updateRow('blocks', b.id, { task_id: null, updated_at: now() });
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
  const getRule = (id) => S.get('SELECT * FROM recurrence_rules WHERE id = ?', [id]);
  const rulesInRange = (a, b) => S.all('SELECT * FROM recurrence_rules WHERE dtstart <= ? AND (until IS NULL OR until >= ?)', [b, a]);
  // Override rows (incl. tombstones) whose original occurrence falls in [a, b]; used to suppress virtual ones.
  const overridesInRange = (a, b) => S.all('SELECT * FROM blocks WHERE rule_id IS NOT NULL AND rule_date BETWEEN ? AND ?', [a, b]);
  function createRule(r) {
    return group({ kind: 'create', label: 'Added repeating ' + q(r.title.trim()) }, () => {
      const ts = now();
      return insertRow('recurrence_rules', Object.assign({ notes: '', by_weekday: 0, created_at: ts, updated_at: ts }, r, { title: r.title.trim() }));
    });
  }

  const OCC_FIELDS = ['date', 'start_min', 'end_min', 'title', 'category_id', 'notes', 'status', 'task_id'];
  const pick = (o, keys) => { const r = {}; for (const k of keys) if (o[k] !== undefined) r[k] = o[k]; return r; };

  // Rotate a weekday bitmask by delta days (Sun = bit 0).
  function rotateWeekdays(mask, delta) {
    const k = ((delta % 7) + 7) % 7;
    return ((mask << k) | (mask >> (7 - k))) & 127;
  }

  // Apply a change to one recurring occurrence. scope: 'only' | 'following'.
  function saveOccurrence(occ, patch, scope) {
    patch = pick(patch, OCC_FIELDS);
    const label = (patch.status !== undefined && Object.keys(patch).length === 1 ? 'Marked ' + patch.status + ' ' : moved(patch) ? 'Moved ' : 'Edited ') + q(occ.title);
    return group({ kind: 'edit', label }, () => {
      if (scope === 'only' || patch.status !== undefined && Object.keys(patch).length === 1) {
        if (occ.id) updateRow('blocks', occ.id, Object.assign({}, patch, { updated_at: now() }));
        else {
          const ts = now();
          insertRow('blocks', Object.assign(pick(occ, OCC_FIELDS), { status: 'planned', rule_id: occ.rule_id, rule_date: occ.rule_date, created_at: ts, updated_at: ts }, patch));
        }
        return;
      }
      // 'following': split the series at d so past weeks keep their real history.
      const rule = getRule(occ.rule_id);
      const d = occ.rule_date;
      const delta = patch.date ? TB.dates.diffDays(d, patch.date) : 0;
      const vals = {
        title: patch.title !== undefined ? patch.title.trim() : rule.title,
        category_id: patch.category_id !== undefined ? patch.category_id : rule.category_id,
        notes: patch.notes !== undefined ? patch.notes : rule.notes,
        start_min: patch.start_min !== undefined ? patch.start_min : rule.start_min,
        end_min: patch.end_min !== undefined ? patch.end_min : rule.end_min,
        by_weekday: rule.freq === 'weekly' && delta ? rotateWeekdays(rule.by_weekday, delta) : rule.by_weekday,
        updated_at: now(),
      };
      const cut = delta < 0 ? TB.dates.addDays(d, delta) : d;
      if (cut <= rule.dtstart) {
        updateRow('recurrence_rules', rule.id, Object.assign(vals, { dtstart: cut }));
      } else {
        updateRow('recurrence_rules', rule.id, { until: TB.dates.addDays(cut, -1), updated_at: now() });
        const ts = now();
        const newId = insertRow('recurrence_rules', Object.assign({}, rule, vals, { id: undefined, dtstart: cut, until: rule.until, created_at: ts }));
        for (const o of S.all('SELECT id FROM blocks WHERE rule_id = ? AND rule_date >= ?', [rule.id, cut])) updateRow('blocks', o.id, { rule_id: newId });
      }
      // An existing override row for this occurrence keeps its own row; bring it in line too.
      if (occ.id) updateRow('blocks', occ.id, Object.assign({}, patch, { updated_at: now() }));
    });
  }

  // Delete a block or occurrence (undo goes through the change log).
  function deleteOccurrence(occ, scope) {
    if (!occ.rule_id) return deleteBlock(occ.id);
    group({ kind: 'delete', label: 'Deleted ' + q(occ.title) + (scope === 'only' ? '' : ' and following') }, () => {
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
      for (const o of S.all('SELECT id FROM blocks WHERE rule_id = ? AND rule_date >= ?', [rule.id, d])) deleteRow('blocks', o.id);
      if (d <= rule.dtstart) deleteRow('recurrence_rules', rule.id);
      else updateRow('recurrence_rules', rule.id, { until: TB.dates.addDays(d, -1), updated_at: now() });
    });
  }

  TB.repo = {
    tx, group, insertRow, updateRow, deleteRow, revert, canRevert, revertTip, listGroups, compactHistory, getSettings, setSettings,
    listCategories, createCategory, updateCategory, moveCategory, categoryUsage, deleteCategory,
    listTasks, getTask, createTask, updateTask, deleteTask, taskHasBlocks,
    blocksInRange, getBlock, countBlocks, createBlock, updateBlock, deleteBlock,
    getRule, rulesInRange, overridesInRange, createRule, saveOccurrence, deleteOccurrence,
    rotateWeekdays,
  };
})();
