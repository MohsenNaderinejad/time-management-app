"""Onboarding + file persistence: create, autosave, reopen, conflict dialog, missing and invalid files."""
import time
from common import CDP, PICKER_STUB, Checks, app_url, open_fs_panel

T = Checks("persistence")
c = CDP()
c.call("Page.addScriptToEvaluateOnNewDocument", source=PICKER_STUB + "window.TB_TEST_CONFIG = { GOOGLE_CLIENT_ID: '' };")  # test the unconfigured state
c.goto(app_url())
c.wait("document.querySelector('.onboarding-card button')", 15)
labels = c.js("[...document.querySelectorAll('.onboarding-card .onboarding-choice strong')].map(b=>b.textContent)")
T.check("onboarding: Drive / this device / local file", labels == ["Sync with Google Drive", "Keep it on this device only", "Use a local file"], labels)
T.check("onboarding: Drive not configured → disabled with a hint", c.js("document.querySelector('.onboarding-choice').disabled") and "README" in c.js("document.querySelector('.onboarding-choice').textContent"))
open_fs_panel(c)
labels = c.js("[...document.querySelectorAll('.onboarding-card .onboarding-actions button')].map(b=>b.textContent)")
T.check("onboarding: create / open / import buttons", labels == ["Create new database", "Open existing database", "Import a copy…"], labels)

c.js("[...document.querySelectorAll('.onboarding-card button')].find(b=>b.textContent.includes('Create')).click()")
c.wait("!document.getElementById('app').hidden")
T.check("create: 5 neutral seed categories", c.js("TB.repo.listCategories().map(c=>c.slug).join(',')") == "study,work,health,personal,other")
T.check("create: settings defaults", c.js("TB.repo.getSettings().day_start_hour === 7 && TB.repo.getSettings().slot_min === 15 && TB.repo.getSettings().week_start === 1"))

c.js("TB.repo.createBlock({date: TB.dates.today(), start_min: 540, end_min: 600, title: 'Test block'})")
c.wait("document.getElementById('save-pill').textContent.startsWith('Saved')", 5)
size = c.js("(async()=>(await (await (await navigator.storage.getDirectory()).getFileHandle('timebox.sqlite')).getFile()).size)()")
T.check("autosave: file written", size > 0, size)

c.goto(app_url())
c.wait("!document.getElementById('app').hidden", 10)
T.check("reopen: data restored from the stored handle", c.js("TB.repo.countBlocks()") == 1)
T.check("reopen: foreign_keys on", c.js("TB.sqlite.get('PRAGMA foreign_keys').foreign_keys") == 1)

# Another writer touches the file, then a local change must raise the conflict dialog.
c.js("""(async()=>{const h=await (await navigator.storage.getDirectory()).getFileHandle('timebox.sqlite');
 const bytes=new Uint8Array(await (await h.getFile()).arrayBuffer()); await new Promise(r=>setTimeout(r,20));
 const w=await h.createWritable(); await w.write(bytes); await w.close(); })()""")
c.js("TB.repo.createBlock({date: TB.dates.today(), start_min: 600, end_min: 660, title: 'Second'})")
c.wait("document.querySelector('dialog.dlg[open]')", 5)
buttons = c.js("[...document.querySelectorAll('dialog.dlg[open] .dlg-foot button')].map(b=>b.textContent)")
T.check("conflict: dialog instead of silent overwrite", buttons == ["Reload from disk", "Save my version as copy…", "Overwrite disk"], buttons)
c.js("[...document.querySelectorAll('dialog.dlg[open] .dlg-foot button')].find(b=>b.textContent==='Overwrite disk').click()")
c.wait("document.getElementById('save-pill').textContent.startsWith('Saved')", 5)
T.check("conflict: overwrite saves", True)

c.js("(async()=>{await (await navigator.storage.getDirectory()).removeEntry('timebox.sqlite')})()")
c.goto(app_url())
c.wait("document.querySelector('.onboarding-msg')", 8)
T.check("missing file: 'File moved or deleted'", "File moved or deleted" in c.js("document.querySelector('.onboarding-msg').textContent"))

c.js("""(async()=>{const h=await (await navigator.storage.getDirectory()).getFileHandle('junk.sqlite',{create:true});
 const w=await h.createWritable(); await w.write('hello not sqlite'); await w.close(); window.__pick.open='junk.sqlite'})()""")
c.js("[...document.querySelectorAll('.onboarding-card button')].find(b=>b.textContent.includes('Open')).click()")
time.sleep(0.5)
T.check("invalid file: 'Not a Timebox database'", "Not a Timebox database" in (c.js("(document.querySelector('.onboarding-msg')||{}).textContent") or ""))
T.finish(c)
