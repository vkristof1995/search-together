import { GRID, cellMeters, polygonCells } from '../public/geo.js';
import { levelOf, settingsOf } from './privacy.mjs';

// The good end: what everybody who helped did together. Only for a search that ended with somebody found alive.
// Everything here outlives the tracks, which are deleted when a search is closed.

// Walked, reported something, took a job, or accepted a request (kept in `helped`, because requests are deleted with the needs).
const HELPED = `SELECT user_id FROM sessions WHERE case_id=:c AND track=0 AND last_t IS NOT NULL UNION SELECT user_id FROM pins WHERE case_id=:c AND status<>'rejected'
  UNION SELECT user_id FROM grounds WHERE case_id=:c AND status='verified' UNION SELECT user_id FROM areas WHERE case_id=:c AND status IN ('taken','done') AND user_id IS NOT NULL
  UNION SELECT user_id FROM tasks WHERE case_id=:c AND status IN ('taken','done') AND user_id IS NOT NULL UNION SELECT user_id FROM helped WHERE case_id=:c`;
// Banned people are not thanked, and those who deleted their profile are only part of the sums.
export const helpers = (db, cid) => new Set(db.all(`SELECT user_id FROM (${HELPED}) WHERE user_id NOT IN (SELECT user_id FROM roles WHERE case_id=:c AND role='blocked')`, { c: cid }).map((r) => r.user_id));
export const mayThank = (db, c, user, staff) => !!user && c.outcome === 'alive' && (staff || helpers(db, c.id).has(user.id));
export const keepHelpers = (db, cid) => db.run("INSERT OR IGNORE INTO helped SELECT DISTINCT case_id, user_id FROM orders WHERE case_id=? AND status IN ('accepted','done')", cid);

const km2 = (db, c) => {
  const cells = new Set(db.all('SELECT x, y FROM cells WHERE case_id=?', c.id).map((r) => r.x * GRID + r.y));
  for (const g of db.all("SELECT polygon FROM grounds WHERE case_id=? AND status='verified'", c.id)) for (const [x, y] of polygonCells(JSON.parse(g.polygon))) cells.add(x * GRID + y);
  return Math.round(cells.size * cellMeters(c.seen_lat) ** 2 / 1e4) / 100;
};
// ms: until the last position, because a phone with an empty battery never says that its walk is over.
const WALKS = 'COALESCE(SUM(meters*(off=0)),0) AS meters, COALESCE(SUM(MAX(0, last_t-started)),0) AS ms, COUNT(*) AS walks FROM sessions WHERE case_id=? AND last_t IS NOT NULL';
const REPORTS = "SELECT COUNT(*) n FROM pins WHERE case_id=? AND type<>'sos' AND status<>'rejected'";

const areas = new Map(); // search → its area; nothing is added to a closed one
export function thanks(db, c, user, role, preset, outside) {
  const mine = db.get(`SELECT ${WALKS} AND track=0 AND user_id=?`, c.id, user.id), all = db.get(`SELECT ${WALKS}`, c.id), who = helpers(db, c.id);
  if (areas.get(c.id)?.t !== c.closed_t) areas.set(c.id, { t: c.closed_t, km2: km2(db, c) });
  const walkers = new Set(db.all('SELECT DISTINCT user_id FROM sessions WHERE case_id=? AND last_t IS NOT NULL', c.id).map((r) => r.user_id));
  // Names follow the settings the search had while it was going on: a protected one shows nobody who was out there.
  const names = levelOf(user, role) >= Math.max(settingsOf(c, preset).people, settingsOf(c, preset).place);
  const people = !names ? [] : db.all(`SELECT s.user_id, p.name, p.avatar, SUM(s.meters*(s.off=0)) AS meters FROM sessions s JOIN people p ON p.id=s.user_id JOIN users u ON u.id=s.user_id
    WHERE s.case_id=? AND s.track=0 AND u.anon=0 GROUP BY s.user_id HAVING SUM(s.meters*(s.off=0))>=1 ORDER BY meters DESC`, c.id).filter((p) => who.has(p.user_id)).slice(0, 200)
    .map(({ user_id, ...p }) => ({ ...p, meters: Math.round(p.meters), mine: user_id === user.id }));
  return {
    mine: { meters: Math.round(mine.meters), ms: mine.ms, walks: mine.walks, reports: db.get(`${REPORTS} AND user_id=?`, c.id, user.id).n },
    // outside: everybody who was out there, with the groups counted as many as they were
    total: { helpers: outside + [...who].filter((id) => !walkers.has(id)).length, meters: Math.round(all.meters), ms: all.ms, km2: areas.get(c.id).km2, reports: db.get(REPORTS, c.id).n },
    people,
  };
}
