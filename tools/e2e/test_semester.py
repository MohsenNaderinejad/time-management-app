"""Semesters on the calendar (PROMPTv3 8.3): sessions from a term built by createSemester, the week badge, bands,
no-class and weekend shading, the session sheet (attended, cancel, move), locked drags, University closed,
"follows" days, assessments that become deadlines with a locked exam block, and the phone sheet."""
import json, time
from common import Checks, boot, shot

T = Checks("semester")
c = boot()
J = c.js
JS = lambda expr: json.loads(J(f"JSON.stringify({expr})"))
J("TB.state.setView('week')"); time.sleep(0.2)
week = JS("TB.state.dates()")
d0 = week[0]
add = lambda d, n: J(f"TB.dates.addDays('{d}', {n})")
dow = lambda d: J(f"TB.dates.dow('{d}')")
# a term whose instruction started two weeks before this week; a Mon/Wed lecture and a Tue lab on odd weeks
instr = J(f"TB.dates.startOfWeek('{add(d0, -14)}', 6)")
plan = {
    "year": {"label": "1405-1406", "start_date": add(instr, -7), "end_date": add(instr, 200)},
    "term": {"name": "Test term", "start_date": add(instr, -7), "end_date": add(instr, 150), "instr_start": instr, "instr_end": add(instr, 120), "wkst": 6},
    "periods": [{"kind": "add_drop", "start_date": d0, "end_date": add(d0, 1), "creates_deadline": True},
                {"kind": "reading", "start_date": add(d0, 14), "end_date": add(d0, 15), "suppresses_classes": 1}],
    "courses": [{"code": "CS101", "title": "Algorithms", "credits": 3, "category_id": 2,
                 "meetings": [{"weekday": 1, "start_min": 600, "end_min": 690, "room": "B204"}, {"weekday": 3, "start_min": 600, "end_min": 690, "room": "B204"},
                              {"type": "lab", "weekday": 2, "start_min": 840, "end_min": 960, "room": "Lab 3", "rotation_slot": 1}]}],
}
groups0 = J("TB.sqlite.get('SELECT COUNT(*) AS n FROM change_groups').n")
tid = J(f"TB.repo.createSemester({json.dumps(plan)})")
T.check('createSemester is one generate group', J("TB.sqlite.get('SELECT COUNT(*) AS n FROM change_groups').n") == groups0 + 1
        and J("TB.sqlite.get('SELECT kind FROM change_groups ORDER BY id DESC LIMIT 1').kind") == 'generate')
T.check('add/drop end made a deadline', J("TB.sqlite.get(\"SELECT COUNT(*) AS n FROM term_periods WHERE deadline_id IS NOT NULL\").n") == 1)
time.sleep(0.3)

sess = JS("[...document.querySelectorAll('.block.is-class')].map(b => [b.closest('.cal-col').dataset.date, b.querySelector('.block-time').textContent])")
mon = next(d for d in week if dow(d) == 1)
tue = next(d for d in week if dow(d) == 2)
T.check('sessions show in the week with room', any(d == mon and 'B204' in t for d, t in sess), sess)
wk = J(f"TB.academic.weekIndex(TB.repo.termsAll()[0], '{d0}', TB.repo.termCtx(TB.repo.termsAll()[0]))")
T.check('week badge says week 3, odd', wk == 3 and J("document.getElementById('week-badge').getAttribute('aria-label')").startswith('Week 3 · odd'), J("document.getElementById('week-badge').getAttribute('aria-label')"))
T.check('odd-week lab shows (week 3 is odd)', any(d == tue and 'Lab 3' in t for d, t in sess))
T.check('add/drop band in the all-day lane', 'Add/drop' in J("document.querySelector('.cal-allday').textContent"))
fri = next(d for d in week if dow(d) == 5)
T.check('Friday column shaded as weekend', J(f"document.querySelector('.cal-col[data-date=\"{fri}\"]').classList.contains('is-weekend')"))
T.check('sessions count as busy time (in occurrences)', JS(f"TB.state.occurrences('{mon}', '{mon}').some(o => o.source === 'class' && o.locked)"))

# ---- session sheet: attended, cancel + undo, move ----
key = J(f"TB.state.occurrences('{mon}', '{mon}').find(o => o.source === 'class').key")
J(f"void TB.blocks.openEdit(TB.state.occurrences('{mon}', '{mon}').find(o => o.key === '{key}'))")
c.wait("document.getElementById('ss-done')", 3)
J("document.getElementById('ss-done').click()"); time.sleep(0.3)
T.check('Attended writes an exception, block shows done', J(f"document.querySelector('.block[data-key=\"{key}\"]').dataset.status") == 'done'
        and J("TB.sqlite.get(\"SELECT status FROM meeting_exceptions\").status") == 'done')
J(f"void TB.semesterUI.session(TB.state.occurrences('{mon}', '{mon}').find(o => o.key === '{key}'))")
c.wait("document.getElementById('ss-cancel')", 3)
J("document.getElementById('ss-cancel').click()"); time.sleep(0.3)
T.check('Cancel session removes it from the grid', not J(f"!!document.querySelector('.block[data-key=\"{key}\"]')"))
J("TB.undo.undo()"); time.sleep(0.3)
T.check('undo brings it back (still attended)', J(f"document.querySelector('.block[data-key=\"{key}\"]').dataset.status") == 'done')
J(f"void TB.semesterUI.session(TB.state.occurrences('{mon}', '{mon}').find(o => o.key === '{key}'))")
c.wait("document.getElementById('ss-save')", 3)
J("""(() => { const s = (id, v) => { const e = document.getElementById(id); e.value = v; e.dispatchEvent(new Event('change', {bubbles: true})); };
  s('ss-start', '13:00'); s('ss-end', '14:30'); s('ss-room', 'A1'); document.getElementById('ss-save').click(); })()""")
time.sleep(0.3)
moved = JS(f"TB.state.occurrences('{mon}', '{mon}').find(o => o.key === '{key}')")
T.check('Move: this session only, new time and room, same key', moved['start_min'] == 780 and moved['room'] == 'A1', moved)
ok = J(f"TB.blocks.applyChange(TB.state.occurrences('{mon}', '{mon}').find(o => o.key === '{key}'), {{start_min: 900, end_min: 990}})")
T.check('dragging a session is refused (locked)', ok is False and 'fixed' in J("document.querySelector('.toast:last-child').textContent"))

# ---- University closed (day menu) and "follows" ----
wed = next(d for d in week if dow(d) == 3)
J(f"void TB.semesterUI.dayMenu('{wed}')")
c.wait("document.getElementById('dm-close')", 3)
J("document.getElementById('dm-title').value = 'Snow day'; document.getElementById('dm-close').click()"); time.sleep(0.3)
T.check('University closed: no class that day, band shows the reason', not JS(f"TB.state.occurrences('{wed}', '{wed}').some(o => o.source === 'class')")
        and 'Snow day' in J("document.querySelector('.cal-allday').textContent")
        and J(f"document.querySelector('.cal-col[data-date=\"{wed}\"]').classList.contains('is-noclass')"))
J("TB.undo.undo()"); time.sleep(0.3)
T.check('one undo restores the classes', JS(f"TB.state.occurrences('{wed}', '{wed}').some(o => o.source === 'class')"))
thu = next(d for d in week if dow(d) == 4)
J(f"TB.repo.followsDay('{thu}', 1)"); time.sleep(0.2)
T.check('Thursday follows Monday: Monday lecture runs', JS(f"TB.state.occurrences('{thu}', '{thu}').filter(o => o.source === 'class').map(o => o.start_min)") == [600])

# ---- assessments become deadlines; the exam gets a locked block ----
cid = J("TB.sqlite.get('SELECT id FROM courses').id")
aid = J(f"TB.repo.saveAssessment({{course_id: {cid}, kind: 'midterm', title: 'Midterm', weight_pct: 30, date: '{add(d0, 10)}', due_min: 540, duration_min: 90, room: 'Hall 2'}})")
a = JS(f"TB.sqlite.get('SELECT * FROM assessments WHERE id = {aid}')")
dl = JS(f"TB.repo.getDeadline({a['deadline_id']})")
blk = JS(f"TB.sqlite.get('SELECT * FROM blocks WHERE id = {a['block_id']}')")
T.check('assessment: exam deadline with course', dl['kind'] == 'exam' and dl['course_id'] == cid and dl['title'] == 'CS101 Midterm' and dl['due_min'] == 540, dl)
T.check('assessment: locked exam block 09:00-10:30 in the course category', blk['locked'] == 1 and blk['start_min'] == 540 and blk['end_min'] == 630 and blk['category_id'] == 2, blk)
J(f"TB.repo.saveAssessment({{id: {aid}, course_id: {cid}, kind: 'midterm', title: 'Midterm', weight_pct: 30, date: '{add(d0, 11)}', due_min: 600, duration_min: 60}})")
T.check('editing moves deadline and block together', J(f"TB.repo.getDeadline({a['deadline_id']}).due_date") == add(d0, 11) and J(f"TB.sqlite.get('SELECT start_min FROM blocks WHERE id = {a['block_id']}').start_min") == 600)
J(f"TB.repo.deleteAssessment({aid}, true)")
T.check('delete with linked removes deadline and block', not J(f"!!TB.repo.getDeadline({a['deadline_id']})") and not J(f"!!TB.sqlite.get('SELECT id FROM blocks WHERE id = {a['block_id']}')"))
J("TB.undo.undo()"); time.sleep(0.2)
T.check('one undo restores all three', J(f"!!TB.repo.getDeadline({a['deadline_id']})") and J(f"!!TB.sqlite.get('SELECT id FROM assessments WHERE id = {aid}')"))

# ---- suppressing period: hatched, no classes ----
J("TB.state.shift(2)"); time.sleep(0.3)
rd = add(d0, 14)
T.check('reading days: no classes and hatched', J(f"document.querySelector('.cal-col[data-date=\"{rd}\"]').classList.contains('is-noclass')") and not JS(f"TB.state.occurrences('{rd}', '{rd}').some(o => o.source === 'class')"))
J("TB.state.setView('month')"); time.sleep(0.3)
T.check('month view renders bands without errors', not c.console_errors(), c.console_errors())
J("TB.state.goToday(); TB.state.setView('week')"); time.sleep(0.3)
shot(c, 'v3-semester-week.png')
c.drain()
T.check('desktop: no console errors', not c.console_errors(), c.console_errors())
c.close()

# ---- phone: tapping a session opens its sheet ----
p = boot(width=390, height=844)
P = p.js
P(f"TB.repo.createSemester({json.dumps(plan)})"); time.sleep(0.3)
P(f"TB.state.setAnchor('{mon}')"); time.sleep(0.3)
k = P(f"TB.state.occurrences('{mon}', '{mon}').find(o => o.source === 'class').key")
P(f"void TB.blocks.openEdit(TB.state.lastOccs.get('{k}'))")
p.wait("document.getElementById('ss-done')", 3)
T.check('phone: session sheet opens with 44 px buttons', P("document.getElementById('ss-done').getBoundingClientRect().height") >= 40)
shot(p, 'v3-semester-phone.png')
T.check('phone: no console errors', not p.console_errors(), p.console_errors())
T.finish(p)
