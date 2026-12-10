"""Calendar file import (PROMPTv3 7.10, P2): pick an .ics in the dialog, preview as holidays or deadlines (skips listed
with reasons), import as one Undo, dedupe by UID on a second import, imported EXDATEs skip a repeating deadline's dates,
holidays stop classes and skip-holiday repeats, and untrusted text is shown as text."""
import json, time
from common import Checks, boot, shot

T = Checks("import")
c = boot()
J = c.js
today = J("TB.dates.today()")
add = lambda d, n: J(f"TB.dates.addDays('{d}', {n})")
ymd = lambda d: d.replace('-', '')
d1, d2, d3 = add(today, 10), add(today, 20), add(today, 30)
ics = "\r\n".join([
    "BEGIN:VCALENDAR", "VERSION:2.0",
    "BEGIN:VEVENT", "UID:break@uni", "SUMMARY:Winter break", f"DTSTART;VALUE=DATE:{ymd(d1)}", f"DTEND;VALUE=DATE:{ymd(add(d1, 3))}", "END:VEVENT",
    "BEGIN:VEVENT", "UID:exam@uni", "SUMMARY:<img src=x onerror=alert(1)> Final exam", f"DTSTART:{ymd(d2)}T053000Z", "END:VEVENT",
    "BEGIN:VEVENT", "UID:hw@uni", "SUMMARY:Weekly HW", f"DTSTART;TZID=Asia/Tehran:{ymd(d1)}T235900", "RRULE:FREQ=WEEKLY;COUNT=4", f"EXDATE;TZID=Asia/Tehran:{ymd(add(d1, 7))}T235900", "END:VEVENT",
    "BEGIN:VEVENT", "UID:bad@uni", "SUMMARY:Bad zone", f"DTSTART;TZID=Mars/Olympus:{ymd(d3)}T090000", "END:VEVENT",
    "END:VCALENDAR"])

def open_and_pick():
    J("void TB.deadlinesUI.importDialog('deadlines')"); c.wait("document.getElementById('ics-file')", 3)
    J(f"(() => {{ const dt = new DataTransfer(); dt.items.add(new File([{json.dumps(ics)}], 'uni.ics', {{type: 'text/calendar'}})); const i = document.getElementById('ics-file'); i.files = dt.files; i.dispatchEvent(new Event('change')); }})()")
    c.wait("!document.getElementById('ics-import').disabled || document.getElementById('ics-preview').textContent.includes('Nothing')", 3)
prev = lambda: J("document.getElementById('ics-preview').textContent")
groups = lambda: J("TB.sqlite.get('SELECT COUNT(*) AS n FROM change_groups').n")

open_and_pick()
T.check('preview as deadlines: 3 to add, the bad zone skipped with its reason', 'Will add 3 deadlines' in prev() and 'Mars/Olympus is not supported' in prev(), prev())
T.check('untrusted text renders as text (no img element)', not J("!!document.querySelector('#ics-preview img')") and '<img' in prev())
J("document.getElementById('ics-target-holidays').click()"); time.sleep(0.2)
T.check('switching to holidays: 3 days from the break, timed ones skipped', 'Will add 3 holidays' in prev() and 'has a time' in prev(), prev())
shot(c, "v3-import.png")
g0 = groups()
J("document.getElementById('ics-import').click()"); time.sleep(0.4)
T.check('holidays imported as day overrides from the file, one group', J(f"TB.sqlite.get(\"SELECT COUNT(*) AS n FROM day_overrides WHERE source = 'ics' AND ext_uid = 'break@uni'\").n") == 3 and groups() == g0 + 1)

open_and_pick()
J("document.getElementById('ics-target-holidays').click()"); time.sleep(0.2)
T.check('second import as holidays: nothing new', 'Nothing to add' in prev() and J("document.getElementById('ics-import').disabled"), prev())
J("document.getElementById('ics-target-deadlines').click()"); time.sleep(0.2)
J("document.getElementById('ics-import').click()"); time.sleep(0.4)
exam = json.loads(J("JSON.stringify(TB.sqlite.get(\"SELECT * FROM deadlines WHERE ext_uid = 'exam@uni'\"))"))
T.check('a Z time becomes local wall time in the local zone', exam and exam['due_min'] is not None and exam['tz'] == J("Intl.DateTimeFormat().resolvedOptions().timeZone"), exam)
hw = json.loads(J("JSON.stringify(TB.sqlite.get(\"SELECT * FROM deadlines WHERE ext_uid = 'hw@uni'\"))"))
T.check('a TZID time keeps its zone; the repeat stays a series', hw['tz'] == 'Asia/Tehran' and hw['due_min'] == 1439 and hw['rule_id'] is not None, hw)
inst = json.loads(J(f"JSON.stringify(TB.repo.instancesOf(TB.repo.getDeadline({hw['id']}), '{today}', '{add(today, 60)}').map(x => x.due_date))"))
T.check('EXDATE skips that week: 3 of the 4 dates', inst == [d1, add(d1, 14), add(d1, 21)], inst)

open_and_pick()
T.check('second import as deadlines: deduped by UID', 'Nothing to add' in prev() and 'already imported' in prev(), prev())
J("document.querySelector('dialog[open] .dlg-foot .btn').click()"); time.sleep(0.2)
J("TB.undo.undo()"); time.sleep(0.3)
T.check('one Undo removes the imported deadlines and their series', J("TB.sqlite.get(\"SELECT COUNT(*) AS n FROM deadlines WHERE ext_uid LIKE '%@uni'\").n") == 0
        and J("TB.sqlite.get(\"SELECT COUNT(*) AS n FROM recurrence_rules WHERE kind = 'deadline'\").n") == 0)

# ---- an imported holiday stops a skip-holidays repeat ----
rid = J(f"TB.repo.createRule({{title: 'Gym', rrule: 'FREQ=DAILY;INTERVAL=1;WKST=MO', start_min: 420, end_min: 480, dtstart: '{today}'}})")
J(f"TB.repo.setSkipHolidays({rid}, true)")
T.check('a skip-holidays series drops the imported break days', J(f"TB.state.occurrences('{d1}', '{add(d1, 3)}').filter(o => o.rule_id === {rid}).length") == 1)
T.finish(c)
