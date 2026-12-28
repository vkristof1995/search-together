// How many people can one server follow? Starts a server of its own with an empty folder, sends searchers walking as the
// phones do, and tells how long a call for help and opening the search take meanwhile. Never point it at a live server.
//   node tools/load.mjs 1000            1000 searchers for 2 minutes
//   node tools/load.mjs 5000 --off      the same without the mechanism of server/load.mjs
//   --seconds=180  --cases=5  --viewers=50
import { fork } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';

if (process.argv[2] === 'server') {
  const { createApp } = await import('../server/app.mjs');
  const off = { every: (ms) => ms, going: (ms) => ms, news: (ms) => ms, refused: () => 0 };
  const app = await createApp({ dataDir: process.argv[3], adminKey: 'load', limits: false, weather: async () => null, ...(process.argv[4] === 'off' && { load: off }) });
  let before = performance.eventLoopUtilization();
  process.on('message', () => { const at = performance.eventLoopUtilization(); process.send({ busy: performance.eventLoopUtilization(at, before).utilization }); before = at; });
  app.server.listen(0, '127.0.0.1', () => process.send({ port: app.server.address().port }));
} else {
  const { TERMS } = await import('../server/app.mjs');
  const opt = (name, usual) => Number(process.argv.find((a) => a.startsWith(`--${name}=`))?.split('=')[1] ?? usual);
  const N = Number(process.argv[2] ?? 1000), seconds = opt('seconds', 120), cases = opt('cases', 1), viewers = opt('viewers', 50), off = process.argv.includes('--off');
  const dir = await mkdtemp(path.join(os.tmpdir(), 'st-load-'));
  const child = fork(import.meta.filename, ['server', dir, off ? 'off' : 'on'], { execArgv: ['--no-warnings'] });
  const tell = () => new Promise((ok) => child.once('message', ok));
  const { port } = await tell(), agent = new http.Agent({ keepAlive: true, maxSockets: 400 });
  const call = (method, url, cookie = '', body) => new Promise((ok, no) => {
    const req = http.request({ port, host: '127.0.0.1', agent, method, path: url, headers: { cookie } }, (res) => {
      let text = '';
      res.on('data', (d) => { text += d; });
      res.on('end', () => ok({ code: res.statusCode, wait: Number(res.headers['retry-after'] ?? 0) * 1000, cookie: res.headers['set-cookie']?.[0].split(';')[0], data: text ? JSON.parse(text) : null }));
    });
    req.on('error', no);
    req.end(body && JSON.stringify(body));
  });
  const must = async (...a) => { const r = await call(...a); if (r.code !== 200) throw new Error(`${a[0]} ${a[1]}: ${r.code} ${JSON.stringify(r.data)}`); return r; };
  const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
  const HOME = { lat: 47.7, lng: 18.95 }, spread = () => ({ lat: HOME.lat + (Math.random() - 0.5) / 10, lng: HOME.lng + (Math.random() - 0.5) / 10 });

  const boss = (await must('POST', '/api/register', '', { terms: TERMS, name: 'Load', email: 'load@example.com', password: 'only for this test' })).cookie, ids = [];
  for (let i = 0; i < cases; i++) ids.push((await must('POST', '/api/cases', boss, { name: `Load ${i}`, age: 70, seen_at: Date.now() - 3600_000, seen_lat: HOME.lat, seen_lng: HOME.lng })).data.id);
  const people = [];
  for (let i = 0; i < N; i += 50) {
    people.push(...await Promise.all(Array.from({ length: Math.min(50, N - i) }, async (_, k) => {
      const { cookie } = await must('POST', '/api/me', '', { terms: TERMS, anon: true });
      return { cookie, sid: (await must('POST', `/api/cases/${ids[(i + k) % cases]}/sessions`, cookie, { mode: 'foot' })).data.id, at: spread(), way: Math.random() * 7, queue: [], last: Date.now() };
    })));
  }
  for (let i = 0; i < viewers; i++) http.get({ port, host: '127.0.0.1', path: `/api/cases/${ids[i % cases]}/stream`, headers: { cookie: boss } }, (res) => res.resume()).on('error', () => {});

  const sent = { good: 0, refused: 0, points: 0, bad: 0, every: 0 }, took = { help: [], open: [] }, end = Date.now() + seconds * 1000;
  const walk = async (p) => {
    await sleep(Math.random() * 8000);
    while (Date.now() < end) {
      for (; p.last < Date.now() - 6000; p.last += 6000) { // a point every 6 seconds at walking pace
        p.way += Math.random() - 0.5;
        p.at = { lat: p.at.lat + Math.cos(p.way) * 6e-5, lng: p.at.lng + Math.sin(p.way) * 9e-5 };
        p.queue.push({ ...p.at, acc: 8, t: p.last });
      }
      const points = p.queue.slice(0, 400), r = await call('POST', `/api/sessions/${p.sid}/points`, p.cookie, { now: Date.now(), battery: 80, points }).catch(() => ({ code: 0 }));
      let pause = 8000;
      if (r.code === 200) { p.queue.splice(0, points.length); sent.good++; sent.points += points.length; sent.every = r.data.every; pause = Math.max(8000, r.data.every); }
      else if (r.code === 503) { sent.refused++; pause = r.wait; } else sent.bad++;
      await sleep(Math.min(pause, Math.max(0, end - Date.now())));
    }
  };
  const time = async (list, ...a) => { const t = performance.now(); await must(...a).catch(() => { sent.bad++; }); list.push(performance.now() - t); };
  const watch = async () => {
    // Everybody is told about a call for help, which is work in itself, so not too often.
    for (let i = 0; Date.now() < end; i++) {
      if (i % 15 === 0) await time(took.help, 'POST', `/api/cases/${ids[0]}/pins`, people[0].cookie, { type: 'sos', text: 'load', ...HOME });
      await time(took.open, 'GET', `/api/cases/${ids[0]}`, people[1 % N].cookie);
      await sleep(1000);
    }
  };
  const p = (list, q) => { const s = [...list].sort((a, b) => a - b); return Math.round(s[Math.min(s.length - 1, Math.floor(s.length * q))] ?? 0); };
  const report = setInterval(async () => {
    child.send('busy');
    const { busy } = await tell(), show = (l) => (l.length ? `${p(l, 0.5)} / ${p(l, 0.95)} ms` : '-');
    console.log(`${String(Math.round((Date.now() - end) / 1000 + seconds)).padStart(4)} s  busy ${String(Math.round(busy * 100)).padStart(3)}%  help ${show(took.help)}  open ${show(took.open)}  uploads ${sent.good} (${sent.points} points)  refused ${sent.refused}  failed ${sent.bad}  every ${Math.round(sent.every / 1000)} s`);
    Object.assign(sent, { good: 0, refused: 0, points: 0, bad: 0 }); took.help = []; took.open = [];
  }, 10_000);
  console.log(`${N} searchers, ${cases} search(es), ${viewers} viewers, mechanism ${off ? 'off' : 'on'}. help, open: middle / slowest 5%`);
  child.send('busy'); await tell();
  await Promise.all([watch(), ...people.map(walk)]);
  clearInterval(report);
  child.kill(); agent.destroy();
  await sleep(500);
  await rm(dir, { recursive: true, force: true, maxRetries: 5 });
  process.exit(0);
}
