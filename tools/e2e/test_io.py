"""Persistence edge cases: silent reload on focus, import (with counts), export, snapshot restore, Save as."""
import json, time
from common import Checks, app_url, boot, shot

T = Checks("io")
c = boot()
J = c.js
time.sleep(1.6)  # let autosave finish
n0 = J("TB.repo.countBlocks()")
# external writer: a modified copy with one extra block written to the same file, then window focus
J("""(async()=>{
  const h = await (await navigator.storage.getDirectory()).getFileHandle('timebox.sqlite');
  const db = TB.sqlite.load(new Uint8Array(await (await h.getFile()).arrayBuffer()));
  db.run("INSERT INTO blocks (date,start_min,end_min,title,created_at,updated_at) VALUES (date('now','localtime'),60,120,'From other laptop','x','x')");
  await new Promise(r=>setTimeout(r,30));
  const w = await h.createWritable(); await w.write(db.export()); await w.close(); db.close();
})()""")
J("window.dispatchEvent(new Event('focus'))"); time.sleep(0.6)
T.check('focus: silent reload when file changed and nothing pending', J("TB.repo.countBlocks()") == n0 + 1, J("TB.repo.countBlocks()"))
T.check('focus: toast', 'Reloaded changes from disk' in J("document.getElementById('toasts').textContent"))
# import replace
J("""window.__imp = (()=>{ const db = TB.sqlite.load(); TB.schema.migrate(db); TB.schema.seed(db);
  db.run("INSERT INTO blocks (date,start_min,end_min,title,created_at,updated_at) VALUES ('2026-01-01',60,120,'Imported','x','x')");
  const f = new File([db.export()], 'other.sqlite'); db.close(); return f; })()""")
J("void TB.storage.importReplace(window.__imp)"); time.sleep(0.4)
txt = J("document.querySelector('dialog[open] .dlg-text').textContent")
T.check('import: confirm shows both block counts', f'{n0+1} blocks' in txt and 'other.sqlite: 1 blocks' in txt, txt)
J("[...document.querySelectorAll('dialog[open] .dlg-foot button')].find(b=>b.textContent==='Replace').click()"); time.sleep(1.8)
T.check('import: replaced', J("TB.repo.countBlocks()") == 1 and J("TB.repo.blocksInRange('2026-01-01','2026-01-01')[0].title") == 'Imported')
size = J("(async()=>(await (await (await navigator.storage.getDirectory()).getFileHandle('timebox.sqlite')).getFile()).size)()")
T.check('import: written to the main file', size > 0)
# not-a-timebox import
J("void TB.storage.importReplace(new File(['nope'], 'x.sqlite'))"); time.sleep(0.3)
T.check('import: non-timebox rejected', 'not a Timebox database' in J("document.querySelector('dialog[open] .dlg-text').textContent"))
c.key('Escape', vk=27); time.sleep(0.2)
# export does not throw
J("TB.storage.exportFile()"); T.check('export: no error', True)
# snapshot restore (today's snapshot was taken on first save: the seeded DB)
snaps = J("TB.storage.listSnapshots().then(s=>s.map(x=>x.blocks))")
J("void TB.storage.restoreSnapshot(TB.dates.today())"); time.sleep(0.3)
J("[...document.querySelectorAll('dialog[open] .dlg-foot button')].find(b=>b.textContent==='Replace').click()"); time.sleep(0.4)
T.check('snapshot: restored', J("TB.repo.countBlocks()") == snaps[0], (snaps, J("TB.repo.countBlocks()")))
# save as
J("window.__pick.save='copy.sqlite'"); J("void TB.storage.saveAs()"); time.sleep(0.6)
T.check('save as: switched file', J("TB.storage.fileName") == 'copy.sqlite')
c.goto(app_url()); c.wait("!document.getElementById('app').hidden", 10)
T.check('save as: reopens the new file after reload', J("TB.storage.fileName") == 'copy.sqlite')
T.finish(c)
