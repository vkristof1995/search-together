// Shared basics: state, server calls, safe HTML, formatting.
import { KINDS, fold, mentions, wordsOf } from '../help.js';
import { lang, t } from './i18n.js';
import { MODES } from '../geo.js';

// Where the site lives, ending with a slash. It can be a path of its own, such as https://example.org/search/.
export const ROOT = new URL('..', import.meta.url).href;
export const route = () => `/${location.href.split(/[?#]/)[0].slice(ROOT.length)}`;

// Who uses this phone is remembered: without signal the server can't say it, and what waits here is sent only for them.
let me = null;
try { me = JSON.parse(localStorage.getItem('search-me')); } catch {}
// Another tab may have signed in or out: this one must not send things in the wrong name.
addEventListener('storage', (e) => { if (e.key === 'search-me') try { me = JSON.parse(e.newValue); } catch {} });
export const S = {
  get me() { return me; },
  set me(v) { me = v; try { if (v) localStorage.setItem('search-me', JSON.stringify(v)); else localStorage.removeItem('search-me'); } catch {} },
  config: {}, solo: false, // solo: opened from the link of one search, so the others stay out of the way
  overview: [], caseId: null, data: null, cells: new Map(), manual: new Set(), weather: null,
  view: 'info', open: false, channel: 'all', full: false, online: true, stale: false, lost: false, heard: false, busy: () => false, query: '', crew: 'ground', more: new Set(), // more: the long lists that were opened
  layers: {}, // what the map shows now, see layers.js
  pick: null, // Set of the reports that are selected, while several can be
  area: null, // an outline: the map and the lists show only what is in it
  opened: null, // 'sort id' of what was opened last: it stays on the map, whatever the filter says
  only: null, // { ids: Set of 'sort id', name }: the map shows only these, for instance what was just found
};
export const $ = (sel, root = document) => root.querySelector(sel);

// html`...` escapes every inserted value; only the result of another html`...` stays raw.
class Safe { constructor(s) { this.s = s; } toString() { return this.s; } }
const esc = (v) => {
  if (v instanceof Safe) return v.s;
  if (Array.isArray(v)) return v.map(esc).join('');
  if (v === null || v === undefined || v === false || v === true) return '';
  return String(v).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
};
export const html = (parts, ...vals) => new Safe(parts.reduce((a, p, i) => a + esc(vals[i - 1]) + p));
// Plain text with **bold** parts.
export const rich = (text) => html`${text.split('**').map((p, i) => (i % 2 ? html`<b>${p}</b>` : p))}`;
export const icon = (name) => html`<svg class="i" aria-hidden="true"><use href="icons.svg#${name}"/></svg>`;

const translated = (params) => params && Object.fromEntries(Object.entries(params).map(([k, v]) => [k, t(String(v))]));
// On a very weak signal a request can hang for minutes. After a while it counts as having no signal, and is tried again later.
// The service worker answers with what it saved earlier when the signal is bad. Such an answer is in `old`; now: rather nothing than that.
export const old = new WeakSet();
export async function api(method, url, body, now) {
  const wait = method === 'GET' || !/photos|videos|archives|status|tracks/.test(url) ? 20_000 : /videos/.test(url) ? 900_000 : 120_000, ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), wait);
  let r, data;
  try {
    r = await fetch(ROOT + url.slice(1), { method, signal: ctl.signal, ...(now && { cache: 'no-store' }), body: body instanceof Blob ? body : body && JSON.stringify(body) });
    data = await r.json().catch((e) => { if (r.ok) throw e; return {}; });
  } catch {
    throw Object.assign(new Error(t('Can’t reach the server')), { offline: true });
  } finally { clearTimeout(timer); }
  if (!r.ok) throw Object.assign(new Error(data.error ? t(data.error, translated(data.params)) : t('Error ({code})', { code: r.status })), { code: r.status, wait: Number(r.headers.get('Retry-After')) * 1000 || 0 });
  if (r.headers.get('X-Saved')) old.add(data);
  return data;
}

// Shrink before upload: faster on weak signal, and the GPS position hidden in the picture stays private.
export async function shrink(file, max = 1600) {
  const img = await createImageBitmap(file, { imageOrientation: 'from-image' }).catch(() => { throw new Error(t('This picture can’t be opened')); });
  const k = Math.min(1, max / Math.max(img.width, img.height));
  const c = Object.assign(document.createElement('canvas'), { width: Math.round(img.width * k), height: Math.round(img.height * k) });
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  return new Promise((ok) => c.toBlob(ok, 'image/jpeg', 0.82));
}
export const isVideo = (file) => file.type.startsWith('video/');
// A picture or video as it will be sent. A browser can't make a video smaller, so a long one is refused here, and not after a long upload.
export async function attach(file) {
  if (!isVideo(file)) return shrink(file);
  const v = document.createElement('video'), url = URL.createObjectURL(file);
  const length = await new Promise((ok) => { v.preload = 'metadata'; v.onloadedmetadata = () => ok(v.duration); v.onerror = () => ok(0); setTimeout(ok, 5000, 0); v.src = url; });
  URL.revokeObjectURL(url);
  if (length > 65) throw new Error(t('A video can be one minute long'));
  if (file.size > 40_000_000) throw new Error(t('This video is too big. Send a shorter one.'));
  if (!/mp4|quicktime/.test(file.type)) throw new Error(t('This video can’t be used'));
  return file;
}
export const uploadPhoto = async (file, max) => (await api('POST', '/api/photos', await shrink(file, max))).photo;
// The server stores things with the same key only once, so sending again after a lost answer is safe.
export const onceKey = () => [...crypto.getRandomValues(new Uint8Array(12))].map((b) => b.toString(16).padStart(2, '0')).join('');

let toastTimer;
export function toast(msg, bad = false) {
  const el = $('#toast');
  el.textContent = msg;
  el.className = bad ? 'on bad' : 'on';
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.className = ''; }, bad ? 5000 : 3000);
}

export const isStaff = () => S.data?.role === 'admin' || S.data?.role === 'moderator';
export const isAdmin = () => S.data?.role === 'admin';
export const wide = matchMedia('(min-width: 900px)');
// The common chat is off unless the team turned it on. The team always has a channel of its own.
export const commonChat = () => !!S.data?.can.chat && (!isStaff() || S.data.settings.chat < 3);
export const hasChat = () => commonChat() || (!!S.data && isStaff());
// A visitor who would see more after joining: the server sends nobody and no reports before that.
export const mustJoin = () => !S.me && !!S.data?.can.join && S.data.case.status === 'active';
// Until when I may not write in the common chat (chat) or send reports (pins); 0: I may.
export const muted = (what) => { const at = S.data?.mutes?.find((m) => m.user_id === S.me?.id)?.[what] ?? 0; return at > Date.now() ? at : 0; };
export const channel = () => (commonChat() ? S.channel : 'staff');
export const ultra = matchMedia('(min-width: 1280px)');

// ---- formatting ----
export const ago = (at) => {
  const m = Math.floor((Date.now() - at) / 60_000);
  if (m < 1) return t('just now');
  if (m < 60) return t('{n} min ago', { n: m });
  const h = Math.floor(m / 60);
  if (h < 48) return t('{n} h ago', { n: h });
  return t('{n} days ago', { n: Math.floor(h / 24) });
};
export const when = (at) => {
  const d = new Date(at), time = d.toLocaleTimeString(lang, { hour: '2-digit', minute: '2-digit' });
  if (d.toDateString() === new Date().toDateString()) return t('today {time}', { time });
  return `${d.toLocaleDateString(lang, { month: 'short', day: 'numeric' })} ${time}`;
};
export const km = (m) => (m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toLocaleString(lang, { maximumFractionDigits: 1 })} km`);
export const maxKmh = (m) => Math.round(MODES[m].maxSpeed * 3.6);
export const areaState = (a) => ({ open: t('Free to take'), taken: a.mine ? t('You took it') : t('Taken'), done: t('Done') })[a.status];
export const modeLabel = (m) => t(MODES[m].label);
export const MODE_ICON = { foot: 'footprints', dog: 'dog', bike: 'bike', car: 'car' };

export const PINS = {
  sighting: { label: t('I saw them'), long: t('Sighting'), icon: 'eye', tone: 'blue' },
  clue: { label: t('I found something'), long: t('Clue, object'), icon: 'search', tone: 'violet' },
  camera: { label: t('Camera'), long: t('Camera'), icon: 'cctv', tone: 'teal' },
  building: { label: t('Checked building'), long: t('Checked building'), icon: 'house', tone: 'green' },
  danger: { label: t('Danger'), long: t('Danger'), icon: 'triangle-alert', tone: 'red' },
  meeting: { label: t('Meet here'), long: t('Meeting point'), icon: 'flag', tone: 'ink' },
  other: { label: t('Other'), long: t('Other'), icon: 'info', tone: 'gray' },
  sos: { label: t('I’m in trouble'), long: t('Needs help'), icon: 'siren', tone: 'red' },
  found: { label: t('I found them'), long: t('Found?'), icon: 'heart', tone: 'green' },
};
// Marked by the team for anything but searching.
export const ZONES = {
  danger: { label: t('Danger'), hint: t('Phones warn whoever walks in.'), icon: 'triangle-alert', tone: 'red' },
  closed: { label: t('No entry'), hint: t('Private ground, police at work. Phones warn here too.'), icon: 'ban', tone: 'violet' },
  likely: { label: t('Probably here'), hint: t('Last phone signal, or where they might have gone.'), icon: 'search', tone: 'blue' },
  base: { label: t('Meeting point'), hint: t('Parking, food, first aid.'), icon: 'flag', tone: 'teal' },
};
// Offers of help are free text. These are only examples to tap when writing one, and shortcuts when searching among them.
export const HELP = KINDS.map((k) => ({ ...k, id: k.label, label: t(k.label), words: wordsOf(k, t) }));
export const kindOf = (id) => HELP.find((h) => h.id === id);
export const matches = (o, query) => {
  const text = `${o.text} ${who(o.name)}`, kind = HELP.find((h) => h.label === query);
  return kind ? mentions(text, kind.words) : fold(query).split(/[\s,]+/).every((w) => fold(text).includes(w));
};
// What somebody who offered help is doing: free, asked, moving (on the way), or phone: can only be called. A finished or refused request leaves them free for the next one.
export const jobOf = (o) => (o.ready || o.guest ? { sent: 'asked', accepted: 'moving' }[o.order?.status] ?? 'free' : 'phone');
export const JOB_ICON = { free: 'user-round', asked: 'hourglass', moving: 'navigation', phone: 'phone' };
export const needIcon = (n) => kindOf(n.kind)?.icon ?? 'map-pin';
export const PIN_STATUS = { open: t('To be checked'), verified: t('Confirmed'), rejected: t('Ruled out'), done: t('Settled') };

// Anonymous helpers arrive from the server as "Anonymous 1234".
export const who = (name) => name?.replace(/^Anonymous(?= \d+$)/, t('Anonymous'));
export const initials = (name) => (!name || /^Anonymous \d/.test(name) ? '' : name.split(/\s+/).slice(0, 2).map((w) => [...w][0]).join('').toUpperCase());
export const face = (p, cls = '') => {
  const pic = p.photo ?? p.avatar;
  let inner = initials(p.name) || icon('user-round');
  if (pic) inner = html`<img src="photos/${pic}" alt="" loading="lazy">`;
  return html`<span class="face ${cls}">${inner}</span>`;
};
