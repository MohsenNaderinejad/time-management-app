"""Phone layout: 390×844 touch emulation. No horizontal scroll, bottom nav, sheets, 16 px inputs, screenshots."""
import time
from common import Checks, boot, shot

T = Checks("mobile")


def phone(c, w=390, h=844):
    c.call("Emulation.setDeviceMetricsOverride", width=w, height=h, deviceScaleFactor=3, mobile=True)
    c.call("Emulation.setTouchEmulationEnabled", enabled=True, maxTouchPoints=5)
    time.sleep(0.4)


def no_hscroll(c):
    return c.js("document.documentElement.scrollWidth <= innerWidth && [...document.querySelectorAll('.app *')].every(e => e.getBoundingClientRect().right <= innerWidth + 1 || getComputedStyle(e).position === 'fixed' || e.closest('.cal-scroll, .sidebar-body, [hidden]'))")


c = boot(width=390, height=844)
phone(c)
time.sleep(1.6)  # let autosave finish, or beforeunload blocks the reload
c.goto(c.js("location.href"))  # reload so device-dependent defaults apply
c.wait("!document.getElementById('app').hidden", 10)
time.sleep(0.4)
T.check("phone: device detected", c.js("TB.device.isPhone") is True)
T.check("phone: default view is day", c.js("TB.state.view") == "day", c.js("TB.state.view"))
T.check("bottom nav visible", c.js("getComputedStyle(document.getElementById('bottomnav')).display") != "none")
T.check("inbox closed at start on a phone", c.js("document.getElementById('app').dataset.sidebar") == "closed")
T.check("topbar: quick-add and view switch hidden", c.js("getComputedStyle(document.getElementById('view-switch')).display") == "none")
T.check("touch targets ≥ 44 px (topbar + nav)", c.js("[...document.querySelectorAll('.topbar button:not([hidden]), .bottomnav button')].filter(b=>b.offsetParent).every(b=>{const r=b.getBoundingClientRect();return r.width>=44&&r.height>=44})"))
shot(c, "m-day.png")

for w in (360, 390, 412):
    phone(c, w, 800)
    for v in ("day", "week", "month"):
        c.js(f"TB.state.setView('{v}')"); time.sleep(0.3)
        T.check(f"no horizontal scroll: {v} at {w}px", no_hscroll(c))
phone(c, 740, 360)
T.check("landscape 740×360: no horizontal scroll", no_hscroll(c))
phone(c)
c.js("TB.state.setView('month')"); time.sleep(0.3); shot(c, "m-month.png")
c.js("TB.state.setView('day')"); time.sleep(0.3)

c.js("document.getElementById('nav-inbox').click()"); time.sleep(0.3)
T.check("inbox: full-screen panel", c.js("document.getElementById('inbox').getBoundingClientRect().width") >= 389)
T.check("inbox: nav marks it current", c.js("document.getElementById('nav-inbox').getAttribute('aria-current')") == "page")
c.js("document.getElementById('inbox-title').focus()"); time.sleep(0.2)
T.check("inputs ≥ 16 px (no iOS zoom)", c.js("[...document.querySelectorAll('input:not([type=checkbox]):not([type=radio]):not([type=color]), select, textarea')].filter(e=>e.offsetParent).every(e=>parseFloat(getComputedStyle(e).fontSize)>=16)"))
shot(c, "m-inbox.png")
c.js("document.getElementById('nav-calendar').click()"); time.sleep(0.2)

c.js("document.getElementById('nav-add').click()"); time.sleep(0.3)
T.check("+ opens quick-add sheet", c.js("document.getElementById('app').dataset.quickadd") == "open" and c.js("document.activeElement.id") == "quickadd-input")
c.js("const i=document.getElementById('quickadd-input'); i.value='Gym 18:00-19:00 #personal'; i.dispatchEvent(new Event('input'))"); time.sleep(0.2)
shot(c, "m-quickadd.png")
c.key("Enter", vk=13); time.sleep(0.3)
T.check("quick-add from the sheet creates the block", c.js("TB.sqlite.all(\"SELECT 1 FROM blocks WHERE title='Gym'\").length") == 1)
c.js("document.getElementById('quickadd-input').blur()"); time.sleep(0.2)

c.js("document.getElementById('btn-more').click()"); time.sleep(0.4)
T.check("⋯ opens the menu as a bottom sheet", c.js("!!document.querySelector('dialog.dlg.sheet[open] .menu-list')"))
shot(c, "m-menu.png")
c.js("[...document.querySelectorAll('.menu-item')].find(b=>b.textContent==='Settings').click()"); time.sleep(0.5)
T.check("settings opens as a sheet", c.js("!!document.querySelector('dialog.dlg.sheet[open] #set-form')"))
r = c.js("JSON.stringify(document.querySelector('dialog[open]').getBoundingClientRect())")
T.check("sheet sits at the bottom, full width", '"width":390' in r, r)
shot(c, "m-settings.png")
T.check("phone settings start on the section list", c.js("document.querySelector('dialog[open] .split').dataset.view") == 'list' and c.js("getComputedStyle(document.querySelector('dialog[open] .split-pane')).display") == 'none')
c.js("document.querySelector('dialog[open] [data-section=calendar]').click()"); time.sleep(0.3)
T.check("a section opens full width with Back", c.js("(() => { const p = document.querySelector('dialog[open] .split-pane'); const b = p.querySelector('.split-back'); return getComputedStyle(document.querySelector('dialog[open] .split-nav')).display === 'none' && b.getBoundingClientRect().height > 0 && !!document.getElementById('set-start').offsetParent; })()"))
c.js("document.querySelector('dialog[open] .split-back').click()"); time.sleep(0.3)
T.check("Back returns to the list", c.js("document.querySelector('dialog[open] .split').dataset.view") == 'list')
c.key("Escape", vk=27); time.sleep(0.3)

# ---------- Touch gestures on the grid (section 8.4) ----------
def touch(typ, x=0, y=0):
    c.call("Input.dispatchTouchEvent", type=typ, touchPoints=[] if typ == "touchEnd" else [{"x": x, "y": y}])

def gesture(x, y, dx=0, dy=0, hold=0.0, steps=8, dur=0.15, end=True):
    touch("touchStart", x, y)
    if hold: time.sleep(hold)
    for i in range(1, steps + 1):
        touch("touchMove", x + dx * i / steps, y + dy * i / steps); time.sleep(dur / steps)
    if end: touch("touchEnd")
    time.sleep(0.3)

def dlg_open(): return c.js("!!document.querySelector('dialog[open]')")
def close_dlg(): c.js("document.querySelector('dialog[open]')?.close('')"); time.sleep(0.25)

D = "2027-01-06"
c.js(f"TB.state.setAnchor('{D}'); TB.state.setView('day')"); time.sleep(0.3)
G = c.js("JSON.stringify(TB.grid.geometry())")
import json; G = json.loads(G)
FREE = c.js(f"TB.stats.nextFree(TB.state.occurrences('{D}','{D}'), 600, 240, {G['dayStart']}, {G['dayEnd']}, 15)")
c.js(f"document.querySelector('.cal-scroll').scrollTop = ({FREE} - {G['dayStart']}) * {G['ppm']} - 80"); time.sleep(0.2)
def ypos(m): return c.js(f"document.querySelector('.cal-col').getBoundingClientRect().top + ({m} - {G['dayStart']}) * {G['ppm']}")
X = c.js("(r => r.left + r.width / 2)(document.querySelector('.cal-col').getBoundingClientRect())")
fmt = lambda m: "%02d:%02d" % (m // 60, m % 60)

gesture(X, ypos(FREE + 30), steps=1, dur=0.01)
T.check("touch: tap empty grid → new block at that time", dlg_open() and c.js("document.getElementById('bd-start').value") == fmt(FREE + 30), c.js("document.getElementById('bd-start')?.value"))
T.check("touch: the tap sheet explains press-and-hold", c.js("!!document.getElementById('bd-touch-hint')"))
close_dlg()

top0 = c.js("document.querySelector('.cal-scroll').scrollTop")
gesture(X, ypos(FREE + 30), dy=160, steps=10, dur=0.12)  # finger down → content scrolls up
time.sleep(0.4)
T.check("touch: quick swipe scrolls, creates nothing", not dlg_open() and not c.js("!!document.querySelector('.is-ghost')"))
T.check("touch: the grid actually scrolled", c.js("document.querySelector('.cal-scroll').scrollTop") != top0, (top0, c.js("document.querySelector('.cal-scroll').scrollTop")))
time.sleep(1.2)  # let the fling settle
c.js(f"document.querySelector('.cal-scroll').scrollTop = ({FREE} - {G['dayStart']}) * {G['ppm']} - 80"); time.sleep(0.2)

# A real finger wobbles a few px while holding: that must not count as a scroll.
y0 = ypos(FREE + 60) + 3
touch("touchStart", X, y0)
for j in (2, -2, 3, 1): time.sleep(0.12); touch("touchMove", X + j, y0 + j)
time.sleep(0.15)
for i in range(1, 9): touch("touchMove", X, y0 + 60 * G["ppm"] * i / 8); time.sleep(0.02)
time.sleep(0.3)
T.check("touch: hold then drag shows a ghost and a Cancel button", c.js("!!document.querySelector('.block.is-ghost') && !!document.querySelector('.drag-cancel')"))
touch("touchEnd"); time.sleep(0.3)
T.check("touch: hold-drag opens the new block with the dragged range", dlg_open() and c.js("document.getElementById('bd-start').value") == fmt(FREE + 60) and c.js("document.getElementById('bd-end').value") == fmt(FREE + 120),
        (c.js("document.getElementById('bd-start')?.value"), c.js("document.getElementById('bd-end')?.value")))
close_dlg()

bid = c.js(f"TB.repo.createBlock({{date:'{D}', start_min:{FREE}, end_min:{FREE + 60}, title:'Touch test', category_id:null}})"); time.sleep(0.4)
bsel = "document.querySelector('.block:not(.is-ghost)[data-key]')"
def brect(): return json.loads(c.js(f"JSON.stringify([...document.querySelectorAll('.cal-col .block[data-key]')].find(b=>b.textContent.includes('Touch test')).getBoundingClientRect())"))
r = brect()
gesture(r["x"] + r["width"] / 2, r["y"] + r["height"] / 2, steps=1, dur=0.01)
T.check("touch: tap block → action sheet", c.js("!!document.querySelector('dialog[open] .menu-item')") and "Mark done" in c.js("document.querySelector('dialog[open]').textContent"))
shot(c, "m-actions.png")
c.js("[...document.querySelectorAll('dialog[open] .menu-item')].find(b=>b.textContent==='Mark done').click()"); time.sleep(0.4)
T.check("action sheet: Mark done works", c.js("TB.sqlite.all(\"SELECT status FROM blocks WHERE title='Touch test'\")[0].status") == "done")
T.check("touch: tapped block is selected (resize handles shown)", c.js("getComputedStyle(document.querySelector('.block.is-selected .block-handle.bottom')).display") == "block")

r = brect()
gesture(r["x"] + r["width"] / 2, r["y"] + r["height"] / 2, dy=60 * G["ppm"], hold=0.55)
row = c.js("JSON.stringify(TB.sqlite.all(\"SELECT start_min, end_min FROM blocks WHERE title='Touch test'\")[0])")
T.check("touch: hold-drag moves the block by an hour", json.loads(row) == {"start_min": FREE + 60, "end_min": FREE + 120}, row)

hb = json.loads(c.js("JSON.stringify(document.querySelector('.block.is-selected .block-handle.bottom').getBoundingClientRect())"))
gesture(hb["x"] + hb["width"] / 2, hb["y"] + hb["height"] / 2, dy=30 * G["ppm"])
row = c.js("JSON.stringify(TB.sqlite.all(\"SELECT start_min, end_min FROM blocks WHERE title='Touch test'\")[0])")
T.check("touch: bottom handle of the selected block resizes without a hold", json.loads(row) == {"start_min": FREE + 60, "end_min": FREE + 150}, row)

hd = json.loads(c.js("JSON.stringify(document.querySelector('.cal-head').getBoundingClientRect())"))
gesture(hd["x"] + hd["width"] * 0.8, hd["y"] + hd["height"] / 2, dx=-200, steps=6, dur=0.1)
T.check("touch: swipe left on the day header → next day", c.js("TB.state.anchor") == "2027-01-07", c.js("TB.state.anchor"))

c.js("document.getElementById('nav-inbox').click()"); time.sleep(0.3)
tr = json.loads(c.js("JSON.stringify(document.querySelector('.task .task-title').getBoundingClientRect())"))
gesture(tr["x"] + 20, tr["y"] + tr["height"] / 2, steps=1, dur=0.01)
T.check("touch: tap task → edit sheet", dlg_open())
close_dlg()
c.js("document.querySelector('.task [aria-label^=\"Schedule \"]').click()"); time.sleep(0.4)
sched = c.js("JSON.stringify([document.getElementById('bd-date').value, document.getElementById('bd-start').value])")
want = c.js("""(() => { const t = TB.repo.getTask(+document.querySelector('.task[data-task-id]').dataset.taskId), s = TB.state.settings, d = TB.state.anchor;
  const m = TB.stats.nextFree(TB.state.occurrences(d, d), d === TB.dates.today() ? TB.dates.nowMin() : 0, t.estimate_min || s.default_block_min, s.day_start_hour*60, s.day_end_hour*60, s.slot_min);
  return JSON.stringify([d, TB.dates.pad2(Math.floor(m/60)) + ':' + TB.dates.pad2(m%60)]); })()""")
T.check("Schedule prefills the next free slot", sched == want, (sched, want))
close_dlg()
c.js("document.getElementById('nav-calendar').click()"); time.sleep(0.2)

c.js("TB.repo.setSettings({theme:'dark'})"); time.sleep(0.3); shot(c, "m-day-dark.png")
T.finish(c)
