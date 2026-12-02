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

  // INSERT/UPDATE builders over a whitelist of columns, so callers can pass partial objects.
  function insert(table, cols, row) {
    const keys = cols.filter((c) => row[c] !== undefined);
    return S.run('INSERT INTO ' + table + ' (' + keys.join(',') + ') VALUES (' + keys.map(() => '?').join(',') + ')', keys.map((k) => row[k])).lastId;
  }
  function update(table, cols, id, patch) {
    const keys = cols.filter((c) => c !== 'id' && patch[c] !== undefined);
    if (!keys.length) return;
    S.run('UPDATE ' + table + ' SET ' + keys.map((k) => k + ' = ?').join(', ') + ' WHERE id = ?', [...keys.map((k) => patch[k]), id]);
  }

  const BLOCK_COLS = ['id', 'date', 'start_min', 'end_min', 'title', 'category_id', 'task_id', 'notes', 'status', 'rule_id', 'rule_date', 'created_at', 'updated_at'];
  const TASK_COLS = ['id', 'title', 'category_id', 'estimate_min', 'due_date', 'notes', 'priority', 'status', 'sort_order', 'created_at', 'updated_at'];
  const RULE_COLS = ['id', 'title', 'category_id', 'notes', 'freq', 'by_weekday', 'start_min', 'end_min', 'dtstart', 'until', 'created_at', 'updated_at'];
  const CAT_COLS = ['id', 'name', 'slug', 'color', 'sort_order', 'archived', 'created_at'];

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

  function slugify(name) {
    const base = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'cat';
    let slug = base, n = 2;
    while (S.get('SELECT 1 AS x FROM categories WHERE slug = ?', [slug])) slug = base + '-' + n++;
    return slug;
  }
  function createCategory({ name, color }) {
    return tx(() => {
      const order = S.get('SELECT COALESCE(MAX(sort_order), -1) + 1 AS n FROM categories').n;
      return insert('categories', CAT_COLS, { name: name.trim(), slug: slugify(name), color, sort_order: order, created_at: now() });
    });
  }
  function updateCategory(id, patch) { tx(() => update('categories', CAT_COLS, id, patch)); }
  function moveCategory(id, dir) {
    tx(() => {
      const list = listCategories();
      const i = list.findIndex((c) => c.id === id), j = i + dir;
      if (i < 0 || j < 0 || j >= list.length) return;
      [list[i], list[j]] = [list[j], list[i]];
      list.forEach((c, k) => S.run('UPDATE categories SET sort_order = ? WHERE id = ?', [k, c.id]));
    });
  }
  function categoryUsage(id) {
    return S.get(`SELECT (SELECT count(*) FROM blocks WHERE category_id = :id) + (SELECT count(*) FROM tasks WHERE category_id = :id)
      + (SELECT count(*) FROM recurrence_rules WHERE category_id = :id) AS n`, { ':id': id }).n;
  }
  // reassignTo = another category id, or null to leave items uncategorized (FK sets NULL).
  function deleteCategory(id, reassignTo) {
    tx(() => {
      if (reassignTo) {
        for (const t of ['blocks', 'tasks', 'recurrence_rules']) S.run('UPDATE ' + t + ' SET category_id = ? WHERE category_id = ?', [reassignTo, id]);
      }
      S.run('DELETE FROM categories WHERE id = ?', [id]);
    });
  }

  // ---------- Tasks ----------
  const listTasks = () => S.all(`SELECT * FROM tasks WHERE status IN ('open','scheduled','done')
    ORDER BY CASE status WHEN 'done' THEN 1 ELSE 0 END, priority DESC, sort_order, id`);
  const getTask = (id) => S.get('SELECT * FROM tasks WHERE id = ?', [id]);
  function createTask(t) {
    return tx(() => {
      const order = S.get('SELECT COALESCE(MAX(sort_order), -1) + 1 AS n FROM tasks').n;
      const ts = now();
      return insert('tasks', TASK_COLS, Object.assign({ notes: '', status: 'open', sort_order: order, created_at: ts, updated_at: ts }, t, { title: t.title.trim() }));
    });
  }
  function updateTask(id, patch) { tx(() => update('tasks', TASK_COLS, id, Object.assign({}, patch, { updated_at: now() }))); }
  function deleteTask(id) {
    return tx(() => {
      const row = getTask(id);
      // Blocks keep their history; the FK sets task_id to NULL.
      const linked = S.all('SELECT id FROM blocks WHERE task_id = ?', [id]).map((r) => r.id);
      S.run('DELETE FROM tasks WHERE id = ?', [id]);
      return { tasks: [row], links: linked.map((bid) => ({ block: bid, task: id })) };
    });
  }

  // ---------- Blocks ----------
  const blocksInRange = (a, b) => S.all("SELECT * FROM blocks WHERE date BETWEEN ? AND ? AND status <> 'cancelled' ORDER BY date, start_min, id", [a, b]);
  const getBlock = (id) => S.get('SELECT * FROM blocks WHERE id = ?', [id]);
  const countBlocks = (db) => S.get("SELECT count(*) AS n FROM blocks WHERE status <> 'cancelled'", null, db).n;

  function createBlock(b) {
    return tx(() => {
      const ts = now();
      const id = insert('blocks', BLOCK_COLS, Object.assign({ notes: '', status: 'planned', created_at: ts, updated_at: ts }, b, { title: b.title.trim() }));
      if (b.task_id) S.run("UPDATE tasks SET status = 'scheduled', updated_at = ? WHERE id = ? AND status = 'open'", [ts, b.task_id]);
      return id;
    });
  }
  function updateBlock(id, patch) { tx(() => update('blocks', BLOCK_COLS, id, Object.assign({}, patch, { updated_at: now() }))); }
  function deleteBlock(id) {
    return tx(() => {
      const row = getBlock(id);
      S.run('DELETE FROM blocks WHERE id = ?', [id]);
      reopenTaskIfUnscheduled(row.task_id);
      return { blocks: [row] };
    });
  }
  const taskHasBlocks = (taskId) => !!S.get('SELECT 1 AS x FROM blocks WHERE task_id = ? LIMIT 1', [taskId]);
  function reopenTaskIfUnscheduled(taskId) {
    if (!taskId) return;
    if (!taskHasBlocks(taskId))
      S.run("UPDATE tasks SET status = 'open', updated_at = ? WHERE id = ? AND status = 'scheduled'", [now(), taskId]);
  }

  // ---------- Recurrence ----------
  const getRule = (id) => S.get('SELECT * FROM recurrence_rules WHERE id = ?', [id]);
  const rulesInRange = (a, b) => S.all('SELECT * FROM recurrence_rules WHERE dtstart <= ? AND (until IS NULL OR until >= ?)', [b, a]);
  // Override rows (incl. tombstones) whose original occurrence falls in [a, b]; used to suppress virtual ones.
  const overridesInRange = (a, b) => S.all('SELECT * FROM blocks WHERE rule_id IS NOT NULL AND rule_date BETWEEN ? AND ?', [a, b]);
  function createRule(r) {
    return tx(() => {
      const ts = now();
      return insert('recurrence_rules', RULE_COLS, Object.assign({ notes: '', by_weekday: 0, created_at: ts, updated_at: ts }, r, { title: r.title.trim() }));
    });
  }
  const ruleSnapshot = (ruleId) => ({ rule: getRule(ruleId), overrides: S.all('SELECT * FROM blocks WHERE rule_id = ?', [ruleId]) });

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
    return tx(() => {
      if (scope === 'only' || patch.status !== undefined && Object.keys(patch).length === 1) {
        if (occ.id) update('blocks', BLOCK_COLS, occ.id, Object.assign({}, patch, { updated_at: now() }));
        else {
          const ts = now();
          insert('blocks', BLOCK_COLS, Object.assign(pick(occ, OCC_FIELDS), { status: 'planned', rule_id: occ.rule_id, rule_date: occ.rule_date, created_at: ts, updated_at: ts }, patch));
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
        update('recurrence_rules', RULE_COLS, rule.id, Object.assign(vals, { dtstart: cut }));
      } else {
        update('recurrence_rules', RULE_COLS, rule.id, { until: TB.dates.addDays(cut, -1), updated_at: now() });
        const ts = now();
        const newId = insert('recurrence_rules', RULE_COLS, Object.assign({}, rule, vals, { id: undefined, dtstart: cut, until: rule.until, created_at: ts }));
        S.run('UPDATE blocks SET rule_id = ? WHERE rule_id = ? AND rule_date >= ?', [newId, rule.id, cut]);
      }
      // An existing override row for this occurrence keeps its own row; bring it in line too.
      if (occ.id) update('blocks', BLOCK_COLS, occ.id, Object.assign({}, patch, { updated_at: now() }));
    });
  }

  // Delete a block or occurrence. Returns an undo payload for restore().
  function deleteOccurrence(occ, scope) {
    if (!occ.rule_id) return deleteBlock(occ.id);
    return tx(() => {
      const snap = ruleSnapshot(occ.rule_id);
      const rule = snap.rule;
      const d = occ.rule_date;
      if (scope === 'only') {
        if (occ.id) update('blocks', BLOCK_COLS, occ.id, { status: 'cancelled', updated_at: now() });
        else {
          const ts = now();
          insert('blocks', BLOCK_COLS, Object.assign(pick(occ, OCC_FIELDS), { status: 'cancelled', rule_id: rule.id, rule_date: d, created_at: ts, updated_at: ts }));
        }
      } else if (d <= rule.dtstart) {
        S.run('DELETE FROM recurrence_rules WHERE id = ?', [rule.id]); // overrides cascade
      } else {
        S.run('DELETE FROM blocks WHERE rule_id = ? AND rule_date >= ?', [rule.id, d]);
        update('recurrence_rules', RULE_COLS, rule.id, { until: TB.dates.addDays(d, -1), updated_at: now() });
      }
      return { rules: [snap] };
    });
  }

  // Re-insert deleted rows with their original ids (undo).
  function restore(payload) {
    tx(() => {
      for (const t of payload.tasks || []) insert('tasks', TASK_COLS, t);
      for (const l of payload.links || []) S.run('UPDATE blocks SET task_id = ? WHERE id = ?', [l.task, l.block]);
      for (const b of payload.blocks || []) {
        insert('blocks', BLOCK_COLS, b);
        if (b.task_id) S.run("UPDATE tasks SET status = 'scheduled' WHERE id = ? AND status = 'open'", [b.task_id]);
      }
      for (const { rule, overrides } of payload.rules || []) {
        S.run('DELETE FROM recurrence_rules WHERE id = ?', [rule.id]);
        insert('recurrence_rules', RULE_COLS, rule);
        for (const o of overrides) insert('blocks', BLOCK_COLS, o);
      }
    });
  }

  TB.repo = {
    tx, getSettings, setSettings,
    listCategories, createCategory, updateCategory, moveCategory, categoryUsage, deleteCategory,
    listTasks, getTask, createTask, updateTask, deleteTask, taskHasBlocks,
    blocksInRange, getBlock, countBlocks, createBlock, updateBlock, deleteBlock,
    getRule, rulesInRange, overridesInRange, createRule, saveOccurrence, deleteOccurrence, restore,
    rotateWeekdays,
  };
})();
