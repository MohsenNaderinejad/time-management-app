// Service worker: the app shell works offline. Cache-first for the app's own files; anything else
// (Google sign-in, the Drive API) goes straight to the network and is never cached.
// FILES and BUILD are written by `python3 tools/stamp-sw.py`: run it after changing any shipped file,
// or installed apps keep the old code (the e2e suite fails until you do).
const VERSION = '2.0.0'; // = TB.config.APP_VERSION
const BUILD = '58dd95e77fa1';
const CACHE = 'timebox-' + VERSION + '-' + BUILD;
const FILES = [
  // <files>
  './',
  './index.html',
  './manifest.webmanifest',
  './assets/favicon.svg',
  './assets/icons/apple-touch-icon.png',
  './css/tokens.css',
  './css/base.css',
  './css/layout.css',
  './css/components.css',
  './css/calendar.css',
  './css/mobile.css',
  './vendor/sql-wasm.js',
  './vendor/sql-wasm.wasm.b64.js',
  './js/core/ns.js',
  './js/config.js',
  './js/core/bus.js',
  './js/core/dates.js',
  './js/core/tz.js',
  './js/core/jalali.js',
  './js/core/dom.js',
  './js/core/device.js',
  './js/db/sqlite.js',
  './js/db/schema.js',
  './js/db/repo.js',
  './js/db/cache.js',
  './js/db/adapter-fsaccess.js',
  './js/db/adapter-local.js',
  './js/db/adapter-gdrive.js',
  './js/db/storage.js',
  './js/domain/rrule.js',
  './js/domain/nlrepeat.js',
  './js/domain/recurrence.js',
  './js/domain/deadlines.js',
  './js/domain/ics.js',
  './js/domain/academic.js',
  './js/domain/swap.js',
  './js/domain/projects.js',
  './js/domain/layout.js',
  './js/domain/quickadd.js',
  './js/domain/stats.js',
  './js/domain/changelog.js',
  './js/ui/state.js',
  './js/ui/toast.js',
  './js/ui/undo.js',
  './js/ui/sync-pill.js',
  './js/ui/sheet.js',
  './js/ui/onboarding.js',
  './js/ui/grid.js',
  './js/ui/drag.js',
  './js/ui/touch.js',
  './js/ui/repeat-dialog.js',
  './js/ui/series.js',
  './js/ui/block-dialog.js',
  './js/ui/categories.js',
  './js/ui/deadlines.js',
  './js/ui/semester.js',
  './js/ui/semester-view.js',
  './js/ui/swap.js',
  './js/ui/projects.js',
  './js/ui/countdown.js',
  './js/ui/inbox.js',
  './js/ui/month.js',
  './js/ui/settings.js',
  './js/ui/shortcuts.js',
  './js/ui/quickadd-bar.js',
  './js/ui/stats-view.js',
  './js/ui/focus.js',
  './js/ui/history.js',
  './js/ui/nav.js',
  './js/ui/pwa.js',
  './js/app.js',
  './assets/fonts/fraunces-latin-wght-normal.woff2',
  './assets/fonts/inter-latin-wght-normal.woff2',
  './assets/fonts/vazirmatn-arabic-wght-normal.woff2',
  './assets/icons/icon-192.png',
  './assets/icons/icon-512.png',
  './assets/icons/icon-maskable-512.png',
  './assets/logo.svg',
  // </files>
];

self.addEventListener('install', (e) => {
  // cache: 'reload' skips the HTTP cache, so a new version never precaches a stale file.
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })))));
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k.startsWith('timebox-') && k !== CACHE) await caches.delete(k);
    await self.clients.claim();
  })());
});

// No automatic skipWaiting: the page asks for it after saving (see js/ui/pwa.js).
self.addEventListener('message', (e) => { if (e.data === 'skipWaiting') self.skipWaiting(); });

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE); // this version's cache only: never mix old and new files
    const nav = req.mode === 'navigate';
    const hit = await cache.match(req, { ignoreSearch: nav });
    if (hit) return hit;
    try {
      return await fetch(req);
    } catch (err) {
      const shell = nav && await cache.match('./index.html');
      if (shell) return shell;
      throw err;
    }
  })());
});
