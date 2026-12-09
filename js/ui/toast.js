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
      (opts.actions || (opts.action ? [opts.action] : [])).map((a) => h('button', { type: 'button', onclick: () => { close(); a.run(); } }, a.label)));
    let t = null;
    function close() { clearTimeout(t); el.remove(); }
    host.append(el);
    while (host.children.length > 3) host.firstChild.remove();
    t = setTimeout(close, opts.ms || (opts.action || opts.actions ? 8000 : 3500));
    return close;
  }

  TB.bus.on('toast', show);
  TB.toast = { show };
})();
