"""Deadlines core (PROMPTv3 7, P0): the dialog with zones (AoE), panel groups and actions, markers, the all-day lane,
month chips, delete with links + undo, due_ts recompute, settings, and the phone layout."""
import json, time
from common import Checks, boot, shot

T = Checks("deadlines")
c = boot()
J = c.js
JS = lambda expr: json.loads(J(f"JSON.stringify({expr})"))
today = J("TB.dates.today()")
add = lambda n: J(f"TB.dates.addDays('{today}', {n})")
row = lambda title: JS(f"TB.sqlite.get('SELECT * FROM deadlines WHERE title = ?', [{json.dumps(title)}])")


def key(k):
    J(f"document.body.focus(); document.dispatchEvent(new KeyboardEvent('keydown', {{key: '{k}', bubbles: true}}))")
    time.sleep(0.25)


def set_val(sel, v, ev='input'):
    J(f"(() => {{ const e = document.querySelector({json.dumps(sel)}); e.value = {json.dumps(v)}; e.dispatchEvent(new Event('{ev}', {{bubbles: true}})); }})()")


# ---- u opens the Deadlines tab; empty state ----
key('u')
T.check('u: sidebar shows the Deadlines tab', J("document.getElementById('tab-deadlines').getAttribute('aria-pressed')") == 'true'
        and J("document.getElementById('app').dataset.sidebar") == 'open')
T.check('empty state', 'Nothing due' in J("document.getElementById('inbox').textContent"))

# ---- dialog: AoE homework, 23:59, three days out ----
J("document.getElementById('dl-new').click()")
c.wait("document.getElementById('dl-form')", 3)
set_val('#dl-title', 'Algo HW3')
set_val('#dl-date', add(3), 'change')
set_val('#dl-time', '23:59', 'change')
set_val('#dl-tz', J("TB.tz.AOE"), 'change')
set_val('#dl-effort', '240')
time.sleep(0.1)
T.check('zone hint shows your local time for AoE', 'Your time' in J("document.getElementById('dl-zone-hint').textContent") or J("Intl.DateTimeFormat().resolvedOptions().timeZone") == 'Etc/GMT+12',
        J("document.getElementById('dl-zone-hint').textContent"))
shot(c, 'v3-deadline-dialog.png')
J("document.getElementById('dl-form').requestSubmit()"); time.sleep(0.4)
r = row('Algo HW3')
T.check('saved with wall time + zone and cached instant', r and r['due_min'] == 1439 and r['tz'] == 'Etc/GMT+12' and r['effort_min'] == 240
        and r['due_ts'] == J(f"TB.tz.instantOf('{add(3)}', 1439, 'Etc/GMT+12')"), r)
txt = J("document.querySelector('.deadline[data-deadline-id] .deadline-meta').textContent")
T.check('panel row shows the AoE time first, then yours', txt.startswith('23:59 AoE · ') and 'Tehran' in txt, txt)
T.check('chip is "3 days left" or close (calendar days)', 'days left' in J("document.querySelector('.deadline .dl-chip').textContent"), J("document.querySelector('.deadline .dl-chip').textContent"))

# second deadline on the same day: the hint counts the first
J("document.getElementById('dl-new').click()"); c.wait("document.getElementById('dl-form')", 3)
set_val('#dl-date', add(3), 'change'); time.sleep(0.1)
T.check('date hint: 1 deadline already due that day', '1 deadline already due that day' in J("document.getElementById('dl-date-hint').textContent"), J("document.getElementById('dl-date-hint').textContent"))
set_val('#dl-tz', 'other', 'change'); set_val('#dl-tz-other', 'Mars/Olympus')
set_val('#dl-title', 'Bad zone')
J("document.getElementById('dl-form').requestSubmit()"); time.sleep(0.2)
T.check('unknown zone is refused with a message', 'Unknown time zone' in J("document.getElementById('dl-error').textContent") and row('Bad zone') is None)
J("document.querySelectorAll('dialog[open]').forEach((d) => d.close(''))"); time.sleep(0.3)

# ---- the calendar: timed marker at the local minute, all-day lane, month chips ----
J("""TB.repo.createDeadline({title: 'Rent', kind: 'bill', due_date: TB.dates.addDays(TB.dates.today(), 1), due_min: null, tz: 'Asia/Tehran'});
     TB.repo.createDeadline({title: 'Contest', kind: 'contest', due_date: TB.dates.addDays(TB.dates.today(), 1), due_min: 14 * 60, tz: Intl.DateTimeFormat().resolvedOptions().timeZone});""")
J(f"TB.state.setView('week'); TB.state.setAnchor('{add(1)}')"); time.sleep(0.4)
T.check('all-day lane shows the all-day deadline', J("[...document.querySelectorAll('.cal-allday .dl-allday')].some((b) => b.textContent.includes('Rent'))"))
mk = JS(f"""(() => {{ const b = [...document.querySelectorAll('.dl-marker-flag')].find((x) => x.textContent.includes('Contest')); if (!b) return null;
  return {{ col: b.closest('.cal-col').dataset.date, top: parseFloat(b.parentElement.style.top), want: (14 * 60 - TB.grid.geometry().dayStart) * TB.grid.geometry().ppm }}; }})()""")
T.check('timed marker sits in its local day column at its minute', mk and mk['col'] == add(1) and abs(mk['top'] - mk['want']) < 1, mk)
n_blocks = J("TB.repo.countBlocks()")
J("""(() => { const b = [...document.querySelectorAll('.dl-marker-flag')].find((x) => x.textContent.includes('Contest'));
  const r = b.getBoundingClientRect(), o = {bubbles: true, clientX: r.x + 5, clientY: r.y + 5, pointerId: 1, button: 0, pointerType: 'mouse'};
  b.dispatchEvent(new PointerEvent('pointerdown', o)); document.dispatchEvent(new PointerEvent('pointerup', o)); b.click(); })()""")
time.sleep(0.3)
T.check('clicking a marker opens its countdown, no block is created', J("!!document.querySelector('dialog[open] .dl-countdown')") and J("TB.repo.countBlocks()") == n_blocks)
shot(c, 'v3-deadline-detail.png')
J("document.querySelectorAll('dialog[open]').forEach((d) => d.close(''))"); time.sleep(0.2)
shot(c, 'v3-deadlines-week.png')
J("TB.state.setView('month')"); time.sleep(0.4)
chips = J(f"(() => {{ const cell = [...document.querySelectorAll('.month-cell')].find((x) => x.querySelector('.dl-month')); return cell ? cell.querySelectorAll('.dl-month-chip').length : 0; }})()")
T.check('month view shows flag chips', chips == 2, chips)
J("""for (let i = 0; i < 2; i++) TB.repo.createDeadline({title: 'Extra ' + i, due_date: TB.dates.addDays(TB.dates.today(), 1), due_min: 600 + i, tz: 'UTC'});""")
time.sleep(0.4)
T.check('month: max 2 chips, then +N', J("[...document.querySelectorAll('.dl-month')].some((m) => m.querySelectorAll('.dl-month-chip').length === 2 && /\\+2/.test(m.textContent))"))
shot(c, 'v3-deadlines-month.png')
J("TB.state.setView('week')"); time.sleep(0.3)

# ---- overdue: Submitted late / Mark missed; undo ----
J(f"TB.repo.createDeadline({{title: 'Old form', kind: 'paperwork', due_date: '{add(-2)}', due_min: 600, tz: 'UTC'}})")
time.sleep(0.3)
T.check('overdue group lists it with one short pill', J("""(() => { const li = [...document.querySelectorAll('.deadline')].find((x) => x.textContent.includes('Old form'));
  return !!li && li.dataset.tier === 'overdue' && li.closest('section').getAttribute('aria-label') === 'Overdue' && /^\\d+( days|h) late$/.test(li.querySelector('.dl-chip').textContent); })()"""))
J("[...document.querySelectorAll('.deadline')].find((x) => x.textContent.includes('Old form')).querySelector('.dl-row').click()"); time.sleep(0.3)
T.check('tapping the row expands it with the late actions', J("!![...document.querySelectorAll('.deadline.is-open')].find((x) => x.textContent.includes('Old form')).querySelector('[aria-label^=\"Submitted late\"]')"))
J("[...document.querySelectorAll('.deadline')].find((x) => x.textContent.includes('Old form')).querySelector('[aria-label^=\"Mark missed\"]').click()")
time.sleep(0.3)
T.check('Mark missed closes it (never automatic)', row('Old form')['status'] == 'missed' and row('Old form')['status_at'])
J("TB.toast.runUndo()"); time.sleep(0.3)
T.check('undo reopens it', row('Old form')['status'] == 'open')

# ---- delete with links: block + task lose the link, one undo restores everything ----
did = row('Algo HW3')['id']
J(f"TB.repo.createBlock({{date: '{today}', start_min: 600, end_min: 660, title: 'HW3 work', deadline_id: {did}}}); TB.repo.createTask({{title: 'HW3 q2', deadline_id: {did}}})")
J(f"TB.repo.deleteDeadline({did})")
T.check('delete unlinks block and task explicitly', row('Algo HW3') is None and J(f"TB.sqlite.get('SELECT count(*) AS n FROM blocks WHERE deadline_id = {did}').n + TB.sqlite.get('SELECT count(*) AS n FROM tasks WHERE deadline_id = {did}').n") == 0)
J("TB.undo.undo()"); time.sleep(0.2)
T.check('undo restores the deadline and both links', row('Algo HW3') and J(f"TB.sqlite.get('SELECT count(*) AS n FROM blocks WHERE deadline_id = {did}').n + TB.sqlite.get('SELECT count(*) AS n FROM tasks WHERE deadline_id = {did}').n") == 2)

# ---- due_ts cache: recomputed only when it is wrong ----
J(f"TB.repo.group({{kind: 'edit', label: 'corrupt'}}, () => TB.repo.updateRow('deadlines', {did}, {{due_ts: 1}}))")
ng = J("TB.sqlite.get('SELECT count(*) AS n FROM change_groups').n")
T.check('recompute fixes a stale instant in one group', J("TB.repo.recomputeDueTs()") == 1 and row('Algo HW3')['due_ts'] == J(f"TB.tz.instantOf('{add(3)}', 1439, 'Etc/GMT+12')")
        and J("TB.sqlite.get('SELECT count(*) AS n FROM change_groups').n") == ng + 1)
T.check('recompute with nothing stale writes nothing', J("TB.repo.recomputeDueTs()") == 0 and J("TB.sqlite.get('SELECT count(*) AS n FROM change_groups').n") == ng + 1)

# ---- settings: default zone, work days ----
J("TB.repo.setSettings({default_deadline_tz: 'UTC'})"); time.sleep(0.2)
J("void TB.deadlinesUI.openDialog(null)"); c.wait("document.getElementById('dl-tz')", 3)
T.check('new deadlines start in the default zone', J("document.getElementById('dl-tz').value") == 'UTC')
J("document.querySelectorAll('dialog[open]').forEach((d) => d.close(''))"); time.sleep(0.2)
J("TB.repo.setSettings({default_deadline_tz: 'Not/AZone', work_days: []})")
T.check('bad stored values fall back on load', J("TB.repo.getSettings().default_deadline_tz") == 'Asia/Tehran' and JS("TB.repo.getSettings().work_days") == [6, 0, 1, 2, 3])
J("TB.repo.setSettings({default_deadline_tz: 'Asia/Tehran', work_days: [6, 0, 1, 2, 3]})")

# ---- live countdowns (7.3): 1 Hz while a seconds countdown is visible, stopped when hidden ----
J(f"TB.repo.createDeadline({{title: 'Soon', kind: 'exam', due_date: '{add(2)}', due_min: 600, tz: 'UTC'}})")
sid = row('Soon')['id']
J(f"void TB.deadlinesUI.detail({{id: {sid}}})"); c.wait("document.querySelector('dialog[open] .dl-countdown')", 3)
time.sleep(0.3)
t1 = J("document.querySelector('dialog[open] .dl-countdown').textContent"); time.sleep(1.3)
t2 = J("document.querySelector('dialog[open] .dl-countdown').textContent")
T.check('detail countdown ticks every second', t1 != t2 and J("TB.countdown.rate") == 'second', (t1, t2))
want = J(f"TB.deadlines.full(TB.deadlines.instant(TB.repo.getDeadline({sid})) - Date.now())")
T.check('it shows the full d h m s, computed from the clock', t2[:9] == want[:9], (t2, want))
J("Object.defineProperty(document, 'hidden', {configurable: true, get: () => true}); document.dispatchEvent(new Event('visibilitychange'))")
t3 = J("document.querySelector('dialog[open] .dl-countdown').textContent"); time.sleep(1.3)
T.check('hidden page: ticker stopped, nothing changes', J("TB.countdown.rate") == 'stopped' and J("document.querySelector('dialog[open] .dl-countdown').textContent") == t3)
J("Object.defineProperty(document, 'hidden', {configurable: true, get: () => false}); document.dispatchEvent(new Event('visibilitychange'))")
T.check('visible again: ticks at once', J("TB.countdown.rate") == 'second' and J("document.querySelector('dialog[open] .dl-countdown').textContent") != t3)
J("document.querySelectorAll('dialog[open]').forEach((d) => d.close(''))")
J("document.getElementById('app').dataset.sidebar === 'open' && TB.inbox.toggle()"); time.sleep(0.2)
J("TB.countdown.tick()")
T.check('no seconds countdown on screen: once a minute', J("TB.countdown.rate") == 'minute', J("TB.countdown.rate"))
J("TB.inbox.show('deadlines')"); time.sleep(0.3)
J("document.querySelector('.deadline:not(.is-open) .dl-row').click()"); time.sleep(0.3)
T.check('an expanded row shows a live countdown', J("TB.countdown.rate") == 'second' and bool(J("document.querySelector('.deadline .dl-live').textContent")))

# ---- badge: open, not informational, overdue or due within 24 h ----
J("window.__badge = null; navigator.setAppBadge = (n) => { window.__badge = n; return Promise.resolve(); }; navigator.clearAppBadge = () => { window.__badge = 0; return Promise.resolve(); }")
J("TB.repo.createDeadline({title: 'In an hour', due_date: TB.tz.wallOf(Date.now() + 36e5, 'UTC').date, due_min: TB.tz.wallOf(Date.now() + 36e5, 'UTC').min, tz: 'UTC'}); TB.countdown.tick()")
want = J("TB.repo.listDeadlines().filter((d) => TB.deadlines.isOpen(d) && !d.informational && TB.deadlines.instant(d) - Date.now() < 864e5).length")
T.check('app badge counts overdue + due within 24 h', J("window.__badge") == want and want >= 1, (J("window.__badge"), want))

# ---- More options: folded on a new deadline, open on one that uses a folded field ----
J("void TB.deadlinesUI.openDialog(null)"); c.wait("document.getElementById('dl-form')", 3)
T.check('new deadline: More options folded', J("document.querySelector('#dl-form .more-opts').open") is False)
J("document.querySelectorAll('dialog[open]').forEach((d) => d.close(''))"); time.sleep(0.3)
J("void TB.deadlinesUI.openDialog(TB.repo.listDeadlines().find((d) => d.effort_min > 0))"); c.wait("document.getElementById('dl-form')", 3)
T.check('deadline with effort: More options open', J("document.querySelector('#dl-form .more-opts').open") is True)
J("document.querySelectorAll('dialog[open]').forEach((d) => d.close(''))"); time.sleep(0.3)

# ---- reminders: kind defaults, toggles, saved; exported as VALARMs ----
J("void TB.deadlinesUI.openDialog(null)"); c.wait("document.getElementById('dl-form')", 3)
pressed = lambda: JS("[...document.querySelectorAll('.rem-toggle[aria-pressed=\"true\"]')].map((b) => +b.dataset.min)")
T.check('homework reminders default to 2d and 6h', pressed() == [2880, 360], pressed())
set_val('#dl-kind', 'exam', 'change')
T.check('kind change resets untouched reminders (exam: 7d, 1d, 2h)', pressed() == [10080, 1440, 120], pressed())
J("document.querySelector('.rem-toggle[data-min=\"1440\"]').click()")
set_val('#dl-rem-n', '3'); J("document.getElementById('dl-rem-unit').value = '60'; document.querySelector('.rem-custom .btn').click()")
set_val('#dl-title', 'Graph exam'); set_val('#dl-date', add(20), 'change'); set_val('#dl-time', '09:00', 'change'); set_val('#dl-tz', 'Asia/Tehran', 'change')
shot(c, 'v3-deadline-reminders.png')
J("document.getElementById('dl-form').requestSubmit()"); time.sleep(0.3)
T.check('saved reminders: 7d, 3h, 2h', json.loads(row('Graph exam')['reminders']) == [10080, 180, 120], row('Graph exam')['reminders'])
J("window.__ics = null; TB.storage.download = (text, name, type) => { window.__ics = {text, name, type}; }; navigator.canShare = undefined")
J("document.getElementById('dl-export').click()"); c.wait("document.getElementById('ics-go')", 3)
J("document.getElementById('ics-go').click()"); time.sleep(0.3)
ics = JS("window.__ics")
gid = row('Graph exam')['id']
T.check('export downloads a dated .ics as text/calendar', ics and ics['name'] == f'timebox-deadlines-{today}.ics' and ics['type'] == 'text/calendar', ics and ics['name'])
body = ics['text'] if ics else ''
T.check('export: the exam with its three alarms', f'UID:dl-{gid}@timebox' in body and body.count('TRIGGER:-PT') >= 3 and 'TRIGGER:-PT180M' in body and 'SUMMARY:Graph exam (deadline)' in body)
T.check('export: closed deadlines are left out', 'Old form' in body and 'SUMMARY:Extra 0' in body and 'missed' not in body)

# ---- slack, plan backwards, quick-add {…} (7.5, 7.6, 6.10) ----
J("TB.inbox.show('deadlines')")
set_val('#quickadd-input', 'Slack HW {' + add(2) + ' 23:59 utc} ~5h #algo')
J("document.getElementById('quickadd-input').dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', bubbles: true}))")
time.sleep(0.3)
d = row('Slack HW')
T.check('quick-add {…}: deadline with effort', d and d['effort_min'] == 300 and d['due_min'] == 1439 and d['tz'] == 'UTC', d)
J(f"document.querySelector('[data-deadline-id=\"{d['id']}\"] .dl-row').click()"); time.sleep(0.3)
T.check('expanded row shows a slack chip and Plan', J(f"!!document.querySelector('[data-deadline-id=\"{d['id']}\"] .dl-slack-chip') && [...document.querySelectorAll('[data-deadline-id=\"{d['id']}\"] .deadline-actions button')].some(b => b.textContent === 'Plan')"))
J(f"TB.deadlinesUI.plan(TB.repo.getDeadline({d['id']}))")
time.sleep(0.4)
n = J("TB.deadlinesUI.planning ? TB.deadlinesUI.planning.ghosts.length : 0")
T.check('plan: ghosts proposed, plan bar shown', n > 0 and J("!!document.getElementById('plan-bar')"), n)
J("document.getElementById('plan-accept').click()")
time.sleep(0.3)
linked = J(f"TB.sqlite.get('SELECT COUNT(*) AS n FROM blocks WHERE deadline_id = {d['id']}').n")
T.check('accept all: one block per ghost, linked', linked == n, linked)
T.check('accept is one plan group', J("TB.sqlite.get(\"SELECT kind FROM change_groups ORDER BY id DESC LIMIT 1\").kind") == 'plan')
J("TB.undo.undo()"); time.sleep(0.3)
T.check('undo removes the planned blocks', J(f"TB.sqlite.get('SELECT COUNT(*) AS n FROM blocks WHERE deadline_id = {d['id']}').n") == 0)
T.check('no console errors after planning', not c.console_errors(), c.console_errors())

# ---- recurring deadlines (7.7): template hidden, overdue instances stay, next one shown, closing advances ----
first = J("TB.dates.addMonths(TB.dates.today().slice(0, 8) + '01', -2)")
tpl = J(f"TB.repo.createDeadline({{title: 'Rent', kind: 'bill', due_date: '{first}', due_min: null, tz: 'UTC', rrule: 'FREQ=MONTHLY;INTERVAL=1;BYMONTHDAY=1;WKST=MO'}})")
inst = lambda: JS(f"TB.repo.listDeadlines().filter(d => d.series_id === {tpl} && TB.deadlines.isOpen(d)).map(d => [String(d.id), d.due_date, d.status, TB.deadlines.instant(d) < Date.now()])")
xs = inst()
T.check('series: template itself is not listed', not JS(f"TB.repo.listDeadlines().some(d => d.id === {tpl})"))
T.check('series: every overdue instance plus the next one', len(xs) >= 3 and all(x[3] for x in xs[:-1]) and not xs[-1][3] and all(x[0].startswith('v') for x in xs), xs)
J(f"TB.repo.updateDeadline('{xs[0][0]}', {{status: 'done'}})")
T.check('closing the earliest advances series_through', J(f"TB.repo.getDeadline({tpl}).series_through") == xs[0][1] and len(inst()) == len(xs) - 1)
T.check('closed instance is a row with series_id/series_date', JS(f"TB.sqlite.get('SELECT status, series_date FROM deadlines WHERE series_id = {tpl}')") == {'status': 'done', 'series_date': xs[0][1]})
J(f"TB.repo.updateDeadline('{xs[2][0]}', {{status: 'done'}})")
T.check('closing a later one first keeps series_through', J(f"TB.repo.getDeadline({tpl}).series_through") == xs[0][1])
J(f"TB.repo.updateDeadline('{xs[1][0]}', {{status: 'done'}})")
T.check('then closing the gap jumps past both', J(f"TB.repo.getDeadline({tpl}).series_through") == xs[2][1])
nxt = J("TB.dates.addMonths(TB.dates.today().slice(0, 8) + '01', 2)")
T.check('calendar shows future instances (virtual)', JS(f"TB.deadlinesUI.placed('{nxt}', '{nxt}').some(p => p.d.series_id === {tpl} && String(p.d.id).startsWith('v'))"))
ics = J("TB.deadlinesUI.icsText(false, Date.now())")
T.check('ICS: series expanded with stable UIDs, no RRULE', f'UID:dl-{tpl}-{nxt}@timebox' in ics and 'RRULE' not in ics and ics.count(f'UID:dl-{tpl}-') >= 11, ics.count(f'UID:dl-{tpl}-'))
J("TB.inbox.show('deadlines')"); time.sleep(0.3)
vid = inst()[0][0]
T.check('series row shows its repeat text', 'Monthly' in J(f"document.querySelector('[data-deadline-id=\"{vid}\"] .dl-repeat').textContent"))
T.check('virtual instance countdown ticks without errors', J(f"!!document.querySelector('[data-countdown=\"{vid}\"]')") and not c.console_errors(), c.console_errors())

# ---- Extend…: history row, status extended, "extended from", undo ----
J(f"void TB.deadlinesUI.extendDialog(TB.repo.getDeadline('{vid}'))")
c.wait("document.getElementById('ext-form')", 3)
newd = add(60)
set_val('#ext-date', newd, 'change'); set_val('#ext-reason', 'landlord agreed')
J("document.getElementById('ext-go').click()"); time.sleep(0.3)
ext = JS(f"TB.sqlite.get('SELECT d.id, d.status, d.due_date, x.reason, x.old_due_date FROM deadlines d JOIN deadline_extensions x ON x.deadline_id = d.id WHERE d.series_id = {tpl}')")
T.check('extend: row materialized, status extended, history kept', ext and ext['status'] == 'extended' and ext['due_date'] == newd and ext['reason'] == 'landlord agreed', ext)
T.check('extend: panel says "extended from"', 'extended from' in J(f"document.querySelector('[data-deadline-id=\"{ext['id']}\"]').textContent"))
J("TB.undo.undo()"); time.sleep(0.3)
T.check('extend: one undo puts the virtual instance back', J(f"TB.sqlite.get('SELECT COUNT(*) AS n FROM deadline_extensions').n") == 0 and inst()[0][0] == vid)
T.check('extend: an earlier date is refused', 'later' in J(f"(() => {{ try {{ TB.repo.extendDeadline('{vid}', {{due_date: '2000-01-01', due_min: null, tz: 'UTC'}}); return ''; }} catch (e) {{ return e.message; }} }})()"))

# ---- skip one date, delete the series (rule too), undo ----
J(f"TB.repo.deleteDeadline('{vid}')")
T.check('delete one instance = cancelled row (no comeback)', JS(f"TB.repo.getDeadline('{vid}').status") == 'cancelled' and vid not in [x[0] for x in inst()])
rid = J(f"TB.repo.getDeadline({tpl}).rule_id")
J(f"TB.repo.deleteDeadline({tpl})")
T.check('delete series: template, instance rows and rule gone', J(f"TB.sqlite.get('SELECT (SELECT COUNT(*) FROM deadlines WHERE id = {tpl} OR series_id = {tpl}) + (SELECT COUNT(*) FROM recurrence_rules WHERE id = {rid}) AS n').n") == 0)
J("TB.undo.undo()"); time.sleep(0.2)
T.check('undo restores the series', J(f"TB.sqlite.get('SELECT COUNT(*) AS n FROM deadlines WHERE id = {tpl} OR series_id = {tpl}').n") >= 4 and J(f"TB.sqlite.get('SELECT COUNT(*) AS n FROM recurrence_rules WHERE id = {rid}').n") == 1)

# ---- templates: seminar makes a parent with dated steps; bill makes a monthly series ----
J("void TB.deadlinesUI.openDialog(null)")
c.wait("document.getElementById('dl-template')", 3)
set_val('#dl-date', add(10), 'change')
set_val('#dl-template', 'seminar', 'change')
set_val('#dl-title', 'RL seminar')
T.check('template: steps listed with dates before the talk', J("document.querySelectorAll('#dl-steps .dl-step-row').length") == 2)
J("document.querySelector('#dl-form').requestSubmit()"); time.sleep(0.3)
par = row('RL seminar')
kids = JS(f"TB.sqlite.all('SELECT title, due_date, tz, informational FROM deadlines WHERE parent_id = {par['id']} ORDER BY due_date')")
T.check('template: parent informational at 14:00, children dated -2 d / -1 d in its zone',
        par['informational'] == 1 and par['due_min'] == 840 and [k['due_date'] for k in kids] == [add(8), add(9)] and all(k['tz'] == par['tz'] for k in kids), kids)
T.check('parent progress 0/2', '0/2 steps done' in J(f"document.querySelector('[data-deadline-id=\"{par['id']}\"]').textContent"))
J(f"TB.repo.updateDeadline(TB.sqlite.get('SELECT id FROM deadlines WHERE parent_id = {par['id']} ORDER BY due_date').id, {{status: 'done'}})"); time.sleep(0.3)
T.check('parent progress 1/2', '1/2 steps done' in J(f"document.querySelector('[data-deadline-id=\"{par['id']}\"]').textContent"))
J("void TB.deadlinesUI.openDialog(null)")
c.wait("document.getElementById('dl-template')", 3)
set_val('#dl-date', add(5), 'change')
set_val('#dl-template', 'bill', 'change')
set_val('#dl-title', 'Phone bill')
T.check('bill template picks monthly repeat', J("document.getElementById('dl-repeat').value") == 'monthday')
J("document.querySelector('#dl-form').requestSubmit()"); time.sleep(0.3)
pb = row('Phone bill')
T.check('bill: series template with a deadline rule, all-day, 3 d + 1 d', pb and pb['rule_id'] and pb['due_min'] is None and json.loads(pb['reminders']) == [4320, 1440]
        and 'BYMONTHDAY' in J(f"TB.sqlite.get('SELECT rrule FROM recurrence_rules WHERE id = {pb['rule_id']} AND kind = \\'deadline\\'').rrule"), pb)
T.check('no console errors after series and templates', not c.console_errors(), c.console_errors())

# ---- keys: i goes back to the inbox, u twice hides ----
key('i'); T.check('i: Inbox tab', J("document.getElementById('tab-inbox').getAttribute('aria-pressed')") == 'true')
key('u'); key('u'); T.check('u again hides the sidebar', J("document.getElementById('app').dataset.sidebar") == 'closed')
key('u')
shot(c, 'v3-deadlines-panel.png')
c.drain()
T.check('desktop: console has no errors or warnings', not c.console_errors(), c.console_errors())
c.close()

# ---- phone: segments in the inbox screen, actions visible without hover, detail is a sheet ----
p = boot(width=390, height=844)
p.call("Emulation.setDeviceMetricsOverride", width=390, height=844, deviceScaleFactor=3, mobile=True)
p.call("Emulation.setTouchEmulationEnabled", enabled=True, maxTouchPoints=5)
time.sleep(1.6)
p.goto(p.js("location.href"))
p.wait("!document.getElementById('app').hidden", 10)
p.js("TB.repo.createDeadline({title: 'OS exam', kind: 'exam', due_date: TB.dates.addDays(TB.dates.today(), 2), due_min: 540, tz: 'Asia/Tehran'})")
p.js("document.getElementById('nav-inbox').click()"); time.sleep(0.3)
p.js("document.getElementById('tab-deadlines').click()"); time.sleep(0.3)
T.check('phone: Deadlines segment in the Inbox screen', p.js("!!document.querySelector('.deadline')"))
p.js("document.querySelector('.deadline .dl-row').click()"); time.sleep(0.3)
T.check('phone: tapping a row shows its actions, 44 px tall', p.js("(() => { const b = document.querySelector('.deadline-actions button'); const r = b.getBoundingClientRect(); return getComputedStyle(b.parentElement).opacity === '1' && r.height >= 44; })()"))
T.check('phone: no horizontal scroll', p.js("document.documentElement.scrollWidth <= innerWidth"))
shot(p, 'v3-deadlines-phone.png')
p.js("[...document.querySelectorAll('.deadline.is-open .deadline-actions button')].find(b => b.textContent === 'Details').click()"); time.sleep(0.4)
T.check('phone: detail is a bottom sheet', p.js("document.querySelector('dialog[open]').classList.contains('sheet')"))
shot(p, 'v3-deadline-detail-phone.png')
p.js("document.querySelectorAll('dialog[open]').forEach((d) => d.close(''))"); time.sleep(0.3)
p.js("document.getElementById('nav-calendar').click()"); time.sleep(0.5)
T.check('phone: Today card on the calendar with a live countdown', p.js("(() => { const c = document.querySelector('.dl-today'); return !!c && c.textContent.includes('OS exam') && !!c.querySelector('[data-countdown]').textContent; })()"))
shot(p, 'v3-today-card-phone.png')
T.finish(p)
