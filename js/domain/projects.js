// Projects (PROMPTv3 10.3): membership, progress, forecast, stalled. Pure.
(function () {
  'use strict';
  const D = TB.dates;

  const STATUSES = ['active', 'planned', 'on_hold', 'idea', 'done', 'dropped'];
  const LABEL = { active: 'Active', planned: 'Planned', on_hold: 'On hold', idea: 'Ideas', done: 'Done', dropped: 'Dropped' };
  const isOpen = (p) => p.status === 'planned' || p.status === 'active';
  const RESOLVED = ['submitted', 'done'];

  function slugify(title) {
    const s = String(title).toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
    return s.slice(0, 24).replace(/-+$/, '') || 'project';
  }

  // Membership: own project beats the task's, which beats the deadline's. taskProj / dlProj: Map id → project_id.
  function memberOf(o, taskProj, dlProj) {
    if (o.project_id != null) return o.project_id;
    const t = o.task_id != null ? taskProj.get(o.task_id) : null;
    if (t != null) return t;
    const d = o.deadline_id != null ? dlProj.get(o.deadline_id) : null;
    return d != null ? d : null;
  }

  // A task's done fraction: 1 when done, else its checklist share (items: { done, total } or undefined), else 0.
  const taskFrac = (t, items) => (t.status === 'done' ? 1 : items && items.total ? items.done / items.total : 0);

  // tasks: non-archived tasks of p; items: Map task_id → { done, total }; milestones: not cancelled; spent: S(p); effort: E.
  function progress(tasks, items, milestones, spent, effort) {
    const out = { task: null, milestone: null, effort: null };
    if (tasks.length) {
      const weighted = tasks.every((t) => t.estimate_min > 0);
      const w = (t) => (weighted ? t.estimate_min : 1);
      out.task = tasks.reduce((n, t) => n + w(t) * taskFrac(t, items.get(t.id)), 0) / tasks.reduce((n, t) => n + w(t), 0);
      out.taskText = tasks.filter((t) => t.status === 'done').length + '/' + tasks.length + ' tasks';
    }
    if (milestones.length) {
      out.milestone = milestones.filter((d) => RESOLVED.includes(d.status)).length / milestones.length;
      out.milestoneText = milestones.filter((d) => RESOLVED.includes(d.status)).length + '/' + milestones.length + ' milestones';
    }
    if (effort > 0) {
      out.effort = Math.min(1, spent / effort);
      out.effortText = D.fmtHours(spent) + ' of ' + D.fmtHours(effort);
    }
    out.shown = out.task != null ? 'task' : out.milestone != null ? 'milestone' : out.effort != null ? 'effort' : null;
    out.value = out.shown ? out[out.shown] : null;
    return out;
  }

  // R: what is left. With an effort estimate E: max(0, E − S); else the open tasks' estimates (default for none).
  function remaining(effort, spent, openTasks, defaultMin, items) {
    if (effort > 0) return Math.max(0, effort - spent);
    return openTasks.reduce((n, t) => n + (t.estimate_min || defaultMin) * (1 - taskFrac(t, items && items.get(t.id))), 0);
  }

  // Forecast at the recent pace: v = S₂₈ / 28 per day, ETA = today + ⌈R / v⌉, compared with the final date F.
  function forecast(R, s28, today, finalDate) {
    if (R <= 0) return { state: 'finished', text: 'Work done' };
    if (!(s28 > 0)) return { state: 'none', text: 'No recent work' };
    const days = Math.ceil(R / (s28 / 28));
    const eta = D.addDays(today, days);
    if (!finalDate) return { state: 'eta', eta, days, text: 'Done ~' + D.label(eta) + ' at your pace' };
    const late = D.diffDays(finalDate, eta);
    return late <= 0 ? { state: 'on_pace', eta, days, text: 'On pace' } : { state: 'behind', eta, days, late, text: 'Behind by ' + late + ' day' + (late === 1 ? '' : 's') };
  }

  // Stalled: active, no done work in the last `days` days, nothing planned in the next 7.
  function stalled(p, lastDone, nextPlanned, today, days) {
    if (p.status !== 'active') return false;
    const since = lastDone || (p.created_at ? p.created_at.slice(0, 10) : null); // a new project is not stalled yet
    const recent = since && D.diffDays(since, today) < days;
    const soon = nextPlanned && nextPlanned >= today && D.diffDays(today, nextPlanned) <= 7;
    return !recent && !soon;
  }

  // Board columns for a task: To do · Scheduled · Done.
  const column = (t) => (t.status === 'done' ? 'done' : t.status === 'scheduled' ? 'scheduled' : 'todo');

  // Template milestones are offsets in days from the final one; tasks name their milestone by index.
  const TEMPLATES = [
    { id: 'course', name: 'Course project', milestones: [{ title: 'Proposal', offset: -42 }, { title: 'Progress report', offset: -21 }, { title: 'Final report', offset: 0, final: true }, { title: 'Presentation', offset: 3 }],
      tasks: [{ title: 'Pick a topic and read around', estimate_min: 180, m: 0 }, { title: 'Write the proposal', estimate_min: 120, m: 0 }, { title: 'Build the first version', estimate_min: 600, m: 1 },
        { title: 'Write the progress report', estimate_min: 120, m: 1 }, { title: 'Finish and evaluate', estimate_min: 600, m: 2 }, { title: 'Write the final report', estimate_min: 360, m: 2 }, { title: 'Make the slides', estimate_min: 180, m: 3 }] },
    { id: 'contest', name: 'Contest prep', milestones: [{ title: 'Registration', offset: -30 }, { title: 'Practice round 1', offset: -21 }, { title: 'Practice round 2', offset: -7 }, { title: 'Contest day', offset: 0, final: true, kind: 'contest' }],
      tasks: [{ title: 'Register the team', estimate_min: 30, m: 0 }, { title: 'Review the library and templates', estimate_min: 240, m: 1 }, { title: 'Solve past problems', estimate_min: 600, m: 2 }, { title: 'Print the team notebook', estimate_min: 60, m: 3 }] },
    { id: 'paper', name: 'Paper submission', tz: 'Etc/GMT+12', milestones: [{ title: 'Abstract', offset: -7 }, { title: 'Paper', offset: 0, final: true }, { title: 'Camera-ready', offset: 30 }],
      tasks: [{ title: 'Write the abstract', estimate_min: 120, m: 0 }, { title: 'Run the experiments', estimate_min: 900, m: 1 }, { title: 'Write the paper', estimate_min: 900, m: 1 },
        { title: 'Address the reviews', estimate_min: 480, m: 2 }] },
  ];

  TB.projects = { STATUSES, LABEL, isOpen, slugify, memberOf, taskFrac, progress, remaining, forecast, stalled, column, TEMPLATES };
})();
