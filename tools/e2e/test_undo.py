"""Change log and multi-step undo (PROMPTv3 5.2): one group per action, change rows = rows changed,
undo/redo through the log, refusal when a row changed since, dependents logged explicitly, Changes panel.
Also migrates a copy of the real DB in /tmp/timebox-v3/real.sqlite when it exists (never the original)."""
import base64, json, os, time
from common import Checks, boot, shot

T = Checks("undo")
c = boot(seed=False)
J = c.js
JS = lambda expr: json.loads(J(f"JSON.stringify({expr})"))


def ctrl(key, shift=False):
    J(f"document.dispatchEvent(new KeyboardEvent('keydown', {{key: {key!r}, ctrlKey: true, shiftKey: {str(shift).lower()}, bubbles: true}}))")
    time.sleep(0.1)


groups = lambda: JS("TB.sqlite.all('SELECT * FROM change_groups ORDER BY id')")
changes = lambda gid: JS(f"TB.sqlite.all('SELECT tbl, row_id, op, side_effect FROM changes WHERE group_id = {gid} ORDER BY seq')")
titles = lambda: sorted(r['title'] for r in JS("TB.sqlite.all(\"SELECT title FROM blocks WHERE status <> 'cancelled'\")"))
today = J("TB.dates.today()")

# ---- a task with two linked blocks: deleting it logs 3 rows in one group ----
tid = J("TB.repo.createTask({title: 'Lab report'})")
for i, s in enumerate((540, 660)):
    J(f"TB.repo.createBlock({{date: '{today}', start_min: {s}, end_min: {s + 60}, title: 'Write {i}', task_id: {tid}}})")
n0 = len(groups())
J(f"TB.repo.deleteTask({tid})")
g = groups()[-1]
T.check('delete task: one group, kind delete', len(groups()) == n0 + 1 and g['kind'] == 'delete' and 'Lab report' in g['label'], g)
T.check('delete task: change rows = 2 block unlinks + 1 task delete',
        sorted((x['tbl'], x['op']) for x in changes(g['id'])) == [('blocks', 'update'), ('blocks', 'update'), ('tasks', 'delete')], changes(g['id']))
ctrl('z')
T.check('Ctrl+Z restores the task and both links', J(f"TB.repo.getTask({tid}) && TB.sqlite.get('SELECT count(*) AS n FROM blocks WHERE task_id = {tid}').n") == 2)
T.check('undo is its own group reverting the delete', groups()[-1]['kind'] == 'undo' and groups()[-1]['reverts_id'] == g['id'])
ctrl('z', shift=True)
T.check('Ctrl+Shift+Z redoes the delete', not J(f"TB.repo.getTask({tid})") and groups()[-1]['kind'] == 'redo')
ctrl('z')
T.check('undo again after redo works', bool(J(f"TB.repo.getTask({tid})")))

# ---- conflict: an edited row refuses the whole undo, changing nothing ----
bid = J(f"TB.repo.createBlock({{date: '{today}', start_min: 900, end_min: 960, title: 'Gym'}})")
J(f"TB.repo.updateBlock({bid}, {{title: 'Gym (legs)'}})")
gid_create = groups()[-2]['id']
err = J(f"(()=>{{ try {{ TB.repo.revert({gid_create}); return ''; }} catch (e) {{ return e.message; }} }})()")
T.check("undo refused when the row changed since", err == "Can't undo: 'Gym (legs)' changed since" and 'Gym (legs)' in titles(), err)

# ---- recurring: delete "this and following" from the first date logs overrides + rule ----
rid = J(f"TB.repo.createRule({{title: 'Standup', rrule: 'FREQ=DAILY;INTERVAL=1;WKST=MO', start_min: 480, end_min: 495, dtstart: '{today}'}})")
occ = JS(f"TB.state.occurrences('{today}', TB.dates.addDays('{today}', 3)).find(o => o.rule_id === {rid} && o.date === TB.dates.addDays('{today}', 1))")
J(f"TB.repo.saveOccurrence({json.dumps(occ)}, {{start_min: 500, end_min: 515}}, 'only')")
first = JS(f"TB.state.occurrences('{today}', '{today}').find(o => o.rule_id === {rid})")
J(f"TB.repo.deleteOccurrence({json.dumps(first)}, 'following')")
g = groups()[-1]
T.check('delete series: override and rule both logged (no cascade)',
        sorted((x['tbl'], x['op']) for x in changes(g['id'])) == [('blocks', 'delete'), ('recurrence_rules', 'delete')], changes(g['id']))
J("TB.undo.undo()")
T.check('undo restores the rule and its override', bool(J(f"TB.repo.getRule({rid})"))
        and J(f"TB.sqlite.get('SELECT start_min FROM blocks WHERE rule_id = {rid}').start_min") == 500)

# ---- category delete without reassigning: items are emptied explicitly, undo restores them ----
cid = J("TB.repo.createCategory({name: 'Temp', color: '#123456'})")
b2 = J(f"TB.repo.createBlock({{date: '{today}', start_min: 1000, end_min: 1030, title: 'Tagged', category_id: {cid}}})")
J(f"TB.repo.deleteCategory({cid}, null)")
T.check('delete category: block uncategorized via a logged update', J(f"TB.repo.getBlock({b2}).category_id") is None
        and ('blocks', 'update') in [(x['tbl'], x['op']) for x in changes(groups()[-1]['id'])])
J("TB.undo.undo()")
T.check('undo restores the category and the link', J(f"TB.repo.getBlock({b2}).category_id") == cid)

# ---- empty actions leave no history; writes outside a group are refused ----
n = len(groups())
J(f"TB.repo.updateBlock({bid}, {{title: 'Gym (legs)'}})")  # same value
T.check('no-op edit adds no group', len(groups()) == n)
err = J(f"(()=>{{ try {{ TB.repo.tx(() => TB.repo.insertRow('blocks', {{date: '{today}', start_min: 0, end_min: 30, title: 'x', created_at: 'x', updated_at: 'x'}})); return ''; }} catch (e) {{ return e.message; }} }})()")
T.check('logged write outside a group throws', 'outside a change group' in err, err)

# ---- toast Undo and the Changes panel ----
occ = JS(f"TB.state.occurrences('{today}', '{today}').find(o => o.title === 'Gym (legs)')")
J(f"TB.blocks.remove({json.dumps(occ)})"); time.sleep(0.2)
J("[...document.querySelectorAll('.toast button')].find(b => b.textContent === 'Undo').click()"); time.sleep(0.2)
T.check('toast Undo restores the deleted block', 'Gym (legs)' in titles())
J("document.getElementById('btn-changes').click()"); time.sleep(0.3)
rows = J("[...document.querySelectorAll('.change-list li')].map(li => li.textContent)")
T.check('Changes lists today\'s actions newest first', len(rows) >= 8 and 'Deleted Gym (legs)' in rows[0] and 'Redo' in rows[0], rows[:3])
T.check('Changes shows "Edited since" for a stale action', any('Added Gym' in r and 'Added Gym (' not in r and 'Edited since' in r for r in rows))
shot(c, 'changes-panel.png')
J("[...document.querySelectorAll('.change-list li')][0].querySelector('button').click()"); time.sleep(0.2)
T.check('Redo from the panel deletes it again', 'Gym (legs)' not in titles())
J("document.querySelector('dialog[open]').close('')")

# ---- compact history ----
J("TB.sqlite.run(\"UPDATE change_groups SET at = '2020-01-01T00:00:00' WHERE id <= 3\")")
removed = J("TB.repo.compactHistory('2021-01-01T00:00:00')")
T.check('compact deletes old user actions (their undo groups cascade)', removed >= 1 and not JS("TB.sqlite.all('SELECT 1 FROM change_groups WHERE id <= 3')"), removed)

# ---- migrate a copy of the real DB ----
real = "/tmp/timebox-v3/real.sqlite"
if os.path.exists(real):
    b64 = base64.b64encode(open(real, "rb").read()).decode()
    r = JS(f"""(()=>{{ const bytes = Uint8Array.from(atob('{b64}'), c => c.charCodeAt(0));
      const db = TB.sqlite.load(bytes); const before = TB.repo.countBlocks(db);
      TB.schema.migrate(db);
      const out = [TB.schema.currentVersion(db), before, TB.repo.countBlocks(db), TB.sqlite.all('PRAGMA foreign_key_check', null, db).length];
      db.close(); return out; }})()""")
    T.check('real DB copy migrates to latest, blocks kept, no broken references', r[0] == J("TB.schema.LATEST") and r[1] == r[2] and r[3] == 0, r)

T.finish(c)
