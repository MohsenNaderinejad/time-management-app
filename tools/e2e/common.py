"""Shared helpers for the e2e suites: a local static server, app boot with a seeded DB, checks."""
import functools, http.server, os, sys, threading, time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from cdp import CDP, PICKER_STUB  # noqa: E402
from fake_drive import FAKE  # noqa: E402

ROOT = Path(__file__).resolve().parents[2]
OUT = Path(__file__).resolve().parent / "out"   # screenshots (git-ignored)

_base = None
_srv = None
SW_EXTRA = ""  # test_pwa: appended to sw.js to simulate a new version


def base_url():
    """Serve the repo on a free localhost port (once per process). The picker stub needs a real
    origin for the Origin Private File System, which file:// does not have."""
    global _base, _srv
    if _base is None:
        class Quiet(http.server.SimpleHTTPRequestHandler):
            def log_message(self, *args):
                pass

            def do_GET(self):
                if self.path.startswith("/fake-drive/"): return FAKE.handle(self, "GET")
                if SW_EXTRA and self.path.split("?")[0] == "/sw.js":
                    body = (ROOT / "sw.js").read_bytes() + SW_EXTRA.encode()
                    self.send_response(200)
                    self.send_header("Content-Type", "text/javascript")
                    self.send_header("Content-Length", str(len(body)))
                    self.end_headers()
                    return self.wfile.write(body)
                super().do_GET()

            def do_POST(self): FAKE.handle(self, "POST")
            def do_PATCH(self): FAKE.handle(self, "PATCH")
            def do_DELETE(self): FAKE.handle(self, "DELETE")
        handler = functools.partial(Quiet, directory=str(ROOT))
        srv = _srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler)
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        _base = f"http://127.0.0.1:{srv.server_address[1]}/"
    return _base


def app_url():
    return base_url() + "index.html"


# The suites were written against these 8 categories (ids 1-8); new files start with a neutral set instead.
DEMO_CATEGORIES = r"""
(() => {
  TB.sqlite.run('DELETE FROM categories');
  [['Internship/SOC', 'soc', '#e5484d'], ['Algorithm Design', 'algo', '#3b82f6'], ['Operating Systems', 'os', '#0d9488'], ['Graph Theory', 'graph', '#8b5cf6'],
   ['Bioinformatics', 'bio', '#22a046'], ['RL Research', 'rl', '#d97706'], ['Personal', 'personal', '#e0478a'], ['Other', 'other', '#64748b']]
    .forEach(([n, s, col], i) => TB.sqlite.run('INSERT INTO categories (id, name, slug, color, sort_order, created_at) VALUES (?,?,?,?,?,?)', [i + 1, n, s, col, i, TB.dates.stamp()]));
  TB.bus.emit('data:changed');
})()
"""

SEED = r"""
(() => {
  const D = TB.dates, t = D.today(), ws = D.startOfWeek(t, 1), R = TB.repo;
  const cat = (s) => TB.repo.listCategories().find(c => c.slug === s).id;
  R.createBlock({ date: t, start_min: 540, end_min: 660, title: 'OS study: scheduling', category_id: cat('os') });
  R.createBlock({ date: t, start_min: 600, end_min: 690, title: 'Read PPO paper', category_id: cat('rl'), status: 'done' });
  R.createBlock({ date: t, start_min: 690, end_min: 720, title: 'Lunch', category_id: cat('personal') });
  R.createBlock({ date: t, start_min: 780, end_min: 795, title: 'Email', category_id: cat('other') });
  R.createBlock({ date: D.addDays(ws, 1), start_min: 840, end_min: 960, title: 'Graph theory problem set', category_id: cat('graph'), status: 'skipped' });
  R.createBlock({ date: D.addDays(ws, 2), start_min: 480, end_min: 600, title: 'Algo lecture', category_id: cat('algo'), notes: 'Ch. 15 dynamic programming' });
  R.createBlock({ date: D.addDays(ws, 3), start_min: 300, end_min: 360, title: 'Early run', category_id: cat('personal') });
  R.createBlock({ date: D.addDays(ws, 4), start_min: 600, end_min: 720, title: 'BLAST alignment lab', category_id: cat('bio') });
  R.createRule({ title: 'SOC shift', category_id: cat('soc'), rrule: 'FREQ=WEEKLY;INTERVAL=1;BYDAY=MO,WE;WKST=MO', start_min: 780, end_min: 1020, dtstart: D.addDays(ws, -14) });
  R.createTask({ title: 'Write lab report', category_id: cat('os'), estimate_min: 120, priority: 3, notes: 'Intro, method, results. Cite the OS book.' });
  R.createTask({ title: 'Read chapter 3', category_id: cat('graph'), due_date: D.addDays(t, -1), priority: 2 });
  R.createTask({ title: 'Reproduce DQN baseline', category_id: cat('rl'), estimate_min: 180, due_date: D.addDays(t, 5), priority: 1 });
})()
"""


def click_button(c, text):
    c.js(f"[...document.querySelectorAll('.onboarding-card button')].find(b=>b.textContent.includes({text!r})).click()")


def open_fs_panel(c):
    """Onboarding → 'Use a local file' (the v1 create/open/import flow)."""
    c.wait("document.querySelector('.onboarding-card button')", 15)
    click_button(c, "Use a local file")
    c.wait("[...document.querySelectorAll('.onboarding-card button')].some(b=>b.textContent.includes('Create new database'))", 5)


def boot(seed=True, width=1400, height=900, theme=None):
    """Open the app with stubbed file pickers, create a fresh DB, optionally seed demo data."""
    c = CDP(width=width, height=height)
    c.call("Page.addScriptToEvaluateOnNewDocument", source=PICKER_STUB)
    c.goto(app_url())
    open_fs_panel(c)
    c.js("[...document.querySelectorAll('.onboarding-card button')].find(b=>b.textContent.includes('Create')).click()")
    c.wait("!document.getElementById('app').hidden")
    c.js(DEMO_CATEGORIES)
    if seed:
        c.js(SEED)
    if theme:
        c.js(f"TB.repo.setSettings({{theme:'{theme}'}})")
    time.sleep(0.4)
    return c


def shot(c, name):
    OUT.mkdir(exist_ok=True)
    c.shot(str(OUT / name))


class Checks:
    """Collects PASS/FAIL lines; finish() also fails on console errors and sets the exit code."""

    def __init__(self, name):
        self.name, self.results = name, {}

    def check(self, label, cond, extra=""):
        self.results[label] = bool(cond)
        print(("PASS " if cond else "FAIL ") + label + ("" if cond or extra == "" else f"  {extra}"), flush=True)

    def finish(self, c=None):
        if c is not None:
            c.drain()
            errs = c.console_errors()
            self.check("console has no errors or warnings", not errs, errs)
            c.close()
        ok = sum(self.results.values())
        print(f"SUMMARY {self.name}: {ok}/{len(self.results)}", flush=True)
        sys.exit(0 if ok == len(self.results) else 1)
