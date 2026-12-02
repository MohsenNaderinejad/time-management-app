# Timebox v2: goals, mobile, sync, guide (build prompt for Claude Code)

> How to use: open a terminal in `/home/jsterling/time_management_app`, run `claude`, and say:
> **"Read PROMPTv2.md and build it. Follow it exactly. PROMPT.md is the v1 spec; v1 rules still apply unless this file overrides them."**

---

## 0. Role and ground rules

You are extending **Timebox**, my personal timeboxing calendar, which already exists in this folder and works on desktop (v1, built from `PROMPT.md`). I am the only user. The repo is now **public** and deployed on **GitHub Pages**, and I want to use the same app on my **phone**.

- Work **only** inside `/home/jsterling/time_management_app`.
- **Read the code before changing it.** v1 as built differs from `PROMPT.md` in places (e.g. migration v2 added `tasks.priority`). The code wins over `PROMPT.md`; this file wins over both.
- Ask me before anything destructive (deleting files, rewriting git history, overwriting any `.sqlite`, deleting anything in my Google Drive).
- **Ask me before every `git push`.** Pushing = deploying to Pages = shipping to my phone. Commit locally as you go (section 13).
- If a spec item here is wrong in practice, stop, tell me what failed and what you propose, then continue. Never deviate silently.
- Build in priority order (P0 → P1 → P2). After P0 the app must be usable on the phone with real sync.
- **Never break my existing data.** Every schema change is a new migration. Before the first migration runs on my real file, the app must keep a pre-migration copy (section 5.6).

**Honest budget:** P0 (storage refactor + Drive sync + mobile shell + PWA) is the hard part, about 3 to 4 hours of agent time. Goals are about 1.5 hours. Everything together is 6 to 8 hours. Do not cut corners on P0 to reach P2.

## 1. What is true today (read this before designing anything)

This section exists because I got it wrong at first. Facts, checked against the v1 code:

1. **v1 cannot save on a phone. At all.** `js/app.js` checks `window.showSaveFilePicker` and, if it is missing, shows "Use Chrome or Edge" and stops. The File System Access pickers do not exist in mobile Chrome (Android) or any iOS browser. So on the phone v1 never even reaches the onboarding screen.
2. **"Opening the .sqlite from Drive on my phone" is a read-only copy.** Whether through the Drive app or a browser file input, the phone hands the page a `File` (a snapshot of bytes), not a writable handle back to Drive. Any edits made to it stay in that tab's memory and die with it. Nothing is written back to Drive.
3. **The Google Drive desktop folder does not exist on a phone.** v1's sync model ("save into the Drive desktop folder, let the Drive client upload it") only works on laptops.
4. **A Pages site is served over `https://`**, not `file://`. That unlocks service workers (offline + installable PWA) and Google OAuth, neither of which works on `file://`.

Conclusion: the phone needs a different storage path: **talk to Google Drive directly over its REST API** from the browser, with a local cache for offline use. That is P0 of this prompt (section 5).

## 2. Hard constraints (v1 constraints, updated)

| # | Constraint |
|---|---|
| C1 | Plain `index.html` + `css/` + `js/`. Vanilla JS. **No framework, no npm, no bundler, no build step.** (unchanged) |
| C2 | **Primary target: the GitHub Pages URL** (`https://mohsennaderinejad.github.io/time-management-app/`) in Chrome/Edge on desktop, **Chrome on Android, Safari on iOS**, both in a tab and installed as a PWA. **Secondary:** double-click `index.html` via `file://` on desktop still works in *local file* mode (section 5.2). |
| C3 | **Still no ES modules**, still classic `<script defer>` IIFEs on `window.TB` (keeps `file://` working and the codebase consistent). |
| C4 | No `fetch()` of local files. The only network calls allowed at runtime are to Google (section 5.3). |
| C5 | **Offline-first.** The app shell is cached by a service worker; the DB is cached in IndexedDB. With no network the app opens, works, and syncs later. The only runtime third-party script is Google Identity Services, loaded **lazily** and **only** in Drive mode. |
| C6 | SQLite via sql.js 1.10.3, WASM embedded as base64 (unchanged). |
| C7 | Storage is an **adapter** behind one interface (section 5.1): `gdrive` (new, default, all devices), `fsaccess` (v1 behavior, desktop only), `local` (IndexedDB only, no account). |
| C8 | Repo `MohsenNaderinejad/time-management-app` is **public**. Nothing secret is ever committed (section 6). `*.sqlite` stays git-ignored. |
| C9 | All times local wall-clock; dates are `YYYY-MM-DD` from local getters; **never `toISOString()` for a date** (UTC+3:30). (unchanged) |
| C10 | **Touch is a first-class input**, not a fallback. Every action reachable by mouse or keyboard must be reachable by touch (section 8). |
| C11 | Relative URLs everywhere (`./sw.js`, `./manifest.webmanifest`). The site lives under `/time-management-app/`, not `/`. |

## 3. New and changed files

```
time_management_app/
├─ index.html                 # + manifest link, theme-color, viewport-fit=cover, CSP meta, new script tags
├─ manifest.webmanifest       # NEW: PWA manifest
├─ sw.js                      # NEW: service worker (must be at the root for scope)
├─ PROMPTv2.md                # this file (keep it)
├─ assets/
│  └─ icons/                  # NEW: icon-192.png, icon-512.png, icon-maskable-512.png, apple-touch-icon.png (180)
├─ tools/
│  └─ make-icons.py           # NEW: renders the PNG icons from assets/logo.svg with headless Chrome (reuse tools/e2e/cdp.py)
├─ css/
│  ├─ mobile.css              # NEW: phone layout, bottom nav, sheets, touch targets
│  └─ goals.css               # NEW
├─ js/
│  ├─ config.js               # NEW: public config (OAuth client ID, app version). No secrets.
│  ├─ core/
│  │  └─ device.js            # NEW: isTouch, isPhone (matchMedia), isStandalone, platform, device label
│  ├─ db/
│  │  ├─ storage.js           # REWRITTEN: orchestrator (cache → adapter), sync state machine, conflicts
│  │  ├─ cache.js             # NEW: IndexedDB: db bytes + sync meta + snapshots + fs handle
│  │  ├─ adapter-gdrive.js    # NEW: Google Identity Services token + Drive REST v3
│  │  ├─ adapter-fsaccess.js  # NEW: v1 File System Access code moved here, behavior unchanged
│  │  └─ adapter-local.js     # NEW: no remote (IndexedDB only)
│  ├─ domain/
│  │  ├─ goals.js             # NEW: pure goal period + progress math
│  │  └─ search.js            # NEW (P2): pure ranking helper
│  └─ ui/
│     ├─ nav.js               # NEW: bottom tab bar + overflow menu on phones
│     ├─ sheet.js             # NEW: bottom-sheet wrapper around <dialog> on phones
│     ├─ touch.js             # NEW: long-press + swipe recognizers used by drag.js / views
│     ├─ today.js             # NEW: "Today" agenda view
│     ├─ goals-view.js        # NEW
│     ├─ goal-dialog.js       # NEW
│     ├─ review.js            # NEW (P1): weekly review + carry-over
│     ├─ guide.js             # NEW: welcome tour + guide page
│     ├─ guide-content.js     # NEW: all guide text in one place (easy to edit)
│     ├─ sync-pill.js         # NEW: replaces the v1 save pill rendering in app.js
│     └─ search.js            # NEW (P2)
└─ tests/tests.html           # + goals math, sync decision table, period math
```

Module rules from v1 still hold: only `db/repo.js` writes app SQL; `domain/*` is pure and tested; UI modules talk through `TB.bus`.

## 4. Priorities

**P0 (phone becomes real)**
1. Storage refactor into adapters + IndexedDB cache (5.1, 5.2).
2. Google Drive adapter + sync state machine + conflicts (5.3 to 5.5).
3. Migration path for my existing file into Drive mode (5.6).
4. Mobile shell: responsive layout, bottom nav, sheets, safe areas (8.1 to 8.3).
5. Touch interactions on the grid (8.4).
6. PWA: manifest, icons, service worker, update flow (9).
7. Security hardening for a public repo (6).

**P1 (the features I asked for)**
8. Goals (section 7).
9. Today agenda view, default on phones (10.1).
10. Weekly review + carry-over (10.2).
11. Guide: welcome tour, guide page, empty states (11).
12. 3-day view (10.3).

**P2 (cheap extras)**
13. Search (10.4).
14. Duplicate day/week (10.5).
15. Overdue badge (10.6).
16. Wake lock for the focus timer (10.7).

Explicitly **out of scope** (say so in the README): push notifications (need a server), multi-user, real-time collaboration, row-level merge of two diverged databases (see 5.5 for why), native apps.

## 5. Storage and sync (P0, the core of v2)

### 5.1 Adapter interface

```js
// Every adapter implements this. Bytes are Uint8Array (sql.js export).
{
  kind: 'gdrive' | 'fsaccess' | 'local',
  label(): string,                         // e.g. "Google Drive · timebox.sqlite"
  async connect(interactive: boolean),     // → { ok } | { needsGesture } | { error }
  async head(),                            // → { rev, modified } of the remote copy, or null if none
  async pull(),                            // → { bytes, rev }
  async push(bytes, baseRev),              // → { rev }  (adapter does its own pre-check, see 5.4)
  async pushCopy(bytes, name),             // write a separate conflict copy
}
```

`rev` is an opaque string the adapter uses to tell versions apart: Drive → `md5Checksum` returned by the API (content hash, so metadata-only changes such as a rename do not look like conflicts); fsaccess → `String(file.lastModified)`; local → `null` (no remote).

### 5.2 Local cache (`cache.js`) and the orchestrator (`storage.js`)

IndexedDB database `timebox`, **bump to version 2** in `onupgradeneeded` without dropping the v1 stores (`handles`, `snapshots`). New store `state` with keys:

| key | value |
|---|---|
| `bytes` | last local DB export (Uint8Array) |
| `meta` | `{ mode, fileId, fileName, baseRev, dirty, lastPushAt, lastPullAt, schema }` |

**Write path (every `data:changed`):**
1. Debounce **800 ms**, then `bytes = exportBytes()`; write `bytes` and `meta.dirty = true` to IndexedDB in one transaction. This is the crash-safe local save. Status: "Saved on this device".
2. Debounce the **remote push separately: 8 s** after the last change, plus immediately on `visibilitychange → hidden`, `pagehide`, the `online` event, and the "Sync now" button. Reason: Drive keeps a revision per upload; pushing every second from a phone would create hundreds of revisions and burn battery.
3. On push success: `meta.baseRev = newRev; meta.dirty = false` **only if no local change happened during the push** (keep a write counter; compare before/after). Otherwise stay dirty and schedule another push.

**Startup path:**
1. Load sql.js. If `meta.mode` is set and `bytes` exist → open the cached DB **immediately** and render (the phone opens instantly and offline).
2. Then in the background: `connect(false)`; if ok, run the sync decision (5.4).
3. If no mode yet → onboarding (section 5.7).

**One writer per device:** use the Web Locks API, `navigator.locks.request('timebox-writer', { ifAvailable: true }, …)`. A second tab that cannot get the lock opens **read-only** with a banner "Timebox is open in another tab. This tab is read-only." and a "Use this tab instead" button that asks the other tab (via `BroadcastChannel('timebox')`) to flush and release. Without this, two tabs on the phone or laptop would overwrite each other's cache.

Call `navigator.storage.persist()` once after the first successful save, and show in Settings whether storage is persistent.

### 5.3 Google Drive adapter (`adapter-gdrive.js`)

**Auth: Google Identity Services, token model.**
- Load `https://accounts.google.com/gsi/client` lazily (inject a `<script>` the first time Drive mode is used).
- `google.accounts.oauth2.initTokenClient({ client_id: TB.config.GOOGLE_CLIENT_ID, scope: 'https://www.googleapis.com/auth/drive.file', callback })`.
- **Scope is `drive.file` only.** It lets the app see only files it created or that I opened with it. Not `drive`, not `drive.readonly`. Least privilege, and it is a non-sensitive scope, so no Google verification is needed.
- The access token lives **in memory only** (a closure variable). Never in `localStorage`, IndexedDB, cookies, the URL, or logs. Tokens expire after about 1 hour and there is no refresh token in this flow.
- `requestAccessToken()` opens a popup and **must be called from a user gesture** (popup blockers, iOS). So:
  - On load, `connect(false)` returns `{ needsGesture: true }` if there is no token. The app still runs from the cache; the sync pill shows **"Sync paused · Tap to connect"**.
  - Tapping the pill calls `requestAccessToken({ prompt: '' })` (no consent screen after the first time).
  - Any API call returning 401 → drop the token, keep data dirty, pill → "Tap to reconnect". Never loop.
- Store only the Google account email hint (`login_hint`) in `meta` for convenience. Nothing else.

**File location:** one normal, visible file `Timebox/timebox.sqlite` in My Drive, created by the app (so `drive.file` covers it on every device that signs in with the same client ID). Visible on purpose: I can see it, download it, and use Drive's **Manage versions** as a backup.

**Finding the file on a new device:**
```
GET https://www.googleapis.com/drive/v3/files
    ?q=appProperties has { key='timebox' and value='db' } and trashed=false
    &fields=files(id,name,md5Checksum,modifiedTime,size)
    &spaces=drive
```
- 0 results → offer "Create Timebox/timebox.sqlite in Drive" or "Upload my existing file" (5.6).
- 1 result → use it.
- >1 → list them (name, modified time, size) and let me pick. Never guess.

**Requests** (all with `Authorization: Bearer <token>`, `fields=` always set to keep responses small):
- head: `GET /drive/v3/files/{id}?fields=id,name,md5Checksum,modifiedTime,trashed,size`
- pull: `GET /drive/v3/files/{id}?alt=media` → `arrayBuffer()`
- push: `PATCH https://www.googleapis.com/upload/drive/v3/files/{id}?uploadType=media&fields=md5Checksum,modifiedTime` with body = bytes, `Content-Type: application/x-sqlite3`
- create: multipart `POST https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart` with metadata `{ name, parents:[folderId], mimeType:'application/x-sqlite3', appProperties:{ timebox:'db' } }`. Create the `Timebox` folder first (`mimeType: application/vnd.google-apps.folder`) if no app-created folder exists.
- pushCopy: create `timebox-conflict-<deviceLabel>-<YYYY-MM-DD-HHMM>.sqlite` in the same folder with `appProperties:{ timebox:'conflict' }`.

**Errors:** 401 → reauth path. 403 `rateLimitExceeded`/429/5xx → exponential backoff 2, 4, 8, 16, 32 s, then status "Sync error · Retry". 404 or `trashed:true` → "The Drive file is gone" dialog: *Re-create it from this device* / *Pick another*. Offline (`navigator.onLine === false` or `TypeError` from fetch) → status "Offline · will sync", no error toast.

### 5.4 Sync decision (pure function, tested)

Put this in `storage.js` as a pure function `decide(local, remote)` and test every row in `tests.html`.

Inputs: `dirty` (local has unpushed changes), `baseRev` (remote rev my local copy is based on), `remoteRev` (from `head()`).

| dirty | remoteRev vs baseRev | action |
|---|---|---|
| no | equal | nothing |
| no | different | **pull** silently, toast "Updated from Drive" |
| yes | equal | **push** |
| yes | different | **conflict** dialog (5.5) |
| any | remote missing | "file gone" dialog |

**Why this never loses data silently (prove it in a comment above `decide`):**
- Local data is discarded only by *pull* or by the user choosing "Use Drive's version". *Pull* happens only when `dirty = false`, i.e. every local change has already been pushed, so the local state is a prefix of the remote history and nothing local is lost.
- Remote data is overwritten only by *push* or by the user choosing "Keep mine". *Push* happens only when `remoteRev = baseRev`, i.e. the remote is exactly the version my changes were built on, so the remote content being replaced is already contained in my local copy.
- Every other case goes to a human.

**Known gap (be honest about it in the README):** Drive API v3 has no compare-and-swap on file content. Between `head()` and `PATCH` (one round trip, roughly 100 to 500 ms) another device could write. For one person with a phone and two laptops this is very unlikely, and Drive's revision history still holds the overwritten version. Mitigation: `push()` calls `head()` immediately before `PATCH`, not earlier.

### 5.5 Conflict dialog

Shown when both sides changed. Load the remote bytes into a temporary sql.js DB (do not activate it) to show a real comparison:

> **Your phone and Drive both changed since the last sync.**
> This device: 142 blocks, last change 14:05 · Drive: 139 blocks, last change 13:58 (Laptop)
> - **Keep both (recommended):** upload this device's version as a conflict copy, then load Drive's version here. Nothing is lost; open the copy later from Settings → Conflict copies.
> - **Keep this device's version:** overwrite Drive. Drive's version stays in Drive version history.
> - **Use Drive's version:** discard this device's unsynced changes.

Settings gets **Conflict copies**: list files with `appProperties.timebox='conflict'`, each with *Open read-only* (preview counts), *Replace current with this*, *Delete* (asks first).

Why not auto-merge rows: both devices use `INTEGER PRIMARY KEY`, so two devices independently create *different* rows with the *same* id, and hard deletes leave no trace. A correct merge needs globally unique ids and tombstones on every table, which is a v3 project. Write that reason in the README under "Known limits". Do not attempt a partial merge.

Record the last device that pushed: before each push, `setSettings({ last_writer: deviceLabel, last_write_at: stamp })` so the dialog can say "(Laptop)". `deviceLabel` comes from `localStorage['tb.device']`, defaulting to "Phone" / "Laptop" from `device.js`, editable in Settings.

### 5.6 Moving my existing data into Drive mode (one time)

I already have a real `timebox.sqlite` in my Google Drive desktop folder, opened on laptops via File System Access. Migration path:

1. On the laptop, in the current fsaccess session: Settings → **Storage → Switch to Google Drive sync**.
2. Sign in → the app creates `Timebox/timebox.sqlite` via the API (named `timebox.sqlite`; if the desktop folder copy sits in the same Drive folder, name the new one `timebox-sync.sqlite` instead and tell me) and uploads the **current in-memory DB**.
3. Before uploading, if migrations are pending, save the untouched bytes as `timebox-pre-v<N>.sqlite` (download) and as a snapshot in IndexedDB. Always.
4. Switch `meta.mode` to `gdrive`, keep the fs handle in IndexedDB (so I can switch back), and show: "Done. Open the Pages link on your phone and sign in. Your old file is no longer updated; rename it to `timebox-v1-backup.sqlite` so you don't open it by mistake." Do **not** rename or delete it yourself.
5. On the second laptop: open the Pages URL, choose Google Drive, sign in, it finds the file (5.3).

**Important rule to tell me in the README:** after migrating, never also open the old file in fsaccess mode. Two sync mechanisms on one dataset = two sources of truth. Settings shows the current mode prominently.

Also support the reverse on any device: **Export .sqlite** (download) and **Import .sqlite** (replace current after the v1 confirm dialog with block counts). On the phone, Import uses `<input type=file>`, which is exactly the read-only picked copy from section 1: useful to load a backup, then it is pushed to Drive like any other change.

### 5.7 Onboarding screen (rewrite `onboarding.js`)

Order and wording:
1. **Sync with Google Drive** (primary) · "Works on your phone and laptops. Your data stays in your own Drive."
2. **Keep it on this device only** · "No account. Nothing leaves this browser. You can switch to Drive later."
3. **Use a local file** · desktop Chrome/Edge only (hide the button if `showSaveFilePicker` is missing, instead of blocking the whole app like v1 does). Shows the v1 Create / Open / Reconnect / Import-a-copy flow unchanged.
4. Small link: **Import a backup (.sqlite)**.

Remove the v1 hard stop "Use Chrome or Edge" from `app.js`.

## 6. Security (P0, the repo is public)

Public code means anyone can read it; that is fine as long as **no secret is in it**. Rules:

1. **Only the OAuth Client ID goes in the repo** (`js/config.js`). It is public by design. **No client secret, no API key, no access token, no refresh token**, ever. The token model needs no secret and no backend.
2. In Google Cloud, the OAuth client's **Authorized JavaScript origins** must be exactly:
   - `https://mohsennaderinejad.github.io`
   - `http://localhost:8765` (local dev / e2e)
   No redirect URIs needed. Note for me: the origin is the whole `github.io` user site, so any of my Pages repos could use this client ID. That is acceptable (tokens are still only issued to a page I consent on), but don't host untrusted code on my Pages.
3. **XSS is now the real threat**, because a live Drive token sits in memory. Keep using `textContent` / `h()`; grep the codebase and confirm there is **no `innerHTML`, `outerHTML`, `insertAdjacentHTML`, or `document.write` with user data**. Report what you found.
4. Add a CSP `<meta http-equiv="Content-Security-Policy">` roughly:
   ```
   default-src 'self';
   script-src 'self' 'wasm-unsafe-eval' https://accounts.google.com/gsi/client;
   connect-src 'self' https://www.googleapis.com https://accounts.google.com;
   frame-src https://accounts.google.com;
   style-src 'self' 'unsafe-inline' https://accounts.google.com/gsi/style;
   img-src 'self' data:;
   base-uri 'none'; form-action 'none'; object-src 'none'
   ```
   Verify sql.js still initializes (it needs `wasm-unsafe-eval`), Google sign-in still works, and **`file://` still works**. If CSP breaks `file://` mode, stop and tell me; don't silently drop it.
5. **Check git history for data leaks** now that the repo is public: `git log --all --name-only --format= | sort -u | grep -Ei '\.sqlite|\.db$|token|secret|\.env'`. If any `.sqlite` was ever committed, **stop and tell me** (my personal data would be public; fixing needs a history rewrite, which I decide on).
6. Keep `timebox.sqlite` and `timebox-spike.sqlite` out of git (already ignored). Ask me whether to delete `timebox-spike.sqlite`; don't do it yourself.
7. Logging: never `console.log` tokens, file contents, or full API responses.
8. Sign out (Settings → Storage): `google.accounts.oauth2.revoke(token)`, clear the token, keep the local cache (ask whether to also clear it).

### What I (the human) must do in Google Cloud: put this exact list in README → "Set up Drive sync"

1. console.cloud.google.com → New project "Timebox".
2. APIs & Services → Library → enable **Google Drive API**.
3. OAuth consent screen → External → app name Timebox → add scope `.../auth/drive.file` → **Testing** status → add my own Gmail as a test user.
4. Credentials → Create OAuth client ID → **Web application** → Authorized JavaScript origins as in rule 2 → copy the Client ID into `js/config.js`.
5. You (Claude) cannot do these steps. Build everything with a placeholder `GOOGLE_CLIENT_ID: ''`; when it is empty, the Drive option shows "Not configured: see README" instead of crashing. **Stop and ask me for the Client ID** when you reach the Drive test step.

## 7. Goals (P1)

### 7.1 Concept

A goal answers "why does this block exist?". Blocks, tasks and recurring rules can point at a goal; the goal shows progress computed from them. Horizons:

| horizon | period | example |
|---|---|---|
| `day` | one date | "Finish OS lab 3 today" |
| `week` | `week_start` day … +6 | "10 h of RL research this week" |
| `month` | 1st … last day of month | "Read 6 RL papers in December" |
| `long` | `created` … `due_date` (or open) | "Submit workshop paper by Mar 1", "Pass Graph Theory" |

Day/week goals can have a **parent** (a month or long goal) so the hierarchy reads: long → month → week → day. One level of parent is enough; don't build a deep tree UI.

### 7.2 Schema: migration v3 (append to `MIGRATIONS`, never edit v1/v2)

```sql
CREATE TABLE goals (
  id            INTEGER PRIMARY KEY,
  title         TEXT NOT NULL CHECK (length(trim(title)) > 0),
  why           TEXT NOT NULL DEFAULT '',
  horizon       TEXT NOT NULL CHECK (horizon IN ('day','week','month','long')),
  period_start  TEXT NOT NULL,                 -- YYYY-MM-DD; day: the date, week: the week_start day, month: the 1st, long: creation date
  due_date      TEXT,                          -- only for 'long' (optional); NULL otherwise
  category_id   INTEGER REFERENCES categories(id) ON DELETE SET NULL,
  parent_id     INTEGER REFERENCES goals(id) ON DELETE SET NULL,
  metric        TEXT NOT NULL CHECK (metric IN ('hours','tasks','count','check','subgoals')),
  target        REAL,                          -- hours for 'hours', N for 'count'; NULL otherwise
  count_value   REAL NOT NULL DEFAULT 0,       -- manual counter for 'count'
  count_category INTEGER NOT NULL DEFAULT 0 CHECK (count_category IN (0,1)), -- 'hours': also count every done block of category_id
  status        TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','done','dropped')),
  sort_order    INTEGER NOT NULL DEFAULT 0,
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL,
  CHECK (metric NOT IN ('hours','count') OR (target IS NOT NULL AND target > 0)),
  CHECK (metric IN ('hours','count') OR target IS NULL),
  CHECK (due_date IS NULL OR horizon = 'long'),
  CHECK (count_category = 0 OR (metric = 'hours' AND category_id IS NOT NULL)),
  CHECK (parent_id IS NULL OR parent_id <> id)
) STRICT;

ALTER TABLE blocks           ADD COLUMN goal_id INTEGER REFERENCES goals(id) ON DELETE SET NULL;
ALTER TABLE tasks            ADD COLUMN goal_id INTEGER REFERENCES goals(id) ON DELETE SET NULL;
ALTER TABLE recurrence_rules ADD COLUMN goal_id INTEGER REFERENCES goals(id) ON DELETE SET NULL;

CREATE INDEX idx_goals_period ON goals(horizon, period_start);
CREATE INDEX idx_blocks_goal  ON blocks(goal_id);
CREATE INDEX idx_tasks_goal   ON tasks(goal_id);
```

Add `goal_id` to `BLOCK_COLS`, `TASK_COLS`, `RULE_COLS` in `repo.js`. Recurrence: virtual occurrences carry the rule's `goal_id`; materializing an override ("only this") copies it; "this and following" splits copy it. Undo of a delete restores `goal_id`.

Verify on a copy of my real DB that migration v3 applies cleanly (SQLite allows `ADD COLUMN … REFERENCES` only with a NULL default, which is what this is).

### 7.3 Progress math (`domain/goals.js`, pure, tested)

Notation: `P(g) = [p₀, p₁]` the goal's period (inclusive dates). For `long`: `p₀ = period_start`, `p₁ = due_date ?? today`. `O(P)` = displayed occurrences in `P` (v1 section 9, cancelled excluded). `len(o) = end_min − start_min`.

**Linked occurrences:**
```
L(g) = { o ∈ O(P(g)) : o.goal_id = g.id
                    ∨ (o.goal_id IS NULL ∧ task(o).goal_id = g.id)
                    ∨ (g.count_category = 1 ∧ o.category_id = g.category_id) }
```
`L(g)` is a **set** of occurrences, so a block that matches two clauses (linked directly *and* in the category) is counted **once**. That is the whole reason it is defined as a union and not a sum of three sums. A block's own `goal_id` beats its task's `goal_id` (the second clause requires `o.goal_id IS NULL`), so a block is never credited to two goals through its task.

**Per metric:**
- `hours`: `done(g) = Σ_{o ∈ L(g), status=done} len(o) / 60`; `planned(g) = Σ_{o ∈ L(g), status ≠ skipped} len(o) / 60`; `progress = done / target`.
- `tasks`: `T(g)` = tasks with `goal_id = g.id` and `status ≠ archived`; `progress = |{t ∈ T : done}| / |T|`, shown as "—" when `|T| = 0`.
- `count`: `progress = count_value / target`, with −1 / +1 buttons.
- `check`: `progress ∈ {0, 1}` from `status = done`.
- `subgoals`: `C(g)` = children with `status ≠ dropped`; `progress = |{c ∈ C : c.status = done}| / |C|`, "—" when empty.

Display the raw value ("12 / 10 h · 120 %") but draw the bar with `min(progress, 1)`.

**Forecast for `hours` (the useful part):**
```
remaining(g) = Σ_{o ∈ L(g), status = planned, (o.date > today) ∨ (o.date = today ∧ o.end_min > nowMin)} len(o) / 60
reachable(g) = done(g) + remaining(g)
state(g) = done          if done(g) ≥ target
         = on track      if reachable(g) ≥ target
         = at risk       if reachable(g) < target and p₁ ≥ today
         = missed        if p₁ < today and done(g) < target
```
Claim: if the state is "at risk", then even if I complete every remaining planned block, I miss the target. Proof: completing a planned block moves its length from `remaining` to `done`, and nothing else adds to `done` except new blocks; so the maximum `done` reachable without planning more is `done + remaining = reachable < target`. ∎ Show "at risk" with a one-tap action **"Plan X h more"** that opens the day/3-day view on the next free slot with the goal preselected.

**Invariants to assert in `tests.html`:** `0 ≤ done(g) ≤ planned(g)` (done blocks are a subset of non-skipped blocks, all lengths ≥ 0); `progress ≥ 0`; changing `count_category` from 0 to 1 never decreases `done(g)` (`L` only grows); a block linked both directly and by category counts once; a recurring occurrence inherits the rule's goal; an occurrence outside `P(g)` never counts.

Tests: a week goal across a `week_start` boundary, a long goal with and without `due_date`, an overlap of direct + category links, the "at risk" boundary (`reachable = target` exactly is "on track").

### 7.4 Goal UI

- **Goals view** (`g` key; bottom-nav tab on phone). Segmented tabs: **Today · Week · Month · Long-term**, with prev/next period like the calendar. Each goal is a card: title, category color, progress bar, state chip (on track / at risk / done / missed), `done / target`, small actions (+1 for count, check for check, ⋯ menu: edit, mark done, drop, duplicate to next period, delete with Undo). Children listed under their parent, collapsed by default.
- **Goal dialog**: title, why (optional, one line), horizon, period (auto from horizon + current anchor, editable), metric + target, category, "count all done blocks in this category" toggle (only for hours + category), parent (only month/long goals whose period overlaps).
- **Linking:** goal picker (searchable select, only goals whose period contains the item's date, or long goals) in the block dialog, the task edit form, and the rule part of the block dialog. Block chips show a small goal marker; hover/tap shows the goal title.
- **Quick-add token:** `>name` links a goal. Match: slugify(goal title) has `name` as a prefix, among active goals whose period contains the item's date (for tasks: today). Unique → link; none or several → error listing matches, like `#cat`. Add to the parser grammar and its tests: `Read PPO paper @tom 9am ~90m #rl >papers`.
- **Week view header**: a slim strip under the day headers showing the week's goals as mini progress bars (max 3, then "+N"). On phone it's hidden; goals live in their own tab.
- Empty state (section 11.3).

## 8. Mobile (P0)

### 8.1 Breakpoints and layout

- `phone`: `max-width: 640px` **or** `(pointer: coarse) and (max-width: 900px)`. Put phone rules in `css/mobile.css`, loaded last.
- Replace `height: 100vh` with `100dvh` (mobile address bars). `viewport-fit=cover` in the viewport meta and `env(safe-area-inset-*)` padding on topbar, bottom nav and sheets.
- **Topbar on phone:** prev · period title (tap → date picker) · next · Today · sync pill (dot only) · ⋯ menu (Stats, Categories, Settings, Guide, Search). Quick-add moves out of the topbar.
- **Bottom nav** (`nav.js`, phone only): **Today · Calendar · Goals · Inbox** plus a centered **+** button that opens quick-add as a bottom sheet with the live preview above the keyboard. Calendar remembers day / 3-day / month.
- **Inbox** becomes a full-screen panel from the bottom nav instead of a sidebar.
- **Dialogs** become bottom sheets on phone (`sheet.js`: same `<dialog>`, a class, a drag-handle, swipe-down to close, max-height 90dvh, scroll inside).
- **Touch targets ≥ 44×44 px**; spacing on the 4/8 grid still.
- **Inputs at font-size ≥ 16 px** on phone, otherwise iOS Safari zooms the page on focus.
- Default view on phone: **Today** (10.1). Week view on a 360 px screen is 7 columns of ~45 px; offer **3-day** (10.3) instead and keep week available.
- Month view on phone: cells show only a dot row (colors) and total hours; tap → day.
- Stats view: the SVG chart must reflow (one row per category, labels above bars on narrow screens). Hidden accessible table stays.
- No horizontal page scroll at 360 px anywhere. Test at 360×740, 390×844, 412×915, plus landscape 740×360.

### 8.2 Hover and keyboard-only things need touch equivalents

| Desktop | Phone |
|---|---|
| Hover tooltip "Overlaps with…" | Shown inside the block action sheet |
| Double-click block → edit | Tap block → **action sheet**: Edit, Done/Planned, Skip, Focus, Duplicate, Delete |
| Double-click task → edit | Tap task → edit sheet |
| Drag task from inbox onto grid | Task's **Schedule** button → sheet with day + start time prefilled to the **next free slot** of length `estimate ?? default_block_min` (compute with the v1 union-of-intervals helper) |
| Keyboard shortcuts, `?` | Guide page shows gestures instead when `(pointer: coarse)` |
| `←` / `→` period | **Swipe left/right** on the day headers (not on the grid body, which scrolls) |

### 8.3 Performance on phone

- The base64 WASM (~870 KB) is cached by the service worker; first load on mobile data is a one-time cost. Show a tiny "Loading…" splash with the logo, not a blank screen.
- Re-render only the visible view (v1 already coalesces renders to one frame; keep it).
- No layout thrash in pointermove: read rects once at drag start.

### 8.4 Touch on the time grid (`touch.js` + changes in `drag.js`)

The v1 pointer code starts a create-drag on `pointerdown` on empty grid. On a phone that **steals the scroll gesture**, so the grid can't be scrolled. Fix:

- Grid body: `touch-action: pan-y` so the browser scrolls vertically by default.
- For `pointerType === 'touch'`:
  - **Long-press 400 ms** without moving more than 8 px → start the gesture (create on empty space, move on a block). Haptic `navigator.vibrate?.(10)` (no-op on iOS). If the finger moves > 8 px before 400 ms → it's a scroll; abort.
  - While a drag is active, set `touch-action: none` on the grid and `preventDefault()` the moves; auto-scroll near edges (v1 `autoScroll` exists).
  - **Resize** only on the **selected** block: show two 24 px round handles (top-center, bottom-center) with a 44 px hit area; drag them directly (no long-press needed once selected).
  - **Tap** (< 400 ms, < 8 px) on a block → select + action sheet; on empty grid → quick-add sheet prefilled with that day and snapped time.
- Mouse and pen keep v1 behavior exactly (4 px threshold, no long-press).
- Esc-equivalent: a **Cancel** button floats while dragging on touch; `pointercancel` cancels too (v1 already handles it).
- After the change, rerun the v1 e2e `interactions` suite to prove mouse behavior didn't regress, and add touch cases (section 12).

### 8.5 Focus timer on phone

v1 already computes from `endsAt` timestamps (good: survives the tab being throttled). Add: when the page becomes visible again, call `tick()` immediately so the display and phase are right at once; if the phone was locked across a phase change, beep once on return and show "Break started 3 min ago". Wake Lock is P2 (10.7).

## 9. PWA (P0)

**`manifest.webmanifest`:**
```json
{
  "name": "Timebox",
  "short_name": "Timebox",
  "start_url": "./?source=pwa",
  "scope": "./",
  "display": "standalone",
  "background_color": "<--bg light from tokens.css>",
  "theme_color": "<--surface light from tokens.css>",
  "icons": [
    { "src": "assets/icons/icon-192.png", "sizes": "192x192", "type": "image/png" },
    { "src": "assets/icons/icon-512.png", "sizes": "512x512", "type": "image/png" },
    { "src": "assets/icons/icon-maskable-512.png", "sizes": "512x512", "type": "image/png", "purpose": "maskable" }
  ],
  "shortcuts": [
    { "name": "Today", "url": "./?view=today" },
    { "name": "Quick add", "url": "./?action=add" }
  ]
}
```
Plus in `index.html`: `<link rel="manifest">`, `<meta name="theme-color">` for light and dark (`media=`), `<link rel="apple-touch-icon" href="assets/icons/apple-touch-icon.png">`, `<meta name="apple-mobile-web-app-capable" content="yes">`. Handle `?view=` and `?action=add` on startup.

**Icons:** `tools/make-icons.py` renders `assets/logo.svg` into the four PNGs using the existing headless-Chrome helper in `tools/e2e/cdp.py` (no new dependencies). Maskable icon: logo at 60 % size centered on a solid background (safe zone). Commit the PNGs.

**`sw.js` (classic script, no imports):**
- `const VERSION = '<same as TB.config.APP_VERSION>'`; cache name `timebox-<VERSION>`. Add a check in e2e that the two versions match.
- `install`: pre-cache an explicit list of every shell file (html, css, js, vendor, assets, manifest). Not a wildcard; Pages has no directory listing.
- `activate`: delete old `timebox-*` caches; `clients.claim()`.
- `fetch`: same-origin GET → cache-first, falling back to network; navigation requests → cached `index.html` when offline. **Never** intercept `googleapis.com` / `accounts.google.com` requests (pass through).
- **Update flow:** don't `skipWaiting()` automatically. When a new worker is `waiting`, the app shows a toast "Update available · Reload". On tap: tell storage to flush (save to IndexedDB + push if possible), `postMessage('skipWaiting')`, reload on `controllerchange`. This avoids reloading mid-edit.
- Register only when `location.protocol === 'https:'` or `localhost`. Never on `file://`.

**Install hint:** Android Chrome fires `beforeinstallprompt`; keep the event and show "Install app" in the ⋯ menu. iOS has no such event: when `isIOS && !isStandalone`, the guide shows "Share → Add to Home Screen" with one sentence on why: **on iOS, Safari can delete a website's stored data after about 7 days without a visit, but not an installed home-screen app's.** Drive sync protects the data either way; installing protects unsynced offline edits.

## 10. Other features (P1/P2, keep each small)

### 10.1 Today view (P1, default on phone)
A single scrolling list, not a grid:
1. **Now / next**: the current block with a progress bar and a Focus button, then the next block with "in 25 min".
2. **Today's goals** (day goals + week goals' state chips, max 5).
3. **Agenda**: today's blocks in order with tap-to-toggle done (checkbox, 44 px).
4. **Due & overdue tasks** with Schedule buttons.
5. **Free time left today** (v1 free-time function, from now to `day_end_hour`).
Desktop gets it too as a 4th view (`y` key), not default.

### 10.2 Weekly review (P1)
Opens from Goals → Week → **Review week**, and as a gentle banner on `week_start` day ("Review last week?", dismissible, once per week stored in settings key `last_review_week`). Steps on one scrolling page:
1. **Numbers:** planned vs done hours per category (reuse stats), goals done / missed.
2. **Unfinished goals:** each with *Carry to this week* (duplicate with the new `period_start`, same metric/target, parent kept) / *Drop* / *Leave*.
3. **Leftover blocks:** past blocks still `planned` → *Mark skipped*, *Move to inbox as task* (creates a task with the block's title, category, goal, estimate = length; marks the block skipped), or *Leave*. "Apply to all" per section.
4. **One line note** (stored in settings `review_notes[week_start]`, shown in next week's review).
No new tables needed.

### 10.3 3-day view (P1)
Same grid as week with 3 columns starting at the anchor; prev/next shifts by 3 days. View key `3`. Settings `last_view` allows `'3day'`, `'today'`, `'goals'` now; validate the setting (v1 `state.load` whitelists views, extend it). Remember the last calendar view **per device** in `localStorage` (phone and laptop want different defaults), falling back to the DB setting.

### 10.4 Search (P2)
`/` on desktop, ⋯ → Search on phone. One input, results grouped: Blocks (date, time), Tasks, Goals. SQL `LIKE '%' || ? || '%' ESCAPE '\'` on title and notes (escape `%`, `_`, `\` in the query), limit 50 per group, newest first. Tap → jump (open day and select block, open task, open goal). Recurring rules match by rule title and show "Recurring · every Monday".

### 10.5 Duplicate day / week (P2)
Day/week header ⋯ → **Copy this day to…** / **Copy this week to next week**. Copies non-recurring, non-cancelled blocks as `planned` with the same times, category, goal, notes; skips recurring occurrences (they already repeat). Show a preview count first; one Undo restores (delete the inserted ids).

### 10.6 Overdue badge (P2)
Inbox tab/button shows a count of open tasks with `due_date < today`. Overdue tasks sort to the top with a red date chip.

### 10.7 Wake lock (P2)
While the focus timer runs and the page is visible, request `navigator.wakeLock.request('screen')` if available; release on stop/pause; re-request on `visibilitychange`. Toggle in Settings ("Keep screen on during focus"), default on for phones.

## 11. Guide (P1, short and plain)

Goal: I (or anyone) understand the app in two minutes without reading the README.

### 11.1 Welcome tour
First launch on a device (`localStorage['tb.guide'] < GUIDE_VERSION`): 5 swipeable cards, each one sentence + a small illustration (simple SVG or a styled mini-mock, no images from the web). Skip button always visible.
1. **Plan in blocks.** "Give every hour a job. Drag on the calendar (long-press on phone) to make a block."
2. **Catch everything in the Inbox.** "Tasks wait here until you schedule them."
3. **Set goals.** "Goals say why. Link blocks to a goal and watch it fill up."
4. **Review weekly.** "Once a week: what got done, what carries over."
5. **Your data, your Drive.** "Everything is one SQLite file in your Google Drive. Works offline; syncs when it can."
Text differs by device where it matters (long-press vs drag; gestures vs keys), selected by `device.js`.
When I add features later, bump `GUIDE_VERSION` and show only a **"What's new"** card instead of the whole tour.

### 11.2 Guide page
⋯ → Guide (and `?` on desktop, which now opens the guide with the Shortcuts section expanded). Collapsible sections, each 3 to 6 short lines:
- Getting started (the 5 ideas above)
- Blocks: create, move, resize, done/skip, recurring (gestures **or** keys depending on device, both available via a toggle)
- Quick-add cheat sheet (the v1 table + `>goal`) with **tap-to-try** examples that fill the quick-add box
- Goals: horizons, metrics, what "at risk" means (one sentence, no formula)
- Weekly review
- Sync: "Saved on this device" vs "Synced to Drive", what the conflict dialog means and which option to pick, how to install on iPhone/Android
- Troubleshooting: "Sync paused" → tap the pill; "Read-only tab" → close other tab; "I edited on two devices offline" → Keep both, open the copy from Settings
- Keyboard shortcuts (desktop)
All text in `guide-content.js` as data (`[{ id, title, body: [...] }]`), rendered with `h()`, so adding a section is editing one array.

### 11.3 Empty states
Every empty list teaches one thing with one button:
- Goals (week): "No goals this week. Try: **10 h of RL research**" → button creates that example prefilled in the dialog (with my actual categories).
- Inbox: "Nothing here. Type a task without a time in quick-add, e.g. *Write lab report ~2h #os*."
- Today with no blocks: "Nothing planned. **Plan today**" → opens day view.

## 12. Tests

**`tests/tests.html` (pure):** `goals.js` (every invariant and case in 7.3), `decide()` sync table (all rows of 5.4), goal period math (`week` across `week_start`, month lengths incl. February in a leap year, `long` with/without due), quick-add `>goal` token (unique, none, ambiguous), next-free-slot finder, search escaping.

**`tools/e2e/` (extend the existing CDP suites, no new dependencies):**
- `test_mobile.py`: emulate 390×844, `hasTouch`, `isMobile`, DPR 3 via CDP `Emulation.setDeviceMetricsOverride` + `Emulation.setTouchEmulationEnabled`. Check: no horizontal scroll at 360 px; bottom nav visible; long-press creates a block; a quick swipe scrolls the grid and creates nothing; tap block opens the action sheet; inputs ≥ 16 px; screenshots of Today, 3-day, Goals, Inbox, a sheet, light + dark into `tools/e2e/out/`.
- `test_sync.py`: a **fake Drive** served by the e2e local server (same endpoints and fields as 5.3) and `TB.config.DRIVE_BASE` pointed at it in test mode (config value, default `https://www.googleapis.com`). Cover: first push creates the file; second device pulls; offline edit then online pushes; both-changed → conflict dialog → each of the 3 choices does exactly what it says; 401 → "Tap to reconnect" and data stays dirty; push during an edit keeps `dirty`. The Google sign-in popup itself is stubbed (fake token); say in the report that real Google auth was tested **manually on my phone**, not in CI.
- `test_pwa.py`: manifest parses, all icons exist with the right sizes, SW installs, page reloads offline from cache, update toast appears when `VERSION` changes.
- `test_goals.py`: create each metric type, link block/task/rule, progress numbers match a manual sum, carry-over in review.
- Rerun **all v1 suites**; every one must still pass. Add the new suites to `run_all.py`.

## 13. Build order and commits

Conventional commits. Run the relevant tests before each commit. **No push without my OK.**

| Step | Work | Commit |
|---|---|---|
| 0 | Read the code; run all v1 tests to get a green baseline; security checks 6.3 and 6.5 (**report results to me before continuing**). Make a copy of my real DB to `/tmp` and use only copies for migration tests. | (none) |
| 1 | `cache.js`, adapters interface, move v1 code into `adapter-fsaccess.js`, `adapter-local.js`, new `storage.js` orchestrator, Web Locks. v1 suites green. | `refactor(db): storage adapters and IndexedDB cache` |
| 2 | `adapter-gdrive.js`, `decide()`, conflict dialog, sync pill, onboarding rewrite, config placeholder, fake-Drive e2e. **Stop and ask me for the Client ID**, then test with real Drive on localhost. | `feat(sync): Google Drive sync with offline cache and conflict handling` |
| 3 | Migration path 5.6, conflict copies list, sign out. | `feat(sync): move existing database to Drive` |
| 4 | CSP, security fixes from step 0. | `fix(security): CSP and hardening for public hosting` |
| 5 | `mobile.css`, `nav.js`, `sheet.js`, topbar on phone, safe areas, 16 px inputs. | `feat(mobile): responsive shell, bottom nav and sheets` |
| 6 | `touch.js`, drag changes, action sheet, schedule-to-next-free-slot. | `feat(mobile): touch gestures on the calendar` |
| 7 | Manifest, icons, `sw.js`, update flow, install hint. | `feat(pwa): installable offline app` |
| — | **P0 done.** Tell me, give me the exact steps to test on my phone, and **ask before pushing** (pushing deploys to Pages). | |
| 8 | Migration v3, repo + recurrence changes, `domain/goals.js` + tests. | `feat(goals): schema and progress math` |
| 9 | Goals view, goal dialog, linking, `>goal` token. | `feat(goals): goals view and linking` |
| 10 | Today view, 3-day view. | `feat(ui): today agenda and 3-day view` |
| 11 | Weekly review. | `feat(goals): weekly review and carry-over` |
| 12 | Guide, tour, empty states. | `feat(guide): welcome tour, guide and empty states` |
| 13 | P2: search, duplicate, overdue badge, wake lock. | `feat: search, duplicate, overdue badge, wake lock` |
| 14 | README rewrite (section 14), all tests green, screenshots, console clean. | `docs: v2 readme` |
| 15 | Summary of built / skipped / deviations, then **ask me before `git push`**. | |

## 14. README changes

- Open it: the **Pages link first**, then "Install on your phone" (Android: menu → Install app; iPhone: Share → Add to Home Screen), then the old `file://` way as "offline local-file mode (desktop)".
- **Set up Drive sync** (the Google Cloud steps from section 6, numbered).
- **Moving from v1** (section 5.6, with the "never open the old file again" warning).
- **How sync works**, in plain words: saved on this device first, pushed to Drive a few seconds later; the conflict dialog and which button to pick; Drive version history as the backup.
- Gestures table (phone) next to the shortcuts table (desktop). Quick-add table + `>goal`.
- Goals: horizons, metrics, the at-risk rule in one sentence.
- **Known limits (updated):** no push notifications; whole-file sync (no row merge; why, from 5.5); the ~1-round-trip check-then-write window; Google sign-in needs a tap about once an hour of active use when syncing (token lifetime, no backend by design); iOS storage eviction if not installed; `file://` mode is desktop Chrome/Edge only and does not sync with Drive mode.
- Remove "No mobile" from the limits. 

## 15. Acceptance checklist (verify each, report pass/fail)

**Sync and storage**
- [ ] On my phone (Pages URL), I sign in once, the app finds `Timebox/timebox.sqlite`, and shows my real data.
- [ ] Edit on phone → within ~10 s the change is on Drive → laptop picks it up on focus with "Updated from Drive".
- [ ] Airplane mode on phone: app opens from the home screen, I edit, close it, reopen, edits are there; back online they push.
- [ ] Edit on laptop and phone while one is offline → conflict dialog; **Keep both** creates a conflict copy and loses nothing.
- [ ] Expired token → "Sync paused · Tap to connect", data kept, one tap fixes it.
- [ ] Two tabs on one device: second is read-only; "Use this tab" hands over cleanly.
- [ ] Migration from my v1 file: pre-migration backup exists, data identical after the move (block, task, rule, category counts match).
- [ ] `file://` local-file mode still works on desktop like v1.

**Security**
- [ ] No secret, token, or `.sqlite` anywhere in the repo or its history (or you told me what you found).
- [ ] No `innerHTML`-style sinks with user data. CSP active on Pages; sql.js and sign-in work under it.
- [ ] Token never written to any storage (check IndexedDB, localStorage, cookies in DevTools).

**Mobile + PWA**
- [ ] No horizontal scroll at 360 px on any view; all targets ≥ 44 px; no input zoom on iOS.
- [ ] Vertical scroll of the grid never creates a block; long-press does.
- [ ] Every action in the shortcuts table has a touch path.
- [ ] Installable on Android (install prompt) and iOS (Add to Home Screen), opens standalone, works offline.
- [ ] Update flow: new version → toast → reload with no lost edit.

**Goals + features**
- [ ] Each goal metric computes correctly against a manual sum; double-linked block counts once; at-risk triggers exactly when `done + remaining < target`.
- [ ] Recurring occurrences count toward their rule's goal; "only this" edits keep the goal.
- [ ] Weekly review carries goals and turns leftover blocks into inbox tasks.
- [ ] Today view, 3-day view, search, duplicate, overdue badge, wake lock work on phone and desktop.

**Guide**
- [ ] Tour shows once per device, Skip works, gestures vs keys match the device, "What's new" works after a `GUIDE_VERSION` bump.
- [ ] Every empty state has its one-tap example.

**Regression**
- [ ] `tests/tests.html` all green; `python3 tools/e2e/run_all.py` all green (v1 + new suites).
- [ ] `git status` clean; nothing pushed without my OK.
