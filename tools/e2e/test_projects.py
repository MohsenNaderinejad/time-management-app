"""Projects (PROMPTv3 10): quick-add +name, cards (countdown, progress, forecast), project page (timeline, tasks by
milestone, board, checklists), templates, the done flow, delete keeping tasks with one Undo, the calendar stripe and
dimming, the finish line's project slack, the semester link, and the phone entry behind ⋯."""
import json, time
from common import Checks, boot, shot

T = Checks("projects")
c = boot()
J = c.js
JS = lambda expr: json.loads(J(f"JSON.stringify({expr})"))
today = J("TB.dates.today()")
add = lambda d, n: J(f"TB.dates.addDays('{d}', {n})")
def qa(text):
    J(f"(() => {{ const i = document.getElementById('quickadd-input'); i.value = {json.dumps(text)}; i.dispatchEvent(new Event('input', {{bubbles: true}})); i.dispatchEvent(new KeyboardEvent('keydown', {{key: 'Enter', bubbles: true}})); }})()"); time.sleep(0.3)
def dlg_btn(text): J(f"[...document.querySelectorAll('dialog[open] .btn')].find(b => b.textContent.trim() === {json.dumps(text)}).click()"); time.sleep(0.3)
count = lambda sql: J(f"TB.sqlite.get({json.dumps(sql)}).n")

# ---- create with a finish line, then quick-add +name ----
pid = J(f"TB.repo.createProject({{title: 'Compiler', color: '#8b5cf6', category_id: 2, final: {{due_date: '{add(today, 20)}', due_min: 1439, tz: 'Asia/Tehran'}}}})")
T.check('slug from the title; the finish line is a final milestone', J(f"TB.repo.getProject({pid}).slug") == 'compiler' and J(f"TB.repo.finalOf({pid}).kind") == 'milestone')
try:
    J(f"TB.repo.createDeadline({{title: 'Second finish', due_date: '{today}', project_id: {pid}, is_final: 1}})"); second = True
except RuntimeError: second = False
T.check('at most one finish line per project (index refuses a second)', not second)
qa('Fix parser +comp ~2h')
qa(f'Write intro +compiler @{add(today, 1)} 9-11')
qa('Report draft {fri 23:59} +compiler')
T.check('quick-add +name: task, block and milestone in the project', count(f"SELECT COUNT(*) AS n FROM tasks WHERE project_id = {pid} AND title = 'Fix parser' AND estimate_min = 120") == 1
        and count(f"SELECT COUNT(*) AS n FROM blocks WHERE project_id = {pid} AND title = 'Write intro'") == 1
        and count(f"SELECT COUNT(*) AS n FROM deadlines WHERE project_id = {pid} AND title = 'Report draft' AND kind = 'milestone'") == 1)
T.check('the project category fills in', J(f"TB.sqlite.get(\"SELECT category_id FROM tasks WHERE title = 'Fix parser'\").category_id") == 2)
qa('Grade C+ +1')
T.check('+1 and C+ stay text', count("SELECT COUNT(*) AS n FROM tasks WHERE title = 'Grade C+ +1'") == 1)

# ---- the card: countdown, progress, forecast ----
t1 = J("TB.sqlite.get(\"SELECT id FROM tasks WHERE title = 'Fix parser'\").id")
t2 = J(f"TB.repo.createTask({{title: 'Lexer', estimate_min: 120, project_id: {pid}}})")
J(f"TB.repo.createBlock({{date: '{add(today, -3)}', start_min: 600, end_min: 720, title: 'Lexer work', task_id: {t2}, status: 'done'}})")
J("void TB.projectsUI.open()"); c.wait("document.querySelector('.pj-card')", 3)
card = lambda: J(f"document.querySelector('.pj-card[data-project=\"{pid}\"]').textContent")
T.check('card: next milestone with a live countdown chip', J(f"!!document.querySelector('.pj-card[data-project=\"{pid}\"] [data-countdown]')") and 'Report draft' in card(), card())
T.check('card: progress 0 % with 0/2 tasks', '0/2 tasks' in card() and '0%' in card(), card())
T.check('card: forecast chip from the recent pace (2 h in 28 days)', 'Behind by' in card() or 'On pace' in card(), card())
J(f"TB.repo.updateTask({t1}, {{status: 'done'}})"); time.sleep(0.4)
T.check('progress moves when a task is done (weighted by estimates: 50 %)', '1/2 tasks' in card() and '50%' in card(), card())
shot(c, 'v3-projects-list.png')

# ---- the page: timeline, groups, checklist, board ----
J(f"document.querySelector('.pj-card[data-project=\"{pid}\"] .pj-card-open').click()"); c.wait("document.getElementById('pj-back')", 3)
T.check('page: milestone timeline with a today marker and the finish line', J("document.querySelectorAll('.pj-dot').length") == 2 and J("!!document.querySelector('.pj-today')")
        and J("!!document.querySelector('.pj-dot.is-final')"))
ms = J(f"TB.sqlite.get(\"SELECT id FROM deadlines WHERE title = 'Report draft'\").id")
J(f"TB.repo.updateTask({t2}, {{milestone_id: {ms}}})"); time.sleep(0.3)
T.check('tasks grouped by milestone', J(f"!!document.querySelector('.pj-group[data-milestone=\"{ms}\"] .pj-task[data-task=\"{t2}\"]')"))
try:
    other = J("TB.repo.createProject({title: 'Other'})")
    J(f"TB.repo.updateTask({t2}, {{milestone_id: {J(f'TB.repo.createDeadline({{title: \"X\", due_date: \"{today}\", project_id: {other}}})')}}})"); crossed = True
except RuntimeError: crossed = False
T.check("a task cannot take another project's milestone", not crossed)
J(f"document.querySelector('.pj-task[data-task=\"{t2}\"] .pj-check-toggle').click()"); time.sleep(0.3)
for item in ['Tokens', 'Errors']:
    J(f"(() => {{ const i = document.querySelector('.pj-task[data-task=\"{t2}\"] .pj-item-add'); i.value = '{item}'; i.dispatchEvent(new KeyboardEvent('keydown', {{key: 'Enter', bubbles: true}})); }})()"); time.sleep(0.3)
J(f"document.querySelector('.pj-task[data-task=\"{t2}\"] .pj-item input').click()"); time.sleep(0.3)
T.check('checklist: 1/2 shown, counts half of the task toward progress (75 %)', J(f"document.querySelector('.pj-task[data-task=\"{t2}\"] .pj-check-toggle').textContent") == '1/2'
        and J("document.querySelector('.pj-progress-lg').textContent").strip() == '75%', J("document.querySelector('.pj-progress-lg').textContent"))
shot(c, 'v3-projects-page.png')
J(f"TB.repo.updateTask({t2}, {{status: 'open'}})")  # its past block marked it scheduled (v1 rule)
J("document.getElementById('pj-view-board').click()"); time.sleep(0.3)
T.check('board: To do · Scheduled · Done', JS("[...document.querySelectorAll('.pj-col')].map(x => x.dataset.col)") == ['todo', 'scheduled', 'done'])
J(f"document.querySelector('.pj-col[data-col=\"todo\"] .pj-task[data-task=\"{t2}\"] .pj-move').click()"); time.sleep(0.4)
T.check('board: moving to Scheduled books a free slot linked to the task and project', J(f"TB.repo.getTask({t2}).status") == 'scheduled'
        and count(f"SELECT COUNT(*) AS n FROM blocks WHERE task_id = {t2} AND project_id = {pid} AND status = 'planned'") == 1
        and J(f"!!document.querySelector('.pj-col[data-col=\"scheduled\"] .pj-task[data-task=\"{t2}\"]')"))
shot(c, 'v3-projects-board.png')

# ---- project slack on the finish line uses M(p) ----
fin = JS(f"TB.repo.finalOf({pid})")
sl = JS(f"TB.deadlinesUI.slackAll([TB.repo.getDeadline({fin['id']})], Date.now()).get({fin['id']})")
T.check('finish line slack: E = R + S over the project, done = S', sl and sl['done'] == 120 and sl['E'] == 120 + J(f"TB.repo.projectStats(TB.repo.getProject({pid}), '{today}').remaining"), sl)

# ---- calendar: stripe, Only this project ----
J("document.querySelector('dialog[open]').close('')"); time.sleep(0.2)
J(f"TB.state.setAnchor('{add(today, 1)}'); TB.state.setView('day')"); time.sleep(0.4)
T.check('calendar: a project block has the project stripe', J("[...document.querySelectorAll('.block.has-proj')].some(b => b.textContent.includes('Write intro'))"))
J(f"TB.projectsUI.setFocus({pid})"); time.sleep(0.4)
T.check('Only this project dims the others and shows a clearable chip', J("!!document.getElementById('pj-focus')")
        and not J("[...document.querySelectorAll('.block.is-dimmed')].some(b => b.textContent.includes('Write intro'))")
        and J("document.querySelectorAll('.block.is-dimmed').length") > 0)
J("document.querySelector('#pj-focus button').click()"); time.sleep(0.3)
T.check('clearing the chip undims', J("document.querySelectorAll('.block.is-dimmed').length") == 0)

# ---- template, done flow, delete + one Undo ----
tp = J(f"TB.repo.projectFromTemplate(TB.repo.templatesAll().find(t => t.id === 'paper'), 'NeurIPS', {{due_date: '{add(today, 40)}', due_min: 1439, tz: 'Etc/GMT+12'}})")
T.check('template: milestones at offsets in AoE, tasks under them, one group', JS(f"TB.repo.milestonesOf({tp}).map(d => [d.title, d.due_date, d.tz, d.is_final])")
        == [['Abstract', add(today, 33), 'Etc/GMT+12', 0], ['Paper', add(today, 40), 'Etc/GMT+12', 1], ['Camera-ready', add(today, 70), 'Etc/GMT+12', 0]]
        and count(f"SELECT COUNT(*) AS n FROM tasks WHERE project_id = {tp} AND milestone_id IS NOT NULL") == 4
        and J("TB.sqlite.get('SELECT kind FROM change_groups ORDER BY id DESC LIMIT 1').kind") == 'generate')
J(f"TB.repo.saveProjectTemplate({tp}, 'My paper')")
T.check('Save as template stores offsets from the finish line', JS("TB.state.settings.project_templates || TB.repo.getSettings().project_templates")[-1]['milestones'][0]['offset'] == -7)
J(f"void TB.projectsUI.finish(TB.repo.getProject({tp}), 'done')"); c.wait("[...document.querySelectorAll('dialog[open] .btn')].some(b => b.textContent === 'Tasks to the inbox')", 3)
dlg_btn('Tasks to the inbox')
T.check('done flow: open tasks back to the inbox, open milestones cancelled, project done with status_at, one group',
        count(f"SELECT COUNT(*) AS n FROM tasks WHERE project_id = {tp}") == 0 and count("SELECT COUNT(*) AS n FROM tasks WHERE title = 'Write the abstract' AND project_id IS NULL") == 1
        and count(f"SELECT COUNT(*) AS n FROM deadlines WHERE project_id = {tp} AND status = 'open'") == 0
        and J(f"TB.repo.getProject({tp}).status") == 'done' and J(f"TB.repo.getProject({tp}).status_at") is not None)
J("TB.undo.undo()"); time.sleep(0.3)
T.check('one Undo reopens it all', J(f"TB.repo.getProject({tp}).status") == 'active' and count(f"SELECT COUNT(*) AS n FROM tasks WHERE project_id = {tp}") == 4)

J(f"void TB.projectsUI.remove(TB.repo.getProject({pid}))"); c.wait("[...document.querySelectorAll('dialog[open] .btn')].some(b => b.textContent === 'Keep tasks and blocks')", 3)
dlg_btn('Keep tasks and blocks')
T.check('delete keeping tasks: project gone, tasks and blocks stay unlinked', J(f"TB.repo.getProject({pid})") is None
        and count("SELECT COUNT(*) AS n FROM tasks WHERE title IN ('Fix parser', 'Lexer') AND project_id IS NULL") == 2
        and count("SELECT COUNT(*) AS n FROM blocks WHERE title = 'Write intro' AND project_id IS NULL") == 1)
J("TB.undo.undo()"); time.sleep(0.3)
T.check('one Undo restores the project and every link', J(f"TB.repo.getProject({pid}).title") == 'Compiler'
        and count(f"SELECT COUNT(*) AS n FROM tasks WHERE project_id = {pid}") == 2 and J(f"TB.repo.finalOf({pid}).id") == fin['id']
        and J(f"TB.repo.checklistOf({t2}).length") == 2)
J(f"TB.repo.deleteProject({pid}, true)")
T.check('delete with its work removes tasks, checklist items, one-off blocks and milestones', count("SELECT COUNT(*) AS n FROM tasks WHERE title IN ('Fix parser', 'Lexer')") == 0
        and count(f"SELECT COUNT(*) AS n FROM checklist_items WHERE task_id = {t2}") == 0 and count(f"SELECT COUNT(*) AS n FROM deadlines WHERE id = {fin['id']}") == 0)
J("TB.undo.undo()"); time.sleep(0.3)
T.check('and one Undo brings them back', count("SELECT COUNT(*) AS n FROM tasks WHERE title IN ('Fix parser', 'Lexer')") == 2 and J(f"TB.repo.checklistOf({t2}).length") == 2)

# ---- semester link ----
sem = {"year": {"label": "Y", "start_date": today, "end_date": add(today, 120)},
       "term": {"name": "T", "start_date": today, "end_date": add(today, 100), "instr_start": today, "instr_end": add(today, 90), "wkst": 6},
       "courses": [{"code": "CS9", "title": "Compilers", "category_id": 2, "meetings": [],
                    "assessments": [{"kind": "project", "title": "Final project", "weight_pct": 30, "date": add(today, 60), "due_min": 1439}]}]}
J(f"TB.repo.createSemester({json.dumps(sem)})")
aid = J("TB.sqlite.get(\"SELECT id FROM assessments WHERE kind = 'project'\").id")
np = J(f"TB.repo.projectFromAssessment({aid})")
T.check('assessment of kind project → a project with the course, its deadline the finish line', J(f"TB.repo.getProject({np}).title") == 'Compilers Final project'
        and J(f"TB.repo.getProject({np}).course_id") is not None and J(f"TB.repo.finalOf({np}).due_date") == add(today, 60))
T.check('desktop: console has no errors or warnings', not c.console_errors(), c.console_errors())
c.close()

# ---- phone: ⋯ → Projects opens the view as a sheet ----
c = boot(width=390, height=844)
J = c.js
J("TB.repo.createProject({title: 'Visa application', color: '#0d9488'})")
J("document.getElementById('btn-more').click()"); time.sleep(0.4)
T.check('phone: ⋯ menu has Projects', J("[...document.querySelectorAll('.menu-item')].some(b => b.textContent === 'Projects')"))
J("[...document.querySelectorAll('.menu-item')].find(b => b.textContent === 'Projects').click()"); time.sleep(0.6)
T.check('phone: projects view opens as a sheet with the card', J("!!document.querySelector('dialog.sheet[open] .pj-card')"))
J("document.querySelector('.pj-card .pj-card-open').click()"); time.sleep(0.4)
T.check('phone: page buttons are 44 px', J("Math.min(...[...document.querySelectorAll('.pj-head .btn')].filter(b => b.offsetParent).map(b => b.getBoundingClientRect().height))") >= 44)
shot(c, 'v3-projects-phone.png')
T.check('console has no errors or warnings', not c.console_errors(), c.console_errors())
T.finish(c)
