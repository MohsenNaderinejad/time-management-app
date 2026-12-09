"""Custom repeat (PROMPTv3 6): the v5 migration is lossless (SQL run on random v1 rules and on a copy of the real DB),
scopes Only this / This and following / All, pattern changes, the Custom repeat dialog on desktop and phone."""
import base64, json, os, time
from pathlib import Path
from common import Checks, boot, shot

T = Checks("recurrence")
c = boot()
J = c.js
JS = lambda expr: json.loads(J(f"JSON.stringify({expr})"))
ROOT = Path(__file__).resolve().parents[2]
J((ROOT / "tests/legacy/recurrence-v1.js").read_text())  # TB.recurrenceV1, the v2 engine frozen

# Compare v1 expand before the migration with v5 expand after it, on a db handle. → [ruleCount, mismatches, blocksBefore, blocksAfter, fkProblems]
J("""window.lossless = (db) => {
  const a = '2026-01-01', b = '2028-12-31';
  const q = (sql) => TB.sqlite.all(sql, null, db);
  const ovs = q('SELECT * FROM blocks WHERE rule_id IS NOT NULL');
  const v1 = q('SELECT * FROM recurrence_rules ORDER BY id');
  const before = TB.recurrenceV1.expand(v1, ovs, a, b).map((o) => o.key);
  const nb = q('SELECT count(*) AS n FROM blocks')[0].n;
  TB.schema.migrate(db);
  const v5 = q('SELECT * FROM recurrence_rules ORDER BY id');
  const after = TB.recurrence.expand(v5, q('SELECT * FROM blocks WHERE rule_id IS NOT NULL'), a, b).map((o) => o.key);
  const bad = v5.filter((r) => { const k = 'r' + r.id + ':'; return JSON.stringify(before.filter((x) => x.startsWith(k))) !== JSON.stringify(after.filter((x) => x.startsWith(k))); });
  return [v5.length, bad.map((r) => r.rrule + ' ' + r.dtstart), nb, q('SELECT count(*) AS n FROM blocks')[0].n, q('PRAGMA foreign_key_check').length,
    q("SELECT version FROM schema_version ORDER BY version DESC LIMIT 1")[0].version];
};""")

# ---- 6.3: v1 → v5 SQL on 400 random v1 rules with overrides, each week start ----
r = JS("""(() => {
  let seed = 9;
  const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
  return [0, 1, 6].map((ws) => {
    const db = TB.sqlite.load();
    db.run('CREATE TABLE schema_version (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL) STRICT;');
    for (const m of TB.schema.MIGRATIONS.filter((m) => m.version <= 4)) {
      if (typeof m.up === 'function') m.up(db); else db.exec(m.up);
      db.run('INSERT INTO schema_version VALUES (?, ?)', [m.version, 'x']);
    }
    db.run("INSERT INTO settings VALUES ('week_start', ?)", [String(ws)]);
    for (let i = 0; i < 130; i++) {
      const freq = ['daily', 'weekdays', 'weekly'][rnd(3)];
      const dtstart = TB.dates.addDays('2025-10-01', rnd(900));
      const until = rnd(3) ? null : TB.dates.addDays(dtstart, rnd(500));
      const bits = freq === 'weekly' ? (rnd(127) + 1) : 0;
      db.run("INSERT INTO recurrence_rules (title, notes, freq, by_weekday, start_min, end_min, dtstart, until, created_at, updated_at) VALUES ('r', '', ?, ?, 60, 120, ?, ?, 'x', 'x')", [freq, bits, dtstart, until]);
      const id = TB.sqlite.all('SELECT last_insert_rowid() AS id', null, db)[0].id;
      const occ = TB.recurrenceV1.expand([{ id, freq, by_weekday: bits, dtstart, until, start_min: 60, end_min: 120 }], [], dtstart, TB.dates.addDays(dtstart, 60));
      if (occ.length > 2) {  // a moved override and a tombstone
        db.run("INSERT INTO blocks (date, start_min, end_min, title, notes, status, rule_id, rule_date, created_at, updated_at) VALUES (?, 300, 360, 'moved', '', 'planned', ?, ?, 'x', 'x')", [TB.dates.addDays(occ[1].date, 1), id, occ[1].date]);
        db.run("INSERT INTO blocks (date, start_min, end_min, title, notes, status, rule_id, rule_date, created_at, updated_at) VALUES (?, 60, 120, 'r', '', 'cancelled', ?, ?, 'x', 'x')", [occ[2].date, id, occ[2].date]);
      }
    }
    return lossless(db);
  });
})()""")
for (n, bad, b0, b1, fk, v), ws in zip(r, ("SU", "MO", "SA")):
    T.check(f'v5 lossless, WKST={ws}: {n} rules, same dates 2026-2028', n == 130 and bad == [], bad[:3])
    T.check(f'v5 keeps every override row and reference (WKST={ws})', b0 == b1 and fk == 0 and v == J("TB.schema.LATEST"), (b0, b1, fk, v))

# ---- the same on a copy of the real DB (never the original) ----
real = "/tmp/timebox-v3/real.sqlite"
if os.path.exists(real):
    b64 = base64.b64encode(open(real, "rb").read()).decode()
    n, bad, b0, b1, fk, v = JS(f"lossless(TB.sqlite.load(Uint8Array.from(atob('{b64}'), (c) => c.charCodeAt(0))))")
    T.check(f'real DB copy: {n} rules convert losslessly, {b0} blocks kept', bad == [] and b0 == b1 and fk == 0 and v == J("TB.schema.LATEST"), (bad, b0, b1, fk))
else:
    print("SKIP real DB copy: /tmp/timebox-v3/real.sqlite not found")

# ---- scopes on the seed rule (SOC shift, Mon+Wed from two weeks ago) ----
ws = J("TB.dates.startOfWeek(TB.dates.today(), 1)")
mon, wed, nmon = ws, J(f"TB.dates.addDays('{ws}', 2)"), J(f"TB.dates.addDays('{ws}', 7)")
first = J(f"TB.dates.addDays('{ws}', -14)")
occ_at = lambda rid, d: f"TB.state.occurrences('{d}', '{d}').find((o) => o.rule_id === {rid})"


def answer(label):
    c.wait("document.querySelector('dialog[open] .dlg-foot')", 3)
    labels = J("JSON.stringify([...document.querySelectorAll('dialog[open] .dlg-foot button')].map((b) => b.textContent))")
    J(f"[...document.querySelectorAll('dialog[open] .dlg-foot button')].find((b) => b.textContent === {json.dumps(label)}).click()")
    time.sleep(0.3)
    return json.loads(labels)


def ask(expr):
    J(f"void TB.blocks.applyChange({expr})")
    c.wait("document.querySelector('dialog[open] .dlg-foot')", 3)
    return JS("[...document.querySelectorAll('dialog[open] .dlg-foot button')].map((b) => b.textContent)")


labels = ask(f"{occ_at(1, first)}, {{title: 'SOC'}}")
T.check('first occurrence: no "This and following", offers All', labels == ['Cancel', 'All', 'Only this'], labels)
answer('Cancel')
labels = ask(f"{occ_at(1, mon)}, {{title: 'SOC'}}")
T.check('later occurrence: Only this / This and following / All, past ones too', labels == ['Cancel', 'This and following', 'All, past ones too', 'Only this'], labels)
answer('All, past ones too')
time.sleep(0.2)
txt = J("document.querySelector('dialog[open] .dlg-text') && document.querySelector('dialog[open] .dlg-text').textContent")
T.check('All with past occurrences asks again', txt and 'past occurrences' in txt, txt)
answer('Change all')
T.check('All: one rule, renamed, past weeks too', JS("TB.sqlite.all('SELECT title FROM recurrence_rules').map((r) => r.title)") == ['SOC']
        and J(f"{occ_at(1, first)}.title") == 'SOC')

# a drag to another day: weekly days rotate for "This and following"
ask(f"{occ_at(1, nmon)}, {{date: TB.dates.addDays('{nmon}', 1)}}")
answer('This and following')
rules = JS("TB.sqlite.all('SELECT * FROM recurrence_rules ORDER BY id')")
T.check('following + move a day: old ends the day before, new rule on Tue+Thu',
        len(rules) == 2 and rules[0]['until'] == J(f"TB.dates.addDays('{nmon}', -1)") and rules[1]['rrule'] == 'FREQ=WEEKLY;INTERVAL=1;BYDAY=TU,TH;WKST=MO'
        and rules[1]['dtstart'] == J(f"TB.dates.addDays('{nmon}', 1)"), rules)
T.check('earlier weeks untouched', J(f"{occ_at(1, mon)}.date") == mon)
J("TB.undo.undo()")
T.check('undo puts the single series back', JS("TB.sqlite.all('SELECT id FROM recurrence_rules')") == [{'id': 1}])

# an nth-weekday pattern cannot move by days: only "Only this", with the reason
rid = J(f"TB.repo.createRule({{title: 'Review', rrule: 'FREQ=MONTHLY;INTERVAL=1;BYDAY=3TU;WKST=MO', start_min: 600, end_min: 660, dtstart: '{first}'}})")
d3 = JS(f"TB.rrule.expand(TB.repo.getRule({rid}), TB.dates.addDays('{first}', 40), TB.dates.addDays('{first}', 100))")[0]
labels = ask(f"TB.state.occurrences('{d3}', '{d3}').find((o) => o.rule_id === {rid}), {{date: TB.dates.addDays('{d3}', 1)}}")
txt = J("document.querySelector('dialog[open] .dlg-text').textContent")
T.check('"third Tuesday" moved a day: Only this, with the reason', labels == ['Cancel', 'Only this'] and 'cannot move' in txt, (labels, txt))
answer('Only this')
T.check('moved occurrence becomes an override on the new day', J(f"TB.sqlite.get('SELECT date FROM blocks WHERE rule_id = {rid}').date") == J(f"TB.dates.addDays('{d3}', 1)"))

# ---- Custom repeat dialog from a new block ----
J(f"void TB.blocks.openNew({{date: '{wed}', start_min: 1080, end_min: 1140}})")
c.wait("document.getElementById('bd-repeat')", 3)
opts = JS("[...document.querySelectorAll('#bd-repeat option')].map((o) => o.textContent)")
T.check('repeat presets follow the date', 'Weekly on Wednesday' in opts and opts[-1] == 'Custom…' and any(o.startswith('Monthly on the') for o in opts), opts)
J("document.getElementById('bd-title').value = 'Piano'")
J("const s = document.getElementById('bd-repeat'); s.value = 'pick'; s.dispatchEvent(new Event('change'))")
c.wait("document.getElementById('rp-form')", 3)
J("""(() => { const n = document.getElementById('rp-n'); n.value = '2'; n.dispatchEvent(new Event('input'));
  for (const b of document.querySelectorAll('.day-toggle'))
    if ((b.getAttribute('aria-pressed') === 'true') !== ['Tuesday', 'Thursday'].includes(b.getAttribute('aria-label'))) b.click();
  const e = document.getElementById('rp-end'); e.value = 'count'; e.dispatchEvent(new Event('change'));
  const k = document.getElementById('rp-count'); k.value = '5'; k.dispatchEvent(new Event('input')); })()""")
time.sleep(0.2)
summary = J("document.getElementById('rp-summary').textContent")
nxt = J("document.querySelectorAll('.repeat-next li').length")
T.check('live summary and next 5 dates', summary and nxt == 5, (summary, nxt))
T.check('rule text shows the canonical RRULE', J("document.getElementById('rp-text').value") == 'FREQ=WEEKLY;INTERVAL=2;BYDAY=TU,TH;WKST=MO', J("document.getElementById('rp-text').value"))
shot(c, 'v3-custom-repeat.png')
J("document.getElementById('rp-form').requestSubmit()"); time.sleep(0.3)
T.check('back in the block dialog with the custom choice', J("document.getElementById('bd-repeat').value") == 'custom')
J("document.querySelector('dialog[open] form').requestSubmit()"); time.sleep(0.4)
row = JS("TB.sqlite.get(\"SELECT * FROM recurrence_rules WHERE title = 'Piano'\")")
T.check('saved: rrule, COUNT, dtstart snapped to the first Tue/Thu, last_date cached',
        row and row['rrule'] == 'FREQ=WEEKLY;INTERVAL=2;BYDAY=TU,TH;WKST=MO' and row['count'] == 5 and row['dtstart'] == J(f"TB.dates.addDays('{wed}', 1)")
        and row['last_date'] == J(f"TB.dates.addDays('{wed}', 1 + 7*4)"), row)

# bad text in Advanced shows an error and keeps the dialog open
J(f"void TB.blocks.openNew({{date: '{wed}', start_min: 1080, end_min: 1140}})")
c.wait("document.getElementById('bd-repeat')", 3)
J("const s2 = document.getElementById('bd-repeat'); s2.value = 'pick'; s2.dispatchEvent(new Event('change'))")
c.wait("document.getElementById('rp-form')", 3)
J("const t = document.getElementById('rp-text'); t.value = 'FREQ=HOURLY'; t.dispatchEvent(new Event('input'))")
J("document.getElementById('rp-form').requestSubmit()"); time.sleep(0.2)
T.check('invalid RRULE: error shown, dialog stays', bool(J("document.getElementById('rp-error').textContent")) and J("!!document.getElementById('rp-form')"))
J("document.querySelectorAll('dialog[open]').forEach((d) => d.close(''))"); time.sleep(0.3)

# ---- quick-add every ----
J("const qa = document.getElementById('quickadd-input'); qa.value = 'Gym every 2 weeks on mon, thu 7-8am'; qa.dispatchEvent(new Event('input'))")
time.sleep(0.2)
prev = J("document.getElementById('quickadd-preview').textContent")
T.check('quick-add preview says the repeat in words', 'Every 2 weeks' in prev or 'every 2 weeks' in prev, prev)
J("document.getElementById('quickadd-input').dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', bubbles: true}))"); time.sleep(0.3)
T.check('quick-add creates the rule', J("TB.sqlite.get(\"SELECT rrule FROM recurrence_rules WHERE title = 'Gym'\").rrule") == 'FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,TH;WKST=MO')
c.drain()
T.check('desktop: console has no errors or warnings', not c.console_errors(), c.console_errors())
c.close()

# ---- phone: the dialog is a bottom sheet with 44 px day toggles ----
p = boot(width=390, height=844)
p.call("Emulation.setDeviceMetricsOverride", width=390, height=844, deviceScaleFactor=3, mobile=True)
p.call("Emulation.setTouchEmulationEnabled", enabled=True, maxTouchPoints=5)
time.sleep(1.6)
p.goto(p.js("location.href"))
p.wait("!document.getElementById('app').hidden", 10)
p.js("void TB.repeatDialog.open({date: TB.dates.today()})")
p.wait("document.getElementById('rp-form')", 3)
T.check('phone: Custom repeat is a bottom sheet', p.js("document.querySelector('dialog[open]').classList.contains('sheet')"))
T.check('phone: day toggles are 44 px', p.js("Math.min(...[...document.querySelectorAll('.day-toggle')].map((b) => b.getBoundingClientRect().height))") >= 44)
T.check('phone: no horizontal overflow in the sheet', p.js("(() => { const d = document.querySelector('dialog[open]'); return d.scrollWidth <= d.clientWidth + 1; })()"))
shot(p, 'v3-custom-repeat-phone.png')
T.finish(p)
