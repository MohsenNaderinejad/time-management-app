// Global keymap + "?" help overlay. Keys are ignored while typing (except Esc).
(function () {
  'use strict';
  const { h, modal } = TB.dom;
  const st = TB.state;
  const D = TB.dates;

  const MAC = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
  const CTRL = MAC ? '⌘' : 'Ctrl';
  // [title, titleFa, [[keys, English, Persian]]]: Persian sits beside the English.
  const GROUPS = [
    ['Move around', 'جابه‌جایی', [[['d'], 'Day view', 'نمای روز'], [['w'], 'Week view', 'نمای هفته'], [['m'], 'Month view', 'نمای ماه'],
      [['t'], 'Today', 'امروز'], [['←', '→'], 'Previous or next', 'قبلی یا بعدی']]],
    ['Open', 'باز کردن', [[['n'], 'Quick add', 'افزودن سریع'], [['i'], 'Inbox', 'صندوق کارها'], [['u'], 'Deadlines', 'مهلت‌ها'],
      [['Shift', 'P'], 'Projects', 'پروژه‌ها'], [['s'], 'Stats', 'آمار'], [[','], 'Settings', 'تنظیمات'], [['?'], 'This help', 'همین راهنما']]],
    ['Selected block', 'بلوک انتخاب‌شده', [[['Enter'], 'Edit', 'ویرایش'], [['x'], 'Done or planned', 'انجام‌شده یا برنامه‌ریزی‌شده'], [['Del'], 'Delete', 'حذف'],
      [['f'], 'Focus timer', 'تایمر تمرکز'], [['Alt', '↑↓'], 'Move one slot', 'یک خانه جابه‌جایی'], [['Alt', 'Shift', '↑↓'], 'Change the end', 'تغییر زمان پایان'],
      [['Alt', '←→'], 'Move a day', 'یک روز جابه‌جایی']]],
    ['Swap and push', 'جابه‌جایی و کنار زدن', [[['Shift', 'S'], 'Swap with…', 'جابه‌جایی با…'], [['[', ']'], 'Swap with the one before or after', 'جابه‌جایی با بلوک قبلی یا بعدی'],
      [['b'], 'Push away what it covers', 'کنار زدن بلوک‌های زیرش'], [['l'], 'Running late', 'عقب افتاده‌ام'],
      [['Alt', 'drag'], 'Drop on a block to swap', 'رها کردن روی بلوک برای جابه‌جایی'], [['Shift', 'drop'], 'Push away what it lands on', 'کنار زدن بلوکی که رویش می‌افتد']]],
    ['Anywhere', 'همه‌جا', [[[CTRL, 'Z'], 'Undo', 'برگرداندن'], [[CTRL, 'Shift', 'Z'], 'Redo', 'انجام دوباره'], [['Esc'], 'Cancel or close', 'لغو یا بستن']]],
  ];
  // Quick add: what you can type, then examples.
  const SYNTAX = [
    ['14:00  9am  14-16', 'Time or range', 'زمان یا بازه'], ['@tom  @mon  @24/12', 'Day', 'روز'], ['#study', 'Category', 'دسته'], ['~90m  ~2h', 'How long', 'مدت'],
    ['every week on mon, thu', 'Repeat', 'تکرار'], ['{sun 23:59}', 'Deadline', 'مهلت'], ['+project', 'Project', 'پروژه'],
  ];
  const EXAMPLES = [
    ['Study 14:00-16:00 #study', 'Block today, 14:00–16:00', 'بلوک امروز، ۱۴:۰۰ تا ۱۶:۰۰'],
    ['Read paper @tom 9am ~90m', 'Block tomorrow, 09:00–10:30', 'بلوک فردا، ۹:۰۰ تا ۱۰:۳۰'],
    ['Gym every 2 weeks on mon, thu 7-8am', 'Every other week, Mon and Thu', 'هر دو هفته، دوشنبه و پنجشنبه'],
    ['Pay rent every last fri', 'Repeating task, last Friday of the month', 'کار تکراری، آخرین جمعهٔ هر ماه'],
    ['HW3 {sun 23:59} ~4h', 'Deadline Sunday 23:59, 4 h of work', 'مهلت یکشنبه ۲۳:۵۹، ۴ ساعت کار'],
    ['Write report ~2h', 'Inbox task, about 2 h', 'کار در صندوق، حدود ۲ ساعت'],
  ];

  let helpOpen = false;
  function help() {
    if (helpOpen) return;
    helpOpen = true;
    const keys = (ks) => h('span', { class: 'keys' }, ks.map((k) => h('kbd', null, k)));
    const fa = (t) => h('span', { class: 'help-fa', lang: 'fa', dir: 'rtl' }, t);
    const panes = {
      keys: h('div', { class: 'help-groups' }, GROUPS.map(([title, titleFa, rows]) => h('section', { class: 'help-group' },
        h('h3', { class: 'help-head' }, h('span', null, title), fa(titleFa)),
        h('ul', { class: 'help-list' }, rows.map(([ks, en, f]) => h('li', null, h('span', null, en), fa(f), keys(ks))))))),
      quick: h('div', { class: 'help-quick' },
        h('p', { class: 'muted' }, 'Type in the bar at the top, then press Enter. No time makes an inbox task.'),
        h('p', { class: 'muted help-fa', lang: 'fa', dir: 'rtl' }, 'در نوار بالا بنویسید و Enter بزنید. بدون زمان، یک کار در صندوق ساخته می‌شود.'),
        h('ul', { class: 'help-list' }, SYNTAX.map(([ex, en, f]) => h('li', null, h('span', null, en), fa(f), h('code', null, ex)))),
        h('h3', { class: 'help-head' }, h('span', null, 'Examples'), fa('نمونه‌ها')),
        h('ul', { class: 'help-examples' }, EXAMPLES.map(([ex, en, f]) => h('li', null, h('code', null, ex), h('span', { class: 'muted' }, en), h('span', { class: 'muted help-fa', lang: 'fa', dir: 'rtl' }, f))))),
    };
    const GUIDE = 'https://github.com/MohsenNaderinejad/time-management-app/blob/main/docs/guide.';
    const guide = h('p', { class: 'help-guide' }, 'Full guide: ',
      h('a', { href: GUIDE + 'en.md', target: '_blank', rel: 'noopener' }, 'English'), ' · ',
      h('a', { href: GUIDE + 'fa.md', target: '_blank', rel: 'noopener', lang: 'fa' }, 'فارسی'));
    let tab = 'keys';
    const body = h('div', { class: 'dlg-body' });
    const tabs = h('div', { class: 'seg help-tabs', role: 'tablist', 'aria-label': 'Help' },
      [['keys', 'Shortcuts'], ['quick', 'Quick add']].map(([id, label]) => h('button', { type: 'button', class: 'seg-btn', role: 'tab', id: 'help-tab-' + id,
        'aria-selected': String(id === tab), onclick: () => show(id) }, label)));
    function show(id) {
      tab = id;
      tabs.querySelectorAll('button').forEach((b) => b.setAttribute('aria-selected', String(b.id === 'help-tab-' + id)));
      body.replaceChildren(tabs, panes[id], guide);
    }
    show('keys');
    modal({ title: 'Help', wide: true, build(dlg) { dlg.append(body); } }).then(() => { helpOpen = false; });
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
