// Who is told what. People choose their topics for each search; until they do, the usual ones for their role apply.
// Nobody is told about anything they could not see in the app: the rights are checked again for every notification.
import { distance } from '../public/geo.js';
import { translator } from './text.mjs';
import { caseView, seesNeeds } from './privacy.mjs';

// can: the right somebody needs (see privacy.mjs). usual: on unless switched off. offered: who may choose it at all.
// Relatives may follow everything, but are not told about a find or the end of the search unless they ask for it:
// that news should come from a person.
// Whoever has taken something on is not disturbed with these. They find messages in the chat, and the rest behind the bell.
const CAN_WAIT = new Set(['tasks', 'progress', 'reports', 'chat']);
export const TOPICS = {
  notice: { usual: ['volunteer', 'family', 'staff'] },
  mine: { usual: ['volunteer', 'family', 'staff'] },
  safety: { can: 'reports', usual: ['volunteer', 'staff'] },
  tasks: { can: 'jobs', usual: ['volunteer'] },
  end: { usual: ['volunteer', 'staff'] },
  chat: { can: 'chat', usual: [] },
  reports: { can: 'reports', usual: [], offered: ['family', 'staff'] },
  progress: { can: 'ground', usual: [], offered: ['family', 'staff'] },
  team: { usual: ['staff'], offered: ['staff'] },
};
const NEAR = 3000; // meters: a danger or a new area further away does not concern somebody on foot
const FAR = 50_000; // nobody is asked to go further than this unless they said they would
const CLOSE = 10; // kilometers: who is near when they did not say how far they want to hear of things
const OUT = 30 * 60_000; // whoever sent a position since then is out there
export const SILENT = 30 * 60_000, LOST = 12 * 3600_000; // no word from a walk for so long; after half a day somebody just forgot to finish
const groupOf = (role) => (role === 'admin' || role === 'moderator' ? 'staff' : role === 'family' ? 'family' : 'volunteer');

export function createNotifier({ db, pusher, now, canSee, roleOf, arrived = () => {}, log = console.error }) {
  // Has done something in this search, or belongs to it. Everybody else only hears of it after asking to.
  const INVOLVED = `(EXISTS(SELECT 1 FROM roles x WHERE x.case_id=:c AND x.user_id=u.id AND x.role<>'pending') OR ${['sessions', 'pins', 'offers', 'messages', 'grounds'].map((t) => `EXISTS(SELECT 1 FROM ${t} x WHERE x.case_id=:c AND x.user_id=u.id)`).join(' OR ')})`;
  const offered = (c, user, role) => {
    const can = canSee(c, user, role), g = groupOf(role);
    return Object.keys(TOPICS).filter((k) => { const x = TOPICS[k]; return (!x.can || can[x.can]) && (!x.offered || x.offered.includes(g)); });
  };
  const usual = (role) => Object.keys(TOPICS).filter((k) => TOPICS[k].usual.includes(groupOf(role)));
  // An announcement can give the place away, like in caseView. The other texts are ours.
  const tells = (m, can) => can.place || m.topic !== 'notice' || m.text !== '{text}';
  // The main admins answer for every search on the site, so what is for the team reaches them also where they have done nothing yet.
  const busy = (cid, uid) => !!db.get(`SELECT 1 FROM orders o JOIN needs n ON n.id=o.need_id WHERE o.case_id=:c AND o.user_id=:u AND o.status='accepted' AND n.status<>'done'
    UNION ALL SELECT 1 FROM areas WHERE case_id=:c AND user_id=:u AND status='taken' UNION ALL SELECT 1 FROM tasks WHERE case_id=:c AND user_id=:u AND status='taken'`, { c: cid, u: uid });
  const chosen = (role, row) => (row.topics !== null && row.topics !== undefined ? row.topics.split(',') : row.involved ? usual(role) : row.main ? ['team'] : []);

  // Everybody who has done something in this search, belongs to it or chose what to hear about, and the main admins.
  const AROUND = `WITH took(id) AS (SELECT user_id FROM roles WHERE case_id=:c AND role<>'pending' ${['sessions', 'pins', 'offers', 'messages', 'grounds'].map((t) => `UNION SELECT user_id FROM ${t} WHERE case_id=:c`).join(' ')})
    SELECT a.id, f.topics, a.id IN (SELECT id FROM took) AS involved, a.id IN (SELECT id FROM users WHERE admin=1) AS main FROM (SELECT id FROM took UNION SELECT user_id FROM follows WHERE case_id=:c UNION SELECT id FROM users WHERE admin=1) a LEFT JOIN follows f ON f.user_id=a.id AND f.case_id=:c`;

  // What a notification is about, so that a tap can open it. Mostly the tag says it already.
  const TAGS = { pin: 'pin', zone: 'zone', area: 'area', task: 'task', silent: 'walk', order: 'need', near: 'need' };
  const HOME = { need: 'needs', offer: 'offers', pin: 'pins', area: 'areas', task: 'tasks', zone: 'zones', ground: 'grounds', walk: 'sessions' };
  const aboutOf = ({ about, tag }) => { const [, kind, id] = /^([a-z]+)-(.+)$/.exec(tag ?? '') ?? []; return about ?? (Object.hasOwn(TAGS, kind ?? '') ? { kind: TAGS[kind], id } : null); };
  const stillThere = ({ kind, id }, cid) => !id || (kind === 'join' ? !!db.get("SELECT 1 FROM roles WHERE case_id=? AND user_id=? AND role<>'blocked'", cid, id) : !HOME[kind] || !!db.get(`SELECT 1 FROM ${HOME[kind]} WHERE id=? AND case_id=?`, id, cid));

  // Who is out and has gone silent, in one line. Null if nobody is.
  const quiet = (cid) => {
    const list = db.all('SELECT s.id, s.user_id, p.name FROM sessions s JOIN people p ON p.id=s.user_id WHERE s.case_id=? AND s.ended IS NULL AND COALESCE(s.last_t, s.started)<? AND COALESCE(s.last_t, s.started)>?', cid, now() - SILENT, now() - LOST);
    if (!list.length) return null;
    const one = list.length === 1 ? list[0] : null;
    return { topic: 'team', tag: 'silent-team', but: one?.user_id, about: { kind: 'walk', ...(one ? { id: one.id } : {}) },
      ...(one ? { text: 'No signal from {name} for half an hour. Are they all right?', params: { name: one.name } } : { text: 'No signal from {n} people for half an hour. Are they all right?', params: { n: list.length } }) };
  };
  // What the team has nothing to do with any more leaves the list: it was decided, let in, taken care of.
  const settled = (cid, { topic, tag }) => {
    if (topic !== 'team') return false;
    const [, kind, id] = /^(pin|join|ground)-(.+)$/.exec(tag ?? '') ?? [];
    if (kind === 'pin') { const p = db.get('SELECT type, status FROM pins WHERE id=?', id); return !!p && p.status !== 'open' && !(p.type === 'sos' && p.status === 'verified'); }
    if (kind === 'join') return db.get('SELECT role FROM roles WHERE case_id=? AND user_id=?', cid, id)?.role !== 'pending';
    if (kind === 'ground') { const g = db.get('SELECT status FROM grounds WHERE id=?', id); return !!g && g.status !== 'open'; }
    return !!tag && db.get('SELECT status FROM needs WHERE id=?', tag)?.status === 'done';
  };

  // The notification centre: whatever somebody is told is kept for a while, except messages, which have a place of their own.
  const KEEP = 30 * 86400_000, MOST = 100;
  const render = (tr, text, params) => tr(text, Object.fromEntries(Object.entries(params).map(([k, v]) => [k, v?.tr ? tr(v.tr) : k === 'name' && typeof v === 'string' ? v.replace(/^Anonymous(?= \d+$)/, tr('Anonymous')) : v])));
  const keep = (c, users, { topic, text, params = {}, urgent = false, tag, order, about, with: talk }) => {
    if (!users.length || talk || topic === 'chat' || tag === 'team-chat') return;
    const what = aboutOf({ about, tag });
    db.tx(() => {
      for (const u of users) {
        if (tag) db.run('DELETE FROM notices WHERE case_id=? AND tag=? AND user_id=?', c.id, tag, u);
        db.run('INSERT INTO notices(user_id,case_id,topic,tag,text,params,urgent,order_id,about,t) VALUES(?,?,?,?,?,?,?,?,?,?)', u, c.id, topic, tag ?? null, text, JSON.stringify(params), urgent ? 1 : 0, order ?? null, what ? JSON.stringify(what) : null, now());
      }
    });
    arrived(users);
  };
  // The rights are checked again when it is read: somebody may have lost them since, or what it was about is gone.
  const notices = (user, tr) => {
    const cases = new Map(), silences = new Map(), out = [];
    const of = (cid) => {
      if (!cases.has(cid)) { const c = db.get('SELECT * FROM cases WHERE id=?', cid), role = roleOf(user, cid), can = canSee(c, user, role); cases.set(cid, { c, role, can, topics: offered(c, user, role), view: caseView(c, can, false) }); }
      return cases.get(cid);
    };
    for (let n of db.all('SELECT * FROM notices WHERE user_id=? AND t>? ORDER BY id DESC', user.id, now() - KEEP)) {
      const { c, role, can, topics, view } = of(n.case_id), pin = /^pin-(.+)$/.exec(n.tag ?? '')?.[1];
      if (c.deleted_t || role === 'blocked' || (pin && !db.get('SELECT 1 FROM pins WHERE id=?', pin))) continue;
      if (n.topic === 'site' ? !user.admin : n.topic === 'nearby' ? c.status !== 'active' || (/^near-/.test(n.tag ?? '') ? !seesNeeds(can) : !c.listed) : n.topic !== 'end' && (!can.details || !topics.includes(n.topic) || !tells(n, can))) continue;
      if (settled(c.id, n)) continue;
      if (n.tag === 'silent-team') { // as it is now, not as it was
        if (!silences.has(c.id)) silences.set(c.id, quiet(c.id));
        const q = silences.get(c.id);
        if (!q) continue;
        n = { ...n, text: q.text, params: JSON.stringify(q.params), about: JSON.stringify(q.about) };
      }
      const about = n.about && JSON.parse(n.about);
      const o = n.order_id && db.get("SELECT o.status, n.status AS need, (SELECT COUNT(*) FROM orders x WHERE x.need_id=o.need_id AND x.id<>o.id AND x.status='accepted') AS others FROM orders o JOIN needs n ON n.id=o.need_id WHERE o.id=? AND o.user_id=?", n.order_id, user.id);
      out.push({ id: String(n.id), case: c.id, case_name: view.name, topic: n.topic, title: view.name, text: render(tr, n.text, JSON.parse(n.params)), t: n.t, read: !!n.read, urgent: !!n.urgent, ...(about && stillThere(about, c.id) ? { about } : {}), ...(pin ? { pin } : {}),
        ...(n.order_id ? { order: n.order_id, status: !o ? 'gone' : o.status === 'missed' && o.need === 'open' ? 'sent' : o.status, others: o?.others ?? 0 } : {}) });
      if (out.length === MOST) break;
    }
    // First what waits for an answer, what they promised, and what is urgent and new. Then the newest.
    const first = (x) => ['sent', 'accepted'].includes(x.status) || (x.urgent && !x.read && !x.order);
    return [...out.filter(first), ...out.filter((x) => !first(x))];
  };

  // To somebody in particular, on all their devices.
  const deliver = (users, make) => {
    if (!pusher) return Promise.resolve();
    const list = users.flatMap((u) => db.all('SELECT * FROM pushes WHERE user_id=?', u));
    const one = async (d) => {
      try { if (!await pusher.send(d, make(translator(d.lang)))) db.run('DELETE FROM pushes WHERE address=?', d.address); }
      catch (e) { log(new Date().toISOString(), 'Notification not sent:', e.message); }
    };
    // A few at a time, so that a big search does not open a thousand connections at once.
    const worker = async () => { while (list.length) await one(list.shift()); };
    return Promise.all(Array.from({ length: Math.min(20, list.length) }, worker));
  };
  const message = (c, { topic, text, params = {}, urgent = false, tag, order, choices, about, with: talk }) => (tr) => {
    const body = render(tr, text, params), what = aboutOf({ about, tag });
    return { title: c.name, body: body.length > 300 ? `${body.slice(0, 299)}…` : body, url: `/s/${c.id}${what ? `?about=${what.kind}${what.id ? `.${what.id}` : ''}` : ''}`, case: c.id, tag: `${c.id}-${tag ?? topic}`, topic, urgent,
      ...(talk ? { with: talk } : {}), ...(order ? { order, choices: Object.entries(choices).map(([status, label]) => ({ status, label: tr(label) })) } : {}) };
  };

  const placeOf = (cid, u) => db.get('SELECT lat, lng FROM sessions WHERE case_id=? AND user_id=? AND lat IS NOT NULL AND last_t>? ORDER BY last_t DESC LIMIT 1', cid, u, now() - 86400_000) ?? db.get('SELECT lat, lng FROM offers WHERE case_id=? AND user_id=?', cid, u);

  return {
    hears: (userId) => !!pusher && !!db.get('SELECT 1 FROM pushes WHERE user_id=?', userId),
    // Who could be asked to go to this place although they did not volunteer for it: people with notifications on who took part in this
    // search, or want to know when somebody goes missing around here. Not those who switched off what concerns them, no relatives, not the team.
    reach(c, at) {
      if (!pusher) return [];
      const rows = db.all(`SELECT DISTINCT u.id, f.topics, n.lat, n.lng, n.km, ${INVOLVED} AS involved FROM pushes p JOIN users u ON u.id=p.user_id LEFT JOIN follows f ON f.user_id=u.id AND f.case_id=:c LEFT JOIN nearby n ON n.user_id=u.id`, { c: c.id });
      return rows.flatMap((r) => {
        const local = !!r.km && !!c.listed && !c.demo && distance(r, at) < r.km * 1000 + 3000;
        if (r.topics !== null ? !r.topics.split(',').includes('mine') : !r.involved && !local) return [];
        const user = db.get('SELECT * FROM users WHERE id=?', r.id), role = roleOf(user, c.id), can = canSee(c, user, role);
        if (role === 'blocked' || groupOf(role) !== 'volunteer' || !can.details || !can.place || !can.ground) return [];
        const seen = placeOf(c.id, r.id) ?? (r.km ? r : null), away = seen ? distance(seen, at) : Infinity;
        return seen && !local && away > FAR ? [] : [{ user: r.id, away, near: seesNeeds(can) && (local || away <= (r.km ?? CLOSE) * 1000) }];
      });
    },
    // Besides those who are asked one by one, everybody close by hears of it at once, and each of them once. Whoever goes says so in the list.
    near(c, n, people) {
      const m = { topic: 'nearby', text: n.kind ? 'Help is needed near you: {kind}. {place}. Can you go?' : 'Help is needed near you: {place}. Can you go?', params: { ...(n.kind ? { kind: { tr: n.kind } } : {}), place: n.text }, urgent: true, tag: `near-${n.id}` };
      keep(c, people, m);
      deliver(people, message(c, m));
    },
    // A question to one person about their request. order, choices: it can be answered from the notification itself.
    ask(c, userId, m) {
      const topics = db.get('SELECT topics FROM follows WHERE case_id=? AND user_id=?', c.id, userId)?.topics ?? 'mine';
      if (!topics.split(',').includes('mine')) return Promise.resolve();
      keep(c, [userId], { topic: 'mine', urgent: true, ...m });
      return deliver([userId], message(c, { topic: 'mine', urgent: true, ...m }));
    },
    // c: the search as it was when it happened. near: only for volunteers who are out there, close to this place (true: anywhere).
    // but: who caused it. to: only this person. unless: whoever has this topic was told already.
    tell(c, m) {
      const rows = m.to ? [{ id: m.to, topics: db.get('SELECT topics FROM follows WHERE case_id=? AND user_id=?', c.id, m.to)?.topics ?? null }] : db.all(AROUND, { c: c.id });
      const users = rows.filter((row) => {
        if (row.id === m.but) return false;
        const user = db.get('SELECT * FROM users WHERE id=?', row.id), role = roleOf(user, c.id);
        if (!user || role === 'blocked') return false;
        if (m.to) return (row.topics ?? 'mine').split(',').includes('mine');
        const can = canSee(c, user, role);
        if (!can.details || !tells(m, can) || !offered(c, user, role).includes(m.topic) || !chosen(role, row).includes(m.topic)) return false;
        if (m.unless && offered(c, user, role).includes(m.unless) && chosen(role, row).includes(m.unless)) return false;
        if (!m.near || groupOf(role) !== 'volunteer') return true;
        const s = db.get('SELECT lat, lng FROM sessions WHERE case_id=? AND user_id=? AND ended IS NULL AND last_t>?', c.id, row.id, now() - OUT);
        return !!s && (m.near === true || distance(s, m.near) < NEAR);
      }).map((r) => r.id);
      keep(c, users, m);
      return deliver(CAN_WAIT.has(m.topic) && !m.urgent && !m.to ? users.filter((id) => !busy(c.id, id)) : users, message(c, m));
    },
    notices, quiet,
    // Main admins hear of new searches; people who asked for it hear when somebody goes missing near them.
    waiting(c) {
      const users = db.all('SELECT id FROM users WHERE admin=1').map((u) => u.id), m = { topic: 'site', text: 'A new search is waiting for your approval.' };
      keep(c, users, m);
      return deliver(users, message(c, m));
    },
    missing(c, but) {
      if (c.demo) return Promise.resolve();
      const at = { lat: Math.round(c.seen_lat * 20) / 20, lng: Math.round(c.seen_lng * 20) / 20 }; // no better than what everybody may see
      const users = db.all('SELECT * FROM nearby').filter((n) => n.user_id !== but && distance(n, at) < n.km * 1000 + 3000).map((n) => n.user_id);
      const m = { topic: 'nearby', text: 'Missing near you. Can you help search?' };
      keep(c, users, m);
      return deliver(users, message(c, m));
    },
    settings(c, user, role) {
      const row = db.get(`SELECT f.topics, u.admin AS main, ${INVOLVED} AS involved FROM users u LEFT JOIN follows f ON f.user_id=u.id AND f.case_id=:c WHERE u.id=:u`, { c: c.id, u: user.id }), on = chosen(role, row);
      return offered(c, user, role).map((id) => ({ id, on: on.includes(id) }));
    },
    choose(c, user, role, topics) {
      const can = offered(c, user, role);
      db.run('INSERT OR REPLACE INTO follows VALUES(?,?,?)', c.id, user.id, can.filter((k) => topics.includes(k)).join(','));
    },
  };
}
