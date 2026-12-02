/* Stormcaller service worker: precache everything for offline play. Bump VERSION on each release. */
const VERSION = 'stormcaller-v1';
const ASSETS = ['./', 'index.html', 'manifest.webmanifest', 'js/main.js', 'js/shaders.js', 'js/bolt.js', 'js/audio.js',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/icon-maskable-512.png', 'icons/apple-touch-icon.png'];
self.addEventListener('install', (e) => { e.waitUntil(caches.open(VERSION).then((c) => c.addAll(ASSETS)).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith('stormcaller-') && k !== VERSION).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const req = e.request; if (req.method !== 'GET') return;
  e.respondWith(caches.match(req, { ignoreSearch: true }).then((hit) => hit || fetch(req).then((res) => {
    if (res.ok && new URL(req.url).origin === self.location.origin) { const cp = res.clone(); caches.open(VERSION).then((c) => c.put(req, cp)); }
    return res;
  }).catch(() => (req.mode === 'navigate' ? caches.match('index.html') : Response.error()))));
});
