# Timebox: build prompt for Claude Code

> How to use: open a terminal in `/home/jsterling/time_management_app`, run `claude`, and say:
> **"Read PROMPT.md and build it. Follow it exactly."**

---

## 0. Role and ground rules

You are building **Timebox**, my personal timeboxing calendar. I am the only user.

- Work **only** inside `/home/jsterling/time_management_app`. Never write outside it.
- Ask me before anything destructive (deleting files, rewriting git history, overwriting a `.sqlite`).
- **Ask me before every `git push`.** Commit locally as you go (section 12).
- Be pragmatic. If a spec item here turns out to be wrong in practice, stop, tell me what failed and what you propose, then continue. Do not silently deviate.
- Build in priority order (P0, then P1, then P2) so the app is usable early even if time runs out.

**Honest budget:** P0 is about 1.5 hours of agent time. The full P0+P1+P2 scope is closer to 3 to 5 hours. Do not cut corners on P0 to rush P2.

## 1. Context

I'm a CS student juggling a SOC / network-security internship, hard courses (Algorithm Design, Operating Systems, Graph Theory, Bioinformatics), RL research (papers, open-source projects, experiments) and misc tasks. I need daily, weekly and monthly planning as calendar-style timeboxes. Simple, fast, beautiful, not overkill, easy to extend.

## 2. Hard constraints (do not deviate)

| # | Constraint |
|---|---|
| C1 | Plain `index.html` + `css/` + `js/`. Vanilla JS. **No framework, no npm, no bundler, no build step.** |
| C2 | Opens by double-click (`file://`) in **Chrome or Edge** on Windows and Ubuntu. |
| C3 | **No ES modules.** Chrome blocks `<script type="module">` from `file://` (origin `null`, CORS). Use classic `<script defer>` tags in a fixed order, sharing one global namespace `window.TB`. Each file is an IIFE that attaches to `TB`. |
| C4 | **No `fetch()` of local files** (also blocked on `file://`). Everything the app needs at runtime is a `<script>` tag or inline. |
| C5 | **Fully offline.** No CDN at runtime. Fonts: system stack, or vendor `.woff2` into `assets/fonts/` and reference via `@font-face` (CSS `url()` to local fonts works on `file://`). |
| C6 | Database: **SQLite in the browser via sql.js**, WASM embedded as base64 (section 5). |
| C7 | Persistence: **File System Access API** to a real `timebox.sqlite` file (section 6). |
| C8 | Repo: `https://github.com/MohsenNaderinejad/time-management-app` (**private**). Code only. `*.sqlite` is git-ignored. |
| C9 | All times are **local wall-clock**. Dates are `YYYY-MM-DD` strings built from local getters. **Never use `toISOString()` for a date** (it shifts to UTC and breaks days in UTC+3:30). |

## 3. File and folder structure

```
time_management_app/
├─ index.html                  # shell, script tags in load order, no inline app logic
├─ README.md
├─ PROMPT.md                   # this file (keep it)
├─ .gitignore                  # *.sqlite, *.sqlite-journal, .DS_Store, Thumbs.db
├─ assets/
│  ├─ logo.svg
│  ├─ favicon.svg
│  └─ fonts/                   # only if a vendored font is chosen
├─ css/
│  ├─ tokens.css               # design tokens (primitive → semantic → component)
│  ├─ base.css                 # reset, typography, focus rings, themes
│  ├─ layout.css               # app shell: topbar, sidebar, main
│  ├─ components.css           # buttons, inputs, dialogs, toasts, chips, menus
│  └─ calendar.css             # grid, blocks, now-line, month cells
├─ vendor/
│  ├─ sql-wasm.js              # sql.js loader (classic script, defines initSqlJs)
│  ├─ sql-wasm.wasm.b64.js     # window.SQL_WASM_B64 = "<base64>";
│  └─ VERSIONS.md              # sql.js version + sha256 of the .wasm
├─ tools/
│  └─ embed-wasm.sh            # one-time: wasm → base64 js (not part of runtime)
├─ js/
│  ├─ core/
│  │  ├─ ns.js                 # window.TB = {}; tiny assert
│  │  ├─ bus.js                # pub/sub: on, off, emit
│  │  ├─ dates.js              # local date math (pure)
│  │  └─ dom.js                # h(), qs(), escape, focus trap
│  ├─ db/
│  │  ├─ sqlite.js             # init sql.js from base64, open/new DB, PRAGMAs
│  │  ├─ schema.js             # migrations array + runner + seeds
│  │  ├─ repo.js               # all SQL lives here; CRUD per table
│  │  └─ storage.js            # FS Access, IndexedDB handle, autosave, conflict check, import/export, snapshots
│  ├─ domain/                  # pure functions, no DOM, no DB
│  │  ├─ recurrence.js         # expand rules into occurrences
│  │  ├─ layout.js             # overlap clustering + column assignment
│  │  ├─ quickadd.js           # parser
│  │  └─ stats.js              # weekly aggregates, free time
│  ├─ ui/
│  │  ├─ state.js              # view, anchor date, selection, settings cache
│  │  ├─ onboarding.js         # create/open/reconnect DB screen
│  │  ├─ grid.js               # day + week time grid render
│  │  ├─ drag.js               # pointer interactions (create/move/resize, inbox drop)
│  │  ├─ month.js              # month overview
│  │  ├─ inbox.js              # task sidebar
│  │  ├─ block-dialog.js       # create/edit block, recurrence scope prompt
│  │  ├─ categories.js         # manage categories
│  │  ├─ settings.js           # settings panel, import/export, snapshots
│  │  ├─ stats-view.js         # SVG chart
│  │  ├─ focus.js              # pomodoro timer
│  │  ├─ quickadd-bar.js       # input + live preview
│  │  ├─ shortcuts.js          # keymap + help overlay
│  │  └─ toast.js              # toasts with Undo action
│  └─ app.js                   # bootstrap: load DB → migrate → render → wire events
├─ tests/
│  └─ tests.html               # open in browser; runs asserts on js/core/dates.js + js/domain/*
└─ docs/
   └─ design/
      └─ style-decision.md     # output of the design steps
```

**Module rules:** only `db/repo.js` writes SQL. `domain/*` is pure (input → output) and is the only code covered by `tests.html`. UI modules talk to each other through `TB.bus` events (`data:changed`, `view:changed`, `selection:changed`, `settings:changed`), never by reaching into each other's DOM.

## 4. Database schema (exact)

Run on every connection open: `PRAGMA foreign_keys = ON;`.
**sql.js gotcha:** `db.export()` resets connection state. Re-run `PRAGMA foreign_keys = ON` after every export and never keep prepared statements across a save.

```sql
-- v1
CREATE TABLE schema_version (
  version     INTEGER PRIMARY KEY,
  applied_at  TEXT NOT NULL
) STRICT;

CREATE TABLE settings (
  key    TEXT PRIMARY KEY,
  value  TEXT NOT NULL              -- JSON-encoded
) STRICT;

CREATE TABLE categories (
  id          INTEGER PRIMARY KEY,
  name        TEXT NOT NULL UNIQUE COLLATE NOCASE,
  slug        TEXT NOT NULL UNIQUE,                          -- used by quick-add: #os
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
  due_date      TEXT,                                        -- YYYY-MM-DD or NULL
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
  by_weekday    INTEGER NOT NULL DEFAULT 0 CHECK (by_weekday BETWEEN 0 AND 127), -- bit (1<<jsDay), Sun=bit0 … Sat=bit6; used when freq='weekly'
  start_min     INTEGER NOT NULL CHECK (start_min BETWEEN 0 AND 1439),
  end_min       INTEGER NOT NULL CHECK (end_min BETWEEN 1 AND 1440),
  dtstart       TEXT NOT NULL,                               -- YYYY-MM-DD, first possible occurrence
  until         TEXT,                                        -- YYYY-MM-DD inclusive, NULL = forever
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL,
  CHECK (end_min > start_min),
  CHECK (freq <> 'weekly' OR by_weekday > 0),
  CHECK (until IS NULL OR until >= dtstart)
) STRICT;

CREATE TABLE blocks (
  id          INTEGER PRIMARY KEY,
  date        TEXT NOT NULL,                                 -- YYYY-MM-DD
  start_min   INTEGER NOT NULL CHECK (start_min BETWEEN 0 AND 1439),
  end_min     INTEGER NOT NULL CHECK (end_min BETWEEN 1 AND 1440),
  title       TEXT NOT NULL CHECK (length(trim(title)) > 0),
  category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL,
  task_id     INTEGER REFERENCES tasks(id) ON DELETE SET NULL,
  notes       TEXT NOT NULL DEFAULT '',
  status      TEXT NOT NULL DEFAULT 'planned' CHECK (status IN ('planned','done','skipped','cancelled')),
  rule_id     INTEGER REFERENCES recurrence_rules(id) ON DELETE CASCADE,
  rule_date   TEXT,                                          -- original occurrence date this row overrides
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL,
  CHECK (end_min > start_min),
  CHECK ((rule_id IS NULL) = (rule_date IS NULL)),
  CHECK (status <> 'cancelled' OR rule_id IS NOT NULL),      -- 'cancelled' = tombstone for one recurring occurrence
  UNIQUE (rule_id, rule_date)
) STRICT;

CREATE INDEX idx_blocks_date      ON blocks(date);
CREATE INDEX idx_blocks_rule_date ON blocks(rule_id, rule_date);
CREATE INDEX idx_tasks_status     ON tasks(status, sort_order);
```

Notes:
- Intervals are **half-open** `[start_min, end_min)`. A block never crosses midnight; `end_min = 1440` means "until midnight".
- Timestamps (`created_at`, `updated_at`, `applied_at`) are local ISO strings `YYYY-MM-DDTHH:MM:SS`.

**Migrations (`schema.js`):** `const MIGRATIONS = [{ version: 1, up: "<sql above>" }, …]`. Runner: `current = SELECT COALESCE(MAX(version),0) FROM schema_version` (create the table first if missing). For each migration with `version > current`: `BEGIN; up; INSERT INTO schema_version …; COMMIT;`, rollback and show an error dialog on failure. Never edit a shipped migration; add a new one.

**Seeds (only when creating a new DB):**

| name | slug | color (pick final hues in the design step, both themes must pass contrast) |
|---|---|---|
| Internship/SOC | soc | red-ish |
| Algorithm Design | algo | blue |
| Operating Systems | os | teal |
| Graph Theory | graph | violet |
| Bioinformatics | bio | green |
| RL Research | rl | amber |
| Personal | personal | pink |
| Other | other | gray |

**Settings keys and defaults** (stored as JSON):

| key | default | allowed |
|---|---|---|
| `day_start_hour` | `7` | 0–23 |
| `day_end_hour` | `24` | `day_start_hour+1` … 24 |
| `slot_min` | `15` | 15, 30 |
| `week_start` | `1` (Mon) | 0–6 (JS weekday; 6 = Sat) |
| `theme` | `"system"` | `light`, `dark`, `system` |
| `default_block_min` | `60` | 15–240, multiple of `slot_min` |
| `pomodoro_work_min` | `25` | 5–90 |
| `pomodoro_break_min` | `5` | 1–30 |
| `last_view` | `"week"` | `day`, `week`, `month` |

## 5. Loading sql.js from `file://` (WASM as base64)

1. Download once (pin the version, record it and the wasm sha256 in `vendor/VERSIONS.md`):
   - `https://cdnjs.cloudflare.com/ajax/libs/sql.js/1.10.3/sql-wasm.js` → `vendor/sql-wasm.js`
   - `https://cdnjs.cloudflare.com/ajax/libs/sql.js/1.10.3/sql-wasm.wasm` → temp file
   If that version is unavailable, use the newest 1.x and tell me which.
2. `tools/embed-wasm.sh`:
   ```sh
   #!/usr/bin/env sh
   set -eu
   printf 'window.SQL_WASM_B64="%s";\n' "$(base64 -w0 "$1")" > vendor/sql-wasm.wasm.b64.js
   ```
   Do not commit the raw `.wasm` (git-ignore it).
3. `db/sqlite.js`:
   ```js
   const bin = Uint8Array.from(atob(window.SQL_WASM_B64), c => c.charCodeAt(0));
   const SQL = await initSqlJs({ wasmBinary: bin });   // no fetch, no locateFile
   ```
4. Script order in `index.html`: `vendor/sql-wasm.js`, `vendor/sql-wasm.wasm.b64.js`, `js/core/*`, `js/db/*`, `js/domain/*`, `js/ui/*`, `js/app.js`. All `defer`.
5. **Verify on `file://` before building anything else** (section 12, step 0).

## 6. Persistence: File System Access flow

**First run (no stored handle):** onboarding screen with three buttons.
- **Create new database** → `showSaveFilePicker({ suggestedName: 'timebox.sqlite', types: [{ description: 'SQLite', accept: { 'application/x-sqlite3': ['.sqlite'] } }] })` → new DB, migrate, seed, write immediately.
- **Open existing database** → `showOpenFilePicker({ types: same })` → read bytes → `new SQL.Database(bytes)` → validate (`schema_version` exists, else error "Not a Timebox database") → migrate.
- **Import a copy** (fallback, read-only source) → `<input type=file>` → loads into memory; then force "Save as…" to pick a writable file.

Store the `FileSystemFileHandle` in IndexedDB (`db: "timebox"`, store `"handles"`, key `"main"`). Also store the file name for display.

**Later launches (handle found):**
```
perm = await handle.queryPermission({ mode: 'readwrite' })
'granted' → load file → app
'prompt'  → show "Reconnect timebox.sqlite" button (requestPermission NEEDS a user gesture, so never call it on load)
             click → requestPermission({mode:'readwrite'}) → 'granted' → load | else show onboarding
'denied'  → onboarding with message "Permission denied. Pick the file again."
getFile() throws NotFoundError → onboarding with "File moved or deleted" + Open/Create
```

**Autosave:** every repo write emits `data:changed`; `storage.js` debounces 1000 ms, then:
1. `f = await handle.getFile()`; if `f.lastModified > lastKnownMtime` → **conflict dialog** (another machine or Drive changed it): *Reload from disk* (discard my unsaved changes) / *Overwrite disk* / *Save my version as copy…* (`showSaveFilePicker`). Never overwrite silently.
2. `bytes = db.export()`; re-run `PRAGMA foreign_keys = ON`.
3. `w = await handle.createWritable(); await w.write(bytes); await w.close();` (Chrome writes to a temp file and swaps on `close`, so a crash mid-write cannot corrupt the DB).
4. `lastKnownMtime = (await handle.getFile()).lastModified`.
5. Status pill in the topbar: `Saved ·  HH:MM` / `Saving…` / `Unsaved (error: …)` with a Retry button.
- Serialize saves (one in flight; if another change arrives, save once more after).
- Flush on `visibilitychange → hidden` (best effort). `beforeunload` warns only if a save is pending or failed.
- On window `focus`, compare `lastModified`; if the file changed on disk and I have no unsaved changes, reload silently and toast "Reloaded changes from disk".

**Export / Import:** Settings → *Export .sqlite* (Blob download of `db.export()`, name `timebox-YYYY-MM-DD.sqlite`) and *Import .sqlite* (replace current DB after a confirm dialog that shows both files' block counts).

**Local snapshots (cheap insurance, P2):** at most once per day on first successful save, store `db.export()` in IndexedDB store `"snapshots"` keyed by date; keep the last 7. Settings → *Restore snapshot* lists them.

**Contingency:** if any FS Access or IndexedDB call fails on `file://` in step 0, stop and tell me. Fallback plan: serve with `python3 -m http.server 8765` (localhost is a secure context) and add `run.sh` / `run.bat`. Do not switch without asking.

## 7. Views and features

Priority: **P0** = first usable app, **P1** = comfort, **P2** = extras.

### P0
1. **Onboarding + DB** (section 6).
2. **Day view:** one column, time grid from `day_start_hour` to `day_end_hour`, gridlines every slot, hour labels, current-time line (updates every 60 s, only on today). Blocks outside the visible hours show as a chip "N blocks outside hours" at top/bottom.
3. **Week view:** 7 columns starting at `week_start`, same interactions as day view. Today's column highlighted.
4. **Blocks:** title, category (color), notes, status `planned / done / skipped`. Done = muted + check, skipped = striped + strikethrough. Click selects, double-click (or Enter) opens the block dialog. Dialog also has Delete.
5. **Categories:** add, rename, recolor, reorder, archive (archived ones are hidden in pickers but keep history). Deleting a category with blocks asks to reassign or set to none.
6. **Inbox sidebar:** add task (title, optional category, estimate, due date). Drag a task onto the grid → creates a block with `task_id`, duration = estimate or `default_block_min`, task status → `scheduled`. Marking that block done offers "Mark task done too". Toggle sidebar with `i`.

### P1
7. **Month view:** 6×7 grid. Each day shows up to 3 category bars sized by hours that day, plus `+N`. Total hours in the corner. Click a day → day view.
8. **Settings panel** (all keys from section 4) + theme switch applied via `data-theme` on `<html>`.
9. **Quick-add bar** (section 8.3), with a live parse preview under the input.
10. **Keyboard shortcuts** + `?` help overlay (section 8.4).
11. **Undo last delete:** toast "Deleted · Undo" for 8 s; `Ctrl/Cmd+Z` also works. Keep one slot holding the deleted row(s) and re-insert them with the same ids.
12. **Weekly stats** (section 10).

### P2
13. **Recurring blocks** (section 9).
14. **Focus timer:** `f` starts a pomodoro on the selected block, or the block containing *now*. Cycles work/break from settings. Shows a small floating panel and `mm:ss` in `document.title`. Soft beep (WebAudio, no files) at phase change. When the block's `end_min` is reached while the timer runs, mark the block `done` and toast with Undo. Pause, resume, stop.
15. **Local snapshots** (section 6).

## 8. Interaction specs

### 8.1 Drag, move, resize (Pointer Events, `setPointerCapture`)
- `pxPerMin` comes from a CSS variable (default slot height 20 px for 15 min). `minAt(y) = day_start_hour*60 + y/pxPerMin`.
- `snap(m) = round(m / slot_min) * slot_min`, clamped to `[day_start_hour*60, day_end_hour*60]`.
- Drag threshold 4 px; below that it is a click.
- **Create:** pointerdown on empty grid → ghost from `snap(anchor)` to `snap(current)` (either direction), minimum 1 slot. On release → block dialog prefilled; Esc cancels.
- **Move:** grab offset `g = minAt(y) − start_min` is kept: `newStart = snap(minAt(y) − g)`; duration fixed; clamp so `newStart ≥ dayStart` and `newStart + dur ≤ dayEnd`. In week view, the column under the pointer sets `date`.
- **Resize:** 6 px handles on the top and bottom edges. Top changes `start_min`, bottom changes `end_min`; minimum duration 1 slot.
- Esc during any drag restores the original. Commit to the DB only on pointerup.
- Recurring occurrence moved or resized → scope prompt (section 9).
- **Keyboard alternative:** with a block selected, `Alt+↑/↓` moves by one slot, `Alt+Shift+↑/↓` resizes the end by one slot, `Alt+←/→` moves a day (week view).

### 8.2 Overlap rule
- Overlaps are **allowed** (recurring classes and ad-hoc work will collide; refusing a drop is worse UX), but **flagged**.
- Two blocks overlap iff `a.start < b.end && b.start < a.end` (half-open, so touching is fine).
- `domain/layout.js`: sort by `(start asc, end desc)`; sweep to build clusters (a new cluster starts when `start ≥ maxEndSoFar`); inside a cluster give each block the lowest column whose last `end ≤ start`; width = `1 / columnsInCluster`. O(n log n).
- Overlapping blocks get a warning edge and a tooltip "Overlaps with: …". Cancelled tombstones are never laid out.

### 8.3 Quick-add grammar
Tokens may appear in any order; everything that is not a token becomes the title (whitespace collapsed).

```
input      := word ( WS word )*
token      := range | time | date | cat | dur | repeat
time       := H ":" MM | H ( ":" MM )? ("am"|"pm")        -- 14:00, 9am, 9:30pm (bare "3" is NOT a time)
range      := (time | H) ("-" | "–" | "to") (time | H)       -- 14-16, 14:00-15:30, 9am-11am
date       := "@" ( "today" | "tod" | "tomorrow" | "tom" | weekday | YYYY-MM-DD | DD/MM )
weekday    := "mon" … "sun" (full names too)               -- next occurrence, today counts
cat        := "#" ident                                     -- exact slug, else unique prefix of slug or name
dur        := "~" ( N "m" | N "h" | N "h" N "m" | N "." N "h" )  -- ~90m, ~1.5h, ~1h30m
repeat     := "*" ( "daily" | "weekdays" | "weekly" )      -- weekly = weekday of the date
```

Semantics:
- `range` → block `[start, end)`. If `end ≤ start` → error "End must be after start".
- `time` alone → block of `dur` if given, else `default_block_min`.
- No time → **task** in the inbox (`dur` becomes `estimate_min`). `repeat` without a time is an error.
- `date` defaults to the anchor date of the current view (today in week/month view).
- `repeat` creates a recurrence rule with `dtstart = date`.
- Unknown or ambiguous `#tag` → error listing matches. Empty title → error.
- Times are not snapped; they must be on the slot grid, otherwise the preview warns and snaps on submit.
- Examples (put all of them in `tests.html`):
  - `OS study 14:00-16:00 #os` → block today 14:00–16:00, Operating Systems
  - `Read PPO paper @tom 9am ~90m #rl` → block tomorrow 09:00–10:30
  - `SOC shift @mon 9-13 #soc *weekly` → weekly rule, Mondays 09:00–13:00
  - `Write lab report ~2h #os` → inbox task, estimate 120
  - `Read chapter 3 #graph` → inbox task (3 is not a time)

### 8.4 Keyboard shortcuts
Ignored while focus is in an input, textarea or select (except `Esc`).

| Key | Action |
|---|---|
| `d` / `w` / `m` | Day / week / month view |
| `t` | Jump to today |
| `←` / `→` | Previous / next period (when no block selected) |
| `n` | Focus quick-add |
| `i` | Toggle inbox |
| `s` | Stats |
| `,` | Settings |
| `f` | Start/stop focus timer |
| `?` | Help overlay |
| `Enter` | Edit selected block |
| `x` | Toggle selected block done/planned |
| `Delete` / `Backspace` | Delete selected block (undoable) |
| `Ctrl/Cmd+Z` | Undo last delete |
| `Alt+↑/↓`, `Alt+Shift+↑/↓`, `Alt+←/→` | Move / resize / move-day selected block |
| `Esc` | Cancel drag, close dialog, deselect |

## 9. Recurrence expansion rules

Weekday convention everywhere: JS `getDay()` (Sun = 0). `weekdays` = Mon–Fri.

**Expansion of rule `r` over a date range `[a, b]` (inclusive):**
```
for each date d in [max(a, r.dtstart), min(b, r.until ?? b)]:
  matches = r.freq == 'daily'
         || (r.freq == 'weekdays' && 1 ≤ dow(d) ≤ 5)
         || (r.freq == 'weekly'   && (r.by_weekday >> dow(d)) & 1)
  if not matches: continue
  if exists blocks row x with x.rule_id = r.id and x.rule_date = d:
      continue          # the override row (or tombstone) replaces this occurrence
  emit virtual { key: `r${r.id}:${d}`, date: d, start_min, end_min, title, category_id, notes, status: 'planned', rule_id, rule_date: d }
```
Displayed set for `[a, b]` = `blocks WHERE date BETWEEN a AND b AND status <> 'cancelled'` ∪ virtual occurrences. Override rows are fetched by `rule_date BETWEEN a AND b` for suppression and by `date` for display, so an occurrence moved to another day disappears from its old day and shows on the new one.

**Editing an occurrence** (move, resize, edit fields, change status) → scope prompt with two options:
- **Only this:** materialize: insert a `blocks` row with `rule_id`, `rule_date = original date` and the new values (or update the existing override row).
- **This and following:** split the rule: old rule `until = d − 1`; new rule with the new values and `dtstart = d`; move override rows with `rule_date ≥ d` to the new rule. If `d == dtstart`, edit the rule in place. Splitting (instead of editing the whole series) keeps past weeks' stats truthful.

Status changes (done/skipped) are always "only this" with no prompt.

**Deleting an occurrence:** *Only this* → tombstone row (`status = 'cancelled'`). *This and following* → `until = d − 1` and delete override rows with `rule_date ≥ d`; if `d == dtstart`, delete the rule (cascade). Undo covers both.

`domain/recurrence.js` exports `expand(rules, overrides, a, b) → occurrences[]`, pure and tested (include a weekly rule across a `week_start` boundary, an `until` cut, an override moved to another day, and a tombstone).

## 10. Stats calculation (P1)

Week `W` = 7 days from the `week_start` day containing the anchor date. Let `O(W)` = displayed occurrences in `W` (section 9, cancelled excluded). For occurrence `o`, `len(o) = end_min − start_min`.

For each category `c` (plus "Uncategorized" for `NULL`):
- `planned(c) = Σ len(o)` over `o ∈ O(W)` with `cat(o) = c`
- `done(c) = Σ len(o)` over those with `status = done`
- `skipped(c) = Σ len(o)` over those with `status = skipped`
- `rate(c) = done(c) / planned(c)`, shown as `—` when `planned(c) = 0`

Invariant (assert it in tests): the done set is a subset of the planned set and every `len ≥ 0`, so `0 ≤ done(c) + skipped(c) ≤ planned(c)`, hence `0 ≤ rate(c) ≤ 1`.

Overlaps are counted in full per block (planned hours can exceed wall-clock hours; show a note when the week has overlaps).

**Free time per day** = `(day_end_hour − day_start_hour) × 60 − |∪ intervals|`, where the union is computed by sorting the intervals and merging (O(n log n)), clipped to visible hours. Show the weekly total.

**Chart:** hand-written SVG, one row per category: a track for `planned` and a filled bar for `done` (category color), hours label, rate %. Totals row at the bottom. Previous/next week arrows. Accessible: `<title>` per bar plus a visually hidden table with the same numbers. No chart library.

## 11. Design (do this before UI code)

Use my Claude Code skills in this order. If a skill name is not found, tell me and continue with the next step using best judgment.

| Step | Skill | Input | Expected output |
|---|---|---|---|
| D0 (optional) | `/extract-design` | **Ask me** for a reference website URL I like. Skip if I give none. | Extracted tokens saved in `docs/design/reference/`, used as input to D1. |
| D1 | `/ui-ux-pro-max` | "Calm, focused personal productivity / calendar tool, dense information, dark + light, long daily use" | `docs/design/style-decision.md`: chosen style, palette (light + dark), font pairing (system or vendored), spacing scale, radius, motion rules, 8 category colors with contrast ratios in both themes. |
| D2 | `/design-system` | style-decision.md | `css/tokens.css` with three layers: primitives (`--gray-50…`, `--blue-500…`), semantic (`--bg`, `--surface`, `--text`, `--text-muted`, `--border`, `--accent`, `--danger`, `--focus-ring`), component (`--block-radius`, `--slot-h`, `--sidebar-w`, `--dialog-shadow`…). Dark theme as `[data-theme="dark"]` and `@media (prefers-color-scheme: dark)` for `system`. |
| D3 | `/anthropic-skills:ui-styling` | tokens.css | `css/base.css`, `components.css`, `calendar.css`: buttons, inputs, selects, dialog (`<dialog>`), sidebar, toast, chips, menus, focus states, block styles per status. **Vanilla CSS only** (no Tailwind, no shadcn runtime). |
| D4 | `/design` | style + palette | `assets/logo.svg` + `assets/favicon.svg` (simple mark, readable at 16 px, works on light and dark). |
| D5 (optional, last) | `/banner-design` | logo + palette | `docs/design/banner.svg` for the README header. Only if time remains. |

Design rules: WCAG AA text contrast (4.5:1) in both themes; category colors readable as block backgrounds in both themes (tint the background with `color-mix()`, keep the full color as a left border); visible focus ring on everything interactive; motion ≤ 150 ms and disabled under `prefers-reduced-motion`; 4/8 px spacing grid; no layout shift when the sidebar toggles.

## 12. Build order and commit checkpoints

Git setup first: if the folder is not a repo, `git init -b main` and `git remote add origin https://github.com/MohsenNaderinejad/time-management-app.git`. Run `git ls-remote origin` to see if the remote already has commits; if it does, **ask me** how to reconcile before doing anything else. Conventional commit messages. **Do not push until I approve.**

| Step | Work | Commit message |
|---|---|---|
| 0 | Scaffold folders, `.gitignore`, vendor sql.js, `embed-wasm.sh`, a throwaway `spike.html` proving on `file://`: sql.js init from base64, `showSaveFilePicker` write, reload, handle restored from IndexedDB, `queryPermission`/`requestPermission`. **Report the result to me**, then delete `spike.html`. | `chore: scaffold project and vendor sql.js` |
| 1 | Design D0–D4 | `feat(design): tokens, components and logo` |
| 2 | `core/*`, `db/*`, onboarding, autosave, conflict check, export/import | `feat(db): sqlite schema, migrations and file persistence` |
| 3 | App shell, day + week grid render, now-line, `domain/layout.js` | `feat(ui): day and week grid` |
| 4 | `drag.js` create/move/resize + keyboard alternative | `feat(ui): drag to create, move and resize blocks` |
| 5 | Block dialog, categories manager | `feat(ui): block editing and categories` |
| 6 | Inbox + drag task onto grid | `feat(ui): task inbox` |
| — | **P0 done: stop and tell me it is usable.** Continue unless I say otherwise. | |
| 7 | Month view | `feat(ui): month overview` |
| 8 | Settings + theme | `feat(ui): settings and theming` |
| 9 | Quick-add + shortcuts + help overlay + undo | `feat(ui): quick-add, shortcuts and undo` |
| 10 | Stats | `feat(stats): weekly planned vs done` |
| 11 | Recurrence | `feat(recurrence): recurring blocks` |
| 12 | Focus timer | `feat(focus): pomodoro timer` |
| 13 | Snapshots | `feat(db): daily local snapshots` |
| 14 | `tests/tests.html` green, README, D5, polish, console clean | `docs: readme and final polish` |
| 15 | Summary of what was built and what was skipped, then **ask me before `git push -u origin main`**. | |

`tests/tests.html` grows with each step that touches `core/dates.js` or `domain/*`; run it in the browser before each commit and fix failures first.

## 13. README.md must contain
- What it is (two lines) + banner/logo.
- How to open: double-click `index.html` in Chrome or Edge (or "Open with → Chrome"). Optional desktop shortcut tip for Windows and Ubuntu (`.desktop` file example).
- First run: create the DB **inside the Google Drive desktop folder** (e.g. `~/GoogleDrive/Timebox/timebox.sqlite` on Ubuntu via the Drive client or `rclone mount`, `G:\My Drive\Timebox\` on Windows).
- Sync rules (section 15).
- Shortcuts table and quick-add examples.
- Backups: Export, snapshots, Drive version history.
- How to add a feature: add a migration, add repo functions, add a UI module.

## 14. Acceptance checklist (verify each, report pass/fail)
- [ ] `index.html` opened via `file://` in Chrome works with the network disabled (DevTools → Offline). No console errors or warnings from app code.
- [ ] Create new DB → add data → close the tab → reopen → data is there after one click on "Reconnect" (or none if permission persisted).
- [ ] Open an existing DB works; opening a non-Timebox file shows a clear error.
- [ ] Moving or deleting the `.sqlite` file shows the "File moved or deleted" path, not a crash.
- [ ] Editing the file from a second tab triggers the conflict dialog in the first tab, never a silent overwrite.
- [ ] Day/week: drag-create, move (incl. across days in week view), resize from both edges, Esc cancel, all snapped to `slot_min`; changing `slot_min` to 30 changes snapping.
- [ ] Overlapping blocks render side by side and are flagged; touching blocks are not flagged.
- [ ] Month view shows per-day category bars; clicking a day opens it.
- [ ] Inbox task dragged to the grid becomes a block linked to the task.
- [ ] All 5 quick-add examples parse exactly as specified; bad input shows an error, not an exception.
- [ ] Every shortcut in 8.4 works and none fires while typing in an input.
- [ ] Delete then Undo restores the block with its id, category, notes and status.
- [ ] Recurrence: weekly rule shows on the right days; "only this" and "this and following" behave per section 9; deleting one occurrence leaves the others.
- [ ] Stats numbers match a manual sum for a test week; invariant `0 ≤ rate ≤ 1` holds.
- [ ] Focus timer counts down, beeps, and marks the block done at its end (with Undo).
- [ ] Light, dark and system themes all pass AA contrast; keyboard-only use is possible; focus is always visible.
- [ ] `tests/tests.html` is all green.
- [ ] `git status` clean, no `.sqlite` or raw `.wasm` tracked, nothing pushed without my OK.

## 15. Known limits (put these in the README too)
- **Chrome / Edge only.** Firefox and Safari lack `showSaveFilePicker`; they could only use Import/Export.
- **Single writer.** Google Drive syncs whole files; it cannot merge two SQLite files. Use the app on one laptop at a time, and wait for Drive to finish syncing before opening it on the other machine. If Drive creates `timebox (1).sqlite`, that is a conflict copy: open both, keep the right one. The mtime check (section 6) catches most cases but not a sync that lands while both machines are offline.
- The whole DB is rewritten on each save. Fine for years of personal data (a few MB); not designed for attachments.
- Permission to the file may need one click ("Reconnect") per browser session; that is a browser security rule, not a bug.
- No mobile, no notifications when the tab is closed, no multi-user.
