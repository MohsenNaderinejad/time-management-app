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
c.key("Escape", vk=27); time.sleep(0.3)

c.js("TB.repo.setSettings({theme:'dark'})"); time.sleep(0.3); shot(c, "m-day-dark.png")
T.finish(c)
