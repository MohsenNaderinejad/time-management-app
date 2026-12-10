"""WCAG AA text contrast of every visible text node, light + dark, across views and dialogs;
plus the topbar must fit at narrow widths."""
import json, time
from common import Checks, boot, shot

AUDIT = r"""
(() => {
  const parse = (s) => { const m = s.match(/rgba?\(([^)]+)\)/); if (!m) return null; const p = m[1].split(/[ ,\/]+/).filter(Boolean).map(Number); return [p[0], p[1], p[2], p.length > 3 ? p[3] : 1]; };
  const lin = (c) => { c /= 255; return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); };
  const L = (c) => 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2]);
  const blend = (top, bot) => { const a = top[3]; return [top[0]*a + bot[0]*(1-a), top[1]*a + bot[1]*(1-a), top[2]*a + bot[2]*(1-a), 1]; };
  function bgOf(el) {
    const stack = [];
    for (let e = el; e; e = e.parentElement) {
      const cs = getComputedStyle(e);
      if (cs.backgroundImage !== 'none' && !e.classList.contains('cal-col') && !e.matches('.block[data-status="skipped"]') && !e.classList.contains('select')) return null; // skip gradients we can't evaluate
      const c = parse(cs.backgroundColor);
      if (c && c[3] > 0) { stack.push(c); if (c[3] >= 1) break; }
    }
    let bg = [255, 255, 255, 1];
    for (let i = stack.length - 1; i >= 0; i--) bg = blend(stack[i], bg);
    return bg;
  }
  const out = [];
  const seen = new Set();
  for (const el of document.querySelectorAll('body *')) {
    if (!el.offsetParent && getComputedStyle(el).position !== 'fixed') continue;
    const txt = [...el.childNodes].filter((n) => n.nodeType === 3 && n.textContent.trim()).map((n) => n.textContent.trim()).join(' ');
    if (!txt) continue;
    const cs = getComputedStyle(el);
    if (cs.visibility === 'hidden') continue;
    let fg = parse(cs.color);
    const bg = bgOf(el);
    if (!fg || !bg) continue;
    let op = 1; for (let e = el; e; e = e.parentElement) op *= +getComputedStyle(e).opacity;
    fg = blend([fg[0], fg[1], fg[2], fg[3] * op], bg);
    const a = L(fg), b = L(bg);
    const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
    const size = parseFloat(cs.fontSize), bold = +cs.fontWeight >= 700;
    const need = size >= 24 || (size >= 18.66 && bold) ? 3 : 4.5;
    const disabled = el.closest(':disabled, [disabled]');
    const key = el.className + '|' + txt.slice(0, 20);
    if (ratio < need && !disabled && !seen.has(key)) { seen.add(key); out.push([txt.slice(0, 30), el.tagName + '.' + String(el.className).slice(0, 30), Math.round(ratio * 100) / 100, need, el.closest('.block[data-status="done"]') ? 'done-block' : '']); }
  }
  return out;
})()
"""
T = Checks("contrast")
c = boot()
for theme in ["light", "dark", "black", "forest", "dusk", "crimson", "espresso", "violet", "ubuntu"]:
    c.js(f"TB.repo.setSettings({{theme:'{theme}'}})"); time.sleep(0.3)
    for view in ["week", "month", "day"]:
        c.js(f"TB.state.setView('{view}')"); time.sleep(0.3)
        c.js("document.querySelector('.cal-scroll') && (document.querySelector('.cal-scroll').scrollTop = 120)"); time.sleep(0.1)
        bad = c.js(AUDIT)
        T.check(f"AA contrast: {theme} {view} view", not bad, json.dumps(bad))
    c.js("TB.state.setView('week')"); time.sleep(0.2)
    for name, opener in [("stats", "TB.statsView.open()"), ("settings", "TB.settingsPanel.open()"), ("help", "TB.shortcuts.help()")]:
        c.js(f"void {opener}"); time.sleep(0.3)
        bad = c.js(AUDIT)
        T.check(f"AA contrast: {theme} {name} dialog", not bad, json.dumps(bad))
        c.key("Escape", vk=27); time.sleep(0.2)
    shot(c, f"week-{theme}.png")

c.js("TB.repo.setSettings({theme:'light'})"); c.js("TB.state.setView('day')"); time.sleep(0.3)
c.js("document.querySelector('.cal-scroll').scrollTop = (8.5*60-7*60)*TB.grid.geometry().ppm"); time.sleep(0.2)
shot(c, "day.png")
c.js("TB.state.setView('week')")
for w, hgt in [(1024, 760), (800, 700)]:
    c.call("Emulation.setDeviceMetricsOverride", width=w, height=hgt, deviceScaleFactor=1, mobile=False); time.sleep(0.3)
    fits = c.js("(()=>{const t=document.querySelector('.topbar');return t.scrollWidth<=t.clientWidth && document.getElementById('btn-inbox').getBoundingClientRect().right<=innerWidth})()")
    T.check(f"topbar fits at {w}px", fits)
    shot(c, f"week-{w}.png")
T.finish(c)
