"""v2 storage: 'local' mode (IndexedDB only), reopen from the cache, one writer tab per device."""
import time
from common import CDP, Checks, app_url

T = Checks("storage")
c = CDP()
c.goto(app_url())
c.wait("document.querySelector('.onboarding-card button')", 15)
c.js("TB.storage.startLocal()")
c.wait("!document.getElementById('app').hidden")
T.check("local: starts with the neutral seed categories", c.js("TB.repo.listCategories().map(x => x.slug).join()") == "study,work,health,personal,other")
c.js("TB.repo.createBlock({date: TB.dates.today(), start_min: 540, end_min: 600, title: 'Local block'})")
c.wait("document.getElementById('save-pill').textContent.startsWith('Saved')", 5)
time.sleep(0.3)
meta = c.js("TB.cache.get('state','meta')")
T.check("local: meta saved, nothing dirty", meta["mode"] == "local" and meta["dirty"] is False, meta)

c.goto(app_url())
c.wait("!document.getElementById('app').hidden", 10)
T.check("local: reopens from the cache without onboarding", c.js("TB.repo.countBlocks()") == 1)
T.check("first tab is the writer", c.js("TB.storage.readOnly") is False)

t2 = c.new_tab(app_url())
t2.wait("!document.getElementById('app').hidden", 10)
T.check("second tab: read-only", t2.js("TB.storage.readOnly") is True)
T.check("second tab: writes refused", "read-only" in t2.js("(()=>{try{TB.repo.createBlock({date:TB.dates.today(),start_min:60,end_min:120,title:'x'});return 'wrote'}catch(e){return e.message}})()"))
T.check("second tab: banner offers takeover", "Use this tab instead" in t2.js("document.getElementById('toasts').textContent"))

c.js("TB.repo.createBlock({date: TB.dates.today(), start_min: 600, end_min: 660, title: 'Before handover'})")
t2.js("void TB.storage.takeOver()")
time.sleep(0.5)
t2.wait("TB.repo && !document.getElementById('app').hidden && TB.storage.readOnly === false", 10)
T.check("takeover: second tab becomes the writer", t2.js("TB.storage.readOnly") is False)
T.check("takeover: first tab flushed its last change", t2.js("TB.repo.countBlocks()") == 2, t2.js("TB.repo.countBlocks()"))
T.check("takeover: first tab is now read-only", c.js("TB.storage.readOnly") is True)
T.finish(c)
