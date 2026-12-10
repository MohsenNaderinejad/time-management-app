// DOM helpers: h() element builder (text is always escaped), qs, icons, modal dialogs.
// Focus trapping comes from native <dialog>.showModal(), which makes the rest of the page inert.
(function () {
  'use strict';

  function h(tag, attrs, ...children) {
    const el = document.createElement(tag);
    if (attrs) {
      for (const k in attrs) {
        const v = attrs[k];
        if (v == null || v === false) continue;
        if (k === 'class') el.className = v;
        else if (k === 'style' && typeof v === 'object') {
          for (const p in v) {
            if (p.startsWith('--')) el.style.setProperty(p, v[p]);
            else el.style[p] = v[p];
          }
        } else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
        else if (v === true) el.setAttribute(k, '');
        else if (k === 'value' || k === 'checked' || k === 'selected') el[k] = v;
        else el.setAttribute(k, v);
      }
    }
    append(el, children);
    return el;
  }
  function append(el, children) {
    for (const c of children) {
      if (c == null || c === false) continue;
      if (Array.isArray(c)) append(el, c);
      else el.append(c instanceof Node ? c : document.createTextNode(String(c)));
    }
  }
  const qs = (sel, root) => (root || document).querySelector(sel);
  const qsa = (sel, root) => [...(root || document).querySelectorAll(sel)];
  const escape = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  // 24x24 stroke icons (Lucide-style geometry), drawn with currentColor.
  const ICONS = {
    left: '<path d="m15 18-6-6 6-6"/>',
    flag: '<path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z"/><path d="M4 22v-7"/>',
    right: '<path d="m9 18 6-6-6-6"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    x: '<path d="M18 6 6 18M6 6l12 12"/>',
    check: '<path d="M20 6 9 17l-5-5"/>',
    inbox: '<path d="M22 12h-6l-2 3h-4l-2-3H2"/><path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"/>',
    settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>',
    chart: '<path d="M3 3v18h18"/><path d="M7 16V9M12 16V5M17 16v-4"/>',
    help: '<circle cx="12" cy="12" r="10"/><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3"/><path d="M12 17h.01"/>',
    repeat: '<path d="m17 2 4 4-4 4"/><path d="M3 11v-1a4 4 0 0 1 4-4h14"/><path d="m7 22-4-4 4-4"/><path d="M21 13v1a4 4 0 0 1-4 4H3"/>',
    trash: '<path d="M3 6h18M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>',
    timer: '<path d="M10 2h4M12 14l3-3"/><circle cx="12" cy="14" r="8"/>',
    zap: '<path d="M13 2 3 14h9l-1 8 10-12h-9l1-8z"/>',
    tag: '<path d="M12 2H2v10l9.29 9.29a1 1 0 0 0 1.41 0l8.6-8.6a1 1 0 0 0 0-1.41z"/><circle cx="7" cy="7" r="1.5"/>',
    archive: '<rect x="2" y="3" width="20" height="5" rx="1"/><path d="M4 8v11a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8M10 12h4"/>',
    unarchive: '<rect x="2" y="3" width="20" height="5" rx="1"/><path d="M4 8v11a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8"/><path d="m9 15 3-3 3 3M12 12v6"/>',
    up: '<path d="m18 15-6-6-6 6"/>',
    down: '<path d="m6 9 6 6 6-6"/>',
    calendar: '<rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/>',
    pause: '<rect x="6" y="4" width="4" height="16" rx="1"/><rect x="14" y="4" width="4" height="16" rx="1"/>',
    play: '<path d="m6 3 14 9-14 9V3z"/>',
    stop: '<rect x="5" y="5" width="14" height="14" rx="2"/>',
    file: '<path d="M14.5 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7.5L14.5 2z"/><path d="M14 2v6h6"/>',
    folder: '<path d="M4 20h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.93a2 2 0 0 1-1.66-.9l-.82-1.2A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13c0 1.1.9 2 2 2z"/>',
    upload: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M17 8l-5-5-5 5M12 3v12"/>',
    download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3"/>',
    link: '<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>',
    edit: '<path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4z"/>',
    copy: '<rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',
    history: '<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l4 2"/>',
    school: '<path d="M22 10 12 5 2 10l10 5 10-5z"/><path d="M6 12v5c3 2 9 2 12 0v-5"/><path d="M22 10v6"/>',
    lock: '<rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
    unlock: '<rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 7.5-2"/>',
    swap: '<path d="m16 3 4 4-4 4"/><path d="M20 7H4"/><path d="m8 21-4-4 4-4"/><path d="M4 17h16"/>',
    more: '<circle cx="5" cy="12" r="1.25"/><circle cx="12" cy="12" r="1.25"/><circle cx="19" cy="12" r="1.25"/>',
  };
  function icon(name, size) {
    const s = size || 16;
    const span = document.createElement('span');
    span.innerHTML = '<svg xmlns="http://www.w3.org/2000/svg" width="' + s + '" height="' + s + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">' + ICONS[name] + '</svg>';
    return span.firstChild;
  }

  // Modal dialog shell. Resolves with the dialog's returnValue when it closes.
  // build(dlg) fills the dialog; buttons call dlg.close(value).
  function modal(opts) {
    const prevFocus = document.activeElement;
    const dlg = h('dialog', { class: 'dlg' + (opts.wide ? ' wide' : ''), 'aria-labelledby': 'dlg-title-' + (++modal.n) });
    dlg.append(
      h('div', { class: 'dlg-head' },
        h('h2', { id: 'dlg-title-' + modal.n }, opts.title),
        opts.headExtra || null,
        h('button', { class: 'btn btn-ghost btn-icon btn-sm', type: 'button', 'aria-label': 'Close', onclick: () => dlg.close('') }, icon('x'))),
    );
    document.body.append(dlg);
    if (TB.sheet) TB.sheet.attach(dlg); // bottom sheet on phones
    if (opts.build) opts.build(dlg);
    return new Promise((resolve) => {
      dlg.addEventListener('close', () => {
        const v = dlg.returnValue;
        dlg.remove();
        if (prevFocus && prevFocus.isConnected && prevFocus.focus) prevFocus.focus();
        resolve(v);
      });
      dlg.showModal();
      const first = dlg.querySelector('[autofocus]');
      if (first) first.focus();
    });
  }
  modal.n = 0;

  // Choice dialog: buttons = [{ label, value, kind: 'primary'|'danger'|undefined }]
  function choose(opts) {
    return modal({
      title: opts.title,
      build(dlg) {
        dlg.append(
          h('div', { class: 'dlg-body' }, typeof opts.text === 'string' ? h('p', { class: 'dlg-text' }, opts.text) : opts.text),
          h('div', { class: 'dlg-foot' }, h('span', { class: 'spacer' }),
            opts.buttons.map((b, i) => h('button', {
              type: 'button',
              class: 'btn' + (b.kind ? ' btn-' + b.kind : ''),
              autofocus: i === opts.buttons.length - 1,
              onclick: () => dlg.close(b.value),
            }, b.label))),
        );
      },
    });
  }
  const confirm = (title, text, okLabel, kind) =>
    choose({ title, text, buttons: [{ label: 'Cancel', value: '' }, { label: okLabel || 'OK', value: 'ok', kind: kind || 'primary' }] })
      .then((v) => v === 'ok');
  const alert = (title, text) => choose({ title, text, buttons: [{ label: 'OK', value: 'ok', kind: 'primary' }] });

  // Section list + one pane (redesign 2026-12): Settings, Semester, Projects. Desktop shows both side by side; a phone shows
  // the list first and the pane with Back. Editors open inside the pane (edit()), never as a second dialog.
  // opts: { label, items: (id) => [{ id, label, meta?, tone? } | { heading }], render(id) → nodes, panes?: { id: node } (kept mounted),
  //         navHead?: (id) => nodes, start?: id }
  function split(opts) {
    const nav = h('nav', { class: 'split-nav', 'aria-label': opts.label });
    const pane = h('div', { class: 'split-pane', tabindex: '-1' });
    const root = h('div', { class: 'split', 'data-view': TB.device.isPhone && opts.start == null ? 'list' : 'pane' }, nav, pane);
    const api = { root, pane, id: null, editing: false };
    const back = () => h('button', { type: 'button', class: 'btn btn-ghost btn-sm split-back', onclick: () => { root.dataset.view = 'list'; const b = nav.querySelector('[aria-current]'); if (b) b.focus(); } }, icon('left', 16), opts.label);
    // items(id) and navHead(id) get the shown id, so the list can change with it (Semester: terms, then one term's sections).
    const ids = (id) => opts.items(id).filter((it) => it.id != null).map((it) => it.id);
    function drawNav() {
      nav.replaceChildren(...[].concat(opts.navHead ? opts.navHead(api.id) : []), h('ul', { class: 'split-list' }, opts.items(api.id).map((it) => it.heading != null
        ? h('li', { class: 'split-heading' }, it.heading)
        : h('li', null, h('button', { type: 'button', class: 'split-item', 'data-section': String(it.id), 'data-tone': it.tone || null, 'aria-current': it.id === api.id ? 'true' : null, onclick: () => api.show(it.id) },
          h('span', { class: 'split-label' }, it.label), it.meta != null ? h('span', { class: 'split-meta num' }, it.meta) : null, icon('right', 14))))));
    }
    if (opts.panes) pane.append(back(), ...Object.entries(opts.panes).map(([k, el]) => { el.dataset.pane = k; el.hidden = true; return el; }));
    function drawPane() {
      if (api.editing) return; // never redraw an open editor under the user
      if (opts.panes) { for (const el of pane.querySelectorAll(':scope > [data-pane]')) el.hidden = el.dataset.pane !== String(api.id); return; }
      pane.replaceChildren(back(), h('div', { class: 'split-page' }, ...[].concat(opts.render(api.id)).flat(Infinity).filter(Boolean)));
    }
    api.show = (id, keepScroll) => {
      api.id = id; api.editing = false; root.dataset.view = 'pane';
      drawNav(); drawPane();
      if (!keepScroll) pane.scrollTop = 0;
    };
    api.refresh = () => { const all = ids(api.id); if (!all.includes(api.id)) api.id = all[0] != null ? all[0] : null; drawNav(); drawPane(); };
    // A form inside the pane: Back/Cancel return to the section, Save runs save() (throw to show an error). → Promise<'ok'|''>
    api.edit = (o) => new Promise((resolve) => {
      const err = h('p', { class: 'field-error', role: 'alert' });
      const done = (v) => { api.editing = false; drawNav(); drawPane(); resolve(v); };
      const form = h('form', { class: 'split-form', id: o.formId || null, novalidate: true },
        h('div', { class: 'split-form-head' }, h('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: () => done('') }, icon('left', 16), 'Back'), h('h3', null, o.title)),
        h('div', { class: 'split-form-body' }, ...[].concat(o.body).filter(Boolean)), err,
        h('div', { class: 'split-form-foot' }, h('button', { type: 'button', class: 'btn', onclick: () => done('') }, 'Cancel'),
          h('button', { type: 'submit', class: 'btn btn-primary', id: o.saveId || null }, o.saveLabel || 'Save')));
      form.addEventListener('submit', (e) => { e.preventDefault(); try { o.save(); done('ok'); } catch (ex) { err.textContent = ex.message; } });
      form.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); done(''); } });
      api.editing = true; root.dataset.view = 'pane';
      pane.replaceChildren(form); pane.scrollTop = 0;
      const f = form.querySelector('.split-form-body input, .split-form-body select, .split-form-body textarea');
      if (f && !TB.device.isPhone) f.focus();
    });
    api.show(opts.start != null ? opts.start : ids(null)[0]);
    if (TB.device.isPhone && opts.start == null) root.dataset.view = 'list';
    return api;
  }

  // Progressive disclosure for forms: the rarely used fields, folded. Opens by itself when one of them is in use.
  function more(label, open, ...kids) {
    return h('details', { class: 'more-opts', open: !!open }, h('summary', null, icon('right', 14), h('span', null, label)),
      h('div', { class: 'more-opts-body' }, ...kids.flat().filter(Boolean)));
  }

  // <details class="dmenu"> menus: close on a click outside, after picking a button inside, and on Escape.
  document.addEventListener('click', (e) => {
    for (const m of document.querySelectorAll('details.dmenu[open]')) {
      if (!m.contains(e.target) || (e.target.closest('.menu-pop button') && m.contains(e.target))) m.removeAttribute('open');
    }
  });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    const m = document.activeElement && document.activeElement.closest && document.activeElement.closest('details.dmenu[open]');
    if (m) { m.removeAttribute('open'); m.querySelector('summary').focus(); e.stopPropagation(); }
  }, true);

  TB.dom = { h, qs, qsa, escape, icon, modal, choose, confirm, alert, split, more };
})();
