import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { execFileSync } from 'node:child_process';
import { createDecipheriv, createECDH, createHash, hkdfSync, randomBytes } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { DatabaseSync } from 'node:sqlite';
import { TERMS, createApp } from '../server/app.mjs';
import { openDb } from '../server/db.mjs';
import { encrypt, isPushService } from '../server/push.mjs';
import { createMailer } from '../server/mail.mjs';
import { cellCenter, crosses, distance, polygonCoverage, searchedCells, toCell } from '../public/geo.js';

const HOME = { lat: 47.7, lng: 18.95 };
const east = (m, from = HOME) => ({ lat: from.lat, lng: from.lng + m / 74900 });
const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(40)]);

const PASS = 'correct horse';
async function world(t, opts = {}) {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'search-together-'));
  const clock = { t: Date.UTC(2026, 5, 1, 10) };
  const app = await createApp({ dataDir, adminKey: 'secret', now: () => clock.t, limits: false, weather: async () => null, ...opts });
  await new Promise((ok) => app.server.listen(0, '127.0.0.1', ok));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const ctl = new AbortController();
  t.after(async () => { ctl.abort(); await app.close(); await rm(dataDir, { recursive: true, force: true }); });

  const client = () => {
    let cookie = '';
    const call = async (method, url, body, headers = {}) => {
      if (/^\/api\/(me|register)$/.test(url) && method === 'POST') body = { terms: TERMS, ...body };
      const r = await fetch(base + url, { method, headers: { cookie, ...headers }, body: Buffer.isBuffer(body) ? body : body && JSON.stringify(body) });
      const set = r.headers.get('set-cookie');
      if (set) cookie = set.split(';')[0];
      const txt = await r.text();
      let data;
      try { data = JSON.parse(txt); } catch { data = txt; }
      return { status: r.status, data };
    };
    const ok = async (...a) => {
      const r = await call(...a);
      assert.equal(r.status, 200, `${a[0]} ${a[1]}: ${JSON.stringify(r.data)}`);
      return r.data;
    };
    const file = async (url) => Buffer.from(await (await fetch(base + url, { headers: { cookie } })).arrayBuffer());
    const walk = async (sid, from, meters, { speed = 1.2, acc = 8 } = {}) => {
      const points = [];
      for (let d = 0; d <= meters; d += speed * 6) { points.push({ ...east(d, from), acc, t: clock.t }); clock.t += 6000; }
      return ok('POST', `/api/sessions/${sid}/points`, { now: clock.t, points });
    };
    return { call, ok, walk, file, cookie: () => cookie, stream: (cid) => listen(`${base}/api/cases/${cid}/stream`, cookie, ctl.signal) };
  };
  let n = 0;
  const person = async (name) => { const c = client(); c.email = `p${++n}@example.com`; c.me = await c.ok('POST', '/api/register', { name, email: c.email, password: PASS }); return c; };
  const anna = await person('Anna');
  const { id: cid } = await anna.ok('POST', '/api/cases', { name: 'Kiss Béla', age: 74, seen_at: clock.t - 3600_000, seen_lat: HOME.lat, seen_lng: HOME.lng });
  if (!opts.fresh) await anna.ok('POST', `/api/cases/${cid}/settings`, { chat: opts.privacy === 'protected' ? 2 : 1 }); // off in a new search
  const url = `/api/cases/${cid}`;
  return { app, base, dataDir, clock, client, person, anna, cid, url, start: (c, mode = 'foot') => c.ok('POST', `${url}/sessions`, { mode }) };
}

// What a server makes of the same data after `change`, started twice to see that nothing is converted again.
async function createAgain(t, w, change) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'search-together-')), file = path.join(dir, 'db.sqlite');
  t.after(() => rm(dir, { recursive: true, force: true }));
  let db = new DatabaseSync(path.join(w.dataDir, 'db.sqlite'));
  db.exec(`VACUUM INTO '${file}'`); db.close();
  db = new DatabaseSync(file); change(db); db.close();
  for (let i = 0; i < 2; i++) await (await createApp({ dataDir: dir, adminKey: 'secret', limits: false, weather: async () => null })).close();
  db = new DatabaseSync(file);
  const cells = db.prepare('SELECT x, y, passes, t FROM cells').all();
  db.close();
  return cells;
}

async function listen(url, cookie, signal) {
  const r = await fetch(url, { headers: { cookie }, signal });
  const events = [], waiting = new Set();
  (async () => {
    let buf = '';
    for await (const d of r.body.pipeThrough(new TextDecoderStream())) {
      buf += d;
      for (let i = buf.indexOf('\n\n'); i >= 0; i = buf.indexOf('\n\n')) {
        const [, event, data] = /^event: (.*)\ndata: (.*)$/s.exec(buf.slice(0, i)) ?? [];
        buf = buf.slice(i + 2);
        if (!event) continue;
        events.push({ event, data: JSON.parse(data) });
        for (const w of waiting) w();
      }
    }
  })().catch(() => {});
  return {
    events,
    next: (name) => new Promise((ok, no) => {
      const timer = setTimeout(() => no(new Error(`did not arrive: ${name}`)), 5000);
      const look = () => {
        const i = events.findIndex((e) => e.event === name);
        if (i < 0) return;
        clearTimeout(timer); waiting.delete(look);
        ok(events.splice(i, 1)[0].data);
      };
      waiting.add(look); look();
    }),
  };
}

test('the center of a cell falls into the same cell', () => {
  const [x, y] = toCell(HOME.lat, HOME.lng);
  assert.deepEqual(toCell(...cellCenter(x, y)), [x, y]);
  const [lat, lng] = cellCenter(x, y);
  assert.ok(distance(HOME, { lat, lng }) < 10);
});

test('only ground that was really searched counts: not driving, bad GPS or long gaps', () => {
  const a = { ...HOME, acc: 8, t: 0 };
  const at = (m, s, acc = 8) => ({ ...east(m), acc, t: s * 1000 });
  assert.ok(searchedCells(a, at(30, 25), 'foot').length > 0);
  assert.equal(searchedCells(a, at(150, 10), 'foot').length, 0, 'sitting in a car in foot mode');
  assert.equal(searchedCells(a, at(30, 25, 90), 'foot').length, 0, 'inaccurate GPS');
  assert.equal(searchedCells(a, at(200, 900), 'foot').length, 0, '15 minute gap');
});

test('a walk shows up as a covered strip, skipped ground does not', async (t) => {
  const w = await world(t), s = await w.start(w.anna);
  const { meters } = await w.anna.walk(s.id, HOME, 300);
  assert.ok(Math.abs(meters - 300) < 15, `${meters} m`);
  const cells = await w.client().ok('GET', `${w.url}/cells`);
  const set = new Set(cells.map((c) => `${c[0]},${c[1]}`)), has = (p) => set.has(toCell(p.lat, p.lng).join());
  assert.ok(has(east(150)));
  assert.ok(!has(east(500)));
  for (const side of [1, -1]) assert.ok(!has({ ...east(150), lat: HOME.lat + side * 0.00012 }), 'nobody saw 13 m to the side');
  const strip = (d) => [[HOME.lat - d, HOME.lng], [HOME.lat - d, east(300).lng], [HOME.lat + d, east(300).lng], [HOME.lat + d, HOME.lng]];
  const covered = (p) => polygonCoverage(p, (x, y) => set.has(`${x},${y}`));
  assert.ok(covered(strip(0.00005)) > 0.9);
  assert.ok(covered(strip(0.002)) < 0.2);
});

test('standing around does not raise the number of passes, another person does', async (t) => {
  const w = await world(t), bela = await w.person('Béla');
  const max = async () => Math.max(...(await w.anna.ok('GET', `${w.url}/cells`)).map((c) => c[2]));
  const s = await w.start(w.anna);
  await w.anna.walk(s.id, HOME, 60);
  await w.anna.walk(s.id, HOME, 60);
  assert.equal(await max(), 1);
  const s2 = await w.start(bela);
  await bela.walk(s2.id, HOME, 60);
  assert.equal(await max(), 2);
});

test('an overwhelmed server only turns the points of a walk away; help, reports and messages always get through', async (t) => {
  const load = { every: () => 90_000, going: () => 40_000, news: (ms) => ms, refused: () => 0 };
  const w = await world(t, { load }), s = await w.start(w.anna), points = [0, 6, 12, 18].map((k) => ({ ...east(k), acc: 5, t: w.clock.t + k * 1000 }));
  w.clock.t += 20_000;
  const send = () => fetch(`${w.base}/api/sessions/${s.id}/points`, { method: 'POST', headers: { cookie: w.anna.cookie() }, body: JSON.stringify({ now: w.clock.t, points }) });
  load.refused = () => 45;
  const no = await send();
  assert.equal(no.status, 503);
  assert.equal(no.headers.get('retry-after'), '45');
  await w.anna.ok('POST', `${w.url}/pins`, { type: 'sos', text: 'help', ...HOME });
  await w.anna.ok('POST', `${w.url}/pins`, { type: 'clue', text: 'glove', ...HOME });
  await w.anna.ok('POST', `${w.url}/messages`, { text: 'hello' });
  await w.anna.ok('GET', w.url);
  load.refused = () => 0;
  const yes = await (await send()).json();
  assert.ok(yes.meters > 10, 'the same points are taken later, nothing is lost');
  assert.equal(yes.every, 90_000);
});

test('zones warn, close or point somewhere; only the team marks them, and nobody learns the place from them who may not', async (t) => {
  const w = await world(t), vol = await w.person('Vera'), other = await w.person('Olga'), box = [[47.7, 18.95], [47.7, 18.96], [47.71, 18.96], [47.71, 18.95]];
  const zones = async (c) => (await c.ok('GET', w.url)).zones, zone = { kind: 'danger', name: 'Old mine', note: 'open shafts', polygon: box };
  await w.anna.ok('POST', `${w.url}/settings`, { ...SETTINGS, place: 1, ground: 2 });
  assert.equal((await vol.call('POST', `${w.url}/zones`, zone)).status, 403);
  assert.equal((await w.anna.call('POST', `${w.url}/zones`, { ...zone, kind: 'treasure' })).status, 400);
  const live = w.anna.stream(w.cid);
  const { id } = await w.anna.ok('POST', `${w.url}/zones`, zone);
  assert.equal((await (await live).next('zones'))[0].name, 'Old mine');
  const likely = (await w.anna.ok('POST', `${w.url}/zones`, { kind: 'likely', name: 'Last signal', polygon: [[47.7, 18.9], [47.7, 19], [47.76, 19], [47.76, 18.9]] })).id;
  assert.equal((await zones(w.anna)).length, 2, 'bigger than an area to search is fine');
  assert.deepEqual((await w.anna.ok('GET', w.url)).areas, [], 'they are not areas to search');
  await w.anna.ok('PATCH', `${w.url}/zones/${id}`, { name: 'Old quarry' });
  const [first] = await zones(w.anna);
  assert.deepEqual([first.kind, first.name, first.note, first.polygon.length], ['danger', 'Old quarry', 'open shafts', 4]);
  assert.equal((await zones(w.client())).length, 0, 'visitors see none');
  await w.anna.ok('POST', `${w.url}/roles`, { user_id: other.me.id, role: 'trusted' });
  assert.deepEqual((await zones(vol)).map((z) => z.kind), ['danger']);
  assert.deepEqual((await zones(other)).map((z) => z.kind), ['danger', 'likely']);
  await w.anna.ok('POST', `${w.url}/settings`, { ...SETTINGS, place: 2, ground: 2 });
  assert.deepEqual(await zones(vol), [], 'a zone would tell the place');
  await w.anna.ok('DELETE', `${w.url}/zones/${likely}`);
  assert.equal((await w.anna.call('PATCH', `${w.url}/zones/${likely}`, { name: 'x' })).status, 404);
  assert.equal((await zones(w.anna)).length, 1);
});

test('the team decides what the map shows; what is only for the team never leaves the server, except to whom it concerns', async (t) => {
  const w = await world(t), mod = await w.person('Mod'), vol = await w.person('Vera'), other = await w.person('Olga'), box = [[47.7, 18.95], [47.7, 18.96], [47.71, 18.96]];
  await w.anna.ok('POST', `${w.url}/roles`, { user_id: mod.me.id, role: 'moderator' });
  await w.anna.ok('POST', `${w.url}/settings`, { ...SETTINGS, ground: 1 });
  const get = (c) => c.ok('GET', w.url), set = (c, body) => c.call('POST', `${w.url}/layers`, body);
  assert.deepEqual((await get(vol)).case.layers, {});
  assert.equal((await set(vol, { heat: 'off' })).status, 403);
  assert.equal((await set(mod, { heat: 'maybe' })).status, 400);
  assert.equal((await set(mod, { heat: 'off', zones: 'must' })).status, 200);
  assert.deepEqual((await get(vol)).case.layers, { heat: 'off', zones: 'must' });
  // The same question as in "who sees what", so there is one answer, and only admins give it.
  assert.equal((await set(mod, { heat: 'team' })).status, 403);
  await w.anna.ok('POST', `${w.url}/layers`, { heat: 'team' });
  assert.equal((await get(w.anna)).settings.ground, 3);
  assert.equal((await get(vol)).can.ground, false);
  assert.equal((await set(mod, { heat: 'on' })).status, 403);
  await w.anna.ok('POST', `${w.url}/layers`, { heat: 'on' });
  assert.equal((await get(w.anna)).settings.ground, 1, 'back to who saw it before');
  await w.anna.ok('POST', `${w.url}/settings`, { people: 3 });
  assert.equal((await get(vol)).case.layers.people, 'team');
  // Jobs and zones only for the team: whoever took one keeps it.
  for (const name of ['Mine', 'Free']) await w.anna.ok('POST', `${w.url}/areas`, { name, polygon: box });
  await w.anna.ok('POST', `${w.url}/zones`, { kind: 'danger', name: 'Mine shaft', polygon: box });
  const [mine, free] = (await get(vol)).areas;
  await vol.ok('PATCH', `${w.url}/areas/${mine.id}`, { status: 'taken' });
  await mod.ok('POST', `${w.url}/layers`, { jobs: 'team', zones: 'team' });
  assert.deepEqual((await get(vol)).areas.map((a) => a.name), ['Mine']);
  assert.deepEqual([(await get(other)).areas, (await get(other)).zones], [[], []]);
  assert.equal((await other.call('PATCH', `${w.url}/areas/${free.id}`, { status: 'taken' })).status, 404);
  await vol.ok('PATCH', `${w.url}/areas/${mine.id}`, { status: 'done' });
  assert.equal((await get(mod)).areas.length, 2);
  await mod.ok('POST', `${w.url}/layers`, { jobs: null, zones: null });
  assert.deepEqual([(await get(other)).areas.length, (await get(other)).zones.length], [2, 1]);
});

test('standing still adds no distance, however the points are uploaded', async (t) => {
  const w = await world(t), s = await w.start(w.anna);
  const before = (await w.anna.walk(s.id, HOME, 120)).meters;
  let after;
  for (let i = 0; i < 100; i++) { // GPS wanders a few metres around the same spot; the phone sends every point alone
    w.clock.t += 6000;
    after = await w.anna.ok('POST', `/api/sessions/${s.id}/points`, { now: w.clock.t, points: [{ ...east(120 + (i % 2 ? 4 : -4)), acc: 8, t: w.clock.t }] });
  }
  assert.ok(before > 105 && after.meters - before <= 12, `${before} m, then ${after.meters} m`);
  const on = await w.anna.walk(s.id, HOME, 120);
  assert.ok(on.meters > after.meters + 90, 'walking on counts again');
});

test('resent points are not counted twice, and a wrong phone clock loses nothing', async (t) => {
  const w = await world(t), s = await w.start(w.anna), off = 7 * 3600_000;
  const points = [0, 6, 12, 18].map((k) => ({ ...east(k * 1.2), acc: 5, t: w.clock.t + off + k * 1000 }));
  w.clock.t += 20_000;
  const send = () => w.anna.ok('POST', `/api/sessions/${s.id}/points`, { now: w.clock.t + off, points });
  const first = await send();
  assert.ok(first.meters > 13);
  w.clock.t += 3000;
  assert.equal((await send()).meters, first.meters);
});

test('a search started and finished without signal is uploaded later with its real times', async (t) => {
  const w = await world(t), begun = w.clock.t;
  const points = [0, 1, 2, 3, 4, 5].map((k) => ({ ...east(k * 7), acc: 6, t: begun + k * 6000 }));
  w.clock.t += 5 * 3600_000; // signal came back five hours later
  const s = await w.anna.ok('POST', `${w.url}/sessions`, { mode: 'foot', late: w.clock.t - begun });
  assert.equal(s.started, begun);
  const r = await w.anna.ok('POST', `/api/sessions/${s.id}/points`, { now: w.clock.t, points });
  assert.ok(r.meters > 25 && r.meters < 37, `${r.meters} m`); // the last few metres may still be uncounted
  await w.anna.ok('POST', `/api/sessions/${s.id}/stop`);
  const cells = await w.anna.ok('GET', `${w.url}/cells`);
  assert.ok(cells.length > 0 && cells.every((c) => c[3] < begun + 60_000), 'coverage keeps the original time, not the upload time');
  await w.anna.ok('POST', `${w.url}/pins`, { type: 'clue', text: 'glove', ...HOME, late: 3600_000 });
  assert.equal((await w.anna.ok('GET', w.url)).pins[0].t, w.clock.t - 3600_000);
});

test('the number of searchers is live; people who lose signal no longer count as live', async (t) => {
  const w = await world(t), guest = await w.person('Gina'), live = await guest.stream(w.cid);
  const s = await w.start(w.anna);
  await w.anna.walk(s.id, HOME, 30);
  assert.ok((await live.next('cells')).c.length > 0);
  const [a] = await live.next('searchers');
  assert.equal(a.live, true);
  assert.equal(a.phone, undefined);
  assert.deepEqual(await w.client().ok('GET', `${w.url}/searchers`), [], 'visitors who have not joined do not see where people are');
  const one = async () => (await guest.ok('GET', `${w.url}/searchers`))[0];
  w.clock.t += 10 * 60_000;
  assert.equal((await one()).live, false, 'stays grey: signal was lost here');
  await w.anna.ok('POST', `/api/sessions/${s.id}/stop`);
  assert.equal(await one(), undefined);
});

test('people can help anonymously: nobody sees the name or picture, not even the team, even when switched on later', async (t) => {
  const w = await world(t), vol = await w.person('Secret Will');
  const { photo: avatar } = await vol.ok('POST', '/api/photos', JPG);
  await vol.ok('POST', '/api/me', { name: 'Secret Will', avatar });
  const s = await w.start(vol);
  await vol.walk(s.id, HOME, 30);
  await vol.ok('POST', `${w.url}/messages`, { text: 'hi' });
  await vol.ok('POST', `${w.url}/pins`, { type: 'clue', text: 'scarf', ...HOME });
  const seen = await w.anna.ok('GET', w.url);
  assert.equal(seen.messages[0].author, 'Secret Will');
  const [{ user_id, avatar: face }] = await w.anna.ok('GET', `${w.url}/searchers`);
  assert.equal(face, avatar);

  await vol.ok('POST', '/api/me', { name: 'Secret Will', avatar, anon: true });
  await w.anna.ok('POST', `${w.url}/roles`, { user_id, role: 'moderator' });
  const after = JSON.stringify([await w.anna.ok('GET', w.url), await w.anna.ok('GET', `${w.url}/searchers`), await w.anna.ok('GET', `${w.url}/log`)]);
  assert.doesNotMatch(after, /Secret/);
  assert.ok(!after.includes(avatar));
  assert.match(after, /Anonymous \d{4}/);

  const nobody = w.client();
  await nobody.ok('POST', '/api/me', { anon: true });
  await nobody.ok('POST', `${w.url}/sessions`, { mode: 'foot' });
  assert.equal((await w.client().call('POST', '/api/me', { name: '' })).status, 400);
});

test('ordinary volunteers cannot edit, moderators can, only admins manage the team', async (t) => {
  const w = await world(t), mod = await w.person('Mári'), vol = await w.person('Vili');
  const fb = { kind: 'link', title: 'Facebook group', value: 'facebook.com/groups/123' };
  assert.equal((await vol.call('POST', `${w.url}/resources`, fb)).status, 403);
  assert.equal((await vol.call('PATCH', w.url, { name: 'X' })).status, 403);
  assert.equal((await vol.call('POST', `${w.url}/invites`, { role: 'moderator' })).status, 403);

  const { code } = await w.anna.ok('POST', `${w.url}/invites`, { role: 'moderator' });
  await mod.ok('POST', `/api/links/${code}`);
  assert.equal((await vol.call('POST', `/api/links/${code}`)).status, 404, 'an invitation works once');
  await mod.ok('POST', `${w.url}/resources`, fb);
  await mod.ok('POST', `${w.url}/resources`, { kind: 'phone', title: 'Detective', value: '+36 30 123 4567', staff: true });
  const vera = await w.person('Vera'), role = (c, user, r) => c.call('POST', `${w.url}/roles`, { user_id: user.me.id, role: r }).then((x) => x.status);
  await vera.ok('POST', `/api/links/${(await mod.ok('POST', `${w.url}/invites`, { role: 'moderator' })).code}`);
  assert.equal((await vera.ok('GET', w.url)).role, 'moderator', 'moderators can invite moderators');
  assert.equal(await role(mod, vera, null), 200, 'and remove them');
  assert.equal(await role(mod, vera, 'moderator'), 200);
  for (const r of ['admin', 'family']) {
    assert.equal((await mod.call('POST', `${w.url}/invites`, { role: r })).status, 403);
    assert.equal(await role(mod, vera, r), 403);
  }
  const { code: kept } = await w.anna.ok('POST', `${w.url}/invites`, { role: 'admin' });
  const open = (await mod.ok('GET', `${w.url}/invites`)).find((l) => l.role === 'admin');
  assert.ok(kept && open);
  assert.equal((await mod.call('DELETE', `${w.url}/invites/${open.id}`)).status, 403);

  const seen = async (c) => (await c.ok('GET', w.url)).resources.map((r) => r.title);
  assert.deepEqual(await seen(vol), ['Facebook group']);
  assert.deepEqual(await seen(mod), ['Facebook group', 'Detective']);
  assert.equal((await mod.call('POST', `${w.url}/resources`, { kind: 'link', title: 'x', value: 'javascript:alert(1)' })).status, 400);
  assert.equal((await mod.call('POST', `${w.url}/roles`, { user_id: w.anna.me.id, role: null })).status, 403);
  assert.equal((await mod.call('POST', `${w.url}/roles`, { user_id: vol.me.id, role: 'admin' })).status, 403);
  assert.equal((await w.anna.call('POST', `${w.url}/roles`, { user_id: w.anna.me.id, role: null })).status, 400, 'the last admin cannot leave');
});

test('a moderator can close the search, always with a backup, but only an admin can open it again or see the backup', async (t) => {
  const w = await world(t), url = `${w.url}/status`, people = {};
  for (const role of ['moderator', 'trusted', 'family']) {
    people[role] = await w.person(role);
    await people[role].ok('POST', `${w.url}/sessions`, { mode: 'foot' });
    await w.anna.ok('POST', `${w.url}/roles`, { user_id: people[role].me.id, role });
  }
  const mod = people.moderator, s = await w.start(w.anna), status = async () => (await w.anna.ok('GET', w.url)).case.status;
  await w.anna.walk(s.id, HOME, 60);
  for (const c of [people.trusted, people.family, await w.person('Vili')]) assert.equal((await c.call('POST', url, { status: 'found' })).status, 403);
  await people.trusted.ok('POST', `${w.url}/pins`, { type: 'found', text: '', ...HOME });
  assert.equal(await status(), 'active', 'finding somebody only tells the team');

  await mod.ok('POST', url, { status: 'found', backup: false });
  assert.equal(await status(), 'found');
  const saved = await w.anna.ok('GET', `${w.url}/archives`);
  assert.equal(saved.length, 1, 'the tracks are not lost');
  assert.equal((await mod.call('GET', `${w.url}/archives`)).status, 403);
  assert.equal((await mod.call('GET', `${w.url}/archives/${saved[0].id}`)).status, 403);

  await mod.ok('POST', url, { status: 'found' });
  assert.equal((await w.anna.ok('GET', `${w.url}/archives`)).length, 1, 'pressed twice');
  for (const v of ['active', 'closed']) assert.equal((await mod.call('POST', url, { status: v })).status, 403);
  await w.anna.ok('POST', url, { status: 'active' });
  assert.equal(await status(), 'active');
});

test('in a protected search, what the team writes does not give the place away', async (t) => {
  const w = await world(t), stranger = await w.person('Vili'), friend = await w.person('Mári');
  for (const c of [stranger, friend]) await c.ok('POST', `${w.url}/sessions`, { mode: 'foot' });
  await w.anna.ok('POST', `${w.url}/roles`, { user_id: friend.me.id, role: 'trusted' });
  await w.anna.ok('POST', `${w.url}/settings`, { place: 2 });
  await w.anna.ok('PATCH', w.url, { notice: 'We meet at the old mill' });
  for (const [kind, value] of [['link', 'https://example.org/mill'], ['note', 'Parking at the mill'], ['phone', '+36 30 123 4567']]) await w.anna.ok('POST', `${w.url}/resources`, { kind, title: kind, value });
  const all = async (c) => JSON.stringify([await c.ok('GET', w.url), await c.ok('GET', `${w.url}/public`), await c.ok('GET', '/api/me/notices'), await c.ok('GET', '/api/overview'), (await c.call('GET', `/s/${w.cid}`)).data]);
  for (const c of [stranger, w.client()]) {
    const got = await (c === stranger ? all(c) : c.ok('GET', w.url).then(JSON.stringify));
    assert.doesNotMatch(got, /mill/);
    assert.match(got, /123 4567/, 'they still know whom to call');
  }
  assert.match(JSON.stringify(await friend.ok('GET', w.url)), /old mill/);
  assert.match(JSON.stringify(await friend.ok('GET', '/api/me/notices')), /old mill/);
  await w.anna.ok('POST', `${w.url}/roles`, { user_id: friend.me.id, role: null });
  assert.doesNotMatch(JSON.stringify(await friend.ok('GET', '/api/me/notices')), /mill/, 'also what they were told before');
});

// Everything somebody can get about the search, as one text.
const seenBy = async (w, c) => JSON.stringify([await c.ok('GET', w.url), await c.ok('GET', `${w.url}/public`), await c.ok('GET', '/api/me/notices'), await c.ok('GET', '/api/overview'), await c.ok('GET', '/api/config'), (await c.call('GET', `/s/${w.cid}`)).data])
  .replaceAll(w.cid, 'ID').replace(/127\.0\.0\.1:\d+/g, 'HOST').replace(/"(id|t|closed_t|case)":("[^"]*"|\d+)/g, '');

test('bad news stays with the team: nobody else can tell it from a search closed without a reason', async (t) => {
  const end = async (body) => {
    const sent = [], w = await world(t, { pusher: { info: { web: 'key' }, send: async (d, m) => { sent.push(m); return true; } } }), vol = await w.person('Vili'), mum = await w.person('Mum'), mod = await w.person('Mári');
    await w.anna.ok('POST', `${w.url}/roles`, { user_id: mod.me.id, role: 'moderator' });
    const s = await w.start(vol);
    await vol.walk(s.id, HOME, 120);
    await w.anna.ok('POST', `${w.url}/roles`, { user_id: mum.me.id, role: 'family' });
    const ecdh = createECDH('prime256v1');
    await vol.ok('POST', '/api/me/push', { kind: 'web', address: 'https://fcm.googleapis.com/fcm/send/x', p256dh: ecdh.generateKeys('base64url'), auth: randomBytes(16).toString('base64url') });
    const live = await vol.stream(w.cid);
    await mod.ok('POST', `${w.url}/status`, body);
    await live.next('reload');
    return { w, vol, mum, mod, sent, live };
  };
  const dead = await end({ status: 'closed', outcome: 'dead' }), quiet = await end({ status: 'closed' });
  for (const who of ['vol', 'mum']) {
    assert.equal(await seenBy(dead.w, dead[who]), await seenBy(quiet.w, quiet[who]), who);
    assert.equal((await dead[who].call('GET', `${dead.w.url}/thanks`)).status, 404);
  }
  assert.doesNotMatch(JSON.stringify([dead.sent, dead.live.events]), /dead|alive|outcome/i);
  assert.ok(dead.sent.length > 0);
  assert.deepEqual(dead.sent.map((m) => m.body), quiet.sent.map((m) => m.body));
  assert.equal((await dead.mod.ok('GET', dead.w.url)).settings.outcome, 'dead');
  assert.match(JSON.stringify(await dead.mod.ok('GET', `${dead.w.url}/log`)), /not alive/);
  assert.equal((await dead.w.client().ok('GET', '/api/config')).found, 0);
  for (const body of [{ status: 'found', outcome: 'dead' }, { status: 'closed', outcome: 'alive' }, { status: 'active', outcome: 'alive' }]) assert.equal((await dead.w.anna.call('POST', `${dead.w.url}/status`, body)).status, 400);
  await dead.w.anna.ok('POST', `${dead.w.url}/status`, { status: 'active' });
  assert.equal((await dead.w.anna.ok('GET', dead.w.url)).settings.outcome, undefined);
});

test('whether they are alive is told to the team only, and bad news cannot be told to everyone', async (t) => {
  const w = await world(t), vol = await w.person('Vili'), other = await w.person('Olga');
  for (const c of [vol, other]) await c.ok('POST', `${w.url}/sessions`, { mode: 'foot' });
  const pin = async (state) => (await vol.ok('POST', `${w.url}/pins`, { type: 'found', text: '', state, tell: true, ...HOME })).id;
  const of = async (c, id) => (await c.ok('GET', w.url)).pins.find((p) => p.id === id);
  for (const state of ['dead', 'unsure']) {
    const p = await pin(state);
    assert.equal((await of(w.anna, p)).state, state);
    assert.equal((await of(vol, p)).state, state, 'whoever sent it');
    assert.equal(await of(other, p), undefined, 'nobody else, although the phone asked to tell everyone');
    assert.equal((await w.anna.call('POST', `${w.url}/pins/${p}/tell`, {})).status, 409);
  }
  const good = await of(other, await pin('alive'));
  assert.ok(good.hidden);
  assert.equal(good.state, undefined);
  for (const c of [w.anna, other]) assert.doesNotMatch(JSON.stringify(await c.ok('GET', '/api/me/notices')), /alive|dead|unsure/i);
  assert.equal((await of(vol, await pin('?'))).state, undefined, 'never refused for this');
});

test('found alive: everybody who helped sees what they did together, also after the tracks are gone', async (t) => {
  const w = await world(t), vol = await w.person('Vili'), anon = await w.person('Titkos'), idle = await w.person('Ida'), bad = await w.person('Rossz'), driver = await w.person('Dóra');
  await anon.ok('POST', '/api/me', { anon: true });
  const go = async (c, m) => { const s = await w.start(c); await c.walk(s.id, HOME, m); await c.ok('POST', `/api/sessions/${s.id}/stop`); };
  await go(vol, 600); await go(vol, 300); await go(anon, 200); await go(bad, 400);
  await w.anna.ok('POST', `${w.url}/roles`, { user_id: bad.me.id, role: 'blocked' });
  await vol.ok('POST', `${w.url}/pins`, { type: 'clue', text: 'a glove', ...HOME });
  await driver.ok('POST', `${w.url}/offers`, { text: 'car', phone: '+36301234567', ready: true, ...HOME });
  await w.anna.ok('POST', `${w.url}/needs`, { text: 'Bring water', ...HOME });
  const order = (await driver.ok('GET', w.url)).needs[0].mine;
  await driver.ok('PATCH', `${w.url}/orders/${order.id}`, { status: 'accepted' });
  const track = Array.from({ length: 30 }, (_, i) => ({ ...east(i * 7), t: w.clock.t - 3600_000 + i * 6000 }));
  await w.anna.ok('POST', `${w.url}/tracks`, { mode: 'dog', people: 1, points: track });
  assert.equal((await vol.call('GET', `${w.url}/thanks`)).status, 404, 'not while it is going on');

  await w.anna.ok('POST', `${w.url}/status`, { status: 'found', outcome: 'alive' });
  assert.equal((await vol.ok('GET', w.url)).case.thanks, true);
  const r = await vol.ok('GET', `${w.url}/thanks`);
  assert.ok(Math.abs(r.mine.meters - 900) < 40, `${r.mine.meters} m`);
  assert.deepEqual([r.mine.walks, r.mine.reports], [2, 1]);
  assert.ok(r.total.meters > r.mine.meters + 550 && r.total.km2 > 0 && r.total.ms >= r.mine.ms && r.mine.ms > 600_000);
  assert.deepEqual(r.people.map((p) => [p.name, p.mine]), [['Vili', true]], 'neither the anonymous one, nor the banned one, nor whoever added the track of the dog');
  assert.doesNotMatch(JSON.stringify(r), /Titkos|Anonymous|Rossz/);
  assert.equal((await driver.call('GET', `${w.url}/thanks`)).status, 200, 'whoever accepted a request helped too');
  for (const c of [idle, bad, w.client()]) {
    assert.equal((await c.call('GET', `${w.url}/thanks`)).status, 404);
    assert.equal((await c.ok('GET', w.url)).case.thanks, undefined);
  }
  assert.match(JSON.stringify(await vol.ok('GET', '/api/me/notices')), /Found alive/);
  await vol.ok('DELETE', '/api/me', { password: PASS });
  assert.deepEqual((await w.anna.ok('GET', `${w.url}/thanks`)).people, [], 'a deleted profile is gone from here too');
});

test('a protected search thanks without names', async (t) => {
  const w = await world(t), vol = await w.person('Vili'), s = await w.start(vol);
  await w.anna.ok('POST', `${w.url}/settings`, { place: 2, people: 3 });
  await vol.walk(s.id, HOME, 200);
  await w.anna.ok('POST', `${w.url}/status`, { status: 'found', outcome: 'alive' });
  const r = await vol.ok('GET', `${w.url}/thanks`);
  assert.ok(r.mine.meters > 150);
  assert.deepEqual(r.people, []);
});

test('an admin of one search cannot edit another', async (t) => {
  const w = await world(t), bela = await w.person('Béla');
  await bela.ok('POST', '/api/cases', { name: 'Another', seen_at: w.clock.t, seen_lat: 47, seen_lng: 19 });
  assert.equal((await bela.call('PATCH', w.url, { name: 'X' })).status, 403);
});

test('volunteers can neither read nor write the team channel', async (t) => {
  const w = await world(t), vol = await w.person('Vili'), live = await vol.stream(w.cid);
  await w.anna.ok('POST', `${w.url}/messages`, { text: 'confidential', staff: true });
  await w.anna.ok('POST', `${w.url}/messages`, { text: 'for everyone' });
  assert.equal((await live.next('message')).text, 'for everyone');
  assert.deepEqual((await vol.ok('GET', w.url)).messages.map((m) => m.text), ['for everyone']);
  assert.equal((await vol.call('POST', `${w.url}/messages`, { text: 'x', staff: true })).status, 403);
  assert.deepEqual((await w.client().ok('GET', w.url)).messages, []);
});

test('"found": told to everyone, only the team and the author see the place', async (t) => {
  const w = await world(t), vol = await w.person('Vili'), other = await w.person('Olga'), live = await other.stream(w.cid);
  await vol.ok('POST', `${w.url}/pins`, { type: 'found', text: 'By the creek', tell: true, ...HOME });
  assert.equal((await live.next('alert')).type, 'found');
  const pin = async (c) => (await c.ok('GET', w.url)).pins[0];
  assert.equal((await pin(other)).lat, undefined);
  assert.equal((await pin(other)).text, undefined);
  assert.equal((await pin(vol)).lat, HOME.lat);
  assert.equal((await pin(w.anna)).lat, HOME.lat);
  assert.equal((await w.anna.ok('GET', w.url)).case.status, 'active', 'a report alone does not close the search');
});

test('"found": unless told otherwise only the team learns about it, and the team decides when the others do', async (t) => {
  const w = await world(t), vol = await w.person('Vili'), other = await w.person('Olga');
  const live = await other.stream(w.cid), team = await w.anna.stream(w.cid);
  const { id } = await vol.ok('POST', `${w.url}/pins`, { type: 'found', text: 'By the creek', ...HOME });
  assert.equal((await team.next('alert')).id, id);
  const pins = async (c) => (await c.ok('GET', w.url)).pins;
  assert.deepEqual(await pins(other), [], 'no trace of it for the other searchers');
  assert.deepEqual(await pins(w.client()), []);
  assert.equal((await pins(vol))[0].quiet, true);
  assert.equal((await pins(w.anna))[0].quiet, true);
  // Neither the alert nor the place may reach the others: the next alert they get is a later call for help.
  await vol.ok('POST', `${w.url}/pins`, { type: 'sos', text: '', ...HOME });
  assert.equal((await live.next('alert')).type, 'sos');
  assert.equal((await vol.call('POST', `${w.url}/pins/${id}/tell`)).status, 403);
  await w.anna.ok('POST', `${w.url}/pins/${id}/tell`);
  assert.equal((await live.next('alert')).type, 'found');
  const seen = (await pins(other)).find((p) => p.type === 'found');
  assert.equal(seen.hidden, true);
  assert.equal(seen.lat, undefined);
  assert.equal((await w.anna.call('POST', `${w.url}/pins/${id}/tell`)).status, 409);
});

test('closing a search stops tracking and deletes personal tracks', async (t) => {
  const w = await world(t), s = await w.start(w.anna);
  await w.anna.walk(s.id, HOME, 60);
  assert.match(await w.anna.ok('GET', `${w.url}/gpx`), /<trkpt/);
  await w.anna.ok('POST', `${w.url}/status`, { status: 'found' });
  assert.equal((await w.anna.call('POST', `/api/sessions/${s.id}/points`, { now: w.clock.t, points: [] })).status, 410);
  assert.doesNotMatch(await w.anna.ok('GET', `${w.url}/gpx`), /<trkpt/);
  assert.deepEqual(await w.anna.ok('GET', `${w.url}/searchers`), []);
  assert.ok((await w.anna.ok('GET', `${w.url}/cells`)).length > 0, 'the anonymous map stays');
  assert.equal((await w.anna.call('POST', `${w.url}/sessions`, { mode: 'foot' })).status, 409);
});

test('a new search works by link right away, but is listed publicly only after approval', async (t) => {
  const w = await world(t), vol = await w.person('Vili'), count = async (c) => (await c.ok('GET', '/api/overview')).length;
  assert.equal(await count(vol), 0);
  assert.equal(await count(w.anna), 1);
  await vol.ok('GET', w.url);
  assert.equal((await w.anna.call('POST', `${w.url}/listed`, { listed: true })).status, 403);
  assert.equal((await vol.call('POST', '/api/admin', { key: 'wrong' })).status, 403);
  await vol.ok('POST', '/api/admin', { key: 'secret' });
  await vol.ok('POST', `${w.url}/listed`, { listed: true });
  assert.equal(await count(w.client()), 1);
});

test('a banned person cannot write and their tracking stops; only the team sees phone numbers', async (t) => {
  const w = await world(t), vol = await w.person('Vili'), other = await w.person('Olga');
  await vol.ok('POST', '/api/me', { name: 'Vili', phone: '+36301112233' });
  const s = await w.start(vol);
  await vol.walk(s.id, HOME, 30);
  assert.equal((await other.ok('GET', `${w.url}/searchers`))[0].phone, undefined);
  assert.equal((await w.anna.ok('GET', `${w.url}/searchers`))[0].phone, '+36301112233');
  await w.anna.ok('POST', `${w.url}/roles`, { user_id: vol.me.id, role: 'blocked' });
  assert.equal((await vol.call('POST', `${w.url}/messages`, { text: 'hello' })).status, 403);
  assert.equal((await vol.call('POST', `/api/sessions/${s.id}/points`, { now: w.clock.t, points: [] })).status, 410);
});

test('offers of help reach the team with a phone number; other volunteers do not see them', async (t) => {
  const w = await world(t), vol = await w.person('Will'), other = await w.person('Olga'), live = await w.anna.stream(w.cid);
  const offer = { text: 'I can fly a thermal drone at weekends', phone: '+36 30 111 2233', ...HOME };
  assert.equal((await vol.call('POST', `${w.url}/offers`, { ...offer, phone: '' })).status, 400, 'the team must be able to call back');
  assert.equal((await vol.call('POST', `${w.url}/offers`, { ...offer, text: ' ' })).status, 400);
  await vol.ok('POST', `${w.url}/offers`, offer);
  const [seen] = await live.next('offers');
  assert.deepEqual([seen.name, seen.phone, seen.text], ['Will', offer.phone, offer.text]);
  assert.deepEqual((await other.ok('GET', w.url)).offers, []);
  assert.deepEqual((await w.client().ok('GET', w.url)).offers, []);
  assert.equal((await vol.ok('GET', w.url)).offers[0].mine, true);
  assert.equal((await vol.call('PATCH', `${w.url}/offers/${seen.id}`, { status: 'contacted' })).status, 403);
  await w.anna.ok('PATCH', `${w.url}/offers/${seen.id}`, { status: 'contacted' });
  assert.equal((await other.call('DELETE', `${w.url}/offers/${seen.id}`)).status, 404);
  await w.anna.ok('POST', `${w.url}/status`, { status: 'found' });
  assert.deepEqual((await w.anna.ok('GET', w.url)).offers, [], 'contact details are deleted when the search ends');
});

// A helper with a car who may be sent, and the way the team sees them.
async function courier(w, name = 'Will') {
  const c = await w.person(name);
  await c.ok('POST', `${w.url}/offers`, { text: 'Car with four seats', phone: '+36 30 111 2233', ...HOME, ready: true });
  const seen = async (by = w.anna) => (await by.ok('GET', w.url)).offers.find((o) => o.name === name);
  return Object.assign(c, { seen, offer: (await seen()).id });
}

test('the team sends somebody who is available; they accept, go and finish', async (t) => {
  const w = await world(t), vol = await courier(w), other = await w.person('Olga'), live = await vol.stream(w.cid);
  const go = { offer: vol.offer, text: 'Bridge by the mill', ...east(800) };
  assert.equal((await other.call('POST', `${w.url}/orders`, go)).status, 403, 'volunteers do not send each other');
  const { id } = await w.anna.ok('POST', `${w.url}/orders`, go);
  const [mine] = await live.next('offers');
  assert.deepEqual([mine.mine, mine.order.text, mine.order.status, mine.order.lat], [true, go.text, 'sent', HOME.lat]);
  assert.equal((await other.call('PATCH', `${w.url}/orders/${id}`, { status: 'accepted' })).status, 404, 'nobody answers for somebody else');
  assert.equal((await w.anna.call('PATCH', `${w.url}/orders/${id}`, { status: 'accepted' })).status, 404, 'not even the team');
  assert.equal((await vol.call('PATCH', `${w.url}/orders/${id}`, { status: 'done' })).status, 410, 'first it has to be accepted');
  await vol.ok('PATCH', `${w.url}/orders/${id}`, { status: 'accepted' });
  await vol.ok('PATCH', `${w.url}/orders/${id}`, { status: 'accepted' });
  assert.equal((await vol.seen()).order.status, 'accepted');
  await vol.ok('PATCH', `${w.url}/orders/${id}`, { status: 'done' });
  assert.equal((await vol.seen()).order.status, 'done');
  assert.deepEqual((await other.ok('GET', w.url)).offers, [], 'other volunteers learn nothing about it');
});

test('only those who agreed can be sent, and they can stop at any time', async (t) => {
  const w = await world(t), vol = await courier(w), plain = await w.person('Paul');
  await plain.ok('POST', `${w.url}/offers`, { text: 'Dog', phone: '+36 30 111 2234', ...HOME });
  const offer = (await w.anna.ok('GET', w.url)).offers.find((o) => o.name === 'Paul');
  assert.equal(offer.ready, false);
  assert.equal((await w.anna.call('POST', `${w.url}/orders`, { offer: offer.id, text: 'Mill', ...HOME })).status, 409);
  assert.equal((await w.anna.call('POST', `${w.url}/orders`, { offer: vol.offer, text: '', ...HOME })).status, 400, 'they have to know what to do');
  const { id } = await w.anna.ok('POST', `${w.url}/orders`, { offer: vol.offer, text: 'Mill', ...HOME });
  await vol.ok('PATCH', `${w.url}/orders/${id}`, { status: 'accepted' });
  await vol.ok('POST', `${w.url}/available`, { on: false });
  assert.deepEqual([(await vol.seen()).ready, (await vol.seen()).order.status], [false, 'declined']);
  assert.equal((await vol.call('POST', `${w.url}/here`, HOME)).status, 410, 'their phone stops telling where they are');
  await w.start(vol); // and they can still search on their own
});

test('the team follows somebody who is available live; nobody else does, and only the last place is stored', async (t) => {
  const w = await world(t), vol = await courier(w), other = await w.person('Olga'), staff = await w.anna.stream(w.cid), rest = await other.stream(w.cid);
  assert.equal((await vol.ok('POST', `${w.url}/here`, east(300))).every, 5 * 60_000);
  assert.equal((await vol.ok('POST', `${w.url}/here`, east(300))).going, false);
  const rough = await staff.next('offer-at');
  assert.deepEqual([rough.id, rough.lng], [vol.offer, 18.95], 'while waiting, only roughly');
  const { id: job } = await w.anna.ok('POST', `${w.url}/orders`, { offer: vol.offer, text: 'Mill', ...HOME });
  await vol.ok('PATCH', `${w.url}/orders/${job}`, { status: 'accepted' });
  staff.events.length = 0;
  assert.equal((await vol.ok('POST', `${w.url}/here`, east(300))).every, 15_000);
  assert.equal((await vol.ok('POST', `${w.url}/here`, east(300))).going, true);
  await vol.ok('POST', `${w.url}/here`, east(600));
  assert.equal((await vol.seen()).lng, east(600).lng);
  assert.equal(rest.events.some((e) => e.event === 'offer-at'), false);
  const mine = await vol.ok('GET', '/api/me/data');
  assert.deepEqual([mine.offers.length, mine.offers[0].lng, mine.searches.length], [1, east(600).lng, 0]);
  await vol.ok('PATCH', `${w.url}/orders/${job}`, { status: 'done' });
  w.app.sweep();
  assert.equal((await vol.seen()).lng, 18.96, 'the exact place is forgotten when it is done');
  assert.equal((await vol.ok('GET', '/api/me/data')).requests[0].lng, null);
  assert.equal((await w.anna.ok('GET', w.url)).stats.live, 0, 'driving there does not count as searching');
  // While they search, the walk itself says where they are.
  const { id } = await w.start(vol);
  await vol.walk(id, east(600), 60);
  assert.ok((await vol.seen()).lng > east(640).lng);
});

test('somebody sent to an area takes it by accepting, and gives it back when they cannot go', async (t) => {
  const w = await world(t), vol = await courier(w), box = [[47.7, 18.95], [47.701, 18.95], [47.701, 18.951]];
  await w.anna.ok('POST', `${w.url}/areas`, { name: 'Creek', polygon: box });
  const area = async () => (await w.anna.ok('GET', w.url)).areas[0];
  const send = async () => (await w.anna.ok('POST', `${w.url}/orders`, { offer: vol.offer, area: (await area()).id, ...HOME })).id;
  const first = await send();
  assert.equal((await vol.seen()).order.text, 'Creek');
  assert.equal((await area()).status, 'open', 'asking is not taking');
  await vol.ok('PATCH', `${w.url}/orders/${first}`, { status: 'accepted' });
  assert.deepEqual([(await area()).status, (await area()).who], ['taken', 'Will']);
  await vol.ok('PATCH', `${w.url}/orders/${first}`, { status: 'declined' });
  assert.equal((await area()).status, 'open');
  const second = await send();
  assert.equal((await vol.call('PATCH', `${w.url}/orders/${first}`, { status: 'accepted' })).status, 410, 'an old request cannot be accepted');
  await vol.ok('PATCH', `${w.url}/orders/${second}`, { status: 'accepted' });
  await w.anna.ok('DELETE', `${w.url}/orders/${second}`);
  assert.equal((await area()).status, 'open');
  assert.ok(!(await vol.ok('GET', w.url)).needs.some((n) => n.mine), 'called off');
  await vol.ok('PATCH', `${w.url}/orders/${await send()}`, { status: 'accepted' });
  await vol.ok('PATCH', `${w.url}/orders/${(await vol.seen()).order.id}`, { status: 'done' });
  assert.equal((await area()).status, 'done');
});

test('banning, deleting the profile or closing the search ends it', async (t) => {
  const w = await world(t), a = await courier(w, 'Ann'), b = await courier(w, 'Ben');
  for (const c of [a, b]) await w.anna.ok('POST', `${w.url}/orders`, { offer: c.offer, text: 'Mill', ...HOME });
  await w.anna.ok('POST', `${w.url}/roles`, { user_id: a.me.id, role: 'blocked' });
  assert.deepEqual([(await a.seen()).ready, (await a.seen()).order.status], [false, 'declined']);
  await b.ok('DELETE', '/api/me', { password: PASS });
  assert.equal((await w.anna.ok('GET', w.url)).offers.length, 1);
  const c = await courier(w, 'Cat');
  await w.anna.ok('POST', `${w.url}/orders`, { offer: c.offer, text: 'Mill', ...HOME });
  await w.anna.ok('POST', `${w.url}/status`, { status: 'closed' });
  assert.equal((await c.call('POST', `${w.url}/here`, HOME)).status >= 400, true);
  assert.deepEqual((await c.ok('GET', '/api/me/data')).requests, []);
});

// ---- finding somebody for what the team needs ----
const MIN = 60_000;
async function dispatchWorld(t) {
  const w = await pushWorld(t);
  await w.sub(w.anna, 'anna');
  const offer = async (name, at, more = {}) => {
    const c = await w.person(name);
    await c.ok('POST', `${w.url}/offers`, { text: 'Car', phone: '+36 30 111 2233', ...at, ready: true, ...more });
    await w.sub(c, name);
    return c;
  };
  const need = async (more = {}) => (await w.anna.ok('POST', `${w.url}/needs`, { text: 'Old mill', ...HOME, ...more })).id;
  const state = async (id) => (await w.anna.ok('GET', w.url)).needs.find((n) => n.id === id);
  const asked = async (id) => (await state(id)).people.filter((p) => p.status === 'sent').map((p) => p.name).sort();
  const mine = async (c) => (await c.ok('GET', w.url)).needs.find((n) => n.mine)?.mine ?? null;
  const say = async (c, status) => c.call('PATCH', `${w.url}/orders/${(await mine(c)).id}`, { status });
  const later = (min) => { w.clock.t += min * MIN; w.app.sweep(); };
  await w.news();
  return { ...w, offer, need, state, asked, mine, say, later };
}

test('what is needed is in the list of everybody who may see the tasks, and anybody of them can take it', async (t) => {
  const w = await dispatchWorld(t), ann = await w.offer('Ann', east(500)), vol = await w.person('Vili'), bob = await w.person('Bob');
  await w.sub(vol, 'vili');
  await w.news();
  const box = [[47.7, 18.95], [47.701, 18.95], [47.701, 18.951]];
  await w.anna.ok('POST', `${w.url}/areas`, { name: 'Creek', polygon: box });
  const area = async () => (await w.anna.ok('GET', w.url)).areas[0];
  const id = await w.need({ area: (await area()).id }), take = (c, x = id) => c.call('POST', `${w.url}/needs/${x}/take`), see = async (c) => (await c.ok('GET', w.url)).needs;
  assert.deepEqual((await w.news()).map((n) => n.to ?? n.address ?? n).length, 1, 'only who was asked hears of it');
  const [n] = await see(vol);
  assert.deepEqual([n.id, n.text, n.status, n.going, n.mine, 'people' in n], [id, 'Old mill', 'open', 0, null, false]);
  assert.deepEqual(await see(w.client()), [], 'not without joining');
  assert.equal((await take(w.client())).status, 401);

  const live = await bob.stream(w.cid);
  const { data } = await take(vol);
  const [heard] = await live.next('needs');
  assert.deepEqual([heard.going, heard.status, heard.mine], [1, 'taken', null]);
  assert.ok(!JSON.stringify(heard).includes('Vili'), 'how many, not who');
  assert.deepEqual([(await see(vol))[0].mine.id, (await see(vol))[0].mine.status], [data.id, 'accepted']);
  assert.deepEqual([(await area()).status, (await area()).who], ['taken', 'Vili']);
  assert.match(JSON.stringify(await w.news()), /Vili is on the way/);
  assert.equal((await vol.call('POST', `${w.url}/here`, HOME)).status, 200, 'the team can see where they are');
  assert.equal((await take(vol)).data.id, data.id, 'sent again after a lost answer');

  assert.equal((await take(ann)).status, 200, 'who was asked can take it from the list too, also when somebody is going');
  assert.deepEqual([(await see(bob))[0].going, (await w.state(id)).people.length], [2, 2]);
  const other = await w.need({ text: 'Tea' });
  assert.equal((await take(vol, other)).status, 400, 'one thing at a time');
  await w.say(vol, 'declined');
  assert.equal((await take(vol)).status, 200, 'and may change their mind');

  await w.anna.ok('POST', `${w.url}/roles`, { user_id: bob.me.id, role: 'blocked' });
  assert.equal((await take(bob, other)).status, 403);
  assert.ok(!(await see(bob)).length);
  await w.anna.ok('PATCH', `${w.url}/needs/${other}`, { status: 'done' });
  assert.equal((await take(ann, other)).status, 409);
  assert.equal((await take(ann, 'nothing')).status, 404);

  // Protected: only for those the team has let in.
  await w.anna.ok('POST', `${w.url}/settings`, { place: 2 });
  const eve = await w.person('Eve'), next = await w.need({ text: 'Bridge' });
  assert.deepEqual([(await see(eve)).length, (await take(eve, next)).status], [0, 404]);
  await eve.ok('POST', `${w.url}/join`);
  assert.equal((await take(eve, next)).status, 404, 'not while waiting to be let in');
  await w.anna.ok('POST', `${w.url}/roles`, { user_id: eve.me.id, role: 'trusted' });
  assert.equal((await take(eve, next)).status, 200);
});

test('the nearest are asked together, more of them while nobody accepts, and everybody may go', async (t) => {
  const w = await dispatchWorld(t), all = [];
  for (let i = 0; i < 23; i++) all.push(await w.offer(`p${String(i).padStart(2, '0')}`, east(500 + i * 500)));
  await w.news();
  const id = await w.need(), count = async () => (await w.asked(id)).length;
  assert.deepEqual([await count(), (await w.asked(id)).at(-1), (await w.news()).length], [20, 'p19', 20]);
  await w.say(all[1], 'declined');
  assert.deepEqual([await count(), (await w.asked(id)).at(-1)], [20, 'p20'], 'a no makes room for the next one at once');
  w.later(2);
  assert.equal(await count(), 20);
  w.later(1);
  assert.equal(await count(), 22, 'nobody accepted for a while, so more are asked');
  w.later(7);
  assert.deepEqual(await w.asked(id), ['p21', 'p22'], 'ten minutes to answer');
  // Too late is still welcome.
  assert.equal((await w.say(all[0], 'accepted')).status, 200);
  assert.deepEqual([(await w.state(id)).status, await w.asked(id), await w.mine(all[2])], ['taken', ['p21', 'p22'], null]);
  await w.news();
  // The others are told that somebody is going, and may go too.
  assert.equal((await w.mine(all[21])).others, 1);
  assert.equal((await w.say(all[21], 'accepted')).status, 409);
  assert.deepEqual(await w.news(), ['p21: Somebody is going already: Old mill. Do you want to go too?']);
  assert.equal((await w.say(all[21], 'also')).status, 200);
  assert.equal((await w.mine(all[0])).others, 1);
  await w.say(all[0], 'done');
  assert.equal((await w.state(id)).status, 'taken', 'one is still on it');
  await w.say(all[21], 'done');
  assert.deepEqual([(await w.state(id)).status, await w.asked(id), await w.mine(all[22])], ['done', [], null]);
});

test('many requests at once are spread over the helpers: a second question only when nobody else is left', async (t) => {
  const w = await dispatchWorld(t), ids = [];
  for (let i = 0; i < 45; i++) await w.offer(`p${i}`, east(300 + i * 100));
  for (let i = 0; i < 4; i++) ids.push(await w.need({ text: `Need ${i}` }));
  const all = async () => (await Promise.all(ids.map(w.asked)));
  const [a, b, c, d] = await all();
  assert.deepEqual([a.length, b.length, c.length], [20, 20, 5]);
  assert.equal(new Set([...a, ...b, ...c]).size, 45, 'everybody has one question');
  assert.equal(d.length, 1, 'nobody is free for the last one, so only as many are asked twice as it needs');
  for (let i = 0; i < 3; i++) w.later(1);
  assert.equal((await all()).flat().length, 46, 'and it does not get more with time');
});

test('the team says how many people it needs, and others are asked until so many accepted', async (t) => {
  const w = await dispatchWorld(t), a = await w.offer('a', HOME), b = await w.offer('b', east(500)), id = await w.need({ count: 3 });
  await w.say(a, 'accepted');
  assert.deepEqual([(await w.state(id)).status, (await w.mine(b)).others], ['open', 1]);
  assert.equal((await w.say(b, 'accepted')).status, 200, 'nobody has to be asked twice while more are needed');
  const c = await w.offer('c', east(900));
  assert.deepEqual(await w.asked(id), ['c']);
  await w.say(c, 'accepted');
  assert.equal((await w.state(id)).status, 'taken');
  const d = await w.offer('d', east(950));
  assert.deepEqual(await w.asked(id), []);
  await w.say(c, 'declined');
  assert.deepEqual([(await w.state(id)).status, await w.asked(id)], ['open', ['d']], 'one gave up, so somebody else is needed');
  await w.say(d, 'accepted');
  for (const x of [a, b, d]) await w.say(x, 'done');
  assert.equal((await w.state(id)).status, 'done');
  for (const count of [0, 51, 1.5, 'x']) assert.equal((await w.anna.call('POST', `${w.url}/needs`, { text: 'x', ...HOME, count })).status, 400);
});

test('a sleeping phone is left alone after a few requests, until its owner answers something', async (t) => {
  const w = await dispatchWorld(t), a = await w.offer('a', HOME), ids = [];
  for (const text of ['One', 'Two', 'Three', 'Four']) { ids.push(await w.need({ text })); w.later(1); }
  const waiting = async () => (await Promise.all(ids.map(w.asked))).map((x) => x.length);
  assert.deepEqual(await waiting(), [1, 1, 1, 0], 'three questions are enough at a time');
  await w.news();
  for (let i = 0; i < 7 * 6; i++) w.later(10);
  assert.deepEqual((await w.news()).filter((x) => x.startsWith('a:')), [], 'all night');
  await w.say(a, 'declined'); // awake
  w.later(1);
  assert.equal((await waiting()).reduce((x, y) => x + y), 3);
  await w.news();
  // Nobody hears the same question more than twice.
  for (let i = 0; i < 24 * 6; i++) w.later(10);
  const heard = (await w.news()).filter((x) => x.startsWith('a:'));
  assert.ok(ids.length && heard.every((x) => heard.filter((y) => y === x).length <= 2), heard.join());
});

test('an area stays with somebody as long as one of them is there', async (t) => {
  const w = await dispatchWorld(t), a = await w.offer('a', HOME), b = await w.offer('b', east(500));
  await w.anna.ok('POST', `${w.url}/areas`, { name: 'A', polygon: [[47.7, 18.95], [47.7, 18.96], [47.71, 18.96]] });
  const area = async () => { const { status, who } = (await w.anna.ok('GET', w.url)).areas[0]; return [status, who]; };
  await w.need({ area: (await w.anna.ok('GET', w.url)).areas[0].id, count: 2 });
  await w.say(a, 'accepted'); await w.say(b, 'accepted');
  assert.deepEqual(await area(), ['taken', 'a']);
  await w.say(a, 'declined');
  assert.deepEqual(await area(), ['taken', 'b']);
  await w.say(b, 'declined');
  assert.deepEqual(await area(), ['open', null]);
});

test('whoever is asked for two things does the one they accepted, the other goes to somebody else', async (t) => {
  const w = await dispatchWorld(t), a = await w.offer('a', HOME), first = await w.need(); w.later(1); const second = await w.need({ text: 'Bridge' });
  assert.deepEqual([await w.asked(first), await w.asked(second)], [['a'], ['a']]);
  await w.say(a, 'accepted'); // the newest
  assert.deepEqual([(await w.state(first)).status, await w.asked(first), (await w.state(second)).status], ['open', [], 'taken']);
  await w.offer('b', east(5000));
  assert.deepEqual(await w.asked(first), ['b']);
});

test('where people really are counts, and nobody is asked outside the area and the kind of help they offered', async (t) => {
  const w = await dispatchWorld(t);
  const a = await w.offer('a', east(9000), { km: 10 }); await w.offer('b', east(4000), { km: 5, text: 'Hőkamerás drónnal' }); await w.offer('c', east(8000), { km: 5 });
  await a.ok('POST', `${w.url}/here`, east(100));
  const first = await w.need();
  assert.deepEqual(await w.asked(first), ['a', 'b'], 'the phone of the first one says they are close by now; the last one is too far from their area');
  await w.say(a, 'accepted');
  const second = await w.need({ kind: 'Drone', text: 'Creek' });
  assert.deepEqual(await w.asked(second), ['b'], 'written in Hungarian, understood all the same');
  const third = await w.need({ text: 'Bridge' });
  assert.deepEqual(await w.asked(third), ['b'], 'one is busy, one too far away');
  assert.equal((await w.anna.call('POST', `${w.url}/needs`, { text: 'x', ...HOME, kind: 'Tank' })).status, 400);
  assert.equal((await a.call('POST', `${w.url}/needs`, { text: 'x', ...HOME })).status, 403);
  await w.offer('d', east(300)); w.later(1);
  assert.deepEqual(await w.asked(third), ['b', 'd'], 'somebody new is asked at once');
});

test('the common chat is off in a new search until the team turns it on; the team, announcements and private messages do without', async (t) => {
  const w = await world(t, { fresh: true }), vol = await w.person('Vili'), see = async (c) => (await c.ok('GET', w.url)).can.chat;
  await w.start(vol);
  assert.deepEqual([await see(vol), await see(w.anna), (await w.anna.ok('GET', w.url)).settings.chat], [false, true, 3]);
  assert.equal((await vol.call('POST', `${w.url}/messages`, { text: 'x' })).status, 403);
  await w.anna.ok('POST', `${w.url}/messages`, { text: 'x', staff: true });
  await vol.ok('POST', `${w.url}/offers`, { text: 'Car', phone: '+36 30 111 2233', ...HOME });
  await vol.ok('POST', `${w.url}/direct`, { text: 'I can come' });
  const nobody = w.client(); nobody.me = await nobody.ok('POST', '/api/me', { anon: true });
  await nobody.ok('POST', `${w.url}/offers`, { text: 'Boat', phone: '+36 30 111 2233', ...HOME });
  assert.match((await w.anna.ok('GET', '/api/me/notices?lang=hu')).notices[0].text, /^Névtelen \d+ /);
  await w.anna.ok('POST', `${w.url}/settings`, { chat: 1 });
  assert.equal(await see(vol), true);
});

const south = (m) => ({ lat: HOME.lat - m / 111_195, lng: HOME.lng });
const box = (from, a, b) => [[-40, a], [-40, b], [40, b], [40, a]].map(([n, e]) => { const p = east(e, from); return [p.lat + n / 111_195, p.lng]; });
test('the team takes a walk off the searched ground and can put it back; what others walked stays', async (t) => {
  const w = await world(t), vili = await w.person('Vili'), bela = await w.person('Béla');
  const map = async () => (await w.anna.ok('GET', `${w.url}/cells`)).map((c) => c.join()).sort(), stats = async () => (await w.anna.ok('GET', w.url)).stats;
  const b = await w.start(bela);
  await bela.walk(b.id, HOME, 120);
  const others = await map(), meters = (await stats()).meters;
  w.clock.t += 3600_000;
  const own = await w.start(vili); // another walk of the same person, far from the wrong one
  await vili.walk(own.id, south(500), 90);
  const right = await map();
  w.clock.t += 3600_000;
  const wrong = await w.start(vili);
  await vili.walk(wrong.id, HOME, 240);
  const all = await map();
  assert.ok(all.length > right.length);

  assert.equal((await vili.call('GET', `${w.url}/walks`)).status, 403);
  assert.equal((await vili.call('PATCH', `${w.url}/walks/${wrong.id}`, { counts: false })).status, 403);
  const list = await w.anna.ok('GET', `${w.url}/walks`);
  assert.deepEqual(list.map((x) => [x.id, x.name, x.counts]), [[wrong.id, 'Vili', true], [own.id, 'Vili', true], [b.id, 'Béla', true]]);
  assert.ok(list[0].meters > 200);

  const seen = await bela.stream(w.cid);
  await w.anna.ok('PATCH', `${w.url}/walks/${wrong.id}`, { counts: false });
  await seen.next('reload');
  assert.deepEqual(await map(), right);
  assert.ok((await stats()).meters < meters + 100);
  // It is still being recorded: what comes later does not count either, but the route is kept.
  await vili.walk(wrong.id, east(240), 60);
  assert.deepEqual(await map(), right);
  assert.equal((await w.anna.ok('GET', `${w.url}/walks`))[0].counts, false);
  // A new walk of the same person at the same place counts.
  w.clock.t += 60_000;
  const again = await w.start(vili);
  await vili.walk(again.id, HOME, 60);
  assert.ok((await map()).length === right.length && (await map()).some((c) => c.split(',')[2] === '2'));
  await w.anna.ok('PATCH', `${w.url}/walks/${again.id}`, { counts: false });
  assert.deepEqual(await map(), right);
  await w.anna.ok('PATCH', `${w.url}/walks/${wrong.id}`, { counts: true });
  assert.ok((await map()).length > all.length, 'back, with what was walked in the meantime');
  await w.anna.ok('PATCH', `${w.url}/walks/${wrong.id}`, { counts: false });
  await w.anna.ok('PATCH', `${w.url}/walks/${own.id}`, { counts: false });
  assert.deepEqual(await map(), others);
});

test('the team clears the searched ground inside an outline; late points do not bring it back, a new walk does', async (t) => {
  const w = await world(t), vili = await w.person('Vili');
  const map = async () => (await w.anna.ok('GET', `${w.url}/cells`)).map((c) => c.slice(0, 3).join()).sort();
  const s = await w.start(vili), part = box(HOME, 100, 400);
  await vili.walk(s.id, HOME, 240);
  const before = await map(), late = [];
  for (let d = 240; d <= 360; d += 7) { late.push({ ...east(d), acc: 8, t: w.clock.t }); w.clock.t += 6000; }
  assert.equal((await vili.call('POST', `${w.url}/clear`, { polygon: part })).status, 403);
  const { cells } = await w.anna.ok('POST', `${w.url}/clear`, { polygon: part }), left = await map();
  assert.ok(cells > 0 && left.length === before.length - cells && left.length > 0);
  assert.ok(left.every((c) => before.includes(c)));
  w.clock.t += 60_000;
  await vili.ok('POST', `/api/sessions/${s.id}/points`, { now: w.clock.t, points: late });
  assert.deepEqual(await map(), left, 'walked before it was cleared');
  // Taking the walk off and putting it back does not bring the cleared part back either.
  await w.anna.ok('PATCH', `${w.url}/walks/${s.id}`, { counts: false });
  assert.deepEqual(await map(), []);
  await w.anna.ok('PATCH', `${w.url}/walks/${s.id}`, { counts: true });
  assert.deepEqual(await map(), left);
  w.clock.t += 60_000;
  await vili.walk((await w.start(vili)).id, east(150), 100);
  assert.ok((await map()).length > left.length);
});

test('a recorded track can be taken off too, and what was cleared is in the log', async (t) => {
  const w = await world(t), points = [];
  for (let d = 0; d <= 120; d += 7) points.push({ ...east(d), t: w.clock.t - 600_000 + d * 1000 });
  await w.start(w.anna).then((s) => w.anna.walk(s.id, HOME, 60));
  const own = await w.anna.ok('GET', `${w.url}/cells`);
  await w.anna.ok('POST', `${w.url}/tracks`, { mode: 'foot', people: 1, points });
  const track = (await w.anna.ok('GET', `${w.url}/walks`)).find((x) => x.track);
  await w.anna.ok('PATCH', `${w.url}/walks/${track.id}`, { counts: false });
  assert.deepEqual(await w.anna.ok('GET', `${w.url}/cells`), own);
  await w.anna.ok('POST', `${w.url}/clear`, { polygon: box(HOME, -50, 200) });
  assert.deepEqual(await w.anna.ok('GET', `${w.url}/cells`), []);
  const log = (await w.anna.ok('GET', `${w.url}/log`)).map((r) => r.text);
  assert.ok(log.includes('a walk does not count as searched: {detail}') && log.includes('removed searched ground from the map: {detail}'));
});

test('the team mutes somebody for a time; help, "found" and the private conversation with the team always get through', async (t) => {
  const w = await world(t), vili = await w.person('Vili'), say = (text) => vili.call('POST', `${w.url}/messages`, { text }), report = (type, more = {}) => vili.call('POST', `${w.url}/pins`, { type, text: 'x', ...HOME, ...more });
  const id = vili.me.id, mute = (body) => w.anna.call('POST', `${w.url}/mutes`, { user_id: id, ...body });
  assert.equal((await say('hello')).status, 200);
  assert.equal((await vili.call('POST', `${w.url}/mutes`, { user_id: id, chat: 1 })).status, 403);
  assert.equal((await mute({ user_id: w.anna.me.id, chat: 1 })).status, 409, 'nobody of the team');
  assert.equal((await mute({ chat: 1 })).status, 200);
  assert.equal((await say('again')).status, 403);
  assert.equal((await report('clue')).status, 200, 'the chat only');
  const own = (await vili.ok('GET', w.url)).mutes;
  assert.ok(own.length === 1 && own[0].chat > w.clock.t && own[0].pins === 0);
  assert.deepEqual((await (await w.person('Béla')).ok('GET', w.url)).mutes, [], 'nobody else learns it');
  assert.equal((await mute({ pins: 24 })).status, 200);
  assert.equal((await report('clue')).status, 403);
  assert.equal((await vili.call('POST', `${w.url}/grounds`, { polygon: box(HOME, 0, 100), people: 1, note: 'x' })).status, 403);
  assert.deepEqual([(await report('sos')).status, (await report('found')).status], [200, 200]);
  await w.start(vili); // the team can write to whoever is out there
  await w.anna.ok('POST', `${w.url}/direct`, { with: id, text: 'Please stop' });
  assert.equal((await vili.call('POST', `${w.url}/direct`, { text: 'why?' })).status, 200);
  w.clock.t += 3601_000;
  assert.equal((await say('the hour is over')).status, 200);
  assert.equal((await report('clue')).status, 403);
  assert.equal((await mute({ pins: 0 })).status, 200);
  assert.equal((await report('clue')).status, 200);
});

test('the team deletes all that somebody wrote, except what it confirmed and calls for help', async (t) => {
  const w = await world(t), vili = await w.person('Vili'), bela = await w.person('Béla');
  const pin = async (who, type, text) => (await who.ok('POST', `${w.url}/pins`, { type, text, ...HOME })).id;
  await vili.ok('POST', `${w.url}/messages`, { text: 'one' }); const pinned = await vili.ok('POST', `${w.url}/messages`, { text: 'two' });
  await w.anna.ok('POST', `${w.url}/rules`, { pinned: pinned.id });
  await bela.ok('POST', `${w.url}/messages`, { text: 'stays' });
  const good = await pin(vili, 'clue', 'good'), sos = await pin(vili, 'sos', ''), other = await pin(bela, 'clue', 'other');
  await pin(vili, 'clue', 'noise'); await w.anna.ok('PATCH', `${w.url}/pins/${good}`, { status: 'verified' });
  assert.equal((await bela.call('DELETE', `${w.url}/people/${vili.me.id}/posts`)).status, 403);
  assert.deepEqual(await w.anna.ok('DELETE', `${w.url}/people/${vili.me.id}/posts`), { messages: 2, pins: 1, grounds: 0 });
  const d = await w.anna.ok('GET', w.url);
  assert.deepEqual(d.messages.map((m) => m.text), ['stays']);
  assert.deepEqual(d.pins.map((p) => p.id).sort(), [good, sos, other].sort());
  assert.equal(d.rules.pinned, null);
});

test('rules: only the team writes, slow chat, a limit on reports, a pinned message', async (t) => {
  const w = await world(t), vili = await w.person('Vili'), rules = (body) => w.anna.ok('POST', `${w.url}/rules`, body), say = async (who, more = {}) => (await who.call('POST', `${w.url}/messages`, { text: 'x', ...more })).status;
  const seen = await vili.stream(w.cid);
  await rules({ team: true });
  assert.equal((await seen.next('rules')).team, true);
  assert.deepEqual([await say(vili), await say(w.anna)], [403, 200]);
  await rules({ team: false, slow: 60 });
  assert.deepEqual([await say(vili), await say(vili), await say(w.anna), await say(w.anna)], [200, 403, 200, 200]);
  assert.equal(await say(vili, { late: 600_000 }), 200, 'written without signal');
  w.clock.t += 61_000;
  assert.equal(await say(vili), 200);
  const report = async (type = 'clue') => (await vili.call('POST', `${w.url}/pins`, { type, text: 'x', ...HOME })).status;
  await rules({ slow: 0, reports: 1 });
  assert.deepEqual([await report(), await report(), await report('sos')], [200, 403, 200]);
  w.clock.t += 3601_000;
  assert.equal(await report(), 200);
  const { id } = await w.anna.ok('POST', `${w.url}/messages`, { text: 'We meet at eight' });
  await rules({ pinned: id });
  assert.equal((await vili.ok('GET', w.url)).rules.pinned.text, 'We meet at eight');
  assert.equal((await w.client().ok('GET', w.url)).rules.pinned, null, 'strangers do not see the chat');
  assert.equal((await vili.call('POST', `${w.url}/rules`, { pinned: null })).status, 403);
  const inside = await w.anna.ok('POST', `${w.url}/messages`, { text: 'secret', staff: true });
  assert.equal((await w.anna.call('POST', `${w.url}/rules`, { pinned: inside.id })).status, 404);
  await w.anna.ok('DELETE', `${w.url}/messages/${id}`);
  assert.equal((await vili.ok('GET', w.url)).rules.pinned, null);
});

test('similar reports are merged into one, handled together, and can be separated', async (t) => {
  const w = await world(t), vili = await w.person('Vili'), bela = await w.person('Béla'), pins = async (who) => (await who.ok('GET', w.url)).pins;
  const pin = async (who, type, text) => (await who.ok('POST', `${w.url}/pins`, { type, text, ...HOME })).id;
  const a = await pin(vili, 'sighting', 'a'), b = await pin(bela, 'sighting', 'b'), c = await pin(bela, 'clue', 'c'), sos = await pin(bela, 'sos', '');
  const merge = (ids, into) => w.anna.call('POST', `${w.url}/pins/merge`, { ids, into });
  assert.equal((await vili.call('POST', `${w.url}/pins/merge`, { ids: [a, b], into: a })).status, 403);
  assert.deepEqual([(await merge([a, sos], a)).status, (await merge([a, b], sos)).status, (await merge([a], a)).status], [409, 409, 400]);
  assert.equal((await merge([b, c], b)).status, 200);
  assert.equal((await merge([a, b], a)).status, 200, 'takes along what was merged into it');
  const all = await pins(w.anna);
  assert.deepEqual([all.find((p) => p.id === a).same, all.filter((p) => p.same_as === a).map((p) => p.id).sort()], [2, [b, c].sort()]);
  await w.anna.ok('PATCH', `${w.url}/pins/${a}`, { status: 'verified' });
  assert.ok((await pins(w.anna)).filter((p) => p.type !== 'sos').every((p) => p.status === 'verified'));
  const guest = await w.person('Gina');
  assert.deepEqual((await pins(guest)).filter((p) => p.type !== 'sos').map((p) => [p.id, p.same, p.user_id]), [[a, 2, undefined]]);
  assert.equal((await pins(bela)).filter((p) => p.type !== 'sos').length, 3, 'one still sees one’s own');
  assert.equal((await merge([c], null)).status, 200);
  assert.equal((await pins(guest)).filter((p) => p.type !== 'sos').length, 2);
  await w.anna.ok('DELETE', `${w.url}/pins/${a}`);
  assert.equal((await pins(w.anna)).find((p) => p.id === b).same_as, null, 'nothing is lost with the one that stood for it');
  assert.equal((await w.anna.call('PATCH', `${w.url}/pins`, { ids: [b, sos], status: 'rejected' })).status, 409);
  await w.anna.ok('PATCH', `${w.url}/pins`, { ids: [b, c], status: 'rejected' });
  assert.ok((await pins(w.anna)).filter((p) => p.type !== 'sos').every((p) => p.status === 'rejected'));
});

test('a visitor learns whether joining would show more', async (t) => {
  const w = await world(t), join = async (who) => (await who.ok('GET', w.url)).can.join, set = (s) => w.anna.ok('POST', `${w.url}/settings`, s);
  await set({ place: 0, people: 1, reports: 1 });
  assert.equal(await join(w.client()), true);
  assert.equal(await join(await w.person('Vili')), undefined);
  await set({ people: 2, reports: 2 });
  assert.equal(await join(w.client()), false, 'they would have to be approved');
  await set({ people: 0, reports: 0 });
  assert.equal(await join(w.client()), false, 'they see everything already');
});

test('a drive is on the route but no ground counts, also from older apps', async (t) => {
  const w = await world(t), vol = await w.person('Vili'), s = await vol.ok('POST', `${w.url}/sessions`, { mode: 'car', people: 1 });
  await vol.walk(s.id, HOME, 200);
  const { stats } = await vol.ok('GET', w.url);
  assert.deepEqual([stats.cells, stats.meters, stats.live], [0, 0, 1]);
});

test('everybody close by hears of a request at once and once, and may go; the main admins hear what the team hears', async (t) => {
  const w = await dispatchWorld(t), far = await w.offer('ready', east(20_000)), boss = await w.person('Boss'), quiet = await w.person('Quiet boss');
  const at = async (name, place, km) => { const c = await w.person(name); await w.sub(c, name); await c.ok('POST', '/api/me/nearby', { ...place, km }); return c; };
  const near = await at('near', HOME, 10); await at('away', east(60_000), 25); const muted = await at('muted', HOME, 10), mum = await at('mum', HOME, 10), banned = await at('banned', HOME, 10);
  await muted.ok('POST', `${w.url}/follow`, { topics: ['notice'] }); await w.invite(mum, 'family');
  await banned.ok('POST', `${w.url}/messages`, { text: 'x' });
  for (const c of [boss, quiet]) { await c.ok('POST', '/api/admin', { key: 'secret' }); await w.sub(c, c === boss ? 'boss' : 'quiet'); }
  await quiet.ok('POST', `${w.url}/follow`, { topics: [] });
  await boss.ok('POST', `${w.url}/listed`, { listed: true });
  const who = (await w.anna.ok('GET', w.url)).messages.find((m) => m.text === 'x').user_id;
  await w.anna.ok('POST', `${w.url}/roles`, { user_id: who, role: 'blocked' });
  await w.news();
  const id = await w.need(), call = 'near: Help is needed near you: Old mill. Can you go?';
  assert.deepEqual(await w.news(), [call, 'ready: The team needs you: Old mill. Can you go?']);
  assert.deepEqual(await w.asked(id), ['ready'], 'only those who offered themselves are asked one by one');
  const [note] = (await near.ok('GET', '/api/me/notices?lang=en')).notices;
  assert.deepEqual([note.about, note.order], [{ kind: 'need', id }, undefined]);
  w.later(3); w.later(3);
  assert.ok(!(await w.news()).includes(call), 'once');
  await near.ok('POST', `${w.url}/needs/${id}/take`, {});
  assert.deepEqual(await w.news(), ['anna: near is on the way: Old mill', 'boss: near is on the way: Old mill']);
  await w.offer('new', HOME);
  assert.deepEqual(await w.news(), ['anna: new offers help.', 'boss: new offers help.']);
  const [offer] = (await boss.ok('GET', '/api/me/notices?lang=en')).notices;
  assert.equal(offer.about.kind, 'offer');
  await w.anna.ok('DELETE', `${w.url}/offers/${offer.about.id}`);
  const [left] = (await boss.ok('GET', '/api/me/notices?lang=en')).notices;
  assert.deepEqual([left.id, left.about], [offer.id, undefined], 'the notification stays when the offer is gone');
  // A search that hides its place asks no strangers, and neither does one that keeps its requests for the team.
  await boss.ok('POST', `${w.url}/layers`, { needs: 'team' });
  assert.deepEqual((await near.ok('GET', w.url)).needs.map((n) => n.id), [id], 'they see their own');
  await at('late', HOME, 10); await w.news();
  await w.need({ text: 'Bridge' });
  assert.ok(!(await w.news()).some((m) => m.startsWith('late')));
});

test('a request can be about an area; its middle is where people are asked to go', async (t) => {
  const w = await dispatchWorld(t), a = await w.offer('a', HOME), d = 0.01, box = [[HOME.lat - d, HOME.lng - d], [HOME.lat - d, HOME.lng + d], [HOME.lat + d, HOME.lng + d], [HOME.lat + d, HOME.lng - d]];
  const id = await w.need({ polygon: box, lat: 10, lng: 10 }), n = (await a.ok('GET', w.url)).needs.find((x) => x.id === id);
  assert.deepEqual(n.polygon, box);
  assert.ok(Math.abs(n.lat - HOME.lat) < 0.001 && Math.abs(n.lng - HOME.lng) < 0.001);
  assert.equal((await w.anna.call('POST', `${w.url}/needs`, { text: 'x', ...HOME, polygon: [[1, 1], [2, 2]] })).status, 400);
  assert.equal((await w.anna.call('POST', `${w.url}/needs`, { text: 'x', ...HOME, polygon: [[47, 18], [47, 20], [48, 20], [48, 18]] })).status, 400, 'too large');
  assert.equal((await w.state(await w.need({ text: 'Creek' }))).polygon, undefined);
});

test('whoever is on their way is not disturbed with what can wait', async (t) => {
  const w = await dispatchWorld(t), ann = await w.offer('Ann', east(500));
  await w.invite(ann, 'family'); // they may hear of confirmed reports too
  await ann.ok('POST', `${w.url}/follow`, { topics: ['chat', 'notice', 'mine', 'reports'] });
  const chat = async (text) => { await w.news(); await w.anna.ok('POST', `${w.url}/messages`, { text }); return JSON.stringify(await w.news()); };
  assert.match(await chat('first'), /first/);
  await w.need(); await w.say(ann, 'accepted');
  assert.doesNotMatch(await chat('second'), /second/);
  assert.match(JSON.stringify((await ann.ok('GET', w.url)).messages), /second/, 'it waits in the chat');
  await w.news(); await w.anna.ok('POST', `${w.url}/pins`, { type: 'clue', text: 'Scarf', ...HOME });
  assert.doesNotMatch(JSON.stringify(await w.news()), /confirmed report/);
  assert.match(JSON.stringify(await ann.ok('GET', '/api/me/notices')), /confirmed report/, 'and the rest behind the bell');
  await w.news(); await w.anna.ok('PATCH', w.url, { notice: 'Come back, storm' });
  assert.match(JSON.stringify(await w.news()), /storm/, 'what matters still comes');
  await w.say(ann, 'done');
  assert.match(await chat('third'), /third/);
});

test('when no volunteer is left, others with notifications on are asked too', async (t) => {
  const w = await dispatchWorld(t), ready = await w.offer('ready', east(20_000));
  const helper = async (name, topics) => { const c = await w.person(name), s = await w.start(c); await c.walk(s.id, east(15_000), 30); // too far to be told at once
    await c.ok('POST', `/api/sessions/${s.id}/stop`); await w.sub(c, name); if (topics) await c.ok('POST', `${w.url}/follow`, { topics }); return c; };
  const one = await helper('one'), two = await helper('two'); await helper('muted', ['notice']); const mum = await helper('mum'); await w.invite(mum, 'family');
  const stranger = await w.person('stranger'); await w.sub(stranger, 'stranger');
  await w.news();
  const id = await w.need();
  assert.deepEqual(await w.asked(id), ['ready'], 'whoever volunteered comes first, even from further away');
  w.later(2);
  assert.deepEqual(await w.asked(id), ['ready']);
  w.later(1);
  assert.deepEqual(await w.asked(id), ['one', 'ready', 'two'], 'but not for long');
  await w.say(ready, 'declined');
  assert.deepEqual(await w.asked(id), ['one', 'two']);
  await w.news();
  assert.equal((await w.say(two, 'accepted')).status, 200);
  assert.equal((await w.mine(one)).others, 1);
  assert.deepEqual(await w.news(), ['anna: two is on the way: Old mill']);
  // The team follows whoever is on the way, although they offered nothing.
  const staff = await w.anna.stream(w.cid);
  await two.ok('POST', `${w.url}/here`, east(50));
  assert.equal((await staff.next('order-at')).lng, east(50).lng);
  await w.say(two, 'done');
  assert.equal(await w.mine(one), null, 'nobody has to answer any more');
  assert.equal((await two.call('POST', `${w.url}/here`, HOME)).status, 410, 'and stops when it is done');
  // People who did not volunteer are not asked again and again.
  const next = await w.need({ text: 'Bridge' });
  assert.deepEqual(await w.asked(next), ['ready']);
  await w.say(ready, 'declined');
  assert.deepEqual(await w.asked(next), ['two']);
});

test('the answer from a slower phone does not take it from somebody who is going', async (t) => {
  const w = await dispatchWorld(t), a = await w.offer('a', east(100)), b = await w.offer('b', east(200)), id = await w.need(), old = (await w.mine(a)).id;
  await w.say(b, 'accepted');
  const r = await a.call('PATCH', `${w.url}/orders/${old}`, { status: 'accepted' });
  assert.deepEqual([r.status, (await w.state(id)).people.find((p) => p.status === 'accepted').name], [409, 'b']);
});

test('whoever accepted but is not heard of is asked, and then replaced', async (t) => {
  const w = await dispatchWorld(t), a = await w.offer('a', HOME), b = await w.offer('b', east(1000)), id = await w.need();
  await w.say(a, 'accepted'); await w.news();
  w.later(44);
  assert.deepEqual(await w.news(), []);
  w.later(1);
  assert.deepEqual(await w.news(), ['a: Are you still on it? Old mill']);
  await w.say(a, 'accepted'); // yes
  w.later(59);
  assert.equal((await w.mine(a)).checking, false);
  w.later(1); w.later(10);
  assert.deepEqual(await w.asked(id), ['b']);
  assert.ok((await w.news()).includes('anna: No answer from a: Old mill. Are they all right?'));
  await w.say(b, 'accepted');
  const s = await w.start(b);
  for (let i = 0; i < 4; i++) { await b.walk(s.id, east(1000 + i * 400), 1500); w.app.sweep(); }
  await w.news();
  w.app.sweep();
  assert.deepEqual([(await w.state(id)).status, (await w.mine(b)).checking], ['taken', false], 'somebody who is searching there needs no questions');
});

test('the team can ask somebody else, settle it or call it off; and hears when nobody is found', async (t) => {
  const w = await dispatchWorld(t), a = await w.offer('a', HOME), b = await w.offer('b', east(500)), id = await w.need();
  await w.say(a, 'accepted'); await w.news();
  await w.anna.ok('POST', `${w.url}/needs/${id}/next`);
  assert.deepEqual(await w.asked(id), ['b']);
  assert.ok((await w.news()).includes('a: You don’t have to go any more: Old mill'));
  await w.say(b, 'declined');
  assert.deepEqual(await w.news(), ['anna: Nobody could be found yet: Old mill']);
  w.later(2); w.later(2);
  assert.deepEqual(await w.news(), [], 'told once');
  await w.anna.ok('PATCH', `${w.url}/needs/${id}`, { status: 'done' });
  assert.equal((await w.state(id)).status, 'done');
  const other = await w.need({ text: 'Creek' });
  await w.anna.ok('DELETE', `${w.url}/needs/${other}`);
  assert.deepEqual([await w.state(other), await w.mine(a)], [undefined, null]);
});

test('the team and one helper can write to each other in private, and nobody else sees it', async (t) => {
  const w = await dispatchWorld(t), a = await w.offer('a', HOME), b = await w.offer('b', east(500)), mod = await w.person('Mod'), out = await w.person('Out');
  await w.invite(mod, 'moderator'); await w.sub(mod, 'mod');
  const see = async (c) => (await c.ok('GET', w.url)).direct.map((m) => m.text), send = (c, body) => c.call('POST', `${w.url}/direct`, body);
  const id = (await w.anna.ok('GET', w.url)).offers.find((o) => o.name === 'a').with;
  assert.equal((await a.ok('GET', w.url)).offers[0].with, undefined);
  await w.news();
  const live = await a.stream(w.cid), other = await b.stream(w.cid);
  await w.anna.ok('POST', `${w.url}/direct`, { with: id, text: 'Are you near the mill?' });
  const got = await live.next('direct');
  assert.deepEqual([got.text, got.with, got.team, got.mine, got.author], ['Are you near the mill?', id, true, false, 'Anna']);
  assert.deepEqual(await w.news(), ['a: The team – Anna: Are you near the mill?']);
  assert.equal(w.sent.length, 0);
  w.clock.t += 1000;
  assert.equal((await send(a, { text: 'Yes', once: 'abcdefghijkl' })).status, 200);
  assert.equal((await send(a, { text: 'Yes', once: 'abcdefghijkl' })).status, 200, 'sent again after a lost answer');
  assert.deepEqual(await w.news(), ['anna: a to the team: Yes', 'mod: a to the team: Yes']);
  assert.deepEqual([await see(a), await see(mod), await see(b), await see(out)], [['Are you near the mill?', 'Yes'], ['Are you near the mill?', 'Yes'], [], []]);
  assert.ok(!other.events.some((e) => e.event === 'direct'));
  assert.equal((await send(out, { text: 'x' })).status, 403, 'a stranger has the chat');
  assert.equal((await out.ok('GET', w.url)).can.direct, false);
  assert.equal((await send(w.anna, { with: out.me.id ?? 'x', text: 'x' })).status, 404);
  // A helper cannot write in the name of others or read along.
  await send(b, { with: id, text: 'from b' });
  assert.deepEqual(await see(a), ['Are you near the mill?', 'Yes']);
  // Read times follow the person and never go back.
  const unread = async (c) => (await c.ok('GET', '/api/me/notices')).unread.messages;
  assert.deepEqual([await unread(mod), await unread(a)], [3 - 1, 0]);
  await mod.ok('POST', `${w.url}/read`, { with: id, t: w.clock.t }); await mod.ok('POST', `${w.url}/read`, { with: id, t: 5 });
  assert.deepEqual([await unread(mod), (await mod.ok('GET', w.url)).read[id]], [1, w.clock.t]);
  assert.equal((await b.call('POST', `${w.url}/read`, { with: id, t: 5 })).status, 400);
  const [talk] = (await mod.ok('GET', '/api/me/notices')).talks.filter((x) => x.name === 'a');
  assert.deepEqual([talk.text, talk.team, talk.unread, talk.case], ['Yes', false, 0, w.cid]);
  const mine = (await a.ok('GET', w.url)).direct;
  assert.equal((await a.call('DELETE', `${w.url}/direct/${mine[0].id}`)).status, 403);
  assert.equal((await b.call('DELETE', `${w.url}/direct/${mine[1].id}`)).status, 404);
  await a.ok('DELETE', `${w.url}/direct/${mine[1].id}`);
  assert.deepEqual(await see(mod), ['Are you near the mill?', 'from b']);
  await w.anna.ok('POST', `${w.url}/status`, { status: 'found' });
  assert.deepEqual([await see(a), await see(w.anna)], [[], []], 'gone with the end of the search');
});

test('the notification centre keeps what somebody was told, also without a device, as long as they may see it', async (t) => {
  const w = await dispatchWorld(t), a = await w.offer('a', HOME, { text: 'Kocsival jövök' }), plain = await w.person('plain');
  await plain.ok('POST', `${w.url}/messages`, { text: 'hi' });
  const list = async (c, lang = 'en') => (await c.ok('GET', `/api/me/notices?lang=${lang}`)).notices, texts = async (c, lang) => (await list(c, lang)).map((n) => n.text);
  await w.anna.ok('PATCH', w.url, { notice: 'Meet at 14:00' });
  w.clock.t += 1000;
  await w.anna.ok('PATCH', w.url, { notice: 'Meet at 15:00' });
  assert.deepEqual(await texts(plain), ['Meet at 15:00', 'Meet at 14:00'], 'no push device needed');
  w.clock.t += 1000;
  const id = await w.need({ kind: 'Transport' });
  assert.equal((await texts(a, 'hu'))[0], 'Erre van szükség: Fuvar. Old mill. Tudsz menni?');
  const first = (await list(a))[0];
  assert.deepEqual([first.order, first.status, first.read, first.case, first.title], [(await w.mine(a)).id, 'sent', false, w.cid, 'Kiss Béla']);
  const b = await w.offer('b', HOME, { text: 'Kocsival' });
  w.app.sweep();
  await w.say(a, 'accepted');
  assert.equal((await list(a))[0].status, 'accepted');
  const second = (await list(b)).find((n) => n.order);
  assert.deepEqual([second.status, second.others], ['sent', 1]);
  await b.ok('PATCH', `${w.url}/orders/${second.order}`, { status: 'also' });
  const live = await a.stream(w.cid);
  await a.ok('POST', '/api/me/notices/read', { until: w.clock.t });
  await live.next('notice');
  assert.equal((await a.ok('GET', '/api/me/notices')).unread.notices, 0);
  await w.anna.ok('DELETE', `${w.url}/needs/${id}`);
  assert.ok((await list(a)).every((n) => !n.order || n.status === 'gone'));
  // Gone with what it was about, and with the right to see it.
  const pin = await a.ok('POST', `${w.url}/pins`, { type: 'sighting', text: 'x', ...HOME });
  assert.ok((await list(w.anna)).some((n) => n.pin));
  await a.ok('DELETE', `${w.url}/pins/${pin.id ?? (await a.ok('GET', w.url)).pins[0].id}`);
  assert.ok(!(await list(w.anna)).some((n) => n.pin));
  await w.anna.ok('POST', `${w.url}/status`, { status: 'found' });
  assert.deepEqual((await list(plain)).map((n) => [n.topic, n.title]), [['end', '']], 'the name is hidden again');
  w.clock.t += 31 * 86400_000;
  assert.deepEqual(await list(w.anna), []);
});

test('a request can be answered from the notification itself', async (t) => {
  const w = await dispatchWorld(t), a = await w.offer('a', HOME, { text: 'Kocsival jövök' });
  w.sent.length = 0;
  await w.need({ kind: 'Transport' });
  await new Promise((ok) => setTimeout(ok, 40));
  const m = w.sent.find((x) => x.to === 'a');
  assert.deepEqual([m.body, m.choices.map((x) => x.status), m.order], ['Needed: Transport. Old mill. Can you go?', ['accepted', 'declined'], (await w.mine(a)).id]);
  await a.ok('PATCH', `/api/cases/${m.case}/orders/${m.order}`, { status: m.choices[0].status });
  assert.equal((await w.mine(a)).status, 'accepted');
});

test('an area can be taken by one person at a time', async (t) => {
  const w = await world(t), vol = await w.person('Vili'), other = await w.person('Olga');
  const polygon = [[47.7, 18.95], [47.7, 18.96], [47.71, 18.96]];
  assert.equal((await vol.call('POST', `${w.url}/areas`, { name: 'A', polygon })).status, 403);
  await w.anna.ok('POST', `${w.url}/areas`, { name: 'A', polygon });
  assert.equal((await w.anna.call('POST', `${w.url}/areas`, { name: 'Huge', polygon: [[47, 18], [47, 19], [48, 19]] })).status, 400);
  const area = `${w.url}/areas/${(await vol.ok('GET', w.url)).areas[0].id}`;
  await vol.ok('PATCH', area, { status: 'taken' });
  assert.equal((await other.call('PATCH', area, { status: 'taken' })).status, 409);
  assert.equal((await other.call('PATCH', area, { status: 'done' })).status, 403);
  await vol.ok('PATCH', area, { status: 'done' });
});

const SETTINGS = { place: 0, health: 3, people: 1, ground: 0, reports: 1, chat: 1, review: true, hide_closed: true };

test('a volunteer’s sighting stays with the team until it is confirmed; danger is shown at once', async (t) => {
  const w = await world(t), vol = await w.person('Vili'), other = await w.person('Olga');
  await vol.ok('POST', `${w.url}/pins`, { type: 'sighting', text: 'near the mill', ...HOME });
  await vol.ok('POST', `${w.url}/pins`, { type: 'danger', text: 'old well', ...HOME });
  const seen = async (c) => (await c.ok('GET', w.url)).pins.map((p) => p.text).sort();
  assert.deepEqual(await seen(other), ['old well']);
  assert.deepEqual(await seen(vol), ['near the mill', 'old well']);
  assert.deepEqual(await seen(w.client()), [], 'strangers see no reports');
  const pin = (await w.anna.ok('GET', w.url)).pins.find((p) => p.type === 'sighting');
  await w.anna.ok('PATCH', `${w.url}/pins/${pin.id}`, { status: 'verified' });
  assert.deepEqual(await seen(other), ['near the mill', 'old well']);
  await w.anna.ok('POST', `${w.url}/settings`, { ...SETTINGS, review: false });
  await vol.ok('POST', `${w.url}/pins`, { type: 'clue', text: 'glove', ...HOME });
  assert.ok((await seen(other)).includes('glove'), 'the check can be switched off');
});

test('a protected search reveals neither place nor movement to people the team has not approved', async (t) => {
  const w = await world(t), vol = await w.person('Vili'), exact = String(HOME.lat);
  await w.anna.ok('PATCH', w.url, { seen_place: 'Mill Street 5', health: 'diabetes', seen_lat: 47.7123, seen_lng: 18.9512 });
  assert.equal((await vol.ok('GET', w.url)).case.health, '', 'health is for the team by default');
  assert.equal((await vol.call('POST', `${w.url}/settings`, SETTINGS)).status, 403);
  assert.equal((await w.anna.call('POST', `${w.url}/settings`, { ...SETTINGS, place: 9 })).status, 400);
  const s = await w.start(w.anna);
  await w.anna.walk(s.id, HOME, 60);
  await w.anna.ok('POST', `${w.url}/areas`, { name: 'Secret area', polygon: [[47.7, 18.95], [47.7, 18.96], [47.71, 18.96]] });
  await w.anna.ok('POST', `${w.url}/messages`, { text: 'secret plan' });
  const live = await vol.stream(w.cid);
  await w.anna.ok('POST', `${w.url}/settings`, { ...SETTINGS, place: 2 }); // everything that gives the place away follows it
  await live.next('reload');
  const all = async (c) => JSON.stringify([await c.ok('GET', w.url), await c.ok('GET', `${w.url}/cells`), await c.ok('GET', `${w.url}/searchers`), await c.ok('GET', `${w.url}/public`), (await c.call('GET', `/s/${w.cid}`)).data]);
  assert.doesNotMatch(await all(vol), /Mill Street|47\.7123|secret|Secret|diabetes/);
  assert.deepEqual(await vol.ok('GET', `${w.url}/cells`), []);
  assert.equal((await vol.call('POST', `${w.url}/sessions`, { mode: 'foot' })).status, 403);
  await vol.ok('POST', `${w.url}/pins`, { type: 'sighting', text: 'tip', ...HOME }); // but anyone can still send a tip

  await vol.ok('POST', `${w.url}/join`);
  const ask = (await w.anna.ok('GET', w.url)).team.find((m) => m.role === 'pending');
  assert.equal(ask.name, 'Vili');
  assert.doesNotMatch(await all(vol), /Mill Street/, 'asking is not enough');
  await w.anna.ok('POST', `${w.url}/roles`, { user_id: ask.user_id, role: 'trusted' });
  assert.match(await all(vol), /Mill Street/);
  assert.equal((await vol.call('PATCH', w.url, { name: 'X' })).status, 403, 'approved volunteers still cannot edit');
  assert.equal((await vol.ok('GET', w.url)).settings, null);
  assert.ok(exact);
});

test('one link can let in a whole group of approved volunteers; it never lowers a role', async (t) => {
  const w = await world(t), a = await w.person('A'), b = await w.person('B');
  await w.anna.ok('POST', `${w.url}/settings`, { ...SETTINGS, place: 2 });
  const { code } = await w.anna.ok('POST', `${w.url}/invites`, { role: 'trusted' });
  for (const c of [a, b, w.anna]) await c.ok('POST', `/api/links/${code}`);
  assert.equal((await b.ok('GET', w.url)).role, 'trusted');
  assert.equal((await w.anna.ok('GET', w.url)).role, 'admin');
});

test('once closed, name, photo and details disappear for everyone but the team', async (t) => {
  const w = await world(t), vol = await w.person('Vili');
  await w.anna.ok('PATCH', w.url, { clothing: 'red coat' });
  assert.match((await vol.call('GET', `/s/${w.cid}`)).data, /og:title" content="Missing: Kiss Béla, 74"/);
  await w.anna.ok('POST', `${w.url}/status`, { status: 'found' });
  const all = JSON.stringify([await vol.ok('GET', w.url), await vol.ok('GET', '/api/overview'), (await vol.call('GET', `/s/${w.cid}`)).data]);
  assert.doesNotMatch(all, /Kiss|red coat/);
  assert.equal((await w.anna.ok('GET', w.url)).case.name, 'Kiss Béla');
});

test('ground searched without the app counts after the team confirms it', async (t) => {
  const w = await world(t), vol = await w.person('Vili'), other = await w.person('Olga');
  const g = { polygon: [[47.7, 18.95], [47.7, 18.96], [47.71, 18.96]], people: 12, note: 'Village seniors, on foot' };
  await vol.ok('POST', `${w.url}/grounds`, g);
  assert.deepEqual((await other.ok('GET', w.url)).grounds, []);
  const [open] = (await w.anna.ok('GET', w.url)).grounds;
  assert.equal((await vol.call('PATCH', `${w.url}/grounds/${open.id}`, {})).status, 403);
  await w.anna.ok('PATCH', `${w.url}/grounds/${open.id}`, {});
  const seen = await other.ok('GET', w.url);
  assert.equal(seen.grounds[0].note, g.note);
  assert.equal(seen.stats.helpers, 12);
  assert.equal((await other.call('DELETE', `${w.url}/grounds/${open.id}`)).status, 404);
  assert.equal((await vol.call('POST', `${w.url}/grounds`, { ...g, people: 0 })).status, 400);
});

test('one phone can stand for a whole group', async (t) => {
  const w = await world(t), s = await w.anna.ok('POST', `${w.url}/sessions`, { mode: 'foot', people: 8 });
  await w.anna.walk(s.id, HOME, 30);
  const { stats } = await w.anna.ok('GET', w.url);
  assert.deepEqual([stats.live, stats.helpers], [8, 8]);
});

const atom = (type, ...parts) => { const b = Buffer.concat([Buffer.alloc(8), ...parts]); b.writeUInt32BE(b.length, 0); b.write(type, 4, 'latin1'); return b; };
const u32 = (...n) => { const b = Buffer.alloc(n.length * 4); n.forEach((x, i) => b.writeUInt32BE(x, i * 4)); return b; };
// Pictures, and a second track that says where it was filmed.
const film = (seconds = 5) => {
  const start = atom('ftyp', Buffer.from('isom0000')), data = atom('mdat', Buffer.from('PICTURE!PLACE-A.PICTURE!PLACE-B.')), at = start.length + 8;
  const trak = (kind, ...table) => atom('trak', atom('mdia', atom('hdlr', u32(0, 0), Buffer.from(kind), u32(0)), atom('minf', atom('stbl', ...table))));
  const places = trak('meta', atom('stsz', u32(0, 0, 2, 8, 8)), atom('stsc', u32(0, 1, 1, 1, 1)), atom('stco', u32(0, 2, at + 8, at + 24)));
  return Buffer.concat([start, data, atom('moov', atom('mvhd', u32(0, 0, 0, 1000, seconds * 1000)), trak('vide'), places, atom('udta', atom('\u00a9xyz', Buffer.from('+47.7+018.9/'))))]);
};
test('a report goes first, and its pictures and videos follow without the place they were taken', async (t) => {
  const w = await world(t), vol = await w.person('Vera');
  const once = 'report-once-1234', { id } = await vol.ok('POST', `${w.url}/pins`, { type: 'clue', text: '', files: 2, once, ...HOME });
  assert.equal((await vol.call('POST', `${w.url}/pins`, { type: 'clue', text: '', ...HOME })).status, 400);
  const { photo } = await vol.ok('POST', '/api/photos', JPG), { photo: video } = await vol.ok('POST', '/api/videos', film());
  await vol.ok('POST', `${w.url}/files`, { of: once, once: 'a-first-file-1', photo });
  await vol.ok('POST', `${w.url}/files`, { of: once, once: 'a-first-file-1', photo }); // the answer got lost
  await vol.ok('POST', `${w.url}/files`, { of: once, once: 'a-second-file', photo: video });
  assert.equal((await w.anna.call('POST', `${w.url}/files`, { of: once, photo: (await w.anna.ok('POST', '/api/photos', JPG)).photo })).status, 404); // not theirs
  const seen = (await w.anna.ok('GET', w.url)).pins.find((x) => x.id === id);
  assert.deepEqual([seen.photo, seen.files], [photo, [video]]);
  const saved = await readFile(path.join(w.dataDir, 'photos', video)), s = saved.toString('latin1');
  assert.equal(saved.length, film().length);
  assert.ok(s.includes('PICTURE!') && !s.includes('PLACE') && !s.includes('+47.7') && !s.includes('udta'));
  assert.equal((await vol.call('POST', '/api/videos', film(90))).status, 400);
  assert.equal((await vol.call('POST', '/api/videos', JPG)).status, 400);
  for (let n = 1; n < film().length; n += 7) assert.equal((await import('../server/video.mjs')).tidyVideo(film().subarray(0, n)), null);
  const part = await fetch(`${w.base}/photos/${video}`, { headers: { range: 'bytes=4-7' } });
  assert.equal(part.status, 206); assert.equal(await part.text(), 'ftyp'); assert.equal(part.headers.get('content-range'), `bytes 4-7/${saved.length}`);
  const { photo: loose } = await vol.ok('POST', '/api/videos', film());
  await vol.ok('DELETE', `${w.url}/pins/${id}`);
  await vol.ok('DELETE', '/api/me', { password: PASS });
  for (const f of [photo, video, loose]) assert.equal((await vol.call('GET', `/photos/${f}`)).status, 404);
});
test('photos can be uploaded and viewed, other files cannot', async (t) => {
  const w = await world(t);
  assert.equal((await w.anna.call('POST', '/api/photos', Buffer.from('<svg onload=alert(1)></svg>'))).status, 400);
  assert.equal((await w.client().call('POST', '/api/photos', JPG)).status, 401);
  const { photo } = await w.anna.ok('POST', '/api/photos', JPG);
  await w.anna.ok('POST', `${w.url}/pins`, { type: 'clue', text: 'Hat', photo, ...HOME });
  assert.equal((await w.client().call('GET', `/photos/${photo}`)).status, 200);
  assert.equal((await w.client().call('GET', '/photos/..%2Fdb.sqlite')).status, 404);
  assert.equal((await w.client().call('GET', '/..%2Fpackage.json')).status, 404);
  assert.equal((await w.client().call('GET', '/..%5Cpackage.json')).status, 404);
});

test('a one-time link signs in the same person on another device; other sites cannot send requests', async (t) => {
  const w = await world(t), phone = w.client();
  const { code } = await w.anna.ok('POST', '/api/me/link');
  await phone.ok('POST', `/api/links/${code}`);
  assert.equal((await phone.ok('GET', w.url)).role, 'admin');
  assert.equal((await w.anna.ok('GET', w.url)).role, 'admin', 'the old device stays signed in');
  assert.equal((await phone.call('POST', `/api/links/${code}`)).status, 404);
  assert.equal((await phone.call('PATCH', w.url, { name: 'X' }, { origin: 'https://evil.example' })).status, 403);
});

test('register, sign out, sign in again: same person, same rights', async (t) => {
  const w = await world(t), again = w.client();
  assert.equal(w.anna.me.email, w.anna.email);
  await w.anna.ok('POST', '/api/logout');
  assert.equal((await w.anna.ok('GET', '/api/me')).id, null);
  assert.equal((await again.call('POST', '/api/login', { email: w.anna.email, password: 'wrong password' })).status, 403);
  assert.equal((await again.call('POST', '/api/login', { email: 'nobody@example.com', password: PASS })).status, 403);
  await again.ok('POST', '/api/login', { email: w.anna.email.toUpperCase(), password: PASS });
  assert.equal((await again.ok('GET', w.url)).role, 'admin');
  const c = w.client(), reg = (o) => c.call('POST', '/api/register', { name: 'X', email: 'x@example.com', password: PASS, ...o });
  assert.equal((await reg({ email: w.anna.email })).status, 409);
  assert.equal((await reg({ password: 'short' })).status, 400);
  for (const email of ['x', 'x@y', 'a@b.hu\r\nBcc: c@d.hu']) assert.equal((await reg({ email })).status, 400);
  assert.doesNotMatch(JSON.stringify(await again.ok('GET', w.url)), /example\.com|scrypt/, 'addresses are not shown to others');
});

test('a guest who registers keeps what they did, and stays anonymous if they were', async (t) => {
  const w = await world(t), guest = w.client();
  const { id } = await guest.ok('POST', '/api/me', { anon: true });
  await guest.ok('POST', `${w.url}/messages`, { text: 'hi' });
  assert.equal((await guest.call('POST', '/api/cases', { name: 'X', seen_at: w.clock.t, seen_lat: 47, seen_lng: 19 })).status, 403, 'starting a search needs an account');
  const { code } = await w.anna.ok('POST', `${w.url}/invites`, { role: 'moderator' });
  assert.equal((await guest.call('POST', `/api/links/${code}`)).status, 403, 'so does joining the team');
  const me = await guest.ok('POST', '/api/register', { name: 'Real Name', email: 'g@example.com', password: PASS });
  assert.equal(me.id, id);
  await guest.ok('POST', `/api/links/${code}`);
  assert.doesNotMatch(JSON.stringify(await w.anna.ok('GET', w.url)), /Real Name/);
});

test('changing the password signs out every other device; devices can be signed out one by one', async (t) => {
  const w = await world(t), phone = w.client(), tablet = w.client(), login = { email: w.anna.email, password: PASS };
  await phone.ok('POST', '/api/login', login);
  await tablet.ok('POST', '/api/login', login);
  const list = await w.anna.ok('GET', '/api/me/devices');
  assert.equal(list.length, 3);
  const other = await w.person('Olga');
  assert.equal((await other.call('DELETE', `/api/me/devices/${list[0].id}`)).status, 404);
  assert.equal((await w.anna.call('POST', '/api/me/password', { old: 'nope', password: 'another password' })).status, 403);
  await w.anna.ok('POST', '/api/me/password', { old: PASS, password: 'another password' });
  assert.equal((await phone.ok('GET', '/api/me')).id, null);
  assert.equal((await tablet.ok('GET', w.url)).role, null);
  assert.equal((await w.anna.ok('GET', w.url)).role, 'admin');
  assert.equal((await phone.call('POST', '/api/login', login)).status, 403);
});

test('forgotten password: a one-time link by e-mail, signs out everybody else, reveals nothing about others', async (t) => {
  const box = [], w = await world(t, { httpsUrl: 'https://search.example', mail: async (m) => { box.push(m); } }), c = w.client();
  const codeIn = (m) => /https:\/\/search\.example\/join\/([\w-]+)/.exec(m.text)[1];
  const [verify] = box.splice(0);
  assert.equal(verify.to, w.anna.email);
  assert.equal((await w.anna.ok('GET', '/api/me')).verified, false);
  await c.ok('POST', `/api/links/${codeIn(verify)}`);
  assert.equal((await w.anna.ok('GET', '/api/me')).verified, true);

  assert.deepEqual(await c.ok('POST', '/api/forgot', { email: 'nobody@example.com' }), await c.ok('POST', '/api/forgot', { email: w.anna.email }));
  assert.equal(box.length, 1);
  const code = codeIn(box[0]);
  assert.equal((await c.call('POST', `/api/links/${code}`, { password: 'x' })).status, 400);
  await c.ok('POST', `/api/links/${code}`, { password: 'brand new one' });
  assert.equal((await c.ok('GET', w.url)).role, 'admin');
  assert.equal((await w.anna.ok('GET', '/api/me')).id, null);
  assert.equal((await c.call('POST', `/api/links/${code}`, { password: 'brand new two' })).status, 404);
});

test('invitations: by e-mail from confirmed addresses only, can be withdrawn, and end with the rights of the sender', async (t) => {
  const box = [], w = await world(t, { httpsUrl: 'https://search.example', mail: async (m) => { box.push(m); } }), mod = await w.person('Mod');
  const invite = (c, body) => c.call('POST', `${w.url}/invites`, body);
  assert.equal((await invite(w.anna, { role: 'moderator', email: 'a@example.com' })).status, 403);
  await w.anna.ok('POST', `/api/links/${/join\/([\w-]+)/.exec(box[0].text)[1]}`);
  box.length = 0;
  assert.equal((await invite(w.anna, { role: 'moderator', email: 'mod@example.com' })).status, 200);
  assert.match(box[0].text, /Anna.*Kiss Béla/);
  await mod.ok('POST', `/api/links/${/join\/([\w-]+)/.exec(box[0].text)[1]}`);
  await invite(w.anna, { role: 'volunteer', email: 'v@example.com' });
  assert.ok(box[1].text.includes(`https://search.example/s/${w.cid}`));

  const { data: { code } } = await invite(mod, { role: 'trusted' });
  const { data: { code: gone } } = await invite(w.anna, { role: 'admin' });
  const list = await w.anna.ok('GET', `${w.url}/invites`);
  assert.equal(list.length, 2);
  assert.ok(!JSON.stringify(list).includes(code), 'the list does not contain usable links');
  const admin = list.find((l) => l.role === 'admin');
  assert.equal((await mod.call('DELETE', `${w.url}/invites/${admin.id}`)).status, 403);
  await w.anna.ok('DELETE', `${w.url}/invites/${admin.id}`);
  assert.equal((await mod.call('GET', `/api/links/${gone}`)).status, 404);
  await w.anna.ok('POST', `${w.url}/roles`, { user_id: mod.me.id, role: null });
  assert.equal((await mod.call('GET', `/api/links/${code}`)).status, 404);
});

test('deleting an account removes everything personal, but not a search that has no other admin', async (t) => {
  const w = await world(t), vol = await w.person('Vili Volunteer');
  await vol.ok('POST', '/api/me', { name: 'Vili Volunteer', phone: '+36301112233' });
  const s = await w.start(vol);
  await vol.walk(s.id, HOME, 60);
  await vol.ok('POST', `${w.url}/messages`, { text: 'north side done' });
  await vol.ok('POST', `${w.url}/offers`, { text: 'dog', phone: '+36301112233', ...HOME });
  assert.equal((await vol.call('DELETE', '/api/me', { password: 'nope' })).status, 403);
  await vol.ok('DELETE', '/api/me', { password: PASS });
  const after = await w.anna.ok('GET', w.url);
  assert.doesNotMatch(JSON.stringify(after), /Vili|36301112233/);
  assert.equal(after.messages[0].text, 'north side done');
  assert.doesNotMatch(await w.anna.ok('GET', `${w.url}/gpx`), /<trkpt/);
  assert.equal((await vol.call('POST', '/api/login', { email: vol.email, password: PASS })).status, 403);
  assert.equal((await w.anna.call('DELETE', '/api/me', { password: PASS })).status, 409);
});

test('the mail client speaks SMTP, also with accented letters', async (t) => {
  const seen = [];
  const smtp = net.createServer((c) => {
    let data = false;
    c.write('220 hi\r\n');
    c.on('error', () => {});
    c.on('data', (d) => {
      const s = d.toString(); seen.push(s);
      if (data) { data = false; c.write('250 ok\r\n'); } else if (s.startsWith('EHLO')) c.write('250-test\r\n250 AUTH PLAIN\r\n');
      else if (s.startsWith('AUTH')) c.write('235 ok\r\n'); else if (s.startsWith('DATA')) { data = true; c.write('354 go\r\n'); } else c.write(s.includes('refused@') ? '550 no such user\r\n' : '250 ok\r\n');
    });
  });
  await new Promise((ok) => smtp.listen(0, '127.0.0.1', ok));
  t.after(() => smtp.close());
  const send = createMailer(`smtp://me%40x.hu:p%2Fw@127.0.0.1:${smtp.address().port}`, 'from@example.com');
  await send({ to: 'to@example.com', subject: 'Eltűnt', text: 'Árvíztűrő' });
  const all = seen.join('');
  assert.ok(all.includes(Buffer.from('\0me@x.hu\0p/w').toString('base64')) && all.includes('RCPT TO:<to@example.com>') && all.includes(Buffer.from('Árvíztűrő').toString('base64')));
  await assert.rejects(send({ to: 'refused@example.com', subject: 'x', text: 'x' }), /550/);
});

test('closing with a backup saves everything first; only then can an admin delete the search', async (t) => {
  const w = await world(t, { lang: 'hu' }), s = await w.start(w.anna), vol = await w.person('Vili Volunteer');
  await vol.ok('POST', '/api/me', { anon: true, name: 'Vili Volunteer' });
  await w.anna.walk(s.id, HOME, 60);
  const { photo } = await vol.ok('POST', '/api/photos', JPG);
  await vol.ok('POST', `${w.url}/pins`, { type: 'clue', text: 'grey <hat>', photo, ...HOME });
  await vol.ok('POST', `${w.url}/offers`, { text: 'dog', phone: '+36301112233', ...HOME });
  await w.anna.ok('POST', `${w.url}/messages`, { text: 'árvíztűrő' });
  assert.equal((await w.anna.call('DELETE', w.url)).status, 409, 'an open search cannot be deleted');

  await w.anna.ok('POST', `${w.url}/status`, { status: 'found', backup: true });
  assert.doesNotMatch(await w.anna.ok('GET', `${w.url}/gpx`), /<trkpt/, 'tracks are gone from the server');
  let [a] = await w.anna.ok('GET', `${w.url}/archives`);
  assert.deepEqual([a.current, a.checked], [true, false]);
  for (const who of [vol, w.client()]) for (const u of ['', `/${a.id}`]) assert.ok([401, 403].includes((await who.call('GET', `${w.url}/archives${u}`)).status));

  const zip = await w.anna.file(`${w.url}/archives/${a.id}`);
  assert.equal(zip.length, a.size);
  assert.equal(createHash('sha256').update(zip).digest('hex'), a.sha256);
  assert.ok(zip.toString('latin1').endsWith(`search-together:${a.id}`));
  const dir = await mkdtemp(path.join(os.tmpdir(), 'search-together-zip-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await writeFile(path.join(dir, 'a.zip'), zip);
  execFileSync(process.platform === 'win32' ? path.join(process.env.SystemRoot, 'System32', 'tar.exe') : 'unzip', process.platform === 'win32' ? ['-xf', 'a.zip'] : ['-q', 'a.zip'], { cwd: dir });
  const read = (f) => readFile(path.join(dir, f), 'utf8'), data = JSON.parse(await read('data.json')), page = await read('report.html');
  assert.ok(data.tracks[0].points.length > 5 && data.offers[0].phone === '+36301112233' && data.messages[0].text === 'árvíztűrő');
  assert.match(await read('tracks.gpx'), /<trkpt/);
  assert.deepEqual(await readFile(path.join(dir, 'photos', photo)), JPG);
  assert.match(page, /árvíztűrő/);
  assert.doesNotMatch(page, /<hat>/);
  assert.doesNotMatch(page + JSON.stringify(data), /Vili|@example\.com/, 'anonymous helpers stay anonymous, e-mail addresses stay out');
  for (const line of (await read('SHA256SUMS.txt')).trim().split('\n')) { const [sum, f] = line.split('  '); assert.equal(createHash('sha256').update(await readFile(path.join(dir, f))).digest('hex'), sum); }

  assert.equal((await w.anna.call('DELETE', w.url)).status, 409, 'not before the saved file is checked');
  assert.equal((await w.anna.call('POST', `${w.url}/archives/${a.id}/check`, { receipt: a.id, size: a.size - 1 })).status, 409, 'half a download does not count');
  await w.anna.ok('POST', `${w.url}/archives/${a.id}/check`, { receipt: a.id, size: a.size });
  await w.anna.ok('POST', `${w.url}/messages`, { text: 'one more thing' });
  assert.equal((await w.anna.call('DELETE', w.url)).status, 409, 'something newer is not in the backup');
  [a] = await w.anna.ok('POST', `${w.url}/archives`);
  await w.anna.ok('POST', `${w.url}/archives/${a.id}/check`, { receipt: a.id, size: a.size });
  assert.equal((await vol.call('DELETE', w.url)).status, 403);
  await w.anna.ok('DELETE', w.url);
  for (const u of ['', '/cells', '/searchers', '/log', '/public']) assert.equal((await w.anna.call('GET', w.url + u)).status, 404);
  assert.deepEqual(await w.anna.ok('GET', '/api/overview'), []);
  assert.equal((await w.anna.call('POST', `${w.url}/restore`)).status, 404);

  const boss = await w.person('Boss');
  await boss.ok('POST', '/api/admin', { key: 'secret' });
  assert.ok((await boss.ok('GET', '/api/overview'))[0].deleted_t, 'the operator still sees it');
  await boss.ok('POST', `${w.url}/restore`);
  assert.equal((await w.anna.ok('GET', w.url)).pins[0].text, 'grey <hat>', 'and can bring it back whole');
  [a] = await w.anna.ok('POST', `${w.url}/archives`);
  await w.anna.ok('POST', `${w.url}/archives/${a.id}/check`, { receipt: a.id, size: a.size });
  await w.anna.ok('DELETE', w.url);
  w.clock.t += 29 * 86400_000;
  await w.app.tidy();
  assert.equal((await boss.ok('GET', '/api/overview')).length, 1);
  w.clock.t += 2 * 86400_000;
  await w.app.tidy();
  assert.deepEqual(await boss.ok('GET', '/api/overview'), []);
  assert.equal((await w.anna.call('GET', `/photos/${photo}`)).status, 404);
  assert.deepEqual(await readdir(path.join(w.dataDir, 'archives')), []);
});

test('a close relative sees the person’s details always, but not what is for the team', async (t) => {
  const w = await world(t), mum = w.client(), mod = await w.person('Mod'), vol = await w.person('Vili');
  await w.anna.ok('PATCH', w.url, { health: 'diabetes' });
  const link = async (role) => (await w.anna.ok('POST', `${w.url}/invites`, { role })).code;
  await mod.ok('POST', `/api/links/${await link('moderator')}`);
  assert.equal((await mod.call('POST', `${w.url}/invites`, { role: 'family' })).status, 403, 'only admins give this role');

  const code = await link('family');
  await mum.ok('POST', '/api/me', { name: 'Mum' });
  await mum.ok('POST', `/api/links/${code}`);
  assert.equal((await vol.call('POST', `/api/links/${code}`)).status, 404, 'for one person');
  let c = await mum.ok('GET', w.url);
  assert.equal(c.role, 'family');
  assert.equal(c.case.health, 'diabetes');
  assert.equal((await vol.ok('GET', w.url)).case.health, '');
  assert.deepEqual([c.team, c.settings], [[], null]);
  const id = (await w.anna.ok('GET', w.url)).team.find((m) => m.role === 'family').user_id;
  assert.equal((await mod.call('POST', `${w.url}/roles`, { user_id: id, role: null })).status, 403);

  await vol.ok('POST', `${w.url}/pins`, { type: 'found', ...HOME, text: 'by the river' });
  assert.doesNotMatch(JSON.stringify(await mum.ok('GET', w.url)), /river|"found"/, 'the news comes from the team');

  await w.anna.ok('POST', `${w.url}/status`, { status: 'closed' });
  c = await mum.ok('GET', w.url);
  assert.deepEqual([c.case.name, c.case.health, c.case.seen_lat, c.pins, c.messages], ['Kiss Béla', 'diabetes', HOME.lat, [], []]);
  assert.equal((await vol.ok('GET', w.url)).case.name, '');
  await w.anna.ok('POST', `${w.url}/roles`, { user_id: id, role: null });
  assert.equal((await mum.ok('GET', w.url)).case.name, '');
});

test('a database from before the close relatives keeps its roles', async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'search-together-')), file = path.join(dir, 'db.sqlite');
  t.after(() => rm(dir, { recursive: true, force: true }));
  let db = openDb(file);
  db.insert('users', { id: 'u', num: 1, t: 0 });
  db.insert('cases', { id: 'c', name: 'x', seen_at: 0, seen_lat: 0, seen_lng: 0, t: 0 });
  db.close();
  const old = new DatabaseSync(file);
  old.exec("DROP TABLE roles; CREATE TABLE roles(case_id TEXT NOT NULL REFERENCES cases(id) ON DELETE CASCADE, user_id TEXT NOT NULL REFERENCES users(id), role TEXT NOT NULL CHECK(role IN ('admin','moderator','trusted','pending','blocked')), PRIMARY KEY(case_id, user_id)); INSERT INTO roles VALUES('c','u','trusted')");
  old.close();
  for (let i = 0; i < 2; i++) { db = openDb(file); assert.equal(db.get('SELECT role FROM roles').role, i ? 'family' : 'trusted'); db.run("UPDATE roles SET role='family'"); db.close(); }
});

test('ground from before the finer grid is worked out again, and kept where the walk is gone', async (t) => {
  const w = await world(t), s = await w.start(w.anna);
  await w.anna.walk(s.id, HOME, 120);
  const cells = async () => (await w.anna.ok('GET', `${w.url}/cells`)).map((c) => c.join()).sort(), fresh = await cells();
  const again = await createAgain(t, w, (db) => {
    const { t: last } = db.prepare('SELECT MAX(t) t FROM points').get();
    db.exec('DELETE FROM cells; PRAGMA user_version=0');
    const [x, y] = toCell(HOME.lat, HOME.lng).map((v) => v >> 1), add = db.prepare('INSERT INTO cells VALUES(?,?,?,?,?)');
    add.run(w.cid, x, y - 1, 1, last); // from the walk above, wider than anybody sees
    add.run(w.cid, x + 500, y, 3, last - 1); // from a walk that was deleted
  });
  const far = toCell(HOME.lat, HOME.lng).map((v) => v >> 1).map((v) => v * 2), kept = [[0, 0], [0, 1], [1, 0], [1, 1]].map(([a, b]) => [far[0] + 1000 + a, far[1] + b, 3]);
  const got = again.map((c) => [c.x, c.y, c.passes, c.t].join()).sort();
  assert.deepEqual(got.filter((c) => fresh.includes(c)), fresh);
  assert.deepEqual(got.filter((c) => !fresh.includes(c)).map((c) => c.split(',').slice(0, 3).map(Number)), kept);
});

test('the home page counts everybody found so far, also after the search is deleted', async (t) => {
  const w = await world(t), boss = await w.person('Boss'), found = async () => (await w.client().ok('GET', '/api/config')).found;
  await boss.ok('POST', '/api/admin', { key: 'secret' });
  await boss.ok('POST', `${w.url}/listed`, { listed: false });
  await w.anna.ok('POST', `${w.url}/status`, { status: 'found' });
  assert.equal(await found(), 0, 'not before the operator approved the search');
  await boss.ok('POST', `${w.url}/listed`, { listed: true });
  assert.equal(await found(), 1);
  await w.anna.ok('POST', `${w.url}/status`, { status: 'active' });
  assert.equal(await found(), 0, 'reopened');
  await w.anna.ok('POST', `${w.url}/status`, { status: 'closed' });
  assert.equal(await found(), 0, 'closed without finding anybody');
  await w.anna.ok('POST', `${w.url}/status`, { status: 'found' });
  await boss.ok('DELETE', w.url);
  assert.equal(await found(), 1);
  await boss.ok('DELETE', w.url);
  assert.deepEqual(await boss.ok('GET', '/api/overview'), []);
  assert.equal(await found(), 1, 'gone for good, still counted once');
});

test('nobody can attach, and so delete, a picture somebody else uploaded', async (t) => {
  const w = await world(t), vol = await w.person('Vili'), other = await w.person('Olga');
  const { photo } = await vol.ok('POST', '/api/photos', JPG), clue = { type: 'clue', text: 'glove', photo, ...HOME };
  assert.equal((await other.call('POST', `${w.url}/pins`, clue)).status, 400);
  await vol.ok('POST', `${w.url}/pins`, clue);
  assert.equal((await other.call('POST', `${w.url}/messages`, { text: 'x', photo })).status, 400);
  assert.equal((await vol.call('GET', `/photos/${photo}`)).status, 200);
});

test('other details: any name and value, with a picture; the team decides who sees them, strangers never do', async (t) => {
  const w = await world(t), vol = await w.person('Vili'), stranger = w.client();
  const up = async () => (await w.anna.ok('POST', '/api/photos', JPG)).photo, car = await up(), key = await up();
  const facts = [{ label: 'Licence plate', value: 'ABC-123', photo: car, staff: false }, { label: 'Spare key', value: '', photo: key, staff: true }];
  const of = async (who) => (await who.ok('GET', w.url)).case.facts, has = async (f) => (await w.anna.call('GET', `/photos/${f}`)).status === 200;
  assert.deepEqual(await of(w.anna), []);
  const [joined, outside] = await Promise.all([vol, stranger].map((x) => x.stream(w.cid)));
  await w.anna.ok('PATCH', w.url, { facts });
  assert.deepEqual([(await joined.next('case')).facts, (await outside.next('case')).facts], [[facts[0]], []], 'live too');
  assert.deepEqual(await of(w.anna), facts);
  assert.deepEqual(await of(vol), [facts[0]]);
  const page = (await stranger.call('GET', `/s/${w.cid}`)).data, open = JSON.stringify([await stranger.ok('GET', w.url), await stranger.ok('GET', '/api/overview'), page]);
  for (const secret of ['ABC-123', 'Licence', car, key]) assert.ok(!open.includes(secret), secret);
  assert.ok(!JSON.stringify(await vol.ok('GET', w.url)).includes(key));

  await w.anna.ok('PATCH', w.url, { clothing: 'red coat' });
  assert.deepEqual(await of(w.anna), facts, 'an edit of something else leaves them alone');
  await w.anna.ok('PATCH', w.url, { facts: [facts[1], { label: 'Car', value: 'blue' }] });
  assert.deepEqual((await of(w.anna)).map((x) => x.label), ['Spare key', 'Car'], 'in the order that was given');
  assert.deepEqual([await has(car), await has(key)], [false, true], 'a picture goes with its detail');

  for (const bad of ['x', [null], [{ label: '', value: 'x' }], [{ label: 'x' }], [{ label: 'x'.repeat(101), value: 'x' }], [{ label: 'x', value: 'x'.repeat(2001) }], [{ label: 'x', photo: car }], Array(51).fill({ label: 'a', value: 'b' })]) {
    assert.equal((await w.anna.call('PATCH', w.url, { facts: bad })).status, 400, JSON.stringify(bad).slice(0, 60));
  }
  assert.equal((await vol.call('PATCH', w.url, { facts: [] })).status, 403);
  assert.equal((await of(w.anna)).length, 2);

  // Where the exact place is protected, these could give it away.
  await w.anna.ok('POST', `${w.url}/settings`, { place: 2 });
  assert.deepEqual(await of(vol), []);
  await w.anna.ok('POST', `${w.url}/status`, { status: 'found', backup: true });
  assert.equal((await of(w.anna)).length, 2);
  await w.anna.ok('PATCH', w.url, { facts: [] });
  assert.deepEqual([await of(w.anna), await has(key)], [[], false]);
});

test('something sent again after a lost answer is stored once', async (t) => {
  const w = await world(t), vol = await w.person('Vili'), other = await w.person('Olga'), once = 'a1b2c3d4e5f6a7b8';
  const pin = { type: 'danger', text: 'well', once, ...HOME };
  assert.equal((await vol.ok('POST', `${w.url}/pins`, pin)).id, (await vol.ok('POST', `${w.url}/pins`, pin)).id);
  await other.ok('POST', `${w.url}/pins`, pin);
  for (let i = 0; i < 2; i++) await vol.ok('POST', `${w.url}/messages`, { text: 'hi', once });
  const a = await vol.ok('POST', `${w.url}/sessions`, { mode: 'foot', once }), b = await vol.ok('POST', `${w.url}/sessions`, { mode: 'foot', once });
  assert.equal(a.id, b.id);
  const seen = await w.anna.ok('GET', w.url);
  assert.deepEqual([seen.pins.length, seen.messages.length], [2, 1]);
});

test('the track of another device marks the ground it covered, once', async (t) => {
  const w = await world(t), vol = await w.person('Vili'), day = 86400_000;
  const points = (from) => Array.from({ length: 30 }, (_, i) => ({ ...east(i * 7), t: from + i * 6000 })), body = { mode: 'dog', points: points(w.clock.t - 3 * day) };
  assert.equal((await vol.call('POST', `${w.url}/tracks`, body)).status, 403);
  assert.ok(Math.abs((await w.anna.ok('POST', `${w.url}/tracks`, body)).meters - 203) < 10);
  const cells = await w.anna.ok('GET', `${w.url}/cells`);
  assert.ok(cells.length > 0 && cells.every((c) => c[3] < w.clock.t - 2 * day));
  assert.deepEqual(await w.anna.ok('GET', `${w.url}/searchers`), [], 'nobody is walking there now');
  assert.equal((await w.anna.call('POST', `${w.url}/tracks`, body)).status, 409);
  assert.equal((await w.anna.call('POST', `${w.url}/tracks`, { ...body, points: points(w.clock.t - 90 * day) })).status, 400);
  assert.equal((await w.anna.call('POST', `${w.url}/tracks`, { ...body, points: [HOME, HOME] })).status, 400);
});

test('after the first picture only the movement is sent, and nobody gets more than they may see', async (t) => {
  const w = await world(t), vol = await w.person('Vili'), other = await w.person('Olga');
  await vol.ok('POST', '/api/me', { name: 'Vili', phone: '+36301112233' });
  const team = await w.anna.stream(w.cid), live = await other.stream(w.cid), stranger = await w.client().stream(w.cid), s = await w.start(vol);
  await vol.walk(s.id, HOME, 30);
  const [first] = await live.next('searchers');
  assert.equal((await team.next('searchers'))[0].phone, '+36301112233');
  assert.equal(first.phone ?? first.user_id ?? first.battery, undefined);
  await vol.walk(s.id, east(30), 30);
  const m = await live.next('moved');
  assert.equal(m.at[0], first.n);
  assert.ok(distance({ lat: (m.origin[0] + m.at[1]) / 1e5, lng: (m.origin[1] + m.at[2]) / 1e5 }, east(60)) < 8);
  await vol.ok('POST', `/api/sessions/${s.id}/stop`);
  assert.deepEqual((await live.next('moved')).gone, [first.n]);
  await assert.rejects(Promise.race([stranger.next('moved'), stranger.next('searchers'), new Promise((_, no) => { setTimeout(no, 300, new Error('nothing')); })]));
});

test('nothing personal is accepted before the terms, and new terms are asked again', async (t) => {
  const w = await world(t), c = w.client();
  assert.equal((await c.call('POST', '/api/me', { name: 'Vili', terms: null })).status, 428);
  assert.equal((await c.call('POST', '/api/register', { name: 'Vili', email: 'v@example.com', password: PASS, terms: 'old' })).status, 428);
  const vol = await w.person('Vili'), s = await w.start(vol);
  assert.equal(vol.me.terms, true);
  w.app.db.run('UPDATE users SET terms=? WHERE id=?', '2020-01-01', vol.me.id);
  assert.equal((await vol.ok('GET', '/api/me')).terms, false);
  assert.equal((await vol.call('POST', `${w.url}/messages`, { text: 'hi' })).status, 428);
  await vol.walk(s.id, HOME, 30); // a walk that is going on is not lost
  await vol.ok('POST', '/api/me/terms', { terms: TERMS });
  await vol.ok('POST', `${w.url}/messages`, { text: 'hi' });
});

test('people can download everything stored about them, and only about them', async (t) => {
  const w = await world(t), vol = await w.person('Vili'), s = await w.start(vol);
  await vol.walk(s.id, HOME, 30);
  await vol.ok('POST', `${w.url}/messages`, { text: 'from vili' });
  await w.anna.ok('POST', `${w.url}/messages`, { text: 'from anna' });
  const data = await vol.ok('GET', '/api/me/data');
  assert.ok(data.searches[0].points.length > 2 && data.messages[0].text === 'from vili' && data.profile.email === vol.email);
  assert.doesNotMatch(JSON.stringify(data), /from anna|pass|scrypt/);
  assert.equal((await w.client().call('GET', '/api/me/data')).status, 401);
});

test('a closed search does not stay forever', async (t) => {
  const w = await world(t);
  await w.anna.ok('POST', `${w.url}/status`, { status: 'found' });
  w.clock.t += 364 * 86400_000;
  await w.app.tidy();
  assert.equal(w.app.db.get('SELECT deleted_t FROM cases').deleted_t, null);
  w.clock.t += 2 * 86400_000;
  await w.app.tidy();
  assert.ok(w.app.db.get('SELECT deleted_t FROM cases').deleted_t);
  w.clock.t += 31 * 86400_000;
  await w.app.tidy();
  assert.equal(w.app.db.get('SELECT 1 AS n FROM cases'), undefined);
});

test('a report that was ruled out stays with the team, and only the team gets the number of the sender', async (t) => {
  const w = await world(t), eve = await w.person('Eve'), bob = await w.person('Bob');
  await eve.ok('POST', '/api/me', { name: 'Eve', phone: '+36 30 123 4567' });
  const { id } = await eve.ok('POST', `${w.url}/pins`, { type: 'sighting', text: 'at 5 Oak Street', ...HOME }), seen = async (c) => (await c.ok('GET', w.url)).pins.find((p) => p.id === id);
  await w.anna.ok('PATCH', `${w.url}/pins/${id}`, { status: 'rejected' });
  assert.equal(await seen(bob), undefined);
  assert.equal((await seen(eve)).status, 'rejected');
  assert.equal((await seen(w.anna)).phone, '+36 30 123 4567');
  await w.anna.ok('PATCH', `${w.url}/pins/${id}`, { status: 'verified' });
  assert.equal((await seen(bob)).phone, undefined);
  assert.equal((await seen(eve)).phone, undefined);
});
test('new terms do not hold up a call for help', async (t) => {
  const w = await world(t), eve = await w.person('Eve');
  w.app.db.run('UPDATE users SET terms=?', 'old');
  assert.equal((await eve.call('POST', `${w.url}/pins`, { type: 'clue', text: 'x', ...HOME })).status, 428);
  await eve.ok('POST', `${w.url}/pins`, { type: 'sos', ...HOME });
});
test('a link with something stuck to its end still opens', async (t) => {
  const w = await world(t), base = `http://127.0.0.1:${w.app.server.address().port}`;
  for (const end of ['/', '.', ')', '%29.']) {
    const r = await fetch(`${base}/s/${w.cid}${end}`);
    assert.equal(r.url, `${base}/s/${w.cid}`); assert.match(r.headers.get('content-type'), /html/);
  }
});
test('the site can live under a path of its own', async (t) => {
  const w = await world(t, { httpsUrl: 'https://example.org/search/' }), port = w.app.server.address().port;
  const page = (path, host) => new Promise((ok, no) => http.get({ port, path, headers: { host, 'x-forwarded-proto': 'https' } }, async (r) => ok(Buffer.concat(await r.toArray()).toString())).on('error', no));
  for (const at of ['/', '/join/x', `/s/${w.cid}`, '/terms', `/poster/${w.cid}`]) {
    assert.match(await page(at, 'example.org'), /<base href="\/search\/">/, at);
    assert.match(await page(at, 'localhost:8470'), /<base href="\/">/, at); // on the computer itself there is no proxy
  }
  assert.match(await page(`/s/${w.cid}`, 'example.org'), new RegExp(`og:url" content="https://example.org/search/s/${w.cid}"`));
  assert.match(await page(`/s/${w.cid}`, 'other.example'), new RegExp(`og:url" content="https://other.example/s/${w.cid}"`));
});
test('the big lists arrive unpacked for a client that does not accept gzip', async (t) => {
  const w = await world(t, { privacy: 'open' }), { id: sid } = await w.start(w.anna);
  await w.anna.walk(sid, HOME, 60);
  for (const list of ['cells', 'searchers']) {
    const get = (enc) => fetch(`http://127.0.0.1:${w.app.server.address().port}${w.url}/${list}`, { headers: { 'accept-encoding': enc } });
    const plain = await get('identity'), packed = await get('gzip');
    assert.equal(plain.headers.get('content-encoding'), null);
    assert.equal(packed.headers.get('content-encoding'), 'gzip');
    const rows = await plain.json();
    assert.deepEqual(rows, await packed.json());
    assert.ok(rows.length > 0);
  }
});

test('an operator invites another one by link, and can take the right back', async (t) => {
  const w = await world(t), boss = w.client(), eve = await w.person('Eve'), guest = w.client();
  await boss.ok('POST', '/api/me', { name: 'Boss' });
  await boss.ok('POST', '/api/admin', { key: 'secret' });
  await guest.ok('POST', '/api/me', { name: 'Guest' });
  // Being the admin of one search is not enough.
  for (const [method, url] of [['GET', '/api/operators'], ['POST', '/api/operators'], ['DELETE', `/api/operators/${eve.me.id}`]]) assert.equal((await w.anna.call(method, url)).status, 403);

  const { code } = await boss.ok('POST', '/api/operators');
  assert.equal((await guest.ok('GET', `/api/links/${code}`)).kind, 'operator');
  assert.equal((await guest.call('POST', `/api/links/${code}`)).status, 403); // no account, and the link is still good
  await eve.ok('POST', `/api/links/${code}`);
  assert.equal((await eve.ok('GET', '/api/me')).admin, true);
  assert.equal((await eve.ok('GET', w.url)).role, 'admin');
  assert.equal((await w.anna.call('POST', `/api/links/${code}`)).status, 404); // only once

  const old = (await boss.ok('POST', '/api/operators')).code;
  w.clock.t += 86400_001;
  assert.equal((await w.anna.call('POST', `/api/links/${old}`)).status, 404);

  // Removing somebody also cancels the invitations they made.
  const theirs = (await eve.ok('POST', '/api/operators')).code;
  await boss.ok('DELETE', `/api/operators/${eve.me.id}`);
  assert.equal((await eve.ok('GET', '/api/me')).admin, false);
  assert.equal((await eve.ok('GET', w.url)).role, null);
  assert.equal((await w.anna.call('POST', `/api/links/${theirs}`)).status, 404);
  assert.deepEqual((await boss.ok('GET', '/api/operators')).map((u) => u.name), ['Boss']);
});

// ---- notifications ----
async function pushWorld(t) {
  const sent = [], gone = new Set(), pusher = { info: { web: 'key' }, send: async (d, m) => { sent.push({ to: d.address.split('/').pop(), ...m }); return !gone.has(d.address.split('/').pop()); } };
  const w = await world(t, { pusher }), ecdh = createECDH('prime256v1');
  const sub = (c, name, lang = 'en') => c.ok('POST', '/api/me/push', { kind: 'web', lang, address: `https://fcm.googleapis.com/fcm/send/${name}`, p256dh: ecdh.generateKeys('base64url'), auth: randomBytes(16).toString('base64url') });
  // What was sent since the last look, as "who: text".
  const news = async () => { await new Promise((ok) => setTimeout(ok, 40)); return sent.splice(0).map((m) => `${m.to}: ${m.body}`).sort(); };
  const invite = async (c, role) => { const { code } = await w.anna.ok('POST', `${w.url}/invites`, { role }); await c.ok('POST', `/api/links/${code}`); };
  return { ...w, sub, news, invite, sent, gone };
}

test('a notification is encrypted for one browser, and only known push services are called', () => {
  const browser = createECDH('prime256v1'), pub = browser.generateKeys(), auth = randomBytes(16);
  const box = encrypt('árvíztűrő', pub.toString('base64url'), auth.toString('base64url'));
  const salt = box.subarray(0, 16), theirs = box.subarray(21, 86), data = box.subarray(86), h = (k, s, i, n) => Buffer.from(hkdfSync('sha256', k, s, i, n));
  const ikm = h(browser.computeSecret(theirs), auth, Buffer.concat([Buffer.from('WebPush: info\0'), pub, theirs]), 32);
  const d = createDecipheriv('aes-128-gcm', h(ikm, salt, 'Content-Encoding: aes128gcm\0', 16), h(ikm, salt, 'Content-Encoding: nonce\0', 12));
  d.setAuthTag(data.subarray(-16));
  const plain = Buffer.concat([d.update(data.subarray(0, -16)), d.final()]);
  assert.equal(plain.at(-1), 2);
  assert.equal(plain.subarray(0, -1).toString(), 'árvíztűrő');
  assert.ok(isPushService('https://web.push.apple.com/abc') && isPushService('https://updates.push.services.mozilla.com/wpush/v2/x'));
  for (const bad of ['http://fcm.googleapis.com/x', 'https://127.0.0.1/', 'https://fcm.googleapis.com.evil.com/', 'https://fcm.googleapis.com:8080/', 'https://evilpush.apple.com.x/', null]) assert.ok(!isPushService(bad), String(bad));
});

test('searchers only hear what concerns them, the team hears what it has to do', async (t) => {
  const w = await pushWorld(t), near = await w.person('Near'), far = await w.person('Far'), idle = await w.person('Idle'), stranger = await w.person('Stranger');
  for (const [c, n] of [[w.anna, 'anna'], [near, 'near'], [far, 'far'], [idle, 'idle'], [stranger, 'stranger']]) await w.sub(c, n);
  const a = await w.start(near), b = await w.start(far), i = await w.start(idle);
  await near.walk(a.id, HOME, 30); await far.walk(b.id, east(9000), 30); await idle.walk(i.id, HOME, 30);
  await idle.ok('POST', `/api/sessions/${i.id}/stop`);
  await w.news();

  await w.anna.ok('PATCH', w.url, { notice: 'We meet at 14:00' });
  assert.deepEqual(await w.news(), ['far: We meet at 14:00', 'idle: We meet at 14:00', 'near: We meet at 14:00'], 'everybody who helped, but not a stranger or the sender');
  await w.anna.ok('PATCH', w.url, { notice: 'We meet at 14:00' });
  assert.deepEqual(await w.news(), [], 'the same announcement is not repeated');

  const sos = await idle.ok('POST', `${w.url}/pins`, { type: 'sos', ...HOME });
  assert.deepEqual(await w.news(), ['anna: Call for help! Somebody needs you.', 'near: Call for help near you!']);
  const { id } = await near.ok('POST', `${w.url}/pins`, { type: 'sighting', text: 'secret place', ...HOME });
  assert.deepEqual(await w.news(), ['anna: New report to check: Sighting']);
  await w.anna.ok('PATCH', `${w.url}/pins/${id}`, { status: 'verified' });
  assert.deepEqual(await w.news(), ['near: The team confirmed your report. Thank you!']);

  const square = [HOME, east(200), { lat: HOME.lat + 0.002, lng: HOME.lng }].map((q) => [q.lat, q.lng]);
  await w.anna.ok('POST', `${w.url}/areas`, { name: 'Old mill', polygon: square });
  assert.deepEqual(await w.news(), ['near: New area to search: Old mill']);

  await near.ok('POST', `${w.url}/pins`, { type: 'found', ...HOME, text: 'by the river' });
  assert.deepEqual(await w.news(), ['anna: Somebody reports: found. Check it at once.'], 'the others do not learn it from the phone');
  await w.anna.ok('PATCH', `${w.url}/pins/${sos.id}`, { status: 'done' });
  await w.news();
  await w.anna.ok('POST', `${w.url}/status`, { status: 'closed' });
  assert.equal((await w.news()).length, 3);
});

test('relatives choose what they hear about; a find is never a surprise', async (t) => {
  const w = await pushWorld(t), mum = await w.person('Mum'), vol = await w.person('Vili'), mod = await w.person('Mod');
  await w.invite(mum, 'family'); await w.invite(mod, 'moderator');
  await w.sub(mum, 'mum', 'hu'); await w.sub(vol, 'vol');
  const on = async (c) => (await c.ok('GET', `${w.url}/follow`)).topics.filter((x) => x.on).map((x) => x.id), all = async (c) => (await c.ok('GET', `${w.url}/follow`)).topics.map((x) => x.id);
  assert.deepEqual(await on(mum), ['notice', 'mine']);
  assert.deepEqual(await all(mum), ['notice', 'mine', 'safety', 'tasks', 'end', 'chat', 'reports', 'progress']);
  assert.deepEqual([await on(vol), (await all(vol)).includes('reports')], [[], false], 'has not taken part yet');
  await w.anna.ok('POST', `${w.url}/pins`, { type: 'found', ...HOME, tell: true });
  assert.deepEqual(await w.news(), []);

  await mum.ok('POST', `${w.url}/follow`, { topics: ['notice', 'reports', 'chat', 'progress', 'team', 'nonsense'] });
  assert.deepEqual(await on(mum), ['notice', 'chat', 'reports', 'progress'], 'the team’s topics are not theirs');
  await w.anna.ok('POST', `${w.url}/pins`, { type: 'clue', text: 'a hat', ...HOME });
  await w.start(vol);
  await vol.ok('POST', `${w.url}/messages`, { text: 'hello' });
  await w.anna.ok('POST', `${w.url}/messages`, { text: 'for the team', staff: true });
  assert.deepEqual(await w.news(), ['mum: Vili: hello', 'mum: Új ellenőrzött bejelentés: Nyom, tárgy', 'mum: Valaki elindult keresni.'].sort());
  // Rights are checked every time: whoever loses the role stops hearing about it.
  const id = (await w.anna.ok('GET', w.url)).team.find((m) => m.role === 'family').user_id;
  await w.anna.ok('POST', `${w.url}/roles`, { user_id: id, role: 'blocked' });
  await vol.ok('POST', `${w.url}/messages`, { text: 'again' });
  assert.deepEqual(await w.news(), []);
});

test('notifications end with the device, and somebody can be told when a person goes missing nearby', async (t) => {
  const w = await pushWorld(t), boss = await w.person('Boss'), neighbour = await w.person('Neighbour'), away = await w.person('Away');
  await boss.ok('POST', '/api/admin', { key: 'secret' });
  for (const [c, n] of [[boss, 'boss'], [neighbour, 'neighbour'], [away, 'away']]) await w.sub(c, n);
  await neighbour.ok('POST', '/api/me/nearby', { lat: 47.7123, lng: 18.9321, km: 10 });
  await away.ok('POST', '/api/me/nearby', { lat: 46.1, lng: 20.1, km: 25 });
  assert.deepEqual((await neighbour.ok('GET', '/api/me/push')).nearby, { lat: 47.7, lng: 18.95, km: 10 }, 'only a rounded place is stored');
  const { id } = await w.anna.ok('POST', '/api/cases', { name: 'Nagy Pál', seen_at: w.clock.t, seen_lat: HOME.lat, seen_lng: HOME.lng });
  assert.deepEqual(await w.news(), ['boss: A new search is waiting for your approval.']);
  await boss.ok('POST', `/api/cases/${id}/listed`, { listed: true });
  assert.deepEqual(await w.news(), ['neighbour: Missing near you. Can you help search?']);

  await w.sub(neighbour, 'neighbour2');
  assert.equal((await neighbour.call('POST', '/api/me/push', { kind: 'web', address: 'https://example.com/x', p256dh: 'x', auth: 'x' })).status, 400);
  assert.equal((await neighbour.call('POST', '/api/me/push', { kind: 'ios', address: 'a'.repeat(64) })).status, 400, 'no key from Apple on this server');
  w.gone.add('neighbour2');
  const find = async () => { await boss.ok('POST', `/api/cases/${id}/listed`, { listed: false }); await boss.ok('POST', `/api/cases/${id}/listed`, { listed: true }); return w.news(); };
  assert.equal((await find()).length, 1, 'one address for each device');
  assert.deepEqual(await find(), [], 'a device that is gone is forgotten');
  await w.sub(neighbour, 'n3');
  await neighbour.ok('POST', '/api/logout');
  assert.deepEqual(await find(), []);
});

test('silence from somebody who went out is noticed once', async (t) => {
  const w = await pushWorld(t), vol = await w.person('Vili');
  await w.sub(w.anna, 'anna'); await w.sub(vol, 'vol');
  const s = await w.start(vol);
  await vol.walk(s.id, HOME, 30);
  await w.news();
  w.app.silent();
  assert.deepEqual(await w.news(), []);
  w.clock.t += 32 * 60_000;
  w.app.silent(); w.app.silent();
  assert.deepEqual(await w.news(), ['anna: No signal from Vili for half an hour. Are they all right?', 'vol: We have not heard from you for half an hour. If you are done, finish the search in the app.']);
  await w.start(await w.person('Olga')); // no position ever arrives from this one
  w.clock.t += 32 * 60_000;
  w.app.silent();
  assert.deepEqual(await w.news(), ['anna: No signal from 2 people for half an hour. Are they all right?'], 'one for all of them');
  const bell = async () => (await w.anna.ok('GET', '/api/me/notices')).notices.filter((n) => /No signal/.test(n.text)).map((n) => [n.text, n.about]);
  assert.deepEqual(await bell(), [['No signal from 2 people for half an hour. Are they all right?', { kind: 'walk' }]]);
  await vol.ok('POST', `/api/sessions/${s.id}/stop`, {});
  assert.match((await bell())[0][0], /from Olga/, 'the bell tells how it is now');
  for (const name of ['Pali', 'Rita']) { await w.start(await w.person(name)); w.clock.t += 60_000; }
  w.clock.t += 31 * 60_000; w.app.silent();
  assert.deepEqual(await w.news(), ['anna: No signal from 3 people for half an hour. Are they all right?']);
  await w.start(await w.person('Sara')); w.clock.t += 31 * 60_000; w.app.silent(); await w.news();
  await w.start(await w.person('Tibi')); w.clock.t += 60_000; w.app.silent();
  assert.deepEqual(await w.news(), []);
});

test('what the team has settled leaves the bell, and what is urgent comes first', async (t) => {
  const w = await pushWorld(t), vol = await w.person('Vili'), bell = async () => (await w.anna.ok('GET', '/api/me/notices')).notices.map((n) => n.text);
  const send = (type) => vol.ok('POST', `${w.url}/pins`, { type, ...HOME, text: type });
  await send('sos'); await send('clue');
  const [first, second] = await bell();
  assert.match(first, /Call for help/); assert.match(second, /New report to check/);
  const clue = (await w.anna.ok('GET', w.url)).pins.find((p) => p.type === 'clue');
  await w.anna.ok('PATCH', `${w.url}/pins/${clue.id}`, { status: 'rejected' });
  assert.ok(!(await bell()).some((x) => /New report to check/.test(x)));
});

test('a call for help is never refused for a formal reason, and nobody closes the search over it', async (t) => {
  const w = await world(t), vol = await w.person('Vili'), sos = (o) => vol.ok('POST', `${w.url}/pins`, { type: 'sos', ...HOME, ...o });
  await sos({ late: 9 * 86400_000, text: 'x'.repeat(4000), photo: 'gone.jpg' });
  const [pin] = (await w.anna.ok('GET', w.url)).pins;
  assert.equal(pin.text.length, 1500);
  assert.equal(pin.photo, null);
  assert.equal((await vol.call('POST', `${w.url}/pins`, { type: 'clue', ...HOME, text: 'glove', late: 9 * 86400_000 })).status, 400);
  const r = await w.anna.call('POST', `${w.url}/status`, { status: 'found' });
  assert.equal(r.status, 409);
  assert.equal(r.data.error, 'Somebody is still calling for help. Settle that first.');
  await w.anna.ok('PATCH', `${w.url}/pins/${pin.id}`, { status: 'done' });
  await w.anna.ok('POST', `${w.url}/status`, { status: 'found' });
});

test('a walk that went on elsewhere keeps what the first phone recorded before that', async (t) => {
  const w = await world(t), vol = await w.person('Vili'), s = await w.start(vol), points = [];
  for (let d = 0; d <= 60; d += 6) { points.push({ ...east(d), acc: 8, t: w.clock.t }); w.clock.t += 6000; }
  await w.start(vol); // on a tablet, while the first phone has no signal
  const late = { ...east(66), acc: 8, t: w.clock.t + 5000 };
  w.clock.t += 60_000;
  const send = (list) => vol.call('POST', `/api/sessions/${s.id}/points`, { now: w.clock.t, points: list });
  assert.ok((await send([...points, late])).data.meters >= 50);
  assert.ok((await w.anna.ok('GET', `${w.url}/cells`)).length > 0);
  const r = await send([late]);
  assert.deepEqual([r.status, r.data.error], [410, 'You started searching on another device']);
  await w.anna.ok('POST', `${w.url}/roles`, { user_id: vol.me.id, role: 'blocked' });
  assert.equal((await send(points)).data.error, 'You are banned from this search');
});

test('a banned person sees no names, and the link of the approved volunteers ends with them', async (t) => {
  const w = await world(t), vol = await w.person('Vili'), other = await w.person('Olga');
  const { code } = await w.anna.ok('POST', `${w.url}/invites`, { role: 'trusted' });
  for (const p of [vol, other]) await p.ok('POST', `/api/links/${code}`, {});
  await w.anna.ok('POST', `${w.url}/areas`, { name: 'North', polygon: [[47.7, 18.95], [47.701, 18.95], [47.701, 18.951]] });
  const [a] = (await other.ok('GET', w.url)).areas;
  await other.ok('PATCH', `${w.url}/areas/${a.id}`, { status: 'taken' });
  assert.equal((await vol.ok('GET', w.url)).areas[0].who, 'Olga');
  await w.anna.ok('POST', `${w.url}/roles`, { user_id: vol.me.id, role: 'blocked' });
  assert.equal((await vol.ok('GET', w.url)).areas[0].who, null);
  assert.equal((await w.client().call('GET', `/api/links/${code}`)).status, 404);
});

test('once closed, strangers do not get the contacts either', async (t) => {
  const w = await world(t);
  await w.anna.ok('POST', `${w.url}/resources`, { kind: 'phone', title: 'Mother', value: '+36 30 123 4567' });
  assert.equal((await w.client().ok('GET', `${w.url}/public`)).resources.length, 1);
  await w.anna.ok('POST', `${w.url}/status`, { status: 'closed' });
  assert.deepEqual((await w.client().ok('GET', `${w.url}/public`)).resources, []);
  assert.deepEqual((await w.client().ok('GET', w.url)).resources, []);
  assert.equal((await w.anna.ok('GET', w.url)).resources.length, 1);
});

test('rights are checked again when a slow request is complete', async (t) => {
  const w = await world(t), vol = await w.person('Vili');
  await w.anna.ok('POST', `${w.url}/roles`, { user_id: vol.me.id, role: 'admin' });
  const { status } = await new Promise((ok, no) => {
    const u = new URL(w.base + `${w.url}/roles`), body = JSON.stringify({ user_id: w.anna.me.id, role: null });
    const r = http.request({ host: u.hostname, port: u.port, path: u.pathname, method: 'POST', headers: { cookie: vol.cookie(), 'content-length': body.length } }, (res) => { res.resume(); ok({ status: res.statusCode }); });
    r.on('error', no);
    r.write(body.slice(0, 5));
    setTimeout(async () => { await w.anna.ok('POST', `${w.url}/roles`, { user_id: vol.me.id, role: null }); r.end(body.slice(5)); }, 100);
  });
  assert.equal(status, 403);
});

test('a sign-in link ends with the password it was made with', async (t) => {
  const w = await world(t), { code } = await w.anna.ok('POST', '/api/me/link', {});
  await w.anna.ok('POST', '/api/me/password', { old: PASS, password: 'another long one' });
  assert.equal((await w.client().call('POST', `/api/links/${code}`, {})).status, 404);
});

test('starting a search twice after a lost answer makes one search; an area must not cross itself', async (t) => {
  const w = await world(t), c = { name: 'Nagy Éva', seen_at: w.clock.t, seen_lat: HOME.lat, seen_lng: HOME.lng, once: 'abcdefghijklmnop' };
  assert.equal((await w.anna.ok('POST', '/api/cases', c)).id, (await w.anna.ok('POST', '/api/cases', c)).id);
  const area = (polygon) => w.anna.call('POST', `${w.url}/areas`, { name: 'North', polygon });
  assert.equal((await area([[47, 18], [48, 19], [48, 18], [47, 19]])).data.error, 'The lines cross each other. Draw it again.');
  assert.equal(crosses([[0, 0], [0, 2], [1, 1], [2, 2], [2, 0]]), false);
});

test('changing one setting leaves what another admin has just protected', async (t) => {
  const w = await world(t), all = { place: 2, health: 3, people: 3, ground: 2, reports: 2, chat: 2, review: true, hide_closed: true };
  await w.anna.ok('POST', `${w.url}/settings`, all);
  await w.anna.ok('POST', `${w.url}/settings`, { review: false });
  assert.deepEqual((await w.anna.ok('GET', w.url)).settings, { ...all, review: false });
  assert.equal((await w.client().ok('GET', w.url)).case.vague, true);
  assert.equal((await w.anna.call('POST', `${w.url}/settings`, { place: 9 })).status, 400);
});

test('settling a report does not publish it, unless the team had confirmed it', async (t) => {
  const w = await world(t), vol = await w.person('Vili'), other = await w.person('Olga');
  const seen = async () => (await other.ok('GET', w.url)).pins.map((p) => p.status), { id } = await vol.ok('POST', `${w.url}/pins`, { type: 'sighting', ...HOME, text: 'at the well' });
  const set = (status) => w.anna.ok('PATCH', `${w.url}/pins/${id}`, { status });
  for (const status of ['done', 'rejected', 'done']) { await set(status); assert.deepEqual(await seen(), []); }
  await set('verified'); assert.deepEqual(await seen(), ['verified']);
  await set('done'); assert.deepEqual(await seen(), ['done']);
  assert.equal('checked' in (await w.anna.ok('GET', w.url)).pins[0], false);
});

test('who is not available any more is not followed any more, and a ban frees what they took', async (t) => {
  const w = await world(t), vol = await w.person('Vili');
  await vol.ok('POST', `${w.url}/offers`, { text: 'on foot', phone: '+36 30 123 4567', ...HOME, ready: true });
  const mine = async () => (await w.anna.ok('GET', w.url)).offers[0], far = east(4000), here = () => vol.ok('POST', `${w.url}/here`, far);
  const about = (p) => Math.round(p.lng * 100) / 100; // whoever only waits is known roughly
  await here(); assert.equal((await mine()).lng, about(far));
  await vol.ok('POST', `${w.url}/available`, { on: false });
  assert.deepEqual([(await mine()).lng, (await mine()).at_t], [about(HOME), null]);
  await vol.ok('POST', `${w.url}/available`, { on: true }); await here();
  await w.anna.ok('POST', `${w.url}/tasks`, { text: 'Bring torches' });
  const [task] = (await vol.ok('GET', w.url)).tasks;
  await vol.ok('PATCH', `${w.url}/tasks/${task.id}`, { status: 'taken' });
  await w.anna.ok('POST', `${w.url}/roles`, { user_id: vol.me.id, role: 'blocked' });
  const all = await w.anna.ok('GET', w.url);
  assert.deepEqual([all.offers[0].at_t, all.offers[0].lng, all.tasks[0].status, all.tasks[0].who], [null, about(HOME), 'open', null]);
});

test('what one has to know about the missing person: the team sees why, searchers what to do', async (t) => {
  const w = await world(t), stranger = w.client();
  await w.anna.ok('PATCH', w.url, { traits: ['dementia', 'water', 'own:  likes   trams '] });
  assert.deepEqual((await w.anna.ok('GET', w.url)).case.traits, ['dementia', 'water', 'own:likes trams']);
  const seen = (await stranger.ok('GET', `${w.url}/public`)).case;
  assert.deepEqual(seen.traits, []);
  assert.ok(seen.tell.includes('They may not answer when called.') && seen.tell.some((x) => x.includes('water')));
  assert.ok(!/dementia|trams/i.test(JSON.stringify(seen)), 'the condition is nobody else’s business');
  for (const traits of [['armed'], ['nonsense'], 'dementia', ['own:']]) assert.equal((await w.anna.call('PATCH', w.url, { traits })).status, 400);
  await w.anna.ok('PATCH', w.url, { clothing: 'red coat' });
  assert.equal((await w.anna.ok('GET', w.url)).case.traits.length, 3, 'untouched by other changes');
});

test('somebody who may be dangerous: everybody is warned, nobody is sent out, and only the team knows why', async (t) => {
  const w = await world(t), vol = await w.person('Vera'), mod = await w.person('Mod');
  const before = await w.start(vol);
  await w.start(mod);
  await w.anna.ok('POST', `${w.url}/roles`, { user_id: mod.me.id, role: 'moderator' });
  const danger = { is: ['armed'], by: 'police' };
  assert.equal((await mod.call('PATCH', w.url, { danger })).status, 403, 'only an admin');
  await w.anna.ok('PATCH', w.url, { traits: ['dementia'], danger });
  const seen = (await vol.ok('GET', w.url)).case;
  assert.deepEqual([seen.danger, seen.hold, seen.risk, seen.tell], [true, true, undefined, []]);
  assert.ok(!/armed|weapon/i.test(JSON.stringify(seen)));
  assert.deepEqual((await mod.ok('GET', w.url)).case.risk, { is: ['armed'], by: 'police', out: false });
  assert.ok(/Go back\./.test(JSON.stringify(await vol.ok('GET', '/api/me/notices'))), 'who is out is called back');
  assert.equal((await vol.call('POST', `${w.url}/sessions`, { mode: 'foot' })).status, 409);
  await vol.ok('POST', `${w.url}/sessions`, { mode: 'foot', late: 60_000 });
  await vol.ok('POST', `/api/sessions/${before.id}/points`, { now: w.clock.t, points: [{ ...HOME, acc: 8, t: w.clock.t }] });
  assert.equal((await w.anna.call('POST', `${w.url}/needs`, { text: 'Go there', count: 1, ...HOME })).status, 409);
  await w.anna.ok('PATCH', w.url, { danger: { ...danger, out: true } });
  await w.start(vol);
  await w.anna.ok('PATCH', w.url, { danger: { is: [] } });
  assert.equal((await vol.ok('GET', w.url)).case.danger, undefined);
});
