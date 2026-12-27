// GPS tracking from the browser. It only works in the foreground with the screen on, so we keep the screen
// awake and tell the user about gaps. No signal needed: every search is a "job" on the phone that uploads
// later, even if it was finished in the meantime.
import { distance, searchedCells } from '/geo.js';
import { api } from './core.js';
import { t } from './i18n.js';

const KEY = 'jobs';
const FLUSH_MS = 8000;

export const track = {
  on: null, // the running job: { sid, caseId, mode, started, queue, meters, done }
  pos: null, error: '', gap: 0, awake: false,
  change: () => {}, // something was updated
  cells: () => {}, // squares covered just now, even offline
  dropped: () => {}, // the server rejected it for good
};
let jobs = [], watch = null, lock = null, sending = false, last = null, hiddenAt = 0, battery = null;

const save = () => {
  try { localStorage.setItem(KEY, JSON.stringify(jobs)); } catch (e) { console.error('Does not fit on the phone:', e); }
};
export const waiting = () => jobs.reduce((n, j) => n + j.queue.length, 0);
export const gpsProblem = () => {
  if (!isSecureContext) return 'insecure';
  return 'geolocation' in navigator ? null : 'missing';
};

const gpsError = (e) => (e.code === 1
  ? t('Location access is blocked. Allow it for this site in your browser settings.')
  : t('No GPS signal. Move out under the open sky.'));
export const locate = () => new Promise((ok, no) => {
  navigator.geolocation.getCurrentPosition(
    ({ coords: c }) => ok({ lat: c.latitude, lng: c.longitude, acc: c.accuracy }), (e) => no(new Error(gpsError(e))),
    { enableHighAccuracy: true, timeout: 20_000, maximumAge: 10_000 });
});

async function wake() {
  try {
    lock = await navigator.wakeLock.request('screen');
    lock.addEventListener('release', () => { track.awake = false; track.change(); });
    track.awake = true;
  } catch { track.awake = false; }
  track.change();
}

function keep({ coords: c, timestamp }) {
  if (!track.on) return;
  const p = { lat: c.latitude, lng: c.longitude, acc: Math.round(c.accuracy), t: Math.round(timestamp) };
  track.pos = p; track.error = '';
  // Thinning: one point every 5 seconds or 8 meters is enough.
  if (!last || p.t - last.t >= 5000 || distance(last, p) >= 8) {
    const cells = searchedCells(last, p, track.on.mode);
    if (cells.length) { track.on.meters += distance(last, p); track.cells(cells, p.t); }
    last = p;
    track.on.queue.push(p);
    save();
  }
  track.change();
}

// Uploads jobs in order: finishes the old one before starting the next.
export async function flush() {
  if (sending) return;
  sending = true;
  try {
    while (jobs.length) {
      const j = jobs[0];
      try {
        if (!j.sid) j.sid = (await api('POST', `/api/cases/${j.caseId}/sessions`, { mode: j.mode, people: j.people, late: Date.now() - j.started })).id;
        while (j.queue.length) {
          const points = j.queue.slice(0, 400);
          await api('POST', `/api/sessions/${j.sid}/points`, { now: Date.now(), battery, points });
          j.queue.splice(0, points.length);
          save();
        }
        if (!j.done) break;
        await api('POST', `/api/sessions/${j.sid}/stop`);
      } catch (e) {
        if (e.offline || e.code === 429 || e.code >= 500) break; // try again later
        console.error('The server rejected the search:', e.message);
        if (track.on === j) halt();
        track.dropped(e.message);
      }
      jobs.shift();
      save();
    }
  } finally { sending = false; save(); track.change(); }
}

function run() {
  last = null;
  watch = navigator.geolocation.watchPosition(keep, (e) => { track.error = gpsError(e); track.change(); }, { enableHighAccuracy: true, maximumAge: 0, timeout: 30_000 });
  wake();
  navigator.getBattery?.().then((b) => { battery = Math.round(b.level * 100); b.onlevelchange = () => { battery = Math.round(b.level * 100); }; });
}
function halt() {
  navigator.geolocation.clearWatch(watch);
  lock?.release().catch(() => {});
  lock = null; track.on = null; track.pos = null; track.awake = false;
}

export function start(caseId, mode, people) {
  track.on = { sid: null, caseId, mode, people, started: Date.now(), queue: [], meters: 0, done: false };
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

// After a reload, continue where it left off.
export function resume() {
  try { jobs = JSON.parse(localStorage.getItem(KEY)) ?? []; } catch { jobs = []; }
  track.on = jobs.find((j) => !j.done) ?? null;
  if (track.on && gpsProblem()) { track.on.done = true; track.on = null; }
  if (track.on) run();
  setInterval(() => { flush(); if (track.on) track.change(); }, FLUSH_MS);
  addEventListener('online', flush);
  flush();
}

document.addEventListener('visibilitychange', () => {
  if (!track.on) return;
  if (document.hidden) { hiddenAt = Date.now(); flush(); return; }
  if (hiddenAt && Date.now() - hiddenAt > 60_000) track.gap = Math.round((Date.now() - hiddenAt) / 60_000);
  wake(); flush();
});
