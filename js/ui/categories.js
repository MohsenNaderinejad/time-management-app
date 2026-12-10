// Category manager: add, rename, recolor, reorder, archive, delete (with reassign).
(function () {
  'use strict';
  const { h, icon, modal } = TB.dom;
  const R = TB.repo;
  const st = TB.state;
  // Twelve colors that read well as block tints on every theme.
  const PALETTE = [['#e5484d', 'Red'], ['#f76b15', 'Orange'], ['#d97706', 'Amber'], ['#a16207', 'Brown'], ['#22a046', 'Green'], ['#0d9488', 'Teal'],
    ['#0ea5e9', 'Sky'], ['#3b82f6', 'Blue'], ['#6366f1', 'Indigo'], ['#8b5cf6', 'Violet'], ['#e0478a', 'Pink'], ['#64748b', 'Slate']];
  const nextColor = () => PALETTE[R.listCategories().length % PALETTE.length][0];

  function tryDo(fn, errEl) {
    try { fn(); if (errEl) errEl.textContent = ''; return true; } catch (e) {
      const msg = /UNIQUE/.test(e.message) ? 'That name is taken. Pick another one.' : e.message;
      if (errEl) errEl.textContent = msg; else TB.app.fail(new Error(msg));
      return false;
    }
  }

  // A swatch button that opens the palette (plus "Custom…", the native color input).
  function colorPicker(value, label, onPick) {
    const menu = h('details', { class: 'dmenu cat-color' });
    const custom = h('input', { type: 'color', value, class: 'cat-custom', 'aria-label': 'Custom color for ' + label });
    const pick = (v) => { menu.open = false; onPick(v); };
    custom.addEventListener('change', () => pick(custom.value));
    menu.append(
      h('summary', { class: 'cat-swatch', style: { '--cat': value }, 'aria-label': 'Color of ' + label, title: 'Change color' }),
      h('div', { class: 'menu-pop cat-palette', role: 'group', 'aria-label': 'Colors' },
        PALETTE.map(([hex, name]) => h('button', { type: 'button', class: 'cat-chip' + (hex === value ? ' is-on' : ''), style: { '--cat': hex }, 'aria-label': name, title: name, onclick: () => pick(hex) })),
        h('label', { class: 'cat-chip cat-chip-custom', title: 'Custom' }, custom, icon('plus', 14))));
    return menu;
  }

  function row(c, i, n, refresh, err) {
    const name = h('input', { class: 'input cat-name', value: c.name, 'aria-label': 'Name of ' + c.name, maxlength: '60', autocomplete: 'off' });
    const commitName = () => {
      const v = name.value.trim();
      if (!v) { name.value = c.name; return; }
      if (v !== c.name && !tryDo(() => R.updateCategory(c.id, { name: v }), err)) name.value = c.name;
    };
    name.addEventListener('change', commitName);
    name.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); name.blur(); } });
    const used = R.categoryUsage(c.id);
    const item = (label, ic, run, extra) => h('button', Object.assign({ type: 'button', class: 'btn btn-sm btn-ghost', role: 'menuitem', onclick: run }, extra), icon(ic, 14), label);
    return h('li', { class: 'cat-row' + (c.archived ? ' is-archived' : ''), style: { '--cat': c.color } },
      colorPicker(c.color, c.name, (v) => { tryDo(() => R.updateCategory(c.id, { color: v }), err); refresh(); }),
      h('div', { class: 'cat-main' }, name,
        h('span', { class: 'cat-sub num', title: 'Type #' + c.slug + ' in quick add' }, '#' + c.slug + ' · ' + (used === 1 ? '1 item' : used + ' items'))),
      h('details', { class: 'dmenu' },
        h('summary', { class: 'btn btn-ghost btn-sm btn-icon', 'aria-label': 'Actions for ' + c.name, title: 'More' }, icon('more', 16)),
        h('div', { class: 'menu-pop', role: 'menu' },
          i > 0 ? item('Move up', 'up', () => { R.moveCategory(c.id, -1); refresh(); }) : null,
          i < n - 1 ? item('Move down', 'down', () => { R.moveCategory(c.id, 1); refresh(); }) : null,
          item(c.archived ? 'Unarchive' : 'Archive', c.archived ? 'unarchive' : 'archive', () => { R.updateCategory(c.id, { archived: c.archived ? 0 : 1 }); refresh(); },
            { title: c.archived ? null : 'Hidden in pickers; history kept' }),
          h('hr'),
          item('Delete…', 'trash', () => del(c).then(refresh), { class: 'btn btn-sm btn-ghost is-danger' }))));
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
            h('p', { class: 'dlg-text' }, used ? (used === 1 ? '1 item uses' : used + ' items use') + ' this category.' : 'Nothing uses this category.'),
            used ? h('div', { class: 'field' }, h('label', { for: 'cat-reassign' }, 'Move them to'), sel) : null),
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
      build(dlg) {
        const list = h('ul', { class: 'cat-list' });
        const archived = h('ul', { class: 'cat-list' });
        const archBox = h('div');
        const err = h('p', { class: 'field-error', role: 'alert' });
        const refresh = () => {
          const cats = R.listCategories();
          const live = cats.filter((c) => !c.archived), old = cats.filter((c) => c.archived);
          list.replaceChildren(...live.map((c, i) => row(c, i, live.length, refresh, err)));
          archived.replaceChildren(...old.map((c, i) => row(c, i, old.length, refresh, err)));
          archBox.replaceChildren(old.length ? TB.dom.more('Archived (' + old.length + ')', false, archived) : '');
        };
        let newColor = nextColor();
        const newName = h('input', { class: 'input', id: 'cat-new-name', placeholder: 'New category…', maxlength: '60', autocomplete: 'off' });
        const swatchBox = h('div');
        const drawSwatch = () => swatchBox.replaceChildren(colorPicker(newColor, 'the new category', (v) => { newColor = v; drawSwatch(); }));
        drawSwatch();
        const add = h('form', { class: 'cat-add' }, swatchBox,
          h('label', { class: 'sr-only', for: 'cat-new-name' }, 'New category name'), newName,
          h('button', { type: 'submit', class: 'btn' }, icon('plus'), 'Add'));
        add.addEventListener('submit', (e) => {
          e.preventDefault();
          const v = newName.value.trim();
          if (!v) { newName.focus(); return; }
          if (tryDo(() => R.createCategory({ name: v, color: newColor }), err)) {
            newName.value = ''; newColor = nextColor(); drawSwatch(); refresh();
          }
        });
        refresh();
        dlg.append(h('div', { class: 'dlg-body stack' }, list, add, err, archBox),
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
