"""Render assets/logo.svg into the PWA icons with headless Chrome (no new dependencies).

    python3 tools/make-icons.py
"""
import base64, sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "tools" / "e2e"))
from cdp import CDP  # noqa: E402

NIGHT = "#0b0e14"  # the logo's own background: full-bleed icons use it behind the rounded corners
SVG = (ROOT / "assets" / "logo.svg").read_text()

# name, size, logo scale, background (None = transparent corners)
ICONS = [
    ("icon-192.png", 192, 1.0, None),
    ("icon-512.png", 512, 1.0, None),
    ("icon-maskable-512.png", 512, 0.6, NIGHT),   # 60 %: inside the maskable safe zone
    ("apple-touch-icon.png", 180, 1.0, NIGHT),     # iOS rounds the corners itself; transparent would turn black
]

c = CDP(width=600, height=600)
try:
    c.call("Emulation.setDefaultBackgroundColorOverride", color={"r": 0, "g": 0, "b": 0, "a": 0})
    for name, size, scale, bg in ICONS:
        c.call("Emulation.setDeviceMetricsOverride", width=size, height=size, deviceScaleFactor=1, mobile=False)
        logo = round(size * scale)
        html = (f'<html><body style="margin:0;width:{size}px;height:{size}px;display:grid;place-items:center;'
                f'background:{bg or "transparent"}"><img style="width:{logo}px;height:{logo}px;display:block" '
                f'src="data:image/svg+xml;base64,{base64.b64encode(SVG.encode()).decode()}"></body></html>')
        c.goto("data:text/html;base64," + base64.b64encode(html.encode()).decode())
        c.wait("document.images[0] && document.images[0].complete", 5)
        r = c.call("Page.captureScreenshot", format="png", clip={"x": 0, "y": 0, "width": size, "height": size, "scale": 1})
        (ROOT / "assets" / "icons" / name).write_bytes(base64.b64decode(r["data"]))
        print("wrote assets/icons/" + name)
finally:
    c.close()
