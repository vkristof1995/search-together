// The page must open without signal: the network always comes first, the saved copy is only a fallback.
// Where the site lives, ending with a slash. Everything here is relative to it.
const ROOT = self.registration.scope, HOME = new URL(ROOT).pathname;
// Other sites may share the address, each with saved files of its own.
const OURS = `search-together ${HOME} `, SHELL = `${OURS}shell-1`, DATA = `${OURS}data-1`, TILES = `${OURS}tiles-1`, MAX_TILES = 1500;
const BEFORE = ['shell-1', 'data-1', 'tiles-1']; // the names until December 2026
const FILES = ['', 'app.css', 'colors.css', 'geo.js', 'help.js', 'icons.svg', 'icon.svg', 'manifest.webmanifest',
  ...['i18n', 'hu', 'colors', 'core', 'find', 'layers', 'style', 'card', 'map', 'track', 'outbox', 'duty', 'inbox', 'views', 'dialogs', 'main'].map((f) => `js/${f}.js`),
  'vendor/maplibre/maplibre-gl.mjs', 'vendor/maplibre/maplibre-gl-shared.mjs', 'vendor/maplibre/maplibre-gl-worker.mjs', 'vendor/maplibre/maplibre-gl.css', 'vendor/qrcode.js',
  'vendor/fonts/inter-latin-wght-normal.woff2', 'vendor/fonts/inter-latin-ext-wght-normal.woff2'].map((f) => ROOT + f);
const TILE = /^https:\/\/(tiles\.openfreemap\.org\/.+\.(pbf|png)|server\.arcgisonline\.com\/)/;

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(SHELL).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => (k.startsWith(OURS) || BEFORE.includes(k)) && ![SHELL, DATA, TILES].includes(k)).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

// Only the first answer has a time limit: a slow download that has started may finish. After one timeout the saved copy
// of the page itself comes first for a while, otherwise every single file would wait on a bad signal.
let slowUntil = 0;
// With everything below it: a search that is gone takes its lists along.
const forget = async (cache, url) => { for (const k of await cache.keys()) if (k.url === url || k.url.startsWith(`${url}/`)) await cache.delete(k); };
// Nothing about anybody stays on a phone for longer than a month after it was last loaded.
async function tidy() {
  const cache = await caches.open(DATA);
  for (const k of await cache.keys()) { const at = Date.parse((await cache.match(k))?.headers.get('Date')); if (at < Date.now() - 30 * 86400_000) await cache.delete(k); }
}
async function fresh(req, name, key = req) {
  const cache = await caches.open(name), ctl = new AbortController();
  if (name === SHELL && Date.now() < slowUntil) { const hit = await cache.match(key); if (hit) return hit; }
  const now = req.cache === 'no-store', timer = now ? 0 : setTimeout(() => { slowUntil = Date.now() + 30_000; ctl.abort(); }, 6000);
  try {
    const r = await fetch(req, { signal: ctl.signal });
    clearTimeout(timer);
    if (r.ok) cache.put(key, r.clone()).catch(() => {}); // the download broke off, or the phone is full
    else if (name === DATA && [401, 403, 404].includes(r.status)) await forget(cache, req.url); // gone, or no longer theirs
    return r;
  } catch (err) {
    clearTimeout(timer);
    const hit = !now && await cache.match(key);
    if (!hit) throw err;
    if (name !== DATA) return hit;
    const headers = new Headers(hit.headers);
    headers.set('X-Saved', '1'); // the page must not take it for the present state
    return new Response(hit.body, { status: hit.status, headers });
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
  e.waitUntil(self.registration.showNotification(m.title ?? '', { body: m.body, tag: m.tag, renotify: !!m.tag, icon: `${ROOT}icon-180.png`, badge: `${ROOT}icon-180.png`, data: { url: m.url ?? '/', answer: m.order && `${ROOT}api/cases/${m.case}/orders/${m.order}` },
    ...(m.order ? { actions: m.choices.map((x) => ({ action: x.status, title: x.label })), requireInteraction: true } : {}), ...(m.urgent ? { vibrate: [300, 100, 300, 100, 300] } : {}) }));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = new URL(e.notification.data.url.replace(/^\/+/, ''), ROOT);
  if (!url.href.startsWith(ROOT)) return;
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
    if (!open) return self.clients.openWindow(url.href);
    open.postMessage({ open: url.href });
    return open.focus();
  });
}

self.addEventListener('fetch', (e) => {
  const { request: req } = e, url = new URL(req.url);
  if (req.method !== 'GET') return;
  if (TILE.test(req.url)) { e.respondWith(tile(req)); return; }
  if (req.url === 'https://tiles.openfreemap.org/planet') { e.respondWith(fresh(req, DATA)); return; }
  if (!req.url.startsWith(ROOT) || url.pathname.endsWith('/stream') || url.pathname.endsWith('/gpx')) return;
  const path = url.pathname.slice(HOME.length - 1);
  if (req.mode === 'navigate') { e.waitUntil(tidy().catch(() => {})); if (!/^\/(poster|paper|phone|terms|privacy)/.test(path)) e.respondWith(fresh(req, SHELL, ROOT)); return; }
  if (path.startsWith('/api/')) { if (/^\/api\/(me|me\/notices|config|overview|cases\/[\w-]+(\/(cells|searchers|weather|thanks))?)$/.test(path)) e.respondWith(fresh(req, DATA)); return; }
  e.respondWith(path.startsWith('/photos/') ? photo(req) : fresh(req, SHELL));
});
