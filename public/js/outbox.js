// Reports, photos and messages written without signal wait here and are sent as soon as there is a connection.
import { S, api, onceKey, shrink } from './core.js';

const open = () => new Promise((ok, no) => {
  const r = indexedDB.open('outbox', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('items', { autoIncrement: true });
  r.onsuccess = () => ok(r.result);
  r.onerror = () => no(r.error);
});
const run = async (mode, fn) => {
  const store = (await open()).transaction('items', mode).objectStore('items');
  return new Promise((ok, no) => { const r = fn(store); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
};

// unheard: a call for help, or a find, that nobody has received yet
export const outbox = { count: 0, unheard: false, change: () => {}, failed: () => {}, terms: () => {} };
// Whoever uses this phone next must not send it in their own name.
const mine = (item) => !item.user || item.user === S.me?.id;
export const vital = (body) => ['sos', 'found'].includes(body.type);
const recount = async () => { const all = (await run('readonly', (s) => s.getAll())).filter(mine); outbox.count = all.length; outbox.unheard = all.some((x) => vital(x.body)); outbox.change(); };

async function deliver({ url, body, file, at }) {
  const photo = file ? (await api('POST', '/api/photos', file)).photo : undefined;
  return api('POST', url, { ...body, ...(photo && { photo }), late: Math.max(0, Date.now() - at) });
}

const later = (e) => e.offline || e.code === 401 || e.code === 428 || e.code === 429 || e.code >= 500;
// Returns true if it was sent right away, false if it was queued.
export async function send(url, body, file) {
  const item = { user: S.me?.id, url, body: { ...body, once: onceKey() }, file: file ? await shrink(file) : null, at: Date.now() };
  if (vital(item.body) && await run('readwrite', (s) => s.add(item)).then(() => true, () => false)) { // a private window may refuse to store it
    const slow = setTimeout(recount, 1500); // says so while it is still trying
    const refused = await lane(true);
    clearTimeout(slow); await recount();
    if (refused?.length) throw refused[0];
    return !outbox.unheard;
  }
  try { await deliver(item); return true; } catch (e) { if (!later(e)) throw e; if (e.code === 428) outbox.terms(); }
  await run('readwrite', (s) => s.add(item));
  await recount();
  return false;
}

// What is urgent goes on its own, so that it does not wait behind a big photo on a weak signal.
const busy = new Set();
export const flushOutbox = () => Promise.all([lane(true), lane(false)]);
async function lane(first) {
  if (busy.has(first)) return;
  busy.add(first);
  const refused = [];
  try {
    for (const key of await run('readonly', (s) => s.getAllKeys())) {
      const item = await run('readonly', (s) => s.get(key));
      if (!item || !mine(item) || vital(item.body) !== first) continue;
      try { await deliver(item); } catch (e) {
        if (later(e)) { if (e.code === 428) outbox.terms(); break; }
        refused.push(e); outbox.failed(e.message);
      }
      await run('readwrite', (s) => s.delete(key));
    }
    await recount();
  } finally { busy.delete(first); }
  return refused;
}
addEventListener('online', flushOutbox);
setInterval(() => { if (outbox.count) flushOutbox(); }, 15_000);
setInterval(() => { if (outbox.unheard) lane(true); }, 5000);
