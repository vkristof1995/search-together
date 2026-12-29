import http from 'node:http';
import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { createReadStream, existsSync, readFileSync, unlinkSync } from 'node:fs';
import { mkdir, open, readFile, readdir, stat, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { gunzip as gunzipCb, gzip as gzipCb } from 'node:zlib';
import { Zip, collect, factPhotos, filesOf, photosOf, report } from './archive.mjs';
import { tidyVideo } from './video.mjs';
import { checkPassword, deviceName, hashPassword } from './auth.mjs';
import { openDb } from './db.mjs';
import { clear, count, mark, regrid } from './ground.mjs';
import { helpers, keepHelpers, mayThank, thanks } from './thanks.mjs';
import { LEVELS, FLAGS, LAYERS, LAYER_SETTING, PRESETS, RULES, SHOWN, access, caseView, layersOf, levelOf, rulesOf, settingsOf, seesNeeds } from './privacy.mjs';
import { createLoad } from './load.mjs';
import { createDispatch } from './dispatch.mjs';
import { SILENT, createNotifier } from './notify.mjs';
import { isPushService } from './push.mjs';
import { baseOf, sharePage, withBase } from './share.mjs';
import { translator } from './text.mjs';
import { fetchWeather } from './weather.mjs';
import { cleanTraits, DANGER, dangerOf, held, SOURCES, TRAITS } from './traits.mjs';
import { KINDS } from '../public/help.js';
import { GRID, MODES, crosses, distance, roughly, polygonKm2, searchedCells, walked } from '../public/geo.js';

const PUBLIC = path.join(import.meta.dirname, '..', 'public');
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.mp4': 'video/mp4', '.woff2': 'font/woff2',
  '.webmanifest': 'application/manifest+json',
};
const TILES = 'https://tiles.openfreemap.org https://server.arcgisonline.com';
const CSP = `default-src 'self'; img-src 'self' data: blob: ${TILES}; media-src 'self' blob:; style-src 'self' 'unsafe-inline'; connect-src 'self' data: blob: ${TILES}; worker-src 'self' blob:; `
  + "frame-ancestors 'none'; base-uri 'self'; form-action 'self'";

export const PIN_TYPES = ['sighting', 'clue', 'danger', 'camera', 'building', 'meeting', 'other', 'sos', 'found'];
const SAFETY = ['danger', 'meeting', 'sos']; // shown at once, without waiting for the team
const RANK = { pending: 1, trusted: 2, family: 3, moderator: 4, admin: 5 };
export const ZONES = ['danger', 'closed', 'likely', 'base'];
const PIN_NAME = { sighting: 'Sighting', clue: 'Clue, object', danger: 'Danger', camera: 'Camera', building: 'Checked building', meeting: 'Meeting point', other: 'Other' };
const ROLE_NAME = { admin: 'admin', moderator: 'moderator', family: 'close relative' };
const LIVE_MS = 3 * 60_000; // until then someone counts as searching right now
const LOST_MS = 3 * 3600_000; // until then we show where their signal was lost

class Fail extends Error { constructor(code, msg, params) { super(msg); this.code = code; this.params = params; } }
const need = (ok, msg, code = 400, params = undefined) => { if (!ok) throw new Fail(code, msg, params); };
const id = (n = 9) => randomBytes(n).toString('base64url');
const hash = (s) => createHash('sha256').update(s).digest('hex');

const text = (v, max, label, required = false) => {
  need(v === undefined || v === null || typeof v === 'string', 'Invalid value: {field}', 400, { field: label });
  const s = (v ?? '').trim();
  need(!required || s, 'Missing field: {field}', 400, { field: label });
  need(s.length <= max, 'Too long: {field} (max. {max} characters)', 400, { field: label, max });
  return s;
};
const position = (o) => {
  need(Number.isFinite(o?.lat) && Number.isFinite(o?.lng) && Math.abs(o.lat) <= 85 && Math.abs(o.lng) <= 180, 'Invalid location');
  return { lat: o.lat, lng: o.lng };
};
const oneOf = (v, list, label) => { need(list.includes(v), 'Invalid value: {field}', 400, { field: label }); return v; };
// For things recorded without signal, the phone tells how many milliseconds ago they happened.
const DAY = 86400_000, MAX_LATE = 3 * DAY;
const lateness = (v, max = MAX_LATE) => {
  if (v === undefined) return 0;
  need(Number.isFinite(v) && v <= max, 'Too old');
  return Math.max(0, Math.round(v));
};
const headcount = (v = 1) => { need(Number.isInteger(v) && v >= 1 && v <= 500, 'Invalid number of people'); return v; };
const PHONE = /^[+\d][\d\s/()-]{5,}$/;
const emailOf = (v) => {
  const s = text(v, 200, 'e-mail address', true).toLowerCase();
  need(/^[^\s@<>"(),:;\\]+@[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(s), 'Invalid e-mail address');
  return s;
};
const passwordOf = (v) => {
  need(typeof v === 'string' && v.length >= 10, 'The password needs at least 10 characters');
  need(v.length <= 200, 'Too long: {field} (max. {max} characters)', 400, { field: 'password', max: 200 });
  return v;
};
const gzip = promisify(gzipCb), gunzip = promisify(gunzipCb);
const KEEP_DELETED = 30 * DAY; // until then the site operator can bring back a deleted search
const KEEP_CLOSED = 365 * DAY; // personal data must not stay forever
// Date of the current terms and privacy notice (public/js/legal.js). Change it when they change, and everybody is asked again.
export const TERMS = '2026-12-28';
const IDLE_MS = 365 * DAY; // a device not used for this long is signed out
const QUIET = 2;
const isStaff = (role) => role === 'admin' || role === 'moderator';
const byAdmin = (role) => role === 'admin' || role === 'family'; // only admins give and take these

export async function createApp({ dataDir, adminKey, httpsUrl = '', lang = 'en', privacy = 'balanced', mail = null, pusher = null, lan = null, now = Date.now, weather = fetchWeather, limits = true, backups = false, operator = {}, load = createLoad({ log: (s) => console.warn(new Date().toISOString(), s) }) }) {
  if (!PRESETS[privacy]) throw new Error(`Unknown privacy preset: ${privacy}`);
  const photoDir = path.join(dataDir, 'photos');
  const archiveDir = path.join(dataDir, 'archives');
  for (const d of [photoDir, archiveDir]) await mkdir(d, { recursive: true });
  const db = openDb(path.join(dataDir, 'db.sqlite'));
  regrid(db);
  const streams = new Set(); // { res, caseId, userId, token }
  const rooms = new Map(); // case id → the streams watching it, and what they were told last
  const tr = translator(lang);
  // The site may live under a path of its own, such as https://example.org/search. The proxy in front takes the path off.
  const site = httpsUrl ? { host: new URL(httpsUrl).host, url: httpsUrl.replace(/\/+$/, '') } : null;
  const siteOf = (req, res) => (site?.host === req.headers.host ? site.url : `${res.secure || req.headers['x-forwarded-proto'] === 'https' ? 'https' : 'http'}://${req.headers.host}`);
  if (mail && !httpsUrl) throw new Error('Set HTTPS_URL too: links in e-mails need the address of the site');

  // ---- permissions ----
  // The site operator is admin everywhere; everyone else has a separate role in each search.
  const roleOf = (user, cid) => {
    if (!user) return null;
    if (user.admin) return 'admin';
    return db.get('SELECT role FROM roles WHERE case_id=? AND user_id=?', cid, user.id)?.role ?? null;
  };
  // A deleted search does not exist for anyone but the site operator, who can still restore it.
  const getCase = (cid, user = null) => {
    const c = db.get('SELECT * FROM cases WHERE id=?', cid);
    need(c && (!c.deleted_t || user?.admin), 'No such search', 404);
    return c;
  };
  const log = (cid, user, what, detail = '', target = null) => db.insert('log', { case_id: cid, user_id: user.id, target_id: target, text: what, detail, t: now() });

  // ---- what a given person may see ----
  const PIN = 'SELECT p.*, (SELECT COUNT(*) FROM pins x WHERE x.same_as=p.id) AS same, u.name AS author, u.avatar, u.phone FROM pins p JOIN people u ON u.id=p.user_id';
  const MSG = 'SELECT m.*, u.name AS author, u.avatar FROM messages m JOIN people u ON u.id=m.user_id';
  // Place, text and photo of "found" and team-only reports go to the team and the author only.
  // staff: 0 = public, 1 = team only (others learn that somebody was found), QUIET = nobody else learns anything.
  const pinView = ({ user_id, case_id, author, avatar, phone, checked, state, same_as, files, ...p }, user, staff, can) => {
    const mine = user?.id === user_id;
    if (same_as && !staff && !mine) return null; // the report it was merged into says it
    if (!staff && !mine && (!can.reports || (can.review && (p.status === 'done' ? !checked : p.status !== 'verified') && p.type !== 'found' && !SAFETY.includes(p.type)))) return null;
    if (p.staff && !staff && !mine) {
      return p.type === 'found' && p.staff !== QUIET ? { id: p.id, type: p.type, status: p.status, t: p.t, hidden: true } : null;
    }
    if (files) { // the first picture stands for the report in the lists
      const all = [p.photo, ...filesOf({ files })].filter(Boolean), first = all.find((f) => !f.endsWith('.mp4')) ?? null;
      p = { ...p, photo: first, files: all.filter((f) => f !== first) };
    }
    return { ...p, staff: !!p.staff, quiet: p.staff === QUIET, mine, waiting: mine && !staff && can.review && p.status === 'open' && !SAFETY.includes(p.type) && p.type !== 'found', author: can.names ? author : null, avatar: can.names ? avatar : null, ...(state && (staff || mine) ? { state } : {}), ...(staff ? { phone, user_id, same_as } : {}) };
  };
  const msgView = ({ case_id, user_id, ...m }, user, staff, roles) => ({
    ...m, staff: !!m.staff, mine: user_id === user.id, role: roles.get(user_id) ?? null, ...(staff ? { user_id } : {}),
  });
  const roleMap = (cid) => new Map(db.all("SELECT user_id, role FROM roles WHERE case_id=? AND role IN ('admin','moderator')", cid).map((r) => [r.user_id, r.role]));
  const claimView = (user, can) => ({ user_id, who, ...row }) => ({ ...row, who: can.names ? who : null, mine: !!user && user_id === user.id });
  const liveCount = (cid) => db.get('SELECT COALESCE(SUM(people),0) n FROM sessions WHERE case_id=? AND ended IS NULL AND last_t>?', cid, now() - LIVE_MS).n;

  // What a request looks like to the person who got it: one they missed still stands until somebody takes it. others: so many are going already.
  const askedOf = (n, o) => {
    if (!o || !['sent', 'accepted', 'missed'].includes(o.status) || (o.status === 'missed' && n.status !== 'open')) return null;
    return { id: o.id, status: o.status === 'missed' ? 'sent' : o.status, t: o.t, until: o.status === 'missed' ? null : o.until, checking: !!o.checking, others: db.get("SELECT COUNT(*) n FROM orders WHERE need_id=? AND user_id<>? AND status='accepted'", n.id, o.user_id).n };
  };
  // The last request of somebody, with the one they are busy with first.
  const orderOf = (cid, userId, own) => {
    const o = db.get(`SELECT o.id, o.need_id, n.kind, n.text, n.lat, n.lng, n.area_id, o.status, o.t, o.changed_t, o.until, o.checking, n.status AS need FROM orders o JOIN needs n ON n.id=o.need_id
      WHERE o.case_id=? AND o.user_id=? ORDER BY o.status IN ('sent','accepted') DESC, o.changed_t DESC, o.rowid DESC LIMIT 1`, cid, userId);
    if (!o) return null;
    const { need: state, ...rest } = o, late = own && o.status === 'missed';
    return late && state !== 'open' ? null : { ...rest, checking: !!o.checking, status: late ? 'sent' : o.status };
  };

  const views = {
    case: (cid, user, staff, can) => { const c = getCase(cid, user); return { ...caseView(c, can, staff), layers: layersOf(c, privacy), ...(mayThank(db, c, user, staff) ? { thanks: true } : {}) }; },
    settings: (cid, user, staff) => { if (!staff) return null; const c = getCase(cid, user); return { ...settingsOf(c, privacy), ...(c.outcome ? { outcome: c.outcome } : {}) }; },
    // Without who the author is to me, because people with the same rights share it.
    rules: (cid, user, staff, can) => {
      const { pinned, ...r } = rulesOf(getCase(cid, user)), m = can.chat && pinned && db.get(`${MSG} WHERE m.id=? AND m.case_id=? AND m.staff=0`, pinned, cid);
      return { ...r, pinned: m ? { id: m.id, author: m.author, text: m.text, photo: m.photo, lat: m.lat, lng: m.lng, t: m.t } : null };
    },
    // Who may not write or report for a while: the team sees all of them, everybody else only themselves.
    mutes: (cid, user, staff) => (!user ? [] : db.all('SELECT q.user_id, u.name, q.chat, q.pins FROM mutes q JOIN people u ON u.id=q.user_id WHERE q.case_id=? AND (q.chat>? OR q.pins>?) AND (? OR q.user_id=?) ORDER BY u.name', cid, now(), now(), staff ? 1 : 0, user.id)),
    pins: (cid, user, staff, can) => db.all(`${PIN} WHERE p.case_id=? ORDER BY p.t DESC`, cid).map((p) => pinView(p, user, staff, can)).filter(Boolean),
    // Links and notes can give the place away. A phone number stays: strangers need somebody to call.
    resources: (cid, user, staff, can) => (!can.details ? [] : db.all('SELECT id,kind,title,value,staff,t FROM resources WHERE case_id=? AND (staff=0 OR ?) ORDER BY t', cid, staff ? 1 : 0).filter((r) => can.place || r.kind === 'phone')
      .map((r) => ({ ...r, staff: !!r.staff }))),
    areas: (cid, user, staff, can) => (!can.ground ? [] : db.all('SELECT a.id,a.name,a.polygon,a.status,a.user_id,u.name AS who FROM areas a LEFT JOIN people u ON u.id=a.user_id WHERE a.case_id=? AND (? OR a.user_id=?) ORDER BY a.t', cid, can.jobs ? 1 : 0, user?.id ?? '')
      .map((a) => ({ ...a, polygon: JSON.parse(a.polygon) })).map(claimView(user, can))),
    // Every zone tells where the search is. Where somebody might be found is only for those who may see what was searched.
    zones: (cid, user, staff, can) => (!user || !can.zones ? [] : db.all('SELECT id,kind,name,note,polygon,t FROM zones WHERE case_id=? ORDER BY t', cid)
      .filter((z) => can.ground || z.kind !== 'likely').map((z) => ({ ...z, polygon: JSON.parse(z.polygon) }))),
    grounds: (cid, user, staff, can) => (!can.ground ? [] : db.all("SELECT id,user_id,polygon,people,note,status,t FROM grounds WHERE case_id=? AND (status='verified' OR ? OR user_id=?) ORDER BY t DESC", cid, staff ? 1 : 0, user?.id ?? ''))
      .map(({ user_id, ...g }) => ({ ...g, polygon: JSON.parse(g.polygon), mine: user_id === user?.id })),
    tasks: (cid, user, staff, can) => (!can.ground ? [] : db.all('SELECT k.id,k.text,k.status,k.user_id,u.name AS who FROM tasks k LEFT JOIN people u ON u.id=k.user_id WHERE k.case_id=? AND (? OR k.user_id=?) ORDER BY k.t', cid, can.jobs ? 1 : 0, user?.id ?? '')
      .map(claimView(user, can))),
    // Offers contain contact details: the team sees all of them, everyone else only their own.
    offers: (cid, user, staff) => (user ? db.all(`SELECT o.*, u.name, u.avatar FROM offers o JOIN people u ON u.id=o.user_id WHERE o.case_id=:c ${staff ? '' : 'AND o.user_id=:u'} ORDER BY o.t DESC`, staff ? { c: cid } : { c: cid, u: user.id })
      .map(({ case_id, user_id, ...o }) => ({ ...o, ...(staff ? { with: user_id } : {}), ready: !!o.ready, mine: user_id === user.id, order: orderOf(cid, user_id, user_id === user.id) })) : []),
    // The team sees everything about its needs. Those who see the tasks see what is still needed and how many are going, never who; others only what they were asked to do.
    needs: (cid, user, staff, can) => (!user ? [] : db.all('SELECT * FROM needs WHERE case_id=? ORDER BY t DESC', cid).map(({ case_id, user_id, told, polygon, ...n }) => ({
      ...n, ...(polygon ? { polygon: JSON.parse(polygon) } : {}), going: db.get("SELECT COUNT(*) n FROM orders WHERE need_id=? AND status='accepted'", n.id).n, mine: askedOf(n, db.get('SELECT * FROM orders WHERE need_id=? AND user_id=?', n.id, user.id)),
      ...(staff ? { people: db.all(`SELECT o.id, o.user_id AS "with", o.status, o.t, o.changed_t, o.until, o.checking, o.lat, o.lng, o.at_t, u.name, u.avatar, u.phone, f.id AS offer
        FROM orders o JOIN people u ON u.id=o.user_id LEFT JOIN offers f ON f.case_id=o.case_id AND f.user_id=o.user_id AND f.ready=1 WHERE o.need_id=? ORDER BY o.changed_t DESC`, n.id).map((o) => ({ ...o, checking: !!o.checking })) } : {}),
    })).filter((n) => staff || n.mine || (n.status !== 'done' && seesNeeds(can)))),
    team: (cid, user, staff) => (staff
      ? db.all('SELECT r.user_id,r.role,u.name,u.avatar,u.phone,a.email IS NOT NULL AS account FROM roles r JOIN people u ON u.id=r.user_id JOIN users a ON a.id=r.user_id WHERE r.case_id=? ORDER BY r.role,u.name', cid) : []),
    stats: (cid) => ({
      live: liveCount(cid),
      helpers: db.get('SELECT COALESCE(SUM(p),0) n FROM (SELECT MAX(people) p FROM sessions WHERE case_id=? AND last_t IS NOT NULL GROUP BY user_id)', cid).n
        + db.get("SELECT COALESCE(SUM(people),0) n FROM grounds WHERE case_id=? AND status='verified'", cid).n,
      meters: Math.round(db.get('SELECT COALESCE(SUM(meters),0) n FROM sessions WHERE case_id=? AND off=0', cid).n),
      cells: db.get('SELECT COUNT(*) n FROM cells WHERE case_id=?', cid).n,
    }),
  };

  // Everyone on the ground. `n` is a short key for position updates; user_id never leaves the server except for the team.
  const searchersOf = (cid) => db.all(
    `SELECT s.rowid AS n, s.id, s.user_id, s.mode, s.people, s.started, s.meters, s.last_t, s.lat, s.lng, s.acc, s.battery, u.name, u.avatar, u.phone, a.email IS NOT NULL AS account
     FROM sessions s JOIN people u ON u.id=s.user_id JOIN users a ON a.id=s.user_id WHERE s.case_id=? AND s.ended IS NULL AND s.last_t>? ORDER BY s.started`, cid, now() - LOST_MS);
  const searcherView = (s, kind) => ({
    n: s.n, id: s.id, mode: s.mode, people: s.people, started: s.started, meters: Math.round(s.meters), t: s.last_t, lat: s.lat, lng: s.lng, acc: s.acc,
    live: s.last_t > now() - LIVE_MS, name: kind === 'visitor' ? null : s.name, avatar: kind === 'visitor' ? null : s.avatar,
    ...(kind === 'team' ? { user_id: s.user_id, account: s.account, phone: s.phone, battery: s.battery } : {}),
  });
  // Viewers of one kind get the same bytes, so these are only made once however many are watching.
  const kindOf = (user, staff, can) => { if (staff) return 'team'; if (!can.people) return 'own'; return can.names ? 'joined' : 'visitor'; };

  // ---- live stream ----
  const MAX_BACKLOG = 2_000_000; // a phone that cannot keep up is cut off; it reconnects and loads everything again
  const write = (s, chunk) => { if (s.res.writableLength > MAX_BACKLOG) s.res.destroy(); else s.res.write(chunk); };
  const frame = (event, data) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  const push = (s, event, data) => write(s, frame(event, data));
  const canSee = (c, user, role) => access(c, levelOf(user, role), privacy, role === 'family');
  // The reader fetches the list again; it is not sent, because it is put together for each person.
  const arrived = (users) => { const to = new Set(users); for (const s of streams) if (to.has(s.userId)) push(s, 'notice', {}); };
  const notify = createNotifier({ db, pusher, now, canSee, roleOf, arrived });
  // Who is behind a connection is remembered until somebody's profile, rights or a search changes.
  const audience = (s) => {
    if (s.epoch !== db.epoch()) {
      const c = db.get('SELECT * FROM cases WHERE id=?', s.caseId), user = s.userId ? db.get('SELECT * FROM users WHERE id=?', s.userId) : null, role = roleOf(user, s.caseId);
      Object.assign(s, { epoch: db.epoch(), user, role, staff: isStaff(role), can: c && (!c.deleted_t || user?.admin) ? canSee(c, user, role) : {} });
      s.kind = kindOf(user, s.staff, s.can);
      s.rights = `${!!user} ${s.staff} ${JSON.stringify(s.can)}`;
    }
    return s;
  };
  const watching = (cid) => rooms.get(cid)?.streams ?? new Set();
  const eachStream = (cid, fn) => { for (const s of [...watching(cid)]) { const { user, staff, role, can } = audience(s); fn(s, user, staff, role, can); } };
  // These lists mark what belongs to the viewer; people without anything in them share the same copy.
  const PERSONAL = ['pins', 'areas', 'tasks', 'grounds', 'offers', 'needs', 'mutes'];
  const changed = (cid, ...kinds) => {
    if (!watching(cid).size) return;
    for (const k of kinds) {
      const own = new Set(PERSONAL.includes(k) ? db.all(`SELECT DISTINCT user_id FROM ${k === 'needs' ? 'orders' : k} WHERE case_id=?`, cid).map((r) => r.user_id) : k === 'case' && db.get('SELECT outcome FROM cases WHERE id=?', cid)?.outcome === 'alive' ? helpers(db, cid) : []), made = new Map();
      eachStream(cid, (s, user, staff, role, can) => {
        const make = () => frame(k, views[k](cid, user, staff, can));
        if (own.has(s.userId)) { write(s, make()); return; }
        if (!made.has(s.rights)) made.set(s.rights, make());
        write(s, made.get(s.rights));
      });
    }
  };
  // Looking for somebody can change the same lists many times within a moment. The viewers get the outcome once.
  const later = new Map();
  const soon = (cid, ...kinds) => {
    if (!watching(cid).size) return;
    if (!later.has(cid)) { later.set(cid, new Set()); setTimeout(() => { const all = later.get(cid); later.delete(cid); if (!closed) changed(cid, ...all); }, 100).unref(); }
    for (const k of kinds) later.get(cid).add(k);
  };
  let closed = false;
  const dispatch = createDispatch({ db, now, id, notify, shown: (u) => shown(u), roleOf, changed: soon, need });
  const reloadAll = (cid) => eachStream(cid, (s) => push(s, 'reload', {}));
  const roleChanged = (cid, userId) => eachStream(cid, (s, user) => { if (user?.id === userId) push(s, 'reload', {}); });

  // Movement: compared with what the viewers were told last, and only the difference is sent.
  // The more people there are, the less often: with 2000 searchers every 20 seconds.
  const deg = (v) => Math.round(v * 1e5); // about a meter
  const sameRow = (a, b, kind) => a.live === b.live && a.name === b.name && a.avatar === b.avatar && a.phone === b.phone && a.account === b.account
    && (kind !== 'team' || Math.ceil((a.battery ?? 100) / 5) === Math.ceil((b.battery ?? 100) / 5));
  const tick = (cid) => {
    const room = rooms.get(cid);
    if (!room) return;
    room.timer = null;
    forget(cid);
    const rows = searchersOf(cid).map((r) => ({ ...r, live: r.last_t > now() - LIVE_MS })), before = room.rows, next = new Map(rows.map((r) => [r.id, r]));
    room.rows = next;
    room.count = rows.length;
    const cells = [...room.cells.values()], made = new Map(), stats = frame('stats', views.stats(cid)), news = stats !== room.stats;
    room.cells.clear();
    room.stats = stats;
    let covered = '';
    if (cells.length) {
      const flat = [];
      let px = 0, py = 0;
      for (const [x, y, passes] of cells) { flat.push(x - px, y - py, passes); px = x; py = y; }
      covered = frame('cells', { t: now(), c: flat });
    }
    const movement = (kind) => {
      if (!before) return frame('searchers', rows.map((r) => searcherView(r, kind)));
      const set = [], at = [], gone = [...before.values()].filter((r) => !next.has(r.id)).map((r) => r.n);
      let origin = null;
      for (const r of rows) {
        const old = before.get(r.id);
        if (!old || !sameRow(old, r, kind)) set.push(searcherView(r, kind));
        else if (old.last_t !== r.last_t) {
          origin ??= [deg(r.lat), deg(r.lng)];
          at.push(r.n, deg(r.lat) - origin[0], deg(r.lng) - origin[1], Math.round(r.meters));
        }
      }
      return set.length || at.length || gone.length ? frame('moved', { t: now(), set, gone, origin, at }) : '';
    };
    const send = (s) => {
      if (!room.streams.has(s)) return;
      const { kind, user, can } = audience(s);
      if (kind === 'own') {
        const mine = user ? rows.filter((r) => r.user_id === user.id) : [];
        if (mine.length || s.hadOwn) push(s, 'searchers', mine.map((r) => searcherView(r, 'joined')));
        s.hadOwn = !!mine.length;
      } else {
        if (!made.has(kind)) made.set(kind, movement(kind));
        if (made.get(kind)) write(s, made.get(kind));
      }
      if (covered && can.ground) write(s, covered);
      if (news) write(s, stats);
    };
    // In small groups, so requests get their turn in between: 2000 viewers are served within 5 seconds.
    const list = [...room.streams], go = (i) => { for (const s of list.slice(i, i + 40)) send(s); if (i + 40 < list.length) setTimeout(go, 100, i + 40).unref(); };
    go(0);
  };
  const calm = (people) => Math.min(20_000, Math.max(2000, people * 10));
  const crowd = () => [...rooms.values()].reduce((n, r) => n + r.count, 0); // everybody who is followed, in every search
  // walking: just new positions, for which the ready lists may be a little old until the next update.
  const moved = (cid, walking = false) => {
    const room = rooms.get(cid);
    if (!walking) forget(cid);
    if (room) room.timer ??= setTimeout(tick, load.news(calm(room.count)), cid).unref();
    else forget(cid);
  };
  const enter = (s) => {
    streams.add(s);
    if (!rooms.has(s.caseId)) rooms.set(s.caseId, { streams: new Set(), rows: null, cells: new Map(), count: 0, stats: '', timer: null });
    rooms.get(s.caseId).streams.add(s);
  };
  const leave = (s) => {
    streams.delete(s);
    const room = rooms.get(s.caseId);
    room?.streams.delete(s);
    if (room && !room.streams.size) { clearTimeout(room.timer); rooms.delete(s.caseId); }
  };
  // Somebody went out and has not been heard of for half an hour: an empty battery, or an accident. Told once for each silence.
  // The team gets one notification for all of them, which says how many there are, and at most one in ten minutes.
  const missed = new Map(), owed = new Set(), toldTeam = new Map();
  const silent = () => {
    const rows = db.all('SELECT id, case_id, user_id, COALESCE(last_t, started) AS last_t FROM sessions WHERE ended IS NULL AND COALESCE(last_t, started)<? AND COALESCE(last_t, started)>?', now() - SILENT, now() - SILENT - 10 * 60_000);
    const open = (cid) => db.get("SELECT * FROM cases WHERE id=? AND status='active' AND deleted_t IS NULL", cid);
    for (const s of rows) {
      if (missed.get(s.id) === s.last_t) continue;
      missed.set(s.id, s.last_t);
      const c = open(s.case_id);
      if (!c) continue;
      owed.add(c.id);
      notify.tell(c, { topic: 'mine', to: s.user_id, text: 'We have not heard from you for half an hour. If you are done, finish the search in the app.', tag: `silent-${s.id}` });
    }
    for (const cid of owed) {
      if (now() - (toldTeam.get(cid) ?? 0) < 10 * 60_000) continue;
      owed.delete(cid);
      const c = open(cid), m = c && notify.quiet(cid);
      if (!m) continue;
      toldTeam.set(cid, now());
      notify.tell(c, m);
    }
    if (missed.size > 5000) missed.clear();
  };
  const beat = setInterval(() => {
    const ping = frame('ping', now());
    for (const s of [...streams]) write(s, ping);
    for (const cid of rooms.keys()) moved(cid, true); // this is how people who lost signal turn grey
    silent();
    dispatch.sweep();
  }, 15_000).unref();

  // ---- rate limits ----
  const buckets = new Map();
  const limit = (key, max, perMs) => {
    if (!limits) return;
    const t = Date.now(), b = buckets.get(key) ?? { n: max, t };
    b.n = Math.min(max, b.n + ((t - b.t) / perMs) * max);
    b.t = t;
    if (buckets.size > 50_000) buckets.clear();
    buckets.set(key, b);
    need(b.n >= 1, 'Too many requests, wait a moment.', 429);
    b.n -= 1;
  };

  // ---- helpers ----
  const giveToken = (res, userId, req) => {
    const token = id(32);
    db.insert('tokens', { token: hash(token), user_id: userId, device: deviceName(req.headers['user-agent']), last_t: now() });
    res.setHeader('Set-Cookie', `st=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=31536000${res.secure ? '; Secure' : ''}`);
  };
  // Signing out also cuts the live connections of that device.
  const dropTokens = (list) => {
    for (const k of list) {
      db.run('DELETE FROM tokens WHERE token=?', k);
      for (const s of streams) if (s.token === k) s.res.end();
    }
  };
  const tokensOf = (userId, except = '') => db.all('SELECT token FROM tokens WHERE user_id=? AND token<>?', userId, except).map((r) => r.token);
  const reserved = (name) => need(!/^(anonymous|névtelen)/i.test(name), 'This name is reserved. Choose anonymous mode if you don’t want to give your name.');
  const newLink = (row, ms) => {
    const code = id(18);
    db.run('DELETE FROM links WHERE expires<?', now());
    db.insert('links', { code: hash(code), t: now(), expires: now() + ms, ...row });
    return code;
  };
  // Failing to send must not reveal anything or break the request, so it is only logged.
  const mailLater = (m) => { mail?.(m).catch((e) => console.error(new Date().toISOString(), 'E-mail not sent:', e.message)); };
  const sendVerify = (u) => {
    if (!mail) return;
    const code = newLink({ kind: 'verify', user_id: u.id, email: u.email }, 3 * 86400_000);
    mailLater({ to: u.email, subject: tr('Confirm your e-mail address'), text: `${tr('Open this link to confirm your address:')}\n\n${httpsUrl}/join/${code}\n\n${tr('If you did not ask for this, ignore this message.')}` });
  };
  const freeEmail = (email, me) => need(!db.get('SELECT 1 FROM users WHERE email=? AND id<>?', email, me), 'This e-mail address already has an account. Sign in.', 409);
  const meView = (u) => ({ id: u.id, num: u.num, email: u.email ?? null, verified: !!u.verified, name: u.name, anon: !!u.anon, avatar: u.avatar, phone: u.phone, admin: !!u.admin, terms: u.terms === TERMS });
  // Links that sign somebody in, or let somebody in, must not outlive the password they were made with.
  const dropLinks = (userId) => db.run("DELETE FROM links WHERE user_id=? AND kind IN ('device','operator')", userId);
  const stopSessions = (cid, userId = null) => db.run('UPDATE sessions SET ended=? WHERE case_id=? AND ended IS NULL AND (? IS NULL OR user_id=?)', now(), cid, userId, userId);
  // A picture can be used once, by the person who uploaded it. Otherwise somebody could attach another person's
  // picture to something of their own, and delete it together with that. `old`: what is there already.
  const photoOf = (v, user, old = null) => {
    if (!v) return null;
    if (v === old) return v;
    need(typeof v === 'string' && db.run('DELETE FROM uploads WHERE photo=? AND user_id=?', v, user.id).changes, 'No such photo');
    return v;
  };
  // It is gone before the answer goes out: nobody can get a picture any more that was said to be deleted.
  const dropPhoto = (f) => { if (f) try { unlinkSync(path.join(photoDir, f)); } catch (e) { console.error('Could not delete photo:', e.message); } };
  // Anything else about the person, in the order the team wants: { label, value, photo, staff }. The whole list is sent at once.
  const MAX_FACTS = 50;
  const factsOf = (list, user, old = '[]') => {
    if (list === undefined) return old;
    const name = 'other details', had = factPhotos({ facts: old });
    need(Array.isArray(list) && list.length <= MAX_FACTS && list.every((x) => x && typeof x === 'object'), 'Invalid value: {field}', 400, { field: name });
    const facts = list.map((x) => ({ label: text(x.label, 100, 'name of the detail', true), value: text(x.value, 2000, 'value'), photo: x.photo || null, staff: !!x.staff }));
    need(facts.every((x) => x.value || x.photo), 'Missing field: {field}', 400, { field: 'value' });
    // Pictures come last, because taking one uses it up.
    for (const x of facts) if (!had.includes(x.photo)) x.photo = photoOf(x.photo, user);
    return JSON.stringify(facts);
  };
  const traitsOf = (list, old = '[]') => {
    if (list === undefined) return old;
    const ids = cleanTraits(list);
    need(ids, 'Invalid value: {field}', 400, { field: 'state' });
    return JSON.stringify(ids);
  };
  const dangerFrom = (d, old = '{}') => {
    if (d === undefined) return old;
    need(d && Array.isArray(d.is), 'Invalid value: {field}', 400, { field: 'danger' });
    const is = [...new Set(d.is.map((x) => oneOf(x, DANGER, 'danger')))];
    return is.length ? JSON.stringify({ is, by: oneOf(d.by, Object.keys(SOURCES), 'source'), out: d.out === true }) : '{}';
  };
  // Nobody is sent, called or let out to somebody who may be dangerous. The team can still go where the police wants them.
  const safe = (c) => need(!held(c), 'This person may be dangerous, so nobody should go out now. If you see them, keep away and call 112.', 409);
  const caseFields = (b, user, old) => {
    const seen = b.seen_at ?? old?.seen_at;
    need(Number.isFinite(seen) && seen <= now() + 60_000, 'Invalid time last seen');
    const rawAge = b.age === undefined ? old?.age ?? null : b.age;
    const age = rawAge === null || rawAge === '' ? null : Number(rawAge);
    need(age === null || (Number.isInteger(age) && age >= 0 && age <= 120), 'Invalid age');
    const pos = position({ lat: b.seen_lat ?? old?.seen_lat, lng: b.seen_lng ?? old?.seen_lng });
    const f = (k, max, label, req) => text(b[k] ?? old?.[k], max, label, req);
    return {
      name: f('name', 80, 'name', true), age, photo: b.photo === undefined ? old?.photo ?? null : photoOf(b.photo, user, old?.photo),
      description: f('description', 3000, 'description'), clothing: f('clothing', 600, 'clothing'), health: f('health', 600, 'health'),
      seen_at: seen, seen_lat: pos.lat, seen_lng: pos.lng, seen_place: f('seen_place', 200, 'place last seen'),
      police_ref: f('police_ref', 80, 'police case number'), facts: factsOf(b.facts, user, old?.facts),
      traits: traitsOf(b.traits, old?.traits), danger: dangerFrom(b.danger, old?.danger),
    };
  };

  // ---- endpoints ----
  // opts.user: must have joined; opts.staff / opts.caseAdmin: role in this search; opts.open: only while the search is active
  const routes = [];
  const on = (method, pattern, opts, fn) => routes.push({ method, re: new RegExp(`^${pattern.replace(/:(\w+)/g, '(?<$1>[\\w-]+)')}$`), opts, fn });

  // Approved searches that ended with somebody found, also those deleted since.
  const COUNTS = "status='found' AND listed=1 AND demo=0";
  const foundSoFar = () => db.get(`SELECT (SELECT count(*) FROM cases WHERE ${COUNTS}) + coalesce((SELECT n FROM totals WHERE name='found'), 0) AS n`).n;
  on('GET', '/api/config', {}, () => ({ found: foundSoFar(), push: pusher?.info ?? {}, httpsUrl, mail: !!mail, lanPort: lan?.port ?? null, terms: TERMS, grid: GRID, operator, traits: TRAITS.map(({ id, group, label }) => ({ id, group, label })), sources: Object.entries(SOURCES).map(([id, label]) => ({ id, label })) }));
  on('GET', '/api/me', {}, ({ user }) => (user ? meView(user) : { id: null }));
  on('POST', '/api/me', {}, ({ req, user, body, res, ip }) => {
    const anon = body.anon ? 1 : 0, phone = text(body.phone, 30, 'phone number');
    const name = text(body.name, 40, 'name', !anon);
    reserved(name);
    need(!phone || PHONE.test(phone), 'Invalid phone number');
    need(user || !body.avatar, 'No such photo');
    if (!user) {
      need(body.terms === TERMS, 'Accept the terms first', 428);
      limit(`new:${ip}`, 1000, 3600_000); // hundreds of phones can share one address in a mobile network
      user = { id: id(), num: randomInt(1000, 10000), admin: 0 };
      db.insert('users', { id: user.id, num: user.num, t: now(), terms: TERMS, terms_t: now() });
      giveToken(res, user.id, req);
    }
    const avatar = photoOf(body.avatar, user, user.avatar);
    db.run('UPDATE users SET name=?, anon=?, phone=?, avatar=? WHERE id=?', name, anon, phone, avatar, user.id);
    if (user.avatar && user.avatar !== avatar) dropPhoto(user.avatar);
    for (const { case_id } of db.all('SELECT case_id FROM sessions WHERE user_id=? AND ended IS NULL', user.id)) moved(case_id);
    return meView({ terms: TERMS, ...user, name, anon, phone, avatar });
  });
  on('POST', '/api/me/terms', { user: true }, ({ user, body }) => {
    need(body.terms === TERMS, 'Accept the terms first', 428);
    db.run('UPDATE users SET terms=?, terms_t=? WHERE id=?', TERMS, now(), user.id);
    return meView({ ...user, terms: TERMS });
  });
  // Everything stored about somebody, for themselves.
  on('GET', '/api/me/data', { user: true }, ({ user, res }) => {
    res.setHeader('Content-Disposition', 'attachment; filename="my-data.json"');
    const { pass, ...profile } = db.get('SELECT * FROM users WHERE id=?', user.id), mine = (table) => db.all(`SELECT * FROM ${table} WHERE user_id=?`, user.id);
    return {
      profile, devices: db.all('SELECT device, last_t FROM tokens WHERE user_id=?', user.id), roles: mine('roles'), reports: mine('pins'), messages: mine('messages'), private_messages: db.all('SELECT * FROM direct WHERE with_id=? OR user_id=?', user.id, user.id), notices: mine('notices'), read: mine('reads'), offers: mine('offers'), requests: mine('orders'), helped: mine('helped'), needs: mine('needs'), grounds: mine('grounds'), notifications: mine('follows'), nearby: mine('nearby'),
      searches: mine('sessions').map((s) => ({ ...s, points: db.all('SELECT t, lat, lng, acc FROM points WHERE session_id=? ORDER BY t', s.id) })),
    };
  });
  // The notification centre.
  // Every private conversation somebody has part in, newest first, for the place where no search is open. The team's are seen from the team's side.
  const allTalks = (user) => {
    const rows = db.all(`SELECT d.case_id, d.with_id, MAX(d.t) t, d.team, d.text, SUM(d.t>COALESCE(r.t,0) AND d.team=(d.with_id=:u)) unread, c.name AS case_name, w.name, w.avatar
      FROM direct d JOIN cases c ON c.id=d.case_id AND c.status='active' AND c.deleted_t IS NULL JOIN people w ON w.id=d.with_id LEFT JOIN roles x ON x.case_id=d.case_id AND x.user_id=:u
      LEFT JOIN reads r ON r.user_id=:u AND r.case_id=d.case_id AND r.what=d.with_id
      WHERE COALESCE(x.role,'')<>'blocked' AND (d.with_id=:u OR :admin OR x.role IN ('admin','moderator')) GROUP BY d.case_id, d.with_id ORDER BY MAX(d.t) DESC`, { u: user.id, admin: user.admin ? 1 : 0 });
    return rows.map(({ case_id, with_id, team, ...m }) => ({ case: case_id, with: with_id, ...m, team: !!team }));
  };
  on('GET', '/api/me/notices', { user: true }, ({ user, req }) => {
    const asked = new URL(req.url, 'http://x').searchParams.get('lang'), hu = asked ? asked === 'hu' : /^\s*hu\b/i.test(req.headers['accept-language'] ?? '');
    const list = notify.notices(user, translator(hu ? 'hu' : 'en')), talks = allTalks(user);
    return { notices: list, talks, unread: { notices: list.filter((n) => !n.read).length, messages: talks.reduce((n, x) => n + x.unread, 0) } };
  });
  on('POST', '/api/me/notices/read', { user: true }, ({ user, body }) => {
    need(Number.isFinite(body.until), 'Invalid value: {field}', 400, { field: 'until' });
    if (db.run('UPDATE notices SET read=1 WHERE user_id=? AND read=0 AND t<=?', user.id, body.until).changes) arrived([user.id]);
  });
  // notifications
  on('POST', '/api/me/push', { user: true }, ({ user, token, body }) => {
    limit(`push:${user.id}`, 60, 3600_000);
    const kind = oneOf(body.kind, Object.keys(pusher?.info ?? {}), 'kind'), lang = body.lang === 'hu' ? 'hu' : 'en';
    let keys = {};
    if (kind === 'web') {
      need(isPushService(body.address), 'Invalid value: {field}', 400, { field: 'address' });
      const size = (v) => (typeof v === 'string' && v.length < 200 ? Buffer.from(v, 'base64url').length : 0);
      need(size(body.p256dh) === 65 && size(body.auth) === 16, 'Invalid value: {field}', 400, { field: 'key' });
      keys = { p256dh: body.p256dh, auth: body.auth };
    } else {
      need(typeof body.address === 'string' && (kind === 'ios' ? /^[0-9a-f]{64,200}$/ : /^[\w:-]{50,400}$/).test(body.address), 'Invalid value: {field}', 400, { field: 'address' });
      keys = kind === 'ios' ? { sandbox: body.sandbox === true } : { actions: body.actions === true, reply: body.reply === true };
    }
    db.run('DELETE FROM pushes WHERE token=?', token); // one address for each device
    db.run('INSERT OR REPLACE INTO pushes(address,kind,keys,lang,user_id,token,t) VALUES(?,?,?,?,?,?,?)', body.address, kind, JSON.stringify(keys), lang, user.id, token, now());
    dispatch.wake();
  });
  on('DELETE', '/api/me/push', { user: true }, ({ token }) => { db.run('DELETE FROM pushes WHERE token=?', token); });
  on('GET', '/api/me/push', { user: true }, ({ user, token }) => ({ on: !!db.get('SELECT 1 FROM pushes WHERE token=?', token), nearby: db.get('SELECT lat, lng, km FROM nearby WHERE user_id=?', user.id) ?? null }));
  on('POST', '/api/me/nearby', { user: true }, ({ user, body }) => {
    if (body.km === null) { db.run('DELETE FROM nearby WHERE user_id=?', user.id); return; }
    const { lat, lng } = position(body), about = (x) => Math.round(x * 20) / 20;
    db.run('INSERT OR REPLACE INTO nearby VALUES(?,?,?,?)', user.id, about(lat), about(lng), oneOf(body.km, [10, 25, 50, 100], 'distance'));
  });
  on('GET', '/api/cases/:cid/follow', { user: true }, ({ c, user, role }) => ({ topics: notify.settings(c, user, role) }));
  on('POST', '/api/cases/:cid/follow', { user: true }, ({ c, user, role, body }) => {
    need(Array.isArray(body.topics), 'Invalid value: {field}', 400, { field: 'topics' });
    notify.choose(c, user, role, body.topics);
    return { topics: notify.settings(c, user, role) };
  });
  on('POST', '/api/me/link', { user: true }, ({ user }) => {
    return { code: newLink({ kind: 'device', user_id: user.id }, 15 * 60_000) };
  });

  // ---- accounts ----
  // Helping needs no account. Registering turns the current guest into an account, so nothing is lost.
  on('POST', '/api/register', {}, async ({ req, res, user, token, body, ip }) => {
    limit(`register:${ip}`, 100, 3600_000);
    need(user || body.terms === TERMS, 'Accept the terms first', 428);
    need(!user?.email, 'You already have an account', 409);
    const email = emailOf(body.email), name = text(body.name, 40, 'name', true), password = passwordOf(body.password);
    reserved(name);
    const pass = await hashPassword(password);
    freeEmail(email, user?.id ?? '');
    let uid = user?.id;
    if (!uid) { uid = id(); db.insert('users', { id: uid, num: randomInt(1000, 10000), t: now(), terms: TERMS, terms_t: now() }); }
    db.run('UPDATE users SET name=?, email=?, pass=?, verified=0 WHERE id=?', name, email, pass, uid);
    if (token) dropTokens([token]);
    giveToken(res, uid, req);
    const u = db.get('SELECT * FROM users WHERE id=?', uid);
    sendVerify(u);
    return meView(u);
  });
  on('POST', '/api/login', {}, async ({ req, res, token, body, ip }) => {
    const email = text(body.email, 200, 'e-mail address', true).toLowerCase(), password = String(body.password ?? '').slice(0, 200);
    limit(`login:${ip}`, 100, 600_000);
    limit(`login:${email}`, 10, 600_000);
    const u = db.get('SELECT * FROM users WHERE email=?', email);
    need(await checkPassword(password, u?.pass), 'Wrong e-mail address or password', 403);
    if (token) dropTokens([token]);
    giveToken(res, u.id, req);
    return meView(u);
  });
  on('POST', '/api/logout', { user: true }, ({ res, token }) => {
    dropTokens([token]);
    res.setHeader('Set-Cookie', 'st=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0');
  });
  on('POST', '/api/forgot', {}, ({ body, ip }) => {
    const email = emailOf(body.email);
    limit(`forgot:${ip}`, 10, 3600_000);
    limit(`forgot:${email}`, 3, 3600_000);
    need(mail, 'This site can’t send e-mail. Ask its operator for a new password.', 409);
    const u = db.get('SELECT * FROM users WHERE email=?', email);
    if (!u) return; // the answer is the same, so it does not reveal who is registered
    const code = newLink({ kind: 'reset', user_id: u.id, email }, 3600_000);
    mailLater({ to: email, subject: tr('New password'), text: `${tr('Open this link within an hour to choose a new password:')}\n\n${httpsUrl}/join/${code}\n\n${tr('If you did not ask for this, ignore this message.')}` });
  });
  const confirmed = async (user, password) => {
    limit(`login:${user.email}`, 10, 600_000);
    need(await checkPassword(String(password ?? '').slice(0, 200), user.pass), 'Wrong password', 403);
  };
  on('POST', '/api/me/password', { user: true }, async ({ user, token, body }) => {
    need(user.email, 'Create an account first', 403);
    const next = passwordOf(body.password);
    await confirmed(user, body.old);
    db.run('UPDATE users SET pass=? WHERE id=?', await hashPassword(next), user.id);
    dropLinks(user.id);
    dropTokens(tokensOf(user.id, token));
  });
  on('POST', '/api/me/email', { user: true }, async ({ user, body }) => {
    need(user.email, 'Create an account first', 403);
    const email = emailOf(body.email);
    await confirmed(user, body.password);
    freeEmail(email, user.id);
    db.run('UPDATE users SET email=?, verified=0 WHERE id=?', email, user.id);
    db.run("DELETE FROM links WHERE user_id=? AND kind IN ('reset','verify')", user.id);
    sendVerify({ ...user, email });
    return meView({ ...user, email, verified: 0 });
  });
  on('POST', '/api/me/verify', { user: true }, ({ user }) => {
    limit(`verify:${user.id}`, 3, 3600_000);
    if (user.email && !user.verified) sendVerify(user);
  });
  on('GET', '/api/me/devices', { user: true }, ({ user, token }) => db.all('SELECT rowid AS id, token, device, last_t FROM tokens WHERE user_id=? ORDER BY last_t DESC', user.id)
    .map(({ token: k, ...d }) => ({ ...d, current: k === token })));
  on('DELETE', '/api/me/devices/:xid', { user: true }, ({ user, p }) => {
    const row = db.get('SELECT token FROM tokens WHERE rowid=? AND user_id=?', Number(p.xid), user.id);
    need(row, 'It is already gone', 404);
    dropTokens([row.token]);
  });
  on('DELETE', '/api/me', { user: true }, async ({ user, res, body }) => {
    if (user.email) await confirmed(user, body.password);
    const alone = db.get(`SELECT c.name FROM roles r JOIN cases c ON c.id=r.case_id WHERE r.user_id=? AND r.role='admin' AND c.status='active' AND c.deleted_t IS NULL
      AND NOT EXISTS (SELECT 1 FROM roles o WHERE o.case_id=c.id AND o.role='admin' AND o.user_id<>r.user_id)`, user.id);
    need(!alone, 'You are the only admin in the search for {name}. Hand it over or close it first.', 409, { name: alone?.name });
    const touched = db.all('SELECT case_id FROM roles WHERE user_id=? UNION SELECT case_id FROM sessions WHERE user_id=? UNION SELECT case_id FROM offers WHERE user_id=?', user.id, user.id, user.id);
    // Reports and messages stay under a number, because the search may depend on them. Everything personal goes.
    for (const { case_id } of db.all("SELECT DISTINCT case_id FROM orders WHERE user_id=? AND status IN ('sent','accepted')", user.id)) dispatch.drop(getCase(case_id, { admin: 1 }), user);
    db.tx(() => {
      db.run('DELETE FROM points WHERE session_id IN (SELECT id FROM sessions WHERE user_id=?)', user.id);
      db.run('UPDATE sessions SET ended=COALESCE(ended,?), lat=NULL, lng=NULL, anchor=NULL WHERE user_id=?', now(), user.id);
      for (const table of ['cell_users', 'roles', 'orders', 'offers', 'links', 'follows', 'nearby', 'notices', 'reads', 'helped', 'mutes']) db.run(`DELETE FROM ${table} WHERE user_id=?`, user.id);
      db.run('DELETE FROM direct WHERE with_id=?', user.id);
      db.run("UPDATE users SET name='', anon=1, avatar=NULL, phone='', admin=0, email=NULL, pass=NULL, verified=0 WHERE id=?", user.id);
    });
    dropPhoto(user.avatar);
    for (const { photo } of db.all('DELETE FROM uploads WHERE user_id=? RETURNING photo', user.id)) dropPhoto(photo); // sent, but not used in anything yet
    dropTokens(tokensOf(user.id));
    for (const { case_id } of touched) reloadAll(case_id);
    res.setHeader('Set-Cookie', 'st=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0');
  });
  on('POST', '/api/admin', { user: true }, ({ user, body, ip }) => {
    limit(`admin:${ip}`, 5, 600_000);
    need(timingSafeEqual(Buffer.from(hash(String(body.key ?? ''))), Buffer.from(hash(adminKey))), 'Wrong key', 403);
    db.run('UPDATE users SET admin=1 WHERE id=?', user.id);
    return meView({ ...user, admin: 1 });
  });
  // Operators can see and change everything, so an invitation works once, for a day, and only with an account.
  // Whoever has the key can always get back in, so nobody can lock out the owner of the server.
  const onlyOperator = (user) => need(user.admin, 'Only the site operator can do this', 403);
  on('GET', '/api/operators', { user: true }, ({ user }) => {
    onlyOperator(user);
    return db.all('SELECT u.id, p.name, p.avatar FROM users u JOIN people p ON p.id=u.id WHERE u.admin=1 ORDER BY u.t').map((u) => ({ ...u, mine: u.id === user.id }));
  });
  on('POST', '/api/operators', { user: true }, ({ user }) => {
    onlyOperator(user);
    limit(`operator:${user.id}`, 10, 86400_000);
    return { code: newLink({ kind: 'operator', user_id: user.id }, DAY) };
  });
  on('DELETE', '/api/operators/:xid', { user: true }, ({ user, p }) => {
    onlyOperator(user);
    need(db.run('UPDATE users SET admin=0 WHERE id=? AND admin=1', p.xid).changes, 'It is already gone', 404);
    db.run("DELETE FROM links WHERE user_id=? AND kind='operator'", p.xid); // their invitations go too
    for (const s of streams) if (s.userId === p.xid) push(s, 'reload', {});
  });
  // Invitation or device link: can be viewed many times, used once.
  const getLink = (code) => {
    const l = db.get('SELECT * FROM links WHERE code=? AND expires>?', hash(code), now());
    need(l, 'This link has expired or was already used. Ask for a new one.', 404);
    return l;
  };
  on('GET', '/api/links/:code', {}, ({ p, user }) => {
    const l = getLink(p.code);
    return { kind: l.kind, role: l.role, case_id: l.case_id, case_name: l.case_id ? getCase(l.case_id, user).name : null };
  });
  on('POST', '/api/links/:code', {}, async ({ req, p, user, token, res, body }) => {
    const l = getLink(p.code);
    if (l.kind === 'reset') {
      const pass = await hashPassword(passwordOf(body.password));
      need(db.run('DELETE FROM links WHERE code=?', l.code).changes, 'This link has expired or was already used. Ask for a new one.', 404);
      // Whoever opened it owns the address, and everybody else is signed out.
      db.run('UPDATE users SET pass=?, verified=MAX(verified, email IS ?) WHERE id=?', pass, l.email, l.user_id);
      dropLinks(l.user_id);
      dropTokens(tokensOf(l.user_id));
      if (token) dropTokens([token]);
      giveToken(res, l.user_id, req);
    } else if (l.kind === 'verify') db.run('UPDATE users SET verified=1 WHERE id=? AND email=?', l.user_id, l.email);
    else if (l.kind === 'device') { if (token) dropTokens([token]); giveToken(res, l.user_id, req); }
    else if (l.kind === 'operator') {
      need(user, 'Join first', 401);
      need(user.email, 'Create an account first', 403);
      db.run('UPDATE users SET admin=1 WHERE id=?', user.id);
      for (const s of streams) if (s.userId === user.id) push(s, 'reload', {});
    } else {
      need(user, 'Join first', 401);
      getCase(l.case_id, user);
      need(!isStaff(l.role) || user.email || user.admin, 'Create an account first', 403);
      const old = db.get('SELECT role FROM roles WHERE case_id=? AND user_id=?', l.case_id, user.id)?.role;
      need(old !== 'blocked', 'You are banned from this search', 403);
      if ((RANK[old] ?? 0) < RANK[l.role]) db.run('INSERT OR REPLACE INTO roles VALUES(?,?,?)', l.case_id, user.id, l.role);
      log(l.case_id, user, 'joined the team as {detail}', l.role);
      changed(l.case_id, 'team');
      roleChanged(l.case_id, user.id);
    }
    if (l.role !== 'trusted') db.run('DELETE FROM links WHERE code=?', l.code); // volunteers of one group share a link
    return { case_id: l.case_id };
  });

  on('GET', '/api/overview', {}, ({ user }) => db.all(
    `SELECT * FROM cases WHERE CASE WHEN ? THEN 1 ELSE deleted_t IS NULL AND (listed=1 OR id IN (SELECT case_id FROM roles WHERE user_id=? AND role<>'blocked')) END
     ORDER BY deleted_t IS NOT NULL, status='active' DESC, seen_at DESC`, user?.admin ? 1 : 0, user?.id ?? '',
  ).map((row) => {
    const role = roleOf(user, row.id), can = canSee(row, user, role), c = caseView(row, can, false);
    return can.details && {
      id: c.id, name: c.name, age: c.age, photo: c.photo, seen_at: c.seen_at, seen_place: c.seen_place, seen_lat: c.seen_lat, seen_lng: c.seen_lng,
      status: c.status, listed: c.listed, demo: c.demo, deleted_t: c.deleted_t, live: liveCount(c.id), role,
    };
  }).filter(Boolean));

  on('POST', '/api/photos', { user: true, raw: 6_000_000 }, async ({ user, body }) => {
    limit(`photo:${user.id}`, 40, 3600_000);
    let ext = null;
    if (body.length > 12) {
      if (body[0] === 0xff && body[1] === 0xd8 && body[2] === 0xff) ext = 'jpg';
      else if (body.subarray(0, 8).toString('hex') === '89504e470d0a1a0a') ext = 'png';
      else if (body.toString('latin1', 0, 4) === 'RIFF' && body.toString('latin1', 8, 12) === 'WEBP') ext = 'webp';
    }
    need(ext, 'Only JPG, PNG or WebP images can be uploaded');
    const photo = `${id(16)}.${ext}`;
    await writeFile(path.join(photoDir, photo), body);
    db.insert('uploads', { photo, user_id: user.id, t: now() });
    return { photo };
  });
  on('POST', '/api/videos', { user: true, raw: 40_000_000 }, async ({ user, body }) => {
    limit(`video:${user.id}`, 12, 3600_000);
    const long = tidyVideo(body);
    need(long !== null, 'This video can’t be used');
    need(long <= 65, 'A video can be one minute long');
    const photo = `${id(16)}.mp4`;
    await writeFile(path.join(photoDir, photo), body);
    db.insert('uploads', { photo, user_id: user.id, t: now() });
    return { photo };
  });

  // searches
  on('POST', '/api/cases', { user: true }, ({ user, body }) => {
    need(user.email || user.admin, 'Create an account first', 403);
    const key = idOf(user, body.once);
    if (db.get('SELECT 1 FROM cases WHERE id=?', key)) return { id: key }; // sent again: two searches for one person would split the helpers
    // The common chat is off until the team turns it on: announcements and private messages do most of it, and nobody has to watch over them.
    const c = { id: key, ...caseFields(body, user), settings: JSON.stringify({ chat: 3 }), listed: user.admin ? 1 : 0, demo: user.admin && body.demo ? 1 : 0, t: now() };
    if (!user.admin) limit(`case:${user.id}`, 3, 86400_000);
    db.tx(() => {
      db.insert('cases', c);
      db.insert('roles', { case_id: c.id, user_id: user.id, role: 'admin' });
      log(c.id, user, 'started the search');
    });
    if (!c.listed) notify.waiting(c); else if (!held(c)) notify.missing(c, user.id);
    return { id: c.id };
  });
  // What a stranger sees: the poster and the pictures made for sharing contain nothing else.
  on('GET', '/api/cases/:cid/public', {}, ({ c }) => {
    const can = canSee(c, null, null);
    return { case: views.case(c.id, null, false, can), resources: views.resources(c.id, null, false, can) };
  });
  // Private conversations: the whole team on one side, one helper on the other.
  const talkView = ({ nr, with_id, user_id, case_id, team, ...m }, user) => ({ ...m, with: with_id, team: !!team, mine: user_id === user.id });
  const TALK = 'SELECT d.rowid AS nr, d.*, w.name, w.avatar, u.name AS author FROM direct d JOIN people w ON w.id=d.with_id JOIN people u ON u.id=d.user_id';
  const talks = (c, user, staff) => (!user ? [] : db.all(`SELECT * FROM (${TALK} WHERE d.case_id=:c ${staff ? '' : 'AND d.with_id=:u'} ORDER BY d.t DESC, d.rowid DESC LIMIT 1000) ORDER BY t, nr`, staff ? { c: c.id } : { c: c.id, u: user.id }).map((m) => talkView(m, user)));
  const known = (c, userId) => ['offers', 'orders', 'direct'].some((t) => db.get(`SELECT 1 FROM ${t} WHERE case_id=? AND ${t === 'direct' ? 'with_id' : 'user_id'}=?`, c.id, userId));
  // Whoever offered help, was asked for it or was written to may write to the team, whatever the rules for the chat are.
  const mayWrite = (c, user, staff) => !!user && c.status === 'active' && (staff || known(c, user.id));
  const markRead = (c, user, what, t) => {
    db.run('INSERT INTO reads VALUES(?,?,?,?) ON CONFLICT DO UPDATE SET t=MAX(t, excluded.t)', user.id, c.id, what, Math.min(now(), t));
    for (const s of watching(c.id)) if (s.userId === user.id) push(s, 'read', { with: what, t: Math.min(now(), t) });
  };
  on('POST', '/api/cases/:cid/direct', { user: true, open: true }, ({ c, user, staff, body }) => {
    const to = staff ? String(body.with ?? '') : user.id;
    if (staff) need(to !== user.id && roleOf({ id: to }, c.id) !== 'blocked' && (known(c, to) || db.get('SELECT 1 FROM sessions WHERE case_id=? AND user_id=?', c.id, to)), 'It is already gone', 404);
    else need(mayWrite(c, user, staff), 'You are not allowed to do this', 403);
    const key = idOf(user, body.once);
    if (db.get('SELECT 1 FROM direct WHERE id=?', key)) return { id: key };
    limit(`msg:${user.id}`, 30, 60_000);
    const m = { id: key, case_id: c.id, with_id: to, user_id: user.id, team: staff ? 1 : 0, text: text(body.text, 2000, 'message', true), t: now() - lateness(body.late) };
    db.insert('direct', m);
    const row = db.get(`${TALK} WHERE d.id=?`, key);
    eachStream(c.id, (s, u, st) => { if (st || u?.id === to) push(s, 'direct', talkView(row, u)); });
    markRead(c, user, to, m.t);
    const how = { with: to, tag: `direct-${to}`, params: { name: shown(user), text: m.text } };
    if (staff) notify.ask(c, to, { ...how, text: 'The team – {name}: {text}' }); else notify.tell(c, { ...how, topic: 'team', text: '{name} to the team: {text}', but: user.id });
    return { id: key };
  });
  on('DELETE', '/api/cases/:cid/direct/:xid', { user: true }, ({ c, p, user, staff }) => {
    const m = db.get('SELECT * FROM direct WHERE id=? AND case_id=?', p.xid, c.id);
    need(m && (staff || m.with_id === user.id), 'It is already gone', 404);
    need(staff || m.user_id === user.id, 'You are not allowed to do this', 403);
    db.run('DELETE FROM direct WHERE id=?', m.id);
    eachStream(c.id, (s, u, st) => { if (st || u?.id === m.with_id) push(s, 'undirect', { id: m.id }); });
  });
  // what: chat, staff, or a private conversation. Known on all devices of the same person.
  on('POST', '/api/cases/:cid/read', { user: true }, ({ c, user, staff, body }) => {
    const what = String(body.with ?? '');
    need(Number.isFinite(body.t) && (['chat', 'staff', user.id].includes(what) || (staff && db.get('SELECT 1 FROM direct WHERE case_id=? AND with_id=?', c.id, what))), 'Invalid value: {field}', 400, { field: 'with' });
    markRead(c, user, what, body.t);
  });
  on('GET', '/api/cases/:cid', {}, ({ c, user, role, staff, can }) => {
    const then = user ? null : access(c, 1, privacy); // what a visitor would see after joining
    const out = { role, can: { ...can, direct: mayWrite(c, user, staff), ...(then ? { join: (then.people && !can.people) || (then.reports && !can.reports) } : {}) }, messages: [], direct: talks(c, user, staff), read: user ? Object.fromEntries(db.all('SELECT what, t FROM reads WHERE user_id=? AND case_id=?', user.id, c.id).map((r) => [r.what, r.t])) : {}, mine: user ? db.all('SELECT id FROM sessions WHERE case_id=? AND user_id=? AND ended IS NULL', c.id, user.id).map((s) => s.id) : [] };
    for (const k of Object.keys(views)) out[k] = views[k](c.id, user, staff, can);
    if (can.chat) {
      const roles = roleMap(c.id);
      out.messages = db.all(`SELECT * FROM (${MSG} WHERE m.case_id=? AND (m.staff=0 OR ?) ORDER BY m.t DESC LIMIT 300) ORDER BY t`, c.id, staff ? 1 : 0)
        .map((m) => msgView(m, user, staff, roles));
    }
    return out;
  });
  // The two big lists are the same for many people. After a restart everyone asks at once, so a ready answer is kept for a moment.
  const ready = new Map();
  const shared = (key, make) => {
    const hit = ready.get(key);
    if (hit && now() - hit.t < 3000 && hit.epoch === db.epoch()) return hit.body;
    const body = gzip(JSON.stringify(make()), { level: 4 });
    ready.set(key, { t: now(), epoch: db.epoch(), body });
    setTimeout(() => { if (ready.get(key)?.body === body) ready.delete(key); }, 5000).unref();
    return body;
  };
  // Whoever loads the lists after an update was sent must not get an answer from before it.
  const forget = (cid) => { for (const k of ready.keys()) if (k.startsWith(cid)) ready.delete(k); };
  const packed = async (req, res, body) => {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Vary', 'Accept-Encoding');
    if (packs(req)) res.setHeader('Content-Encoding', 'gzip');
    res.end(packs(req) ? await body : await gunzip(await body));
    return res;
  };
  on('GET', '/api/cases/:cid/cells', {}, ({ c, can, req, res }) => (!can.ground ? []
    : packed(req, res, shared(`${c.id} cells`, () => db.all('SELECT x,y,passes,t FROM cells WHERE case_id=?', c.id).map((r) => [r.x, r.y, r.passes, r.t])))));
  on('GET', '/api/cases/:cid/searchers', {}, ({ c, user, staff, can, req, res }) => {
    const kind = kindOf(user, staff, can);
    if (kind === 'own') return user ? searchersOf(c.id).filter((s) => s.user_id === user.id).map((s) => searcherView(s, 'joined')) : [];
    return packed(req, res, shared(`${c.id} searchers ${kind}`, () => searchersOf(c.id).map((s) => searcherView(s, kind))));
  });
  on('GET', '/api/cases/:cid/weather', {}, async ({ c }) => ({ weather: await weather(c.seen_lat, c.seen_lng) }));
  // The picture shown when the link is shared. A browser of the team draws it; it is thrown away when the data changes.
  const dropCard = (c) => { db.run('UPDATE cases SET card=NULL WHERE id=?', c.id); dropPhoto(c.card); };
  on('POST', '/api/cases/:cid/card', { staff: true, open: true }, ({ c, user, body }) => {
    const card = photoOf(body.photo, user);
    need(card, 'Invalid photo');
    dropCard(c);
    db.run('UPDATE cases SET card=? WHERE id=?', card, c.id);
    changed(c.id, 'case');
  });
  on('POST', '/api/cases/:cid/settings', { caseAdmin: true }, ({ c, user, body }) => {
    // Only what was changed: another admin may have protected the place while this form was open.
    const s = settingsOf(c, privacy), given = (k) => body[k] !== undefined;
    for (const k of LEVELS.filter(given)) { need([0, 1, 2, 3].includes(body[k]), 'Invalid value: {field}', 400, { field: k }); s[k] = body[k]; }
    for (const k of FLAGS.filter(given)) { need(typeof body[k] === 'boolean', 'Invalid value: {field}', 400, { field: k }); s[k] = body[k]; }
    db.run('UPDATE cases SET settings=? WHERE id=?', JSON.stringify(s), c.id);
    dropCard(c);
    log(c.id, user, 'changed who can see what');
    reloadAll(c.id);
  });
  // What the map shows. Only what was changed; null: as the apps do it by themselves.
  on('POST', '/api/cases/:cid/layers', { staff: true }, ({ c, user, role, body }) => {
    const own = JSON.parse(c.layers), s = settingsOf(c, privacy), before = layersOf(c, privacy);
    for (const k of LAYERS.filter((x) => body[x] !== undefined)) {
      const v = body[k] === null ? null : oneOf(body[k], SHOWN, k), setting = LAYER_SETTING[k];
      if (setting && (v === 'team') !== (before[k] === 'team')) {
        need(role === 'admin', 'Admin rights needed', 403);
        if (v === 'team') { own.was = { ...own.was, [k]: s[setting] }; s[setting] = 3; } else s[setting] = own.was?.[k] ?? 2; // back to who saw it before
      }
      if (v === null || (setting && v === 'team')) delete own[k]; else own[k] = v;
    }
    db.run('UPDATE cases SET layers=?, settings=? WHERE id=?', JSON.stringify(own), JSON.stringify(s), c.id);
    log(c.id, user, 'changed what the map shows');
    const after = layersOf(getCase(c.id, user), privacy), hidden = (l) => LAYERS.filter((k) => l[k] === 'team').join();
    if (hidden(before) !== hidden(after)) { dropCard(c); reloadAll(c.id); } else changed(c.id, 'case');
  });
  // Asking the team for access to a protected search
  on('POST', '/api/cases/:cid/join', { user: true, open: true }, ({ c, user, role }) => {
    if (role) return;
    db.insert('roles', { case_id: c.id, user_id: user.id, role: 'pending' });
    changed(c.id, 'team');
    roleChanged(c.id, user.id);
    notify.tell(c, { topic: 'team', text: '{name} asks to join.', params: { name: shown(user) }, but: user.id, tag: `join-${user.id}`, about: { kind: 'join', id: user.id } });
  });
  on('PATCH', '/api/cases/:cid', { staff: true }, ({ c, user, role, body }) => {
    need(body.danger === undefined || role === 'admin', 'Only admins can do this', 403);
    const f = caseFields(body, user, c);
    if (body.notice !== undefined) {
      f.notice = text(body.notice, 500, 'announcement');
      f.notice_t = f.notice ? now() : null;
    }
    db.run(`UPDATE cases SET ${Object.keys(f).map((k) => `${k}=?`)} WHERE id=?`, ...Object.values(f), c.id);
    if (c.photo && c.photo !== f.photo) dropPhoto(c.photo);
    const kept = factPhotos(f);
    for (const x of factPhotos(c)) if (!kept.includes(x)) dropPhoto(x);
    dropCard(c);
    if (f.danger !== c.danger) {
      const d = dangerOf(f);
      log(c.id, user, d.is.length ? 'warned that they may be dangerous. Source: {detail}' : 'took back the warning that they may be dangerous', SOURCES[d.by]);
      if (c.status === 'active' && d.is.length && !dangerOf(c).is.length) notify.tell(c, { topic: 'notice', text: held(f) ? 'Go back. This person may be dangerous. Do not approach them, and call 112 if you see them.' : 'Be careful. This person may be dangerous. Do not approach them, and call 112 if you see them.', urgent: true, but: user.id, tag: 'danger' });
    }
    if (body.notice === undefined) { if (Object.keys(body).some((k) => k !== 'danger')) log(c.id, user, 'edited the details'); }
    else if (f.notice) {
      log(c.id, user, 'posted an announcement: {detail}', f.notice);
      if (f.notice !== c.notice) notify.tell(c, { topic: 'notice', text: '{text}', params: { text: f.notice }, urgent: true, but: user.id, about: { kind: 'notice', id: c.id } });
    }
    else log(c.id, user, 'removed the announcement');
    changed(c.id, 'case');
  });
  // ---- backup, closing, deleting ----
  const gpx = (cid) => {
    const x = (v) => String(v).replace(/[^\t\n\r -\uFFFD\u{10000}-\u{10FFFF}]/gu, '').replace(/[<>&"]/g, (ch) => `&#${ch.charCodeAt(0)};`);
    const iso = (t) => new Date(t).toISOString();
    const pins = db.all('SELECT * FROM pins WHERE case_id=?', cid)
      .map((p) => `<wpt lat="${p.lat}" lon="${p.lng}"><time>${iso(p.t)}</time><name>${x(p.type)}</name><desc>${x(p.text)}</desc></wpt>`);
    const tracks = db.all('SELECT * FROM sessions WHERE case_id=? ORDER BY started', cid).map((s, i) => {
      const pts = db.all('SELECT * FROM points WHERE session_id=? ORDER BY t', s.id).map((p) => `<trkpt lat="${p.lat}" lon="${p.lng}"><time>${iso(p.t)}</time></trkpt>`);
      return `<trk><name>Searcher ${i + 1} (${x(MODES[s.mode].label)})</name><trkseg>${pts.join('')}</trkseg></trk>`;
    });
    return `<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="Search Together" xmlns="http://www.topografix.com/GPX/1/1">${pins.join('')}${tracks.join('')}</gpx>`;
  };
  // Changes whenever something is added to the search or removed from it, so an outdated backup is noticed.
  const stampOf = (cid) => JSON.stringify(['log', 'messages', 'pins', 'grounds', 'resources'].map((k) => Object.values(db.get(`SELECT COUNT(*) n, MAX(t) t FROM ${k} WHERE case_id=?`, cid))).concat(db.get('SELECT TOTAL(LENGTH(files)) n FROM pins WHERE case_id=?', cid).n));
  const archiveFile = (a) => path.join(archiveDir, `${a.id}.zip`);
  const saving = new Set();
  // Saves everything, then runs after() in the same step: nothing can arrive or change in between.
  const archive = async (c, user, after = () => {}, end = {}) => {
    need(!saving.has(c.id), 'The backup is already being made', 409);
    saving.add(c.id);
    const a = { id: id() }, at = now(), zip = new Zip(archiveFile(a), at), done = new Set();
    const photo = (f, data) => { if (data) zip.add(`photos/${f}`, data); done.add(f); };
    try {
      for (const f of photosOf(db, c)) photo(f, await readFile(path.join(photoDir, f)).catch(() => null));
      const by = db.get('SELECT name FROM people WHERE id=?', user.id).name;
      const d = collect(db, c.id);
      Object.assign(d.case, end); // how it is just being closed
      for (const f of photosOf(db, d.case)) if (!done.has(f) && existsSync(path.join(photoDir, f))) photo(f, readFileSync(path.join(photoDir, f)));
      zip.add('report.html', report(d, { t: tr, lang, by, at }));
      zip.add('data.json', JSON.stringify({ format: 1, saved_at: new Date(at).toISOString(), saved_by: by, ...d }, null, 1));
      zip.add('tracks.gpx', gpx(c.id));
      zip.add('SHA256SUMS.txt', `${zip.sums.join('\n')}\n`);
      const sum = zip.finish(`search-together:${a.id}`);
      db.tx(() => { after(); db.insert('archives', { id: a.id, case_id: c.id, t: at, ...sum, stamp: stampOf(c.id) }); });
    } catch (e) {
      zip.close(); await unlink(archiveFile(a)).catch(() => {});
      throw e;
    } finally { saving.delete(c.id); }
    return a.id;
  };
  const archives = (cid) => db.all('SELECT id,t,size,sha256,stamp,checked_t FROM archives WHERE case_id=? ORDER BY rowid DESC', cid).map(({ stamp, checked_t, ...a }, i) => ({ ...a, checked: !!checked_t, current: i === 0 && stamp === stampOf(cid) }));

  on('POST', '/api/cases/:cid/status', { staff: true }, async ({ c, user, role, body }) => {
    const status = oneOf(body.status, ['active', 'found', 'closed'], 'status'), admin = role === 'admin';
    // Moderators can end a search that is going on, nothing else.
    if (!admin && status === c.status) return; // somebody else was faster, or the answer got lost
    need(admin || c.status === 'active', 'Admin rights needed', 403);
    // Found alive or not. Whatever does not fit is refused, so that bad news is never shown as "found".
    const outcome = body.outcome === undefined || body.outcome === null ? null : oneOf(body.outcome, ['alive', 'dead'], 'outcome');
    need(!outcome || status === { alive: 'found', dead: 'closed' }[outcome], 'Invalid data');
    // Closing settles every report and stops everyone, so nobody would look for whoever is in trouble.
    need(status === 'active' || !db.get("SELECT 1 FROM pins WHERE case_id=? AND type='sos' AND status IN ('open','verified')", c.id), 'Somebody is still calling for help. Settle that first.', 409);
    const apply = () => {
      db.run('UPDATE cases SET status=?, outcome=?, closed_t=? WHERE id=?', status, outcome, status === 'active' ? null : now(), c.id);
      if (status !== 'active') {
        keepHelpers(db, c.id);
        // Once closed, nobody needs to know who went where: only the anonymous coverage map stays.
        stopSessions(c.id);
        db.run('DELETE FROM points WHERE session_id IN (SELECT id FROM sessions WHERE case_id=?)', c.id);
        db.run('DELETE FROM cell_users WHERE case_id=?', c.id);
        for (const table of ['needs', 'offers', 'direct']) db.run(`DELETE FROM ${table} WHERE case_id=?`, c.id);
        db.run('UPDATE sessions SET lat=NULL, lng=NULL, anchor=NULL WHERE case_id=?', c.id);
        db.run("UPDATE pins SET status='done' WHERE case_id=? AND type IN ('sos','found')", c.id);
      }
      log(c.id, user, { alive: 'closed the search: found alive', dead: 'closed the search: found, not alive' }[outcome] ?? { active: 'reopened the search', found: 'closed the search: found', closed: 'closed the search' }[status]);
    };
    // The tracks are deleted for good, so only an admin can do that without a backup.
    if ((body.backup || !admin) && status !== 'active') await archive(c, user, apply, { status, outcome }); else db.tx(apply);
    dropCard(c);
    reloadAll(c.id);
    // Rights as they were a moment ago: closing hides the search from most of the people who helped.
    // "Not alive" gets the same words as closed without a reason, here and everywhere else.
    if (status !== c.status || (outcome === 'alive' && c.outcome !== 'alive')) notify.tell(c.status === 'active' ? c : { ...c, status }, { topic: status === 'active' ? 'notice' : 'end', text: { active: 'The search goes on. Can you help again?', found: outcome === 'alive' ? 'Found alive. Thank you for your help!' : 'Found. The search is over. Thank you for your help.', closed: 'The search is over. Thank you for your help.' }[status], but: user.id });
  });
  on('GET', '/api/cases/:cid/thanks', {}, ({ c, user, role, staff }) => {
    need(mayThank(db, c, user, staff), 'Not found', 404);
    return thanks(db, c, user, role, privacy, views.stats(c.id).helpers);
  });
  on('GET', '/api/cases/:cid/archives', { caseAdmin: true }, ({ c }) => archives(c.id));
  on('POST', '/api/cases/:cid/archives', { caseAdmin: true }, async ({ c, user }) => {
    need(c.status !== 'active', 'Close the search first', 409);
    limit(`archive:${c.id}`, 10, 3600_000);
    await archive(c, user);
    return archives(c.id);
  });
  const archiveOf = (c, xid) => { const a = db.get('SELECT * FROM archives WHERE id=? AND case_id=?', xid, c.id); need(a, 'Not found', 404); return a; };
  on('GET', '/api/cases/:cid/archives/:xid', { caseAdmin: true }, async ({ c, p, req, res }) => {
    const a = archiveOf(c, p.xid);
    res.setHeader('Content-Disposition', `attachment; filename="search-together-${new Date(a.t).toISOString().slice(0, 10)}-${a.id}.zip"`);
    res.setHeader('Content-Length', a.size);
    res.setHeader('Content-Type', 'application/zip');
    createReadStream(archiveFile(a)).on('error', () => res.destroy()).pipe(res);
    return res;
  });
  // The browser reads the end of the saved file: only a complete download has it.
  on('POST', '/api/cases/:cid/archives/:xid/check', { caseAdmin: true }, ({ c, p, body }) => {
    const a = archiveOf(c, p.xid);
    need(body.receipt === a.id && body.size === a.size, 'This is not the complete backup. Download it again.', 409);
    db.run('UPDATE archives SET checked_t=? WHERE id=?', now(), a.id);
    return archives(c.id);
  });
  on('POST', '/api/cases/:cid/listed', { user: true }, ({ c, user, body }) => {
    need(user.admin, 'Only the site operator can do this', 403);
    db.run('UPDATE cases SET listed=? WHERE id=?', body.listed ? 1 : 0, c.id);
    log(c.id, user, body.listed ? 'approved the search for the public list' : 'took the search off the public list');
    changed(c.id, 'case');
    if (body.listed && !c.listed && c.status === 'active') {
      notify.tell(c, { topic: 'team', text: 'The search is on the public list now.', but: user.id });
      if (!held(c)) notify.missing(c, user.id);
    }
  });
  // Admins can only delete what has been saved: every backup must be checked, and the last one must be up to date.
  // An admin may be involved in what happened, so for 30 days the site operator can still bring the search back.
  const purge = async (c) => {
    const photos = photosOf(db, c), saved = db.all('SELECT id FROM archives WHERE case_id=?', c.id);
    db.tx(() => {
      db.run(`INSERT INTO totals SELECT 'found', 1 FROM cases WHERE id=? AND ${COUNTS} ON CONFLICT(name) DO UPDATE SET n=n+1`, c.id);
      db.run('DELETE FROM cases WHERE id=?', c.id);
    });
    for (const f of [...photos, c.card]) dropPhoto(f);
    for (const a of saved) await unlink(archiveFile(a)).catch((e) => console.error('Could not delete backup:', e.message));
  };
  on('DELETE', '/api/cases/:cid', { user: true }, async ({ c, user, role }) => {
    if (!user.admin) {
      const saved = archives(c.id);
      need(role === 'admin', 'Admin rights needed', 403);
      need(c.status !== 'active', 'Close the search first', 409);
      need(!saving.has(c.id) && saved[0]?.current && saved.every((a) => a.checked), 'Save an up-to-date backup and check it first', 409);
    }
    if (c.deleted_t) await purge(c);
    else {
      stopSessions(c.id);
      log(c.id, user, 'deleted the search');
      db.run('UPDATE cases SET deleted_t=? WHERE id=?', now(), c.id);
    }
    for (const s of [...watching(c.id)]) s.res.end();
  });
  on('POST', '/api/cases/:cid/restore', { user: true }, ({ c, user }) => {
    need(user.admin, 'Only the site operator can do this', 403);
    db.run('UPDATE cases SET deleted_t=NULL WHERE id=?', c.id);
    log(c.id, user, 'restored the search');
    reloadAll(c.id);
  });
  // Once an hour: what was deleted long enough ago goes for good, and so do pictures that were uploaded but never used.
  const tidy = async () => {
    for (const c of db.all('SELECT * FROM cases WHERE deleted_t<?', now() - KEEP_DELETED)) await purge(c);
    db.run("UPDATE cases SET deleted_t=? WHERE status<>'active' AND closed_t<? AND deleted_t IS NULL", now(), now() - KEEP_CLOSED);
    db.run('DELETE FROM notices WHERE t<?', now() - 30 * DAY);
    for (const { photo } of db.all('DELETE FROM uploads WHERE t<? RETURNING photo', now() - DAY)) dropPhoto(photo);
    if (backups) await dailyBackup();
  };
  // One copy of the database a day, for seven days. Against mistakes, not against losing the disk.
  const dailyBackup = async () => {
    const dir = path.join(dataDir, 'backups'), file = path.join(dir, `db-${new Date(now()).toISOString().slice(0, 10)}.sqlite`);
    await mkdir(dir, { recursive: true });
    if (existsSync(file)) return;
    db.copyTo(file);
    for (const f of (await readdir(dir)).filter((n) => /^db-[\d-]+\.sqlite$/.test(n)).sort().slice(0, -7)) await unlink(path.join(dir, f));
  };
  const tidying = () => tidy().catch((e) => console.error(new Date().toISOString(), 'Housekeeping failed:', e));
  const hourly = setInterval(tidying, 3600_000).unref();
  if (backups) tidying();
  on('GET', '/api/cases/:cid/log', { staff: true }, ({ c }) => db.all(
    `SELECT l.text, l.detail, l.t, u.name, v.name AS target FROM log l JOIN people u ON u.id=l.user_id LEFT JOIN people v ON v.id=l.target_id
     WHERE l.case_id=? ORDER BY l.id DESC LIMIT 200`, c.id));
  on('GET', '/api/cases/:cid/gpx', { staff: true }, ({ c, res }) => {
    res.setHeader('Content-Type', 'application/gpx+xml; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="search.gpx"');
    return Buffer.from(gpx(c.id));
  });

  // team
  on('POST', '/api/cases/:cid/invites', { staff: true }, async ({ c, user, role: mine, body }) => {
    const role = oneOf(body.role, ['admin', 'moderator', 'family', 'trusted', 'volunteer'], 'role');
    need(mine === 'admin' || !byAdmin(role), 'Admin rights needed', 403);
    const to = body.email === undefined ? null : emailOf(body.email);
    if (to) {
      need(mail, 'This site can’t send e-mail', 409);
      need(user.verified || user.admin, 'Confirm your own e-mail address first', 403);
      limit(`invite:${user.id}`, 30, 86400_000);
    }
    // Ordinary volunteers just need the address of the search.
    const code = role === 'volunteer' ? null : newLink({ kind: 'invite', user_id: user.id, case_id: c.id, role }, 7 * 86400_000);
    if (to) {
      const by = db.get('SELECT name FROM people WHERE id=?', user.id).name;
      try {
        await mail({ to, subject: tr('Help find {name}', { name: c.name }), text: `${tr('{by} invites you to help find {name}.', { by, name: c.name })}\n\n${httpsUrl}${code ? `/join/${code}` : `/s/${c.id}`}${code ? `\n\n${tr('The link works for 7 days. Do not forward it.')}` : ''}` });
      } catch (e) {
        console.error(new Date().toISOString(), 'E-mail not sent:', e.message);
        if (code) db.run('DELETE FROM links WHERE code=?', hash(code));
        need(false, 'The e-mail could not be sent. Try the link instead.', 502);
      }
    }
    if (code) log(c.id, user, 'created an invitation: {detail}', role);
    return { code };
  });
  on('GET', '/api/cases/:cid/invites', { staff: true }, ({ c }) => db.all(
    `SELECT l.code AS id, l.role, l.expires, u.name FROM links l JOIN people u ON u.id=l.user_id WHERE l.case_id=? AND l.kind='invite' AND l.expires>? ORDER BY l.expires DESC`, c.id, now()));
  on('DELETE', '/api/cases/:cid/invites/:xid', { staff: true }, ({ c, p, user, role }) => {
    const l = db.get('SELECT * FROM links WHERE code=? AND case_id=?', p.xid, c.id);
    need(l, 'It is already gone', 404);
    need(role === 'admin' || !byAdmin(l.role), 'Admin rights needed', 403);
    db.run('DELETE FROM links WHERE code=?', l.code);
    log(c.id, user, 'withdrew an invitation: {detail}', l.role);
  });
  on('POST', '/api/cases/:cid/roles', { staff: true }, ({ c, user, role, body }) => {
    const next = oneOf(body.role ?? null, ['admin', 'moderator', 'family', 'trusted', 'blocked', null], 'role');
    const target = db.get('SELECT id, email, admin FROM users WHERE id=?', String(body.user_id));
    need(target, 'No such person', 404);
    need(!isStaff(next) || target.email || target.admin, 'They have to create an account first', 409);
    const cur = db.get('SELECT role FROM roles WHERE case_id=? AND user_id=?', c.id, target.id)?.role ?? null;
    // Moderators manage each other and the volunteers.
    need(role === 'admin' || (!byAdmin(cur) && !byAdmin(next)), 'Only an admin of this search can do this', 403);
    if (cur === 'admin' && next !== 'admin') {
      need(db.get("SELECT COUNT(*) n FROM roles WHERE case_id=? AND role='admin'", c.id).n > 1, 'At least one admin has to remain');
    }
    if (next) db.run('INSERT OR REPLACE INTO roles VALUES(?,?,?)', c.id, target.id, next);
    else db.run('DELETE FROM roles WHERE case_id=? AND user_id=?', c.id, target.id);
    if (!isStaff(next)) db.run('DELETE FROM links WHERE case_id=? AND user_id=?', c.id, target.id); // their invitations go too
    if (next === 'blocked') {
      stopSessions(c.id, target.id);
      unavailable(c.id, target.id);
      dispatch.drop(c, target);
      // What they took is free again, or everybody would think that somebody is on it.
      for (const kind of ['areas', 'tasks']) if (db.run(`UPDATE ${kind} SET status='open', user_id=NULL WHERE case_id=? AND user_id=? AND status='taken'`, c.id, target.id).changes) changed(c.id, kind);
      changed(c.id, 'offers');
      // They know the link of the approved volunteers, and could come back with it under another name.
      if (cur === 'trusted' && db.run("DELETE FROM links WHERE case_id=? AND kind='invite' AND role='trusted'", c.id).changes) log(c.id, user, 'withdrew an invitation: {detail}', 'trusted');
    }
    log(c.id, user, { admin: 'made admin', moderator: 'made moderator', family: 'marked as close relative', trusted: 'approved as volunteer', blocked: 'banned' }[next] ?? 'made regular volunteer', '', target.id);
    changed(c.id, 'team');
    moved(c.id);
    roleChanged(c.id, target.id);
    if (next && next !== 'blocked' && next !== cur) notify.tell(c, { topic: 'mine', to: target.id, but: user.id, text: next === 'trusted' ? 'The team let you in.' : 'Your role in this search: {role}', params: { role: { tr: ROLE_NAME[next] } } });
  });
  on('POST', '/api/cases/:cid/resources', { staff: true }, ({ c, user, body }) => {
    const kind = oneOf(body.kind, ['link', 'phone', 'note'], 'kind'), title = text(body.title, 80, 'title', true);
    let value = text(body.value, 1000, 'content', true);
    if (kind === 'link') {
      if (!/^[a-z][\w+.-]*:/i.test(value)) value = `https://${value}`;
      need(/^https?:\/\/[^\s/]+\.\S+$/i.test(value) && URL.canParse(value), 'Invalid link');
    }
    if (kind === 'phone') need(/^[+\d][\d\s/()-]{2,}$/.test(value), 'Invalid phone number');
    db.insert('resources', { id: id(), case_id: c.id, kind, title, value, staff: body.staff ? 1 : 0, t: now() });
    log(c.id, user, 'added: {detail}', title);
    changed(c.id, 'resources');
  });
  on('DELETE', '/api/cases/:cid/resources/:xid', { staff: true }, ({ c, p, user }) => {
    const r = db.get('DELETE FROM resources WHERE id=? AND case_id=? RETURNING title', p.xid, c.id);
    need(r, 'It is already gone', 404);
    log(c.id, user, 'removed: {detail}', r.title);
    changed(c.id, 'resources');
  });

  // searching with GPS
  on('POST', '/api/cases/:cid/sessions', { user: true, open: true }, ({ c, user, staff, can, body }) => {
    need(can.ground, 'The team has to approve you first', 403);
    const key = idOf(user, body.once), sent = db.get('SELECT id, started FROM sessions WHERE id=?', key);
    if (sent) return sent;
    if (!staff && !body.late) safe(c); // a walk that began without signal has already happened
    const s = { id: key, case_id: c.id, user_id: user.id, mode: oneOf(body.mode, Object.keys(MODES), 'mode'), people: headcount(body.people), started: now() - lateness(body.late) };
    // One person searches in one place at a time.
    for (const o of db.all('UPDATE sessions SET ended=? WHERE user_id=? AND ended IS NULL RETURNING case_id', now(), user.id)) moved(o.case_id);
    const quiet = !db.get('SELECT 1 FROM sessions WHERE case_id=? AND started>?', c.id, now() - 3600_000);
    db.insert('sessions', s);
    if (quiet && !body.late) notify.tell(c, { topic: 'progress', text: 'Somebody is out searching.', but: user.id, about: { kind: 'walk', id: s.id } });
    return { id: s.id, started: s.started };
  });
  const mySession = (sid, user) => {
    const s = db.get('SELECT * FROM sessions WHERE id=? AND user_id=?', sid, user.id);
    need(s, 'No such search', 404);
    return s;
  };
  on('POST', '/api/sessions/:sid/points', { user: true }, ({ p, user, body }) => {
    const s = mySession(p.sid, user), c = getCase(s.case_id, user);
    need(c.status === 'active', 'This search is closed', 410);
    need(roleOf(user, c.id) !== 'blocked', 'You are banned from this search', 410);
    need(Array.isArray(body.points) && body.points.length <= 500 && Number.isFinite(body.now), 'Invalid data');
    for (const q of body.points) { position(q); need(Number.isFinite(q.t) && Number.isFinite(q.acc) && q.acc >= 0, 'Invalid data'); }
    const skew = now() - body.now; // the phone’s clock may be wrong
    const battery = Number.isInteger(body.battery) && body.battery >= 0 && body.battery <= 100 ? body.battery : null;
    // What was walked before another device took over still counts: that phone may have been without signal for hours.
    const points = body.points.map((q) => ({ ...q, client: q.t, t: Math.min(now(), Math.round(q.t + skew)) })).filter((q) => !s.ended || q.t <= s.ended);
    need(!s.ended || points.length, 'You started searching on another device', 410);
    return { meters: record(s, points, { battery, walker: user.id }), every: load.every(calm(crowd())) }; // sending more often than the others are told would be a waste
  });
  // Stores the points of a walk and marks the ground they cover. walker: passes of the same walker count once per half an hour.
  const record = (s, points, { battery = null, walker }) => {
    let prev = s.last_t ? { lat: s.lat, lng: s.lng, acc: s.acc, t: s.last_t } : null, clientT = s.client_t ?? 0, meters = s.meters ?? 0;
    let anchor = s.anchor ? JSON.parse(s.anchor) : prev;
    const cells = new Map();
    db.tx(() => {
      for (const q of points) {
        if (q.client <= clientT) continue; // already received (resent)
        clientT = q.client;
        const pt = { lat: q.lat, lng: q.lng, acc: q.acc, t: q.t };
        if (pt.t < s.started - 60_000 || (prev && pt.t <= prev.t)) continue;
        db.insert('points', { session_id: s.id, t: pt.t, lat: pt.lat, lng: pt.lng, acc: pt.acc });
        const marked = searchedCells(prev, pt, s.mode);
        const step = walked(anchor, pt, marked.length > 0);
        anchor = step.anchor;
        meters += step.meters;
        if (!s.off) for (const c of mark(db, s.case_id, walker, marked, pt.t)) cells.set(c[0] * GRID + c[1], c);
        prev = pt;
      }
      if (prev) db.run('UPDATE sessions SET lat=?,lng=?,acc=?,last_t=?,client_t=?,meters=?,anchor=?,battery=? WHERE id=?', prev.lat, prev.lng, prev.acc, prev.t, clientT, meters, JSON.stringify(anchor), battery, s.id);
    });
    if (walker === s.user_id && prev && !s.ended) seenAt(s.case_id, s.user_id, prev);
    const room = rooms.get(s.case_id);
    if (room) for (const [k, c] of cells) room.cells.set(k, c);
    moved(s.case_id, true);
    return Math.round(meters);
  };
  // A recording of another device, such as a handheld GPS or the collar of a search dog.
  on('POST', '/api/cases/:cid/tracks', { staff: true, open: true, max: 4_000_000 }, ({ c, user, body }) => {
    limit(`track:${user.id}`, 60, 3600_000);
    need(Array.isArray(body.points) && body.points.length >= 2 && body.points.length <= 40_000, 'There is no track with times in this file');
    const points = body.points.map((q) => {
      need(Number.isFinite(q?.t), 'There is no track with times in this file');
      return { ...position(q), acc: 10, t: Math.round(q.t), client: Math.round(q.t) };
    }).sort((a, b) => a.t - b.t);
    const started = points[0].t, ended = points.at(-1).t;
    need(ended <= now() + 60_000 && started > now() - 60 * DAY, 'The track must be from the last 60 days');
    need(!db.get('SELECT 1 FROM sessions WHERE case_id=? AND started=? AND ended=?', c.id, started, ended), 'This track was already added', 409);
    const s = { id: id(), case_id: c.id, user_id: user.id, mode: oneOf(body.mode, Object.keys(MODES), 'mode'), people: headcount(body.people), started, ended, track: 1 };
    db.insert('sessions', s);
    const meters = record(s, points, { walker: `track:${s.id}` });
    db.run('UPDATE sessions SET lat=NULL, lng=NULL, anchor=NULL WHERE id=?', s.id);
    moved(c.id);
    log(c.id, user, 'added a recorded track: {detail}', `${(meters / 1000).toFixed(1)} km`);
    return { meters };
  });
  on('POST', '/api/sessions/:sid/stop', { user: true }, ({ p, user }) => {
    const s = mySession(p.sid, user);
    db.run('UPDATE sessions SET ended=? WHERE id=? AND ended IS NULL', now(), s.id);
    moved(s.case_id);
  });

  // reports
  // A phone that got no answer sends the same thing again. `once` is the same then, so it is stored only once.
  const idOf = (user, once) => (typeof once === 'string' && once.length >= 12 ? hash(`${user.id} ${once}`).slice(0, 16) : id());
  on('POST', '/api/cases/:cid/pins', { user: true, open: true }, ({ c, user, staff, body }) => {
    const key = idOf(user, body.once);
    if (db.get('SELECT 1 FROM pins WHERE id=?', key)) return { id: key };
    limit(`pin:${user.id}`, 30, 3600_000);
    const type = oneOf(body.type, PIN_TYPES, 'type'), pos = position(body), urgent = type === 'sos' || type === 'found';
    // These are never refused for something that does not matter now: a phone with a wrong clock, too long a text.
    if (urgent) Object.assign(body, { late: Math.min(MAX_LATE, Number(body.late) || 0), text: String(body.text ?? '').trim().slice(0, 1500) });
    if (!urgent && !staff) {
      quiet(c, user, 'pins', 'The team stopped your reports for a while. Calls for help and “found” still go through.');
      // By when it happened, so that what was collected without signal is not lost all at once.
      const max = rulesOf(c).reports, at = now() - lateness(body.late);
      need(!max || db.get("SELECT COUNT(*) n FROM pins WHERE case_id=? AND user_id=? AND type NOT IN ('sos','found') AND t>? AND t<=?", c.id, user.id, at - 3600_000, at).n < max, 'One person can send {n} reports in an hour here. If somebody is in danger, call for help.', 403, { n: max });
    }
    need(user.terms === TERMS || urgent, 'Accept the terms first', 428); // new terms must not hold up a call for help
    // Whether they are alive goes to the team only. Unless they surely are, nobody else is told anything.
    const state = type === 'found' && ['alive', 'dead', 'unsure'].includes(body.state) ? body.state : null, tell = body.tell === true && (!state || state === 'alive');
    const pin = {
      state, id: key, case_id: c.id, user_id: user.id, type, text: text(body.text, 1500, 'description', ['sighting', 'clue', 'other'].includes(type) && !body.photo && !(body.files > 0)), // a picture says enough
      photo: urgent && !db.get('SELECT 1 FROM uploads WHERE photo=? AND user_id=?', String(body.photo), user.id) ? null : photoOf(body.photo, user), ...pos, staff: type === 'found' ? (tell ? 1 : QUIET) : body.staff && type !== 'sos' ? 1 : 0, t: now() - lateness(body.late),
    };
    if (staff && !pin.staff && !SAFETY.includes(type)) pin.status = 'verified'; // the team’s own reports need no check
    pin.checked = pin.status === 'verified' ? 1 : 0;
    db.insert('pins', pin);
    changed(c.id, 'pins');
    if (urgent) alertAbout(c.id, pin, (st) => st || pin.staff !== QUIET);
    aboutPin(c, pin, user);
    return { id: pin.id };
  });
  // Pictures and videos follow the report one by one, so that it never waits for them. `of` is the `once` of the report.
  on('POST', '/api/cases/:cid/files', { user: true }, ({ c, user, body }) => {
    const pin = getPin(c, idOf(user, text(body.of, 80, 'report', true))), once = text(body.once, 80, 'once'), all = JSON.parse(pin.files ?? '[]');
    if (once && all.some((x) => x.once === once)) return;
    need(all.length + (pin.photo ? 1 : 0) < 6, 'A report can have {n} pictures and videos', 409, { n: 6 });
    const file = photoOf(body.photo, user);
    need(file, 'No such photo');
    db.run('UPDATE pins SET files=? WHERE id=?', JSON.stringify([...all, { file, once }]), pin.id);
    changed(c.id, 'pins');
  });
  const quiet = (c, user, what, say) => need(!((db.get('SELECT * FROM mutes WHERE case_id=? AND user_id=?', c.id, user.id)?.[what] ?? 0) > now()), say, 403);
  const shown = (user) => db.get('SELECT name FROM people WHERE id=?', user.id).name;
  // Text and place of a report can be hidden from some of those who are told, so notifications only say what kind it is.
  const aboutPin = (c, { type, status, staff, user_id: but, ...pin }) => {
    const tag = `pin-${pin.id}`, urgent = true;
    if (type === 'sos') {
      notify.tell(c, { topic: 'team', text: 'Call for help! Somebody needs you.', but, tag, urgent });
      notify.tell(c, { topic: 'safety', text: 'Call for help near you!', near: pin, unless: 'team', but, tag, urgent });
    } else if (type === 'found') {
      notify.tell(c, { topic: 'team', text: 'Somebody reports: found. Check it at once.', but, tag, urgent });
      if (staff !== QUIET) notify.tell(c, { topic: 'end', text: 'Somebody was found. The team will tell you more.', but, tag, unless: 'team', urgent });
    } else if (staff) notify.tell(c, { topic: 'team', text: 'New report for the team: {type}', params: { type: { tr: PIN_NAME[type] } }, but, tag });
    else if (type === 'danger') notify.tell(c, { topic: 'safety', text: 'Danger near you. Look at the map.', near: pin, but, tag, urgent });
    else if (type === 'meeting') notify.tell(c, { topic: 'safety', text: 'New meeting point. Look at the map.', but, tag });
    else if (status === 'verified') notify.tell(c, { topic: 'reports', text: 'New confirmed report: {type}', params: { type: { tr: PIN_NAME[type] } }, but, tag });
    else notify.tell(c, { topic: 'team', text: 'New report to check: {type}', params: { type: { tr: PIN_NAME[type] } }, but, tag });
  };
  const alertAbout = (cid, pin, to) => eachStream(cid, (s, u, st, r, can) => { if (can.reports && to(st)) push(s, 'alert', { id: pin.id, type: pin.type }); });
  // The team decides when the others learn that somebody was found. It cannot be taken back.
  on('POST', '/api/cases/:cid/pins/:xid/tell', { staff: true }, ({ c, p, user }) => {
    const pin = getPin(c, p.xid);
    need(pin.type === 'found' && pin.staff === QUIET, 'Everyone knows already', 409);
    need(!pin.state || pin.state === 'alive', 'Only when it is certain that they are alive', 409);
    db.run('UPDATE pins SET staff=1 WHERE id=?', pin.id);
    log(c.id, user, 'told everyone that somebody was found');
    changed(c.id, 'pins');
    alertAbout(c.id, pin, (st) => !st);
    notify.tell(c, { topic: 'end', text: 'Somebody was found. The team will tell you more.', but: user.id, tag: `pin-${pin.id}`, urgent: true });
  });
  const getPin = (c, pid) => { const x = db.get('SELECT * FROM pins WHERE id=? AND case_id=?', pid, c.id); need(x, 'It is already gone', 404); return x; };
  on('PATCH', '/api/cases/:cid/pins/:xid', { user: true }, ({ c, p, user, staff, body }) => {
    const pin = getPin(c, p.xid), status = oneOf(body.status, ['open', 'verified', 'rejected', 'done'], 'status');
    need(staff || (pin.user_id === user.id && pin.type === 'sos' && status === 'done'), 'You are not allowed to do this', 403);
    settle(c, user, staff, pin, status);
    changed(c.id, 'pins');
  });
  // told: whether the others hear of it too.
  const settle = (c, user, staff, pin, status, told = true) => {
    // Settling a report must not publish what the team never confirmed, or ruled out.
    const checked = status === 'verified' || (status === 'done' && (pin.status === 'verified' || (pin.status === 'done' && !!pin.checked)));
    db.run('UPDATE pins SET status=?, checked=? WHERE id=?', status, checked ? 1 : 0, pin.id);
    if (staff && !pin.same_as) log(c.id, user, 'set a report to: {detail}', status);
    if (staff && status === 'verified' && pin.status === 'open' && !SAFETY.includes(pin.type) && pin.type !== 'found') {
      if (!pin.staff && told) notify.tell(c, { topic: 'reports', text: 'New confirmed report: {type}', params: { type: { tr: PIN_NAME[pin.type] } }, but: pin.user_id, tag: `pin-${pin.id}` });
      if (pin.user_id !== user.id) notify.tell(c, { topic: 'mine', to: pin.user_id, text: 'The team confirmed your report. Thank you!', tag: `pin-${pin.id}` });
    }
    for (const x of db.all('SELECT * FROM pins WHERE same_as=?', pin.id)) settle(c, user, staff, x, status, false);
  };
  // Many at once: the same answer to all of them, or one of them for all. Calls for help and "found" are looked at one by one.
  const several = (c, ids) => {
    need(Array.isArray(ids) && ids.length && ids.length <= 200, 'Invalid data');
    const all = [...new Set(ids.map(String))].map((x) => getPin(c, x));
    need(!all.some((x) => x.type === 'sos' || x.type === 'found'), 'Calls for help and “found” have to be handled one by one', 409);
    return all;
  };
  on('PATCH', '/api/cases/:cid/pins', { staff: true }, ({ c, user, body }) => {
    const all = several(c, body.ids), status = oneOf(body.status, ['open', 'verified', 'rejected', 'done'], 'status');
    // One notification is enough to look at the map.
    db.tx(() => all.forEach((pin, i) => settle(c, user, true, pin, status, i === 0)));
    changed(c.id, 'pins');
  });
  // into: the report that stays on the map. null: they stand on their own again.
  on('POST', '/api/cases/:cid/pins/merge', { staff: true }, ({ c, user, body }) => {
    const all = several(c, body.ids), into = body.into == null ? null : getPin(c, String(body.into));
    if (into) {
      need(!into.same_as && into.type !== 'sos' && into.type !== 'found', 'This report cannot stand for others', 409);
      need(all.some((x) => x.id !== into.id), 'Choose at least two reports');
    }
    db.tx(() => {
      for (const x of all) {
        if (x.id === into?.id) continue;
        db.run('UPDATE pins SET same_as=? WHERE id=?', into?.id ?? null, x.id);
        if (!into) continue;
        db.run('UPDATE pins SET same_as=? WHERE same_as=?', into.id, x.id);
        db.run('UPDATE pins SET status=?, checked=? WHERE same_as=?', into.status, into.checked, into.id);
      }
    });
    log(c.id, user, into ? 'merged reports: {detail}' : 'separated reports: {detail}', String(all.length));
    changed(c.id, 'pins');
  });
  on('DELETE', '/api/cases/:cid/pins/:xid', { user: true }, ({ c, p, user, staff }) => {
    const pin = getPin(c, p.xid);
    need(staff || pin.user_id === user.id, 'You are not allowed to do this', 403);
    db.run('UPDATE pins SET same_as=NULL WHERE same_as=?', pin.id);
    db.run('DELETE FROM pins WHERE id=?', pin.id);
    for (const f of [pin.photo, ...filesOf(pin)]) dropPhoto(f);
    if (staff) log(c.id, user, 'deleted a report');
    changed(c.id, 'pins');
  });

  // areas and tasks: posted by the team, anyone can take them
  const outline = (poly, max = 10) => {
    need(Array.isArray(poly) && poly.length >= 3 && poly.length <= 100, 'At least 3 points are needed');
    const clean = poly.map((q) => { const o = position({ lat: q?.[0], lng: q?.[1] }); return [o.lat, o.lng]; });
    need(!crosses(clean), 'The lines cross each other. Draw it again.');
    need(polygonKm2(clean) <= max, max === 10 ? 'The area is too large (max. 10 km²). Split it up so people can take parts of it.' : 'The area is too large (max. {max} km²).', 400, { max });
    return JSON.stringify(clean);
  };
  on('POST', '/api/cases/:cid/areas', { staff: true, open: true }, ({ c, user, body }) => {
    const polygon = outline(body.polygon), name = text(body.name, 60, 'name', true);
    const aid = id();
    db.insert('areas', { id: aid, case_id: c.id, name, polygon, t: now() });
    log(c.id, user, 'new area: {detail}', name);
    changed(c.id, 'areas');
    notify.tell(c, { topic: 'tasks', text: 'New area to search: {name}', params: { name }, near: middle(polygon), but: user.id, tag: `area-${aid}` });
  });
  // zones: marked by the team for anything but searching. Nobody takes them, and they do not count as searched.
  const MAX_ZONE = 100; // km²; where a phone was last heard of can be wide
  const middle = (polygon) => { const at = JSON.parse(polygon), mid = (i) => at.reduce((n, q) => n + q[i], 0) / at.length; return { lat: mid(0), lng: mid(1) }; };
  // While only the team sees the zones, nobody is told about one either.
  const warn = (c, user, z) => layersOf(c, privacy).zones !== 'team' && notify.tell(c, { topic: 'safety', text: 'Danger near you. Look at the map.', near: middle(z.polygon), but: user.id, tag: `zone-${z.id}` });
  const unwarn = (z) => db.run('DELETE FROM notices WHERE case_id=? AND tag=?', z.case_id, `zone-${z.id}`);
  on('POST', '/api/cases/:cid/zones', { staff: true, open: true }, ({ c, user, body }) => {
    const z = { id: id(), case_id: c.id, kind: oneOf(body.kind, ZONES, 'type'), name: text(body.name, 60, 'name', true), note: text(body.note, 200, 'description'), polygon: outline(body.polygon, MAX_ZONE), t: now() };
    db.insert('zones', z);
    log(c.id, user, 'marked on the map: {detail}', z.name);
    changed(c.id, 'zones');
    if (z.kind === 'danger') warn(c, user, z);
    return { id: z.id };
  });
  const zoneOf = (c, xid) => { const z = db.get('SELECT * FROM zones WHERE id=? AND case_id=?', xid, c.id); need(z, 'It is already gone', 404); return z; };
  // Only what is sent changes.
  on('PATCH', '/api/cases/:cid/zones/:xid', { staff: true, open: true }, ({ c, p, user, body }) => {
    const old = zoneOf(c, p.xid), z = { ...old };
    if (body.kind !== undefined) z.kind = oneOf(body.kind, ZONES, 'type');
    if (body.name !== undefined) z.name = text(body.name, 60, 'name', true);
    if (body.note !== undefined) z.note = text(body.note, 200, 'description');
    if (body.polygon !== undefined) z.polygon = outline(body.polygon, MAX_ZONE);
    db.run('UPDATE zones SET kind=?, name=?, note=?, polygon=? WHERE id=?', z.kind, z.name, z.note, z.polygon, z.id);
    log(c.id, user, 'changed on the map: {detail}', z.name);
    changed(c.id, 'zones');
    if (z.kind !== 'danger') unwarn(z);
    else if (old.kind !== 'danger' || old.polygon !== z.polygon) warn(c, user, z);
  });
  on('DELETE', '/api/cases/:cid/zones/:xid', { staff: true }, ({ c, p, user }) => {
    const z = zoneOf(c, p.xid);
    db.run('DELETE FROM zones WHERE id=?', z.id);
    unwarn(z);
    log(c.id, user, 'removed from the map: {detail}', z.name);
    changed(c.id, 'zones');
  });
  on('POST', '/api/cases/:cid/tasks', { staff: true, open: true }, ({ c, user, body }) => {
    const what = text(body.text, 200, 'task', true);
    const xid = id();
    db.insert('tasks', { id: xid, case_id: c.id, text: what, t: now() });
    log(c.id, user, 'new task: {detail}', what);
    changed(c.id, 'tasks');
    notify.tell(c, { topic: 'tasks', text: 'New task: {name}', params: { name: what }, near: true, but: user.id, tag: `task-${xid}` });
  });
  for (const kind of ['areas', 'tasks']) {
    on('PATCH', `/api/cases/:cid/${kind}/:xid`, { user: true, open: true }, ({ c, p, user, staff, can, body }) => {
      need(can.ground, 'The team has to approve you first', 403);
      const row = db.get(`SELECT * FROM ${kind} WHERE id=? AND case_id=?`, p.xid, c.id);
      need(row && (can.jobs || row.user_id === user.id), 'It is already gone', 404);
      const status = oneOf(body.status, ['open', 'taken', 'done'], 'status');
      if (status === 'taken') need(row.status === 'open' || (row.status === 'taken' && row.user_id === user.id), 'Someone else took it in the meantime', 409);
      else need(staff || row.user_id === user.id, 'Someone else has taken this', 403);
      const who = { open: null, taken: user.id, done: row.user_id ?? user.id }[status];
      db.run(`UPDATE ${kind} SET status=?, user_id=? WHERE id=?`, status, who, row.id);
      changed(c.id, kind);
      if (status === 'done' && row.status !== 'done') notify.tell(c, { topic: 'progress', text: 'Done: {name}', params: { name: row.name ?? row.text }, but: user.id, tag: row.id, about: { kind: kind.slice(0, -1), id: row.id } });
    });
    on('DELETE', `/api/cases/:cid/${kind}/:xid`, { staff: true }, ({ c, p, user }) => {
      db.run(`DELETE FROM ${kind} WHERE id=? AND case_id=?`, p.xid, c.id);
      log(c.id, user, kind === 'areas' ? 'deleted an area' : 'deleted a task');
      changed(c.id, kind);
    });
  }

  // ground searched without the app, reported by someone who knows about it
  on('POST', '/api/cases/:cid/grounds', { user: true, open: true }, ({ c, user, staff, can, body }) => {
    limit(`ground:${user.id}`, 20, 3600_000);
    need(can.ground, 'The team has to approve you first', 403);
    if (!staff) quiet(c, user, 'pins', 'The team stopped your reports for a while. Calls for help and “found” still go through.');
    const gid = id();
    db.insert('grounds', { id: gid, case_id: c.id, user_id: user.id, polygon: outline(body.polygon), people: headcount(body.people), note: text(body.note, 300, 'description', true), status: staff ? 'verified' : 'open', t: now() - lateness(body.late, 60 * DAY) });
    changed(c.id, 'grounds', 'stats');
    if (!staff) notify.tell(c, { topic: 'team', text: 'Somebody reports searched ground. Please check it.', but: user.id, tag: `ground-${gid}`, about: { kind: 'ground', id: gid } });
  });
  on('PATCH', '/api/cases/:cid/grounds/:xid', { staff: true }, ({ c, p, user }) => {
    need(db.run("UPDATE grounds SET status='verified' WHERE id=? AND case_id=?", p.xid, c.id).changes, 'It is already gone', 404);
    log(c.id, user, 'confirmed ground searched without the app');
    changed(c.id, 'grounds', 'stats');
  });
  on('DELETE', '/api/cases/:cid/grounds/:xid', { user: true }, ({ c, p, user, staff }) => {
    need(db.run('DELETE FROM grounds WHERE id=? AND case_id=? AND (? OR user_id=?)', p.xid, c.id, staff ? 1 : 0, user.id).changes, 'It is already gone', 404);
    if (staff) log(c.id, user, 'removed ground searched without the app');
    changed(c.id, 'grounds', 'stats');
  });

  // Ground that was wrongly drawn as searched, such as by somebody who only drove through: one walk, or everything inside an outline.
  on('GET', '/api/cases/:cid/walks', { staff: true }, ({ c }) => db.all(`SELECT s.id, s.user_id, u.name, s.mode, s.people, s.started, COALESCE(s.last_t, s.ended) AS ended, s.ended IS NULL AS open, s.meters, s.track, s.off
    FROM sessions s JOIN people u ON u.id=s.user_id WHERE s.case_id=? AND EXISTS(SELECT 1 FROM points p WHERE p.session_id=s.id) ORDER BY s.started DESC LIMIT 2000`, c.id)
    .map(({ off, open, track, ...s }) => ({ ...s, meters: Math.round(s.meters), live: !!open && s.ended > now() - LIVE_MS, track: !!track, counts: !off })));
  // Squares can only be added to what the viewers have, in the apps too, so they load the ground again.
  const redraw = (cid) => { rooms.get(cid)?.cells.clear(); forget(cid); reloadAll(cid); };
  on('PATCH', '/api/cases/:cid/walks/:xid', { staff: true, open: true }, ({ c, p, user, body }) => {
    const s = db.get('SELECT * FROM sessions WHERE id=? AND case_id=?', p.xid, c.id);
    need(s, 'It is already gone', 404);
    need(typeof body.counts === 'boolean', 'Invalid data');
    if (body.counts === !s.off) return;
    count(db, s, body.counts);
    log(c.id, user, body.counts ? 'counted a walk as searched again: {detail}' : 'a walk does not count as searched: {detail}', `${(s.meters / 1000).toFixed(1)} km`, s.user_id);
    redraw(c.id);
  });
  on('POST', '/api/cases/:cid/clear', { staff: true, open: true }, ({ c, user, body }) => {
    const polygon = outline(body.polygon, MAX_ZONE), cells = clear(db, c.id, polygon, now());
    log(c.id, user, 'removed searched ground from the map: {detail}', `${polygonKm2(JSON.parse(polygon)).toFixed(2)} km²`);
    redraw(c.id);
    return { cells };
  });

  // offers of help: one per person, sending it again replaces the old one
  on('POST', '/api/cases/:cid/offers', { user: true, open: true }, ({ c, user, body }) => {
    limit(`offer:${user.id}`, 20, 3600_000);
    const what = text(body.text, 600, 'description', true);
    const phone = text(body.phone, 30, 'phone number', true), at = body.ready ? roughly(position(body)) : position(body), km = body.km ? oneOf(body.km, [5, 10, 25, 50, 100], 'distance') : null;
    need(PHONE.test(phone), 'Invalid phone number');
    db.run('DELETE FROM offers WHERE case_id=? AND user_id=?', c.id, user.id);
    const oid = id();
    db.insert('offers', { id: oid, case_id: c.id, user_id: user.id, text: what, phone, ...at, base_lat: at.lat, base_lng: at.lng, km, t: now() - lateness(body.late), ready: body.ready ? 1 : 0 });
    changed(c.id, 'offers');
    notify.tell(c, { topic: 'team', text: '{name} offers help.', params: { name: shown(user) }, but: user.id, tag: `offer-${user.id}`, about: { kind: 'offer', id: oid } });
    if (body.ready) dispatch.seekAll(c.id); else dispatch.drop(c, user);
  });
  // "The team no longer sees where you are": the last place their phone told goes too.
  const unavailable = (cid, userId) => db.run('UPDATE offers SET ready=0, at_t=NULL, lat=COALESCE(base_lat, lat), lng=COALESCE(base_lng, lng) WHERE case_id=? AND user_id=?', cid, userId).changes;
  on('POST', '/api/cases/:cid/available', { user: true, open: true }, ({ c, user, body }) => {
    need(body.on ? db.run('UPDATE offers SET ready=1 WHERE case_id=? AND user_id=?', c.id, user.id).changes : unavailable(c.id, user.id), 'It is already gone', 404);
    changed(c.id, 'offers');
    if (body.on) dispatch.seekAll(c.id); else dispatch.drop(c, user);
  });
  // Where somebody who is available or on the way is right now. Only the last place is kept, and only the team is told.
  const seenAt = (cid, userId, { lat, lng, t }) => {
    const o = db.get('UPDATE offers SET lat=?, lng=?, at_t=? WHERE case_id=? AND user_id=? AND ready=1 AND COALESCE(at_t,0)<=? RETURNING id', lat, lng, t, cid, userId, t);
    const g = db.get("UPDATE orders SET lat=?, lng=?, at_t=? WHERE case_id=? AND user_id=? AND status='accepted' AND COALESCE(at_t,0)<=? RETURNING id", lat, lng, t, cid, userId, t);
    if (o || g) eachStream(cid, (s, user, staff) => { if (staff) push(s, o ? 'offer-at' : 'order-at', { id: (o ?? g).id, lat, lng, t }); });
    return !!(o || g);
  };
  on('POST', '/api/cases/:cid/here', { user: true, open: true }, ({ c, user, body }) => {
    // Whoever only waits tells roughly where they are, and seldom. Exactly and often only on the way.
    const at = position(body), going = !!db.get("SELECT 1 FROM orders WHERE case_id=? AND user_id=? AND status='accepted'", c.id, user.id);
    need(seenAt(c.id, user.id, { ...(going ? at : roughly(at)), t: now() }), 'You are not available any more', 410);
    return { every: going ? load.going(15_000) : 5 * 60_000, going };
  });
  // The team says what is needed and where; dispatch.mjs finds somebody. offer: whom to ask first.
  const needed = ({ c, user, body }) => {
    safe(c);
    const o = body.offer ? db.get('SELECT * FROM offers WHERE id=? AND case_id=?', String(body.offer), c.id) : null;
    need(!body.offer || o, 'It is already gone', 404);
    need(!o || o.ready, 'They are not available right now. Call them.', 409);
    const area = body.area ? db.get('SELECT id, name FROM areas WHERE id=? AND case_id=?', String(body.area), c.id) : null;
    need(!body.area || area, 'It is already gone', 404);
    const what = text(body.text, 200, 'task', !area) || area.name, kind = oneOf(body.kind ?? '', ['', ...KINDS.map((k) => k.label)], 'kind'), polygon = body.polygon ? outline(body.polygon, MAX_ZONE) : null, at = polygon ? middle(polygon) : position(body), count = body.count ?? 1;
    need(Number.isInteger(count) && count >= 1 && count <= 50, 'Enter how many people are needed, at most 50');
    log(c.id, user, 'needs somebody: {detail}', what, o?.user_id ?? null);
    return { id: dispatch.create(c, user, { kind, text: what, count, ...at, polygon, area_id: area?.id ?? null }, o?.user_id) };
  };
  on('POST', '/api/cases/:cid/needs', { staff: true, open: true }, needed);
  const needRow = (c, xid) => { const n = db.get('SELECT * FROM needs WHERE id=? AND case_id=?', xid, c.id); need(n, 'It is already gone', 404); return n; };
  on('PATCH', '/api/cases/:cid/needs/:xid', { staff: true, open: true }, ({ c, p, body }) => { oneOf(body.status, ['done'], 'status'); dispatch.finish(needRow(c, p.xid)); });
  on('POST', '/api/cases/:cid/needs/:xid/next', { staff: true, open: true }, ({ c, p }) => {
    const n = needRow(c, p.xid);
    need(n.status === 'taken', 'It is already settled', 409);
    dispatch.next(c, n);
  });
  const callOff = (c, user, n) => { if (n.status !== 'done') log(c.id, user, 'called off: {detail}', n.text); dispatch.cancel(c, n); };
  on('DELETE', '/api/cases/:cid/needs/:xid', { staff: true }, ({ c, p, user }) => callOff(c, user, needRow(c, p.xid)));
  // From the list, without having been asked.
  on('POST', '/api/cases/:cid/needs/:xid/take', { user: true, open: true }, ({ c, p, user, role, can }) => {
    const n = needRow(c, p.xid);
    need(role !== 'pending' && (isStaff(role) || seesNeeds(can) || db.get('SELECT 1 FROM orders WHERE need_id=? AND user_id=?', n.id, user.id)), 'Not found', 404);
    safe(c);
    limit(`take:${user.id}`, 20, 3600_000); // every yes and no is told to the team
    return { id: dispatch.take(c, user, n) };
  });
  // The person decides.
  on('PATCH', '/api/cases/:cid/orders/:xid', { user: true, open: true }, ({ c, p, user, body }) => {
    const o = db.get('SELECT * FROM orders WHERE id=? AND case_id=? AND user_id=?', p.xid, c.id, user.id);
    need(o, 'The team has called it off in the meantime', 404);
    dispatch.answer(c, user, o, oneOf(body.status, ['accepted', 'also', 'declined', 'done'], 'status'));
  });
  // How the first version of the apps says it: ask this person, and call it off.
  on('POST', '/api/cases/:cid/orders', { staff: true, open: true }, (x) => {
    need(x.body.offer, 'It is already gone', 404);
    const { id: nid } = needed(x);
    return { id: db.get('SELECT id FROM orders WHERE need_id=?', nid).id };
  });
  on('DELETE', '/api/cases/:cid/orders/:xid', { staff: true }, ({ c, p, user }) => {
    const o = db.get('SELECT need_id FROM orders WHERE id=? AND case_id=?', p.xid, c.id);
    need(o, 'It is already gone', 404);
    callOff(c, user, needRow(c, o.need_id));
  });
  on('PATCH', '/api/cases/:cid/offers/:xid', { staff: true }, ({ c, p, body }) => {
    const done = db.run('UPDATE offers SET status=? WHERE id=? AND case_id=?', oneOf(body.status, ['open', 'contacted'], 'status'), p.xid, c.id);
    need(done.changes, 'It is already gone', 404);
    changed(c.id, 'offers');
  });
  on('DELETE', '/api/cases/:cid/offers/:xid', { user: true }, ({ c, p, user, staff }) => {
    const gone = db.get('DELETE FROM offers WHERE id=? AND case_id=? AND (? OR user_id=?) RETURNING user_id', p.xid, c.id, staff ? 1 : 0, user.id);
    need(gone, 'It is already gone', 404);
    changed(c.id, 'offers');
    dispatch.drop(c, { id: gone.user_id });
  });

  // chat
  on('POST', '/api/cases/:cid/messages', { user: true }, ({ c, user, staff, can, body }) => {
    need(can.chat, 'The team has to approve you first', 403);
    const key = idOf(user, body.once);
    if (db.get('SELECT 1 FROM messages WHERE id=?', key)) return { id: key };
    limit(`msg:${user.id}`, 30, 60_000);
    need(!body.staff || staff, 'This is the team’s channel', 403);
    if (!staff) {
      const { team, slow } = rulesOf(c);
      need(!team, 'Only the team writes here now.', 403);
      quiet(c, user, 'chat', 'The team stopped your messages for a while.');
      // What was written without signal arrives together, and later than it was written.
      const last = slow && lateness(body.late) < 60_000 ? db.get('SELECT MAX(t) t FROM messages WHERE case_id=? AND user_id=? AND staff=0', c.id, user.id).t ?? 0 : 0;
      need(!slow || last + slow * 1000 <= now(), 'Wait {n} seconds before your next message.', 403, { n: Math.ceil((last + slow * 1000 - now()) / 1000) });
    }
    const photo = photoOf(body.photo, user), pos = body.lat === undefined ? { lat: null, lng: null } : position(body);
    const m = { id: key, case_id: c.id, user_id: user.id, staff: body.staff ? 1 : 0, text: text(body.text, 2000, 'message', !photo && pos.lat === null), photo, ...pos, t: now() - lateness(body.late) };
    db.insert('messages', m);
    const row = db.get(`${MSG} WHERE m.id=?`, m.id), roles = roleMap(c.id);
    eachStream(c.id, (s, u, st, r, can2) => { if (can2.chat && (!m.staff || st)) push(s, 'message', msgView(row, u, st, roles)); });
    if (m.staff) notify.tell(c, { topic: 'team', text: 'Team chat – {name}: {text}', params: { name: shown(user), text: m.text || '📷' }, but: user.id, tag: 'team-chat', about: { kind: 'team_chat', id: m.id } });
    else notify.tell(c, { topic: 'chat', text: '{name}: {text}', params: { name: shown(user), text: m.text || '📷' }, but: user.id, about: { kind: 'chat', id: m.id } });
    return { id: m.id };
  });
  on('DELETE', '/api/cases/:cid/messages/:xid', { user: true }, ({ c, p, user, staff }) => {
    const m = db.get('SELECT * FROM messages WHERE id=? AND case_id=?', p.xid, c.id);
    need(m, 'It is already gone', 404);
    need(staff || m.user_id === user.id, 'You are not allowed to do this', 403);
    unsay(c, [m]);
  });
  const unsay = (c, list) => {
    for (const m of list) { db.run('DELETE FROM messages WHERE id=?', m.id); dropPhoto(m.photo); }
    const ids = list.map((m) => m.id), rules = rulesOf(c);
    eachStream(c.id, (s) => { for (const id of ids) push(s, 'unmessage', { id }); });
    if (ids.includes(rules.pinned)) { db.run('UPDATE cases SET rules=? WHERE id=?', JSON.stringify({ ...rules, pinned: null }), c.id); changed(c.id, 'rules'); }
  };

  // against noise
  const HOUR = 3600_000;
  // The team, and whoever takes part, but nobody from the team: their rights have to be taken away first.
  const noisy = (c, uid) => {
    const target = db.get('SELECT id, admin FROM users WHERE id=?', String(uid));
    need(target, 'No such person', 404);
    need(!isStaff(roleOf(target, c.id)), 'They are in the team. Take their rights away first.', 409);
    return target;
  };
  // Hours from now, 0 to end it. What is left out stays.
  on('POST', '/api/cases/:cid/mutes', { staff: true }, ({ c, user, body }) => {
    const target = noisy(c, body.user_id), old = db.get('SELECT chat, pins FROM mutes WHERE case_id=? AND user_id=?', c.id, target.id) ?? { chat: 0, pins: 0 }, next = { ...old };
    for (const k of ['chat', 'pins']) {
      if (body[k] === undefined) continue;
      need(Number.isFinite(body[k]) && body[k] >= 0 && body[k] <= 30 * 24, 'Invalid value: {field}', 400, { field: k });
      next[k] = body[k] ? Math.round(now() + body[k] * HOUR) : 0;
      if (body[k] || old[k] > now()) log(c.id, user, body[k] ? { chat: 'muted in the chat for {detail} hours', pins: 'stopped the reports of somebody for {detail} hours' }[k] : { chat: 'may write in the chat again', pins: 'may send reports again' }[k], body[k] ? String(body[k]) : '', target.id);
    }
    db.run('INSERT OR REPLACE INTO mutes VALUES(?,?,?,?)', c.id, target.id, next.chat, next.pins);
    changed(c.id, 'mutes');
  });
  // Everything they wrote in the common chat, and what they reported and the team has not confirmed.
  on('DELETE', '/api/cases/:cid/people/:uid/posts', { staff: true }, ({ c, p, user }) => {
    const target = noisy(c, p.uid), said = db.all('SELECT * FROM messages WHERE case_id=? AND user_id=? AND staff=0', c.id, target.id);
    const pins = db.all("SELECT * FROM pins WHERE case_id=? AND user_id=? AND type NOT IN ('sos','found') AND checked=0", c.id, target.id);
    let grounds = 0;
    db.tx(() => {
      for (const x of pins) { db.run('UPDATE pins SET same_as=NULL WHERE same_as=?', x.id); db.run('DELETE FROM pins WHERE id=?', x.id); }
      grounds = db.run("DELETE FROM grounds WHERE case_id=? AND user_id=? AND status='open'", c.id, target.id).changes;
    });
    for (const x of pins) for (const f of [x.photo, ...filesOf(x)]) dropPhoto(f);
    unsay(c, said);
    log(c.id, user, 'deleted the messages and reports of somebody: {detail}', String(said.length + pins.length + Number(grounds)), target.id);
    changed(c.id, 'pins', 'grounds');
    return { messages: said.length, pins: pins.length, grounds: Number(grounds) };
  });
  on('POST', '/api/cases/:cid/rules', { staff: true }, ({ c, user, body }) => {
    const rules = rulesOf(c);
    for (const k of Object.keys(RULES).filter((x) => body[x] !== undefined)) rules[k] = oneOf(body[k], RULES[k], k);
    if (body.pinned !== undefined) {
      need(body.pinned === null || db.get('SELECT 1 FROM messages WHERE id=? AND case_id=? AND staff=0', String(body.pinned), c.id), 'It is already gone', 404);
      rules.pinned = body.pinned;
    }
    db.run('UPDATE cases SET rules=? WHERE id=?', JSON.stringify(rules), c.id);
    log(c.id, user, body.pinned === undefined ? 'changed the rules of the chat and the reports' : body.pinned ? 'pinned a message' : 'unpinned a message');
    changed(c.id, 'rules');
  });

  // ---- HTTP ----
  const readBody = (req, max) => new Promise((ok, no) => {
    const chunks = [];
    let n = 0;
    req.on('data', (d) => {
      n += d.length;
      if (n <= max) chunks.push(d); else no(new Fail(413, 'Too large'));
    });
    req.on('end', () => ok(Buffer.concat(chunks)));
    req.on('error', no);
  });
  const signedIn = (req) => {
    const cookie = /(?:^|;\s*)st=([\w-]+)/.exec(req.headers.cookie ?? '')?.[1], token = cookie && hash(cookie);
    const k = token && db.get('SELECT * FROM tokens WHERE token=?', token);
    if (!k) return { user: null, token: null };
    if (k.last_t && k.last_t < now() - IDLE_MS) { dropTokens([token]); return { user: null, token: null }; }
    if (k.last_t < now() - 3600_000) db.run('UPDATE tokens SET last_t=? WHERE token=?', now(), token);
    return { user: db.get('SELECT * FROM users WHERE id=?', k.user_id), token };
  };

  async function api(req, res, url, ip) {
    // Only the points of a walk can wait: the phone keeps them. Decided before anything is read or looked up.
    if (req.method === 'POST' && /^\/api\/sessions\/[\w-]+\/points$/.test(url.pathname)) {
      const wait = load.refused();
      if (wait) res.setHeader('Retry-After', wait);
      need(!wait, 'Too many requests, wait a moment.', 503);
    }
    if (req.method !== 'GET') {
      // Other websites must not send requests on behalf of the visitor.
      const o = req.headers.origin;
      need(!o || (URL.canParse(o) && new URL(o).host === req.headers.host), 'Request came from another site', 403);
    }
    const { user, token } = signedIn(req);
    if (req.method !== 'GET') limit(`w:${user?.id ?? ip}`, 600, 60_000);
    // A walk that is already going on is still saved; leaving and signing in are always possible.
    if (req.method !== 'GET' && user && user.terms !== TERMS && !(req.method === 'DELETE' && url.pathname === '/api/me') && !/^\/api\/(sessions|links)\/|^\/api\/(me\/terms|login|logout|forgot|admin)$|\/pins$/.test(url.pathname)) need(false, 'Accept the terms first', 428);
    const stream = req.method === 'GET' && /^\/api\/cases\/([\w-]+)\/stream$/.exec(url.pathname);
    if (stream) {
      getCase(stream[1], user);
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' });
      const s = { res, caseId: stream[1], userId: user?.id, token };
      enter(s);
      // After a restart the phones should not all come back in the same second.
      write(s, `retry: ${randomInt(2000, 9000)}\n\n${frame('ping', now())}`);
      res.on('close', () => leave(s));
      return;
    }
    for (const r of routes) {
      const m = r.method === req.method && r.re.exec(url.pathname);
      if (!m) continue;
      const { opts } = r, p = m.groups ?? {}, ctx = { req, res, user, token, p, ip, body: {} };
      const admit = () => {
        need(!(opts.user || opts.staff || opts.caseAdmin) || ctx.user, 'Join first', 401);
        if (!p.cid) return;
        ctx.c = getCase(p.cid, ctx.user);
        ctx.role = roleOf(ctx.user, p.cid);
        ctx.staff = isStaff(ctx.role);
        ctx.can = canSee(ctx.c, ctx.user, ctx.role);
        need(req.method === 'GET' || ctx.role !== 'blocked', 'You are banned from this search', 403);
        need(!opts.staff || ctx.staff, 'Moderator rights needed', 403);
        need(!opts.caseAdmin || ctx.role === 'admin', 'Admin rights needed', 403);
        need(!opts.open || ctx.c.status === 'active', 'This search is closed', 409);
      };
      admit();
      if (req.method !== 'GET') {
        const buf = await readBody(req, opts.raw ?? opts.max ?? 200_000);
        if (opts.raw) ctx.body = buf;
        else if (buf.length) {
          try { ctx.body = JSON.parse(buf); } catch { need(false, 'Invalid request'); }
          need(ctx.body && typeof ctx.body === 'object' && !Array.isArray(ctx.body), 'Invalid request');
        }
        // The body may take minutes to arrive. Whoever lost their rights in the meantime must not use them any more.
        Object.assign(ctx, signedIn(req));
        admit();
      }
      const out = await r.fn(ctx);
      if (out === res) return; // it is sending a file
      if (Buffer.isBuffer(out)) { res.end(out); return; }
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      await finish(req, res, Buffer.from(JSON.stringify(out ?? {})));
      return;
    }
    need(false, 'Not found', 404);
  }

  // Text shrinks to a quarter, which matters most where the signal is weak.
  const packs = (req) => /\bgzip\b/.test(req.headers['accept-encoding'] ?? '');
  const finish = async (req, res, body) => {
    res.setHeader('Vary', 'Accept-Encoding');
    if (body.length > 1400 && packs(req)) { body = await gzip(body, { level: 5 }); res.setHeader('Content-Encoding', 'gzip'); }
    res.end(body);
  };
  const small = new Map(); // packed files of the site, by path and version

  async function sendFile(req, res, full, cache) {
    const info = await stat(full).catch(() => null);
    need(info?.isFile(), 'Page not found', 404);
    const etag = `"${info.size.toString(36)}-${Math.round(info.mtimeMs).toString(36)}"`;
    res.setHeader('ETag', etag);
    res.setHeader('Cache-Control', cache);
    if (req.headers['if-none-match'] === etag) { res.statusCode = 304; res.end(); return; }
    res.setHeader('Content-Type', MIME[path.extname(full)] ?? 'application/octet-stream');
    if (/\.(js|mjs|css|svg|html|webmanifest)$/.test(full) && packs(req)) {
      if (small.get(full)?.etag !== etag) small.set(full, { etag, body: gzip(await readFile(full), { level: 9 }) });
      const body = await small.get(full).body;
      res.setHeader('Vary', 'Accept-Encoding');
      res.setHeader('Content-Encoding', 'gzip');
      res.setHeader('Content-Length', body.length);
      res.end(req.method === 'HEAD' ? undefined : body);
      return;
    }
    // Phones only play a video that can be asked for in parts.
    const part = full.endsWith('.mp4') && /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? '');
    let start = 0, end = info.size - 1;
    if (full.endsWith('.mp4')) res.setHeader('Accept-Ranges', 'bytes');
    if (part && (part[1] || part[2])) {
      if (part[1]) { start = Number(part[1]); if (part[2]) end = Math.min(end, Number(part[2])); } else start = Math.max(0, info.size - Number(part[2]));
      if (start > end) { res.writeHead(416, { 'Content-Range': `bytes */${info.size}` }).end(); return; }
      res.statusCode = 206; res.setHeader('Content-Range', `bytes ${start}-${end}/${info.size}`);
    }
    if (req.method === 'HEAD') { res.setHeader('Content-Length', end - start + 1); res.end(); return; }
    const file = await open(full).catch(() => null); // it may have been deleted since
    need(file, 'Page not found', 404);
    res.setHeader('Content-Length', end - start + 1);
    const stream = file.createReadStream({ start, end: Math.max(start, end) }).on('error', () => res.destroy());
    res.on('close', () => stream.destroy()); // whoever leaves in the middle must not keep the file open
    stream.pipe(res);
  }

  // Every address in a page is relative to its <base>, so only that has to be right.
  async function sendPage(req, res, name) {
    const file = path.join(PUBLIC, name), base = baseOf(siteOf(req, res));
    if (base === '/') { await sendFile(req, res, file, 'no-cache'); return; }
    res.setHeader('Content-Type', MIME['.html']);
    res.setHeader('Cache-Control', 'no-cache');
    await finish(req, res, Buffer.from(withBase(await readFile(file, 'utf8'), base)));
  }

  const server = http.createServer(async (req, res) => {
    // Only a local HTTPS proxy is trusted to tell who the visitor is. It writes the last entry; the visitor can make up the others.
    const local = /^(::1|::ffff:127\.|127\.)/.test(req.socket.remoteAddress ?? '');
    const ip = (local && req.headers['x-forwarded-for']?.split(',').at(-1).trim()) || req.socket.remoteAddress;
    res.secure = !!req.socket.encrypted || (local && req.headers['x-forwarded-proto'] === 'https');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'geolocation=(self), camera=(self), microphone=()');
    res.setHeader('Content-Security-Policy', CSP);
    try {
      const url = new URL(req.url, 'http://x');
      if (url.pathname.startsWith('/api/')) {
        res.setHeader('Cache-Control', 'no-store');
        await api(req, res, url, ip);
        return;
      }
      need(req.method === 'GET' || req.method === 'HEAD', 'Not found', 404);
      const trust = lan && { '/phone.mobileconfig': 'application/x-apple-aspen-config', '/phone.crt': 'application/x-x509-ca-cert' }[url.pathname];
      if (trust) {
        res.setHeader('Content-Type', trust);
        res.end(await readFile(path.join(lan.dir, url.pathname === '/phone.crt' ? 'ca.crt' : 'phone.mobileconfig')));
        return;
      }
      const photo = /^\/photos\/([\w-]+\.(?:jpg|png|webp|mp4))$/.exec(url.pathname);
      // Chat programs like to add a bracket or a full stop to the end of a link.
      const link = /^\/(s|join)\/([\w-]+)[^\w-]/.exec(url.pathname);
      if (link) { res.writeHead(302, { Location: `${siteOf(req, res)}/${link[1]}/${link[2]}` }).end(); return; }
      if (photo) await sendFile(req, res, path.join(photoDir, photo[1]), 'private, max-age=604800, immutable');
      else if (/^\/s\/[\w-]+$/.test(url.pathname) && db.get('SELECT 1 FROM cases WHERE id=? AND deleted_t IS NULL', url.pathname.slice(3))) {
        // Link previews (Facebook, Messenger, Viber…) are built from the tags in the page itself.
        const c = getCase(url.pathname.slice(3));
        const can = canSee(c, null, null);
        res.setHeader('Content-Type', MIME['.html']);
        res.setHeader('Cache-Control', 'no-cache');
        res.end(await sharePage(path.join(PUBLIC, 'index.html'), { ...caseView(c, can, false), card: can.details ? c.card : null }, siteOf(req, res), lang));
      } else if (/^\/paper\/[\w-]+\/[\w-]+$/.test(url.pathname)) await sendPage(req, res, 'paper.html');
      else if (/^\/(terms|privacy)$/.test(url.pathname)) await sendPage(req, res, 'legal.html');
      else if (/^\/poster\/[\w-]+$/.test(url.pathname)) await sendPage(req, res, 'poster.html');
      else if (/^\/(phone|(s|join)\/[\w-]+)?$/.test(url.pathname)) await sendPage(req, res, 'index.html');
      else {
        const full = path.join(PUBLIC, decodeURIComponent(url.pathname));
        need(full.startsWith(PUBLIC + path.sep), 'Page not found', 404);
        await sendFile(req, res, full, url.pathname.startsWith('/vendor/') ? 'public, max-age=86400' : 'no-cache');
      }
    } catch (e) {
      let code = 500;
      if (e instanceof Fail) code = e.code; else if (e instanceof URIError || e.code === 'ERR_INVALID_URL') code = 400;
      if (code === 500) console.error(new Date().toISOString(), req.method, req.url, e);
      if (res.headersSent) { res.destroy(); return; }
      res.statusCode = code;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(JSON.stringify(code === 500 ? { error: 'Server error' } : { error: e.message, params: e.params }));
    }
  });
  server.requestTimeout = 16 * 60_000; // a video on a weak signal; the apps give up after 15 minutes
  const close = () => new Promise((ok) => {
    closed = true;
    clearInterval(beat); clearInterval(hourly); load.stop?.();
    for (const r of rooms.values()) clearTimeout(r.timer);
    for (const s of streams) s.res.end();
    server.close(() => { db.close(); ok(); });
    server.closeAllConnections();
  });
  return { server, db, close, tidy, silent, sweep: dispatch.sweep };
}
