// Settings panel: every settings key, theme, data file actions (export/import/save as/snapshots).
(function () {
  'use strict';
  const { h, icon, modal } = TB.dom;
  const D = TB.dates;
  const st = TB.state;

  const range = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
  function select(id, value, options) {
    return h('select', { class: 'select', id }, options.map(([v, label]) => h('option', { value: String(v), selected: String(v) === String(value) }, label)));
  }
  function num(id, value, min, max, step) {
    return h('input', { class: 'input', id, type: 'number', min: String(min), max: String(max), step: String(step || 1), value: String(value) });
  }
  const field = (id, label, control, hint) => h('div', { class: 'field' }, h('label', { for: id }, label), control, hint ? h('span', { class: 'field-hint' }, hint) : null);

  // Returns an error message or '' for a candidate settings object.
  function validate(s) {
    const int = (v) => Number.isInteger(v);
    if (!int(s.day_start_hour) || s.day_start_hour < 0 || s.day_start_hour > 23) return 'Day start must be 0–23.';
    if (!int(s.day_end_hour) || s.day_end_hour <= s.day_start_hour || s.day_end_hour > 24) return 'Day end must be after day start and at most 24.';
    if (![15, 30].includes(s.slot_min)) return 'Slot must be 15 or 30 minutes.';
    if (!int(s.week_start) || s.week_start < 0 || s.week_start > 6) return 'Week start must be a weekday.';
    if (!['light', 'dark', 'system'].includes(s.theme)) return 'Unknown theme.';
    if (!['gregorian', 'persian'].includes(s.calendar)) return 'Unknown calendar.';
    if (!int(s.default_block_min) || s.default_block_min < 15 || s.default_block_min > 240 || s.default_block_min % s.slot_min) return 'Default block length must be 15–240 and a multiple of the slot (' + s.slot_min + ' min).';
    if (!int(s.pomodoro_work_min) || s.pomodoro_work_min < 5 || s.pomodoro_work_min > 90) return 'Focus length must be 5–90 minutes.';
    if (!int(s.pomodoro_break_min) || s.pomodoro_break_min < 1 || s.pomodoro_break_min > 30) return 'Break length must be 1–30 minutes.';
    if (!Array.isArray(s.work_days) || !s.work_days.length || s.work_days.some((x) => !int(x) || x < 0 || x > 6)) return 'Pick at least one work day.';
    if (!TB.tz.isValidZone(s.default_deadline_tz)) return 'Unknown time zone for deadlines.';
    if (!int(s.reminder_hour) || s.reminder_hour < 0 || s.reminder_hour > 23) return 'Reminder hour must be 0–23.';
    const ps = s.plan_window_start != null ? s.plan_window_start : s.day_start_hour * 60, pe = s.plan_window_end != null ? s.plan_window_end : s.day_end_hour * 60;
    if (ps >= pe) return 'Planning hours must end after they start.';
    if (!(s.hard_buffer_pct >= 0 && s.hard_buffer_pct <= 100)) return 'Buffer must be 0–100 %.';
    if (!int(s.plan_chunk_min) || !int(s.plan_chunk_max) || s.plan_chunk_min % s.slot_min || s.plan_chunk_max % s.slot_min || s.plan_chunk_min > s.plan_chunk_max) return 'Planned chunks must be multiples of the slot, smallest first.';
    return '';
  }

  function open() {
    const s = st.settings;
    const c = {
      theme: select('set-theme', s.theme, [['system', 'System'], ['light', 'Light'], ['dark', 'Dark']]),
      calendar: select('set-calendar', s.calendar, [['gregorian', 'Gregorian (Persian dates shown small)'], ['persian', 'Persian · Solar Hijri (Gregorian shown small)']]),
      day_start_hour: select('set-start', s.day_start_hour, range(0, 23).map((x) => [x, D.fmtMin(x * 60)])),
      day_end_hour: select('set-end', s.day_end_hour, range(1, 24).map((x) => [x, D.fmtMin(x * 60)])),
      slot_min: select('set-slot', s.slot_min, [[15, '15 minutes'], [30, '30 minutes']]),
      week_start: select('set-week', s.week_start, [1, 2, 3, 4, 5, 6, 0].map((x) => [x, D.DOW_LONG[x]])),
      default_block_min: num('set-default', s.default_block_min, 15, 240, 15),
      pomodoro_work_min: num('set-work', s.pomodoro_work_min, 5, 90),
      pomodoro_break_min: num('set-break', s.pomodoro_break_min, 1, 30),
      plan_window_start: select('set-pws', s.plan_window_start == null ? '' : s.plan_window_start, [['', 'Same as day start']].concat(range(0, 23).map((x) => [x * 60, D.fmtMin(x * 60)]))),
      plan_window_end: select('set-pwe', s.plan_window_end == null ? '' : s.plan_window_end, [['', 'Same as day end']].concat(range(1, 24).map((x) => [x * 60, D.fmtMin(x * 60)]))),
      hard_buffer_pct: num('set-buffer', s.hard_buffer_pct, 0, 100),
      risk_k: select('set-risk', s.risk_k, [[0, 'Only when it cannot fit'], [0.25, 'Cautious (25 % spare)'], [0.5, 'Normal (50 % spare)'], [1, 'Careful (100 % spare)']]),
      plan_chunk_min: num('set-chunkmin', s.plan_chunk_min, 15, 240, 15),
      plan_chunk_max: num('set-chunkmax', s.plan_chunk_max, 15, 480, 15),
      plan_strategy: select('set-strategy', s.plan_strategy, [['spread', 'Spread over the days'], ['asap', 'As soon as possible']]),
      swap_mode: select('set-swapmode', s.swap_mode, [['auto', 'Automatic'], ['anchor', 'Swap start times, keep lengths'], ['exact', 'Swap exact slots'], ['push', 'Keep lengths, push what follows']]),
      on_overlap: select('set-overlap', s.on_overlap, [['ask', 'Ask'], ['overlap', 'Allow the overlap'], ['bump', 'Bump the others']]),
      bump_overflow: select('set-overflow', s.bump_overflow, [['inbox', 'Back to the inbox'], ['next_days', 'Next free time in 7 days']]),
      reminder_hour: select('set-remhour', s.reminder_hour, range(0, 23).map((x) => [x, D.fmtMin(x * 60)])),
      default_deadline_tz: select('set-dltz', s.default_deadline_tz, [...new Set(['Asia/Tehran', TB.tz.AOE, 'UTC', Intl.DateTimeFormat().resolvedOptions().timeZone, s.default_deadline_tz])]
        .map((z) => [z, z === TB.tz.AOE ? 'AoE (UTC−12)' : TB.tz.label(z)])),
    };
    // Work days: toggles in week order (what "every workday" and the workday preset mean).
    const workBtns = [0, 1, 2, 3, 4, 5, 6].map((i) => (s.week_start + i) % 7).map((wd) => h('button', {
      type: 'button', class: 'day-toggle', 'data-wd': String(wd), 'aria-label': D.DOW_LONG[wd], 'aria-pressed': String(s.work_days.includes(wd)),
      onclick: (e) => e.currentTarget.setAttribute('aria-pressed', String(e.currentTarget.getAttribute('aria-pressed') !== 'true')),
    }, D.DOW_SHORT[wd].slice(0, 2)));
    const weekendBtns = [0, 1, 2, 3, 4, 5, 6].map((i) => (s.week_start + i) % 7).map((wd) => h('button', {
      type: 'button', class: 'day-toggle', 'data-weekend': String(wd), 'aria-label': D.DOW_LONG[wd], 'aria-pressed': String((s.weekend_days || []).includes(wd)),
      onclick: (e) => e.currentTarget.setAttribute('aria-pressed', String(e.currentTarget.getAttribute('aria-pressed') !== 'true')),
    }, D.DOW_SHORT[wd].slice(0, 2)));
    // Theme previews immediately; Cancel puts it back.
    c.theme.addEventListener('change', () => { document.documentElement.dataset.theme = c.theme.value; });
    const err = h('p', { class: 'field-error', role: 'alert' });
    const importInput = h('input', { type: 'file', accept: '.sqlite,.db', hidden: true });
    const snapList = h('ul', { class: 'snap-list' }, h('li', { class: 'muted' }, 'Loading…'));
    const compactDays = h('select', { class: 'select', 'aria-label': 'Keep history for' },
      [30, 90, 365].map((n) => h('option', { value: String(n), selected: n === 90 }, 'Keep ' + n + ' days')));
    async function compact() {
      const n = +compactDays.value;
      if (!(await TB.dom.confirm('Compact history?', 'Changes older than ' + n + ' days are deleted and can no longer be undone.', 'Compact', 'danger'))) return;
      try { TB.toast.show(TB.repo.compactHistory(D.stamp(new Date(Date.now() - n * 864e5))) + ' old changes removed'); } catch (e) { TB.app.fail(e); }
    }
    const deviceInput = h('input', { class: 'input', id: 'set-device', maxlength: '30', value: TB.device.label });
    const persistHint = h('span', { class: 'field-hint' });
    if (navigator.storage && navigator.storage.persisted) navigator.storage.persisted().then((p) => { persistHint.textContent = p ? 'Browser storage is persistent: the browser will not clear it on its own.' : 'Browser storage is not persistent yet: the browser may clear it when space runs low.'; });
    const drive = TB.storage.mode === 'gdrive';
    const copyList = h('ul', { class: 'snap-list' });
    const act = (fn) => async () => { try { await fn(); } catch (e) { TB.app.fail(e); } };

    return modal({
      title: 'Settings',
      wide: true,
      build(dlg) {
        const form = h('form', { class: 'dlg-body', id: 'set-form', novalidate: true },
          h('div', { class: 'settings-grid' },
            field('set-theme', 'Theme', c.theme),
            field('set-calendar', 'Main calendar', c.calendar, 'Titles, month view and dates use it; the other calendar stays visible next to it'),
            field('set-week', 'Week starts on', c.week_start),
            field('set-start', 'Day starts at', c.day_start_hour, 'First hour shown in day and week view'),
            field('set-end', 'Day ends at', c.day_end_hour),
            field('set-slot', 'Grid slot', c.slot_min, 'Dragging snaps to this'),
            field('set-default', 'Default block length (min)', c.default_block_min, 'Used for quick-add times and inbox tasks without an estimate'),
            field('set-work', 'Focus length (min)', c.pomodoro_work_min),
            field('set-break', 'Break length (min)', c.pomodoro_break_min),
            field('set-dltz', 'Deadline time zone', c.default_deadline_tz, 'New deadlines start in this zone; each one can pick its own'),
            field('set-pws', 'Plan work from', c.plan_window_start, 'Hours used for deadline slack and plan-backwards'),
            field('set-pwe', 'Plan work until', c.plan_window_end),
            field('set-buffer', 'Hard deadline buffer (% of effort)', c.hard_buffer_pct, 'Finish this much early when a hard deadline has no buffer of its own'),
            field('set-risk', '"At risk" when spare time is below', c.risk_k),
            field('set-chunkmin', 'Planned chunks from (min)', c.plan_chunk_min),
            field('set-chunkmax', 'Planned chunks up to (min)', c.plan_chunk_max),
            field('set-strategy', 'Plan backwards', c.plan_strategy),
            field('set-swapmode', 'Swapping two blocks', c.swap_mode, 'Automatic: neighbors trade places, others swap start times; asks when that would overlap'),
            field('set-overlap', 'When a moved block overlaps others', c.on_overlap, 'Shift-drop always bumps'),
            field('set-overflow', 'A bumped block that no longer fits today goes', c.bump_overflow),
            field('set-remhour', 'All-day reminders at', c.reminder_hour, 'Timebox cannot alert you while it is closed: use Deadlines → Export to calendar, and your calendar app rings the reminders'),
            h('div', { class: 'field' }, h('span', { class: 'field-label', id: 'set-workdays-label' }, 'Work days'),
              h('div', { class: 'day-toggles', role: 'group', 'aria-labelledby': 'set-workdays-label' }, workBtns),
              h('span', { class: 'field-hint' }, 'What "every workday" means')),
            h('div', { class: 'field' }, h('span', { class: 'field-label', id: 'set-weekend-label' }, 'Weekend'),
              h('div', { class: 'day-toggles', role: 'group', 'aria-labelledby': 'set-weekend-label' }, weekendBtns),
              h('span', { class: 'field-hint' }, 'Shaded in the calendar'))),
          err,
          h('section', { class: 'settings-section' },
            h('h3', null, 'Data'),
            h('p', { class: 'field-hint', style: { marginBottom: '8px' } }, 'Storage: ', h('strong', null, TB.storage.label || '—'), '. ',
              TB.storage.mode === 'gdrive' ? 'Saved on this device right away, synced to Drive a few seconds after each change.'
                : TB.storage.mode === 'local' ? 'Saved only in this browser.' : 'It is saved automatically about a second after each change.'),
            h('div', { class: 'btn-row' },
              h('button', { type: 'button', class: 'btn', onclick: () => TB.storage.exportFile() }, icon('download'), 'Export .sqlite'),
              h('button', { type: 'button', class: 'btn', onclick: () => importInput.click() }, icon('upload'), 'Import .sqlite…'),
              TB.storage.mode === 'fsaccess' ? h('button', { type: 'button', class: 'btn', onclick: () => { dlg.close(''); TB.storage.saveAs().catch(TB.app.fail); } }, icon('file'), 'Save as…') : null,
              h('button', { type: 'button', class: 'btn', onclick: () => { dlg.close(''); TB.categories.open(); } }, icon('tag'), 'Categories…')),
            importInput,
            h('div', { class: 'btn-row', style: { marginTop: '8px' } },
              !drive && TB.adapters.gdrive.configured() ? h('button', { type: 'button', class: 'btn btn-primary', onclick: () => { dlg.close(''); act(switchToDrive)(); } }, icon('link'), 'Switch to Google Drive sync') : null,
              drive ? h('button', { type: 'button', class: 'btn', onclick: () => { dlg.close(''); act(() => TB.storage.syncNow())(); } }, 'Sync now') : null,
              drive ? h('button', { type: 'button', class: 'btn btn-danger', onclick: () => { dlg.close(''); act(() => TB.storage.signOut())(); } }, 'Sign out') : null),
            h('div', { class: 'settings-grid', style: { marginTop: '8px' } }, field('set-device', 'This device is called', deviceInput, 'Shown in conflict dialogs on your other devices')),
            persistHint),
          drive ? h('section', { class: 'settings-section' },
            h('h3', null, 'Conflict copies'),
            h('p', { class: 'field-hint' }, 'Saved when you picked "Keep both" in a sync conflict, and before an app update changes the file (timebox-pre-v…). They live in Drive → Timebox.'),
            copyList) : null,
          h('section', { class: 'settings-section' },
            h('h3', null, 'Local snapshots'),
            h('p', { class: 'field-hint' }, 'One copy per day is kept in this browser (last 7), taken on the first save of the day. Not synced to Drive.'),
            snapList),
          h('section', { class: 'settings-section' },
            h('h3', null, 'Repeats'),
            h('p', { class: 'field-hint' }, 'Going away? Pause several repeating blocks and tasks at once; each one keeps its series.'),
            h('div', { class: 'btn-row' }, h('button', { type: 'button', class: 'btn', id: 'set-pause-many', onclick: () => { dlg.close(''); TB.series.pauseMany(); } }, 'Pause repeats…'))),
          h('section', { class: 'settings-section' },
            h('h3', null, 'History'),
            h('p', { class: 'field-hint' }, 'Every change is kept so it can be undone (⋯ → Changes). Compacting deletes older entries; it cannot be undone.'),
            h('div', { class: 'btn-row' }, compactDays, h('button', { type: 'button', class: 'btn', onclick: compact }, 'Compact history'))));
        importInput.addEventListener('change', async () => {
          const f = importInput.files[0];
          if (!f) return;
          dlg.close('');
          try { await TB.storage.importReplace(f); } catch (e) { TB.app.fail(e); }
        });
        form.addEventListener('submit', (e) => {
          e.preventDefault();
          const next = {};
          for (const k in c) next[k] = ['theme', 'calendar', 'default_deadline_tz', 'plan_strategy', 'swap_mode', 'on_overlap', 'bump_overflow'].includes(k) ? c[k].value : Number(c[k].value);
          for (const k of ['plan_window_start', 'plan_window_end']) if (c[k].value === '') next[k] = null;
          next.work_days = workBtns.filter((b) => b.getAttribute('aria-pressed') === 'true').map((b) => +b.dataset.wd);
          next.weekend_days = weekendBtns.filter((b) => b.getAttribute('aria-pressed') === 'true').map((b) => +b.dataset.weekend);
          const problem = validate(next);
          if (problem) { err.textContent = problem; return; }
          try {
            TB.repo.setSettings(next);
            if (deviceInput.value.trim()) TB.device.setLabel(deviceInput.value.trim());
            dlg.close('ok');
          } catch (ex) { err.textContent = ex.message; }
        });
        dlg.addEventListener('close', () => { if (dlg.returnValue !== 'ok') document.documentElement.dataset.theme = st.settings.theme; });
        dlg.append(form, h('div', { class: 'dlg-foot' }, h('span', { class: 'spacer' }),
          h('button', { type: 'button', class: 'btn', onclick: () => dlg.close('') }, 'Cancel'),
          h('button', { type: 'submit', class: 'btn btn-primary', form: 'set-form' }, 'Save')));

        TB.storage.listSnapshots().then((snaps) => {
          snapList.replaceChildren(...(snaps.length ? snaps.map((sn) => h('li', null,
            h('span', { class: 'num' }, D.label(sn.date.slice(0, 10), { year: true }) + (sn.date.length > 10 ? ' · before upgrade' : '') + ' · ' + sn.blocks + ' blocks · ' + Math.ceil(sn.size / 1024) + ' KB'),
            h('button', { type: 'button', class: 'btn btn-sm', onclick: async () => { dlg.close(''); try { await TB.storage.restoreSnapshot(sn.date); } catch (e) { TB.app.fail(e); } } }, 'Restore…')))
            : [h('li', { class: 'muted' }, 'No snapshots yet.')]));
        }).catch((e) => snapList.replaceChildren(h('li', { class: 'field-error' }, 'Snapshots unavailable: ' + e.message)));
        if (drive) {
          const fill = () => TB.storage.listCopies().then((files) => {
            copyList.replaceChildren(...(files.length ? files.map((f) => h('li', null,
              h('span', { class: 'num' }, f.name),
              h('span', { class: 'btn-row' },
                h('button', { type: 'button', class: 'btn btn-sm', onclick: act(() => TB.storage.previewCopy(f)) }, 'Open read-only'),
                h('button', { type: 'button', class: 'btn btn-sm', onclick: () => { dlg.close(''); act(() => TB.storage.replaceWithCopy(f))(); } }, 'Replace current with this'),
                h('button', { type: 'button', class: 'btn btn-sm btn-danger', onclick: act(async () => { if (await TB.storage.deleteCopy(f)) fill(); }) }, 'Delete'))))
              : [h('li', { class: 'muted' }, 'No conflict copies.')]));
          }).catch((e) => copyList.replaceChildren(h('li', { class: 'muted' }, e.name === 'AuthError' ? 'Sign in (tap the sync pill) to see conflict copies.' : 'Unavailable: ' + e.message)));
          fill();
        }
      },
    });
  }

  async function switchToDrive() {
    const r = await TB.storage.switchToDrive();
    if (!r) return;
    await TB.dom.alert('Switched to Google Drive sync', 'Done. Your data is now in Drive → Timebox/' + r.name + '. Open the Pages link on your phone and sign in.' +
      (r.from === 'fsaccess' ? ' Your old file is no longer updated: rename it to timebox-v1-backup.sqlite so you don\'t open it by mistake, and never open it in "local file" mode again.' : ''));
  }

  TB.bus.on('app:mounted', () => {
    const b = document.getElementById('btn-settings');
    if (b) { b.append(icon('settings')); b.addEventListener('click', open); }
  });

  TB.settingsPanel = { open, validate };
})();
