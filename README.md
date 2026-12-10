![Timebox](docs/design/banner.svg)

# Timebox

Plan your days in blocks of time. Keep tasks, deadlines, classes and projects in one calm calendar that works offline on your phone and your computer.

**Open it:** <https://mohsennaderinejad.github.io/time-management-app/>

**User guide:** [English](docs/guide.en.md) · [فارسی](docs/guide.fa.md)

## What you get

- **Time blocks:** Drag on the calendar to plan, drag to move, tick when done.
- **Quick add:** Type `Study 14-16 #study` or `HW3 {sun 23:59} ~4h` and press Enter.
- **Deadlines:** Colors show how much time is left, and Timebox tells you if you'll make it.
- **Semester:** Set up your term once. Classes, holidays, exams and grades follow on their own.
- **Projects, stats and 9 themes:** Track bigger work, see your weeks, and pick a look you like.
- **Private:** There's no server. Your data stays in your browser or in your own Google Drive.

## Install

You don't need to download anything. Open the link above in your browser.

- **Phone (Android or iPhone):** Open the link, then choose **Add to Home screen** in the browser menu. Timebox opens like an app and works offline.
- **Computer:** Open the link in Chrome or Edge. Click the install icon in the address bar to get its own window.

## First steps

1. Choose where your data lives:
   - **Sync with Google Drive:** Sign in with your Google account to see the same plan on every device. The data is one file in your own Drive.
   - **Keep it on this device only:** No account. You can switch to Drive later in Settings.
2. Type a block into the bar at the top, such as `Gym 18-19`, and press Enter.
3. Press `?` any time to see the shortcuts, in English and Persian.

Read the [guide](docs/guide.en.md) for everything else.

## Run your own copy

Timebox is plain HTML, CSS and JavaScript with no build step.

1. Fork this repo and turn on **GitHub Pages** for the `main` branch.
2. For Google Drive sync, create an OAuth web client in Google Cloud with the `drive.file` scope, add your Pages address as an authorized origin, and put its client ID in `js/config.js`. Without it, the app still works on one device.
3. To run it from a folder instead, open `index.html` in Chrome or Edge and choose **Use a local file**.

The rest of this file is a full feature reference and notes for developers.

## Local file mode

Double-click `index.html` and open it in **Chrome or Edge**. Click **Use a local file**, then **Create new database**, and save `timebox.sqlite`. Put it in a synced folder (such as your Google Drive desktop folder) to use it on two computers. On the other computer choose **Open existing database**. Sometimes the browser asks for permission again; then click **Reconnect timebox.sqlite**.

Every change is saved about a second later. The pill in the top bar shows `Saved · HH:MM`, `Saving…`, or an error with **Retry**.

**Sync rules for a shared file:**

- **One computer at a time.** Drive syncs whole files and can't merge two SQLite files. Close the tab on one computer, let Drive finish, then open it on the other.
- Before each save Timebox checks whether the file changed on disk. If it did, you choose **Reload from disk**, **Overwrite disk**, or **Save my version as copy…**. It never overwrites silently.
- If Drive creates `timebox (1).sqlite`, that's a conflict copy. Open both and keep the right one.

## Feature reference

- **Day / week**: drag on empty grid to create a block, drag a block to move it (across days in week view), drag its top or bottom edge to resize. Everything snaps to the slot (15 or 30 min). `Esc` cancels a drag. Double-click (or `Enter`) edits.
- **Overlaps** are allowed and marked with a dashed warning edge; hover for "Overlaps with: …". A block that starts at least 30 minutes after the one under it is drawn on top, slightly indented, so both titles stay readable; blocks that start together sit side by side.
- **Look**: a calm dark theme ("Night") by default. Settings → General → *Theme* has preview cards for Night, Light, *Match device*, Black (OLED), Forest, Dusk, Crimson, Espresso, Violet and Ubuntu. Every clickable control has a visible edge. Dialogs show only the main fields; the rest sit under **More options**, which opens on its own when one of them is in use. Settings, Semester and Projects are a list of sections on the left and one page on the right (on a phone: the list, then the page, with Back). The side panel (Inbox / Deadlines) can be resized by dragging its left edge (double-click resets it), and its groups fold.
- **Status**: planned, done (muted with a check), skipped (striped, struck through).
- **Inbox**: add tasks on the right (`i` toggles it) with an optional description, priority (low / medium / high), category, estimate and due date. Open tasks are sorted by priority; double-click a task to edit it. Drag one onto the grid to schedule it (length = estimate or the default block length), or use its calendar button. Marking that block done offers to mark the task done too.
- **Categories** (tag icon): a new database starts with Study, Work, Health, Personal and Other. Rename in place, pick a color from a 12-color palette or any custom color, reorder, archive, or delete (its items move to a category you pick).
- **Month**: per-day category bars sized by hours; click a day to open it.
- **Stats** (`s`): four tabs. *Week*: planned vs done per category, completion and free time per day. *Trends*: hours per week and completion over 12 weeks. *Heatmap*: hours done per day over 36 weeks, with streaks. *Deadlines*: closed on time, late or missed per month over 6 months. Every chart has hover values and a hidden table for screen readers.
- **Recurring blocks**: choose *Repeat* in the block dialog (presets for the date, or *Custom…* for every N days/weeks/months/years, chosen weekdays, nth or last weekday, an end date or a count), or type `*daily`, `*weekdays`, `*weekly` or an `every …` phrase in quick-add (`every 2 weeks on mon, thu`, `every workday`, `every month`). Editing or deleting one occurrence asks **Only this**, **This and following** (the series is split, so past weeks keep their history; not offered on the first occurrence) or **All**. Rules are stored as RRULE text. **Options…** in the block dialog opens a series' **Repeat options**: pause it for a while (Resume undoes that), skip holidays (once holidays or term breaks exist; skipped dates are dropped, not moved), add extra dates or skip single dates. Settings → **Pause repeats…** pauses several series at once for a vacation, as one Undo.
- **Repeating tasks**: set *Repeat* in the task form or type `every …` with no time. The task stays one row; ticking it (or **Skip**, the arrow button) logs that date and moves the due date to the next one, or to today if you are late (no pile of missed copies). With *Count from when I finish it* (`every!`) the next date counts from the day you tick it, and `x 5` means five completions. Its checklist resets each time.
- **Deadlines** (`u`, or the *Deadlines* tab next to Inbox): exams, homework, bills and other dates that must not slip, kept apart from the blocks you plan. Each has a date, an optional time and a time zone (Tehran by default, AoE, UTC or any IANA zone); with no time it is due by the end of that day. The panel groups them Overdue · Today · Tomorrow · This week · Later, with a countdown. The colored edge shows time left (red: overdue or under 24 h, amber: under 3 days, blue: this week, gray: later); *Highest* priority gets a thicker edge and a flag, and a dot shows the category color. A chevron opens a row's actions; overdue ones offer *Submitted late* or *Mark missed* (never automatic). Timed deadlines show as a flag at their local time in day and week view, all-day ones in the all-day lane, and month view shows up to two per day. Countdowns tick live while they are on screen; on a phone the day view of today shows overdue deadlines and the next three. **Reminders:** each deadline has reminder times (defaults per kind, e.g. an exam 7 days, 1 day and 2 hours before). Timebox cannot notify you while it is closed (a web app without a server cannot), so use **Deadlines → Export to calendar**: the .ics file puts the deadlines and their alarms into your phone's calendar, which rings them. It is a snapshot; export again after changes. The app icon badge counts deadlines overdue or due within 24 hours.
  - **Slack and plan backwards:** give a deadline an effort and the panel tells you whether it fits: *On track*, *At risk* or *Can't make it*, how much work is still unplanned and the latest time to start. It counts free time in your planning hours (Settings) before the deadline, minus a buffer for hard deadlines. *Plan* proposes dashed blocks in that free time; accept them all, one by one or from the *Review* list (one Undo). Blocks and tasks count toward a deadline when you pick it under *Work for deadline*.
  - **Quick add:** `HW3 {sun 23:59} ~4h #algo` adds a deadline with 4 hours of work; `Write paper 9-11 {2027-05-15 23:59 aoe}` adds a block that works toward a new deadline.
  - **Repeating deadlines** (bills, birthdays, weekly homework): pick a repeat in the dialog. Only the overdue dates and the next one show; marking one done moves the series on, and an unpaid bill stays until you close it. *Edit the series* changes all future dates; deleting one date skips it.
  - **Import a calendar file** (Deadlines → *Import*, or *Import holidays…* in the Semester window): pick an `.ics` (a university calendar, a holiday list, conference dates) and add its entries as **Holidays** (whole days; classes and skip-holiday repeats stop on them) or **Deadlines** (repeats stay repeats, excluded dates stay excluded). A preview lists what will be added and what is skipped and why (a Windows-style time zone, an unsupported repeat, no date). Importing the same file again adds nothing new; one Undo removes an import.
  - **Extend…** moves a deadline later with a reason; the row says "extended from …" and the detail keeps the history.
  - **Templates:** Competition, Call for papers, Job application, Meeting with a professor and Seminar or talk create a parent with dated steps (sub-deadlines) and show "1/3 steps done"; Homework, Bill (monthly) and Birthday (yearly) fill in the usual settings.
- **Semester** (cap icon in the top bar, or ⋯ → Semester on a phone): a wizard sets up a term in a few skippable steps: dates (type Jalali like `1405/06/28` or Gregorian), class weeks (odd/even weeks, whether week 1 is odd, whether break weeks count), periods such as add/drop and finals (optionally with a deadline at their end), holidays (solar ones are suggested; lunar ones change every year, so paste `date,title` lines or add them), courses with their meetings (or paste a `code,title,type,weekday,start,end,room,instructor,parity` timetable) and exams. Classes then appear on the calendar on their own: never on holidays, breaks or finals, with the room and a *Lab* or *TA* tag. Tap one to mark it attended or skipped, add a note, move it or change the room, or cancel it; only that session changes. The week header shows *W7 odd*; periods, holidays and breaks show in the all-day lane. The ⋯ on a day header closes the university for a day or a range, or makes a day run another weekday's timetable. Each exam or assignment with a date becomes a deadline, and a timed exam also gets a locked block. The Semester window edits all of it later and lists session changes that no longer match a class date under *Needs attention*. **Grades:** give an assessment a score (out of 20 by default) and its course shows the grade so far, a warning when the weights do not add up to 100 %, and for a target you set, the average you need on what is left (or *secured* / *not reachable*). Enter the final grade when it is out; the term shows its credit-weighted GPA. The scale (highest grade and pass mark) is the button at the top.
- **Swap, bump, running late:** Alt-drag a block onto another to swap them (the target says *Swap*, *Swap + push 2* or *Locked*), or select one and press `Shift+S` (arrows pick, Enter swaps), `[` / `]` for the block before or after it. On a phone: tap a block → **Swap…** → tap the other one. Neighbors trade places and keep the gap between them; otherwise each takes the other's start and keeps its length, and when that would overlap you pick *Keep lengths*, *Exact slots* or *Keep lengths + push*. Swapping repeating blocks changes only this time, or every week from now for two weekly ones. Moving a block onto others asks to *Keep overlap* or *Bump others* (Shift-drop always bumps; `b` bumps around the selected block): they go to the next free time that day, or back to the inbox. The ⋯ on a day header (or `l`) is **Running late**: push the rest of the day by some minutes; gaps absorb it. Locked blocks (a checkbox in the block dialog; classes and exams always) never move on their own. Every one of these is one Undo, and **Undo pushes only** keeps your move but puts back what the app moved. A block moved three times shows *moved 3×*. Settings has the swap mode, what an overlap does and where bumped blocks go.
- **Projects** (folder icon, `Shift+P`, or ⋯ → Projects on a phone): a project is one finite piece of work, like a course project, contest prep, a paper or a visa application. It owns tasks, blocks, repeating blocks and milestones (deadlines); its *finish line* is a milestone, so countdowns, slack, Plan backwards and the calendar export just work. Type `+name` in quick-add to link anything (`Write intro +paper 9-11`, `Fix parser +compiler ~2h`, `Report draft {fri 23:59} +compiler`). Cards show progress (tasks done, weighted by estimates when every task has one; checklist items count part of a task), the next milestone's countdown, a forecast at your pace over the last 28 days (*On pace* / *Behind by N days* / *No recent work*), *Stalled* after two idle weeks, and hours this week. A project's page has the milestone timeline, its tasks by milestone (drag between them) or as a **To do · Scheduled · Done** board (moving a task to Scheduled books the first free slot), checklists, the next 7 days, Plan backwards to the finish line, and time per week. *Focus calendar* (in the ⋯ menu) dims everything else; project blocks get a thin stripe in the project color. Start from a template (course project, contest prep, paper submission in AoE) or save your own. Finishing a project asks what happens to open tasks; deleting one can keep its tasks and blocks. One Undo reverses either. A semester assessment of kind *project* offers *Create a project for this*.
- **Focus timer** (`f`): a pomodoro on the selected block (or the one happening now). Shows `mm:ss` in the tab title, beeps between focus and break, and marks the block done when it ends (with Undo).
- **Undo**: deleting shows "Deleted · Undo" for 8 s; `Ctrl/Cmd+Z` does the same until you make another change.

### Keyboard shortcuts

Ignored while typing in a field (except `Esc`). Press `?` in the app for this list, with Persian beside the English.

| Key | Action |
|---|---|
| `d` / `w` / `m` | Day / week / month view |
| `t` | Jump to today |
| `←` / `→` | Previous / next period (when no block is selected) |
| `n` | Focus quick-add |
| `i` | Toggle inbox |
| `s` | Weekly stats |
| `,` | Settings |
| `f` | Start / stop focus timer |
| `?` | Help overlay |
| `Enter` | Edit selected block |
| `x` | Toggle selected block done / planned |
| `Delete` / `Backspace` | Delete selected block (undoable) |
| `Ctrl/Cmd+Z` | Undo last delete |
| `Alt+↑/↓` | Move selected block one slot |
| `Alt+Shift+↑/↓` | Resize selected block's end by one slot |
| `Alt+←/→` | Move selected block a day (week view) |
| `Esc` | Cancel drag, close dialog, deselect |

### Quick-add

Type in the bar at the top (`n`). Tokens can go in any order, the rest is the title, and a live preview shows what will be created.

| You type | You get |
|---|---|
| `OS study 14:00-16:00 #study` | block today 14:00–16:00, Study |
| `Read PPO paper @tom 9am ~90m #study` | block tomorrow 09:00–10:30, Study |
| `Shift @mon 9-13 #work *weekly` | weekly block on Mondays 09:00–13:00 |
| `Gym every 2 weeks on mon, thu 7-8am` | every other week on Monday and Thursday |
| `Write lab report ~2h #study` | inbox task, estimate 2 h |
| `Read chapter 3 #study` | inbox task (a bare `3` is not a time) |
| `OS review every mon 9-10 until 2027-01-05 #study` | weekly block that ends on 5 Jan |
| `Pay rent every last fri` | repeating task, due on the last Friday of each month |
| `Water plants every! 3 days` | repeating task, next one 3 days after you finish it |

- Times: `14:00`, `9am`, `9:30pm`; ranges `14-16`, `9am-11am`, `9 to 11`
- Dates: `@today` `@tod` `@tomorrow` `@tom` `@mon`…`@sun` (next one, today counts) `@2026-12-24` `@24/12`. Without a date, day view uses the shown day, week and month view use today.
- `#study`: exact category slug, or a unique prefix of a slug or name
- `~90m`, `~1.5h`, `~1h30m`: duration (for a single time) or estimate (for a task)
- No time at all makes an inbox task; `@date` on a task sets its due date. With an `every …` phrase and no time it is a repeating task.
- `every …`: `day`, `weekday`, `workday`, `3 days`, `other week`, `mon, wed`, `2 weeks on mon, thu`, `month`, `quarter`, `year`, `3rd fri`, `last fri`, `2nd last fri`, `15th`, `last day of the month`. End or start it with `until 2027-01-05`, `for 6 weeks`, `x 10` or `starting mon`; these may also come after the time. `every!` (tasks only) counts from when you finish.

## Backups

- **Export .sqlite** (Settings): downloads `timebox-YYYY-MM-DD.sqlite`.
- **Import .sqlite** (Settings): replaces the current data after showing both files' block counts.
- **Local snapshots**: on the first save of each day a copy is kept in this browser (last 7). Settings → *Restore…*. They live in the browser profile, not in Drive.
- **Google Drive version history**: right-click the file in Drive → *Manage versions*.

## Known limits

- **No alerts while closed.** A web app without a server can't notify you. Export deadlines to your phone's calendar instead.
- **One device at a time.** Drive sync and local files keep one copy; save on one device before you switch.
- **Local file mode needs Chrome or Edge.** Drive and on-device modes work in any modern browser.
- The whole database is rewritten on each save. That's fine for years of personal data (a few MB), but not for attachments.

## How it is built

Vanilla JS, no framework, no npm, no build. Classic `<script defer>` files (ES modules are blocked on `file://`) share one global `window.TB`, loaded in the order listed in `index.html`. SQLite is [sql.js](https://github.com/sql-js/sql.js) 1.10.3 with its WASM embedded as base64 (`vendor/`, see `vendor/VERSIONS.md`), so nothing is fetched at runtime. The file is written with the File System Access API; its handle is kept in IndexedDB.

```
js/core/    namespace, event bus, local date math, DOM helpers
js/db/      sqlite.js (sql.js + query helpers), schema.js (migrations + seeds),
            repo.js (all SQL), storage.js (file handle, autosave, conflicts, import/export, snapshots)
js/domain/  pure functions: recurrence, overlap layout, quick-add parser, stats
js/ui/      one file per feature; they talk through TB.bus events, not each other's DOM
css/        tokens.css (primitive → semantic → component), base, layout, components, calendar
docs/design/style-decision.md   palette, contrast numbers, type, spacing, motion
```

All times are local wall-clock minutes and dates are `YYYY-MM-DD` strings built from local getters (never `toISOString()`, which shifts days in UTC+3:30).

**Tests**

- `tests/tests.html`: open it in the browser. It covers the date math and everything in `js/domain/`.
- `tools/e2e/`: end-to-end suites that drive the real app in headless Chrome (drag, keys, quick-add, saving, conflicts, recurrence, focus timer, contrast). Python 3 standard library plus an installed Chrome, Chromium or Edge; nothing to install.

  ```sh
  python3 tools/e2e/run_all.py               # all suites, exit code 1 on any failure
  python3 tools/e2e/run_all.py features io   # just some of them
  python3 tools/e2e/test_interactions.py     # one suite directly
  ```

  Each suite starts its own local web server and a throwaway browser profile. The native file pickers cannot be clicked headlessly, so they are replaced by handles from the browser's private file system (`PICKER_STUB` in `tools/e2e/cdp.py`); that needs a real `http://localhost` origin, which is why the suites do not use `file://` (except `test_offline.py`, which checks the real `file://` entry point). Screenshots land in `tools/e2e/out/`. Set `CHROME=/path/to/browser` if it is not on `PATH`.

### Adding a feature

1. **Schema change**: append `{ version: N, up: "ALTER TABLE …" }` to `MIGRATIONS` in `js/db/schema.js`. Never edit a shipped migration. It runs automatically, in a transaction, the next time the file is opened.
2. **Data access**: add functions to `js/db/repo.js`. Writes go through `tx()`, which emits `data:changed`; that triggers autosave and a re-render.
3. **UI**: add `js/ui/your-feature.js` as an IIFE attaching to `TB`, add its `<script defer>` tag before `js/app.js` in `index.html`, and listen on `TB.bus` (`data:changed`, `view:changed`, `selection:changed`, `settings:changed`, `app:mounted`). Style it with tokens from `css/tokens.css`.
4. Pure logic goes in `js/domain/` with a test in `tests/tests.html`.

To regenerate the embedded WASM after a sql.js upgrade: download `sql-wasm.js` and `sql-wasm.wasm`, then run `tools/embed-wasm.sh path/to/sql-wasm.wasm` and update `vendor/VERSIONS.md`.
