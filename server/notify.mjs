// Who is told what. People choose their topics for each search; until they do, the usual ones for their role apply.
// Nobody is told about anything they could not see in the app: the rights are checked again for every notification.
import { distance } from '../public/geo.js';
import { translator } from './text.mjs';

// can: the right somebody needs (see privacy.mjs). usual: on unless switched off. offered: who may choose it at all.
// Relatives may follow everything, but are not told about a find or the end of the search unless they ask for it:
// that news should come from a person.
export const TOPICS = {
  notice: { usual: ['volunteer', 'family', 'staff'] },
  mine: { usual: ['volunteer', 'family', 'staff'] },
  safety: { can: 'reports', usual: ['volunteer', 'staff'] },
  tasks: { can: 'ground', usual: ['volunteer'] },
  end: { usual: ['volunteer', 'staff'] },
  chat: { can: 'chat', usual: [] },
  reports: { can: 'reports', usual: [], offered: ['family', 'staff'] },
  progress: { can: 'ground', usual: [], offered: ['family', 'staff'] },
  team: { usual: ['staff'], offered: ['staff'] },
};
const NEAR = 3000; // meters: a danger or a new area further away does not concern somebody on foot
const FAR = 50_000; // nobody is asked to go further than this unless they said they would
const OUT = 30 * 60_000; // whoever sent a position since then is out there
const groupOf = (role) => (role === 'admin' || role === 'moderator' ? 'staff' : role === 'family' ? 'family' : 'volunteer');

export function createNotifier({ db, pusher, now, canSee, roleOf, log = console.error }) {
  // Has done something in this search, or belongs to it. Everybody else only hears of it after asking to.
  const INVOLVED = `(EXISTS(SELECT 1 FROM roles x WHERE x.case_id=:c AND x.user_id=u.id AND x.role<>'pending') OR ${['sessions', 'pins', 'offers', 'messages', 'grounds'].map((t) => `EXISTS(SELECT 1 FROM ${t} x WHERE x.case_id=:c AND x.user_id=u.id)`).join(' OR ')})`;
  const offered = (c, user, role) => {
    const can = canSee(c, user, role), g = groupOf(role);
    return Object.keys(TOPICS).filter((k) => { const x = TOPICS[k]; return (!x.can || can[x.can]) && (!x.offered || x.offered.includes(g)); });
  };
  const usual = (role) => Object.keys(TOPICS).filter((k) => TOPICS[k].usual.includes(groupOf(role)));
  const chosen = (role, row) => (row.topics !== null && row.topics !== undefined ? row.topics.split(',') : row.involved ? usual(role) : []);

  // To somebody in particular, on all their devices.
  const deliver = (users, make) => {
    const list = users.flatMap((u) => db.all('SELECT * FROM pushes WHERE user_id=?', u));
    const one = async (d) => {
      try { if (!await pusher.send(d, make(translator(d.lang)))) db.run('DELETE FROM pushes WHERE address=?', d.address); }
      catch (e) { log(new Date().toISOString(), 'Notification not sent:', e.message); }
    };
    // A few at a time, so that a big search does not open a thousand connections at once.
    const worker = async () => { while (list.length) await one(list.shift()); };
    return Promise.all(Array.from({ length: Math.min(20, list.length) }, worker));
  };
  const message = (c, { topic, text, params = {}, urgent = false, tag = topic, order, choices }) => (tr) => {
    const p = Object.fromEntries(Object.entries(params).map(([k, v]) => [k, v?.tr ? tr(v.tr) : v])), body = tr(text, p);
    return { title: c.name, body: body.length > 300 ? `${body.slice(0, 299)}…` : body, url: `/s/${c.id}`, case: c.id, tag: `${c.id}-${tag}`, topic, urgent,
      ...(order ? { order, choices: Object.entries(choices).map(([status, label]) => ({ status, label: tr(label) })) } : {}) };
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
        return seen && !local && away > FAR ? [] : [{ user: r.id, away }];
      });
    },
    // A question to one person about their request. order, choices: it can be answered from the notification itself.
    ask(c, userId, m) {
      const topics = db.get('SELECT topics FROM follows WHERE case_id=? AND user_id=?', c.id, userId)?.topics ?? 'mine';
      return pusher && topics.split(',').includes('mine') ? deliver([userId], message(c, { topic: 'mine', urgent: true, ...m })) : Promise.resolve();
    },
    // c: the search as it was when it happened. near: only for volunteers who are out there, close to this place (true: anywhere).
    // but: who caused it. to: only this person. unless: whoever has this topic was told already.
    tell(c, m) {
      if (!pusher) return Promise.resolve();
      const rows = db.all(`SELECT DISTINCT u.id, f.topics, ${INVOLVED} AS involved FROM pushes p JOIN users u ON u.id=p.user_id LEFT JOIN follows f ON f.user_id=u.id AND f.case_id=:c WHERE :to IS NULL OR u.id=:to`, { c: c.id, to: m.to ?? null });
      const users = rows.filter((row) => {
        if (row.id === m.but) return false;
        const user = db.get('SELECT * FROM users WHERE id=?', row.id), role = roleOf(user, c.id);
        if (role === 'blocked') return false;
        if (m.to) return (row.topics ?? 'mine').split(',').includes('mine');
        if (!canSee(c, user, role).details || !offered(c, user, role).includes(m.topic) || !chosen(role, row).includes(m.topic)) return false;
        if (m.unless && offered(c, user, role).includes(m.unless) && chosen(role, row).includes(m.unless)) return false;
        if (!m.near || groupOf(role) !== 'volunteer') return true;
        const s = db.get('SELECT lat, lng FROM sessions WHERE case_id=? AND user_id=? AND ended IS NULL AND last_t>?', c.id, row.id, now() - OUT);
        return !!s && (m.near === true || distance(s, m.near) < NEAR);
      }).map((r) => r.id);
      return deliver(users, message(c, m));
    },
    // Main admins hear of new searches; people who asked for it hear when somebody goes missing near them.
    waiting: (c) => (pusher ? deliver(db.all('SELECT id FROM users WHERE admin=1').map((u) => u.id), message(c, { topic: 'site', text: 'A new search is waiting for your approval.' })) : Promise.resolve()),
    missing(c, but) {
      if (!pusher || c.demo) return Promise.resolve();
      const at = { lat: Math.round(c.seen_lat * 20) / 20, lng: Math.round(c.seen_lng * 20) / 20 }; // no better than what everybody may see
      const users = db.all('SELECT * FROM nearby').filter((n) => n.user_id !== but && distance(n, at) < n.km * 1000 + 3000).map((n) => n.user_id);
      return deliver(users, message(c, { topic: 'nearby', text: 'Missing near you. Can you help search?' }));
    },
    settings(c, user, role) {
      const row = db.get(`SELECT f.topics, ${INVOLVED} AS involved FROM users u LEFT JOIN follows f ON f.user_id=u.id AND f.case_id=:c WHERE u.id=:u`, { c: c.id, u: user.id }), on = chosen(role, row);
      return offered(c, user, role).map((id) => ({ id, on: on.includes(id) }));
    },
    choose(c, user, role, topics) {
      const can = offered(c, user, role);
      db.run('INSERT OR REPLACE INTO follows VALUES(?,?,?)', c.id, user.id, can.filter((k) => topics.includes(k)).join(','));
    },
  };
}
