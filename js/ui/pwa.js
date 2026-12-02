// Installable app: registers sw.js, offers updates without reloading mid-edit, and the install hint.
(function () {
  'use strict';
  let deferred = null; // Android/desktop Chrome's beforeinstallprompt event
  const allowed = 'serviceWorker' in navigator && (location.protocol === 'https:' || ['localhost', '127.0.0.1'].includes(location.hostname));

  function offer(reg) {
    TB.toast.show({
      text: 'Update available', ms: 864e5,
      action: {
        label: 'Reload',
        run: async () => {
          try { await TB.storage.flush(); } catch (e) { console.warn('[TB.pwa] flush before update failed', e.name); }
          navigator.serviceWorker.addEventListener('controllerchange', () => location.reload());
          if (reg.waiting) reg.waiting.postMessage('skipWaiting');
        },
      },
    });
  }

  if (location.protocol !== 'file:') document.head.append(TB.dom.h('link', { rel: 'manifest', href: 'manifest.webmanifest' }));

  if (allowed) {
    window.addEventListener('load', async () => {
      try {
        const reg = await navigator.serviceWorker.register('./sw.js');
        if (reg.waiting && navigator.serviceWorker.controller) offer(reg);
        reg.addEventListener('updatefound', () => {
          const w = reg.installing;
          if (w) w.addEventListener('statechange', () => { if (w.state === 'installed' && navigator.serviceWorker.controller) offer(reg); });
        });
        // Installed apps stay open for days: look for a new version when they come back to the front.
        document.addEventListener('visibilitychange', () => { if (!document.hidden) reg.update().catch(() => {}); });
      } catch (e) { console.warn('[TB.pwa] service worker not registered', e.name); }
    });
  }

  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferred = e; });
  window.addEventListener('appinstalled', () => { deferred = null; });

  async function install() {
    if (deferred) {
      deferred.prompt();
      await deferred.userChoice;
      deferred = null;
      return;
    }
    await TB.dom.alert('Add Timebox to your Home Screen',
      'In Safari, tap Share, then "Add to Home Screen". Why: Safari can delete a website\'s stored data after about 7 days without a visit, but not an installed app\'s. Drive sync keeps your data safe either way; installing also protects changes made offline.');
  }

  TB.pwa = { install, get canInstall() { return !!deferred || (TB.device.isIOS && !TB.device.isStandalone); } };
})();
