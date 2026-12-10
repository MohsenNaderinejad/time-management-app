// Global keymap + "?" help overlay. Keys are ignored while typing (except Esc).
(function () {
  'use strict';
  const { h, modal } = TB.dom;
  const st = TB.state;
  const D = TB.dates;

  const HELP = [
    [['d'], 'Day view'], [['w'], 'Week view'], [['m'], 'Month view'], [['t'], 'Jump to today'],
    [['←', '→'], 'Previous / next period'], [['n'], 'Quick-add'], [['i'], 'Toggle inbox'], [['u'], 'Toggle deadlines'], [['s'], 'Weekly stats'],
    [[','], 'Settings'], [['f'], 'Start / stop focus timer'], [['?'], 'This help'], [['Enter'], 'Edit selected block'],
    [['x'], 'Toggle selected done / planned'], [['Del'], 'Delete selected (undoable)'], [['Ctrl', 'Z'], 'Undo'], [['Ctrl', 'Shift', 'Z'], 'Redo (also Ctrl+Y)'],
    [['Shift', 'P'], 'Projects'], [['Shift', 'S'], 'Swap selected with… (arrows, Enter)'], [['[', ']'], 'Swap with previous / next block'], [['b'], 'Selected bumps what it overlaps'],
    [['l'], 'Running late: shift the rest of the day'], [['Alt', 'drag'], 'Drop on a block to swap'], [['Shift', 'drop'], 'Bump what it lands on'],
    [['Alt', '↑/↓'], 'Move selected one slot'], [['Alt', 'Shift', '↑/↓'], 'Resize selected end'], [['Alt', '←/→'], 'Move selected a day (week)'],
    [['Esc'], 'Cancel drag, close dialog, deselect'],
  ];
  const EXAMPLES = [
    ['OS study 14:00-16:00 #os', 'block today 14:00–16:00'],
    ['Read PPO paper @tom 9am ~90m #rl', 'block tomorrow 09:00–10:30'],
    ['SOC shift @mon 9-13 #soc *weekly', 'weekly on Mondays'],
    ['Gym every 2 weeks on mon, thu 7-8am', 'every other week, Mon and Thu'],
    ['Pay rent every last fri', 'repeating task, last Friday of each month'],
    ['HW3 {sun 23:59} ~4h #algo', 'deadline Sunday 23:59, 4 h of work'],
    ['Write paper 9-11 {2027-05-15 23:59 aoe}', 'a block that works toward a deadline'],
    ['Write lab report ~2h #os', 'inbox task, 2h estimate'],
    ['Read chapter 3 #graph', 'inbox task ("3" is not a time)'],
  ];

  let helpOpen = false;
  function help() {
    if (helpOpen) return;
    helpOpen = true;
    modal({
      title: 'Keyboard shortcuts',
      wide: true,
      build(dlg) {
        dlg.append(h('div', { class: 'dlg-body' },
          h('div', { class: 'help-grid' }, HELP.map(([keys, what]) => h('div', null, h('span', null, what), h('span', { class: 'keys' }, keys.map((k) => h('kbd', null, k)))))),
          h('div', { class: 'help-examples' },
            h('h3', null, 'Quick-add'),
            h('p', { class: 'muted', style: { margin: '4px 0 8px' } }, 'Times 14:00, 9am, 14-16 · dates @today @tom @mon @2026-12-24 @24/12 · #category · ~90m ~1.5h · *daily *weekdays *weekly or every day / weekday / workday / 2 weeks on mon, thu / month / 3rd fri / last day, ending with until DATE, for 6 weeks or x 10; every! counts from when you finish (tasks). {date time zone} adds a deadline (zone: aoe, utc, tehran). No time makes an inbox task (with every …, a repeating task).'),
            h('ul', null, EXAMPLES.map(([ex, what]) => h('li', null, h('code', null, ex), ' → ', what))))));
      },
    }).then(() => { helpOpen = false; });
  }

  function typing(el) {
    return el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable);
  }

  document.addEventListener('keydown', (e) => {
    if (document.getElementById('app').hidden || document.querySelector('dialog[open]')) return; // dialogs handle their own keys
    const k = e.key;
    if (typing(e.target)) {
      if (k === 'Escape' && e.target.blur) e.target.blur();
      return;
    }
    if (TB.drag.active) return;
    const occ = st.selectedOcc();
    const ctrl = e.ctrlKey || e.metaKey;

    if (e.altKey && !ctrl && k.startsWith('Arrow')) {
      if (TB.drag.nudge(k, e.shiftKey)) e.preventDefault();
      return;
    }
    if (ctrl && !e.altKey && (k === 'z' || k === 'Z')) {
      if (e.shiftKey ? TB.undo.redo() : TB.undo.undo()) e.preventDefault();
      return;
    }
    if (e.ctrlKey && !e.altKey && (k === 'y' || k === 'Y')) {
      if (TB.undo.redo()) e.preventDefault();
      return;
    }
    if (ctrl || e.altKey) return;

    let handled = true;
    switch (k) {
      case 'd': st.setView('day'); break;
      case 'w': st.setView('week'); break;
      case 'm': st.setView('month'); break;
      case 't': st.goToday(); break;
      case 'ArrowLeft': if (occ) handled = false; else st.shift(-1); break;
      case 'ArrowRight': if (occ) handled = false; else st.shift(1); break;
      case 'n': if (TB.quickaddBar) TB.quickaddBar.focus(); break;
      case 'i': TB.inbox.show('inbox'); break;
      case 'u': TB.inbox.show('deadlines'); break;
      case 's': if (TB.statsView) TB.statsView.open(); break;
      case ',': TB.settingsPanel.open(); break;
      case 'f': if (TB.focus) TB.focus.toggle(); break;
      case '?': help(); break;
      case 'Enter': if (occ) TB.blocks.openEdit(occ); else handled = false; break;
      case 'x': if (occ) TB.blocks.toggleDone(occ); else handled = false; break;
      case 'P': TB.projectsUI.open(); break;
      case 'S': if (occ) TB.swapUI.keyPick(occ); else handled = false; break;
      case '[': case ']': if (occ) TB.swapUI.adjacent(occ, k === '[' ? -1 : 1); else handled = false; break;
      case 'b': if (occ) TB.swapUI.bumpSelected(occ); else handled = false; break;
      case 'l': TB.swapUI.dayMenu(occ ? occ.date : st.dates().includes(D.today()) ? D.today() : st.anchor); break;
      case 'Delete': case 'Backspace': if (occ) TB.blocks.remove(occ); else handled = false; break;
      case 'Escape': if (occ) { st.select(null); if (document.activeElement && document.activeElement.blur) document.activeElement.blur(); } else handled = false; break;
      default: handled = false;
    }
    if (handled) e.preventDefault();
  });

  TB.bus.on('app:mounted', () => {
    const b = document.getElementById('btn-help');
    if (b) { b.append(TB.dom.icon('help')); b.addEventListener('click', help); }
  });

  TB.shortcuts = { help };
})();
