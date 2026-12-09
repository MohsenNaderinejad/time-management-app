// Migrations, runner and first-run seeds. Never edit a shipped migration; append a new one.
(function () {
  'use strict';

  const MIGRATIONS = [
    {
      version: 1,
      // schema_version uses IF NOT EXISTS because the runner creates it before reading the version.
      up: `
CREATE TABLE IF NOT EXISTS schema_version (
  version     INTEGER PRIMARY KEY,
  applied_at  TEXT NOT NULL
) STRICT;

CREATE TABLE settings (
  key    TEXT PRIMARY KEY,
  value  TEXT NOT NULL
) STRICT;

CREATE TABLE categories (
  id          INTEGER PRIMARY KEY,
  name        TEXT NOT NULL UNIQUE COLLATE NOCASE,
  slug        TEXT NOT NULL UNIQUE,
  color       TEXT NOT NULL CHECK (color GLOB '#[0-9A-Fa-f][0-9A-Fa-f][0-9A-Fa-f][0-9A-Fa-f][0-9A-Fa-f][0-9A-Fa-f]'),
  sort_order  INTEGER NOT NULL DEFAULT 0,
  archived    INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0,1)),
  created_at  TEXT NOT NULL
) STRICT;

CREATE TABLE tasks (
  id            INTEGER PRIMARY KEY,
  title         TEXT NOT NULL CHECK (length(trim(title)) > 0),
  category_id   INTEGER REFERENCES categories(id) ON DELETE SET NULL,
  estimate_min  INTEGER CHECK (estimate_min IS NULL OR estimate_min > 0),
  due_date      TEXT,
  notes         TEXT NOT NULL DEFAULT '',
  status        TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','scheduled','done','archived')),
  sort_order    INTEGER NOT NULL DEFAULT 0,
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL
) STRICT;

CREATE TABLE recurrence_rules (
  id            INTEGER PRIMARY KEY,
  title         TEXT NOT NULL,
  category_id   INTEGER REFERENCES categories(id) ON DELETE SET NULL,
  notes         TEXT NOT NULL DEFAULT '',
  freq          TEXT NOT NULL CHECK (freq IN ('daily','weekdays','weekly')),
  by_weekday    INTEGER NOT NULL DEFAULT 0 CHECK (by_weekday BETWEEN 0 AND 127),
  start_min     INTEGER NOT NULL CHECK (start_min BETWEEN 0 AND 1439),
  end_min       INTEGER NOT NULL CHECK (end_min BETWEEN 1 AND 1440),
  dtstart       TEXT NOT NULL,
  until         TEXT,
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL,
  CHECK (end_min > start_min),
  CHECK (freq <> 'weekly' OR by_weekday > 0),
  CHECK (until IS NULL OR until >= dtstart)
) STRICT;

CREATE TABLE blocks (
  id          INTEGER PRIMARY KEY,
  date        TEXT NOT NULL,
  start_min   INTEGER NOT NULL CHECK (start_min BETWEEN 0 AND 1439),
  end_min     INTEGER NOT NULL CHECK (end_min BETWEEN 1 AND 1440),
  title       TEXT NOT NULL CHECK (length(trim(title)) > 0),
  category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL,
  task_id     INTEGER REFERENCES tasks(id) ON DELETE SET NULL,
  notes       TEXT NOT NULL DEFAULT '',
  status      TEXT NOT NULL DEFAULT 'planned' CHECK (status IN ('planned','done','skipped','cancelled')),
  rule_id     INTEGER REFERENCES recurrence_rules(id) ON DELETE CASCADE,
  rule_date   TEXT,
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL,
  CHECK (end_min > start_min),
  CHECK ((rule_id IS NULL) = (rule_date IS NULL)),
  CHECK (status <> 'cancelled' OR rule_id IS NOT NULL),
  UNIQUE (rule_id, rule_date)
) STRICT;

CREATE INDEX idx_blocks_date      ON blocks(date);
CREATE INDEX idx_blocks_rule_date ON blocks(rule_id, rule_date);
CREATE INDEX idx_tasks_status     ON tasks(status, sort_order);
`,
    },
    {
      version: 2,
      // Task priority: 0 none, 1 low, 2 medium, 3 high. Task descriptions use the existing notes column.
      up: 'ALTER TABLE tasks ADD COLUMN priority INTEGER NOT NULL DEFAULT 0 CHECK (priority BETWEEN 0 AND 3);',
    },
    {
      version: 4,
      // Change log: one group per user action, one change per row with full before/after JSON (PROMPTv3 5.2).
      up: `
CREATE TABLE change_groups (
  id INTEGER PRIMARY KEY, at TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('create','edit','delete','swap','bump','shift','plan','generate','import','repay','triage','undo','redo')),
  reason TEXT NOT NULL DEFAULT 'manual' CHECK (reason IN ('manual','life_happened','swap','shift','auto','missed')),
  label TEXT NOT NULL,
  device TEXT NOT NULL DEFAULT '',
  reverts_id INTEGER REFERENCES change_groups(id) ON DELETE CASCADE,
  CHECK ((kind IN ('undo','redo')) = (reverts_id IS NOT NULL))
) STRICT;
CREATE TABLE changes (
  id INTEGER PRIMARY KEY,
  group_id INTEGER NOT NULL REFERENCES change_groups(id) ON DELETE CASCADE,
  seq INTEGER NOT NULL, tbl TEXT NOT NULL, row_id INTEGER NOT NULL,
  op TEXT NOT NULL CHECK (op IN ('insert','update','delete')),
  before_json TEXT, after_json TEXT,
  side_effect INTEGER NOT NULL DEFAULT 0 CHECK (side_effect IN (0,1)),
  UNIQUE (group_id, seq),
  CHECK ((op = 'insert') = (before_json IS NULL)), CHECK ((op = 'delete') = (after_json IS NULL))
) STRICT;
CREATE INDEX idx_changes_row ON changes(tbl, row_id);
CREATE INDEX idx_change_groups_at ON change_groups(at);
ALTER TABLE blocks ADD COLUMN locked INTEGER NOT NULL DEFAULT 0 CHECK (locked IN (0,1));
ALTER TABLE blocks ADD COLUMN moved_count INTEGER NOT NULL DEFAULT 0 CHECK (moved_count >= 0);
ALTER TABLE blocks ADD COLUMN swap_group INTEGER REFERENCES change_groups(id) ON DELETE SET NULL;
`,
    },
  ];

  const SETTINGS_DEFAULTS = {
    day_start_hour: 7,
    day_end_hour: 24,
    slot_min: 15,
    week_start: 1,
    theme: 'system',
    default_block_min: 60,
    pomodoro_work_min: 25,
    pomodoro_break_min: 5,
    last_view: 'week',
    calendar: 'gregorian', // main calendar: 'gregorian' | 'persian' (the other one is shown small)
  };

  const SEED_CATEGORIES = [
    ['Internship/SOC', 'soc', '#e5484d'],
    ['Algorithm Design', 'algo', '#3b82f6'],
    ['Operating Systems', 'os', '#0d9488'],
    ['Graph Theory', 'graph', '#8b5cf6'],
    ['Bioinformatics', 'bio', '#22a046'],
    ['RL Research', 'rl', '#d97706'],
    ['Personal', 'personal', '#e0478a'],
    ['Other', 'other', '#64748b'],
  ];

  function hasSchema(db) {
    return !!TB.sqlite.get("SELECT 1 AS ok FROM sqlite_master WHERE type='table' AND name='schema_version'", null, db);
  }
  function currentVersion(db) {
    return TB.sqlite.get('SELECT COALESCE(MAX(version),0) AS v FROM schema_version', null, db).v;
  }

  const LATEST = MIGRATIONS[MIGRATIONS.length - 1].version;

  // Returns the number of migrations applied. Throws (after rollback) on failure.
  // fkOff migrations (table rebuilds) run with foreign keys off, then must pass foreign_key_check before COMMIT;
  // the PRAGMA is a no-op inside a transaction, so it is switched before BEGIN and back after.
  function migrate(db) {
    db.run('CREATE TABLE IF NOT EXISTS schema_version (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL) STRICT;');
    const current = currentVersion(db);
    if (current > LATEST) throw Object.assign(new Error('Saved by a newer Timebox. Reload to update.'), { name: 'NewerSchemaError' });
    let applied = 0;
    for (const m of MIGRATIONS) {
      if (m.version <= current) continue;
      if (m.fkOff) db.run('PRAGMA foreign_keys = OFF;');
      try {
        db.exec('BEGIN;');
        if (typeof m.up === 'function') m.up(db); else db.exec(m.up);
        if (m.fkOff) {
          const bad = TB.sqlite.all('PRAGMA foreign_key_check', null, db);
          if (bad.length) throw new Error(bad.length + ' broken reference(s), first in ' + bad[0].table);
        }
        db.run('INSERT INTO schema_version (version, applied_at) VALUES (?, ?)', [m.version, TB.dates.stamp()]);
        db.exec('COMMIT;');
        applied++;
      } catch (e) {
        try { db.exec('ROLLBACK;'); } catch (_) { /* already rolled back */ }
        throw new Error('Migration to v' + m.version + ' failed: ' + e.message);
      } finally {
        if (m.fkOff) db.run('PRAGMA foreign_keys = ON;');
      }
    }
    return applied;
  }

  function seed(db) {
    const now = TB.dates.stamp();
    db.exec('BEGIN;');
    SEED_CATEGORIES.forEach(([name, slug, color], i) =>
      db.run('INSERT INTO categories (name, slug, color, sort_order, created_at) VALUES (?,?,?,?,?)', [name, slug, color, i, now]));
    for (const k in SETTINGS_DEFAULTS)
      db.run('INSERT INTO settings (key, value) VALUES (?, ?)', [k, JSON.stringify(SETTINGS_DEFAULTS[k])]);
    db.exec('COMMIT;');
  }

  TB.schema = { MIGRATIONS, LATEST, SETTINGS_DEFAULTS, SEED_CATEGORIES, hasSchema, currentVersion, migrate, seed };
})();
