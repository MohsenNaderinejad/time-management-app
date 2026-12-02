"""The real file:// entry point loads with the network off: no outside requests, SQLite starts, no console noise."""
from common import CDP, ROOT, Checks

T = Checks("offline")
c = CDP()
c.call("Network.enable")
c.call("Network.emulateNetworkConditions", offline=True, latency=0, downloadThroughput=-1, uploadThroughput=-1)
c.goto((ROOT / "index.html").as_uri())
c.wait("document.querySelector('.onboarding-card button')", 15)
T.check("onboarding renders on file:// offline", c.js("document.querySelectorAll('.onboarding-card .onboarding-choice').length") == 3)
T.check("sql.js starts from the embedded base64 WASM", c.js("TB.sqlite.load().exec('select sqlite_version()')[0].values[0][0]").startswith("3."))
T.check("file pickers available (Chrome/Edge)", c.js("typeof showSaveFilePicker === 'function'"))
T.check("CSP meta is active", "wasm-unsafe-eval" in (c.js("document.querySelector('meta[http-equiv=Content-Security-Policy]').content") or ""))
c.js("TB.storage.startLocal()")
c.wait("!document.getElementById('app').hidden", 10)
c.js("TB.repo.createBlock({date: TB.dates.today(), start_min: 540, end_min: 600, title: 'file block'})")
c.wait("document.getElementById('save-pill').textContent.startsWith('Saved')", 5)
T.check("file:// under CSP: app opens and saves (this-device mode)", c.js("TB.repo.countBlocks()") == 1)
reqs = [e["params"]["request"]["url"] for e in c.events if e.get("method") == "Network.requestWillBeSent"]
outside = [u for u in reqs if not u.startswith(("file://", "data:"))]
T.check("no network requests outside file://", not outside, outside)
T.finish(c)
