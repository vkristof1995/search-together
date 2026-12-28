import { GRID, REPASS_S, searchedCells } from '../public/geo.js';

// Adds a pass to the squares somebody has just covered. Returns those where it counted: [x, y, passes].
// walker: passes of the same walker count once per half an hour.
export function mark(db, case_id, walker, marked, t) {
  const out = [];
  for (const [x, y] of marked) {
    const seen = db.get('SELECT t FROM cell_users WHERE case_id=? AND x=? AND y=? AND user_id=?', case_id, x, y, walker);
    if (seen && t - seen.t < 60_000) continue; // still standing on it
    db.run('INSERT OR REPLACE INTO cell_users VALUES(?,?,?,?,?)', case_id, x, y, walker, t);
    if (seen && t - seen.t <= REPASS_S * 1000) continue;
    const r = db.get('INSERT INTO cells VALUES(?,?,?,1,?) ON CONFLICT DO UPDATE SET passes=passes+1, t=MAX(t,excluded.t) RETURNING passes', case_id, x, y, t);
    out.push([x, y, r.passes]);
  }
  return out;
}

// Until 2026-12-28 squares were twice as wide and strips too. Where the walks are still stored, their ground is worked out again.
// Where they were deleted, only the old squares are left: each becomes the four small ones in its place, as wide as it was.
export function regrid(db) {
  if (db.get('PRAGMA user_version').user_version >= 1) return;
  db.tx(() => {
    if (GRID !== 2 ** 22) throw new Error('This step was written for another grid');
    for (const { id } of db.all('SELECT id FROM cases')) {
      const old = db.all('SELECT x, y, passes, t FROM cells WHERE case_id=?', id);
      if (!old.length) continue;
      const points = db.all(`SELECT p.*, s.mode, CASE WHEN s.lat IS NULL THEN 'track:' || s.id ELSE s.user_id END AS walker
        FROM points p JOIN sessions s ON s.id=p.session_id WHERE s.case_id=? ORDER BY p.t`, id);
      db.run('DELETE FROM cells WHERE case_id=?', id);
      db.run('DELETE FROM cell_users WHERE case_id=?', id);
      const last = new Map(), times = new Set();
      for (const p of points) {
        const marked = searchedCells(last.get(p.session_id), p, p.mode, p.mode === 'car' ? { radius: 10, maxSpeed: 14 } : undefined); // drives counted then
        mark(db, id, p.walker, marked, p.t);
        last.set(p.session_id, p); times.add(p.t);
      }
      for (const c of old) {
        if (times.has(c.t)) continue; // last covered by a walk that is still stored
        for (const [x, y] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
          db.run('INSERT INTO cells VALUES(?,?,?,?,?) ON CONFLICT DO UPDATE SET passes=MAX(passes,excluded.passes), t=MAX(t,excluded.t)', id, c.x * 2 + x, c.y * 2 + y, c.passes, c.t);
        }
      }
    }
    db.run('PRAGMA user_version=1');
  });
}
