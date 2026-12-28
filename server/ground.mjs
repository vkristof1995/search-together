import { GRID, REPASS_S, cellCenter, inPolygon, searchedCells, toCell } from '../public/geo.js';

// What the team took off the map stays off, also when a phone sends late what was walked before that.
const cleared = (db, case_id, t) => db.all('SELECT polygon, t FROM cleared WHERE case_id=? AND t>=?', case_id, t).map((c) => ({ t: c.t, polygon: JSON.parse(c.polygon) }));
const kept = (marked, t, off) => {
  const now = off.filter((c) => c.t >= t);
  return now.length ? marked.filter(([x, y]) => !now.some((c) => inPolygon(...cellCenter(x, y), c.polygon))) : marked;
};
const STANDING = 60_000;

// Adds a pass to the squares somebody has just covered. Returns those where it counted: [x, y, passes].
// walker: passes of the same walker count once per half an hour.
export function mark(db, case_id, walker, marked, t) {
  const out = [];
  if (!marked.length) return out;
  for (const [x, y] of kept(marked, t, cleared(db, case_id, t))) {
    const seen = db.get('SELECT t FROM cell_users WHERE case_id=? AND x=? AND y=? AND user_id=?', case_id, x, y, walker);
    if (seen && t - seen.t < STANDING) continue; // still standing on it
    db.run('INSERT OR REPLACE INTO cell_users VALUES(?,?,?,?,?)', case_id, x, y, walker, t);
    if (seen && t - seen.t <= REPASS_S * 1000) continue;
    const r = db.get('INSERT INTO cells VALUES(?,?,?,1,?) ON CONFLICT DO UPDATE SET passes=passes+1, t=MAX(t,excluded.t) RETURNING passes', case_id, x, y, t);
    out.push([x, y, r.passes]);
  }
  return out;
}

// The passes one walker makes with these walks, worked out from the stored points by the rules of mark(): square → { n, t }.
function passesOf(db, case_id, walks) {
  const off = cleared(db, case_id, 0), out = new Map();
  const points = walks.flatMap((s) => {
    // Drives have no length since they stopped counting; an older one that has some did count.
    const rules = s.mode === 'car' && s.meters > 0 ? { radius: 10, maxSpeed: 14 } : undefined;
    let prev = null;
    return db.all('SELECT t, lat, lng, acc FROM points WHERE session_id=? ORDER BY t', s.id).map((p) => { const marked = searchedCells(prev, p, s.mode, rules); prev = p; return { t: p.t, marked }; });
  }).sort((a, b) => a.t - b.t);
  for (const { t, marked } of points) {
    for (const [x, y] of kept(marked, t, off)) {
      const k = x * GRID + y, seen = out.get(k);
      if (!seen) out.set(k, { x, y, n: 1, t });
      else if (t - seen.t >= STANDING) { if (t - seen.t > REPASS_S * 1000) seen.n++; seen.t = t; }
    }
  }
  return out;
}

// Whether a walk counts as searched. The walk itself is kept, so this can be taken back.
export function count(db, s, on) {
  if (!s.off === on) return;
  const track = s.track || s.lat === null, walker = track ? `track:${s.id}` : s.user_id;
  const others = track ? [] : db.all('SELECT * FROM sessions WHERE case_id=? AND user_id=? AND id<>? AND track=0 AND lat IS NOT NULL AND off=0', s.case_id, s.user_id, s.id);
  const all = passesOf(db, s.case_id, [...others, s]), rest = passesOf(db, s.case_id, others), [before, after] = on ? [rest, all] : [all, rest];
  db.tx(() => {
    db.run('UPDATE sessions SET off=? WHERE id=?', on ? 0 : 1, s.id);
    for (const [k, { x, y }] of all) {
      const old = before.get(k), next = after.get(k), at = [s.case_id, x, y];
      if (old?.n === next?.n && old?.t === next?.t) continue;
      if (next) db.run('INSERT OR REPLACE INTO cell_users VALUES(?,?,?,?,?)', ...at, walker, next.t);
      else db.run('DELETE FROM cell_users WHERE case_id=? AND x=? AND y=? AND user_id=?', ...at, walker);
      // Only the difference is changed: some passes are of people whose points are not stored any more.
      const now = db.get('SELECT passes, t FROM cells WHERE case_id=? AND x=? AND y=?', ...at), left = db.get('SELECT COUNT(*) n, MAX(t) t FROM cell_users WHERE case_id=? AND x=? AND y=?', ...at);
      const passes = Math.max((now?.passes ?? 0) + (next?.n ?? 0) - (old?.n ?? 0), left.n);
      if (passes > 0) db.run('INSERT OR REPLACE INTO cells VALUES(?,?,?,?,?)', ...at, passes, left.t ?? now.t);
      else db.run('DELETE FROM cells WHERE case_id=? AND x=? AND y=?', ...at);
    }
  });
}

// Takes everything off the map inside an outline. What is walked there after `t` counts again. Returns how many squares went.
export function clear(db, case_id, polygon, t) {
  const poly = JSON.parse(polygon), lats = poly.map((p) => p[0]), lngs = poly.map((p) => p[1]);
  const [x0, y0] = toCell(Math.max(...lats), Math.min(...lngs)), [x1, y1] = toCell(Math.min(...lats), Math.max(...lngs));
  let n = 0;
  db.tx(() => {
    db.insert('cleared', { case_id, polygon, t });
    for (const { x, y } of db.all('SELECT x, y FROM cells WHERE case_id=? AND x BETWEEN ? AND ? AND y BETWEEN ? AND ?', case_id, x0, x1, y0, y1)) {
      if (!inPolygon(...cellCenter(x, y), poly)) continue;
      for (const table of ['cells', 'cell_users']) db.run(`DELETE FROM ${table} WHERE case_id=? AND x=? AND y=?`, case_id, x, y);
      n++;
    }
  });
  return n;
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
