"""Runs tests/tests.html (pure date + domain logic) headlessly over file:// and reports its result."""
import re
from common import CDP, ROOT, Checks

T = Checks("unit")
c = CDP()
c.goto((ROOT / "tests" / "tests.html").as_uri())
c.wait("window.TESTS_DONE", 15)
done = c.js("window.TESTS_DONE")
for row in c.js("[...document.querySelectorAll('#out .fail')].map(r => r.textContent)"):
    print("  " + re.sub(r"\s+", " ", row))
T.check(f"tests.html: {done['pass']} passed, {done['fail']} failed", done["fail"] == 0 and done["pass"] > 0)
T.finish(c)
