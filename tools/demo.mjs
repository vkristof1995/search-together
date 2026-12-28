// Fills a running server with fictional sample searches, through the public HTTP API only.
//   npm run demo                   add samples to http://localhost:8470
//   npm run demo -- --walk 120     ...and keep simulated searchers walking for 120 seconds
//   npm run demo -- --remove       delete every sample search
//   options: --base <url> --key <admin key> --lang hu|en
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';

const HERE = import.meta.dirname;
const M_LAT = 1 / 111_195;
const move = (p, dx, dy) => ({ lat: p.lat + dy * M_LAT, lng: p.lng + (dx * M_LAT) / Math.cos((p.lat * Math.PI) / 180) });

export class Client {
  constructor(base) { this.base = base; this.cookie = ''; }
  async call(method, url, body) {
    const r = await fetch(this.base + url, { method, headers: { cookie: this.cookie }, body: Buffer.isBuffer(body) ? body : body && JSON.stringify(body) });
    const set = r.headers.get('set-cookie');
    if (set) this.cookie = set.split(';')[0];
    const data = await r.json();
    if (!r.ok) throw new Error(`${method} ${url}: ${r.status} ${data.error}`);
    return data;
  }
  static async person(base, name) {
    const c = new Client(base);
    c.me = await c.call('POST', '/api/me', { ...(name ? { name } : { anon: true }), terms: (await c.call('GET', '/api/config')).terms });
    return c;
  }
}

// A winding walk: legs across the slope, like people really comb a wood.
export function* walk(from, heading, seed) {
  let p = from, h = heading, i = 0, r = seed;
  const rnd = () => { r = (r * 16807) % 2147483647; return r / 2147483647; };
  while (true) {
    h += (rnd() - 0.5) * 0.5;
    if (++i % 60 === 0) h += Math.PI * (0.45 + rnd() * 0.25) * (i % 120 ? 1 : -1);
    p = move(p, Math.cos(h) * 7, Math.sin(h) * 7);
    yield p;
  }
}

async function pastWalk(c, cid, mode, from, heading, seed, hoursAgo, steps) {
  const late = hoursAgo * 3600_000, s = await c.call('POST', `/api/cases/${cid}/sessions`, { mode, late });
  const w = walk(from, heading, seed), t0 = Date.now() - late;
  for (let k = 0; k < steps; k += 400) {
    const points = Array.from({ length: Math.min(400, steps - k) }, (_, i) => ({ ...w.next().value, acc: 7, t: t0 + (k + i) * 6000 }));
    await c.call('POST', `/api/sessions/${s.id}/points`, { now: Date.now(), points });
  }
  await c.call('POST', `/api/sessions/${s.id}/stop`);
}

const photo = (c, file) => c.call('POST', '/api/photos', readFileSync(path.join(HERE, 'demo', file)));
const box = (p, w, h) => [move(p, 0, 0), move(p, w, 0), move(p, w, h), move(p, 0, h)].map((q) => [q.lat, q.lng]);

export async function seed(base, adminKey, lang = 'hu') {
  const T = JSON.parse(readFileSync(path.join(HERE, 'demo', `${lang}.json`), 'utf8'));
  const admin = await Client.person(base, T.people[0]);
  await admin.call('POST', '/api/admin', { key: adminKey });
  const people = [];
  for (const name of T.people.slice(1)) people.push(await Client.person(base, name));
  const [a, b, c, d, e] = people;
  const HOURS = [26, 9, 52], AT = [{ lat: 47.6937, lng: 18.9128 }, { lat: 47.5052, lng: 18.9563 }, { lat: 47.2147, lng: 18.6055 }];
  const ids = [];
  for (const [i, text] of T.cases.entries()) {
    const { photo: file } = await photo(admin, `${i + 1}.jpg`);
    const { id } = await admin.call('POST', '/api/cases', { ...text, photo: file, demo: true, seen_at: Date.now() - HOURS[i] * 3600_000, seen_lat: AT[i].lat, seen_lng: AT[i].lng });
    await admin.call('POST', `/api/cases/${id}/settings`, { chat: 1 });
    ids.push(id);
  }
  const [cid] = ids, url = `/api/cases/${cid}`, home = AT[0];

  for (const c of [a, b]) await c.call('POST', '/api/register', { name: c.me.name, email: `demo-${randomBytes(5).toString('hex')}@example.com`, password: randomBytes(12).toString('hex') });
  const { code } = await admin.call('POST', `${url}/invites`, { role: 'moderator' });
  await a.call('POST', `/api/links/${code}`);
  await admin.call('PATCH', url, { notice: T.notice });
  for (const r of T.resources) await admin.call('POST', `${url}/resources`, r);
  const walks = [[a, 'foot', 40, 30, 0.6, 22], [b, 'foot', -60, 40, 2.4, 21], [c, 'dog', 20, -80, 4.9, 19], [d, 'foot', 250, 160, 0.2, 7], [e, 'foot', -40, 260, 1.5, 5], [b, 'foot', 60, 20, 0.9, 4], [a, 'foot', -280, -60, 3.4, 3]];
  for (const [i, [who, mode, x, y, h, ago]] of walks.entries()) await pastWalk(who, cid, mode, move(home, x, y), h, 77 + i * 131, ago, 420 + (i % 3) * 150);
  await pastWalk(d, ids[1], 'foot', AT[1], 1, 991, 5, 500);
  await pastWalk(e, ids[2], 'foot', AT[2], 2, 313, 30, 500);

  const areas = [[60, 40, 420, 330], [-460, 60, 400, 300], [-380, -420, 470, 330], [180, -380, 420, 330]];
  for (const [i, name] of T.areas.entries()) await admin.call('POST', `${url}/areas`, { name, polygon: box(move(home, areas[i][0], areas[i][1]), areas[i][2], areas[i][3]) });
  for (const text of T.tasks) await admin.call('POST', `${url}/tasks`, { text });
  const view = await b.call('GET', url);
  await b.call('PATCH', `${url}/areas/${view.areas[1].id}`, { status: 'taken' });
  await a.call('PATCH', `${url}/areas/${view.areas[0].id}`, { status: 'taken' });
  await a.call('PATCH', `${url}/areas/${view.areas[0].id}`, { status: 'done' });
  await c.call('PATCH', `${url}/tasks/${view.tasks[0].id}`, { status: 'taken' });

  const spots = [[-130, 340], [310, 90], [-420, -160], [120, -260], [-200, 80]];
  for (const [i, p] of T.pins.entries()) {
    const body = { type: p.type, text: p.text, ...move(home, ...spots[i]), late: p.hours * 3600_000 };
    if (p.photo) body.photo = (await photo(people[i % 5], p.photo)).photo;
    const { id } = await people[i % 5].call('POST', `${url}/pins`, body);
    if (p.status) await admin.call('PATCH', `${url}/pins/${id}`, { status: p.status });
  }
  const far = [[900, 700], [-2600, 1500], [3400, -2100], [-900, -1700], [5200, 3100], [1500, -3600], [-4800, -900]];
  for (const [i, o] of T.offers.entries()) {
    const c = i < 5 ? people[i] : await Client.person(base, o.name);
    await c.call('POST', `${url}/offers`, { text: o.text, phone: `+36 1 555 02${10 + i}`, ...move(home, ...far[i]), late: (i + 1) * 40 * 60_000, ready: i < 4 });
  }
  const { offers } = await admin.call('GET', url);
  await admin.call('PATCH', `${url}/offers/${offers.at(-1).id}`, { status: 'contacted' });
  // Four of them may be sent somewhere: one is on the way, one was asked just now.
  const sent = async (i, spot) => { const { id } = await admin.call('POST', `${url}/orders`, { offer: offers.find((o) => o.text === T.offers[i].text).id, text: view.areas.at(-1).name, ...move(home, ...spot) }); return id; };
  await people[1].call('PATCH', `${url}/orders/${await sent(1, [600, 420])}`, { status: 'accepted' });
  await sent(2, [250, -700]);
  const strip = (x, y, w, h) => box(move(home, x, y), w, h);
  await admin.call('POST', `${url}/grounds`, { polygon: strip(-980, -260, 420, 380), people: 14, note: T.grounds[0], late: 6 * 3600_000 });
  await people[1].call('POST', `${url}/grounds`, { polygon: strip(-300, -980, 460, 340), people: 5, note: T.grounds[1], late: 2 * 3600_000 });
  for (const [i, m] of T.messages.entries()) {
    await [admin, ...people][m.who].call('POST', `${url}/messages`, { text: m.text, staff: !!m.staff, late: (T.messages.length - i) * 7 * 60_000 });
  }
  return { admin, people, ids, home };
}

// Starts live searchers; returns step(), which moves each of them ~7 m, and stop().
export async function liveWalkers(people, cid, home) {
  const modes = ['foot', 'foot', 'dog', 'foot', 'foot', 'bike'], list = [];
  for (const [i, c] of people.entries()) {
    const s = await c.call('POST', `/api/cases/${cid}/sessions`, { mode: modes[i % 6], late: 40 * 60_000 });
    list.push({ c, s, w: walk(move(home, Math.cos(i * 1.3) * (180 + i * 45), Math.sin(i * 1.3) * (160 + i * 40)), i * 1.1, 4242 + i * 97), t: Date.now() - 40 * 60_000 });
  }
  const send = (n) => Promise.all(list.map((o) => {
    const points = Array.from({ length: n }, () => ({ ...o.w.next().value, acc: 6, t: (o.t += 5000) }));
    return o.c.call('POST', `/api/sessions/${o.s.id}/points`, { now: Math.max(Date.now(), o.t), battery: 64, points });
  }));
  await send(400);
  for (const o of list) o.t = Date.now() - 5000;
  await send(1);
  return { step: () => { for (const o of list) o.t = Math.max(o.t, Date.now() - 5000); return send(1); }, stop: () => Promise.all(list.map((o) => o.c.call('POST', `/api/sessions/${o.s.id}/stop`))) };
}

if (process.argv[1] === import.meta.filename) {
  const opt = (name, def) => { const i = process.argv.indexOf(`--${name}`); return i < 0 ? def : process.argv[i + 1] ?? true; };
  const base = opt('base', 'http://localhost:8470');
  const key = opt('key', null) ?? readFileSync(path.join(HERE, '../data/admin-key.txt'), 'utf8').trim();
  if (process.argv.includes('--remove')) {
    const admin = await Client.person(base, 'demo');
    await admin.call('POST', '/api/admin', { key });
    for (const c of await admin.call('GET', '/api/overview')) if (c.demo) { for (let i = c.deleted_t ? 1 : 0; i < 2; i++) await admin.call('DELETE', `/api/cases/${c.id}`); // the second time is for good
      console.log('removed', c.name); }
  } else {
    const { people, ids, home } = await seed(base, key, opt('lang', 'hu'));
    console.log(`${base}/s/${ids[0]}`);
    const secs = Number(opt('walk', 0));
    if (secs) {
      const live = await liveWalkers(people, ids[0], home);
      for (let i = 0; i < secs / 5; i++) { await new Promise((ok) => setTimeout(ok, 5000)); await live.step(); }
      await live.stop();
    }
  }
}
