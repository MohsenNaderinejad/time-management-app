"""Swap, bump and shift (PROMPTv3 9): neighbors with ], Alt-drag (hint, anchor), locked never moves, Shift+S swap mode,
bump (placed and to the inbox, Undo pushes only), absorb shift, recurring one-time swap (two overrides sharing
swap_group, one Undo) and every week from now, the moved badge, and touch swap at 390×844."""
import json, time
from common import Checks, boot, shot

T = Checks("swap")
c = boot(seed=False)
J = c.js
JS = lambda expr: json.loads(J(f"JSON.stringify({expr})"))
ALT, SHIFT = 1, 8
today = J("TB.dates.today()")
add = lambda d, n: J(f"TB.dates.addDays('{d}', {n})")
F = add(today, 7)

def mk(date, s, e, title, **kw):
    return J(f"TB.repo.createBlock({json.dumps(dict(date=date, start_min=s, end_min=e, title=title, **kw))})")
def blk(i): return JS(f"TB.repo.getBlock({i})")
def at(i): b = blk(i); return (b['date'], b['start_min'], b['end_min'])
def last_group(): return JS("TB.sqlite.get('SELECT * FROM change_groups ORDER BY id DESC LIMIT 1')")
def dlg_btn(text): J(f"[...document.querySelectorAll('dialog[open] .btn')].find(b => b.textContent.trim() === {json.dumps(text)}).click()"); time.sleep(0.3)
def has_btn(text): return J(f"[...document.querySelectorAll('dialog[open] .btn')].some(b => b.textContent.trim() === {json.dumps(text)})")
def toast_btn(text): J(f"[...document.querySelectorAll('.toast button')].reverse().find(b => b.textContent === {json.dumps(text)}).click()"); time.sleep(0.3)

A = mk(F, 540, 600, 'OS study')
B = mk(F, 630, 750, 'Gym')
C = mk(F, 840, 900, 'Reading')
L = mk(F, 960, 1020, 'Lab', locked=1)
J(f"TB.state.setAnchor('{F}'); TB.state.setView('day')"); time.sleep(0.4)
G = JS("TB.grid.geometry()")
J(f"document.querySelector('.cal-scroll').scrollTop = (480 - {G['dayStart']}) * {G['ppm']}"); time.sleep(0.2)
def center(i):
    return JS(f"(() => {{ const r = document.querySelector('.block[data-key=\"b{i}\"]').getBoundingClientRect(); return [r.left + r.width / 2, r.top + Math.min(12, r.height / 2)]; }})()")
def select(i): J(f"TB.state.select('b{i}'); document.querySelector('.block[data-key=\"b{i}\"]').focus()"); time.sleep(0.1)

# ---- ] neighbors: B takes A's start, A ends where B ended, the 30 min gap is kept ----
select(A); c.key(']', code='BracketRight'); time.sleep(0.4)
g = last_group()
T.check('] swaps neighbors: Gym 09:00–11:00, OS study 11:30–12:30', at(B) == (F, 540, 660) and at(A) == (F, 690, 750), (at(A), at(B)))
T.check('one swap group; both rows carry swap_group and moved_count 1', g['kind'] == 'swap' and g['reason'] == 'swap'
        and blk(A)['swap_group'] == g['id'] == blk(B)['swap_group'] and blk(A)['moved_count'] == 1, g)
T.check('toast offers Undo (no "Undo pushes only" without side effects)', J("[...document.querySelectorAll('.toast button')].map(b => b.textContent).join()").startswith('Undo,Details'))
c.key('z', code='KeyZ', mods=2); time.sleep(0.4)
T.check('Ctrl+Z restores both', at(A) == (F, 540, 600) and at(B) == (F, 630, 750))

# ---- Alt-drag OS study onto Reading: hint "Swap", anchor swap commits directly ----
x1, y1 = center(A); x2, y2 = center(C)
c.mouse("mouseMoved", x1, y1, buttons=0); c.mouse("mousePressed", x1, y1)
for i in range(1, 9): c.mouse("mouseMoved", x1 + (x2 - x1) * i / 8, y1 + (y2 - y1) * i / 8, mods=ALT); time.sleep(0.02)
hint = J(f"document.querySelector('.block[data-key=\"b{C}\"]').dataset.swapHint || ''")
shot(c, 'v3-swap-altdrag.png')
c.mouse("mouseReleased", x2, y2, buttons=0, mods=ALT); time.sleep(0.5)
T.check('Alt-drag shows the "Swap" hint on the target', hint == 'Swap', hint)
T.check('Alt-drag swaps start times, keeps lengths', at(A) == (F, 840, 900) and at(C) == (F, 540, 600), (at(A), at(C)))
T.check('no hint left behind', not J("!!document.querySelector('[data-swap-hint]')"))

# ---- Locked never moves: Alt-drag hint says Locked; a swap with it is refused ----
J(f"document.querySelector('.cal-scroll').scrollTop = (780 - {G['dayStart']}) * {G['ppm']}"); time.sleep(0.2)
x1, y1 = center(A); x2, y2 = center(L)
c.mouse("mouseMoved", x1, y1, buttons=0); c.mouse("mousePressed", x1, y1)
for i in range(1, 9): c.mouse("mouseMoved", x1 + (x2 - x1) * i / 8, y1 + (y2 - y1) * i / 8, mods=ALT); time.sleep(0.02)
hint = J(f"document.querySelector('.block[data-key=\"b{L}\"]').dataset.swapHint || ''")
c.mouse("mouseReleased", x2, y2, buttons=0, mods=ALT); time.sleep(0.5)
T.check('Alt-drag onto a locked block: hint "Locked", nothing moves', hint == 'Locked' and at(L) == (F, 960, 1020) and at(A) == (F, 840, 900), hint)
T.check('the refusal says why', 'Locked' in J("document.querySelector('.toast:last-child').textContent"))
T.check('locked block shows a lock icon', J(f"!!document.querySelector('.block[data-key=\"b{L}\"] .block-title svg')"))

J(f"document.querySelector('.cal-scroll').scrollTop = (480 - {G['dayStart']}) * {G['ppm']}"); time.sleep(0.2)
# ---- Shift+S swap mode: ↓ moves over candidates, Enter swaps ----
select(C)  # 09:00
c.key('S', code='KeyS', mods=SHIFT, text='S'); time.sleep(0.3)
T.check('Shift+S opens swap mode with a banner', J("!!document.getElementById('swap-banner')"))
c.key('ArrowDown', vk=40); time.sleep(0.2)
cur = J("document.querySelector('.block.is-swap-cursor')?.dataset.key")
T.check('↓ moves the cursor to the next block that day (Gym)', cur == f'b{B}', cur)
c.key('Enter', vk=13); time.sleep(0.5)
T.check('Enter swaps Reading with Gym (neighbors: Gym first, the gap kept)', at(B) == (F, 540, 660) and at(C) == (F, 690, 750), (at(B), at(C)))
T.check('swap mode ends', not J("!!document.getElementById('swap-banner')"))

# ---- Bump: Shift-drop style (forced) places the displaced block after X ----
G2 = add(F, 1)
X = mk(G2, 540, 600, 'Call'); Y = mk(G2, 600, 660, 'Write'); Z = mk(G2, 1380, 1440, 'Late'); W = mk(G2, 1200, 1260, 'Read more')
ok = J(f"TB.blocks.applyChange(TB.state.occurrences('{G2}', '{G2}').find(o => o.id === {X}), {{start_min: 600, end_min: 660}}, {{bump: true}})")
g = last_group()
T.check('forced bump: Write goes to the first free slot after Call', ok and at(X) == (G2, 600, 660) and at(Y) == (G2, 660, 720), (at(X), at(Y)))
T.check('bump is one group, reason life_happened, the push is a side effect', g['kind'] == 'bump' and g['reason'] == 'life_happened'
        and J(f"TB.sqlite.get('SELECT side_effect FROM changes WHERE group_id = {g['id']} AND row_id = {Y} AND tbl = \"blocks\"').side_effect") == 1, g)

# ---- Bump to the inbox via the overlap chooser, then Undo pushes only ----
J(f"window.__p = TB.blocks.applyChange(TB.state.occurrences('{G2}', '{G2}').find(o => o.id === {X}), {{start_min: 1365, end_min: 1425}}); void 0")
c.wait("[...document.querySelectorAll('dialog[open] .btn')].some(b => b.textContent === 'Bump others')", 3)
T.check('overlap chooser: Keep overlap · Bump others · Cancel', has_btn('Keep overlap') and has_btn('Cancel'))
shot(c, 'v3-swap-chooser.png')
dlg_btn('Bump others'); time.sleep(0.3)
T.check('Late no longer fits today: becomes an inbox task, block removed', blk(Z) is None
        and J("TB.sqlite.get(\"SELECT COUNT(*) AS n FROM tasks WHERE title = 'Late' AND status = 'open' AND estimate_min = 60\").n") == 1)
T.check('toast: Undo pushes only', J("[...document.querySelectorAll('.toast button')].some(b => b.textContent === 'Undo pushes only')"))
toast_btn('Undo pushes only')
T.check('Undo pushes only: Call stays moved, Late is back, the task is gone', at(X) == (G2, 1365, 1425) and at(Z) == (G2, 1380, 1440)
        and J("TB.sqlite.get(\"SELECT COUNT(*) AS n FROM tasks WHERE title = 'Late'\").n") == 0)

# ---- A task dropped from the inbox onto a planned block: Shift-drop bumps it ----
tk = J(f"TB.repo.createTask({{title: 'Inbox task', estimate_min: 60}})")
J(f"void TB.blocks.createFromTask(TB.repo.getTask({tk}), {{date: '{G2}', start_min: 660, end_min: 720}}, {{bump: true}})"); time.sleep(0.4)
T.check('a dropped task bumps what it lands on (Write moves after it)', at(Y)[1] >= 720 and J(f"TB.sqlite.get('SELECT COUNT(*) AS n FROM blocks WHERE task_id = {tk}').n") == 1
        and last_group()['kind'] == 'bump', at(Y))

# ---- Running late: absorb shift ----
H = add(F, 2)
s1 = mk(H, 540, 600, 'One'); s2 = mk(H, 600, 660, 'Two'); s3 = mk(H, 690, 720, 'Three'); s4 = mk(H, 840, 900, 'Four')
J(f"void TB.swapUI.dayMenu('{H}')"); c.wait("document.getElementById('sh-go')", 3)
J("""(() => { const s = (id, v) => { const e = document.getElementById(id); e.value = v; e.dispatchEvent(new Event('input', {bubbles: true})); };
  s('sh-from', '08:00'); s('sh-n', '60'); })()"""); time.sleep(0.2)
prev = J("document.getElementById('sh-preview').textContent")
shot(c, 'v3-swap-shift.png')
J("document.getElementById('sh-go').click()"); time.sleep(0.4)
T.check('absorb: 60, 60, 30, 0 (the gaps absorb the push)', [at(s1)[1], at(s2)[1], at(s3)[1], at(s4)[1]] == [600, 660, 720, 840], [at(s1), at(s2), at(s3), at(s4)])
T.check('shift preview listed the moves; one shift group', 'One' in prev and last_group()['kind'] == 'shift', prev)

# ---- Recurring: only this time = two overrides sharing swap_group; one Undo restores ----
wdF, wdG = J(f"TB.dates.dow('{F}')"), J(f"TB.dates.dow('{G2}')")
WD = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA']
r1 = J(f"TB.repo.createRule({{title: 'Run', rrule: 'FREQ=WEEKLY;BYDAY={WD[wdF]}', dtstart: '{today}', start_min: 420, end_min: 480}})")
r2 = J(f"TB.repo.createRule({{title: 'Piano', rrule: 'FREQ=WEEKLY;BYDAY={WD[wdG]}', dtstart: '{today}', start_min: 420, end_min: 510}})")
occ = lambda r, d: f"TB.state.occurrences('{d}', '{d}').find(o => o.rule_id === {r})"
J(f"void TB.swapUI.run({occ(r1, F)}, {occ(r2, G2)}, {{direct: true}})")
c.wait("[...document.querySelectorAll('dialog[open] .btn')].some(b => b.textContent === 'Only this time')", 3)
T.check('scope chooser offers Every week from now for two weekly rules', has_btn('Every week from now'))
dlg_btn('Only this time'); time.sleep(0.3)
g = last_group()
ov = JS(f"TB.sqlite.all('SELECT rule_id, date, start_min, end_min, swap_group FROM blocks WHERE rule_id IN ({r1}, {r2}) ORDER BY rule_id')")
T.check('two override rows share swap_group = the group', len(ov) == 2 and all(o['swap_group'] == g['id'] for o in ov), ov)
T.check('Run on the Piano day 07:00–08:00, Piano on the Run day 07:00–08:30', ov[0]['date'] == G2 and (ov[0]['start_min'], ov[0]['end_min']) == (420, 480)
        and ov[1]['date'] == F and (ov[1]['start_min'], ov[1]['end_min']) == (420, 510), ov)
T.check('next week is untouched', JS(f"{occ(r1, add(F, 7))}")['start_min'] == 420)
J("TB.undo.undo()"); time.sleep(0.3)
T.check('one Undo removes both overrides', J(f"TB.sqlite.get('SELECT COUNT(*) AS n FROM blocks WHERE rule_id IN ({r1}, {r2})').n") == 0
        and JS(f"{occ(r1, F)}")['virtual'] and JS(f"{occ(r2, G2)}")['virtual'])

J(f"void TB.swapUI.run({occ(r1, F)}, {occ(r2, G2)}, {{direct: true}})")
c.wait("[...document.querySelectorAll('dialog[open] .btn')].some(b => b.textContent === 'Every week from now')", 3)
dlg_btn('Every week from now'); time.sleep(0.3)
runs = JS(f"TB.state.occurrences('{F}', '{add(F, 13)}').filter(o => o.title === 'Run').map(o => o.date)")
pianos = JS(f"TB.state.occurrences('{F}', '{add(F, 13)}').filter(o => o.title === 'Piano').map(o => [o.date, o.start_min, o.end_min])")
T.check('every week from now: Run moves to the Piano weekday', all(J(f"TB.dates.dow('{d}')") == wdG for d in runs) and len(runs) == 2, runs)
T.check('every week from now: Piano moves to the Run weekday, keeps 90 min', all(J(f"TB.dates.dow('{d}')") == wdF and e - s == 90 for d, s, e in pianos) and len(pianos) == 2, pianos)
T.check('past weeks keep their history: both rules split (4 rules), the old ones end before the swap', J("TB.sqlite.get('SELECT COUNT(*) AS n FROM recurrence_rules').n") == 4
        and J(f"TB.repo.getRule({r1}).until") < F)
J("TB.undo.undo()"); time.sleep(0.3)
T.check('Undo restores both series', JS(f"{occ(r1, F)}") is not None and JS(f"{occ(r2, G2)}") is not None)

# ---- moved 3× badge ----
J(f"TB.sqlite.run('UPDATE blocks SET moved_count = 3 WHERE id = {A}'); TB.bus.emit('data:changed')"); time.sleep(0.4)
T.check('moved_count ≥ 3 shows "moved 3×"', J(f"document.querySelector('.block[data-key=\"b{A}\"] .moved-badge')?.textContent") == 'moved 3×')
T.check('desktop: console has no errors or warnings', not c.console_errors(), c.console_errors())
c.close()

# ---- Touch swap at 390×844: action sheet → Swap… → badges → tap target → preview sheet ----
c = boot(seed=False, width=390, height=844)
J = c.js
JS = lambda expr: json.loads(J(f"JSON.stringify({expr})"))
P = mk(F, 540, 600, 'OS study'); Q = mk(F, 840, 960, 'Gym'); mk(F, 720, 780, 'Class', locked=1)
J(f"TB.state.setAnchor('{F}'); TB.state.setView('day')"); time.sleep(0.4)
G = JS("TB.grid.geometry()")
J(f"document.querySelector('.cal-scroll').scrollTop = (500 - {G['dayStart']}) * {G['ppm']}"); time.sleep(0.2)
def touch(typ, x=0, y=0):
    c.call("Input.dispatchTouchEvent", type=typ, touchPoints=[] if typ == "touchEnd" else [{"x": x, "y": y}])
def tap(i):
    J(f"document.querySelector('.block[data-key=\"b{i}\"]').scrollIntoView({{block: 'center'}})"); time.sleep(0.2)
    x, y = JS(f"(() => {{ const r = document.querySelector('.block[data-key=\"b{i}\"]').getBoundingClientRect(); return [r.left + r.width / 2, r.top + Math.min(14, r.height / 2)]; }})()")
    touch("touchStart", x, y); time.sleep(0.05); touch("touchEnd"); time.sleep(0.5)
tap(P)
T.check('touch: the action sheet has Swap… and Lock', J("[...document.querySelectorAll('dialog[open] .menu-item')].map(b => b.textContent).join()").count('Swap…') == 1
        and 'Lock' in J("[...document.querySelectorAll('dialog[open] .menu-item')].map(b => b.textContent).join()"))
J("[...document.querySelectorAll('dialog[open] .menu-item')].find(b => b.textContent === 'Swap…').click()"); time.sleep(0.4)
T.check('touch: banner "Tap a block to swap with OS study"', 'Tap a block to swap with OS study' in J("document.getElementById('swap-banner').textContent"))
T.check('touch: badges green for Gym, grey for the locked class', J(f"document.querySelector('.block[data-key=\"b{Q}\"]').dataset.swap") == 'fit'
        and J("[...document.querySelectorAll('.block')].find(b => b.textContent.includes('Class')).dataset.swap") == 'locked')
T.check('touch: banner buttons are 44 px', J("Math.min(...[...document.querySelectorAll('#swap-banner .btn')].map(b => b.getBoundingClientRect().height))") >= 44)
shot(c, 'v3-swap-touch-pick.png')
tap(Q)
T.check('touch: tapping the target opens the preview sheet with mode chips', J("!!document.querySelector('dialog[open] #swap-go') && document.querySelectorAll('dialog[open] [data-mode]').length >= 3"))
T.check('touch: preview lists both moves and free slots', 'OS study' in J("document.getElementById('swap-preview').textContent") and J("document.querySelectorAll('.swap-slot').length") >= 1)
shot(c, 'v3-swap-touch-preview.png')
J("document.querySelector('dialog[open] [data-mode=\"exact\"]').click()"); time.sleep(0.2)
T.check('touch: Exact slots chip warns about the shrink', 'shrinks to 60 min' in J("document.getElementById('swap-preview').textContent"))
J("document.querySelector('dialog[open] [data-mode=\"anchor\"]').click()"); time.sleep(0.2)
J("document.getElementById('swap-go').click()"); time.sleep(0.5)
T.check('touch: swapped (anchor)', at(P) == (F, 840, 900) and at(Q) == (F, 540, 660), (at(P), at(Q)))
T.check('console has no errors or warnings', not c.console_errors(), c.console_errors())
T.finish(c)
