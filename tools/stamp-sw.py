"""Write the precache list and a content hash into sw.js, so every change to a shipped file makes
installed apps update. Run it after changing anything the app loads.

    python3 tools/stamp-sw.py          # rewrite sw.js
    python3 tools/stamp-sw.py --check  # exit 1 if sw.js is stale (used by the e2e suite)
"""
import hashlib, re, sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SKIP_SUFFIXES = {".md"}


def shipped():
    files = ["index.html", "manifest.webmanifest"]
    html = (ROOT / "index.html").read_text()
    files += re.findall(r'<(?:script[^>]*src|link[^>]*href)="([^":]+)"', html)  # every local script and link
    files += [p.relative_to(ROOT).as_posix() for p in sorted((ROOT / "assets").rglob("*"))
              if p.is_file() and p.suffix not in SKIP_SUFFIXES]
    out = list(dict.fromkeys(files))  # dedupe, keep order
    missing = [f for f in out if not (ROOT / f).is_file()]
    if missing: sys.exit("missing files: " + ", ".join(missing))
    return out


def stamped():
    files = shipped()
    h = hashlib.sha256()
    for f in files:
        h.update(f.encode() + b"\0" + (ROOT / f).read_bytes())
    sw = (ROOT / "sw.js").read_text()
    sw = re.sub(r"const BUILD = '[^']*';", f"const BUILD = '{h.hexdigest()[:12]}';", sw)
    listing = "\n".join(f"  './{f}'," for f in files)
    sw = re.sub(r"  // <files>\n.*?  // </files>", "  // <files>\n  './',\n" + listing + "\n  // </files>", sw, flags=re.S)
    return sw


new = stamped()
cur = (ROOT / "sw.js").read_text()
if "--check" in sys.argv:
    if new != cur:
        sys.exit("sw.js is stale: run python3 tools/stamp-sw.py")
    print("sw.js is up to date")
elif new != cur:
    (ROOT / "sw.js").write_text(new)
    print("sw.js stamped")
else:
    print("sw.js already up to date")
