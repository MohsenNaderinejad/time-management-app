"""Inbox tasks: description + priority in the add form and edit dialog, sorting, card preview,
due date kept, and an old v1 database upgrading to the v2 schema (priority column)."""
import json, time
from common import Checks, app_url, boot, shot

T = Checks("tasks")
c = boot(seed=False)
J = c.js


def fill(id_, value):
    J(f"(()=>{{const el=document.getElementById('{id_}'); el.value={json.dumps(value)}; el.dispatchEvent(new Event('input')); el.dispatchEvent(new Event('change'));}})()")


def add_task(title, desc='', prio='0', due='', est=''):
    fill('inbox-title', title)
    fill('inbox-desc', desc)
    fill('inbox-prio', prio)
    fill('inbox-due', due)
    fill('inbox-est', est)
    J("document.querySelector('.inbox-form').requestSubmit()")
    time.sleep(0.3)


tasks = lambda: json.loads(J("JSON.stringify(TB.repo.listTasks())"))
by_title = lambda title: next(t for t in tasks() if t['title'] == title)

add_task('Low thing', prio='1')
add_task('Write lab report', desc='Sections: intro, method, results.\nCite the OS book.', prio='3', due='2026-12-24', est='90')
add_task('Plain task')

t = by_title('Write lab report')
T.check('add: description saved', t['notes'] == 'Sections: intro, method, results.\nCite the OS book.', t['notes'])
T.check('add: priority saved', t['priority'] == 3, t['priority'])
T.check('add: due date kept (regression)', t['due_date'] == '2026-12-24', t['due_date'])
T.check('add: estimate saved', t['estimate_min'] == 90)
T.check('add: plain task has priority 0 and empty description', by_title('Plain task')['priority'] == 0 and by_title('Plain task')['notes'] == '')
T.check('add: form resets text fields', J("document.getElementById('inbox-title').value + document.getElementById('inbox-desc').value") == '')

order = [x['title'] for x in tasks()]
T.check('sort: high priority first, then low, then none', order == ['Write lab report', 'Low thing', 'Plain task'], order)
T.check('card: shows description preview', 'Cite the OS book.' in J("document.querySelector('.task .task-desc').textContent"))
T.check('card: priority chip has text, not just color', J("document.querySelector('.task .chip.prio').textContent") == 'High')

# Edit dialog: change priority and description
J(f"[...document.querySelectorAll('.task')].find(li=>li.textContent.includes('Plain task')).querySelector('[aria-label^=\"Edit\"]').click()")
time.sleep(0.3)
T.check('edit: dialog has Priority and Description', J("!!document.getElementById('te-prio') && document.querySelector('label[for=te-notes]').textContent === 'Description'"))
J("document.getElementById('te-prio').value='2'; document.getElementById('te-notes').value='More detail here'")
J("document.getElementById('te-form').requestSubmit()")
time.sleep(0.3)
p = by_title('Plain task')
T.check('edit: priority + description saved', p['priority'] == 2 and p['notes'] == 'More detail here', p)
order = [x['title'] for x in tasks()]
T.check('sort: re-sorted after edit', order == ['Write lab report', 'Plain task', 'Low thing'], order)

# Scheduling a task copies its description into the block notes
J(f"[...document.querySelectorAll('.task')].find(li=>li.textContent.includes('Write lab report')).querySelector('[aria-label^=\"Schedule\"]').click()")
time.sleep(0.3)
T.check('schedule: block dialog prefilled with description', 'Cite the OS book.' in J("document.getElementById('bd-notes').value"))
c.key('Escape', vk=27)
shot(c, 'tasks.png')

# Undo after delete keeps description + priority
J("[...document.querySelectorAll('.task')].find(li=>li.textContent.includes('Write lab report')).querySelector('[aria-label^=\"Delete\"]').click()")
time.sleep(0.2)
J("TB.toast.runUndo()")
time.sleep(0.2)
r = by_title('Write lab report')
T.check('undo: restores description + priority', r['priority'] == 3 and 'OS book' in r['notes'])

# An old v1 database (before priority existed) opens and upgrades to v2
J("""(async()=>{
  const db = TB.sqlite.load();
  db.exec(TB.schema.MIGRATIONS[0].up);
  db.run("INSERT INTO schema_version VALUES (1, 'x')");
  db.run("INSERT INTO tasks (title, created_at, updated_at) VALUES ('Old task', 'x', 'x')");
  const h = await (await navigator.storage.getDirectory()).getFileHandle('old.sqlite', { create: true });
  const w = await h.createWritable(); await w.write(db.export()); await w.close(); db.close();
  window.__pick.open = 'old.sqlite';
})()""")
J("void TB.storage.openExisting()")
c.wait("TB.storage.fileName === 'old.sqlite'", 5)
time.sleep(1.6)  # migration marks the DB dirty → autosave
T.check('migration: schema at v2', J("TB.schema.currentVersion(TB.sqlite.db)") == 2)
T.check('migration: old task kept with priority 0', json.loads(J("JSON.stringify(TB.repo.listTasks().map(t=>[t.title,t.priority]))")) == [['Old task', 0]])
on_disk = J("""(async()=>{const h=await (await navigator.storage.getDirectory()).getFileHandle('old.sqlite');
  const db = TB.sqlite.load(new Uint8Array(await (await h.getFile()).arrayBuffer()));
  const v = TB.schema.currentVersion(db); db.close(); return v; })()""")
T.check('migration: upgraded file saved to disk', on_disk == 2, on_disk)
pre = J("TB.storage.listSnapshots().then(s=>s.filter(x=>x.date.endsWith('-pre-v1')).map(x=>[x.file,x.blocks]))")
T.check('migration: pre-migration copy kept in IndexedDB', pre == [['timebox-pre-v1.sqlite', 0]], pre)
T.finish(c)
