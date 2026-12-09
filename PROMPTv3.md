# Timebox v3: deadlines, semesters, custom repeat, swapping, projects (build prompt for Claude Code)

> How to use: open a terminal in `/home/jsterling/time_management_app`, run `claude`, and say:
> **"Read PROMPTv3.md and build it. Follow it exactly. PROMPT.md is the v1 spec and PROMPTv2.md the v2 spec; their rules still apply unless this file overrides them."**

---

## 0. Role and ground rules

You are extending **Timebox**, my personal timeboxing calendar. v1 (`PROMPT.md`) and v2 (`PROMPTv2.md`: storage adapters, Drive sync, mobile, PWA, goals) are in this folder. I am the only user; the app runs from GitHub Pages on my phone and laptops and syncs one SQLite file through Google Drive. This version adds **deadlines** for everything, a **semester / academic calendar**, **custom repeat** for blocks and tasks, **swapping timeboxes**, and **projects** (milestones, tasks, progress, forecast).

- Work **only** inside `/home/jsterling/time_management_app`.
- **Read the code before changing it.** **The code wins over `PROMPT.md`/`PROMPTv2.md`; this file wins over all.** Where this file assumes a column, function or key binding that the code does not have, adapt and tell me in your step report.
- Ask me before anything destructive: deleting files, rewriting git history, overwriting any `.sqlite`, deleting anything in my Drive, dropping a table or column that holds data.
- **Ask me before every `git push`** (pushing deploys to Pages, i.e. to my phone). Commit locally as you go (section 15).
- If a spec item is wrong in practice, stop, tell me what failed and what you propose, then continue. Never deviate silently.
- Build P0, then P1, then P2. Stop and report at the end of each level.
- **Never break my data.** Every schema change is a new, append-only migration (v4, v5, ...); never edit a shipped one. A pre-migration backup is taken first (5.1).

**Honest budget:** bigger than v2. P0 (change log and undo, the RRULE engine with migration and dialog, deadlines core) is about 5 to 7 hours of agent time; P1 another 8 to 10 (projects add about 1.5); P2 3 to 4. Expect 16 to 22 hours over several sessions. Do not rush the recurrence engine to reach swaps: semesters, recurring deadlines and recurring swaps all sit on it.

## 1. What is true today (read this before designing anything)

Verify each fact against the code in step 0 and report differences.

1. **v1 recurrence is tiny:** `freq IN ('daily','weekdays','weekly')` + weekday bitmask; overrides are `blocks` rows keyed `(rule_id, rule_date)`, tombstone = `status='cancelled'`; only blocks repeat. Changing that `CHECK` needs a **table rebuild**, and `blocks.rule_id` is `ON DELETE CASCADE`, so a naive rebuild **deletes every override** (5.1 handles it).
2. **Tasks have only a date-only `due_date`** (+ `priority`). Todoist (since 2025) and Things 3 split "when I plan to work" from "when it must be done"; v3 follows that.
3. **Undo is one slot** for the last delete; swaps, bumps and semester edits need grouped multi-step undo.
4. **Sync is whole-file:** SQLite syncs, IndexedDB stays on the device. Reminder "fired" state goes in IndexedDB so each device alerts on its own.
5. **A serverless PWA cannot notify while closed.** Notification Triggers never shipped; iOS web push and Declarative Web Push need a server. So: alerts while open, a "missed while closed" digest, an app badge, and **ICS export with VALARM** so my phone calendar rings. Push stays out of scope.
6. **No surveyed app has a true swap command** (Sunsama, Motion, Reclaim, Structured, ClickUp; Structured rejected the request). Prior art: Sunsama's displacement (overlapped items move to the next free time, a toast lists them, one Undo) and DayPilot's drag-to-swap demo. Users complain items "move unpredictably", so swaps here are **deterministic and previewed**.
7. **Iran has no DST since Sept 2022** (`Asia/Tehran` = UTC+03:30), but AoE/PST/CET deadlines cross DST, and old tz databases may still apply Iranian DST (5.3).
8. **Jalali display is free** via Intl calendar `persian`; parsing needs a small converter. **Lunar holidays cannot be computed** (about 11 days earlier each year, set by moon sighting); they are imported or typed yearly.

## 2. Hard constraints

| # | Constraint |
|---|---|
| C1 | Plain `index.html` + `css/` + `js/`, vanilla JS. **No framework, no npm, no bundler, no build step.** |
| C2 | Primary: the Pages URL on desktop Chrome/Edge, Android Chrome, iOS Safari, in a tab and installed. `file://` local-file mode on desktop still works. |
| C3 | **No ES modules.** Classic `<script defer>` IIFEs on `window.TB`, fixed order. |
| C4 | No `fetch()` of local files; only Google network calls (v2 5.3). Calendar/holiday files come in via `<input type=file>`. |
| C5 | **Offline-first.** Add every new file to the service worker's explicit pre-cache list; bump `VERSION`. |
| C6 | sql.js 1.10.3, WASM embedded as base64. |
| C7 | Storage stays behind the v2 adapter interface. |
| C8 | Public repo: no secrets, no `.sqlite`, no personal data in fixtures (the ATU fixture is public). |
| C9 | All block times are **local wall-clock**; dates are `YYYY-MM-DD` from local getters; **never `toISOString()` for a date**. |
| C10 | **Touch is first-class**: every new action has a touch path (9.5, 11). |
| C11 | Relative URLs everywhere. |
| C12 | **Deadlines are the only zoned entity**: wall time + IANA zone, instant derived (5.3). Blocks, rules, classes, holidays stay zone-free. |
| C13 | **Dates are stored Gregorian**; Jalali only at the UI boundary. |
| C14 | `domain/*` is pure (no DOM, no DB, no `Date.now()`: pass `now` in) and tested in `tests/tests.html`. Every formula here is implemented there and tested. |
| C15 | **Every user action that writes is one transaction and one change group** (5.2). |
| C16 | Day math uses integer day numbers `Date.UTC(y,m-1,d)/864e5` and `getUTC*` back. That is calendar arithmetic, not a zone conversion, and the only allowed UTC use for dates. Reuse `core/dates.js` if it has this. |

## 3. New and changed files

```
css/      deadlines.css, academic.css, swap.css, projects.css
js/core/  tz.js (zone offsets, wall time → instant), jalali.js (Borkowski + Intl display)
js/db/    schema.js (+ v4..v8, fkOff, newer-schema guard), repo.js (+ tables, logged row helpers)
js/domain/ rrule.js (parse, validate, snap, expand, lastDate, toText), recurrence.js (rewritten on rrule.js, same
          expand() shape, split planner), nlrepeat.js, taskrepeat.js, freetime.js (multi-day free intervals),
          deadlines.js, academic.js, swap.js, projects.js, changelog.js (plans undo/redo), ics.js
js/ui/    undo.js, history.js (Changes panel), repeat-dialog.js, deadlines-view.js, deadline-dialog.js, countdown.js,
          alerts.js, plan-backwards.js, allday-lane.js, semester-wizard.js, semester-view.js, swap-ui.js,
          projects-view.js, project-dialog.js
tests/    legacy/recurrence-v1.js (frozen v1 expand), fixtures/rrule-golden.js, fixtures/atu-1405.js
tools/    golden/make_rrule_golden.py (dev-only), e2e/test_{recurrence,deadlines,semester,swap,projects}.py
PROMPTv3.md (this file, keep it)
```

Module rules hold: only `db/repo.js` writes SQL; `domain/*` is pure and tested; UI talks via `TB.bus`.

## 4. Priorities (and why this order)

Semesters and swaps depend on the recurrence engine (class meetings expand like rules; swapping a recurring block writes overrides or splits rules), and every multi-row feature needs grouped undo. So those come first.

**P0:** (1) runner upgrades + pre-migration backup (5.1); (2) change log + multi-step undo (5.2), *added to P0 on purpose* because rule splits, semester edits, plan-backwards and swaps all write many rows; (3) `core/tz.js` (5.3); (4) RRULE engine, lossless migration, scopes, repeat dialog, core `every` grammar (section 6 except 6.7, 6.8 and grammar extras); (5) deadlines core: schema, instant and countdown math, tiers, panel with static countdown, dialog, all-day lane, markers.

**P1:** (6) live countdowns, reminders, digest, badge; (7) **ICS export with VALARM**, *moved up from P2* because it is the only way to get reminders while the app is closed, and serializing is small; (8) slack, start-by, plan-backwards, recurring deadlines, extensions, sub-deadlines, `{}` token; (9) task repeat, pauses, EXDATE/RDATE, holiday skip; (10) semesters (all of section 8 except grades); (11) swap core (9.1 to 9.7, simple suggestions); (12) projects (section 10 except 10.7), *after* deadlines and semesters because milestones are deadlines and course projects link to courses.

**P2:** (13) ICS import; (14) grades and GPA; (15) time-debt review and scored swap partners; (16) grammar extras; (17) project templates.

Out of scope (say so in the README): push notifications, Persian-calendar repeat rules (RSCALE), N-day rotation cycles, BYWEEKNO/BYYEARDAY, computing lunar holidays, auto-scheduling without my confirmation.

## 5. Foundations (P0)

### 5.1 Migration runner, newer-schema guard, pre-migration backup

- Migrations may set `fkOff: true`. Runner: `PRAGMA foreign_keys=OFF` (a no-op inside a transaction, so **before** `BEGIN`), `BEGIN`, `up`, `PRAGMA foreign_key_check` (any row → `ROLLBACK` + error dialog), insert `schema_version`, `COMMIT`, `PRAGMA foreign_keys=ON`. This is SQLite's documented 12-step rebuild; recreate every index and trigger of the old table (read `sqlite_master` first).
- **Newer-schema guard:** if the file's `MAX(version)` exceeds the newest migration this build knows, open **read-only** with "Saved by a newer Timebox. Reload to update." and never push. Otherwise my phone's cached v2 shell could pull a v7 file and damage it. Keep v2's guard if it exists.
- **Backup:** when a migration is pending on an existing file, first (1) store the untouched bytes as an IndexedDB snapshot `pre-v<N>-<YYYY-MM-DD>`, (2) in Drive mode `pushCopy(bytes, 'timebox-pre-v<N>-<YYYY-MM-DD>.sqlite')`, otherwise offer that download. Toast the backup name.
- Until P0 ends, run new migrations only on copies of my real DB in `/tmp`.

### 5.2 Change log and multi-step undo (migration v4)

Each user action is one **group**; each row it touches is one **change** with full before/after JSON. The log is append-only; undo is itself a new group.

```sql
-- v4
CREATE TABLE change_groups (
  id INTEGER PRIMARY KEY, at TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('create','edit','delete','swap','bump','shift','plan','generate','import','repay','triage','undo','redo')),
  reason TEXT NOT NULL DEFAULT 'manual' CHECK (reason IN ('manual','life_happened','swap','shift','auto','missed')),
  label TEXT NOT NULL,  -- "Swapped OS study and Gym"
  device TEXT NOT NULL DEFAULT '',
  reverts_id INTEGER REFERENCES change_groups(id) ON DELETE CASCADE,  -- compacting a group also drops its undo/redo groups
  CHECK ((kind IN ('undo','redo')) = (reverts_id IS NOT NULL))
) STRICT;
CREATE TABLE changes (
  id INTEGER PRIMARY KEY,
  group_id INTEGER NOT NULL REFERENCES change_groups(id) ON DELETE CASCADE,
  seq INTEGER NOT NULL, tbl TEXT NOT NULL, row_id INTEGER NOT NULL,
  op TEXT NOT NULL CHECK (op IN ('insert','update','delete')),
  before_json TEXT, after_json TEXT,
  side_effect INTEGER NOT NULL DEFAULT 0 CHECK (side_effect IN (0,1)),  -- 1 = moved by the app, not the item I acted on
  UNIQUE (group_id, seq),
  CHECK ((op = 'insert') = (before_json IS NULL)), CHECK ((op = 'delete') = (after_json IS NULL))
) STRICT;
CREATE INDEX idx_changes_row ON changes(tbl, row_id);
ALTER TABLE blocks ADD COLUMN locked INTEGER NOT NULL DEFAULT 0 CHECK (locked IN (0,1));
ALTER TABLE blocks ADD COLUMN moved_count INTEGER NOT NULL DEFAULT 0 CHECK (moved_count >= 0);
ALTER TABLE blocks ADD COLUMN swap_group INTEGER REFERENCES change_groups(id) ON DELETE SET NULL;
```

**Capture:** `repo.group({kind, reason, label}, fn)` opens a transaction, inserts the group, runs `fn`, commits (rollback on throw). Logged tables (`blocks`, `tasks`, `recurrence_rules`, `rule_dates`, `rule_pauses`, `goals`, `deadlines`, `deadline_extensions`, all academic tables, `projects`) are written only via `insertRow`, `updateRow`, `deleteRow`, which read the row before and after and append a change. Refactor existing writes to them. **Inside a group never rely on `ON DELETE CASCADE/SET NULL`**: handle dependents explicitly through the helpers so every change is logged. Test: change rows = rows actually changed. Settings are not logged.

**Undo of group G** (planned in `domain/changelog.js`, applied as a new group `kind='undo', reverts_id=G`): (1) conflict check: every row must currently equal its `after_json` (absent for a delete); otherwise refuse the whole undo ("Can't undo: 'OS study' changed since"), never partially; (2) apply in reverse `seq`: insert → delete, update → write `before_json`, delete → re-insert with the same id. Redo = undo of the undo. G is undone iff its newest reverting group is an `undo`. **Undo pushes only** = the same, restricted to `side_effect = 1` (keep my change, revert what the app moved).

UI: `Ctrl/Cmd+Z`, `Ctrl/Cmd+Shift+Z` / `Ctrl+Y`, session stack of 50; toast Undo uses the same path. ⋯ → **Changes** lists today's groups with Undo on any that passes the conflict check. Settings → "Compact history" deletes groups older than N days after a confirm.

### 5.3 Time zones and instants (`core/tz.js`)

- `offsetMin(t, tz)`: format `t` with `Intl.DateTimeFormat('en-US', {timeZone: tz, hourCycle: 'h23', year, month, day, hour, minute, second}).formatToParts`, rebuild with `Date.UTC`, subtract `t` floored to the second, divide by 60 000. Cache a formatter per zone.
- `instantOf(date, min, tz)`: `g = Date.UTC(y, m−1, d, 0, min)`; `o₁ = offsetMin(g − 1 day)`, `o₂ = offsetMin(g + 1 day)` (no zone changes offset twice in 48 h); candidates `cᵢ = g − oᵢ·60 000`, valid iff `offsetMin(cᵢ) = oᵢ`. One valid (or `o₁ = o₂`) → it. Two valid → the wall time repeats (fall back) → the **earlier**. None → it does not exist (spring forward) → `c₁`, after the gap. This equals Temporal's `'compatible'` rule; fixed-offset zones (`Asia/Tehran`, AoE) resolve exactly in one step. Use this single path everywhere; in tests cross-check with `Temporal` when present.
- `wallOf(t, tz)`, `isValidZone(tz)` (constructing the formatter does not throw `RangeError`).
- **AoE** is `Etc/GMT+12` (POSIX sign inverted: UTC−12); label it "AoE".
- **Stale tzdata:** if `offsetMin(Date.UTC(2026,6,1), 'Asia/Tehran') ≠ 210`, warn once that system tz data is outdated and Tehran times may be off by an hour.

## 6. Custom repeat (P0; 6.7, 6.8 P1; grammar extras P2)

### 6.1 Supported RRULE subset and semantics

| Part | Values | Allowed with |
|---|---|---|
| `FREQ` | `DAILY`, `WEEKLY`, `MONTHLY`, `YEARLY` | always |
| `INTERVAL` | 1 to 999 | always |
| `BYDAY` | `MO`..`SU`; ordinals `1MO`..`5MO`, `-1MO`..`-5MO` | plain: any FREQ; ordinals: MONTHLY, YEARLY with BYMONTH |
| `BYMONTHDAY` | 1..31, −1..−31 | DAILY (limit), MONTHLY, YEARLY |
| `BYMONTH` | 1..12 | any (limit; expands YEARLY) |
| `BYSETPOS` | ±1..±366 | with another BY part; per period |
| `WKST` | `MO`..`SU` | always, stored per rule |
| `COUNT` / `UNTIL` | 1..1000 / date, **inclusive** | never both |

Stored canonically without COUNT/UNTIL/DTSTART (columns), in the order `FREQ;INTERVAL;BYMONTH;BYMONTHDAY;BYDAY;BYSETPOS;WKST`, e.g. `FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE;WKST=SA`. Missing BY parts default from `dtstart`. `rrule.parse` rejects anything else readably.

- **WKST is frozen on each rule at creation** from `week_start`, never re-read. Verified with python-dateutil: `WEEKLY;INTERVAL=2;BYDAY=FR,SA` from Fri 2026-12-04 gives Dec 4, 5, 18, 19 with `WKST=MO` but Dec 4, 12, 18, 26 with `WKST=SA`; a global setting would silently change bi-weekly series when I flip week start.
- **Only dates matching the rule are occurrences** (dateutil semantics), and the UI **snaps `dtstart` to the first match** on save, which makes this agree with RFC 5545's "DTSTART is instance 1" for every app-made rule and keeps v1 rules lossless.
- Invalid dates are skipped, not counted (day 31 in short months, Feb 29, a missing 5th Tuesday); the dialog warns and offers "last day" / "last Tuesday".
- **COUNT counts raw instances**, including those later removed by EXDATE, pauses or holiday skip (RFC: RRULE ∪ RDATE − EXDATE). Exclusions never extend a series.
- A rule with no occurrence in its first 1000 periods is rejected ("This rule never happens").

### 6.2 Schema: migration v5 (`fkOff: true`)

```sql
CREATE TABLE recurrence_rules_new (
  id INTEGER PRIMARY KEY,
  kind TEXT NOT NULL DEFAULT 'block' CHECK (kind IN ('block','task','deadline')),
  title TEXT NOT NULL, notes TEXT NOT NULL DEFAULT '',
  category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL,
  goal_id INTEGER REFERENCES goals(id) ON DELETE SET NULL,
  rrule TEXT NOT NULL CHECK (rrule GLOB 'FREQ=*'),
  start_min INTEGER CHECK (start_min IS NULL OR start_min BETWEEN 0 AND 1439),
  end_min INTEGER CHECK (end_min IS NULL OR end_min BETWEEN 1 AND 1440),
  dtstart TEXT NOT NULL, until TEXT,
  count INTEGER CHECK (count IS NULL OR count BETWEEN 1 AND 1000),
  last_date TEXT,  -- cache: inclusive end (UNTIL or COUNT-th date); NULL = endless
  mode TEXT NOT NULL DEFAULT 'schedule' CHECK (mode IN ('schedule','after_completion')),
  skip_holidays INTEGER NOT NULL DEFAULT 0 CHECK (skip_holidays IN (0,1)),
  locked INTEGER NOT NULL DEFAULT 0 CHECK (locked IN (0,1)),
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  CHECK (until IS NULL OR count IS NULL), CHECK (until IS NULL OR until >= dtstart),
  CHECK (kind <> 'block' OR (start_min IS NOT NULL AND end_min IS NOT NULL AND end_min > start_min)),
  CHECK (mode = 'schedule' OR kind = 'task')
) STRICT;
-- INSERT ... SELECT (6.3); DROP TABLE recurrence_rules; ALTER TABLE recurrence_rules_new RENAME TO recurrence_rules;
-- recreate old indexes/triggers; then:
CREATE TABLE rule_dates (rule_id INTEGER NOT NULL REFERENCES recurrence_rules(id) ON DELETE CASCADE,
  date TEXT NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('ex','add')),  -- EXDATE / RDATE
  PRIMARY KEY (rule_id, date, kind)) STRICT;
CREATE TABLE rule_pauses (id INTEGER PRIMARY KEY,
  rule_id INTEGER NOT NULL REFERENCES recurrence_rules(id) ON DELETE CASCADE,
  start_date TEXT NOT NULL, end_date TEXT,  -- inclusive; NULL = until resumed
  reason TEXT NOT NULL DEFAULT '', CHECK (end_date IS NULL OR end_date >= start_date)) STRICT;
ALTER TABLE tasks ADD COLUMN rule_id INTEGER REFERENCES recurrence_rules(id) ON DELETE SET NULL;
CREATE TABLE task_completions (id INTEGER PRIMARY KEY,
  task_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  rule_id INTEGER REFERENCES recurrence_rules(id) ON DELETE SET NULL,
  occurrence_date TEXT NOT NULL, status TEXT NOT NULL CHECK (status IN ('done','skipped')), at TEXT NOT NULL) STRICT;
CREATE INDEX idx_rule_pauses ON rule_pauses(rule_id);
CREATE INDEX idx_task_completions ON task_completions(task_id, occurrence_date);
```
Carry over any extra live columns; if `goal_id` does not exist (v2 goals not built), omit it and tell me. `repo` recomputes `last_date` on every rule write. Change rows logged before v5 hold old-shaped rule JSON, so the undo conflict check refuses them; that is expected.

### 6.3 Migrating v1 rules losslessly

```sql
INSERT INTO recurrence_rules_new (id, kind, title, notes, category_id, goal_id, rrule, start_min, end_min,
  dtstart, until, count, last_date, mode, skip_holidays, locked, created_at, updated_at)
SELECT id, 'block', title, notes, category_id, goal_id,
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
```

**Why lossless:** v1 emits `d` iff `dtstart ≤ d ≤ until` and `d` matches the freq/bitmask; v5 emits `d` iff `d` matches the RRULE and `dtstart ≤ d ≤ last_date` (only matches count; no COUNT). DAILY, and WEEKLY with INTERVAL=1 and a BYDAY set, match exactly v1's daily, Mon to Fri and bitmask days; WKST only matters when INTERVAL > 1. Overrides are untouched (`fkOff`). **Prove it:** `tests/legacy/recurrence-v1.js` is a frozen copy of today's `expand()`; on a copy of my DB every rule must expand identically over 2026-01-01..2028-12-31. `*weekdays` keeps meaning Mon to Fri; the new word `workday` follows my `work_days` setting.

### 6.4 Expansion (`domain/rrule.js`)

`expandRule(rule, a, b, ctx)` for inclusive day numbers, `ctx = {exdates, rdates, pauses, holidays}`. It iterates **periods** stepping by INTERVAL and jumps straight to the first period overlapping the window; it never walks days:

```
lo = max(a, dtstart); hi = min(b, last_date ?? +∞)       // if lo > hi only RDATEs in [a,b] remain
dow(n) = ((n + 4) % 7 + 7) % 7                            // 1970-01-01 was a Thursday
weekStart(n, wkst) = n − ((dow(n) − wkst + 7) % 7)
first period:  DAILY   k = max(0, ceil((lo − dtstart)/I)),                    P = dtstart + k·I
               WEEKLY  w0 = weekStart(dtstart); k = max(0, floor((weekStart(lo) − w0)/(7I))), P = w0 + 7Ik
               MONTHLY k = max(0, floor((mIdx(lo) − mIdx(dtstart))/I)),  mIdx = 12·year + month − 1
               YEARLY  k = max(0, floor((year(lo) − year(dtstart))/I))
for each period P (step I) while start(P) ≤ hi:
  C = candidates(P); apply limits (BYMONTH; BYMONTHDAY/BYDAY for DAILY)
  BYSETPOS: C = [C[p−1] (p>0), C[len+p] (p<0)] in range, sorted, deduped
  emit d ∈ C with lo ≤ d ≤ hi
candidates  WEEKLY:  days of the WKST-aligned week ∩ BYDAY
            MONTHLY: BYMONTHDAY v → v>0 ? v : len+1+v, drop outside 1..len (BYDAY, if also set, limits);
                     else BYDAY: plain → all such weekdays; n>0 → 1 + ((wd − dowFirst + 7) % 7) + 7(n−1);
                     n<0 → len − ((dowLast − wd + 7) % 7) − 7(|n|−1); drop outside 1..len
            YEARLY:  MONTHLY candidates for each BYMONTH (default dtstart's month)
finally: − EXDATEs − pause ranges − holidays (if skip_holidays) + RDATEs in [a,b]; sort, dedupe
```

**COUNT without re-enumerating:** `lastDate(rule)` enumerates once from `dtstart` and returns the COUNT-th raw instance; `repo` caches it in `last_date`. *Claim:* the COUNT-bounded set = raw set ∩ `[dtstart, last_date]`. *Proof:* raw instances come out in increasing order, so the first COUNT are exactly those ≤ the COUNT-th. ∎ Window queries never need COUNT; a month view costs at most 42 DAILY periods.

`recurrence.expand(rules, overrides, a, b, ctx)` keeps the v1 output shape (keys `r<id>:<date>`, overrides replace, tombstones suppress, moved overrides show on their new date). Also export `snapDtstart`, `nextAfter`, `occursOn`, and `toText`: "Every 2 weeks on Mon, Wed", "Monthly on the last Friday", "Monthly on day 31 (skips shorter months)", "Yearly on Feb 29 (leap years only)", "Daily, 10 times", "Weekly on Sat until 15 Dey 1405 (2027-01-05)".

### 6.5 Golden tests (verified with python-dateutil)

| dtstart | rule | expected |
|---|---|---|
| 1997-08-05 | `WEEKLY;INTERVAL=2;COUNT=4;BYDAY=TU,SU;WKST=MO` | 08-05, 08-10, 08-19, 08-24 |
| 1997-08-05 | same, `WKST=SU` | 08-05, 08-17, 08-19, 08-31 |
| 2026-12-04 | `WEEKLY;INTERVAL=2;BYDAY=FR,SA;WKST=MO`, 6 | 12-04, 12-05, 12-18, 12-19, 01-01, 01-02 |
| 2026-12-04 | same, `WKST=SA` | 12-04, 12-12, 12-18, 12-26, 01-01, 01-09 |
| 2026-01-31 | `MONTHLY;BYMONTHDAY=31;COUNT=5` | 01-31, 03-31, 05-31, 07-31, 08-31 |
| 2026-01-31 | `MONTHLY;BYMONTHDAY=-1`, 5 | 01-31, 02-28, 03-31, 04-30, 05-31 |
| 2026-01-30 | `MONTHLY;BYDAY=-1FR`, 4 | 01-30, 02-27, 03-27, 04-24 |
| 2026-01-30 | `MONTHLY;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=-1`, 4 | 01-30, 02-27, 03-31, 04-30 |
| 2026-03-31 | `MONTHLY;BYDAY=5TU`, 4 | 03-31, 06-30, 09-29, 12-29 |
| 2024-02-29 | `YEARLY`, 4 | 2024-02-29, 2028-02-29, 2032-02-29, 2036-02-29 |
| 2026-01-03 | `MONTHLY;BYDAY=SA,SU;BYSETPOS=1`, 4 | 01-03, 02-01, 03-01, 04-04 |
| 2026-12-01 | `DAILY`, `UNTIL=2026-12-05` | 12-01 .. 12-05, five dates (inclusive) |
| 2026-12-06 | `DAILY;INTERVAL=3;COUNT=3` | 12-06, 12-09, 12-12 (COUNT includes dtstart) |
| 2026-03-29 | `YEARLY;BYMONTH=3;BYDAY=-1SU`, 3 | 2026-03-29, 2027-03-28, 2028-03-26 |
| 2026-09-19 | `WEEKLY;INTERVAL=2;BYDAY=MO,WE;WKST=SA`, window 2027-01 | 01-11, 01-13, 01-25, 01-27 (jump-ahead) |

Plus `snapDtstart(2026-12-06, WEEKLY;INTERVAL=2;BYDAY=SA;WKST=MO) = 2026-12-19`; windowed result = full expansion filtered (property test on random windows); `toText` per row. `tools/golden/make_rrule_golden.py` (dev-only, needs `python-dateutil`; **ask me before installing**) writes ~200 random rules (FREQ × INTERVAL × ordinal BYDAY × ±BYMONTHDAY × BYSETPOS × WKST ∈ {MO,SU,SA} × COUNT/UNTIL, dtstart snapped) with their first 30 dates to `tests/fixtures/rrule-golden.js`; commit it.

### 6.6 Edit scopes and the split algorithm

Scopes: **Only this** / **This and following** (only when not the first occurrence, as Google does) / **All**. Status changes stay "only this" without a prompt. Each scope is one group.
- **Only this:** upsert override `(rule_id, rule_date)`; never stack.
- **This and following** at original date `d` with new values `V`: (1) if `d` is the first occurrence, do All; (2) `k` = raw instances in `[dtstart, d)` (only if COUNT); (3) old rule: `until = d − 1`, `count = NULL` (COUNT becomes UNTIL; they are exclusive); (4) new rule = old + `V`, `dtstart = snapDtstart(new, d')` with `d'` the edited occurrence's new date, `count = old.count − k` if COUNT, else old UNTIL; (5) move `rule_dates ≥ d` and pauses (split one spanning `d`) to the new rule; (6) overrides with `rule_date ≥ d`: repoint if still an occurrence of the new rule, else **orphan**: tombstones are deleted, others become standalone blocks. Never leave an orphan invisible. Task completions stay with the old rule.
- **All:** update in place; if the pattern changed, run the orphan pass on all overrides (they keep their explicit values). Confirm text: "Also changes past occurrences" + orphan count.

**Invariant:** a split with no changes is lossless: `expand(old') ∪ expand(new) = expand(original)` on any window, and total COUNT is unchanged.

### 6.7 Exceptions (P1)

- Block "delete only this" still writes a tombstone. `rule_dates` `ex` serves task/deadline rules and imported EXDATEs; `add` adds extra dates.
- **Pause** from/to (end optional) and **Resume**: hides occurrences, reversible, unlike ending a series. "Pause repeats during a vacation" adds pauses to selected rules in one group.
- **Skip holidays** (advanced, shown once holidays exist): drops dates with a `holiday`/`closure` override or inside a `break` term period. Shifting to the next workday is not supported (say so in help).

### 6.8 Task repeat (P1)

A repeating task is **one task row** (keeps notes, links, id) plus a `kind='task'` rule; `tasks.due_date` is the current occurrence. On **complete** or **skip**, in one group: insert `task_completions`, then
- `schedule`: `next = min{ d ∈ occurrences : d > current ∧ d ≥ today }` (Todoist: future dates only, no back-fill);
- `after_completion` (`every!`): DAILY +I days; WEEKLY +7I days, then the first BYDAY match on or after; MONTHLY/YEARLY +I months/years, **clamped** to the month's last day (no anchor to skip from);
- skip over pauses and EXDATEs; if `next > last_date`, mark the task done and end.
Then `due_date = next`, `status = 'open'`.

### 6.9 Custom repeat dialog (`repeat-dialog.js`)

Mirrors Google Calendar plus what Google lacks.
- **Presets** from the start date (e.g. Tue 2026-12-15): Does not repeat · Daily · Weekly on Tuesday · Monthly on the third Tuesday · Monthly on the last Tuesday (only in the month's last 7 days) · Monthly on day 15 · Annually on December 15 · Every workday (from `work_days`) · Custom…
- **Custom:** "Repeat every [N] [day|week|month|year]". Week: 7 toggles in `week_start` order, start day preselected, ≥ 1 required. Month: *on day D* · *on the Nth weekday* · *on the last weekday* · *on the last day*; D ≥ 29 hints "Skips months without day D. Use 'last day'?", a 5th weekday hints "Use 'last Tuesday'?". Year: start's month and day. **Ends:** Never · On [date] · After [N] occurrences.
- **Advanced** (collapsed): week starts on (WKST), skip holidays, pauses, extra/excluded dates, and for tasks *on schedule / after completion*.
- Live `toText` summary and the **next 5 dates** (Jalali + Gregorian if enabled). Opened from the block dialog and the task form; a bottom sheet with 44 px toggles on phone.

### 6.10 Quick-add grammar (core P0, extras P2)

v1 `*daily`, `*weekdays`, `*weekly` stay. A phrase starting with `every` or `every!` consumes tokens greedily while they parse; if nothing after `every` parses, it is a title word ("Read every paper"). The live preview always shows the interpreted rule via `toText`.

```
repeat  := ("every" | "every!") body [bounds]  -- every! = after_completion (tasks only)
body    := "day" | "weekday" | "workday"  -- weekday = Mon to Fri (v1); workday = work_days
         | INT unit ["on" daylist] | "other" unit | unit | daylist
         | ordinal wday  -- P2: every 3rd fri, every last fri → MONTHLY;BYDAY=3FR / -1FR
         | "last" "day" | ordinal ["of" "the" "month"]  -- P2: BYMONTHDAY=-1 / =15
unit    := day(s) | week(s) | month(s) | year(s) | quarter(s)
daylist := wday (("," | "and") wday)*  -- sat..fri and full names
ordinal := 1st|first|2nd|second|3rd|third|4th|fourth|5th|fifth|last|2nd last
bounds  := P2: ("until"|"ending") date | "for" INT unit | "x" INT | ("starting"|"from") date
deadline:= "{" date [time] [zone] "}"  -- P1: {sun 23:59}, {2027-05-15 23:59 aoe}
```
`every 3rd` (ordinal suffix) is a day of month; `every 3 days` an interval. With a time → repeating block; without → repeating task. `{...}` creates a deadline (no time → all-day) linked to the block/task, or alone; `~2h` becomes its effort. Tests: `Gym every 2 weeks on mon, wed 18-19 #personal` · `Water plants every! 3 days` → task, after completion · `HW3 {sun 23:59} ~4h #algo` → deadline, effort 240 · `Read every paper` → title only · `Pay rent every last fri` and `OS review every mon 9-10 until 2027-01-05 #os` (P2) · all v1/v2 examples unchanged.

## 7. Deadlines (core P0; 7.5 to 7.8 and ICS export P1; import P2)

### 7.1 Model

A **deadline is its own entity**, separate from planned work (Todoist/Things): tasks and blocks *link* to it, and moving work never moves it. Kinds cover exams, homework, contests, applications, bills, paperwork, renewals, birthdays, events.
- **When:** date + optional time + IANA zone (default `Asia/Tehran`; AoE and any valid zone). No time = all-day: the instant is the **end of that day** in its zone, labeled "due today", not an hour count.
- **Hard/soft:** hard gets a default buffer, stronger alerts, a red "can't make it" state; soft only warns. **Informational** (event day, results) gets a countdown, no effort or risk.
- **Status:** `open`, `submitted` (handed in; countdown stops), `done`, `missed`, `extended` (behaves like open; set by an extension), `cancelled` (*added* for things that no longer apply). `missed` is never automatic: an overdue deadline offers "Mark missed / Submitted late / Extend".
- **Links:** tasks and blocks (`deadline_id`), goal, category, course (v7), parent (sub-deadlines). Linked work `W(D)` is defined like goals in v2 7.3: occurrences whose own `deadline_id = D`, or whose own is NULL and whose task's is `D`; a set, so nothing counts twice.

### 7.2 Schema: migration v6

```sql
CREATE TABLE deadlines (
  id INTEGER PRIMARY KEY, title TEXT NOT NULL CHECK (length(trim(title)) > 0),
  kind TEXT NOT NULL DEFAULT 'other' CHECK (kind IN ('exam','quiz','homework','project','contest','application',
       'bill','paperwork','renewal','birthday','event','milestone','other')),
  due_date TEXT NOT NULL,  -- wall-clock date in tz
  due_min INTEGER CHECK (due_min IS NULL OR due_min BETWEEN 0 AND 1439),  -- NULL = all-day
  tz TEXT NOT NULL DEFAULT 'Asia/Tehran',
  due_ts INTEGER,  -- cache: epoch ms, recomputed by repo on every write and at startup
  hardness TEXT NOT NULL DEFAULT 'hard' CHECK (hardness IN ('hard','soft')),
  informational INTEGER NOT NULL DEFAULT 0 CHECK (informational IN (0,1)),
  priority INTEGER NOT NULL DEFAULT 2 CHECK (priority BETWEEN 1 AND 4),  -- 1 = highest
  effort_min INTEGER CHECK (effort_min IS NULL OR effort_min > 0),
  start_by TEXT, buffer_min INTEGER NOT NULL DEFAULT 0 CHECK (buffer_min >= 0),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','submitted','done','missed','extended','cancelled')),
  status_at TEXT,
  reminders TEXT NOT NULL DEFAULT '[]',  -- JSON minutes before the instant; validated in repo
  parent_id INTEGER REFERENCES deadlines(id) ON DELETE CASCADE,
  rule_id INTEGER REFERENCES recurrence_rules(id) ON DELETE SET NULL,  -- series template only
  series_id INTEGER REFERENCES deadlines(id) ON DELETE CASCADE,  -- materialized instance only
  series_date TEXT, series_through TEXT,  -- template: instances on or before this are resolved
  category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL,
  goal_id INTEGER REFERENCES goals(id) ON DELETE SET NULL,
  url TEXT NOT NULL DEFAULT '', location TEXT NOT NULL DEFAULT '', notes TEXT NOT NULL DEFAULT '',
  ext_uid TEXT UNIQUE,  -- ICS UID of an imported item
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
```

### 7.3 Instant and countdown (formula and proof)

- **Instant:** `T = instantOf(due_date, due_min, tz)`; all-day: `T = instantOf(due_date + 1, 0, tz)` (the midnight ending the day). `due_ts` caches it; wall time + zone stays the source of truth, so a zone-rule change is fixed by recomputing at startup.
- **Remaining:** `r = T − now` (ms). A difference of two absolute instants: zones and DST cannot affect it once `T` is right. Overdue iff `r ≤ 0`; then show `|r|` as "overdue by …".
- **Decomposition:** `s = floor(|r|/1000)`, `d = floor(s/86400)`, `h = floor((s mod 86400)/3600)`, `m = floor((s mod 3600)/60)`, `sec = s mod 60`.
  *Proof:* by the division algorithm `s = 86400d + ρ` with `0 ≤ ρ < 86400`; dividing `ρ` by 3600 gives `0 ≤ h < 24` and a remainder `< 3600`; dividing that by 60 gives `0 ≤ m < 60`, `0 ≤ sec < 60`. So `s = 86400d + 3600h + 60m + sec` with every field in range, and this mixed-radix form is unique. Flooring means the display never shows more time than is left and reads `0d 0h 0m 0s` exactly at `T`. These "days" are 24-hour spans; the label "in N days" instead uses the **calendar-day difference** of local dates, which is what people mean near midnight.
- **Worked check (test):** "May 15 23:59 AoE" = `instantOf('2027-05-15', 1439, 'Etc/GMT+12')` = 2027-05-16 11:59 UTC = **May 16 15:29 Tehran**. With `now` = 2027-05-14 10:00 UTC, `r` = `2d 1h 59m 0s`.
- **Ticker (`countdown.js`):** one shared ticker that recomputes every visible countdown from `Date.now()` (never decrements, so sleeping or throttled tabs cannot drift). It runs at **1 Hz only while a live countdown is on screen** (`IntersectionObserver`) **and** the page is visible; chips without seconds update per minute; hidden page → stopped; on becoming visible → immediate tick. Schedule with `setTimeout(tick, 1000 − Date.now() % 1000)` so seconds flip on the second.

### 7.4 Urgency tiers

Time tier (half-open, test each boundary): `later` r ≥ 7 d · `upcoming` 72 h ≤ r < 7 d · `soon` 24 h ≤ r < 72 h · `critical` 0 < r < 24 h · `overdue` r ≤ 0 (open/extended). Slack (7.5): at risk → at least `soon`; can't make it → `critical`. Shown tier = the more severe. Closed statuses are muted; informational uses the time tier only. Chip text: ≥ 7 d "Fri 15 May · 12 days"; 48 h to 7 d "3 days left"; < 48 h "31h 05m"; < 1 h live "42:17". The panel and detail sheet always show the full live `12d 04h 31m 09s`.

### 7.5 Slack, at-risk, start-by (P1)

`E = effort_min`; `T' = T − buffer` (`buffer_min`, or for a hard deadline with 0, `hard_buffer_pct` of E, default 20 %); window `[t₀, T')` with `t₀ = max(now, start of start_by)`.
- `done(D) = Σ len(o)` over `W(D)` with status done; `R = max(0, E − done(D))`.
- `P = Σ |[o.start, o.end) ∩ [t₀, T')|` over planned `o ∈ W(D)`.
- `F` = free minutes in `[t₀, T')`: each day's planning window minus the union of all displayed occurrences (blocks, recurring, class sessions), via the v1 union helper (`freetime.js`), horizon ≤ 180 days.
- `C = F + P`, slack `S = C − R`. State: no effort → "no estimate" · `R = 0` → **covered** · `S < 0` → **can't make it** · `S < k·R` (`risk_k`, default 0.5) → **at risk** · else **on track**. Also show `U = max(0, R − P)` as "U unplanned".

*Claim:* if `S < 0`, D cannot be finished by `T'` without extending planning hours or displacing other blocks. *Proof:* every minute of work on D before `T'` is inside a linked planned block (at most `P` from now on), inside currently free window time (at most `F`), or else outside the windows or on top of another block. So achievable effort `≤ P + F = C < R`. ∎

**Latest start:** walk backward from `T'` over free ∪ linked-planned time until `R` is covered; the point reached is shown as "Start by Tue 14:00" (or "now, already late" if it passes `now`).

Invariants: `F ≥ 0`; raising `E` never raises `S`; adding an unlinked block before `T'` never raises `S`; linking a future block raises `C` by exactly its clipped length; `R > 0 ∧ S = 0` is at risk (for `k > 0`).

### 7.6 Plan backwards (P1)

**Plan** (on a deadline or the at-risk chip) proposes **ghost blocks** for `U`. Chunks between `plan_chunk_min` (30) and `plan_chunk_max` (120), snapped to `slot_min`. Strategy `spread` (default): pass 1 takes at most one chunk per day in its earliest fitting free interval; pass 2 fills the rest first-fit. `asap`: first-fit from `t₀`.
Invariants: no overlap with occurrences or each other; inside planning windows; end ≤ `T'`; `Σ ≤ U`; a shortfall is shown ("Can't fit 2h before the deadline").
Ghosts are dashed with Accept all / Accept / Dismiss (phone: a checklist sheet). Accepting creates planned blocks linked to the deadline, its category and goal, in one `plan` group. Nothing is placed without my tap.

### 7.7 Recurring deadlines, extensions, sub-deadlines (P1)

- **Recurring** (bills, birthdays, weekly homework): a **template** row with `rule_id` (`kind='deadline'` rule; the template's own `due_min` and `tz` apply to every instance). Instances are virtual and get a row (`series_id`, `series_date`) only when I change one. **Open instances** = virtual instances after `series_through` minus closed materialized ones; closing the earliest open one advances `series_through` (initially `dtstart − 1`). The panel shows every overdue open instance plus the next one per series: an unpaid bill never disappears, an old series shows no stale pile.
- **Extend…:** new date/time/zone + reason → `deadline_extensions` row, status `extended`, `due_ts` recomputed, fired-state cleared for offsets now in the future. The panel shows "extended from Fri 23:59" and the history.
- **Sub-deadlines** via `parent_id`. Dialog templates create a parent with children sharing the zone: **Competition** (registration, submission, event day informational), **CFP** (abstract, paper, camera-ready, conference informational), **Job application** (application, interview informational), **Bill** (monthly, all-day, 3 d + 1 d), **Birthday** (yearly, all-day, informational, 7 d + 1 d). Parent progress = closed / actionable children.

### 7.8 Reminders and alerts (P1, honest limits)

- **Offsets:** per deadline; defaults per kind in `reminder_defaults` (exam `[10080,1440,120]`, homework `[2880,360]`, contest/application `[10080,1440,360,60]`, bill `[4320,1440]`, birthday `[10080,1440]`, other `[1440]`). Fire at `T − o`; all-day: whole days, at `reminder_hour` (9:00) local on `due_date − ceil(o/1440)`.
- **While open** (`alerts.js`, every 30 s and on visibility change): for open instances in the next 60 days and each offset with `fireAt ≤ now` not yet fired on this device: fire now if `now − fireAt < 10 min`, else add to the **"Missed while closed"** digest. Fired state is in IndexedDB (`state` key `reminders_fired`), so devices alert independently and nothing syncs per reminder.
- **Display:** with permission, `registration.showNotification(title, {body: '3 h left · Algo HW3', tag: key})` (tag dedupes; click opens the deadline). Ask permission only from Settings → Notifications (user gesture); on iOS only when installed. Otherwise an in-app banner + the v1 beep.
- **Badge:** `navigator.setAppBadge(n)`, `n` = actionable deadlines overdue or due within 24 h; clear at 0; feature-detect.
- **Closed app = no alerts.** README and Settings say so and point to ICS export (7.10).

### 7.9 Deadlines panel and calendar display

- **Panel:** desktop sidebar tabs **Inbox · Deadlines** (`u`); phone: Inbox segments plus a **Deadlines** card in Today (overdue + next 3, live). Groups Overdue · Today · Tomorrow · This week · Later · Closed. Row: kind icon, title, color, local due time plus source zone if different ("23:59 AoE · 15:29 Tehran"), live countdown, tier and slack chips, effort bar, children count. Sort by due, least slack or priority; filter by kind, category/course/project, hard/soft, status, "no planned work". Actions: Plan, Done, Submitted, Extend…, Edit, Show on calendar.
- **Dialog:** title, kind, template, date (Jalali or Gregorian), optional time, zone (Tehran, AoE, UTC, common list, free text checked by `isValidZone`), hard/soft, informational, priority, effort, start-by, buffer, reminder chips (7d 3d 1d 6h 2h 1h 30m, custom), repeat, parent, links, URL, location, notes. The date picker shows "2 deadlines already due that day".
- **Calendar:** timed deadline = thin tier-colored marker with a flag at its **local** minute in day/week/3-day (click/tap → live countdown popover); all-day ones go in the new **all-day lane** under the day headers (shared with holidays and term bands); month view shows flag chips (max 2, then `+N`).

### 7.10 ICS export (P1) and import (P2) (`domain/ics.js`)

**Export** (Deadlines ⋯ → Export to calendar): CRLF, lines folded at 75 octets, TEXT escaped (`\\ \; \, \n`). Default **VEVENT** (phone calendars handle event alarms reliably; VTODO support varies, so VTODO is an option). Open instances for the next 12 months, series expanded (no RRULE); text in parentheses below is annotation, not file content:
```
BEGIN:VEVENT
UID:dl-42@timebox  (series: dl-<template>-<date>@timebox; stable across exports)
DTSTAMP:20261206T100000Z
DTSTART:20270516T115900Z  (all-day: DTSTART;VALUE=DATE:20270515 + DTEND;VALUE=DATE:20270516)
SUMMARY:NeurIPS full paper (deadline)
DESCRIPTION:Due 2027-05-15 23:59 AoE = 2027-05-16 15:29 Tehran
X-TIMEBOX-TZ:Etc/GMT+12
BEGIN:VALARM
ACTION:DISPLAY
DESCRIPTION:1 day left: NeurIPS full paper
TRIGGER:-PT1440M  (all-day: relative to 00:00 that day, so "1 day before at 09:00" = -PT15H)
END:VALARM
END:VEVENT
```
VTODO variant: `DUE`; STATUS open/extended → NEEDS-ACTION, submitted/done → COMPLETED, cancelled → CANCELLED; `TRIGGER;RELATED=END:-PT…M`; effort as `X-TIMEBOX-EFFORT-MIN` (DUE and DURATION are exclusive). Share via `navigator.share({files})` where available, else download `timebox-deadlines-YYYY-MM-DD.ics`. The semester view also exports the term's sessions and exams. **Test on my phone** (iOS Calendar, Google Calendar on Android) that alarms fire; report which worked.

**Import** (P2): unfold, unescape; VEVENT/VTODO with `DTSTART`, `DTEND` (DATE values exclusive), `DUE`, `SUMMARY`, `UID`, subset `RRULE`, `EXDATE`. `Z` → instant; `TZID=<IANA>` → that zone; floating → local; other TZIDs skipped and listed. Target chosen in a preview dialog: **Holidays** (all-day → `day_overrides`) or **Deadlines**. Dedupe by `ext_uid`. Render with `textContent` only (untrusted text).

## 8. Semesters and the academic calendar (P1; grades P2)

### 8.1 Model

Academic year → terms → typed periods; day overrides; courses → class meetings → meeting exceptions; assessments. Class sessions are **virtual**, generated like recurrence; holidays suppress them automatically; my per-session edits are exceptions keyed `(meeting_id, original date)`, so they **survive regeneration** when term dates or holidays change. An exception whose date is no longer generated is listed under "Needs attention" (make a one-off block or delete), never hidden.

### 8.2 Schema: migration v7

```sql
CREATE TABLE academic_years (id INTEGER PRIMARY KEY, label TEXT NOT NULL,  -- '1405-1406'
  start_date TEXT NOT NULL, end_date TEXT NOT NULL, created_at TEXT NOT NULL) STRICT;
CREATE TABLE terms (id INTEGER PRIMARY KEY,
  year_id INTEGER NOT NULL REFERENCES academic_years(id) ON DELETE CASCADE,
  name TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 'semester' CHECK (kind IN ('semester','quarter','summer','intersession')),
  start_date TEXT NOT NULL, end_date TEXT NOT NULL, instr_start TEXT NOT NULL, instr_end TEXT NOT NULL,
  wkst INTEGER NOT NULL CHECK (wkst BETWEEN 0 AND 6),  -- frozen at creation, like WKST
  week_anchor TEXT NOT NULL,  -- weekStart(instr_start, wkst)
  rotation_weeks INTEGER NOT NULL DEFAULT 2 CHECK (rotation_weeks BETWEEN 1 AND 4),
  week1_slot INTEGER NOT NULL DEFAULT 1,  -- 1 = week 1 is odd (فرد)
  week_counting TEXT NOT NULL DEFAULT 'calendar' CHECK (week_counting IN ('calendar','skip_breaks')),
  notes TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  CHECK (start_date <= instr_start AND instr_start <= instr_end AND instr_end <= end_date),
  CHECK (week1_slot BETWEEN 1 AND rotation_weeks)) STRICT;
CREATE TABLE term_periods (id INTEGER PRIMARY KEY,
  term_id INTEGER NOT NULL REFERENCES terms(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('registration','add_drop','withdrawal','midterms','reading','finals','grading','break','other')),
  title TEXT NOT NULL DEFAULT '', start_date TEXT NOT NULL, end_date TEXT NOT NULL,
  suppresses_classes INTEGER NOT NULL DEFAULT 0 CHECK (suppresses_classes IN (0,1)),  -- UI default 1 for break/reading/finals
  deadline_id INTEGER REFERENCES deadlines(id) ON DELETE SET NULL, CHECK (end_date >= start_date)) STRICT;
CREATE TABLE day_overrides (id INTEGER PRIMARY KEY, date TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('holiday','closure','follows')),
  follows_weekday INTEGER CHECK (follows_weekday BETWEEN 0 AND 6),  -- "follows the Monday timetable"
  term_id INTEGER REFERENCES terms(id) ON DELETE CASCADE,  -- NULL = everywhere
  title TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL DEFAULT 'manual' CHECK (source IN ('manual','solar','csv','ics')), ext_uid TEXT,
  CHECK ((kind = 'follows') = (follows_weekday IS NOT NULL))) STRICT;
CREATE TABLE courses (id INTEGER PRIMARY KEY,
  term_id INTEGER NOT NULL REFERENCES terms(id) ON DELETE CASCADE,
  code TEXT NOT NULL DEFAULT '', title TEXT NOT NULL CHECK (length(trim(title)) > 0),
  instructor TEXT NOT NULL DEFAULT '', credits REAL NOT NULL DEFAULT 3 CHECK (credits >= 0),
  category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL,  -- color via category
  final_grade REAL, notes TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, updated_at TEXT NOT NULL) STRICT;
CREATE TABLE class_meetings (id INTEGER PRIMARY KEY,
  course_id INTEGER NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  type TEXT NOT NULL DEFAULT 'lecture' CHECK (type IN ('lecture','lab','ta','tutorial','other')),
  weekday INTEGER NOT NULL CHECK (weekday BETWEEN 0 AND 6),
  start_min INTEGER NOT NULL CHECK (start_min BETWEEN 0 AND 1439), end_min INTEGER NOT NULL CHECK (end_min BETWEEN 1 AND 1440),
  room TEXT NOT NULL DEFAULT '', instructor TEXT NOT NULL DEFAULT '',
  rotation_slot INTEGER CHECK (rotation_slot IS NULL OR rotation_slot >= 1),  -- NULL = every week; 2-week: 1 odd, 2 even
  valid_from TEXT, valid_to TEXT, CHECK (end_min > start_min)) STRICT;
CREATE TABLE meeting_exceptions (id INTEGER PRIMARY KEY,
  meeting_id INTEGER NOT NULL REFERENCES class_meetings(id) ON DELETE CASCADE,
  orig_date TEXT,  -- NULL only for 'extra' (make-up)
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
  block_id INTEGER REFERENCES blocks(id) ON DELETE SET NULL,  -- locked exam block
  notes TEXT NOT NULL DEFAULT '') STRICT;
ALTER TABLE deadlines ADD COLUMN course_id INTEGER REFERENCES courses(id) ON DELETE SET NULL;
CREATE INDEX idx_day_overrides_date ON day_overrides(date);
CREATE INDEX idx_meetings_course ON class_meetings(course_id);
CREATE INDEX idx_term_periods ON term_periods(term_id, start_date);
```

### 8.3 Class generation (`domain/academic.js`, pure)

```
weekIndex(t, d) = floor((d − t.week_anchor)/7) + 1
    − (skip_breaks ? whole weeks [s, s+6] before d's week lying entirely in suppressing periods : 0)
slot(t, d)      = ((weekIndex(t, d) − 1 + t.week1_slot − 1) mod t.rotation_weeks) + 1
noClasses(t, d) = d ∉ [instr_start, instr_end] ∨ d in a period with suppresses_classes = 1
                ∨ a holiday/closure override on d with term_id ∈ {NULL, t.id}
effWeekday(t,d) = follows override on d ? follows_weekday : dow(d)
sessions(t, meetings, exceptions, a, b):
  for d in [max(a, instr_start), min(b, instr_end)] with not noClasses(t, d):     // ≤ ~120 days: a day loop is fine
    for m with m.weekday = effWeekday(t, d), m.rotation_slot ∈ {NULL, slot(t, d)}, d within m.valid_from..valid_to:
      x = exception(m.id, d); if x.kind = 'cancel': continue
      emit { key: m<id>:<d>, date: x.new_date ?? d, start: x.new_start ?? m.start_min, end: x.new_end ?? m.end_min,
             room, status: x.status ?? 'planned', locked: true, source: 'class' }
      (emit only if its final date is in [a, b])
  + 'edit' exceptions moved into [a, b] from an original date outside it (as v1 moved overrides), if that original
    session is still generated, + every 'extra' exception dated in [a, b] (a make-up; holidays do not suppress it)
```
A "follows" day drops that date's own timetable and runs the named weekday's (MIT-style "Tuesday follows Monday"), also on a normally free day. Weeks count by calendar by default; whether Nowruz weeks count is configurable because universities differ. Sessions join the displayed occurrence set everywhere: grid (code, room, type badge), stats, free time and slack (busy), swaps (locked). Tapping a session: Cancel session · Move/change room · Attended/Skipped · Note (writes an exception). **"University closed"** (day header ⋯, also a range) adds `closure` overrides in one group; Undo restores the classes.

Display: week header badge "Week 7 · odd (فرد)"; days outside instruction shaded; term periods as bands in the all-day lane (Add/drop, Finals, Nowruz break); holiday titles in the lane; a "Break" band between terms in week and month views.

**Assessments become deadlines:** saving one with a date upserts its deadline (exam for quiz/midterm/final, else homework/project; `course_id` set). Exams with a time and `duration_min` also get a **locked** one-off block in the course category. Deleting asks whether to remove both.

### 8.4 Jalali dates, week start, weekend (`core/jalali.js`)

- **Display:** `Intl.DateTimeFormat('fa-IR-u-ca-persian')` (Persian digits) or `'en-u-ca-persian-nu-latn'` (Latin digits, setting `digits`); `toJalali` reads `formatToParts`. `calendar_display` `gregorian` · `jalali` · `both` (default `both`: Gregorian primary, Jalali secondary). In `jalali` mode the month view spans the Jalali month.
- **Input:** port jalaali-js's Borkowski algorithm (about 40 lines: the `breaks` table, `jalCal(jy) → {leap, gy, march}`, then March `march` of `gy` + `(jm−1)·31 − floor(jm/7)·(jm−7) + jd − 1` days). Months 1 to 6 have 31 days, 7 to 11 have 30, Esfand 29 or 30. Credit jalaali-js (MIT) in a comment. Inputs accept `1405/06/28`, `1405-06-28`, Persian digits, and show the Gregorian date live.
- **Tests:** 1405-06-28 → 2026-09-19 · 1405-10-15 → 2027-01-05 · 1405-11-24 → 2027-02-13 · 1405-12-29 → 2027-03-20 · 1406-01-01 → 2027-03-21 · 1403-12-30 → 2025-03-20 (leap) · 1395-01-23 → 2016-04-11; round trip for every day of 1390..1420 against Intl.
- **Week:** `week_start` exists (6 = Saturday; the wizard offers it). New `weekend_days` (default `[5]`, Friday; toggle adds Thursday) shades the grid; `work_days` (default Sat to Wed) drives "workday".

### 8.5 Holidays: imported or typed, lunar ones never computed

- **Solar holidays** are fixed in the Jalali calendar, so the wizard **suggests** them for the term (checkboxes, `source='solar'`): 1 to 4 Farvardin, 12 and 13 Farvardin, 14 and 15 Khordad, 22 Bahman, 29 Esfand. Nothing is added without my confirmation.
- **Lunar holidays** shift about 11 days a year and depend on moon sighting (ICU's `islamic-umalqura` can be a day off), so the app never computes them: paste CSV `date,title` (Jalali or Gregorian, detected by year), add manually, ICS import (P2), ad hoc closures. The wizard says this in one sentence.

### 8.6 Semester wizard and editing

⋯ → **Semester** (full-screen on phone). Skippable steps, saved as one `generate` group: (1) **year and term**, label prefilled from the Jalali year, dates in Jalali or Gregorian; (2) **classes and weeks**: instruction range, "Week 1 = 28 Shahrivar to 3 Mehr", rotation none / odd-even / 3 / 4, "week 1 is odd" toggle (the convention is not standardized), calendar vs skip-breaks counting, offer Saturday week start; (3) **periods**, with "creates deadline" checked for add/drop end and withdrawal; (4) **holidays**: solar suggestions, CSV paste, manual, "follows" days; (5) **courses and meetings** (code, title, instructor, credits, category matched by name or created, meetings with weekday, time, room, type, every/odd/even), or CSV `code,title,type,weekday,start,end,room,instructor,parity`; (6) optional **assessments**; (7) **review**: week 1 and a holiday week previewed, counts ("212 sessions, 14 suppressed, 3 deadlines"), Create. The Semester view edits all of this later; sessions are virtual, so changes just re-render.

### 8.7 Grades (P2)

`grade_scale` default `{max: 20, pass: 10}` (Iran's 0 to 20). For course `c`, graded set `G`, all assessments `A`:
- current grade `g = max · Σ_G wᵢsᵢ/mᵢ / Σ_G wᵢ` (n/a when `G` is empty); secured `σ = Σ_G wᵢsᵢ/mᵢ` (warn if `Σ_A wᵢ ≠ 100`);
- needed average on the rest for target `t`: `need = max · (t/max · Σ_A wᵢ − σ) / Σ_{A∖G} wᵢ`, "not reachable" if `> max`, "secured" if `≤ 0`;
- term GPA `= Σ credits·grade / Σ credits` over courses with a grade.

### 8.8 ATU 1405-1406 fixture (`tests/fixtures/atu-1405.js`, public data)

Semester 1: registration 1405-06-21..25 (2026-09-12..16); classes start 1405-06-28 (Sat 2026-09-19); add/drop 1405-07-11..15 (2026-10-03..07); emergency withdrawal **and** last day of classes 1405-10-15 (2027-01-05); finals 1405-10-26..11-10 (2027-01-16..30). Semester 2: registration 1405-11-17..21 (2027-02-06..10); start 1405-11-24 (Sat 2027-02-13); add/drop 1405-12-08..13 (2027-02-27..03-04); withdrawal and end 1406-03-26 (2027-06-16); finals 1406-04-05..16 (2027-06-26..07-07). Nowruz 1406-01-01 = 2027-03-21. The fixture's Nowruz **break** 2027-03-20..04-02 is an assumption (ATU's page does not list it); comment that.

Tests (`wkst = 6`): a Saturday course starts 2026-09-19; 2026-09-26 is week 2, even; the withdrawal deadline and last class share 2027-01-05; no session in 2027-03-20..04-02; Sat 2027-04-03 is **week 8** (calendar) and **week 6** (skip-breaks); a synthetic "2027-02-16 follows Monday" runs Monday's meetings only; a cancel exception survives changing `instr_end`; moving `instr_start` past it makes it an orphan.

## 9. Swapping timeboxes (P1 core; 9.6 scoring and 9.8 P2)

New design (section 1, fact 6). Pure planners in `domain/swap.js` produce a **Plan**, the UI previews it, the repo commits it as one transaction and one group, and a toast lists what moved.

```
planSwap(A, B, mode, ctx) · planTaskSwap(blockA, blockB) · planBump(X, ctx) · planShift(date, fromMin, N, kind, ctx)
freeSlots(len, from, horizonDays, ctx, k) · suggestPartners(A, ctx, k)
Plan = { ok, errors[], warnings[], moves: [{key, from:{date,start,end}, to:{...}, sideEffect}], spill: [key] }
```
`ctx` = displayed occurrences of the affected days (blocks, recurring, class sessions, with `locked`), `now`, planning windows, settings.

### 9.1 What can swap (validation)

- **Locked never moves:** `blocks.locked`, `recurrence_rules.locked` (all its occurrences), class sessions and exam blocks (always). Never swapped, bumped, shifted or suggested. A manual drag of a locked block asks "Locked (class). Move anyway?" (a class move writes an exception).
- Only `planned` blocks starting at or after `now`. Past or missed blocks use triage (free slot / inbox / skip), not swap.
- Refuse if a moved block would overlap a locked block, cross midnight, or leave `[0, 1440]`. Warn (not refuse) on overlap with unlocked blocks, leaving visible hours, landing after a linked deadline, or a shrink. Intervals are half-open (touching is fine).

### 9.2 Swap modes (unequal lengths)

`A = [a₀, a₁)` on `dA`, `B = [b₀, b₁)` on `dB`, lengths `L_A`, `L_B`.
- **Neighbors** (automatic: same day, nothing between them, A first, gap `g = b₀ − a₁`): `B → [a₀, a₀ + L_B)`, `A → [a₀ + L_B + g, b₁)`. Since `L_B + g + L_A = b₁ − a₀`, the pair fills exactly its old span and the gap is kept.
- **Anchor** (default otherwise): each takes the other's start, keeps its length: `A → (dB, b₀, b₀ + L_A)`, `B → (dA, a₀, a₀ + L_B)`. No activity gains or loses time.
- **Exact slots:** each takes the other's interval; durations change ("Gym shrinks to 60 min"), logged as time debt (9.8).
- **Anchor + push:** anchor, then the longer block pushes followers with **absorb** (9.4); what cannot fit spills.
`swap_mode = auto`: neighbors if applicable, else anchor if it adds no overlap, else a chooser showing the three previews.

Invariants: neighbors, anchor and exact are involutions (applying twice restores); anchor and neighbors keep every duration; exact keeps the multiset of intervals; a same-day swap keeps the day's planned total; a cross-day anchor swap changes each day's total by exactly `±(L_B − L_A)`; no mode moves a locked block.

### 9.3 Recurring occurrences

- Scope when a side is recurring: **Only this time** (default) / **Every week from now**. No "All" (it would rewrite history).
- **Only this time:** each recurring side gets an override (upsert, never stacked); a one-off side moves. Every row the swap writes gets `swap_group = <group id>`, so the **two override rows share it**; Undo removes both.
- **Every week from now:** only if both are WEEKLY rules with equal INTERVAL and one BYDAY each, and the occurrences are in the same period (`|dA − dB| < 7·INTERVAL`); otherwise disabled with the reason. Split A at `dA` and B at `dB` (6.6); A' gets B's BYDAY and start with A's length, `dtstart = snapDtstart(A', dB)`; B' symmetric. Past occurrences keep history. One group.

### 9.4 Bump, shift, task swap

**Bump ("life happened"):** when a new or moved block `X` overlaps unlocked planned blocks, `on_overlap` decides: `ask` (default chooser: *Keep overlap* · *Bump others* · *Cancel*), `overlap` (v1), `bump`; Shift-drop forces bump. Displaced blocks, by start, each go to the first free slot of their length on the same day at or after `X.end` (busy includes `X` and blocks already placed); if none, `bump_overflow`: `inbox` (default: becomes an inbox task keeping title, category, goal, deadline and estimate; a recurring occurrence gets a tombstone; a block made from a task returns that task to `open`) or `next_days` (within 7 days, else inbox). `moved_count += 1`, changes marked `side_effect`, `reason='life_happened'`. Invariant: `X` then overlaps no unlocked block, placed blocks overlap nothing, placed + inbox = displaced.

**Shift the rest of the day** ("Running late", `l`; phone: day header ⋯): `N` minutes (±5/15/30/60, custom) from a start time (default now).
- **fixed:** every unlocked planned block from the start time moves exactly `N`.
- **absorb** (default; also used by anchor + push): blocks `1..n` by start, `shift₁ = N`, `shiftᵢ = max(0, shiftᵢ₋₁ − max(0, gapᵢ))`, `gapᵢ = sᵢ − eᵢ₋₁`. *Lemma:* shifts are non-increasing and ≤ N, order and durations are kept, and no new overlap appears, because each block moves just enough to clear its predecessor; gaps absorb the push, so it stops on its own. Existing overlaps are kept, not resolved.
- A **locked block is a wall**: a block that would hit it or pass the day end spills (next free slot after the wall, else `bump_overflow`); blocks after the wall stay. Negative `N` never moves a block before the start time or into its predecessor.

**Task swap:** `planTaskSwap` exchanges two blocks' `task_id`s (and titles/categories only where a block's title equals its task's title); times stay. Dropping an inbox task on a block's task label (desktop) or *Change task…* (phone) replaces it; the old task returns to the inbox.

### 9.5 Gestures and keys

| Action | Mouse | Keyboard (block selected) | Touch |
|---|---|---|---|
| Swap | **Alt-drag** onto a block; hint "Swap" (green) / "Swap + push 2" (amber) / "Locked" (forbidden) | `Shift+S` swap mode: arrows move over candidates (↑↓ same day, ←→ same time on neighbor days), Enter, Esc | Tap block → action sheet → **Swap…** → banner "Tap a block to swap with OS study" + Cancel; badges green (fits) / amber (push) / grey (locked); tap target → preview sheet with mode chips; header swipe changes day (cross-day) |
| Adjacent swap | | `[` / `]` previous / next block | Preview sheet "previous / next block" |
| Bump | Shift-drop or overlap chooser | `b` | Overlap chooser after a long-press move |
| Shift rest of day | Day header ⋯ | `l` | Day header ⋯ |
| Lock/unlock | Dialog, context menu | | Action sheet |
| Undo / redo | Toast | `Ctrl/Cmd+Z`, `Ctrl/Cmd+Shift+Z`, `Ctrl+Y` | Toast, ⋯ → Changes |

v2 uses long-press for move-drag on touch, so Swap… lives in the tap action sheet. Some Linux window managers grab Alt-drag; `Shift+S` and the context menu cover that. v1/v2 use `s` (Stats) and `Alt+arrows` (move/resize), so they are not reused; read `shortcuts.js` and report any other collision.

### 9.6 Suggestions

- **Free slots (P1):** first 3 intervals ≥ L in planning windows from `now`, up to 14 days ahead. Shown in the swap sheet ("Or move to: Today 16:00 · Tomorrow 09:00"), used by bump, spill and plan-backwards.
- **Partners:** P1 ranks unlocked planned future blocks this week by equal length, then same day, then nearest. P2 score (lower is better): `w₁·|L_A − L_B|/30 + w₂·ripple + w₃·priorityPenalty + w₄·daysApart + 100·deadlineViolation − w₆·sameCategory`, weights `w₁ = 1, w₂ = 2, w₃ = 1, w₄ = 0.5, w₆ = 0.5` in one constant; top 3 with previews; never one that lands a block after its deadline.

### 9.7 Feedback

- **Preview** when a plan moves more than the two blocks I touched or has warnings: "OS study 09:00 → 14:00 · Gym 14:00 → 09:00 · Reading 10:00 → 10:30 (pushed)". A clean two-block swap commits directly (the drag hint was the preview).
- **Toast** (10 s): "Swapped OS study and Gym · 2 blocks pushed 30 min" with **Undo** and, if there were side effects, **Undo pushes only**; Details opens Changes.
- `moved_count ≥ 3` shows a "moved 3×" badge (Structured's threshold).

### 9.8 Weekly review: displacements and time debt (P2)

New step in the v2 weekly review, computed purely from the change log: counts of swaps, bumps, shifts; blocks moved ≥ 3 times; most-displaced category. **Borrowed time:** `borrowed(c, W) = Σ` over groups with reason ∈ {life_happened, swap, shift} of `max(0, planned_c,W(before) − planned_c,W(after))`, with `planned_c,W` = minutes of non-cancelled, non-skipped blocks of category `c` dated in week `W`, read from the changes' before/after rows; `repaid(c)` = minutes created in `repay` groups; balance = `max(0, Σ borrowed − repaid)` over 4 weeks, shown as "Study: 90 min to pay back" with **Pay back** → free slots with the category prefilled. Same-week swaps net to zero; exact-slot shrinks and bumps to the inbox count. Setting `time_debt_enabled` (on). It is an experiment; no surveyed app does it.

## 10. Projects (P1; 10.7 templates P2)

### 10.1 Model and how it differs from goals and deadlines

A **project** is a finite piece of work with a finish line and many parts: a course project, a contest prep, a paper, an app, a visa application, moving house. The three concepts stay separate, and each has one job:

| Concept | Answers | Ends when | Example |
|---|---|---|---|
| Goal (v2) | "Why, and how much?" (a metric over a period) | its period ends | "20 h of Algorithms this month" |
| Deadline (7) | "By when, exactly?" (one instant) | the instant passes or it is resolved | "Paper due 2027-05-15 23:59 AoE" |
| **Project (10)** | "What is the whole thing and how far along is it?" | I mark it done or dropped | "ICPC regional prep" |

A project **owns** tasks, blocks, recurring rules and deadlines (its **milestones**), and may point at one goal and one course. It never stores its own due instant: its **finish deadline** is a normal deadline with `project_id` set and `kind = 'milestone'` flagged as final, so countdowns, reminders, slack, extensions and ICS export (section 7) work for projects with zero new code.

Statuses: `idea` (parked, hidden from the calendar filter), `planned`, `active`, `on_hold`, `done`, `dropped`. Only `planned` and `active` count as **open**. `done` and `dropped` stamp `status_at`; reopening clears it.

### 10.2 Schema: migration v8

```sql
CREATE TABLE projects (
  id INTEGER PRIMARY KEY,
  title TEXT NOT NULL CHECK (length(trim(title)) > 0),
  slug TEXT NOT NULL UNIQUE,                       -- quick-add +slug
  description TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('idea','planned','active','on_hold','done','dropped')),
  status_at TEXT,
  priority INTEGER NOT NULL DEFAULT 2 CHECK (priority BETWEEN 1 AND 4),
  start_date TEXT,                                 -- YYYY-MM-DD, optional
  effort_min INTEGER CHECK (effort_min IS NULL OR effort_min > 0),  -- whole-project estimate, optional
  color TEXT CHECK (color IS NULL OR color GLOB '#[0-9A-Fa-f][0-9A-Fa-f][0-9A-Fa-f][0-9A-Fa-f][0-9A-Fa-f][0-9A-Fa-f]'),
  category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL,
  goal_id INTEGER REFERENCES goals(id) ON DELETE SET NULL,
  course_id INTEGER REFERENCES courses(id) ON DELETE SET NULL,   -- v7
  url TEXT NOT NULL DEFAULT '',                    -- repo, Drive folder, contest page
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL
) STRICT;
ALTER TABLE tasks            ADD COLUMN project_id INTEGER REFERENCES projects(id) ON DELETE SET NULL;
ALTER TABLE blocks           ADD COLUMN project_id INTEGER REFERENCES projects(id) ON DELETE SET NULL;
ALTER TABLE recurrence_rules ADD COLUMN project_id INTEGER REFERENCES projects(id) ON DELETE SET NULL;
ALTER TABLE deadlines        ADD COLUMN project_id INTEGER REFERENCES projects(id) ON DELETE SET NULL;
ALTER TABLE deadlines        ADD COLUMN is_final INTEGER NOT NULL DEFAULT 0 CHECK (is_final IN (0,1));
ALTER TABLE tasks            ADD COLUMN milestone_id INTEGER REFERENCES deadlines(id) ON DELETE SET NULL;
CREATE UNIQUE INDEX idx_deadlines_final ON deadlines(project_id) WHERE is_final = 1;  -- at most one finish line
CREATE INDEX idx_tasks_project  ON tasks(project_id);
CREATE INDEX idx_blocks_project ON blocks(project_id);
CREATE INDEX idx_deadlines_project ON deadlines(project_id);
```

Notes: `ADD COLUMN ... REFERENCES` is legal with a NULL default (same as v3). `is_final = 1` requires `project_id` (enforce in `repo.js`; SQLite cannot add that CHECK by `ALTER`). `tasks.milestone_id` groups a task under a milestone; the repo rejects a milestone whose `project_id` differs from the task's. Add `projects` to the logged tables in 5.2 and the new columns to `BLOCK_COLS`, `TASK_COLS`, `RULE_COLS`, `DEADLINE_COLS`. Recurring occurrences carry the rule's `project_id`; "only this" overrides and "this and following" splits copy it, exactly like `goal_id`. If the real code puts courses in a later migration, renumber and keep `course_id` nullable.

**Membership (one rule, used everywhere):** an occurrence `o` belongs to project `p` iff `o.project_id = p`, or `o.project_id IS NULL` and its task's `project_id = p`, or both are NULL and its deadline's `project_id = p`. Own value beats inherited value, so nothing belongs to two projects (same precedence argument as v2 7.3). Call the set `M(p)`.

### 10.3 Progress math (`domain/projects.js`, pure, tested)

Let `T(p)` be the non-archived tasks of `p`, `D(p)` its milestones (deadlines with `project_id = p`, not cancelled), and `M(p)` as above.
- **Task progress** `π_T = |{t ∈ T : done}| / |T|`; if every open and done task has `estimate_min`, weight by estimate instead: `π_T = Σ_done est / Σ_all est`. Empty → "—".
- **Milestone progress** `π_D = |{d ∈ D : status ∈ {submitted, done}}| / |D|`.
- **Time spent** `S(p) = Σ len(o)` over `o ∈ M(p)` with status done (minutes).
- **Effort progress** (only when `effort_min = E` is set): `π_E = min(1, S / E)`.
- **Shown progress** = `π_T` if `T` is non-empty, else `π_D`, else `π_E`, else "—". The card shows the other available ratios as small text, so a project with 9/10 tasks done but 2 of 6 milestones is not hidden behind one number.

*Claim:* `0 ≤ π ≤ 1` for every ratio. *Proof:* each is a count or sum over a subset divided by the same count or sum over the superset (done ⊆ all; resolved ⊆ milestones), with non-negative terms, and `π_E` is clamped. ∎

**Forecast (finish date by pace).** `R = max(0, E − S)` when `E` is set, otherwise `R = Σ est` of open tasks (tasks with no estimate count `default_block_min`). Pace `v` = done minutes in `M(p)` per day over the last 28 days, `v = S₂₈ / 28`. If `v = 0`, show "no recent work". Else `ETA = today + ⌈R / v⌉` days. Compare with the final milestone's date `F`: `ETA ≤ F` → **on pace**, else **behind by `ETA − F` days**.
*Justification:* if the next days look like the last 28, cumulative work after `n` days is `n·v`, which first reaches `R` at `n = ⌈R/v⌉`. It is a linear extrapolation, labeled "at your recent pace", not a promise; slack (7.5) remains the authoritative risk check because it looks at the real free time, while the forecast looks at my real habits. Showing both catches both failure modes: free time exists but I don't use it (forecast late, slack fine), and I work steadily but the calendar is full (forecast fine, slack negative).

**Project slack:** run 7.5 on the final milestone with `W(D)` replaced by `M(p)` and `E` by `R + S` (so `done = S`). Milestones also get their own 7.5 slack from their linked work.

**Stalled:** an `active` project with no done block in `M(p)` for `project_stall_days` (14) days, and no planned block in the next 7 days, gets a "stalled" chip and appears in the weekly review.

Invariants to test: membership precedence (own beats task beats deadline); a block linked to project A whose task is in B counts only for A; recurring occurrences count for the rule's project; `π` bounds; adding a done block never lowers `S` or raises `R`; forecast "no recent work" when `S₂₈ = 0`; at most one final milestone per project (index rejects a second).

### 10.4 Project UI

- **Projects view** (phone: the Goals tab becomes **Goals · Projects** segments, since the v2 bottom nav is full; desktop: toolbar button and `Shift+P`, after checking the shortcut map from step 0 since `g` is Goals and `p` may be taken): cards grouped by status (Active, Planned, On hold, Ideas; Done and Dropped collapsed). Each card: color stripe, title, shown progress bar with the secondary ratios, next milestone with its live countdown (7.3), forecast chip (on pace / behind N days / no recent work), stalled chip, hours this week. Sort: priority, then nearest milestone.
- **Project page:** header (title, status menu, color, course, goal, link, edit), **milestone timeline** (horizontal on desktop, vertical list on phone; each dot is a deadline with tier color, today marker), **tasks grouped by milestone** (plus "No milestone"), drag a task between groups or onto the calendar (creates a block with `project_id` and `task_id`, v1 rule), **schedule section** (next 7 days of `M(p)` blocks, Plan backwards for the final milestone, 7.6), **time** (done minutes per week for the last 8 weeks as a small bar row, built with the dataviz rules), notes and links.
- **Calendar:** blocks of a project show a 3 px left stripe in the project color (category color stays the fill). The filter menu gets "Project: …" to dim everything else. The deadlines panel (7.9) can group by project.
- **Dialogs:** project picker (searchable, open projects first) in the block, task, rule and deadline dialogs. Picking a project prefills its category if the item has none.
- **Quick-add token:** `+name` links a project (unique slug prefix among non-done projects; none or several → error listing matches, like `#cat` and `>goal`). Examples for `tests.html`: `Write intro +paper @tom 9-11` → block in "paper"; `Fix parser +compiler ~2h` → task in project; `Report draft {fri 23:59} +compiler` → milestone of "compiler". `+` followed by a digit is not a token (`C+ +1` stays text).
- **Semester link:** an assessment of kind `project` (8.2) offers "Create a project for this" which makes the project (course set) and turns the assessment's deadline into its final milestone. Turned off by default for other kinds.
- **Swapping and time debt (9):** project blocks are unlocked like any block; the time-debt ledger (9.8) can also be grouped by project.
- **Done flow:** marking a project done asks to mark open tasks done or move them to the inbox, and resolves open milestones as done or cancelled. One change group, one Undo.

### 10.5 Weekly review addition (P1)

New step after goals: open projects with this week's minutes, progress delta since last week (from the change log), forecast, and the stalled list with **Schedule** (free-slot finder, 9.6) and **Put on hold** buttons.

### 10.6 Archive and delete

Deleting a project asks: keep its tasks and blocks (set `project_id` NULL, the default) or delete them too. Both paths go through the logged helpers (5.2), never through `ON DELETE SET NULL`, so one Undo restores everything.

### 10.7 Templates (P2)

"Save as template" stores the project's milestones as offsets relative to the final milestone (for example abstract `−7 d`, paper `0`, camera-ready `+30 d`) and its tasks with estimates and milestone membership, as JSON in settings key `project_templates`. "New from template" asks only for the title and the final date and time zone, then creates everything in one group. Ship three built-ins: **Course project** (proposal, progress report, final report, presentation), **Contest prep** (registration, practice rounds, contest day), **Paper submission** (abstract, paper, camera-ready, all in AoE).

## 11. Mobile and touch equivalents

Besides 9.5: the Deadlines tab is an Inbox segment plus a Today card, and a tapped marker opens a sheet; the repeat dialog, scope prompts, plan-backwards proposals (a checklist with "Show on calendar"), class sessions, the semester wizard (full-screen stepper, textarea for CSV) and the project dialog are bottom sheets; the project page's milestone timeline is a vertical list; Jalali dates have a year / month-name / day wheel picker. Targets ≥ 44 px, no horizontal scroll at 360 px, inputs ≥ 16 px (v2 8.1).

## 12. Settings (new keys, validated on load like v1)

| key | default | allowed |
|---|---|---|
| `default_deadline_tz` | `"Asia/Tehran"` | valid IANA zone |
| `calendar_display` / `digits` | `"both"` / `"latn"` | `gregorian`, `jalali`, `both` / `latn`, `arabext` |
| `weekend_days` / `work_days` | `[5]` / `[6,0,1,2,3]` | subsets of 0..6 (work non-empty) |
| `plan_window_start` / `_end` | visible hours | minutes, start < end |
| `hard_buffer_pct` / `risk_k` | `20` / `0.5` | 0..100 / 0..2 |
| `plan_chunk_min` / `_max` / `plan_strategy` | `30` / `120` / `"spread"` | multiples of `slot_min` / `spread`, `asap` |
| `reminder_defaults` / `reminder_hour` | per kind (7.8) / `9` | `{kind: [min]}` / 0..23 |
| `on_overlap` / `bump_overflow` | `"ask"` / `"inbox"` | `ask`, `overlap`, `bump` / `inbox`, `next_days` |
| `swap_mode` | `"auto"` | `auto`, `anchor`, `exact`, `push` |
| `project_stall_days` / `project_templates` | `14` / built-ins (10.7) | 1..90 / JSON array |
| `grade_scale` / `time_debt_enabled` | `{"max":20,"pass":10}` / `true` | max > 0 / boolean |

## 13. Guide updates

Bump `GUIDE_VERSION`; "What's new" names the four features. New sections in `guide-content.js`: **Deadlines** (date vs deadline, zones and AoE, hard/soft, at-risk in one sentence, reminders need the app open or an ICS export), **Semester** (wizard, odd/even weeks, why lunar holidays are imported), **Repeat** (presets, custom, scopes, tap-to-try `every` examples), **Swap and bump** (gestures or keys by device, locked blocks, Undo pushes only), **Projects** (project vs goal vs deadline in the 10.1 table, milestones, `+name`, forecast vs slack in one sentence each). Empty states: Deadlines "Nothing due. Try *HW3 {sun 23:59} ~4h*"; Semester "Set up your semester in 2 minutes".

## 14. Tests

**`tests/tests.html` (pure, all green):** every table, worked example, invariant and claim in sections 5 to 9 is a test, specifically: `rrule.js` (6.5, generated goldens, window property, validation, `toText`), `recurrence.js` (lossless v1 test, split invariant, orphans, exclusions, COUNT not extended), `taskrepeat.js`, `nlrepeat.js` + `quickadd.js` (6.10; all old examples unchanged), `tz.js` (Tehran 2027-01-05 23:59 → 20:29 UTC; AoE 2027-05-15 23:59 → 2027-05-16 11:59 UTC; Los Angeles 2027-03-14 02:30 gap → 10:30 UTC; 2027-11-07 01:30 ambiguous → 08:30 UTC; invalid zone), `deadlines.js` (7.3 to 7.8), `academic.js` (8.3, 8.7, 8.8), `jalali.js` (8.4), `swap.js` (9.1 to 9.4, 9.8), `projects.js` (10.3: membership precedence, ratio bounds, forecast, stalled, one final milestone), `changelog.js` (5.2: each op, conflict refusal, pushes only, redo of undo).

**`tools/e2e/` (extend the CDP suites, no new dependencies):** `test_recurrence.py` (presets, last-Friday rule, scopes, pause) · `test_deadlines.py` (AoE times, ticking only when visible, markers, plan-backwards accept, extend, ICS content) · `test_semester.py` (ATU wizard, Nowruz without classes, University closed + Undo) · `test_swap.py` (Alt-drag, neighbors, bump to inbox, absorb shift, recurring one-time swap = two overrides sharing `swap_group`, one Undo restores all, touch swap at 390×844) · `test_projects.py` (create from quick-add, milestone countdown on the card, progress after marking tasks done, forecast chip, delete project keeping tasks + one Undo restores, Goals · Projects segments on phone). Rerun **all v1 and v2 suites**; add the new ones to `run_all.py`.

## 15. Build order and commits

Conventional commits; relevant tests before each commit; **no push without my OK.**

| Step | Work | Commit |
|---|---|---|
| 0 | Read the code. Report current max migration, which v2 parts exist, repo write paths, undo code, shortcut map, `dates.js` helpers. Green baseline of all tests. Copy my DB to `/tmp`. **Report before continuing**; if v2 sync/PWA is missing, stop and ask. | (none) |
| 1 | Runner `fkOff`, newer-schema guard, backup (5.1). | `feat(db): safer migrations and pre-migration backup` |
| 2 | v4, row helpers, `changelog.js`, `undo.js`, `history.js`; old delete-undo moved onto it. | `feat(db): change log with multi-step undo and redo` |
| 3 | `tz.js` + tests, stale tzdata check. | `feat(core): time zone instants` |
| 4 | `rrule.js` + goldens (ask before installing dateutil). | `feat(recurrence): RRULE engine with golden tests` |
| 5 | v5 + lossless test on my DB copy, `recurrence.js`, scopes and split, repeat dialog, core `every`. | `feat(recurrence): custom repeat for blocks` |
| 6 | v6, deadlines core, panel, dialog, lane, markers, static countdown. | `feat(deadlines): deadlines panel and calendar markers` |
| P0 | **Done:** report, phone test steps, **ask before pushing.** | |
| 7 | Live countdowns, alerts, digest, badge, ICS export. | `feat(deadlines): live countdowns, reminders and ICS export` |
| 8 | Slack, start-by, plan-backwards, recurring deadlines, extensions, templates, `{}` token. | `feat(deadlines): slack, plan backwards and recurring deadlines` |
| 9 | Task repeat, pauses, EXDATE/RDATE UI, holiday skip. | `feat(recurrence): repeating tasks and exceptions` |
| 10 | v7, `jalali.js`, `academic.js`, wizard, semester view, assessments, ATU fixture. | `feat(academic): semesters, courses and class sessions` |
| 11 | Swap modes, recurring swaps, bump, shift, task swap, locks, free slots, simple partners. | `feat(swap): swap, bump and shift timeboxes` |
| 12 | v8, `projects.js` + tests, Projects view and page, pickers, `+` token, stripe and filter, weekly review step, done and delete flows. | `feat(projects): projects with milestones, progress and forecast` |
| P1 | **Done:** report, **ask before pushing.** | |
| 13 | ICS import, grades and GPA. | `feat: ICS import and grades` |
| 14 | Time-debt review, scored partners, grammar extras, project templates. | `feat: time debt review, scored suggestions, grammar extras, project templates` |
| 15 | Guide, empty states, README, `sw.js` list + VERSION, screenshots, console clean, all green. | `docs: v3 readme and guide` |
| 16 | Summary of built / skipped / deviations, then **ask me before `git push`**. | |

## 16. README changes

- **Deadlines:** date vs deadline, zones and AoE, statuses, the at-risk rule in one sentence, plan-backwards, and **"Reminders fire only while Timebox is open; export to your phone calendar for alarms when it is closed"** with steps for iPhone and Android.
- **Semester:** wizard, odd/even weeks, holiday CSV format, why lunar holidays are imported yearly, "University closed".
- **Repeat:** dialog, scopes, `every` table, schedule vs after completion.
- **Projects:** the project / goal / deadline table, milestones are deadlines, progress rules, forecast vs slack, `+name`, templates.
- **Swapping:** gestures table, one line per mode, locked blocks, bump and shift, Undo pushes only, time debt.
- Shortcuts: `u`, `Shift+S`, `[`, `]`, `b`, `l`, redo.
- **Known limits (add):** no notifications while closed; ICS export is a snapshot (re-export after changes; some calendars duplicate on re-import); lunar holidays not computed; no Persian-calendar repeat rules; COUNT counts excluded dates; reminder state is per device, so two open devices may both alert.

## 17. Acceptance checklist (verify each, report pass/fail)

**Data safety**
- [ ] Pre-migration backup exists before v4 runs on my real file; v4 to v8 apply cleanly to a copy, then to the real file.
- [ ] Every v1 rule expands identically before and after v5 over 2026 to 2028; override counts match.
- [ ] An older cached app opening the migrated file goes read-only with the update banner.

**Custom repeat**
- [ ] All golden tests pass (WKST, day-31 skip, 5TU, Feb 29, COUNT includes dtstart, UNTIL inclusive, windowed jump).
- [ ] Presets match the start date; last Friday and last day work; summary and next-5 preview are right.
- [ ] Only this / this and following / all behave per 6.6; a no-change split changes nothing visible.
- [ ] Repeating tasks advance in both modes; pauses and holiday skip hide the right dates; the 6.10 phrases parse.

**Deadlines**
- [ ] An AoE deadline shows both times and counts down in d/h/m/s; ticking stops when hidden and is right on return.
- [ ] Deadlines show in the panel, the all-day lane, as day/week markers and month chips, tier-colored.
- [ ] Slack states match a hand computation; plan-backwards proposes non-overlapping blocks before the cutoff; accepting is one Undo.
- [ ] A recurring bill shows only overdue and next instances; extension history is kept.
- [ ] Reminders fire while open, the digest lists missed ones, the badge counts, and the exported ICS rings on my phone.

**Semester**
- [ ] ATU fixture: classes from 2026-09-19, none in finals, holidays or the Nowruz break; correct odd/even badge; withdrawal deadline on 2027-01-05.
- [ ] Editing term dates or holidays keeps my session edits; orphans are listed.
- [ ] Jalali display and input round-trip; Saturday week start; Friday shaded.

**Swapping**
- [ ] Alt-drag, `Shift+S`, `[`/`]` and touch swap mode all work; locked blocks never move; each mode gives the documented result.
- [ ] One-time swap of two recurring occurrences writes two overrides with one `swap_group`; permanent swap splits both rules; one Undo restores all.
- [ ] Bump never loses a block; absorb stops at gaps and locked blocks; the toast lists what moved; Undo pushes only works.
- [ ] Weekly review shows displacements and borrowed time (P2).

**Projects**
- [ ] Project, goal and deadline stay separate; the final milestone counts down, reminds and exports like any deadline.
- [ ] Membership precedence holds (own beats task beats deadline); recurring occurrences count for the rule's project.
- [ ] Progress, secondary ratios, forecast and stalled chips match a hand computation; slack and forecast can disagree and both show.
- [ ] `+name` links in quick-add; project stripe and calendar filter work; a course assessment can become a project.
- [ ] Done and delete flows are one Undo each; templates create the right offsets (P2).

**Regression**
- [ ] `tests/tests.html` and `python3 tools/e2e/run_all.py` all green (v1 + v2 + v3).
- [ ] Offline, installed, 360 px, light and dark all work; no new console errors; CSP unchanged.
- [ ] `git status` clean; nothing pushed without my OK.
