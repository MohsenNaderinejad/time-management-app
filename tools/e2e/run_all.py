"""Run every e2e suite (each in its own headless browser). Exit code 1 if any suite fails.

    python3 tools/e2e/run_all.py              # all suites
    python3 tools/e2e/run_all.py features io  # only test_features.py and test_io.py
"""
import subprocess, sys, time
from pathlib import Path

HERE = Path(__file__).resolve().parent
SUITES = ["unit", "offline", "persistence", "storage", "sync", "interactions", "tasks", "undo", "recurrence", "repeats", "deadlines", "semester", "grades", "swap", "projects", "features", "io", "import", "contrast", "mobile", "pwa"]

picked = sys.argv[1:] or SUITES
failed = []
for name in picked:
    print(f"\n=== {name} ===", flush=True)
    t0 = time.time()
    try:
        r = subprocess.run([sys.executable, "-u", str(HERE / f"test_{name}.py")], timeout=300)
        ok = r.returncode == 0
    except subprocess.TimeoutExpired:
        print(f"TIMEOUT {name} after 300 s")
        ok = False
    print(f"--- {name}: {'ok' if ok else 'FAILED'} ({time.time() - t0:.0f} s)", flush=True)
    if not ok:
        failed.append(name)

print("\nAll suites passed." if not failed else f"\nFailed: {', '.join(failed)}")
sys.exit(1 if failed else 0)
