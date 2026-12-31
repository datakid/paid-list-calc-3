(function () {
  try {
    var stored = localStorage.getItem('lx_theme_mode');
    var mode = stored === 'light' || stored === 'dark' ? stored : 'system';
    var eff = mode === 'system' ? (window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark') : mode;
    document.documentElement.setAttribute('data-theme', eff);
    document.documentElement.setAttribute('data-theme-mode', mode);
  } catch (e) {
    document.documentElement.setAttribute('data-theme', 'dark');
    document.documentElement.setAttribute('data-theme-mode', 'system');
  }
})();

if (location.protocol.startsWith('http')) document.head.appendChild(Object.assign(document.createElement('link'), { rel: 'preload', href: 'fonts/atkinson-next.woff2', as: 'font', type: 'font/woff2', crossOrigin: 'anonymous' }));
