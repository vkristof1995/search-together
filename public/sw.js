// The page must open without signal: the network always comes first, the saved copy is only a fallback.
const SHELL = 'shell-1', DATA = 'data-1', TILES = 'tiles-1', MAX_TILES = 1500;
const FILES = ['/', '/app.css', '/colors.css', '/geo.js', '/help.js', '/icons.svg', '/icon.svg', '/manifest.webmanifest',
  ...['i18n', 'hu', 'colors', 'core', 'style', 'card', 'map', 'track', 'outbox', 'duty', 'inbox', 'views', 'dialogs', 'main'].map((f) => `/js/${f}.js`),
  '/vendor/maplibre/maplibre-gl.mjs', '/vendor/maplibre/maplibre-gl-shared.mjs', '/vendor/maplibre/maplibre-gl-worker.mjs', '/vendor/maplibre/maplibre-gl.css', '/vendor/qrcode.js',
  '/vendor/fonts/inter-latin-wght-normal.woff2', '/vendor/fonts/inter-latin-ext-wght-normal.woff2'];
const TILE = /^https:\/\/(tiles\.openfreemap\.org\/.+\.(pbf|png)|server\.arcgisonline\.com\/)/;

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(SHELL).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => ![SHELL, DATA, TILES].includes(k)).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

// Only the first answer has a time limit: a slow download that has started may finish. After one timeout the saved copy
// of the page itself comes first for a while, otherwise every single file would wait on a bad signal.
let slowUntil = 0;
async function fresh(req, name, key = req, wait = 6000) {
  const cache = await caches.open(name), ctl = new AbortController();
  if (name === SHELL && Date.now() < slowUntil) { const hit = await cache.match(key); if (hit) return hit; }
  const timer = setTimeout(() => { slowUntil = Date.now() + 30_000; ctl.abort(); }, wait);
  try {
    const r = await fetch(req, { signal: ctl.signal });
    clearTimeout(timer);
    if (r.ok) cache.put(key, r.clone()).catch(() => {}); // the download broke off, or the phone is full
    return r;
  } catch (err) {
    clearTimeout(timer);
    const hit = await cache.match(key);
    if (hit) return hit;
    throw err;
  }
}
// A picture never changes under the same name.
async function photo(req) {
  const cache = await caches.open(DATA), hit = await cache.match(req);
  if (hit) return hit;
  const r = await fetch(req);
  if (r.ok) cache.put(req, r.clone()).catch(() => {});
  return r;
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

// Notifications. Something newer about the same thing takes the place of the older one, and makes a sound again.
self.addEventListener('push', (e) => {
  const m = e.data?.json() ?? {};
  e.waitUntil(self.registration.showNotification(m.title ?? '', { body: m.body, tag: m.tag, renotify: !!m.tag, icon: '/icon-180.png', badge: '/icon-180.png', data: { url: m.url ?? '/', answer: m.order && `/api/cases/${m.case}/orders/${m.order}` },
    ...(m.order ? { actions: m.choices.map((x) => ({ action: x.status, title: x.label })), requireInteraction: true } : {}), ...(m.urgent ? { vibrate: [300, 100, 300, 100, 300] } : {}) }));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = new URL(e.notification.data.url, location.origin);
  if (url.origin !== location.origin) return;
  // Answered on the notification itself. If that fails, the page opens and shows how things are.
  // 409: somebody else is going already, and the next notification asks whether to go too.
  if (e.action) {
    e.waitUntil(fetch(e.notification.data.answer, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status: e.action }) })
      .then((r) => r.ok || r.status === 409, () => false).then((ok) => (ok ? null : show(url))));
    return;
  }
  e.waitUntil(show(url));
});
function show(url) {
  return self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((all) => {
    const open = all.find((c) => new URL(c.url).pathname === url.pathname);
    return open ? open.focus() : self.clients.openWindow(url.href);
  });
}

self.addEventListener('fetch', (e) => {
  const { request: req } = e, url = new URL(req.url);
  if (req.method !== 'GET') return;
  if (TILE.test(req.url)) { e.respondWith(tile(req)); return; }
  if (req.url === 'https://tiles.openfreemap.org/planet') { e.respondWith(fresh(req, DATA)); return; }
  if (url.origin !== location.origin || url.pathname.endsWith('/stream') || url.pathname.endsWith('/gpx')) return;
  if (req.mode === 'navigate') { if (!/^\/(poster|paper|phone|terms|privacy)/.test(url.pathname)) e.respondWith(fresh(req, SHELL, '/')); return; }
  if (url.pathname.startsWith('/api/')) { if (/^\/api\/(me|config|overview|cases\/[\w-]+(\/(cells|searchers|weather))?)$/.test(url.pathname)) e.respondWith(fresh(req, DATA)); return; }
  e.respondWith(url.pathname.startsWith('/photos/') ? photo(req) : fresh(req, SHELL));
});
