// Reports, photos and messages written without signal wait here and are sent as soon as there is a connection.
import { api, onceKey, shrink } from './core.js';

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

export const outbox = { count: 0, change: () => {}, failed: () => {} };
const recount = async () => { outbox.count = await run('readonly', (s) => s.count()); outbox.change(); };

async function deliver({ url, body, file, at }) {
  const photo = file ? (await api('POST', '/api/photos', file)).photo : undefined;
  return api('POST', url, { ...body, ...(photo && { photo }), late: Math.max(0, Date.now() - at) });
}

const later = (e) => e.offline || e.code === 428 || e.code === 429 || e.code >= 500;
// Returns true if it was sent right away, false if it was queued.
export async function send(url, body, file) {
  const item = { url, body: { ...body, once: onceKey() }, file: file ? await shrink(file) : null, at: Date.now() };
  try { await deliver(item); return true; } catch (e) { if (!later(e)) throw e; }
  await run('readwrite', (s) => s.add(item));
  await recount();
  return false;
}

let busy = false;
export async function flushOutbox() {
  if (busy) return;
  busy = true;
  try {
    for (const key of await run('readonly', (s) => s.getAllKeys())) {
      try { await deliver(await run('readonly', (s) => s.get(key))); } catch (e) {
        if (later(e)) break;
        outbox.failed(e.message);
      }
      await run('readwrite', (s) => s.delete(key));
    }
    await recount();
  } finally { busy = false; }
}
addEventListener('online', flushOutbox);
setInterval(() => { if (outbox.count) flushOutbox(); }, 15_000);
