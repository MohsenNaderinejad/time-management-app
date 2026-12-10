"""Grades and GPA (PROMPTv3 8.7): scores on assessments, the course's grade so far, the weights warning, the target
and the average the rest needs (reachable / secured / not reachable), final grades, the term GPA and the grade scale."""
import json, time
from common import Checks, boot, shot

T = Checks("grades")
c = boot()
J = c.js
today = J("TB.dates.today()")
add = lambda d, n: J(f"TB.dates.addDays('{d}', {n})")
instr = J(f"TB.dates.startOfWeek('{add(today, -14)}', 6)")
plan = {
    "year": {"label": "Y", "start_date": add(instr, -7), "end_date": add(instr, 200)},
    "term": {"name": "Grades term", "start_date": add(instr, -7), "end_date": add(instr, 150), "instr_start": instr, "instr_end": add(instr, 120), "wkst": 6},
    "periods": [],
    "courses": [{"code": "CS1", "title": "Algorithms", "credits": 3, "meetings": []},
                {"code": "CS2", "title": "Networks", "credits": 2, "meetings": []}],
}
tid = J(f"TB.repo.createSemester({json.dumps(plan)})")
cid = lambda code: J(f"TB.sqlite.get(\"SELECT id FROM courses WHERE code = '{code}'\").id")
c1, c2 = cid('CS1'), cid('CS2')
sa = lambda o: J(f"TB.repo.saveAssessment({json.dumps(o)})")
sa({"course_id": c1, "kind": "midterm", "title": "Midterm", "weight_pct": 30, "score": 15, "max_score": 20})
sa({"course_id": c1, "kind": "quiz", "title": "Quiz", "weight_pct": 10, "score": 10, "max_score": 10})
sa({"course_id": c1, "kind": "final", "title": "Final", "weight_pct": 60})
sa({"course_id": c2, "kind": "project", "title": "Lab", "weight_pct": 50, "score": 18, "max_score": 20})
sa({"course_id": c2, "kind": "final", "title": "Exam", "weight_pct": 30})

J("void TB.semesterView.open()"); c.wait("document.querySelector('.split-item')", 3)
# Semester list is two levels: open the term first when its section isn't listed yet.
show = lambda sec: (J(f"(document.querySelector('.split-item[data-section=\"{sec}\"]') || (document.querySelector('.split-item[data-section=\"t{tid}\"]').click(), document.querySelector('.split-item[data-section=\"{sec}\"]'))).click()"), time.sleep(0.3))
show(f'g{tid}')
T.check('Grades section lists every course of the term', J("document.querySelectorAll('[data-grade-course]').length") == 2)
line = lambda cc: J(f"document.querySelector('[data-grade-course=\"{cc}\"]').textContent")
T.check('grade so far: 16.25 / 20 with 40 % graded', 'So far 16.25 / 20 (40 % graded)' in line(c1), line(c1))
T.check('target defaults to the pass mark: 10 needs 5.83 on the rest', J(f"document.getElementById('sv-target-{c1}').value") == '10' and 'Need 5.83 on average in the remaining 60 %' in line(c1), line(c1))
T.check('45 of 80 weight points already secure a 10', '10 is secured' in line(c2), line(c2))
show(f'k{c1}')
T.check('the course section shows the assessment score', '15/20' in J("document.getElementById('sv-body').textContent"))
J(f"(() => {{ const i = document.getElementById('sv-target-{c1}'); i.value = '17'; i.dispatchEvent(new Event('change')); }})()"); time.sleep(0.3)
T.check('target 17 → needs 17.5 on the remaining 60 %', 'Need 17.5 on average in the remaining 60 %' in line(c1), line(c1))
T.check('the target is kept per course', J(f"TB.state.settings.grade_targets['{c1}']") == 17)
J(f"(() => {{ const i = document.getElementById('sv-target-{c1}'); i.value = '20'; i.dispatchEvent(new Event('change')); }})()"); time.sleep(0.3)
T.check('target 20 → not reachable, flagged', 'Not reachable' in line(c1) and J(f"!!document.querySelector('[data-grade-course=\"{c1}\"] .sv-warn')"), line(c1))
show(f'g{tid}')
T.check('weights that do not add up to 100 are flagged', 'Weights add up to 80 %' in line(c2), line(c2))
gpa = lambda: J(f"document.querySelector('.sv-term[data-term=\"{tid}\"] .sv-gpa').textContent")
T.check('term GPA so far = (3·16.25 + 2·18) / 5 = 16.95', 'GPA 16.95 so far · 5 cr' in gpa(), gpa())
shot(c, "v3-grades.png")

# ---- the final grade replaces the running one in the GPA (edited inside the pane) ----
show(f'k{c1}')
J(f"[...document.querySelectorAll('[data-course-id=\"{c1}\"] .sv-head .btn')].find(b => b.textContent.trim() === 'Edit').click()"); c.wait("document.getElementById('se-final_grade')", 3)
J("(() => { const i = document.getElementById('se-final_grade'); i.value = '25'; i.dispatchEvent(new Event('input')); i.dispatchEvent(new Event('change')); })()")
J("document.getElementById('se-save').click()"); time.sleep(0.3)
T.check('a final grade above the scale is refused', 'between 0 and 20' in J("document.querySelector('dialog[open] .field-error').textContent"))
T.check('the editor opens inside the window, not as a second dialog', J("document.querySelectorAll('dialog[open]').length") == 1 and J("!!document.querySelector('.split-pane #se-form')"))
J("(() => { const i = document.getElementById('se-final_grade'); i.value = '17'; i.dispatchEvent(new Event('input')); i.dispatchEvent(new Event('change')); })()")
J("document.getElementById('se-save').click()"); time.sleep(0.4)
T.check('final grade shows on the course; target hidden', 'Final grade 17 / 20' in line(c1) and not J(f"!!document.getElementById('sv-target-{c1}')"), line(c1))
show(f'g{tid}')
T.check('GPA uses it: (3·17 + 2·18) / 5 = 17.4', 'GPA 17.4 so far' in gpa(), gpa())

# ---- the grade scale ----
J("[...document.querySelectorAll('#sv-body .btn')].find(b => b.textContent.startsWith('Grades out of')).click()"); c.wait("document.getElementById('se-max')", 3)
J("(() => { for (const [k, v] of [['max', '100'], ['pass', '50']]) { const i = document.getElementById('se-' + k); i.value = v; i.dispatchEvent(new Event('input')); i.dispatchEvent(new Event('change')); } })()")
J("document.getElementById('se-save').click()"); time.sleep(0.4)
T.check('scale 0-100: the running grade rescales (90 / 100 for 18/20)', 'So far 90 / 100' in line(c2), line(c2))

# ---- bad scores are refused in the repo ----
try:
    sa({"course_id": c1, "kind": "quiz", "title": "Bad", "weight_pct": 10, "score": -1, "max_score": 10}); bad = True
except RuntimeError: bad = False
T.check('a negative score is refused', not bad)
T.finish(c)
