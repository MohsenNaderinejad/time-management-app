// Phones: every <dialog class="dlg"> becomes a bottom sheet (same dialog, a class, a drag handle,
// swipe down on the handle/header to close). Called by TB.dom.modal().
(function () {
  'use strict';
  const CLOSE_PX = 80;

  function attach(dlg) {
    if (!TB.device.isPhone) return;
    dlg.classList.add('sheet');
    const handle = TB.dom.h('div', { class: 'sheet-handle', 'aria-hidden': 'true' });
    dlg.prepend(handle);
    const head = dlg.querySelector('.dlg-head');
    let y0 = null, dy = 0;
    function down(e) {
      if (e.target.closest('button, input, select, textarea')) return;
      y0 = e.clientY; dy = 0;
      dlg.style.transition = 'none';
      e.currentTarget.setPointerCapture(e.pointerId);
    }
    function move(e) {
      if (y0 == null) return;
      dy = Math.max(0, e.clientY - y0);
      dlg.style.transform = 'translateY(' + dy + 'px)';
    }
    function up() {
      if (y0 == null) return;
      y0 = null;
      dlg.style.transition = '';
      dlg.style.transform = '';
      if (dy > CLOSE_PX) dlg.close('');
    }
    for (const el of [handle, head]) {
      if (!el) continue;
      el.addEventListener('pointerdown', down);
      el.addEventListener('pointermove', move);
      el.addEventListener('pointerup', up);
      el.addEventListener('pointercancel', up);
    }
  }

  TB.sheet = { attach };
})();
