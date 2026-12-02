"""PWA: manifest, icons, version stamp, service worker install, update toast, offline reload, URL shortcuts."""
import json, re, struct, subprocess, sys, time
import common
from common import CDP, Checks, ROOT, app_url, base_url, click_button

T = Checks("pwa")

man = json.loads((ROOT / "manifest.webmanifest").read_text())
T.check("manifest: name, relative start_url and scope, standalone", man["name"] == "Timebox" and man["start_url"].startswith("./") and man["scope"] == "./" and man["display"] == "standalone")
def png_size(rel): return struct.unpack(">II", (ROOT / rel).read_bytes()[16:24])
for ic in man["icons"] + [{"src": "assets/icons/apple-touch-icon.png", "sizes": "180x180"}]:
    w, h = map(int, ic["sizes"].split("x"))
    T.check(f"icon {ic['src']} is {w}×{h}", (ROOT / ic["src"]).is_file() and png_size(ic["src"]) == (w, h))
T.check("manifest: has a maskable icon", any(i.get("purpose") == "maskable" for i in man["icons"]))

sw = (ROOT / "sw.js").read_text()
cfg = (ROOT / "js" / "config.js").read_text()
T.check("sw.js VERSION = TB.config.APP_VERSION", re.search(r"const VERSION = '([^']+)'", sw)[1] == re.search(r"APP_VERSION: '([^']+)'", cfg)[1])
r = subprocess.run([sys.executable, str(ROOT / "tools" / "stamp-sw.py"), "--check"], capture_output=True, text=True)
T.check("sw.js precache list and hash are current (else run tools/stamp-sw.py)", r.returncode == 0, (r.stdout + r.stderr).strip())
files = re.findall(r"^  '(\./[^']*)',$", sw, re.M)

c = CDP(width=390, height=844)
c.goto(app_url())
c.wait("document.querySelector('.onboarding-card button')", 15)
click_button(c, "Keep it on this device only")
c.wait("!document.getElementById('app').hidden", 10)
c.wait("!!navigator.serviceWorker.controller", 15)
T.check("service worker installed and controls the page", True)
n = c.js("caches.keys().then(async (ks) => (await (await caches.open(ks.find((k) => k.startsWith('timebox-')))).keys()).length)")
T.check("precache holds every shell file", n == len(set(files)), (n, len(files)))
time.sleep(1)
T.check("no update toast on first install", "Update available" not in c.js("document.getElementById('toasts').textContent"))

# A new sw.js on the server → update toast → Reload swaps worker and reloads the page.
c.js("window.__before = 1")
common.SW_EXTRA = "\n// simulated new version\n"
c.js("navigator.serviceWorker.getRegistration().then((r) => r.update())")
c.wait("document.getElementById('toasts').textContent.includes('Update available')", 15)
T.check("new version → 'Update available' toast", True)
c.js("[...document.querySelectorAll('#toasts button')].find((b) => b.textContent === 'Reload').click()")
c.wait("window.__before === undefined && document.getElementById('app') && !document.getElementById('app').hidden", 15)
T.check("Reload activates the new worker and reloads into the app", True)
common.SW_EXTRA = ""

# Offline: stop the server entirely, then load from the cache.
time.sleep(1)
common._srv.shutdown(); common._srv.server_close()
c.goto(base_url() + "?source=pwa")
c.wait("document.getElementById('app') && !document.getElementById('app').hidden", 15)
T.check("offline: start_url (./?source=pwa) loads from the cache", True)
time.sleep(0.5)
c.goto(base_url() + "?view=month")
c.wait("document.getElementById('app') && !document.getElementById('app').hidden", 15)
time.sleep(0.4)
T.check("?view=month opens the month view", c.js("TB.state.view") == "month")
T.check("the shortcut parameter is removed from the URL", "view=" not in c.js("location.href"))
T.check("no console errors", not [e for e in c.console_errors() if "ERR_CONNECTION_REFUSED" not in e and "Failed to fetch" not in e], c.console_errors())
T.finish(c)
