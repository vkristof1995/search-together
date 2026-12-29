import { DatabaseSync } from 'node:sqlite';

const SCHEMA = `
PRAGMA journal_mode = WAL;
PRAGMA synchronous = NORMAL;
PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS users(
  id TEXT PRIMARY KEY, num INTEGER NOT NULL, name TEXT NOT NULL DEFAULT '', anon INTEGER NOT NULL DEFAULT 0,
  avatar TEXT, phone TEXT NOT NULL DEFAULT '', admin INTEGER NOT NULL DEFAULT 0,
  email TEXT, pass TEXT, verified INTEGER NOT NULL DEFAULT 0, t INTEGER NOT NULL,
  terms TEXT, terms_t INTEGER); -- which version of the terms was accepted, and when
-- People are always shown to others through this view: it never exposes the name or picture of an anonymous helper.
CREATE VIEW IF NOT EXISTS people AS SELECT id, phone,
  CASE WHEN anon THEN 'Anonymous ' || num ELSE name END AS name,
  CASE WHEN anon THEN NULL ELSE avatar END AS avatar FROM users;
CREATE TABLE IF NOT EXISTS tokens(token TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id),
  device TEXT NOT NULL DEFAULT '', last_t INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS cases(
  id TEXT PRIMARY KEY, name TEXT NOT NULL, age INTEGER, photo TEXT, description TEXT NOT NULL DEFAULT '',
  clothing TEXT NOT NULL DEFAULT '', health TEXT NOT NULL DEFAULT '', seen_at INTEGER NOT NULL,
  seen_lat REAL NOT NULL, seen_lng REAL NOT NULL, seen_place TEXT NOT NULL DEFAULT '', police_ref TEXT NOT NULL DEFAULT '',
  notice TEXT NOT NULL DEFAULT '', notice_t INTEGER,
  card TEXT, settings TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'active', listed INTEGER NOT NULL DEFAULT 0, demo INTEGER NOT NULL DEFAULT 0,
  t INTEGER NOT NULL, closed_t INTEGER, deleted_t INTEGER);
-- Pictures that were uploaded but not attached to anything yet.
CREATE TABLE IF NOT EXISTS uploads(photo TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), t INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS links(
  code TEXT PRIMARY KEY, kind TEXT NOT NULL, user_id TEXT NOT NULL REFERENCES users(id),
  case_id TEXT REFERENCES cases(id) ON DELETE CASCADE, role TEXT, email TEXT, t INTEGER NOT NULL DEFAULT 0, expires INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS roles(
  case_id TEXT NOT NULL REFERENCES cases(id) ON DELETE CASCADE, user_id TEXT NOT NULL REFERENCES users(id),
  role TEXT NOT NULL CHECK(role IN ('admin','moderator','family','trusted','pending','blocked')), PRIMARY KEY(case_id, user_id));
CREATE TABLE IF NOT EXISTS resources(
  id TEXT PRIMARY KEY, case_id TEXT NOT NULL REFERENCES cases(id) ON DELETE CASCADE, kind TEXT NOT NULL,
  title TEXT NOT NULL, value TEXT NOT NULL, staff INTEGER NOT NULL DEFAULT 0, t INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS sessions(
  id TEXT PRIMARY KEY, case_id TEXT NOT NULL REFERENCES cases(id) ON DELETE CASCADE, user_id TEXT NOT NULL REFERENCES users(id),
  mode TEXT NOT NULL, people INTEGER NOT NULL DEFAULT 1, started INTEGER NOT NULL, ended INTEGER, meters REAL NOT NULL DEFAULT 0,
  client_t INTEGER NOT NULL DEFAULT 0, last_t INTEGER, lat REAL, lng REAL, acc REAL, battery INTEGER);
CREATE INDEX IF NOT EXISTS sessions_case ON sessions(case_id, ended);
CREATE TABLE IF NOT EXISTS points(
  session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE, t INTEGER NOT NULL, lat REAL NOT NULL, lng REAL NOT NULL,
  acc REAL NOT NULL, PRIMARY KEY(session_id, t)) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS cells(
  case_id TEXT NOT NULL REFERENCES cases(id) ON DELETE CASCADE, x INTEGER NOT NULL, y INTEGER NOT NULL,
  passes INTEGER NOT NULL, t INTEGER NOT NULL, PRIMARY KEY(case_id, x, y)) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS cell_users(
  case_id TEXT NOT NULL REFERENCES cases(id) ON DELETE CASCADE, x INTEGER NOT NULL, y INTEGER NOT NULL,
  user_id TEXT NOT NULL, t INTEGER NOT NULL, PRIMARY KEY(case_id, x, y, user_id)) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS cleared( -- the team said that nothing inside counts that was walked until t
  id INTEGER PRIMARY KEY, case_id TEXT NOT NULL REFERENCES cases(id) ON DELETE CASCADE, polygon TEXT NOT NULL, t INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS cleared_case ON cleared(case_id, t);
CREATE TABLE IF NOT EXISTS pins(
  id TEXT PRIMARY KEY, case_id TEXT NOT NULL REFERENCES cases(id) ON DELETE CASCADE, user_id TEXT NOT NULL REFERENCES users(id),
  type TEXT NOT NULL, text TEXT NOT NULL, photo TEXT, lat REAL NOT NULL, lng REAL NOT NULL, staff INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'open', t INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS pins_case ON pins(case_id);
CREATE TABLE IF NOT EXISTS areas(
  id TEXT PRIMARY KEY, case_id TEXT NOT NULL REFERENCES cases(id) ON DELETE CASCADE, name TEXT NOT NULL, polygon TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open', user_id TEXT REFERENCES users(id), t INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS zones( -- marked on the map for anything but searching: kind is in ZONES (app.mjs)
  id TEXT PRIMARY KEY, case_id TEXT NOT NULL REFERENCES cases(id) ON DELETE CASCADE, kind TEXT NOT NULL, name TEXT NOT NULL, note TEXT NOT NULL DEFAULT '',
  polygon TEXT NOT NULL, t INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS tasks(
  id TEXT PRIMARY KEY, case_id TEXT NOT NULL REFERENCES cases(id) ON DELETE CASCADE, text TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open', user_id TEXT REFERENCES users(id), t INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS offers(
  id TEXT PRIMARY KEY, case_id TEXT NOT NULL REFERENCES cases(id) ON DELETE CASCADE, user_id TEXT NOT NULL REFERENCES users(id),
  text TEXT NOT NULL, phone TEXT NOT NULL, lat REAL NOT NULL, lng REAL NOT NULL,
  status TEXT NOT NULL DEFAULT 'open', t INTEGER NOT NULL,
  ready INTEGER NOT NULL DEFAULT 0, at_t INTEGER, -- ready: may be asked to go somewhere. lat, lng: where they were last, at_t: since when, if their phone tells
  base_lat REAL, base_lng REAL, km INTEGER, -- where they said they can help, and how far from there; no km: anywhere
  UNIQUE(case_id, user_id));
-- What the team needs somewhere. The server finds who does it, see dispatch.mjs. told: the team knows that nobody was found.
CREATE TABLE IF NOT EXISTS needs(
  id TEXT PRIMARY KEY, case_id TEXT NOT NULL REFERENCES cases(id) ON DELETE CASCADE, user_id TEXT NOT NULL REFERENCES users(id),
  kind TEXT NOT NULL DEFAULT '', text TEXT NOT NULL, count INTEGER NOT NULL DEFAULT 1, lat REAL NOT NULL, lng REAL NOT NULL, area_id TEXT REFERENCES areas(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'open', told INTEGER NOT NULL DEFAULT 0, t INTEGER NOT NULL, changed_t INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS needs_case ON needs(case_id);
-- Who was asked. until: when the answer is due; times: how often they were asked for this; checking: whoever accepted was asked whether they are still on it.
-- lat, lng: where they are while they are on the way, only the last place.
CREATE TABLE IF NOT EXISTS orders(
  id TEXT PRIMARY KEY, case_id TEXT NOT NULL REFERENCES cases(id) ON DELETE CASCADE, need_id TEXT NOT NULL REFERENCES needs(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id), status TEXT NOT NULL DEFAULT 'sent', t INTEGER NOT NULL, changed_t INTEGER NOT NULL,
  until INTEGER NOT NULL, times INTEGER NOT NULL DEFAULT 1, checking INTEGER NOT NULL DEFAULT 0, lat REAL, lng REAL, at_t INTEGER, UNIQUE(need_id, user_id));
CREATE INDEX IF NOT EXISTS orders_user ON orders(case_id, user_id);
-- Ground searched by people who do not use the app; counts once the team has confirmed it.
CREATE TABLE IF NOT EXISTS grounds(
  id TEXT PRIMARY KEY, case_id TEXT NOT NULL REFERENCES cases(id) ON DELETE CASCADE, user_id TEXT NOT NULL REFERENCES users(id),
  polygon TEXT NOT NULL, people INTEGER NOT NULL, note TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'open', t INTEGER NOT NULL);
-- Until when somebody may not write in the common chat, or send reports; 0: they may.
CREATE TABLE IF NOT EXISTS mutes(
  case_id TEXT NOT NULL REFERENCES cases(id) ON DELETE CASCADE, user_id TEXT NOT NULL REFERENCES users(id),
  chat INTEGER NOT NULL DEFAULT 0, pins INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(case_id, user_id));
CREATE TABLE IF NOT EXISTS messages(
  id TEXT PRIMARY KEY, case_id TEXT NOT NULL REFERENCES cases(id) ON DELETE CASCADE, user_id TEXT NOT NULL REFERENCES users(id),
  staff INTEGER NOT NULL DEFAULT 0, text TEXT NOT NULL, photo TEXT, lat REAL, lng REAL, t INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS messages_case ON messages(case_id, t);
-- Between the team and one helper (with_id). team: written by the team's side. Nobody else ever sees these.
CREATE TABLE IF NOT EXISTS direct(
  id TEXT PRIMARY KEY, case_id TEXT NOT NULL REFERENCES cases(id) ON DELETE CASCADE, with_id TEXT NOT NULL REFERENCES users(id),
  user_id TEXT NOT NULL REFERENCES users(id), team INTEGER NOT NULL, text TEXT NOT NULL, t INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS direct_case ON direct(case_id, with_id, t);
CREATE INDEX IF NOT EXISTS direct_with ON direct(with_id);
-- Up to when somebody has read what. what: chat, staff, or the helper a private conversation is with.
CREATE TABLE IF NOT EXISTS reads(
  user_id TEXT NOT NULL REFERENCES users(id), case_id TEXT NOT NULL REFERENCES cases(id) ON DELETE CASCADE, what TEXT NOT NULL, t INTEGER NOT NULL, PRIMARY KEY(user_id, case_id, what));
-- What somebody was notified of, also without a device for it. The text is put together when it is read, in the reader's language.
CREATE TABLE IF NOT EXISTS notices(
  id INTEGER PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), case_id TEXT NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
  topic TEXT NOT NULL, tag TEXT, text TEXT NOT NULL, params TEXT NOT NULL, urgent INTEGER NOT NULL, order_id TEXT, t INTEGER NOT NULL, read INTEGER NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS notices_user ON notices(user_id, id);
CREATE INDEX IF NOT EXISTS notices_tag ON notices(case_id, tag, user_id);
-- Who accepted a request of the team, kept after closing, when the requests are deleted.
CREATE TABLE IF NOT EXISTS helped(
  case_id TEXT NOT NULL REFERENCES cases(id) ON DELETE CASCADE, user_id TEXT NOT NULL REFERENCES users(id), PRIMARY KEY(case_id, user_id)) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS log(
  id INTEGER PRIMARY KEY, case_id TEXT NOT NULL REFERENCES cases(id) ON DELETE CASCADE, user_id TEXT NOT NULL REFERENCES users(id),
  target_id TEXT REFERENCES users(id), text TEXT NOT NULL, detail TEXT NOT NULL DEFAULT '', t INTEGER NOT NULL);
-- Backups of closed searches. The row outlives the search: its fingerprint can prove later that a saved copy is unchanged.
CREATE TABLE IF NOT EXISTS archives(
  id TEXT PRIMARY KEY, case_id TEXT REFERENCES cases(id) ON DELETE SET NULL, t INTEGER NOT NULL, size INTEGER NOT NULL, sha256 TEXT NOT NULL,
  stamp TEXT NOT NULL, checked_t INTEGER);
-- Devices that get notifications. Signing out on a device ends them there.
CREATE TABLE IF NOT EXISTS pushes(
  address TEXT PRIMARY KEY, kind TEXT NOT NULL, keys TEXT NOT NULL DEFAULT '{}', lang TEXT NOT NULL DEFAULT 'en',
  user_id TEXT NOT NULL REFERENCES users(id), token TEXT NOT NULL REFERENCES tokens(token) ON DELETE CASCADE, t INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS pushes_user ON pushes(user_id);
-- What somebody wants to hear about in one search, once they have changed it.
CREATE TABLE IF NOT EXISTS follows(
  case_id TEXT NOT NULL REFERENCES cases(id) ON DELETE CASCADE, user_id TEXT NOT NULL REFERENCES users(id), topics TEXT NOT NULL, PRIMARY KEY(case_id, user_id));
-- Who wants to know when somebody goes missing near them. A rounded place, never their exact one.
CREATE TABLE IF NOT EXISTS nearby(user_id TEXT PRIMARY KEY REFERENCES users(id), lat REAL NOT NULL, lng REAL NOT NULL, km INTEGER NOT NULL);
-- Numbers that outlive the searches they came from. Nothing about anybody.
CREATE TABLE IF NOT EXISTS totals(name TEXT PRIMARY KEY, n INTEGER NOT NULL);
`;

// Columns added since the first version, for databases created before them.
const ADDED = [
  ['users', 'email', 'TEXT'], ['users', 'pass', 'TEXT'], ['users', 'verified', 'INTEGER NOT NULL DEFAULT 0'], ['users', 'terms', 'TEXT'], ['users', 'terms_t', 'INTEGER'],
  ['tokens', 'device', "TEXT NOT NULL DEFAULT ''"], ['tokens', 'last_t', 'INTEGER NOT NULL DEFAULT 0'],
  ['cases', 'traits', "TEXT NOT NULL DEFAULT '[]'"], ['cases', 'danger', "TEXT NOT NULL DEFAULT '{}'"], ['cases', 'facts', "TEXT NOT NULL DEFAULT '[]'"], ['cases', 'deleted_t', 'INTEGER'], ['links', 'email', 'TEXT'], ['links', 't', 'INTEGER NOT NULL DEFAULT 0'],
  ['offers', 'ready', 'INTEGER NOT NULL DEFAULT 0'], ['offers', 'at_t', 'INTEGER'],
  // The team confirmed it at some time, so it stays public when it is settled.
  ['pins', 'checked', 'INTEGER NOT NULL DEFAULT 1'],
  // Found alive or not. Only the team ever learns it, and of a report also whoever sent it.
  ['cases', 'layers', "TEXT NOT NULL DEFAULT '{}'"], // what the map shows, see layersOf() in privacy.mjs
  ['cases', 'rules', "TEXT NOT NULL DEFAULT '{}'"], // of the common chat and the reports, see RULES in privacy.mjs
  ['cases', 'outcome', 'TEXT'], ['pins', 'state', 'TEXT'], ['pins', 'files', 'TEXT'], ['pins', 'same_as', 'TEXT'], // the report it was merged into
  ['sessions', 'anchor', 'TEXT'], // the point distance is counted from, see walked() in public/geo.js
  ['sessions', 'track', 'INTEGER NOT NULL DEFAULT 0'], // from another device, added by the team
  ['sessions', 'off', 'INTEGER NOT NULL DEFAULT 0'], // the team said that it does not count as searched
  ['offers', 'base_lat', 'REAL'], ['offers', 'base_lng', 'REAL'], ['offers', 'km', 'INTEGER'], ['orders', 'times', 'INTEGER NOT NULL DEFAULT 1'],
  ['notices', 'about', 'TEXT'], ['needs', 'polygon', 'TEXT'],
];

export function openDb(file) {
  const db = new DatabaseSync(file);
  // The first form of this table was in use for a day, on test servers only.
  const orders = db.prepare('PRAGMA table_info(orders)').all();
  if (orders.length && !orders.some((c) => c.name === 'need_id')) db.exec('DROP TABLE orders');
  db.exec(SCHEMA);
  for (const [table, col, type] of ADDED) {
    if (!db.prepare(`PRAGMA table_info(${table})`).all().some((c) => c.name === col)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${type}`);
  }
  // The list of roles is part of the table, so an older table has to be copied into a new one.
  const roles = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='roles'").get().sql;
  if (!roles.includes("'family'")) {
    db.exec(`BEGIN; ALTER TABLE roles RENAME TO roles_old; ${roles.replace("'trusted'", "'family','trusted'")}; INSERT INTO roles SELECT * FROM roles_old; DROP TABLE roles_old; COMMIT`);
  }
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS users_email ON users(email)');
  const cache = new Map();
  // Counts every change of people, rights and searches, so that what was worked out from them can be reused until then.
  let epoch = 0;
  const st = (sql) => {
    if (/^\s*(INSERT|UPDATE|DELETE)[\w\s]*?\b(users|roles|cases)\b/i.test(sql)) epoch++;
    if (!cache.has(sql)) cache.set(sql, db.prepare(sql));
    return cache.get(sql);
  };
  return {
    get: (sql, ...a) => st(sql).get(...a),
    all: (sql, ...a) => st(sql).all(...a),
    run: (sql, ...a) => st(sql).run(...a),
    insert(table, row) {
      const k = Object.keys(row);
      return st(`INSERT INTO ${table}(${k}) VALUES(${k.map(() => '?')})`).run(...Object.values(row));
    },
    tx(fn) {
      db.exec('BEGIN');
      try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; }
    },
    epoch: () => epoch,
    copyTo: (file) => db.exec(`VACUUM INTO '${file.replaceAll("'", "''")}'`),
    close: () => db.close(),
  };
}
