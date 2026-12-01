// Pomodoro focus timer on the selected block (or the one happening now). Floating panel,
// mm:ss in the tab title, soft beep on phase change, marks the block done when it ends.
(function () {
  'use strict';
  const { h, icon } = TB.dom;
  const D = TB.dates;
  const st = TB.state;
  const BASE_TITLE = document.title;

  let t = null;     // { ref, title, color, phase, endsAt, remainingMs, paused }
  let panel = null, timer = null, audio = null;

  // A reference that survives an occurrence being materialized (virtual → override row).
  const refOf = (o) => ({ id: o.id, rule_id: o.rule_id, rule_date: o.rule_date, date: o.date });
  function findOcc(ref) {
    const list = st.occurrences(D.addDays(ref.date, -1), D.addDays(ref.date, 1));
    return list.find((o) => (ref.id && o.id === ref.id) || (ref.rule_id && o.rule_id === ref.rule_id && o.rule_date === ref.rule_date)) || null;
  }

  function beep(times) {
    try {
      audio = audio || new (window.AudioContext || window.webkitAudioContext)();
      for (let i = 0; i < times; i++) {
        const at = audio.currentTime + i * 0.25;
        const osc = audio.createOscillator(), gain = audio.createGain();
        osc.type = 'sine';
        osc.frequency.value = 880;
        gain.gain.setValueAtTime(0.0001, at);
        gain.gain.exponentialRampToValueAtTime(0.18, at + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.18);
        osc.connect(gain).connect(audio.destination);
        osc.start(at);
        osc.stop(at + 0.2);
      }
    } catch (e) { console.warn('[TB.focus] audio unavailable', e); }
  }

  const fmt = (ms) => { const s = Math.max(0, Math.ceil(ms / 1000)); return D.pad2(Math.floor(s / 60)) + ':' + D.pad2(s % 60); };
  const phaseMs = (phase) => (phase === 'work' ? st.settings.pomodoro_work_min : st.settings.pomodoro_break_min) * 60000;

  function start() {
    const occ = st.selectedOcc() || current();
    if (!occ) {
      TB.toast.show('Select a block (or start during one) to focus on it');
      return;
    }
    const c = st.cat(occ.category_id);
    t = { ref: refOf(occ), title: occ.title, color: c ? c.color : null, phase: 'work', endsAt: Date.now() + phaseMs('work'), remainingMs: 0, paused: false };
    beep(1);
    renderPanel();
    clearInterval(timer);
    timer = setInterval(tick, 1000);
    tick();
  }

  // Block containing "now" today.
  function current() {
    const today = D.today(), now = D.nowMin();
    return st.occurrences(today, today).find((o) => o.start_min <= now && now < o.end_min && o.status !== 'done') || null;
  }

  function stop() {
    clearInterval(timer);
    timer = null;
    t = null;
    if (panel) panel.remove();
    panel = null;
    document.title = BASE_TITLE;
  }

  function pause() {
    if (!t) return;
    if (t.paused) { t.endsAt = Date.now() + t.remainingMs; t.paused = false; }
    else { t.remainingMs = t.endsAt - Date.now(); t.paused = true; }
    renderPanel();
    tick();
  }

  function tick() {
    if (!t) return;
    const left = t.paused ? t.remainingMs : t.endsAt - Date.now();
    if (!t.paused && left <= 0) {
      t.phase = t.phase === 'work' ? 'break' : 'work';
      t.endsAt = Date.now() + phaseMs(t.phase);
      beep(t.phase === 'break' ? 2 : 1);
      renderPanel();
      return tick();
    }
    const time = panel && panel.querySelector('.focus-time');
    if (time) time.textContent = fmt(left);
    document.title = fmt(left) + ' · ' + (t.phase === 'work' ? 'Focus' : 'Break') + (t.paused ? ' (paused)' : '') + ' · ' + BASE_TITLE;
    if (!t.paused) checkBlockEnd();
  }

  // Block reached its end while the timer runs → mark it done (with Undo) and stop.
  function checkBlockEnd() {
    const occ = findOcc(t.ref);
    if (!occ || occ.date !== D.today() || D.nowMin() < occ.end_min) return;
    const prev = occ.status;
    const ref = t.ref;
    stop();
    beep(3);
    if (prev === 'done') return;
    TB.blocks.applyChange(occ, { status: 'done' }).then((ok) => {
      if (!ok) return;
      TB.toast.show({
        text: '"' + occ.title + '" ended and is marked done',
        action: { label: 'Undo', run: () => { const o = findOcc(ref); if (o) TB.blocks.applyChange(o, { status: prev }); } },
      });
    });
  }

  function renderPanel() {
    if (!t) return;
    if (!panel) {
      panel = h('section', { class: 'focus-panel', 'aria-label': 'Focus timer' });
      document.body.append(panel);
    }
    panel.dataset.phase = t.phase;
    panel.style.setProperty('--cat', t.color || 'var(--accent)');
    panel.replaceChildren(
      h('div', { class: 'focus-phase' }, t.phase === 'work' ? 'Focus' : 'Break', t.paused ? ' · paused' : ''),
      h('div', { class: 'focus-title', title: t.title }, t.title),
      h('div', { class: 'focus-time', role: 'timer', 'aria-live': 'off' }, '--:--'),
      h('div', { class: 'focus-actions' },
        h('button', { type: 'button', class: 'btn btn-sm', onclick: pause }, icon(t.paused ? 'play' : 'pause', 14), t.paused ? 'Resume' : 'Pause'),
        h('button', { type: 'button', class: 'btn btn-sm', onclick: stop }, icon('stop', 14), 'Stop')));
  }

  TB.focus = { toggle: () => (t ? stop() : start()), start, stop, pause, get running() { return !!t; } };
})();
