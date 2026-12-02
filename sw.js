// Offline support for the installed app.
// The page, scripts and styles are fetched network-first (falling back to the cache after 3 s or when offline),
// so updates show up on the next launch; icons and the sample clip are served from the cache.
// Bump VERSION when icons or media change.
const VERSION = 'v3';
const CACHE = `gratri-${VERSION}`;
const ASSETS = [
  './',
  'index.html',
  'css/app.css',
  'js/app.js',
  'js/ui.js',
  'js/db.js',
  'js/library.js',
  'js/tricks.js',
  'manifest.webmanifest',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/apple-touch-icon.png',
  'media/sample.mp4',
  'media/sample.webm',
];
const NETWORK_TIMEOUT = 3000;

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE)
      .then((c) => c.addAll(ASSETS.map((u) => new Request(u, { cache: 'reload' }))))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('gratri-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

async function networkFirst(req, key) {
  const cache = await caches.open(CACHE);
  const net = fetch(req, { cache: 'no-cache' }).then((res) => {
    if (res.ok) cache.put(key, res.clone());
    return res;
  });
  net.catch(() => {});
  try {
    const res = await Promise.race([net, new Promise((r) => setTimeout(r, NETWORK_TIMEOUT, null))]);
    if (res) return res;
  } catch (e) { /* offline: use the cache */ }
  return (await cache.match(key)) || net;
}

async function cacheFirst(req) {
  const hit = await caches.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok && res.type === 'basic') { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); }
  return res;
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  if (req.mode === 'navigate') { event.respondWith(networkFirst(req, 'index.html')); return; }
  if (/\.(?:js|css|html|webmanifest)$/.test(url.pathname)) { event.respondWith(networkFirst(req, req)); return; }
  event.respondWith(cacheFirst(req));
});
