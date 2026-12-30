/* Offline copy. Optional: opened from disk, embedded, or in a browser without workers, the app runs exactly as before. */
(function () {
  if (!('serviceWorker' in navigator) || !window.isSecureContext) return;
  if (!/^https?:$/.test(location.protocol) || window.parent !== window) return;
  window.addEventListener('load', function () {
    navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).catch(function () {});
  });
})();
