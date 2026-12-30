/* Network first, saved copy when the network fails or stalls. New files are picked up on the next online load. */
const PREFIX = 'lx-shell-';
const CACHE = `${PREFIX}1`;
const WAIT = 4000;
const SHELL = [
  './', 'css/app.css', 'fonts/atkinson-next.woff2', 'images/lx-icon.jpg',
  'js/theme-boot.js', 'js/data.js', 'js/engine.js', 'js/store.js', 'js/ui.js',
  'js/palette.js', 'js/app.js', 'js/manage.js', 'js/selftest.js', 'js/offline.js'
].map(p => new URL(p, self.registration.scope).href);
const HOME = SHELL[0];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE)
    .then(c => c.addAll(SHELL.map(u => new Request(u, { cache: 'reload' }))))
    .then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k.startsWith(PREFIX) && k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

// Maps a request to its saved file. Anything else, including data/drugs.json, goes straight to the network
// so refreshing the catalog never reports an old copy as new.
const keyFor = (req) => {
  if (req.method !== 'GET') return null;
  const url = new URL(req.url);
  const plain = url.origin + url.pathname;
  if (req.mode === 'navigate') return plain === HOME || plain === `${HOME}index.html` ? HOME : null;
  return SHELL.includes(plain) ? plain : null;
};

self.addEventListener('fetch', (e) => {
  const key = keyFor(e.request);
  if (!key) return;
  const saved = caches.open(CACHE).then(c => c.match(key)).catch(() => undefined);
  const live = (e.request.mode === 'navigate' ? fetch(e.request) : fetch(e.request, { cache: 'no-cache' })).then(res => {
    if (res.ok && res.type === 'basic' && !res.redirected) {
      const copy = res.clone();
      e.waitUntil(caches.open(CACHE).then(c => c.put(key, copy)).catch(() => {}));
    }
    return res;
  });
  const stalled = new Promise(done => setTimeout(done, WAIT)).then(() => saved).then(hit => hit || live);
  e.respondWith(Promise.race([
    live.then(res => res.status >= 500 ? saved.then(hit => hit || res) : res, err => saved.then(hit => { if (hit) return hit; throw err; })),
    stalled
  ]));
  e.waitUntil(live.catch(() => {}));
});
