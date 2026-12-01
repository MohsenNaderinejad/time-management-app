// Category manager: add, rename, recolor, reorder, archive, delete (with reassign).
(function () {
  'use strict';
  const { h, icon, modal } = TB.dom;
  const R = TB.repo;
  const st = TB.state;
  const PALETTE = ['#e5484d', '#3b82f6', '#0d9488', '#8b5cf6', '#22a046', '#d97706', '#e0478a', '#64748b'];

  function tryDo(fn, errEl) {
    try { fn(); if (errEl) errEl.textContent = ''; return true; } catch (e) {
      const msg = /UNIQUE/.test(e.message) ? 'A category with that name already exists.' : e.message;
      if (errEl) errEl.textContent = msg; else TB.app.fail(new Error(msg));
      return false;
    }
  }

  function row(c, i, n, refresh, err) {
    const name = h('input', { class: 'input', value: c.name, 'aria-label': 'Name of ' + c.name, maxlength: '60' });
    const commitName = () => {
      const v = name.value.trim();
      if (!v) { name.value = c.name; return; }
      if (v !== c.name && !tryDo(() => R.updateCategory(c.id, { name: v }), err)) name.value = c.name;
    };
    name.addEventListener('change', commitName);
    name.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); name.blur(); } });
    const color = h('input', { class: 'input', type: 'color', value: c.color, 'aria-label': 'Color of ' + c.name });
    color.addEventListener('change', () => { tryDo(() => R.updateCategory(c.id, { color: color.value }), err); refresh(); });

    return h('li', { class: 'cat-row' + (c.archived ? ' is-archived' : ''), style: { '--cat': c.color } },
      h('div', { class: 'reorder' },
        h('button', { type: 'button', class: 'btn btn-ghost btn-sm', 'aria-label': 'Move ' + c.name + ' up', disabled: i === 0, onclick: () => { R.moveCategory(c.id, -1); refresh(); } }, icon('up', 12)),
        h('button', { type: 'button', class: 'btn btn-ghost btn-sm', 'aria-label': 'Move ' + c.name + ' down', disabled: i === n - 1, onclick: () => { R.moveCategory(c.id, 1); refresh(); } }, icon('down', 12))),
      color,
      name,
      h('div', { class: 'cat-preview', title: 'How blocks look in light and dark theme' },
        h('span', { class: 'on-light' }), h('span', { class: 'on-dark' }),
        h('code', { class: 'faint', style: { fontSize: '12px' } }, '#' + c.slug)),
      h('div', { class: 'btns' },
        h('button', {
          type: 'button', class: 'btn btn-ghost btn-icon btn-sm', 'aria-label': (c.archived ? 'Unarchive ' : 'Archive ') + c.name,
          title: c.archived ? 'Unarchive' : 'Archive (hidden in pickers, history kept)',
          onclick: () => { R.updateCategory(c.id, { archived: c.archived ? 0 : 1 }); refresh(); },
        }, icon(c.archived ? 'unarchive' : 'archive')),
        h('button', { type: 'button', class: 'btn btn-ghost btn-icon btn-sm btn-danger', 'aria-label': 'Delete ' + c.name, title: 'Delete', onclick: () => del(c).then(refresh) }, icon('trash'))));
  }

  async function del(c) {
    const used = R.categoryUsage(c.id);
    let target = '';
    const others = st.categories.filter((x) => x.id !== c.id && !x.archived);
    const sel = h('select', { class: 'select', id: 'cat-reassign' },
      h('option', { value: '' }, 'No category'),
      others.map((x) => h('option', { value: String(x.id) }, x.name)));
    const v = await modal({
      title: 'Delete "' + c.name + '"?',
      build(dlg) {
        dlg.append(
          h('div', { class: 'dlg-body stack' },
            h('p', { class: 'dlg-text' }, used
              ? used + ' block(s), task(s) or recurring rule(s) use this category. Move them to:'
              : 'No blocks or tasks use this category.'),
            used ? h('div', { class: 'field' }, h('label', { for: 'cat-reassign' }, 'Reassign to'), sel) : null),
          h('div', { class: 'dlg-foot' }, h('span', { class: 'spacer' }),
            h('button', { type: 'button', class: 'btn', onclick: () => dlg.close('') }, 'Cancel'),
            h('button', { type: 'button', class: 'btn btn-danger', autofocus: true, onclick: () => { target = sel.value; dlg.close('ok'); } }, 'Delete')));
      },
    });
    if (v !== 'ok') return;
    tryDo(() => R.deleteCategory(c.id, target ? +target : null));
  }

  function open() {
    return modal({
      title: 'Categories',
      wide: true,
      build(dlg) {
        const list = h('ul', { class: 'cat-list' });
        const err = h('p', { class: 'field-error', role: 'alert' });
        const refresh = () => {
          const cats = R.listCategories();
          list.replaceChildren(...cats.map((c, i) => row(c, i, cats.length, refresh, err)));
        };
        const newName = h('input', { class: 'input', id: 'cat-new-name', placeholder: 'New category', maxlength: '60' });
        const newColor = h('input', { class: 'input', type: 'color', 'aria-label': 'New category color', value: PALETTE[R.listCategories().length % PALETTE.length] });
        const add = h('form', { class: 'row', style: { marginTop: '12px' } },
          h('div', { class: 'field', style: { flex: '0 0 44px' } }, newColor),
          h('div', { class: 'field' }, h('label', { class: 'sr-only', for: 'cat-new-name' }, 'New category name'), newName),
          h('button', { type: 'submit', class: 'btn btn-primary' }, icon('plus'), 'Add'));
        add.addEventListener('submit', (e) => {
          e.preventDefault();
          const v = newName.value.trim();
          if (!v) { newName.focus(); return; }
          if (tryDo(() => R.createCategory({ name: v, color: newColor.value }), err)) {
            newName.value = '';
            newColor.value = PALETTE[R.listCategories().length % PALETTE.length];
            refresh();
          }
        });
        refresh();
        dlg.append(h('div', { class: 'dlg-body' },
          h('p', { class: 'field-hint', style: { marginBottom: '12px' } }, 'Use the #slug in quick-add (a unique prefix of the slug or name also works). Archived categories are hidden in pickers but keep their history.'),
          list, add, err),
        h('div', { class: 'dlg-foot' }, h('span', { class: 'spacer' }), h('button', { type: 'button', class: 'btn btn-primary', onclick: () => dlg.close('') }, 'Done')));
      },
    });
  }

  TB.bus.on('app:mounted', () => {
    const b = document.getElementById('btn-categories');
    if (b) { b.append(icon('tag')); b.addEventListener('click', open); }
  });

  TB.categories = { open };
})();
