// Finds somebody for what the team needs, like a courier service whose couriers are all volunteers.
// The team only says what is needed and where. The nearest are asked together, and more of them every few minutes until
// as many accepted as the team needs. Everybody else close by is told at once that help is needed, see notify.near. The others are then told so, and may still go. A no is replaced by the next person at once. Those who made themselves available come first, then others who turned on notifications.
// need: open -> taken -> done.   order (one person asked for one need): sent -> accepted -> done, or declined, or missed (too late, or not heard of again).
import { KINDS, mentions, wordsOf } from '../public/help.js';
import { distance } from '../public/geo.js';
import { translator } from './text.mjs';

const MIN = 60_000;
const ANSWER = 10 * MIN; // to answer
const WAVE = 20, EACH = 10, WAVES = 5; // so many are asked together (or EACH for everyone needed, if that is more), and so many more after every while, until enough accepted; never more than all waves at once
const START = 3 * MIN; // how long a while is. When no volunteer is left, the others are asked after this too
const AGAIN = 60 * MIN; // whoever missed a request gets the same one once more after this, and then no more
const SILENT = 3, SLEEP = 8 * 60 * MIN; // whoever left so many requests without any answer is probably asleep, and gets no more for so long
const REST = 120 * MIN; // people who did not volunteer for this are left alone for so long after a request they did not take
const FRESH = 15 * MIN; // a place this new is where they really are
// Whoever accepted is asked whether they are still on it: first when they had time to get there and do it, then every hour.
const firstCheck = (meters) => 45 * MIN + (meters / 1000) * 2 * MIN;
const CHECK = 60 * MIN;
const LANGS = ['en', 'hu'].map(translator);

export function createDispatch({ db, now, id, notify, shown, roleOf, changed, need: must }) {
  const wait = new Map(); // needs nobody was found for: when to look again
  const held = new Map(); // needs somebody in particular is asked for first: until when
  const active = "status IN ('sent','accepted')";
  const needOf = (nid) => db.get('SELECT * FROM needs WHERE id=?', nid);
  const openCase = (cid) => db.get("SELECT * FROM cases WHERE id=? AND status='active' AND deleted_t IS NULL", cid);
  const activeOf = (n) => db.all(`SELECT * FROM orders WHERE need_id=? AND ${active}`, n.id);
  const told = (n) => changed(n.case_id, 'needs', 'offers', ...(n.area_id ? ['areas'] : []));
  const freeArea = (n, userId) => db.run("UPDATE areas SET status='open', user_id=NULL WHERE id=? AND user_id=? AND status='taken'", n.area_id, userId);

  // ---- who ----
  // The next ones to ask, at most so many. asked: volunteers were asked just now, so the others have to wait. some: somebody has this question open.
  // Nobody gets a second question while the first is open, unless there is nobody else at all; then only as many as are needed.
  const heardOf = (n) => new Set(db.all('SELECT user_id FROM notices WHERE case_id=? AND tag=?', n.case_id, `near-${n.id}`).map((x) => x.user_id));
  // Everybody close by who was not asked themselves, is not on the way already and has not heard of it yet.
  const callNear = (c, n, reached) => {
    const skip = heardOf(n), kind = KINDS.find((k) => k.label === n.kind), words = kind && LANGS.flatMap((tr) => wordsOf(kind, tr));
    for (const o of db.all("SELECT user_id FROM orders WHERE case_id=? AND (need_id=? OR status='accepted')", c.id, n.id)) skip.add(o.user_id);
    for (const o of db.all('SELECT user_id, text FROM offers WHERE case_id=? AND ready=1', c.id)) if (!words || mentions(o.text, words)) skip.add(o.user_id); // their turn comes
    const people = reached().filter((p) => p.near && !skip.has(p.user)).map((p) => p.user);
    if (people.length) notify.near(c, n, people);
    return people.length;
  };
  const candidates = (c, n, max, asked, some, reached) => {
    const kind = KINDS.find((k) => k.label === n.kind), words = kind && LANGS.flatMap((tr) => wordsOf(kind, tr)), fits = (text) => !words || mentions(text, words);
    const offers = new Map(db.all('SELECT * FROM offers WHERE case_id=?', c.id).map((o) => [o.user_id, o]));
    // Everything anybody was asked in this search, read once.
    const past = new Map();
    for (const o of db.all('SELECT need_id, user_id, status, changed_t, until, times FROM orders WHERE case_id=?', c.id)) past.set(o.user_id, [...(past.get(o.user_id) ?? []), o]);
    const askable = (u) => {
      const mine = past.get(u) ?? [], before = mine.find((o) => o.need_id === n.id), said = Math.max(now() - SLEEP, ...mine.filter((o) => ['accepted', 'declined', 'done'].includes(o.status)).map((o) => o.changed_t));
      if (mine.some((o) => o.status === 'accepted') || (before && !(before.status === 'missed' && before.changed_t <= now() - AGAIN && before.times < 2))) return false;
      if (mine.filter((o) => (o.status === 'sent' || (o.status === 'missed' && o.changed_t >= o.until)) && o.changed_t > said).length >= SILENT) return false;
      return roleOf({ id: u }, c.id) !== 'blocked';
    };
    // Nearest first, and only so many are looked at as are needed.
    const first = (list) => { const out = []; for (const p of list) { if (out.length >= max) break; if (askable(p.user) && (p.hears?.() ?? true)) out.push(p.user); } return out; };
    const ready = [];
    for (const o of offers.values()) {
      if (!o.ready || !fits(o.text)) continue;
      const base = { lat: o.base_lat ?? o.lat, lng: o.base_lng ?? o.lng }, fresh = o.at_t > now() - FRESH, away = distance(fresh ? o : base, n);
      if (o.km && Math.min(away, distance(base, n)) > o.km * 1000) continue;
      ready.push({ user: o.user_id, away, hears: () => fresh || notify.hears(o.user_id) });
    }
    ready.sort((a, b) => a.away - b.away);
    const open = (p) => (past.get(p.user) ?? []).some((o) => o.status === 'sent');
    const best = first(ready.filter((p) => !open(p)));
    if (best.length || asked) return best;
    const twice = some ? [] : first(ready.filter(open)).slice(0, n.count);
    if (twice.length) return twice;
    const tired = (u) => (past.get(u) ?? []).some((o) => o.status === 'sent' || (['missed', 'declined'].includes(o.status) && o.changed_t > now() - REST));
    const heard = heardOf(n);
    const others = reached().filter((p) => !heard.has(p.user) && !offers.get(p.user)?.ready && !tired(p.user))
      .map((p) => ({ ...p, fits: !!words && fits(offers.get(p.user)?.text ?? '') }))
      .sort((a, b) => b.fits - a.fits || (a.away === b.away ? 0 : a.away - b.away));
    const more = first(others);
    return more.length ? more : first(ready.filter((p) => !open(p)).map(({ user }) => ({ user }))); // their phone cannot ring, but they may have a look
  };

  // ---- asking ----
  const ask = (c, n, users) => {
    const orders = users.map((u) => ({ id: id(), case_id: c.id, need_id: n.id, user_id: u, status: 'sent', t: now(), changed_t: now(), until: now() + ANSWER, times: 1 + (db.get('SELECT times FROM orders WHERE need_id=? AND user_id=?', n.id, u)?.times ?? 0) }));
    db.tx(() => {
      for (const o of orders) {
        db.run('DELETE FROM orders WHERE need_id=? AND user_id=?', n.id, o.user_id);
        db.insert('orders', o);
      }
    });
    told(n);
    const m = { text: n.kind ? 'Needed: {kind}. {place}. Can you go?' : 'The team needs you: {place}. Can you go?', params: { kind: { tr: n.kind }, place: n.text }, tag: `order-${n.id}` };
    for (const o of orders) notify.ask(c, o.user_id, { ...m, order: o.id, choices: { accepted: 'I’m going', declined: 'I can’t' } });
  };
  const seek = (nid) => {
    const n = needOf(nid), c = n?.status === 'open' && openCase(n.case_id);
    if (!c || held.get(nid) > now()) return;
    held.delete(nid);
    const { asked, last } = db.get("SELECT COUNT(*) asked, MAX(t) last FROM orders WHERE need_id=? AND status='sent'", nid);
    const room = Math.max(WAVE, EACH * n.count) * Math.min(WAVES, 1 + Math.floor((now() - n.changed_t) / START)) - asked;
    if (room <= 0) return;
    let all = null;
    const reached = () => (all ??= notify.reach(c, n)), users = candidates(c, n, room, last > now() - START, asked > 0, reached);
    if (users.length) { wait.delete(nid); ask(c, n, users); }
    const called = callNear(c, n, reached);
    if (users.length) return;
    wait.set(nid, Math.max(now() + MIN, last > now() - START ? last + START : now() + (called ? START : 5 * MIN))); // or until somebody turns up, see wake
    if (asked || called) return;
    if (db.run('UPDATE needs SET told=1 WHERE id=? AND told=0', nid).changes) {
      const { found } = db.get("SELECT COUNT(*) found FROM orders WHERE need_id=? AND status IN ('accepted','done')", nid);
      notify.tell(c, { topic: 'team', text: found ? 'Not enough people yet: {place} ({n} of {count})' : 'Nobody could be found yet: {place}', params: { place: n.text, n: found, count: n.count }, tag: nid, about: { kind: 'need', id: nid } });
    }
  };
  const wake = () => wait.clear(); // somebody new can be asked, so it is worth looking again
  const seekAll = (cid) => { for (const n of db.all("SELECT id FROM needs WHERE case_id=? AND status='open' ORDER BY t", cid)) seek(n.id); };
  // How the need stands, by what everybody said. left: who has just finished or given up; their area goes to somebody else who is on it.
  const settle = (n, left) => {
    const of = (status) => db.all('SELECT user_id FROM orders WHERE need_id=? AND status=? ORDER BY changed_t, rowid', n.id, status), going = of('accepted'), did = of('done');
    const status = going.length + did.length < n.count ? 'open' : going.length ? 'taken' : 'done', holder = going[0] ?? (status === 'done' ? did[0] : null);
    db.run('UPDATE needs SET status=?, changed_t=? WHERE id=? AND status<>?', status, now(), n.id, status);
    if (status === 'done') db.run("UPDATE orders SET status='missed', changed_t=? WHERE need_id=? AND status='sent'", now(), n.id);
    db.run("UPDATE areas SET status=?, user_id=? WHERE id=? AND user_id=? AND status='taken'", going.length ? 'taken' : status, holder?.user_id ?? null, n.area_id, left);
  };
  // This person is out of it. If it was only up to them, somebody else is looked for.
  const release = (o, status) => {
    const n = needOf(o.need_id);
    db.tx(() => {
      db.run('UPDATE orders SET status=?, changed_t=?, checking=0 WHERE id=?', status, now(), o.id);
      if (o.status === 'accepted') settle(n, o.user_id);
    });
    told(n);
    wake();
    held.delete(n.id);
    seek(n.id);
  };
  const callOff = (c, n, orders) => { for (const o of orders) notify.ask(c, o.user_id, { text: 'You don’t have to go any more: {place}', params: { place: n.text }, tag: `order-${n.id}` }); };
  const finish = (n) => {
    db.tx(() => {
      db.run("UPDATE areas SET status='done' WHERE id=? AND status='taken' AND user_id IN (SELECT user_id FROM orders WHERE need_id=? AND status='accepted')", n.area_id, n.id);
      db.run(`UPDATE orders SET status=CASE status WHEN 'accepted' THEN 'done' ELSE 'missed' END, changed_t=?, checking=0 WHERE need_id=? AND ${active}`, now(), n.id);
      db.run("UPDATE needs SET status='done', changed_t=? WHERE id=?", now(), n.id);
    });
    told(n);
  };

  const tellTeam = (c, user, n, text) => notify.tell(c, { topic: 'team', text, params: { name: shown(user), place: n.text }, but: user.id, tag: n.id, about: { kind: 'need', id: n.id } });
  const busyElsewhere = (c, user, n) => db.get("SELECT 1 FROM orders WHERE case_id=? AND user_id=? AND need_id<>? AND status='accepted'", c.id, user.id, n.id);
  const accept = (c, user, n, o) => {
    const at = db.get('SELECT lat, lng, at_t FROM offers WHERE case_id=? AND user_id=? AND ready=1', c.id, user.id);
    db.tx(() => {
      db.run("UPDATE orders SET status='accepted', changed_t=?, until=?, checking=0, lat=?, lng=?, at_t=? WHERE id=?", now(), now() + firstCheck(at ? distance(at, n) : 0), at?.lat ?? null, at?.lng ?? null, at?.at_t ?? null, o.id);
      settle(n, null);
      db.run("UPDATE areas SET status='taken', user_id=? WHERE id=? AND status='open'", user.id, n.area_id);
    });
    told(n);
    tellTeam(c, user, n, '{name} is on the way: {place}');
    for (const x of db.all("SELECT * FROM orders WHERE case_id=? AND user_id=? AND status='sent'", c.id, user.id)) release(x, 'missed'); // one thing at a time
  };

  return {
    seekAll,
    wake,
    finish,
    // first: the team would like this person. If they cannot go, others are asked as usual.
    create(c, user, n, first = null) {
      const row = { id: id(), case_id: c.id, user_id: user.id, ...n, t: now(), changed_t: now() };
      db.insert('needs', row);
      if (first) {
        ask(c, row, [first]);
        held.set(row.id, now() + ANSWER);
        for (const o of db.all(`SELECT * FROM orders WHERE case_id=? AND user_id=? AND need_id<>? AND ${active}`, c.id, first, row.id)) release(o, 'declined');
      } else { told(row); seek(row.id); }
      return row.id;
    },
    // also: yes, although somebody else is going already.
    answer(c, user, o, said) {
      const status = said === 'also' ? 'accepted' : said;
      const n = needOf(o.need_id), tell = (text) => tellTeam(c, user, n, text);
      if (o.status === status) { // sent again after a lost answer, or: yes, still on it
        if (o.checking) { db.run('UPDATE orders SET checking=0, until=? WHERE id=?', now() + CHECK, o.id); told(n); }
        return;
      }
      must({ accepted: ['sent', 'missed'], declined: ['sent', 'missed', 'accepted'], done: ['accepted'] }[status].includes(o.status), 'It is already settled', 410);
      if (status === 'done') { release(o, 'done'); tell('{name} is done: {place}'); return; }
      if (status === 'declined') {
        if (o.status === 'accepted') tell('{name} can’t go: {place}');
        release(o, 'declined');
        return;
      }
      must(n.status !== 'done', 'It is already settled', 410);
      must(!busyElsewhere(c, user, n), 'Finish the other one first', 400);
      if (n.status === 'taken' && said !== 'also') { // they could not know, so they are asked again
        notify.ask(c, user.id, { text: n.count > 1 ? 'Enough people are going already: {place}. Do you want to go too?' : 'Somebody is going already: {place}. Do you want to go too?', params: { place: n.text }, tag: `order-${n.id}`, order: o.id, choices: { also: 'I’m going too', declined: 'I can’t' } });
        must(false, 'Somebody is going already. You can go too.', 409);
      }
      accept(c, user, n, o);
    },
    // Somebody saw it in the list and goes without having been asked, also when enough are going already.
    take(c, user, n) {
      must(n.status !== 'done', 'It is already settled', 409);
      const old = db.get('SELECT * FROM orders WHERE need_id=? AND user_id=?', n.id, user.id);
      if (old?.status === 'accepted') { this.answer(c, user, old, 'accepted'); return old.id; }
      must(old?.status !== 'done', 'It is already settled', 409);
      must(!busyElsewhere(c, user, n), 'Finish the other one first', 400);
      const o = old ?? { id: id(), case_id: c.id, need_id: n.id, user_id: user.id, status: 'sent', t: now(), changed_t: now(), until: now(), times: 1 };
      if (!old) db.insert('orders', o);
      accept(c, user, n, o);
      return o.id;
    },
    cancel(c, n) {
      const orders = activeOf(n);
      for (const o of orders) freeArea(n, o.user_id);
      db.run('DELETE FROM needs WHERE id=?', n.id);
      wait.delete(n.id); held.delete(n.id);
      told(n);
      callOff(c, n, orders);
    },
    // The team does not want to wait for the person who accepted.
    next(c, n) {
      const orders = activeOf(n).filter((o) => o.status === 'accepted');
      db.tx(() => {
        for (const o of orders) { db.run("UPDATE orders SET status='declined', changed_t=?, checking=0 WHERE id=?", now(), o.id); freeArea(n, o.user_id); }
        db.run("UPDATE needs SET status='open', changed_t=? WHERE id=?", now(), n.id);
      });
      callOff(c, n, orders);
      told(n);
      seek(n.id);
    },
    // Somebody is not available any more, was banned, or is leaving.
    drop(c, user) {
      for (const o of db.all(`SELECT * FROM orders WHERE case_id=? AND user_id=? AND ${active}`, c.id, user.id)) {
        if (o.status === 'accepted') notify.tell(c, { topic: 'team', text: '{name} can’t go: {place}', params: { name: shown(user), place: needOf(o.need_id).text }, but: user.id, tag: o.need_id, about: { kind: 'need', id: o.need_id } });
        release(o, 'declined');
      }
    },
    // Runs every few seconds. Everything it goes by is in the database, so a restart loses nothing.
    sweep() {
      // Those who did not answer: all at once, and then somebody else is looked for, once for each need.
      const silent = db.all("UPDATE orders SET status='missed', changed_t=? WHERE status='sent' AND until<=? RETURNING need_id", now(), now());
      for (const nid of new Set(silent.map((o) => o.need_id))) { wait.delete(nid); held.delete(nid); told(needOf(nid)); }
      for (const { id: oid } of db.all("SELECT id FROM orders WHERE status='accepted' AND until<=?", now())) {
        const o = db.get(`SELECT * FROM orders WHERE id=? AND ${active}`, oid), n = o && needOf(o.need_id), c = o && openCase(o.case_id);
        if (!c) continue;
        const searching = db.get('SELECT 1 FROM sessions WHERE case_id=? AND user_id=? AND ended IS NULL AND last_t>?', c.id, o.user_id, now() - FRESH);
        if (searching) { db.run('UPDATE orders SET checking=0, until=? WHERE id=?', now() + CHECK, o.id); continue; } // that says it all
        if (!o.checking) {
          db.run('UPDATE orders SET checking=1, until=? WHERE id=?', now() + ANSWER, o.id);
          told(n);
          notify.ask(c, o.user_id, { text: 'Are you still on it? {place}', params: { place: n.text }, tag: `order-${n.id}`, order: o.id, choices: { accepted: 'Still on it', done: 'Done' } });
          continue;
        }
        notify.tell(c, { topic: 'team', text: 'No answer from {name}: {place}. Are they all right?', params: { name: shown({ id: o.user_id }), place: n.text }, but: o.user_id, urgent: true, tag: n.id, about: { kind: 'need', id: n.id } });
        release(o, 'missed');
      }
      // Whoever is done or has stopped searching only waits again, so their exact place is not kept.
      const blurred = db.all(`UPDATE offers SET lat=ROUND(lat,2), lng=ROUND(lng,2) WHERE ready=1 AND (lat<>ROUND(lat,2) OR lng<>ROUND(lng,2))
        AND NOT EXISTS (SELECT 1 FROM orders o WHERE o.case_id=offers.case_id AND o.user_id=offers.user_id AND o.status='accepted')
        AND NOT EXISTS (SELECT 1 FROM sessions s WHERE s.case_id=offers.case_id AND s.user_id=offers.user_id AND s.ended IS NULL AND s.last_t>?) RETURNING case_id`, now() - FRESH);
      for (const cid of new Set(blurred.map((o) => o.case_id))) changed(cid, 'offers');
      db.run("UPDATE orders SET lat=NULL, lng=NULL, at_t=NULL WHERE lat IS NOT NULL AND status<>'accepted'");
      for (const n of db.all("SELECT id FROM needs WHERE status='open'")) if (!(wait.get(n.id) > now())) seek(n.id);
    },
  };
}
