// View state (view, anchor date, selection) plus caches of settings and categories.
// Emits view:changed, selection:changed, settings:changed.
(function () {
  'use strict';
  const D = TB.dates;

  const state = {
    view: 'week',
    anchor: D.today(),
    selected: null,       // occurrence key
    settings: {},
    categories: [],
    catById: new Map(),
    lastOccs: new Map(),  // key → occurrence, from the last render

    load() {
      this.settings = TB.repo.getSettings();
      D.setCalendar(this.settings.calendar);
      this.refreshCategories();
      // The last view is remembered per device (phone and laptop want different defaults), then in the DB.
      const ok = (v) => ['day', 'week', 'month'].includes(v);
      const local = readLocalView();
      this.view = ok(local) ? local : TB.device.isPhone ? 'day' : ok(this.settings.last_view) ? this.settings.last_view : 'week';
      this.selected = null;
      applyTheme(this.settings.theme);
    },
    refreshCategories() {
      this.categories = TB.repo.listCategories();
      this.catById = new Map(this.categories.map((c) => [c.id, c]));
    },
    activeCategories() { return this.categories.filter((c) => !c.archived); },
    cat(id) { return id == null ? null : this.catById.get(id) || null; },

    setView(v) {
      if (v === this.view) return;
      this.view = v;
      this.select(null);
      writeLocalView(v);
      TB.repo.setSettings({ last_view: v });
      TB.bus.emit('view:changed');
    },
    setAnchor(d) {
      this.anchor = d;
      TB.bus.emit('view:changed');
    },
    goToday() { this.setAnchor(D.today()); },
    shift(dir) {
      const a = this.anchor;
      if (this.view === 'day') this.setAnchor(D.addDays(a, dir));
      else if (this.view === 'week') this.setAnchor(D.addDays(a, 7 * dir));
      else this.setAnchor(D.addMonths(a, dir));
    },
    openDay(d) { this.anchor = d; this.view = 'day'; this.select(null); writeLocalView('day'); TB.repo.setSettings({ last_view: 'day' }); TB.bus.emit('view:changed'); },

    select(key) {
      if (this.selected === key) return;
      this.selected = key;
      TB.bus.emit('selection:changed', key);
    },
    selectedOcc() { return this.selected ? this.lastOccs.get(this.selected) || null : null; },

    // Dates shown by the current view.
    dates() {
      if (this.view === 'day') return [this.anchor];
      if (this.view === 'week') return D.weekDates(this.anchor, this.settings.week_start);
      return D.monthGrid(this.anchor, this.settings.week_start);
    },

    // Displayed occurrences for [a, b]: real blocks (minus tombstones) plus expanded recurring ones.
    occurrences(a, b) {
      const blocks = TB.repo.blocksInRange(a, b).map(TB.recurrence.fromBlock);
      const rules = TB.repo.rulesInRange(a, b);
      const virtual = TB.recurrence.expand(rules, TB.repo.overridesInRange(a, b), a, b, TB.repo.ruleCtx(rules.map((r) => r.id)));
      return blocks.concat(virtual, TB.repo.sessionsInRange(a, b));
    },
  };

  function readLocalView() { try { return localStorage.getItem('tb.view'); } catch (_) { return null; } }
  function writeLocalView(v) { try { localStorage.setItem('tb.view', v); } catch (_) { /* private mode */ } }

  function applyTheme(theme) {
    document.documentElement.dataset.theme = theme || 'dark';
    // The phone's status bar follows the theme's page color.
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.content = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim() || '#0b0e14';
  }

  TB.bus.on('data:changed', () => {
    const prev = state.settings;
    state.settings = TB.repo.getSettings();
    state.refreshCategories();
    if (JSON.stringify(prev) !== JSON.stringify(state.settings)) {
      applyTheme(state.settings.theme);
      D.setCalendar(state.settings.calendar);
      TB.bus.emit('settings:changed');
    }
  });

  state.applyTheme = applyTheme;
  TB.state = state;
})();
