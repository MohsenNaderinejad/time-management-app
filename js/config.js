// Public configuration. This repo is public: never put a secret, API key or token here.
// The OAuth Client ID is public by design (README → "Set up Drive sync").
(function () {
  'use strict';
  TB.config = Object.assign({
    GOOGLE_CLIENT_ID: '203109973022-hvtvua81532htn3nt6lkll2v14qpn8rd.apps.googleusercontent.com',
    APP_VERSION: '2.0.0',
    DRIVE_BASE: 'https://www.googleapis.com',
    SYNC_CHECK_MS: 20000, // while on screen, ask Drive this often whether another device changed the file
  }, window.TB_TEST_CONFIG); // e2e points DRIVE_BASE at a fake Drive
})();
