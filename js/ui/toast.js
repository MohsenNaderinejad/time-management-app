// Toasts (Undo lives in undo.js).
(function () {
  'use strict';
  const { h } = TB.dom;
  let host = null;

  function show(opts) {
    if (typeof opts === 'string') opts = { text: opts };
    if (!host) host = document.getElementById('toasts');
    const el = h('div', { class: 'toast' + (opts.error ? ' is-error' : ''), role: 'status' },
      h('span', null, opts.text),
      opts.action ? h('button', { type: 'button', onclick: () => { close(); opts.action.run(); } }, opts.action.label) : null);
    let t = null;
    function close() { clearTimeout(t); el.remove(); }
    host.append(el);
    while (host.children.length > 3) host.firstChild.remove();
    t = setTimeout(close, opts.ms || (opts.action ? 8000 : 3500));
    return close;
  }

  TB.bus.on('toast', show);
  TB.toast = { show };
})();
