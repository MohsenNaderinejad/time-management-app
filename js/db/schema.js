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
    {
      version: 5,
      // RRULE rules (PROMPTv3 6.2, 6.3). A table rebuild: foreign keys are off so DROP TABLE does not cascade into the
      // override rows in blocks. v1 rules convert losslessly (DAILY / WEEKLY;INTERVAL=1 match v1 exactly).
      // goal_id is left out: v2 goals were never built.
      fkOff: true,
      up(db) {
        const keep = TB.sqlite.all("SELECT sql FROM sqlite_master WHERE tbl_name = 'recurrence_rules' AND type IN ('index','trigger') AND sql IS NOT NULL", null, db);
        db.exec(`
CREATE TABLE recurrence_rules_new (
  id INTEGER PRIMARY KEY,
  kind TEXT NOT NULL DEFAULT 'block' CHECK (kind IN ('block','task','deadline')),
  title TEXT NOT NULL, notes TEXT NOT NULL DEFAULT '',
  category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL,
  rrule TEXT NOT NULL CHECK (rrule GLOB 'FREQ=*'),
  start_min INTEGER CHECK (start_min IS NULL OR start_min BETWEEN 0 AND 1439),
  end_min INTEGER CHECK (end_min IS NULL OR end_min BETWEEN 1 AND 1440),
  dtstart TEXT NOT NULL, until TEXT,
  count INTEGER CHECK (count IS NULL OR count BETWEEN 1 AND 1000),
  last_date TEXT,
  mode TEXT NOT NULL DEFAULT 'schedule' CHECK (mode IN ('schedule','after_completion')),
  skip_holidays INTEGER NOT NULL DEFAULT 0 CHECK (skip_holidays IN (0,1)),
  locked INTEGER NOT NULL DEFAULT 0 CHECK (locked IN (0,1)),
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  CHECK (until IS NULL OR count IS NULL), CHECK (until IS NULL OR until >= dtstart),
  CHECK (kind <> 'block' OR (start_min IS NOT NULL AND end_min IS NOT NULL AND end_min > start_min)),
  CHECK (mode = 'schedule' OR kind = 'task')
) STRICT;
INSERT INTO recurrence_rules_new (id, kind, title, notes, category_id, rrule, start_min, end_min,
  dtstart, until, count, last_date, mode, skip_holidays, locked, created_at, updated_at)
SELECT id, 'block', title, notes, category_id,
  'FREQ=' || CASE freq WHEN 'daily' THEN 'DAILY' ELSE 'WEEKLY' END || ';INTERVAL=1' ||
  CASE freq WHEN 'daily' THEN '' WHEN 'weekdays' THEN ';BYDAY=MO,TU,WE,TH,FR'
    ELSE ';BYDAY=' || rtrim((CASE WHEN by_weekday & 2 THEN 'MO,' ELSE '' END) || (CASE WHEN by_weekday & 4 THEN 'TU,' ELSE '' END)
      || (CASE WHEN by_weekday & 8 THEN 'WE,' ELSE '' END) || (CASE WHEN by_weekday & 16 THEN 'TH,' ELSE '' END)
      || (CASE WHEN by_weekday & 32 THEN 'FR,' ELSE '' END) || (CASE WHEN by_weekday & 64 THEN 'SA,' ELSE '' END)
      || (CASE WHEN by_weekday & 1 THEN 'SU,' ELSE '' END), ',') END ||
  ';WKST=' || COALESCE((SELECT CASE value WHEN '0' THEN 'SU' WHEN '1' THEN 'MO' WHEN '2' THEN 'TU' WHEN '3' THEN 'WE'
    WHEN '4' THEN 'TH' WHEN '5' THEN 'FR' WHEN '6' THEN 'SA' END FROM settings WHERE key = 'week_start'), 'MO'),
  start_min, end_min, dtstart, until, NULL, until, 'schedule', 0, 0, created_at, updated_at
FROM recurrence_rules;
DROP TABLE recurrence_rules;
ALTER TABLE recurrence_rules_new RENAME TO recurrence_rules;
`);
        for (const k of keep) db.exec(k.sql);
        db.exec(`
CREATE TABLE rule_dates (rule_id INTEGER NOT NULL REFERENCES recurrence_rules(id) ON DELETE CASCADE,
  date TEXT NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('ex','add')),
  PRIMARY KEY (rule_id, date, kind)) STRICT;
CREATE TABLE rule_pauses (id INTEGER PRIMARY KEY,
  rule_id INTEGER NOT NULL REFERENCES recurrence_rules(id) ON DELETE CASCADE,
  start_date TEXT NOT NULL, end_date TEXT,
  reason TEXT NOT NULL DEFAULT '', CHECK (end_date IS NULL OR end_date >= start_date)) STRICT;
ALTER TABLE tasks ADD COLUMN rule_id INTEGER REFERENCES recurrence_rules(id) ON DELETE SET NULL;
CREATE TABLE task_completions (id INTEGER PRIMARY KEY,
  task_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  rule_id INTEGER REFERENCES recurrence_rules(id) ON DELETE SET NULL,
  occurrence_date TEXT NOT NULL, status TEXT NOT NULL CHECK (status IN ('done','skipped')), at TEXT NOT NULL) STRICT;
CREATE INDEX idx_rule_pauses ON rule_pauses(rule_id);
CREATE INDEX idx_task_completions ON task_completions(task_id, occurrence_date);
CREATE INDEX idx_rules_range ON recurrence_rules(kind, dtstart, last_date);
`);
      },
    },
    {
      version: 6,
      // Deadlines (PROMPTv3 7.2). goal_id is left out: v2 goals were never built.
      up: `
CREATE TABLE deadlines (
  id INTEGER PRIMARY KEY, title TEXT NOT NULL CHECK (length(trim(title)) > 0),
  kind TEXT NOT NULL DEFAULT 'other' CHECK (kind IN ('exam','quiz','homework','project','contest','application',
       'bill','paperwork','renewal','birthday','event','milestone','other')),
  due_date TEXT NOT NULL,
  due_min INTEGER CHECK (due_min IS NULL OR due_min BETWEEN 0 AND 1439),
  tz TEXT NOT NULL DEFAULT 'Asia/Tehran',
  due_ts INTEGER,
  hardness TEXT NOT NULL DEFAULT 'hard' CHECK (hardness IN ('hard','soft')),
  informational INTEGER NOT NULL DEFAULT 0 CHECK (informational IN (0,1)),
  priority INTEGER NOT NULL DEFAULT 2 CHECK (priority BETWEEN 1 AND 4),
  effort_min INTEGER CHECK (effort_min IS NULL OR effort_min > 0),
  start_by TEXT, buffer_min INTEGER NOT NULL DEFAULT 0 CHECK (buffer_min >= 0),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','submitted','done','missed','extended','cancelled')),
  status_at TEXT,
  reminders TEXT NOT NULL DEFAULT '[]',
  parent_id INTEGER REFERENCES deadlines(id) ON DELETE CASCADE,
  rule_id INTEGER REFERENCES recurrence_rules(id) ON DELETE SET NULL,
  series_id INTEGER REFERENCES deadlines(id) ON DELETE CASCADE,
  series_date TEXT, series_through TEXT,
  category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL,
  url TEXT NOT NULL DEFAULT '', location TEXT NOT NULL DEFAULT '', notes TEXT NOT NULL DEFAULT '',
  ext_uid TEXT UNIQUE,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  CHECK ((series_id IS NULL) = (series_date IS NULL)), CHECK (rule_id IS NULL OR series_id IS NULL),
  CHECK (parent_id IS NULL OR parent_id <> id), CHECK (start_by IS NULL OR start_by <= due_date),
  UNIQUE (series_id, series_date)
) STRICT;
CREATE TABLE deadline_extensions (id INTEGER PRIMARY KEY,
  deadline_id INTEGER NOT NULL REFERENCES deadlines(id) ON DELETE CASCADE,
  old_due_date TEXT NOT NULL, old_due_min INTEGER, old_tz TEXT NOT NULL,
  new_due_date TEXT NOT NULL, new_due_min INTEGER, new_tz TEXT NOT NULL,
  reason TEXT NOT NULL DEFAULT '', at TEXT NOT NULL) STRICT;
ALTER TABLE blocks ADD COLUMN deadline_id INTEGER REFERENCES deadlines(id) ON DELETE SET NULL;
ALTER TABLE tasks  ADD COLUMN deadline_id INTEGER REFERENCES deadlines(id) ON DELETE SET NULL;
CREATE INDEX idx_deadlines_due ON deadlines(status, due_ts);
CREATE INDEX idx_deadlines_parent ON deadlines(parent_id);
CREATE INDEX idx_deadlines_series ON deadlines(series_id, series_date);
CREATE INDEX idx_blocks_deadline ON blocks(deadline_id);
CREATE INDEX idx_tasks_deadline ON tasks(deadline_id);
`,
    },
    {
      version: 7,
      // Semesters and the academic calendar (PROMPTv3 8.2). Additive only.
      up: `
CREATE TABLE academic_years (id INTEGER PRIMARY KEY, label TEXT NOT NULL,
  start_date TEXT NOT NULL, end_date TEXT NOT NULL, created_at TEXT NOT NULL) STRICT;
CREATE TABLE terms (id INTEGER PRIMARY KEY,
  year_id INTEGER NOT NULL REFERENCES academic_years(id) ON DELETE CASCADE,
  name TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 'semester' CHECK (kind IN ('semester','quarter','summer','intersession')),
  start_date TEXT NOT NULL, end_date TEXT NOT NULL, instr_start TEXT NOT NULL, instr_end TEXT NOT NULL,
  wkst INTEGER NOT NULL CHECK (wkst BETWEEN 0 AND 6),
  week_anchor TEXT NOT NULL,
  rotation_weeks INTEGER NOT NULL DEFAULT 2 CHECK (rotation_weeks BETWEEN 1 AND 4),
  week1_slot INTEGER NOT NULL DEFAULT 1,
  week_counting TEXT NOT NULL DEFAULT 'calendar' CHECK (week_counting IN ('calendar','skip_breaks')),
  notes TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  CHECK (start_date <= instr_start AND instr_start <= instr_end AND instr_end <= end_date),
  CHECK (week1_slot BETWEEN 1 AND rotation_weeks)) STRICT;
CREATE TABLE term_periods (id INTEGER PRIMARY KEY,
  term_id INTEGER NOT NULL REFERENCES terms(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('registration','add_drop','withdrawal','midterms','reading','finals','grading','break','other')),
  title TEXT NOT NULL DEFAULT '', start_date TEXT NOT NULL, end_date TEXT NOT NULL,
  suppresses_classes INTEGER NOT NULL DEFAULT 0 CHECK (suppresses_classes IN (0,1)),
  deadline_id INTEGER REFERENCES deadlines(id) ON DELETE SET NULL, CHECK (end_date >= start_date)) STRICT;
CREATE TABLE day_overrides (id INTEGER PRIMARY KEY, date TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('holiday','closure','follows')),
  follows_weekday INTEGER CHECK (follows_weekday BETWEEN 0 AND 6),
  term_id INTEGER REFERENCES terms(id) ON DELETE CASCADE,
  title TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL DEFAULT 'manual' CHECK (source IN ('manual','solar','csv','ics')), ext_uid TEXT,
  CHECK ((kind = 'follows') = (follows_weekday IS NOT NULL))) STRICT;
CREATE TABLE courses (id INTEGER PRIMARY KEY,
  term_id INTEGER NOT NULL REFERENCES terms(id) ON DELETE CASCADE,
  code TEXT NOT NULL DEFAULT '', title TEXT NOT NULL CHECK (length(trim(title)) > 0),
  instructor TEXT NOT NULL DEFAULT '', credits REAL NOT NULL DEFAULT 3 CHECK (credits >= 0),
  category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL,
  final_grade REAL, notes TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, updated_at TEXT NOT NULL) STRICT;
CREATE TABLE class_meetings (id INTEGER PRIMARY KEY,
  course_id INTEGER NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  type TEXT NOT NULL DEFAULT 'lecture' CHECK (type IN ('lecture','lab','ta','tutorial','other')),
  weekday INTEGER NOT NULL CHECK (weekday BETWEEN 0 AND 6),
  start_min INTEGER NOT NULL CHECK (start_min BETWEEN 0 AND 1439), end_min INTEGER NOT NULL CHECK (end_min BETWEEN 1 AND 1440),
  room TEXT NOT NULL DEFAULT '', instructor TEXT NOT NULL DEFAULT '',
  rotation_slot INTEGER CHECK (rotation_slot IS NULL OR rotation_slot >= 1),
  valid_from TEXT, valid_to TEXT, CHECK (end_min > start_min)) STRICT;
CREATE TABLE meeting_exceptions (id INTEGER PRIMARY KEY,
  meeting_id INTEGER NOT NULL REFERENCES class_meetings(id) ON DELETE CASCADE,
  orig_date TEXT,
  kind TEXT NOT NULL CHECK (kind IN ('cancel','edit','extra')),
  new_date TEXT, new_start INTEGER, new_end INTEGER, room TEXT,
  status TEXT CHECK (status IS NULL OR status IN ('planned','done','skipped')), note TEXT NOT NULL DEFAULT '',
  CHECK ((kind = 'extra') = (orig_date IS NULL)),
  CHECK (kind <> 'extra' OR (new_date IS NOT NULL AND new_start IS NOT NULL AND new_end IS NOT NULL)),
  UNIQUE (meeting_id, orig_date)) STRICT;
CREATE TABLE assessments (id INTEGER PRIMARY KEY,
  course_id INTEGER NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('quiz','midterm','final','assignment','project','presentation','other')),
  title TEXT NOT NULL, weight_pct REAL NOT NULL DEFAULT 0 CHECK (weight_pct BETWEEN 0 AND 100),
  max_score REAL NOT NULL DEFAULT 20 CHECK (max_score > 0), score REAL CHECK (score IS NULL OR score >= 0),
  duration_min INTEGER, room TEXT NOT NULL DEFAULT '',
  deadline_id INTEGER REFERENCES deadlines(id) ON DELETE SET NULL,
  block_id INTEGER REFERENCES blocks(id) ON DELETE SET NULL,
  notes TEXT NOT NULL DEFAULT '') STRICT;
ALTER TABLE deadlines ADD COLUMN course_id INTEGER REFERENCES courses(id) ON DELETE SET NULL;
CREATE INDEX idx_day_overrides_date ON day_overrides(date);
CREATE INDEX idx_meetings_course ON class_meetings(course_id);
CREATE INDEX idx_term_periods ON term_periods(term_id, start_date);
`,
    },
    {
      version: 8,
      // Projects (PROMPTv3 10.2) without goal_id (v2 goals were never built), plus task checklists whose items
      // count toward a task's progress (the user's P1 extension). is_final needs project_id: enforced in repo.js.
      up: `
CREATE TABLE projects (
  id INTEGER PRIMARY KEY,
  title TEXT NOT NULL CHECK (length(trim(title)) > 0),
  slug TEXT NOT NULL UNIQUE,
  description TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('idea','planned','active','on_hold','done','dropped')),
  status_at TEXT,
  priority INTEGER NOT NULL DEFAULT 2 CHECK (priority BETWEEN 1 AND 4),
  start_date TEXT,
  effort_min INTEGER CHECK (effort_min IS NULL OR effort_min > 0),
  color TEXT CHECK (color IS NULL OR color GLOB '#[0-9A-Fa-f][0-9A-Fa-f][0-9A-Fa-f][0-9A-Fa-f][0-9A-Fa-f][0-9A-Fa-f]'),
  category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL,
  course_id INTEGER REFERENCES courses(id) ON DELETE SET NULL,
  url TEXT NOT NULL DEFAULT '',
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL
) STRICT;
ALTER TABLE tasks            ADD COLUMN project_id INTEGER REFERENCES projects(id) ON DELETE SET NULL;
ALTER TABLE blocks           ADD COLUMN project_id INTEGER REFERENCES projects(id) ON DELETE SET NULL;
ALTER TABLE recurrence_rules ADD COLUMN project_id INTEGER REFERENCES projects(id) ON DELETE SET NULL;
ALTER TABLE deadlines        ADD COLUMN project_id INTEGER REFERENCES projects(id) ON DELETE SET NULL;
ALTER TABLE deadlines        ADD COLUMN is_final INTEGER NOT NULL DEFAULT 0 CHECK (is_final IN (0,1));
ALTER TABLE tasks            ADD COLUMN milestone_id INTEGER REFERENCES deadlines(id) ON DELETE SET NULL;
CREATE TABLE checklist_items (
  id INTEGER PRIMARY KEY,
  task_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  title TEXT NOT NULL CHECK (length(trim(title)) > 0),
  done INTEGER NOT NULL DEFAULT 0 CHECK (done IN (0,1)),
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL
) STRICT;
CREATE UNIQUE INDEX idx_deadlines_final ON deadlines(project_id) WHERE is_final = 1;
CREATE INDEX idx_tasks_project  ON tasks(project_id);
CREATE INDEX idx_blocks_project ON blocks(project_id);
CREATE INDEX idx_rules_project ON recurrence_rules(project_id);
CREATE INDEX idx_deadlines_project ON deadlines(project_id);
CREATE INDEX idx_checklist_task ON checklist_items(task_id, sort_order);
`,
    },
    {
      version: 9,
      // Assessment deadlines and exam blocks were titled with the course code ("CS201 Midterm"); use the course name.
      // Only titles still exactly as generated change, so anything renamed by hand is kept.
      up: `
UPDATE deadlines SET title = (SELECT c.title || ' ' || a.title FROM assessments a JOIN courses c ON c.id = a.course_id WHERE a.deadline_id = deadlines.id)
WHERE EXISTS (SELECT 1 FROM assessments a JOIN courses c ON c.id = a.course_id
  WHERE a.deadline_id = deadlines.id AND c.code <> '' AND deadlines.title = c.code || ' ' || a.title);
UPDATE blocks SET title = (SELECT c.title || ' ' || a.title FROM assessments a JOIN courses c ON c.id = a.course_id WHERE a.block_id = blocks.id)
WHERE EXISTS (SELECT 1 FROM assessments a JOIN courses c ON c.id = a.course_id
  WHERE a.block_id = blocks.id AND c.code <> '' AND blocks.title = c.code || ' ' || a.title);
`,
    },
    {
      version: 10,
      // The "Night" theme is dark first: the untouched default ("system") becomes dark. A theme picked by hand stays.
      up: `UPDATE settings SET value = '"dark"' WHERE key = 'theme' AND value = '"system"';`,
    },
  ];

  const SETTINGS_DEFAULTS = {
    day_start_hour: 7,
    day_end_hour: 24,
    slot_min: 15,
    week_start: 1,
    theme: 'dark',
    default_block_min: 60,
    pomodoro_work_min: 25,
    pomodoro_break_min: 5,
    last_view: 'week',
    calendar: 'gregorian', // main calendar: 'gregorian' | 'persian' (the other one is shown small)
    work_days: [6, 0, 1, 2, 3], // Sat–Wed: what 'every workday' means
    default_deadline_tz: 'Asia/Tehran',
    // Minutes before a deadline, per kind (7.8). They become VALARMs in the calendar export.
    reminder_defaults: { exam: [10080, 1440, 120], homework: [2880, 360], contest: [10080, 1440, 360, 60], application: [10080, 1440, 360, 60],
      bill: [4320, 1440], birthday: [10080, 1440], other: [1440] },
    reminder_hour: 9, // all-day reminders ring at this hour, local
    // Slack and plan backwards (7.5, 7.6). Window null = the visible day hours.
    plan_window_start: null, plan_window_end: null,
    hard_buffer_pct: 20, risk_k: 0.5,
    plan_chunk_min: 30, plan_chunk_max: 120, plan_strategy: 'spread',
    weekend_days: [5], // shaded in the grid (8.4); Friday, Thursday optional
    swap_mode: 'auto', on_overlap: 'ask', bump_overflow: 'inbox', // swap and bump (9)
    project_stall_days: 14, project_templates: [], // projects (10): stalled after this many idle days; saved templates
    grade_scale: { max: 20, pass: 10 }, grade_targets: {}, // grades (8.7): Iran's 0 to 20; target per course id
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
