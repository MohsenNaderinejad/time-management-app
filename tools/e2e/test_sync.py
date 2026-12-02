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
T.check("other device pulls on focus with a toast", "Updated from Drive" in A.js("document.getElementById('toasts').textContent"))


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

# Chrome logs the fake 401 responses as resource errors; anything else is a real failure.
for name, c in (("A", A), ("B", B)):
    c.drain()
    errs = [e for e in c.console_errors() if "status of 401" not in e]
    T.check(f"device {name}: console clean", not errs, errs)
B.close()
A.close()
T.finish()
