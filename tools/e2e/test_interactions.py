"""P0 interactions: drag create/move/resize, Esc, snapping, overlaps, inbox drop, done→task, delete/undo, keyboard nudges."""
import json, time
from common import Checks, boot, shot

T = Checks("interactions")
c = boot(seed=False)
J = lambda e: c.js(e)
D0 = J("TB.state.dates()[2]")  # Wednesday column of current week
D1 = J("TB.state.dates()[3]")
def col_x(date): return J(f"(()=>{{const r=document.querySelector('.cal-col[data-date=\"{date}\"]').getBoundingClientRect();return r.left+r.width/2}})()")
def y_of(minute): return J(f"(()=>{{const g=TB.grid.geometry();const r=document.querySelector('.cal-col').getBoundingClientRect();return r.top+({minute}-g.dayStart)*g.ppm}})()")
J("document.querySelector('.cal-scroll').scrollTop = (9*60-7*60)*TB.grid.geometry().ppm - 20")
time.sleep(0.2)

# drag-create 10:00 -> 11:30 on Wed
x = col_x(D0)
c.drag(x, y_of(600) + 2, x, y_of(690) + 2)
c.wait("document.querySelector('dialog.dlg[open]')", 3)
pref = J("[document.getElementById('bd-date').value, document.getElementById('bd-start').value, document.getElementById('bd-end').value]")
T.check('create: dialog prefilled from drag', pref == [D0, '10:00', '11:30'], pref)
c.type('Deep work'); c.key('Enter', vk=13, text='\r')
time.sleep(0.4)
b = J("JSON.stringify(TB.repo.blocksInRange('2000-01-01','2100-01-01'))"); bl = json.loads(b)
T.check('create: block saved', len(bl) == 1 and bl[0]['title'] == 'Deep work' and bl[0]['start_min'] == 600 and bl[0]['end_min'] == 690, b)

# move to Thu 13:00 (grab from middle)
def blk_rect(): return J("(()=>{const r=document.querySelector('.block[data-key=\"b1\"]').getBoundingClientRect();return [r.left+r.width/2, r.top, r.bottom]})()")
bx, top, bot = blk_rect()
c.drag(bx, top + 30, col_x(D1), y_of(780) + 30)
time.sleep(0.4)
r = json.loads(J("JSON.stringify(TB.repo.getBlock(1))"))
T.check('move: across days, duration kept, snapped', r['date'] == D1 and r['start_min'] == 780 and r['end_min'] == 870, (r['date'], r['start_min'], r['end_min']))

# resize bottom to 15:00, top to 12:15
bx, top, bot = blk_rect()
c.drag(bx, bot - 2, bx, y_of(900) + 3)
time.sleep(0.3)
r = json.loads(J("JSON.stringify(TB.repo.getBlock(1))"))
T.check('resize: bottom edge', r['end_min'] == 900 and r['start_min'] == 780, (r['start_min'], r['end_min']))
bx, top, bot = blk_rect()
c.drag(bx, top + 2, bx, y_of(735) + 1)
time.sleep(0.3)
r = json.loads(J("JSON.stringify(TB.repo.getBlock(1))"))
T.check('resize: top edge', r['start_min'] == 735 and r['end_min'] == 900, (r['start_min'], r['end_min']))

# Esc cancels a move
bx, top, bot = blk_rect()
c.mouse("mouseMoved", bx, top + 30, buttons=0); c.mouse("mousePressed", bx, top + 30)
for i in range(1, 6): c.mouse("mouseMoved", bx, top + 30 + i * 30)
c.key('Escape', vk=27)
c.mouse("mouseReleased", bx, top + 180, buttons=0)
time.sleep(0.3)
r = json.loads(J("JSON.stringify(TB.repo.getBlock(1))"))
T.check('esc: cancels drag, nothing saved', r['start_min'] == 735 and r['end_min'] == 900, (r['start_min'], r['end_min']))
T.check('esc: block back in place', abs(blk_rect()[1] - top) < 2)

# slot_min 30 changes snapping
J("TB.repo.setSettings({slot_min:30})"); time.sleep(0.3)
bx, top, bot = blk_rect()
c.drag(bx, top + 2, bx, y_of(700) + 1)   # 11:40 -> snaps to 11:30
time.sleep(0.3)
r = json.loads(J("JSON.stringify(TB.repo.getBlock(1))"))
T.check('slot 30: resize snaps to 30', r['start_min'] == 690, r['start_min'])
J("TB.repo.setSettings({slot_min:15})"); time.sleep(0.2)

# overlap: add block 14:00-16:00 same day; touching block 15:00-16:00 at 15:00 edge
J(f"TB.repo.createBlock({{date:'{D1}', start_min:840, end_min:960, title:'Overlapper'}})")
J(f"TB.repo.createBlock({{date:'{D1}', start_min:960, end_min:1020, title:'Toucher'}})")
time.sleep(0.3)
flags = J("[...document.querySelectorAll('.block')].map(b=>[b.querySelector('.block-title span').textContent, b.classList.contains('is-overlap'), b.style.getPropertyValue('--w')])")
fd = {f[0]: f for f in flags}
T.check('overlap: a later start stacks (indented, still wide) and both are flagged', fd['Deep work'][1] and fd['Overlapper'][1] and fd['Deep work'][2] == '1' and 0.5 <= float(fd['Overlapper'][2]) < 1, flags)
T.check('overlap: touching not flagged', not fd['Toucher'][1], fd['Toucher'])
T.check('overlap: tooltip', 'Overlaps with: Overlapper' in J("document.querySelector('.block[data-key=\"b1\"]').title"))

# inbox: add task via form, drag onto grid
J("document.getElementById('inbox-title').focus()")
c.type('Write lab report')
J("document.getElementById('inbox-est').value='90'; document.getElementById('inbox-est').dispatchEvent(new Event('input'))")
J("document.querySelector('.inbox-form').requestSubmit()"); time.sleep(0.3)
t = json.loads(J("JSON.stringify(TB.repo.listTasks())"))
T.check('inbox: task added', len(t) == 1 and t[0]['estimate_min'] == 90, t)
tr = J("(()=>{const r=document.querySelector('.task[data-task-id] .task-title').getBoundingClientRect();return [r.left+30,r.top+8]})()")
c.drag(tr[0], tr[1], col_x(D0), y_of(570) + 2, steps=12)
time.sleep(0.4)
nb = json.loads(J(f"JSON.stringify(TB.repo.blocksInRange('{D0}','{D0}'))"))
t = json.loads(J("JSON.stringify(TB.repo.getTask(1))"))
T.check('inbox: drop creates linked block w/ estimate', len(nb) == 1 and nb[0]['task_id'] == 1 and nb[0]['start_min'] == 570 and nb[0]['end_min'] == 660, nb)
T.check('inbox: task status scheduled', t['status'] == 'scheduled', t['status'])

# mark linked block done -> offer to mark task done
key = 'b' + str(nb[0]['id'])
J(f"TB.blocks.toggleDone(TB.state.lastOccs.get('{key}'))"); time.sleep(0.3)
toast = J("[...document.querySelectorAll('.toast')].map(t=>t.textContent).join('|')")
T.check('done: offers "Mark task done too"', 'Mark task done too' in toast, toast)
J("[...document.querySelectorAll('.toast button')].find(b=>b.textContent.includes('Mark task')).click()"); time.sleep(0.2)
T.check('done: task marked done', json.loads(J("JSON.stringify(TB.repo.getTask(1))"))['status'] == 'done')

# delete + undo restores id, category, notes, status
J("TB.repo.updateBlock(1,{notes:'n1', status:'skipped', category_id:3})"); time.sleep(0.3)
before = J("JSON.stringify(TB.repo.getBlock(1))")
J("TB.state.select('b1')")
J("TB.blocks.remove(TB.state.lastOccs.get('b1'))"); time.sleep(0.3)
T.check('delete: gone', J("TB.repo.getBlock(1)") is None)
J("[...document.querySelectorAll('.toast button')].find(b=>b.textContent==='Undo').click()"); time.sleep(0.3)
after = J("JSON.stringify(TB.repo.getBlock(1))")
T.check('undo: restored identical row', before == after, after)

# double click opens edit dialog
bx, top, bot = blk_rect()
c.mouse("mouseMoved", bx, top + 20, buttons=0)
c.mouse("mousePressed", bx, top + 20, clicks=1); c.mouse("mouseReleased", bx, top + 20, buttons=0, clicks=1)
c.mouse("mousePressed", bx, top + 20, clicks=2); c.mouse("mouseReleased", bx, top + 20, buttons=0, clicks=2)
time.sleep(0.3)
T.check('dblclick: edit dialog', J("document.querySelector('dialog.dlg[open] h2') && document.querySelector('dialog.dlg[open] h2').textContent") == 'Edit block')
c.key('Escape', vk=27); time.sleep(0.2)

# keyboard nudge
J("document.querySelector('.block[data-key=\"b1\"]').focus()")
c.key('ArrowDown', mods=1, vk=40); time.sleep(0.3)
r = json.loads(J("JSON.stringify(TB.repo.getBlock(1))"))
T.check('alt+down: moves one slot', r['start_min'] == 705 and r['end_min'] == 915, (r['start_min'], r['end_min']))
c.key('ArrowDown', mods=1 | 8, vk=40); time.sleep(0.3)
r = json.loads(J("JSON.stringify(TB.repo.getBlock(1))"))
T.check('alt+shift+down: resizes end', r['start_min'] == 705 and r['end_min'] == 930, (r['start_min'], r['end_min']))
c.key('ArrowLeft', mods=1, vk=37); time.sleep(0.3)
r = json.loads(J("JSON.stringify(TB.repo.getBlock(1))"))
T.check('alt+left: moves a day', r['date'] == D0, r['date'])

shot(c, 'p0-week.png')
J("void TB.categories.open()"); time.sleep(0.3); shot(c, 'p0-categories.png'); c.key('Escape', vk=27)
T.finish(c)
