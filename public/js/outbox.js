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

// unheard: a call for help, or a find, that nobody has received yet. stuck: it will not go out by itself any more.
// asleep: such a call would still go out if its sender signed in. left: something of somebody who is not signed in here now.
export const outbox = { count: 0, unheard: false, stuck: false, asleep: false, left: false, change: () => {}, failed: () => {}, terms: () => {}, signedOut: () => {} };
// Whoever uses this phone next must not send it in their own name.
const mine = (item) => !item.user || item.user === S.me?.id;
export const vital = (body) => ['sos', 'found'].includes(body.type);

const held = []; // calls for help that the phone could not store: it is full, or this is a private window
async function waiting() {
  const keys = await run('readonly', (s) => s.getAllKeys()).catch(() => []);
  const rows = await Promise.all(keys.map(async (key) => ({ key, item: await run('readonly', (s) => s.get(key)) })));
  return [...rows.filter((x) => x.item), ...held.map((item) => ({ item }))];
}
const drop = ({ key, item }) => (key === undefined ? held.splice(held.indexOf(item), 1) : run('readwrite', (s) => s.delete(key)));
export async function recount() {
  const all = (await waiting()).map((x) => x.item), calls = all.filter((x) => vital(x.body));
  outbox.count = all.filter((x) => mine(x) && !x.refused).length;
  outbox.unheard = calls.length > 0;
  outbox.stuck = calls.length > 0 && calls.every((x) => x.refused || !mine(x));
  outbox.asleep = calls.some((x) => !x.refused && (!S.me || !mine(x)));
  outbox.left = all.some((x) => !mine(x));
  outbox.change();
}
// Puts away the warning about calls for help that will not go out any more.
export async function dismiss() {
  for (const x of await waiting()) if (vital(x.item.body) && (x.item.refused || !mine(x.item))) await drop(x);
  await recount();
}

// Deletes what somebody left here who can't, or won't, sign in again.
export async function forget() {
  for (const x of await waiting()) if (!mine(x.item)) await drop(x);
  await recount();
}

async function deliver({ url, body, file, at }) {
  const photo = file ? (await api('POST', '/api/photos', file)).photo : undefined;
  return api('POST', url, { ...body, ...(photo && { photo }), late: Math.max(0, Date.now() - at) });
}

const later = (e) => e.offline || e.code === 401 || e.code === 428 || e.code === 429 || e.code >= 500;
const why = (e) => { if (e.code === 428) outbox.terms(); if (e.code === 401) outbox.signedOut(); };
// Returns true if it was sent right away, false if it was queued.
export async function send(url, body, file) {
  const item = { user: S.me?.id, url, body: { ...body, once: onceKey() }, file: file ? await shrink(file) : null, at: Date.now() };
  if (vital(item.body)) {
    await run('readwrite', (s) => s.add(item)).catch(() => held.push(item));
    const slow = setTimeout(recount, 1500); // says so while it is still trying
    const refused = await lane(true);
    clearTimeout(slow); await recount();
    if (refused?.length) throw refused[0];
    return !(await waiting()).some((x) => x.item.body.once === item.body.once);
  }
  try { await deliver(item); return true; } catch (e) { if (!later(e)) throw e; why(e); }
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
    for (const x of await waiting()) {
      const { key, item } = x;
      if (!mine(item) || item.refused || vital(item.body) !== first) continue;
      try { await deliver(item); } catch (e) {
        if (later(e)) { why(e); break; }
        refused.push(e); outbox.failed(e.message);
        // Nobody may believe that a call for help has arrived because the warning went away.
        if (first) { item.refused = true; if (key !== undefined) await run('readwrite', (s) => s.put(item, key)); continue; }
      }
      await drop(x);
    }
    await recount();
  } finally { busy.delete(first); }
  return refused;
}
addEventListener('online', flushOutbox);
setInterval(() => { if (outbox.count) flushOutbox(); }, 15_000);
setInterval(() => { if (outbox.unheard && !outbox.stuck) lane(true); }, 5000);
