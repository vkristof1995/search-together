// GPS tracking from the browser. It only works in the foreground with the screen on, so we keep the screen
// awake and tell the user about gaps. No signal needed: every search is a "job" on the phone that uploads
// later, even if it was finished in the meantime.
import { MAX_ACC, MAX_GAP_S, MODES, distance, searchedCells, walked } from '../geo.js';
import { S, api, onceKey } from './core.js';
import { t } from './i18n.js';

const KEY = 'jobs';
const FLUSH_MS = 8000;

export const track = {
  on: null, // the running job: { sid, caseId, mode, started, queue, meters, done }
  pos: null, error: '', gap: 0, awake: false,
  path: [], fast: 0, // where I went, fast or slow, in pieces, because nobody knows the way over a gap; fast: km/h, when that is too fast to search
  change: () => {}, // something was updated
  cells: () => {}, // squares covered just now, even offline
  dropped: () => {}, // the server rejected it for good
  taken: () => {}, // another tab of this browser continues it
  terms: () => {}, signedOut: () => {}, // why nothing is accepted for now
};
export const isMine = (s) => s.id === track.on?.sid || !!S.data?.mine?.includes(s.id);
let every = 0, sentAt = 0; // the server asks for fewer uploads when it is busy
let fails = 0, notBefore = 0, noSignal = false; // after a failed upload: longer pauses each time, and never everybody at the same moment
const pause = (e) => { noSignal = !!e.offline; notBefore = Date.now() + (e.wait || Math.min(e.offline ? 30_000 : 120_000, FLUSH_MS * 2 ** fails++) * (0.5 + Math.random() / 2)); };
let jobs = [], watch = null, lock = null, sending = false, last = null, hiddenAt = 0, battery = null;

// Only one tab may write the track, otherwise they would overwrite each other. The one looked at last has it.
let owner = false;
const save = () => {
  if (!owner) return;
  try { localStorage.setItem(KEY, JSON.stringify(jobs)); } catch (e) { console.error('Does not fit on the phone:', e); }
};
const mine = (j) => !j.user || j.user === S.me?.id;
export const waiting = () => jobs.filter(mine).reduce((n, j) => n + j.queue.length, 0);
export const left = () => jobs.some((j) => !mine(j)); // a walk of somebody who is not signed in here now
export const forgetLeft = () => { jobs = jobs.filter(mine); save(); };
export const gpsProblem = () => {
  if (!isSecureContext) return 'insecure';
  return 'geolocation' in navigator ? null : 'missing';
};

const gpsError = (e) => (e.code === 1
  ? t('Location access is blocked. Allow it for this site in your browser settings.')
  : t('No GPS signal. Move out under the open sky.'));
// quick: for a call for help, a place of two minutes ago is better than waiting for a better one
export const locate = (quick = false) => new Promise((ok, no) => {
  navigator.geolocation.getCurrentPosition(
    ({ coords: c, timestamp }) => ok({ lat: c.latitude, lng: c.longitude, acc: c.accuracy, t: timestamp }), (e) => no(new Error(gpsError(e))),
    { enableHighAccuracy: true, timeout: quick ? 10_000 : 20_000, maximumAge: quick ? 120_000 : 10_000 });
});

async function wake() {
  try {
    lock = await navigator.wakeLock.request('screen');
    lock.addEventListener('release', () => { track.awake = false; track.change(); });
    track.awake = true;
  } catch { track.awake = false; }
  track.change();
}

// Only for the picture on this screen, so it is kept apart from the points that still have to be uploaded.
const PATH = 'path';
function route(from, p) {
  const speed = from && p.t > from.t && Math.max(from.acc, p.acc) <= MAX_ACC ? distance(from, p) / ((p.t - from.t) / 1000) : 0;
  track.fast = speed > MODES[track.on.mode].maxSpeed ? Math.ceil(speed * 3.6) : 0;
  if (p.acc > 100) return;
  const piece = track.path.at(-1), end = piece?.at(-1), point = [+p.lat.toFixed(5), +p.lng.toFixed(5), p.t];
  if (end && p.t - end[2] <= MAX_GAP_S * 1000) piece.push(point); else track.path.push([point]);
  try { sessionStorage.setItem(PATH, JSON.stringify({ once: track.on.once, path: track.path })); } catch { /* full: the line is gone after a reload */ }
}

function keep({ coords: c, timestamp }) {
  if (!track.on) return;
  const p = { lat: c.latitude, lng: c.longitude, acc: Math.round(c.accuracy), t: Math.round(timestamp) };
  track.pos = p; track.error = ''; track.on.seen = Date.now();
  // Thinning: one point every 5 seconds or 8 meters is enough.
  if (!last || p.t - last.t >= 5000 || distance(last, p) >= 8) {
    const cells = searchedCells(last, p, track.on.mode);
    const step = walked(track.on.anchor, p, cells.length > 0);
    track.on.anchor = step.anchor;
    track.on.meters += step.meters;
    if (cells.length) track.cells(cells, p.t);
    route(last, p);
    last = p;
    track.on.queue.push(p);
    save();
  }
  track.change();
}

// Uploads jobs in order: finishes the old one before starting the next.
// ask: even if there is nothing to upload, to hear whether the walk was ended by closing the search or by a ban.
export async function flush(ask) {
  if (sending || !owner || Date.now() < notBefore) return;
  sending = true;
  try {
    for (;;) {
      const j = owner && jobs.find(mine); // a walk of somebody else who used this phone waits until they are back
      if (!j) break;
      try {
        if (!j.sid) j.sid = (await api('POST', `/api/cases/${j.caseId}/sessions`, { mode: j.mode, people: j.people, once: j.once, late: Date.now() - j.started })).id;
        while (owner && j.queue.length) {
          const points = j.queue.slice(0, 400);
          every = (await api('POST', `/api/sessions/${j.sid}/points`, { now: Date.now(), battery, points })).every ?? 0;
          sentAt = Date.now(); fails = 0;
          j.queue.splice(0, points.length);
          save();
        }
        if (ask === true && j === track.on) await api('POST', `/api/sessions/${j.sid}/points`, { now: Date.now(), points: [] });
        if (!owner || !j.done) break;
        await api('POST', `/api/sessions/${j.sid}/stop`);
      } catch (e) {
        if (e.code === 401) track.signedOut();
        if (e.code === 428) track.terms();
        if (!owner || e.offline || e.code === 401 || e.code === 428 || e.code === 429 || e.code >= 500) { if (e.code !== 401 && e.code !== 428) pause(e); break; } // try again later
        console.error('The server rejected the search:', e.message);
        if (track.on?.once === j.once) halt();
        track.dropped(e.message);
      }
      const i = jobs.findIndex((x) => x.once === j.once); // the list may have been read again in the meantime
      if (i >= 0) jobs.splice(i, 1);
      save();
    }
  } finally { sending = false; save(); track.change(); }
}

function run() {
  last = null; track.fast = 0;
  try { const old = JSON.parse(sessionStorage.getItem(PATH)); track.path = old?.once === track.on.once ? old.path : []; } catch { track.path = []; }
  watch = navigator.geolocation.watchPosition(keep, (e) => { track.error = gpsError(e); track.change(); }, { enableHighAccuracy: true, maximumAge: 0, timeout: 30_000 });
  wake();
  navigator.getBattery?.().then((b) => { battery = Math.round(b.level * 100); b.onlevelchange = () => { battery = Math.round(b.level * 100); }; });
}
function halt() {
  navigator.geolocation.clearWatch(watch);
  lock?.release().catch(() => {});
  lock = null; track.on = null; track.pos = null; track.awake = false; track.path = []; track.fast = 0;
  sessionStorage.removeItem(PATH);
}

export async function start(caseId, name, mode, people) {
  if (!owner) await take();
  if (track.on) return; // it was already running in another tab
  track.on = { sid: null, user: S.me?.id, once: onceKey(), caseId, name, mode, people, started: Date.now(), queue: [], meters: 0, done: false };
  track.gap = 0;
  jobs.push(track.on);
  save(); run(); flush();
}

export function stop() {
  const j = track.on;
  j.done = true;
  halt(); save(); flush(); track.change();
  return j;
}

// Takes the track over from any other tab, and continues where it left off.
async function take() {
  if (navigator.locks) {
    await new Promise((ok) => {
      navigator.locks.request('track', { steal: true }, () => { ok(); return new Promise(() => {}); }).catch(() => {
        owner = false; jobs = [];
        if (track.on) { halt(); track.taken(); }
      });
    });
  }
  owner = true;
  try { jobs = JSON.parse(localStorage.getItem(KEY)) ?? []; } catch { jobs = []; }
  track.on = jobs.find((j) => !j.done) ?? null;
  if (track.on && gpsProblem()) { track.on.done = true; track.on = null; }
  if (!track.on) return;
  // The page was closed in the meantime, and the browser records nothing then.
  const off = Date.now() - (track.on.seen ?? track.on.started);
  if (off > 60_000) track.gap = Math.round(off / 60_000);
  run();
}
export async function resume() {
  if (!document.hidden) await take();
  setInterval(() => { if (Date.now() - sentAt > every - 2000) flush(); if (track.on) track.change(); }, FLUSH_MS);
  addEventListener('online', () => { if (noSignal) notBefore = 0; flush(); });
  flush();
}

document.addEventListener('visibilitychange', async () => {
  if (!owner && !document.hidden) { await take(); track.change(); flush(); return; }
  if (!track.on) return;
  if (document.hidden) { hiddenAt = Date.now(); flush(); return; }
  if (hiddenAt && Date.now() - hiddenAt > 60_000) track.gap = Math.round((Date.now() - hiddenAt) / 60_000);
  wake(); flush();
});
