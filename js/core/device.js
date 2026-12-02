// Device facts for layout and labels. Phone = narrow, or a touch screen up to 900 px.
(function () {
  'use strict';
  const mq = (q) => window.matchMedia(q).matches;
  const ua = navigator.userAgent;
  const isIOS = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  TB.device = {
    isIOS,
    get isTouch() { return mq('(pointer: coarse)'); },
    get isPhone() { return mq('(max-width: 640px), (pointer: coarse) and (max-width: 900px)'); },
    get isStandalone() { return mq('(display-mode: standalone)') || navigator.standalone === true; },
    platform: isIOS ? 'ios' : /Android/.test(ua) ? 'android' : 'desktop',
    // Shown in conflict dialogs ("Drive: … (Laptop)"); editable in Settings.
    get label() {
      try { return localStorage.getItem('tb.device') || (this.isPhone ? 'Phone' : 'Laptop'); } catch (_) { return 'This device'; }
    },
    setLabel(v) { try { localStorage.setItem('tb.device', v); } catch (_) { /* private mode */ } },
  };
})();
