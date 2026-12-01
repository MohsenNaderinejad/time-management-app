// Global namespace. Every file is a classic script (file:// blocks ES modules) and attaches to TB.
(function () {
  'use strict';
  window.TB = window.TB || {};
  TB.assert = function (cond, msg) {
    if (!cond) throw new Error('Assertion failed: ' + msg);
  };
})();
