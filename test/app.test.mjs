import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../server/app.mjs';
import { cellCenter, distance, polygonCoverage, searchedCells, toCell } from '../public/geo.js';

const HOME = { lat: 47.7, lng: 18.95 };
const east = (m, from = HOME) => ({ lat: from.lat, lng: from.lng + m / 74900 });
const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(40)]);

async function world(t) {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'search-together-'));
  const clock = { t: Date.UTC(2026, 5, 1, 10) };
  const app = await createApp({ dataDir, adminKey: 'secret', now: () => clock.t, limits: false, weather: async () => null });
  await new Promise((ok) => app.server.listen(0, '127.0.0.1', ok));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const ctl = new AbortController();
  t.after(async () => { ctl.abort(); await app.close(); await rm(dataDir, { recursive: true, force: true }); });

  const client = () => {
    let cookie = '';
    const call = async (method, url, body, headers = {}) => {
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
    const walk = async (sid, from, meters, { speed = 1.2, acc = 8 } = {}) => {
      const points = [];
      for (let d = 0; d <= meters; d += speed * 6) { points.push({ ...east(d, from), acc, t: clock.t }); clock.t += 6000; }
      return ok('POST', `/api/sessions/${sid}/points`, { now: clock.t, points });
    };
    return { call, ok, walk, stream: (cid) => listen(`${base}/api/cases/${cid}/stream`, cookie, ctl.signal) };
  };
  const person = async (name) => { const c = client(); c.me = await c.ok('POST', '/api/me', { name }); return c; };
  const anna = await person('Anna');
  const { id: cid } = await anna.ok('POST', '/api/cases', { name: 'Kiss Béla', age: 74, seen_at: clock.t - 3600_000, seen_lat: HOME.lat, seen_lng: HOME.lng });
  const url = `/api/cases/${cid}`;
  return { clock, client, person, anna, cid, url, start: (c, mode = 'foot') => c.ok('POST', `${url}/sessions`, { mode }) };
}

async function listen(url, cookie, signal) {
  const r = await fetch(url, { headers: { cookie }, signal });
  const events = [], waiting = new Set();
  (async () => {
    let buf = '';
    for await (const d of r.body.pipeThrough(new TextDecoderStream())) {
      buf += d;
      for (let i = buf.indexOf('\n\n'); i >= 0; i = buf.indexOf('\n\n')) {
        const [, event, data] = /^event: (.*)\ndata: (.*)$/s.exec(buf.slice(0, i));
        buf = buf.slice(i + 2);
        events.push({ event, data: JSON.parse(data) });
        for (const w of waiting) w();
      }
    }
  })().catch(() => {});
  return {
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
  assert.ok(!has({ ...HOME, lat: HOME.lat + 0.001 }), '110 m away');
  const strip = (d) => [[HOME.lat - d, HOME.lng], [HOME.lat - d, east(300).lng], [HOME.lat + d, east(300).lng], [HOME.lat + d, HOME.lng]];
  const covered = (p) => polygonCoverage(p, (x, y) => set.has(`${x},${y}`));
  assert.ok(covered(strip(0.0001)) > 0.9);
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

test('resent points are not counted twice, and a wrong phone clock loses nothing', async (t) => {
  const w = await world(t), s = await w.start(w.anna), off = 7 * 3600_000;
  const points = [0, 6, 12, 18].map((k) => ({ ...east(k * 1.2), acc: 5, t: w.clock.t + off + k * 1000 }));
  w.clock.t += 20_000;
  const send = () => w.anna.ok('POST', `/api/sessions/${s.id}/points`, { now: w.clock.t + off, points });
  const first = await send();
  assert.ok(first.meters > 15);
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
  assert.ok(Math.abs(r.meters - 35) < 3);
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
  assert.ok((await live.next('cells')).length > 0);
  const [a] = await live.next('searchers');
  assert.equal(a.live, true);
  assert.equal(a.phone, undefined);
  assert.deepEqual((await w.client().ok('GET', w.url)).searchers, [], 'visitors who have not joined do not see where people are');
  const one = async () => (await guest.ok('GET', w.url)).searchers[0];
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
  assert.equal(seen.searchers[0].avatar, avatar);
  const { user_id } = seen.searchers[0];

  await vol.ok('POST', '/api/me', { name: 'Secret Will', avatar, anon: true });
  await w.anna.ok('POST', `${w.url}/roles`, { user_id, role: 'moderator' });
  const after = JSON.stringify([await w.anna.ok('GET', w.url), await w.anna.ok('GET', `${w.url}/log`)]);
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
  assert.equal((await mod.call('POST', `${w.url}/invites`, { role: 'moderator' })).status, 403);
  assert.equal((await mod.call('POST', `${w.url}/status`, { status: 'found' })).status, 403);

  const seen = async (c) => (await c.ok('GET', w.url)).resources.map((r) => r.title);
  assert.deepEqual(await seen(vol), ['Facebook group']);
  assert.deepEqual(await seen(mod), ['Facebook group', 'Detective']);
  assert.equal((await mod.call('POST', `${w.url}/resources`, { kind: 'link', title: 'x', value: 'javascript:alert(1)' })).status, 400);
  assert.equal((await mod.call('POST', `${w.url}/roles`, { user_id: w.anna.me.id, role: null })).status, 403);
  assert.equal((await mod.call('POST', `${w.url}/roles`, { user_id: vol.me.id, role: 'admin' })).status, 403);
  assert.equal((await w.anna.call('POST', `${w.url}/roles`, { user_id: w.anna.me.id, role: null })).status, 400, 'the last admin cannot leave');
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

test('"found": everyone is alerted, but only the team and the author see the place', async (t) => {
  const w = await world(t), vol = await w.person('Vili'), other = await w.person('Olga'), live = await other.stream(w.cid);
  await vol.ok('POST', `${w.url}/pins`, { type: 'found', text: 'By the creek', ...HOME });
  assert.equal((await live.next('alert')).type, 'found');
  const pin = async (c) => (await c.ok('GET', w.url)).pins[0];
  assert.equal((await pin(other)).lat, undefined);
  assert.equal((await pin(other)).text, undefined);
  assert.equal((await pin(vol)).lat, HOME.lat);
  assert.equal((await pin(w.anna)).lat, HOME.lat);
  assert.equal((await w.anna.ok('GET', w.url)).case.status, 'active', 'a report alone does not close the search');
});

test('closing a search stops tracking and deletes personal tracks', async (t) => {
  const w = await world(t), s = await w.start(w.anna);
  await w.anna.walk(s.id, HOME, 60);
  assert.match(await w.anna.ok('GET', `${w.url}/gpx`), /<trkpt/);
  await w.anna.ok('POST', `${w.url}/status`, { status: 'found' });
  assert.equal((await w.anna.call('POST', `/api/sessions/${s.id}/points`, { now: w.clock.t, points: [] })).status, 410);
  assert.doesNotMatch(await w.anna.ok('GET', `${w.url}/gpx`), /<trkpt/);
  assert.deepEqual((await w.anna.ok('GET', w.url)).searchers, []);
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
  assert.equal((await other.ok('GET', w.url)).searchers[0].phone, undefined);
  assert.equal((await w.anna.ok('GET', w.url)).searchers[0].phone, '+36301112233');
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
  const all = async (c) => JSON.stringify([await c.ok('GET', w.url), await c.ok('GET', `${w.url}/cells`), await c.ok('GET', `${w.url}/public`), (await c.call('GET', `/s/${w.cid}`)).data]);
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
