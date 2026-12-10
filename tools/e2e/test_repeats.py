"""Repeating tasks (PROMPTv3 6.8) and series options (6.7): quick-add every/every! without a time, complete and skip
move the due date (schedule: no back-fill; every!: from the completion day; COUNT counts completions), one Undo,
the task form's Repeat field, pauses with Resume, skip holidays, extra and skipped dates, "Pause repeats" over
several series in one Undo, a pause moving a task's due date, and delete taking the rule along."""
import json, time
from common import Checks, boot, shot

T = Checks("repeats")
c = boot()
J = c.js
today = J("TB.dates.today()")
add = lambda d, n: J(f"TB.dates.addDays('{d}', {n})")
def qa(text):
    J(f"(() => {{ const i = document.getElementById('quickadd-input'); i.value = {json.dumps(text)}; i.dispatchEvent(new Event('input', {{bubbles: true}})); i.dispatchEvent(new KeyboardEvent('keydown', {{key: 'Enter', bubbles: true}})); }})()"); time.sleep(0.3)
one = lambda sql: J(f"TB.sqlite.get({json.dumps(sql)})")
task = lambda title: one(f"SELECT * FROM tasks WHERE title = '{title}'")
toast = lambda: J("[...document.querySelectorAll('.toast')].map(t => t.textContent).join(' | ')")
undo = lambda: (J("TB.undo.undo()"), time.sleep(0.3))
def item(tid, sel): return f"document.querySelector('.task[data-task-id=\"{tid}\"] {sel}')"

# ---- every! without a time: a repeating task counted from the completion day ----
qa('Water plants every! 3 days')
w = task('Water plants')
rule = one(f"SELECT * FROM recurrence_rules WHERE id = {w['rule_id']}") if w and w['rule_id'] else None
T.check('quick-add every! with no time → one task + an after-completion task rule', rule and rule['kind'] == 'task' and rule['mode'] == 'after_completion' and w['due_date'] == today, (w, rule))
T.check('inbox shows the repeat', 'Every 3 days' in J(f"{item(w['id'], '.task-repeat')}.textContent"))
J(f"{item(w['id'], 'input[type=checkbox]')}.click()"); time.sleep(0.4)
w2 = task('Water plants')
T.check('complete → still open, due 3 days after today', w2['status'] == 'open' and w2['due_date'] == add(today, 3), w2)
T.check('the completion is logged and a toast names the next date', one(f"SELECT count(*) AS n FROM task_completions WHERE task_id = {w['id']} AND status = 'done'")['n'] == 1 and 'Next:' in toast(), toast())
undo()
w3 = task('Water plants')
T.check('one Undo puts back the date and the completion', w3['due_date'] == today and one(f"SELECT count(*) AS n FROM task_completions WHERE task_id = {w['id']}")['n'] == 0, w3)

# ---- schedule mode: skip moves to the next date, never back-fills ----
qa('Pay rent every last fri')
p = task('Pay rent')
first = p['due_date']
T.check('every last fri → due on a last Friday', J(f"TB.dates.dow('{first}')") == 5 and add(first, 7)[5:7] != first[5:7], first)
J(f"{item(p['id'], '.task-skip')}.click()"); time.sleep(0.4)
p2 = task('Pay rent')
T.check('Skip → next month\'s last Friday, logged as skipped', p2['due_date'] > first and J(f"TB.dates.dow('{p2['due_date']}')") == 5 and add(p2['due_date'], 7)[5:7] != p2['due_date'][5:7]
        and one(f"SELECT status FROM task_completions WHERE task_id = {p['id']}")['status'] == 'skipped', p2)
late = J("TB.repo.createTask({title: 'Standup notes'})")
J(f"TB.repo.setTaskRepeat({late}, {{rrule: 'FREQ=DAILY;INTERVAL=1;WKST=MO', mode: 'schedule'}})")
J(f"TB.repo.updateTask({late}, {{due_date: '{add(today, -5)}'}})")
J(f"TB.repo.updateTask({late}, {{status: 'done'}})")
T.check('late completion jumps to today, no back-fill', J(f"TB.repo.getTask({late}).due_date") == today)

# ---- COUNT counts completions; the last one finishes the task ----
qa('Mock exam every! week x 2')
m = task('Mock exam')
J(f"TB.repo.updateTask({m['id']}, {{status: 'done'}})")
J(f"TB.repo.updateTask({m['id']}, {{status: 'done'}})")
T.check('x 2 → done after the second completion', task('Mock exam')['status'] == 'done')

# ---- the task form's Repeat field ----
plain = J("TB.repo.createTask({title: 'Read papers'})")
J(f"TB.repo.updateTask({plain}, {{due_date: '{today}'}})")
c.wait(f"document.querySelector('.task[data-task-id=\"{plain}\"] [aria-label^=\"Edit\"]')", 3); J(f"(document.querySelector('.task[data-task-id=\"{plain}\"] [aria-label^=\"Edit\"]')).click()"); c.wait("document.getElementById('te-repeat')", 3)
J("(() => { const s = document.getElementById('te-repeat'); s.value = [...s.options].find(o => o.textContent.startsWith('Weekly')).value; s.dispatchEvent(new Event('change')); })()")
T.check('the after-completion box shows once a repeat is picked', J("!document.getElementById('te-repeat-after').closest('label').hidden"))
J("document.querySelector('dialog[open] button[type=submit]').click()"); time.sleep(0.4)
r = task('Read papers')
T.check('Save → the task repeats weekly', r['rule_id'] and 'WEEKLY' in one(f"SELECT rrule FROM recurrence_rules WHERE id = {r['rule_id']}")['rrule'], r)
c.wait(f"document.querySelector('.task[data-task-id=\"{plain}\"] [aria-label^=\"Edit\"]')", 3); J(f"(document.querySelector('.task[data-task-id=\"{plain}\"] [aria-label^=\"Edit\"]')).click()"); c.wait("document.getElementById('te-repeat')", 3)
J("(() => { const s = document.getElementById('te-repeat'); s.value = ''; s.dispatchEvent(new Event('change')); })()")
J("document.querySelector('dialog[open] button[type=submit]').click()"); time.sleep(0.4)
T.check('Does not repeat → the rule is gone, the task stays', task('Read papers')['rule_id'] is None and one(f"SELECT count(*) AS n FROM recurrence_rules WHERE id = {r['rule_id']}")['n'] == 0)

# ---- series options on a block series: pause + Resume, skip holidays, extra and skipped dates ----
d0 = add(today, 1)
rid = J(f"TB.repo.createRule({{title: 'Gym', rrule: 'FREQ=DAILY;INTERVAL=1;WKST=MO', start_min: 420, end_min: 480, dtstart: '{d0}'}})")
occ = lambda d: J(f"TB.state.occurrences('{d}', '{d}').filter(o => o.rule_id === {rid}).length")
J(f"void TB.series.open({rid})"); c.wait("document.getElementById('so-pause')", 3)
J(f"(() => {{ document.getElementById('so-pause-from').value = '{add(today, 3)}'; document.getElementById('so-pause-to').value = '{add(today, 4)}'; document.getElementById('so-pause-why').value = 'Trip'; document.getElementById('so-pause').click(); }})()"); time.sleep(0.3)
T.check('Pause hides those dates only', occ(add(today, 3)) == 0 and occ(add(today, 4)) == 0 and occ(add(today, 5)) == 1 and occ(d0) == 1)
T.check('the dialog lists the pause with its reason', 'Trip' in J("document.querySelector('dialog[open]').textContent"))
J(f"(() => {{ document.getElementById('so-add-date').value = '{add(today, -2)}'; document.getElementById('so-add').click(); }})()"); time.sleep(0.2)
T.check('an extra date adds one before the start', occ(add(today, -2)) == 1)
J(f"(() => {{ document.getElementById('so-ex-date').value = '{add(today, 6)}'; document.getElementById('so-ex').click(); }})()"); time.sleep(0.2)
T.check('a skipped date hides that day', occ(add(today, 6)) == 0)
J(f"(() => {{ document.getElementById('so-ex-date').value = '{add(today, 6)}'; document.getElementById('so-ex').click(); }})()"); time.sleep(0.2)
T.check('the same date twice is refused with a message', 'already listed' in J("document.querySelector('dialog[open] .field-error').textContent"))
shot(c, "v3-series-options.png")
J("[...document.querySelectorAll('dialog[open] .btn')].find(b => b.textContent.trim() === 'Resume').click()"); time.sleep(0.2)
T.check('Resume brings the paused dates back', occ(add(today, 3)) == 1)
T.check('Skip holidays is hidden until holidays exist', not J("!!document.getElementById('so-holidays')"))
J("document.querySelector('dialog[open] .dlg-foot .btn-primary').click()"); time.sleep(0.2)
J(f"TB.repo.closeDays('{add(today, 8)}', '{add(today, 8)}', 'Strike')")
J(f"void TB.series.open({rid})"); c.wait("document.getElementById('so-holidays')", 3)
J("document.getElementById('so-holidays').click()"); time.sleep(0.2)
T.check('Skip holidays drops the closure day', occ(add(today, 8)) == 0 and occ(add(today, 9)) == 1)
J("document.querySelector('dialog[open] .dlg-foot .btn-primary').click()"); time.sleep(0.2)

# ---- the block dialog opens the options for its series ----
J(f"void TB.blocks.openEdit(TB.state.occurrences('{add(today, 9)}', '{add(today, 9)}').find(o => o.rule_id === {rid}))"); c.wait("document.getElementById('bd-series-options')", 3)
J("document.getElementById('bd-series-options').click()"); time.sleep(0.3)
T.check('block dialog → Options… stacks the series options on top', J("document.querySelectorAll('dialog[open]').length") == 2 and J("!!document.getElementById('so-pause')"))
J("document.querySelectorAll('dialog[open]').forEach(d => d.close(''))"); time.sleep(0.2)

# ---- Pause repeats (vacation): several series, one group, one Undo; a paused due date moves on ----
daily = J("TB.repo.createTask({title: 'Flashcards'})")
J(f"TB.repo.setTaskRepeat({daily}, {{rrule: 'FREQ=DAILY;INTERVAL=1;WKST=MO', mode: 'schedule'}})")
J(f"TB.repo.updateTask({daily}, {{due_date: '{add(today, 1)}'}})")
J("document.getElementById('btn-settings').click()"); c.wait("document.getElementById('set-pause-many')", 3)
J("document.getElementById('set-pause-many').click()"); c.wait("document.getElementById('pm-from')", 3)
J(f"(() => {{ document.getElementById('pm-from').value = '{today}'; document.getElementById('pm-to').value = '{add(today, 2)}'; [...document.querySelectorAll('dialog[open] .so-pick input')].forEach(b => {{ b.checked = /Gym|Flashcards/.test(b.getAttribute('aria-label')); }}); }})()")
J("document.querySelector('dialog[open] button[type=submit]').click()"); time.sleep(0.4)
T.check('Pause repeats: one pause per picked series', one(f"SELECT count(*) AS n FROM rule_pauses WHERE rule_id IN ({rid}, (SELECT rule_id FROM tasks WHERE id = {daily}))")['n'] == 2)
T.check('the paused task\'s due date moves past the pause', J(f"TB.repo.getTask({daily}).due_date") == add(today, 3))
T.check('the block series hides the paused days', occ(add(today, 1)) == 0 and occ(add(today, 3)) == 1)
undo()
T.check('one Undo removes both pauses and puts the due date back', one("SELECT count(*) AS n FROM rule_pauses")['n'] == 0 and J(f"TB.repo.getTask({daily}).due_date") == add(today, 1))

# ---- delete takes the rule; Undo restores both ----
fr = J(f"TB.repo.getTask({daily}).rule_id")
J(f"TB.repo.deleteTask({daily})")
T.check('deleting a repeating task deletes its rule', one(f"SELECT count(*) AS n FROM recurrence_rules WHERE id = {fr}")['n'] == 0)
undo()
T.check('Undo restores the task and its rule', J(f"TB.repo.getTask({daily}).rule_id") == fr and one(f"SELECT count(*) AS n FROM recurrence_rules WHERE id = {fr}")['n'] == 1)
T.check('task rules never show on the calendar', J(f"TB.state.occurrences('{today}', '{add(today, 30)}').filter(o => o.rule_id === {fr}).length") == 0)
T.check('FK check clean', J("TB.sqlite.all('PRAGMA foreign_key_check').length") == 0)

# ---- phone: the dialog is a sheet with 44 px rows ----
c.call("Emulation.setDeviceMetricsOverride", width=390, height=844, deviceScaleFactor=2, mobile=True); time.sleep(0.4)
J(f"void TB.series.open({rid})"); c.wait("document.getElementById('so-pause')", 3)
T.check('phone: Resume/remove rows are at least 44 px', J("Math.min(...[...document.querySelectorAll('dialog[open] .so-item')].map(e => e.getBoundingClientRect().height))") >= 44)
shot(c, "v3-series-phone.png")
T.finish(c)
