"""Drive sync against a fake Drive (same endpoints/fields as the real API) and a stubbed Google sign-in.
Real Google auth is tested by hand on a phone, not here."""
import sqlite3, tempfile, time
from common import CDP, Checks, app_url, click_button
from fake_drive import FAKE, STUB

T = Checks("sync")


def device(label):
    c = CDP()
    c.call("Page.addScriptToEvaluateOnNewDocument", source=STUB + f"localStorage.setItem('tb.device', {label!r});")
    c.goto(app_url())
    c.wait("document.querySelector('.onboarding-card button')", 15)
    return c


def titles_in(data):
    """Block titles inside a .sqlite byte string (read with Python's sqlite3)."""
    with tempfile.NamedTemporaryFile(suffix=".sqlite") as f:
        f.write(data); f.flush()
        con = sqlite3.connect(f.name)
        try: return {r[0] for r in con.execute("SELECT title FROM blocks")}
        finally: con.close()


def drive_titles():
    return titles_in(FAKE.by_role("db")[0]["data"])


def add(c, title):
    c.js(f"TB.repo.createBlock({{date: TB.dates.today(), start_min: 60, end_min: 90, title: {title!r}}})")


def pill(c):
    return c.js("document.getElementById('save-pill').textContent")


def titles(c):
    return set(c.js("TB.sqlite.all('SELECT title FROM blocks').map(r=>r.title)"))


def wait_synced(c):
    c.wait("document.getElementById('save-pill').textContent.startsWith('Synced')", 10)


# ---- first device creates the file ----
A = device("Laptop")
click_button(A, "Sync with Google Drive")
A.wait("[...document.querySelectorAll('.onboarding-card button')].some(b=>b.textContent.includes('Create Timebox/timebox.sqlite'))", 5)
click_button(A, "Create Timebox/timebox.sqlite")
A.wait("!document.getElementById('app').hidden", 10)
dbs, folders = FAKE.by_role("db"), FAKE.by_role("folder")
T.check("first push creates Timebox/timebox.sqlite", len(dbs) == 1 and dbs[0]["name"] == "timebox.sqlite" and len(folders) == 1
        and folders[0]["name"] == "Timebox" and dbs[0]["parents"] == [folders[0]["id"]], (dbs, folders))
A.js("TB.adapters.gdrive.pushDelay = 300")
add(A, "From laptop")
wait_synced(A)
T.check("edit is pushed after the debounce", "From laptop" in drive_titles())
meta = A.js("TB.cache.get('state','meta')")
T.check("token never stored", "fake" not in str(meta) and A.js("JSON.stringify(Object.assign({}, localStorage))").find("fake") < 0, meta)

# ---- second device finds and pulls it ----
B = device("Phone")
click_button(B, "Sync with Google Drive")
B.wait("!document.getElementById('app').hidden", 10)
T.check("second device pulls the file", "From laptop" in titles(B))
B.js("TB.config.SYNC_CHECK_MS = 1e9")  # B's own polling would race the scripted scenarios below (e.g. the deleted-file 404)

# ---- offline edit, then online ----
B.call("Network.emulateNetworkConditions", offline=True, latency=0, downloadThroughput=-1, uploadThroughput=-1)
add(B, "Offline edit")
B.js("TB.storage.flush()")
T.check("offline: pill says it will sync", pill(B) == "Offline · will sync", pill(B))
T.check("offline: change kept and dirty", B.js("TB.cache.get('state','meta')")["dirty"] is True)
B.call("Network.emulateNetworkConditions", offline=False, latency=0, downloadThroughput=-1, uploadThroughput=-1)
B.js("window.dispatchEvent(new Event('online'))")
wait_synced(B)
T.check("online: offline edit pushed", "Offline edit" in drive_titles())

A.js("window.dispatchEvent(new Event('focus'))")
A.wait("TB.sqlite.all('SELECT title FROM blocks').some(r=>r.title==='Offline edit')", 5)
A.wait("document.getElementById('toasts').textContent.includes('Updated from Drive')", 3)  # the toast follows the data by a tick
T.check("other device pulls on focus with a toast", "Updated from Drive" in A.js("document.getElementById('toasts').textContent"))

# ---- periodic check: no focus event needed (interval shortened for the test) ----
orig_check = A.js("TB.config.SYNC_CHECK_MS")
A.js("TB.config.SYNC_CHECK_MS = 1000")
add(B, "Seen by the timer"); B.js("TB.storage.flush()"); wait_synced(B)
A.wait("TB.sqlite.all('SELECT title FROM blocks').some(r=>r.title==='Seen by the timer')", 8)
T.check("periodic check pulls another device's change without focus", True)
A.js("TB.dom.modal({title: 'x', build(d) {}}); 0"); time.sleep(0.2)
add(B, "Not under a dialog"); B.js("TB.storage.flush()"); wait_synced(B)
time.sleep(3)
T.check("periodic check waits while a dialog is open", not A.js("TB.sqlite.all('SELECT title FROM blocks').some(r=>r.title==='Not under a dialog')"))
A.js("document.querySelector('dialog[open]').close('')")
A.wait("TB.sqlite.all('SELECT title FROM blocks').some(r=>r.title==='Not under a dialog')", 8)
T.check("…and pulls once the dialog closes", True)
A.js(f"TB.config.SYNC_CHECK_MS = {orig_check}")


# ---- conflicts: both changed ----
def conflict(n):
    A.js("TB.adapters.gdrive.pushDelay = 1e9")
    add(A, f"A side {n}")
    add(B, f"B side {n}")
    B.js("TB.storage.flush()")
    A.js("void TB.storage.flush()")
    A.wait("document.querySelector('dialog[open]') && document.querySelector('dialog[open]').textContent.includes('both changed')", 5)
    return A.js("document.querySelector('dialog[open]').textContent")


def pick(label):
    A.js(f"[...document.querySelectorAll('dialog[open] .dlg-foot button')].find(b=>b.textContent.startsWith({label!r})).click()")


txt = conflict(1)
T.check("conflict: dialog shows counts and the last writer", "blocks" in txt and "(Phone)" in txt, txt)
pick("Keep both")
A.wait("document.getElementById('toasts').textContent.includes('Kept both')", 5)
copies = FAKE.by_role("conflict")
T.check("keep both: conflict copy holds this device's version", len(copies) == 1 and "A side 1" in titles_in(copies[0]["data"])
        and copies[0]["name"].startswith("timebox-conflict-Laptop-"), [c["name"] for c in copies])
T.check("keep both: Drive's version loaded here", "B side 1" in titles(A) and "A side 1" not in titles(A))

conflict(2)
pick("Keep this device")
wait_synced(A)
T.check("keep mine: Drive overwritten with this device's version", "A side 2" in drive_titles() and "B side 2" not in drive_titles())

B.js("window.dispatchEvent(new Event('focus'))")
B.wait("TB.sqlite.all('SELECT title FROM blocks').some(r=>r.title==='A side 2')", 5)
conflict(3)
pick("Use Drive")
A.wait("TB.sqlite.all('SELECT title FROM blocks').some(r=>r.title==='B side 3')", 5)
T.check("use Drive's: local unsynced change discarded", "A side 3" not in titles(A) and "A side 3" not in drive_titles())

# ---- expired token ----
FAKE.token = "rotated"
add(A, "After expiry")
A.js("TB.storage.flush()")
T.check("401: pill asks to reconnect", pill(A) == "Sync paused · Tap to reconnect", pill(A))
T.check("401: data stays dirty", A.js("TB.cache.get('state','meta')")["dirty"] is True)
A.js("window.__fakeToken = 'rotated'")
A.js("document.querySelector('#save-pill button').click()")
wait_synced(A)
T.check("401: one tap reconnects and pushes", "After expiry" in drive_titles())

# ---- an edit during a push keeps dirty and is pushed next ----
FAKE.delay, p0 = 1.0, FAKE.patches
add(A, "Before upload")
A.js("void TB.storage.flush()")
time.sleep(0.4)
add(A, "During upload")
for _ in range(100):
    if A.js("TB.cache.get('state','meta').then(m=>m.dirty)") is False: break
    time.sleep(0.1)
FAKE.delay = 0
time.sleep(0.5)
T.check("push during an edit: second upload carries the edit", FAKE.patches == p0 + 2 and {"Before upload", "During upload"} <= drive_titles(), FAKE.patches - p0)

# ---- conflict copies in Settings ----
copies = A.js("TB.storage.listCopies().then(f=>f.map(x=>x.name))")
T.check("conflict copies: listed", len(copies) == 1 and copies[0].startswith("timebox-conflict-"), copies)
A.js("void TB.storage.listCopies().then(f=>TB.storage.previewCopy(f[0]))")
A.wait("document.querySelector('dialog[open]')", 5)
T.check("conflict copies: read-only preview shows counts", "blocks" in A.js("document.querySelector('dialog[open]').textContent"))
A.js("document.querySelector('dialog[open] .dlg-foot button').click()")
A.js("void TB.storage.listCopies().then(f=>TB.storage.deleteCopy(f[0]))")
A.wait("document.querySelector('dialog[open]')", 5)
A.js("[...document.querySelectorAll('dialog[open] .dlg-foot button')].find(b=>b.textContent==='Delete').click()")
time.sleep(0.5)
T.check("conflict copies: delete removes it from Drive", FAKE.by_role("conflict") == [])

# ---- sign out, keep the local copy ----
A.js("void TB.storage.signOut()")
A.wait("document.querySelector('dialog[open]') && document.querySelector('dialog[open]').textContent.includes('Signed out')", 5)
A.js("[...document.querySelectorAll('dialog[open] .dlg-foot button')].find(b=>b.textContent==='Cancel').click()")
time.sleep(0.2)
T.check("sign out: data kept, sync paused", pill(A) == "Sync paused · Tap to connect" and "During upload" in titles(A), pill(A))

# ---- moving a v1 local file into Drive (fresh Drive) ----
from common import PICKER_STUB, open_fs_panel  # noqa: E402
FAKE.reset()
V = CDP()
V.call("Page.addScriptToEvaluateOnNewDocument", source=PICKER_STUB + STUB)
V.goto(app_url())
open_fs_panel(V)
click_button(V, "Create new database")
V.wait("!document.getElementById('app').hidden", 10)
add(V, "My v1 block")
time.sleep(1.5)
r = V.js("TB.storage.switchToDrive()")
T.check("v1 → Drive: uploaded as Timebox/timebox-sync.sqlite", r["from"] == "fsaccess" and FAKE.by_role("db")[0]["name"] == "timebox-sync.sqlite" and "My v1 block" in drive_titles(), r)
T.check("v1 → Drive: mode is gdrive, fs handle kept", V.js("TB.cache.get('state','meta').then(m=>m.mode)") == "gdrive" and V.js("TB.cache.get('handles','main').then(h=>!!h)") is True)
T.check("v1 → Drive: counts identical", titles(V) == drive_titles())
V.goto(app_url())
V.wait("!document.getElementById('app').hidden", 10)
T.check("v1 → Drive: reopens in Drive mode", V.js("TB.storage.mode") == "gdrive" and "My v1 block" in titles(V))
V.close()

# ---- moving into Drive when Drive already has a Timebox file (replace, same file id) ----
fid = FAKE.by_role("db")[0]["id"]
W = CDP()
W.call("Page.addScriptToEvaluateOnNewDocument", source=PICKER_STUB + STUB)
W.goto(app_url())
W.wait("document.querySelector('.onboarding-card button')", 15)
click_button(W, "Keep it on this device only")
W.wait("!document.getElementById('app').hidden", 10)
add(W, "Device-only block")
W.js("window.__sw = TB.storage.switchToDrive(); 0")
W.wait("document.querySelector('dialog[open]') && document.querySelector('dialog[open]').textContent.includes('already has')", 5)
W.js("[...document.querySelectorAll('dialog[open] .dlg-foot button')].find(b=>b.textContent==='Replace it').click()")
r = W.js("window.__sw")
T.check("switch with an existing file: replaced in place", r["from"] == "local" and [f["id"] for f in FAKE.by_role("db")] == [fid]
        and "Device-only block" in drive_titles() and "My v1 block" not in drive_titles(), r)
W.close()

# ---- an older file in Drive: the untouched copy is uploaded before the migrated file replaces it ----
import base64
old = base64.b64decode(B.js("""(()=>{ const db = TB.sqlite.load(); db.exec(TB.schema.MIGRATIONS[0].up);
  db.run("INSERT INTO schema_version VALUES (1, 'x')");
  db.run("INSERT INTO blocks (date, start_min, end_min, title, created_at, updated_at) VALUES ('2026-12-01', 60, 90, 'Old drive block', 'x', 'x')");
  const b = db.export(); db.close(); let s = ''; for (const x of b) s += String.fromCharCode(x); return btoa(s); })()"""))
FAKE._set(FAKE.by_role("db")[0]["id"], old)
B.js("TB.adapters.gdrive.pushDelay = 300; TB.storage.syncNow()")
B.wait("TB.sqlite.all('SELECT title FROM blocks').some(r=>r.title==='Old drive block')", 8)
wait_synced(B)
name = "timebox-pre-v2-" + B.js("TB.dates.today()") + ".sqlite"
copies = [f for f in FAKE.by_role("conflict") if f["name"] == name]
T.check("pre-migration copy uploaded to Drive, untouched", len(copies) == 1 and copies[0]["data"] == old, [f["name"] for f in FAKE.by_role("conflict")])
with tempfile.NamedTemporaryFile(suffix=".sqlite") as f:
    f.write(FAKE.by_role("db")[0]["data"]); f.flush()
    v = sqlite3.connect(f.name).execute("SELECT max(version) FROM schema_version").fetchone()[0]
T.check("then the migrated file is pushed", v == B.js("TB.schema.LATEST"), v)

# Chrome logs the fake 401 responses as resource errors; anything else is a real failure.
for name, c in (("A", A), ("B", B)):
    c.drain()
    errs = [e for e in c.console_errors() if "status of 401" not in e]
    T.check(f"device {name}: console clean", not errs, errs)
B.close()
A.close()
T.finish()
