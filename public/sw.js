// The page must open without signal: the network always comes first, the saved copy is only a fallback.
const SHELL = 'shell-1', DATA = 'data-1', TILES = 'tiles-1', MAX_TILES = 1500;
const FILES = ['/', '/app.css', '/geo.js', '/icons.svg', '/icon.svg', '/manifest.webmanifest',
  ...['i18n', 'hu', 'core', 'style', 'card', 'map', 'track', 'outbox', 'views', 'dialogs', 'main'].map((f) => `/js/${f}.js`),
  '/vendor/maplibre/maplibre-gl.mjs', '/vendor/maplibre/maplibre-gl-shared.mjs', '/vendor/maplibre/maplibre-gl-worker.mjs', '/vendor/maplibre/maplibre-gl.css', '/vendor/qrcode.js',
  '/vendor/fonts/inter-latin-wght-normal.woff2', '/vendor/fonts/inter-latin-ext-wght-normal.woff2'];
const TILE = /^https:\/\/(tiles\.openfreemap\.org\/.+\.(pbf|png)|server\.arcgisonline\.com\/)/;

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(SHELL).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => ![SHELL, DATA, TILES].includes(k)).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

async function fresh(req, name, key = req, wait = 6000) {
  const cache = await caches.open(name);
  try {
    const r = await fetch(req, { signal: AbortSignal.timeout(wait) });
    if (r.ok) cache.put(key, r.clone());
    return r;
  } catch (err) {
    const hit = await cache.match(key);
    if (hit) return hit;
    throw err;
  }
}
// Map pieces that were viewed, or fetched when a search was started, stay available offline.
async function tile(req) {
  const cache = await caches.open(TILES), hit = await cache.match(req);
  if (hit) return hit;
  const r = await fetch(req);
  if (r.ok) {
    await cache.put(req, r.clone());
    const keys = await cache.keys();
    if (keys.length > MAX_TILES) await Promise.all(keys.slice(0, 100).map((k) => cache.delete(k)));
  }
  return r;
}

self.addEventListener('fetch', (e) => {
  const { request: req } = e, url = new URL(req.url);
  if (req.method !== 'GET') return;
  if (TILE.test(req.url)) { e.respondWith(tile(req)); return; }
  if (req.url === 'https://tiles.openfreemap.org/planet') { e.respondWith(fresh(req, DATA)); return; }
  if (url.origin !== location.origin || url.pathname.endsWith('/stream') || url.pathname.endsWith('/gpx')) return;
  if (req.mode === 'navigate') { if (!/^\/(poster|paper|phone)/.test(url.pathname)) e.respondWith(fresh(req, SHELL, '/')); return; }
  if (url.pathname.startsWith('/api/')) { if (/^\/api\/(me|config|overview|cases\/[\w-]+(\/(cells|weather))?)$/.test(url.pathname)) e.respondWith(fresh(req, DATA)); return; }
  e.respondWith(fresh(req, url.pathname.startsWith('/photos/') ? DATA : SHELL));
});
