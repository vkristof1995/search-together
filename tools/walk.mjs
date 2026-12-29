// Plays through the main paths in the real app and looks on the server whether everything arrived.
//   node tools/walk.mjs android [--serial emulator-5554]     the check build must be installed (./gradlew :app:assembleCheck)
//   node tools/walk.mjs ios --device <udid> --app <SearchTogether.app>     a simulator; the app in it is replaced
// It starts a throwaway server with sample data on port 8480 (8481 for Android, so that both can run at once), and clears the app's own data on Android. Never use a phone somebody needs.
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { createApp } from '../server/app.mjs';
import { liveWalkers, seed } from './demo.mjs';

const run = promisify(execFile), sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
const opt = (name, or) => (process.argv.includes(`--${name}`) ? process.argv[process.argv.indexOf(`--${name}`) + 1] : or);
const kind = process.argv[2], port = kind === 'android' ? 8481 : 8480, root = path.join(import.meta.dirname, '..');
if (!['android', 'ios'].includes(kind)) { console.error('Usage: node tools/walk.mjs android|ios'); process.exit(2); }
const shots = path.join(root, 'shots', `walk-${opt('name', kind)}`);
mkdirSync(shots, { recursive: true });

/** Android: what is on the screen is read with uiautomator, and tapped with adb. */
async function android() {
  const serial = opt('serial'), adb = async (...a) => (await run('adb', [...(serial ? ['-s', serial] : []), ...a], { maxBuffer: 1e8 })).stdout;
  const app = 'org.searchtogether.app', plain = (s) => s.replace(/&#10;/g, '\n').replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
  const screen = async () => {
    await adb('shell', 'uiautomator', 'dump', '/sdcard/walk.xml').catch(() => {});
    const list = [];
    for (const [node] of (await adb('exec-out', 'cat', '/sdcard/walk.xml')).matchAll(/<node [^>]*>/g)) {
      const at = (n) => plain(node.match(new RegExp(` ${n}="([^"]*)"`))?.[1] ?? '');
      const [x, y, r, b] = at('bounds').match(/\d+/g).map(Number);
      list.push({ texts: [at('text'), at('content-desc'), at('hint')].filter(Boolean), field: at('class').endsWith('EditText'), x: (x + r) / 2, y: (y + b) / 2, area: (r - x) * (b - y), box: [x, y, r, b] });
    }
    return list;
  };
  const is = (n, text) => n.area > 0 && n.texts.some((t) => t === text || t.startsWith(`${text},`));
  const find = async (text, wait = 10, field = false) => {
    for (const end = Date.now() + wait * 1000; ;) {
      const all = await screen(); let hit = all.find((n) => is(n, text) && (!field || n.field));
      // the name of a field is its own element, inside the field or just above it
      if (!hit && field) { const name = all.find((n) => is(n, text)); hit = name && all.find((n) => n.field && name.x >= n.box[0] && name.x <= n.box[2] && name.y >= n.box[1] - 60 && name.y <= n.box[3]); }
      if (hit) return hit;
      if (Date.now() > end) throw new Error(`not there: ${text}`);
    }
  };
  const tap = (n) => adb('shell', 'input', 'tap', `${Math.round(n.x)}`, `${Math.round(n.y)}`);
  await adb('reverse', 'tcp:8480', `tcp:${port}`);
  await adb('shell', 'pm', 'clear', app);
  for (const p of ['ACCESS_FINE_LOCATION', 'ACCESS_COARSE_LOCATION', 'POST_NOTIFICATIONS']) await adb('shell', 'pm', 'grant', app, `android.permission.${p}`).catch(() => {});
  await adb('shell', 'cmd', 'locale', 'set-app-locales', app, '--locales', 'en');
  await adb('logcat', '-c');
  return {
    start: () => adb('shell', 'am', 'start', '-n', `${app}/app.MainActivity`),
    tap: async (t, wait) => { await find(t, wait); await sleep(300); const all = (await screen()).filter((n) => is(n, t)); return tap(all.at(-1) ?? await find(t, 1)); }, // the last one: a page can have the name of its button as its title
    see: (t, wait) => find(t, wait),
    is: async (t) => (await screen()).some((n) => is(n, t)),
    gone: async (t, wait = 10) => { for (const end = Date.now() + wait * 1000; (await screen()).some((n) => is(n, t));) if (Date.now() > end) throw new Error(`still there: ${t}`); },
    type: async (into, text) => { await tap(await find(into, 10, true)); await sleep(500); await adb('shell', 'input', 'text', text.replace(/ /g, '%s')); await sleep(500);
      if ((await adb('shell', 'dumpsys', 'input_method')).includes('mInputShown=true')) await adb('shell', 'input', 'keyevent', '4'); }, // the keyboard goes, the page stays
    link: (url) => adb('shell', 'am', 'start', '-a', 'android.intent.action.VIEW', '-d', url),
    down: async () => { const [w, h] = (await adb('shell', 'wm', 'size')).match(/(\d+)x(\d+)\s*$/).slice(1).map(Number); await adb('shell', 'input', 'swipe', `${w / 4}`, `${h * 0.75}`, `${w / 4}`, `${h * 0.35}`, '400'); },
    close: () => adb('shell', 'input', 'keyevent', '4'),
    quiet: async () => { await tap(await find('Allow', 8)); }, // the question of the system about the background
    home: () => adb('shell', 'input', 'keyevent', '3'),
    front: () => adb('shell', 'am', 'start', '-n', `${app}/app.MainActivity`),
    place: (at) => adb('emu', 'geo', 'fix', `${at.lng}`, `${at.lat}`),
    shot: (file) => run('sh', ['-c', 'adb "$@" exec-out screencap -p > "$OUT"', 'sh', ...(serial ? ['-s', serial] : [])], { env: { ...process.env, OUT: file } }),
    screen: async () => (await screen()).flatMap((n) => n.texts).join(' | '),
    alive: async () => { const log = await adb('logcat', '-d', '-b', 'crash'); if (log.includes(app)) throw new Error(`crash:\n${log.slice(-3000)}`); },
    end: () => {},
  };
}

/** iPhone and iPad: a UI test (ios/Walk) asks here for each step. */
async function ios() {
  const device = opt('device'), app = 'org.searchtogether.app';
  if (!device) throw new Error('--device <udid> is missing');
  let give, told;
  const next = http.createServer(async (req, res) => { let b = ''; for await (const c of req) b += c; told?.(JSON.parse(b || '{}')); give = (step) => { res.end(JSON.stringify(step)); }; ready?.(); });
  let ready; const first = new Promise((ok) => { ready = ok; });
  await new Promise((ok) => next.listen(0, '127.0.0.1', ok));
  const built = opt('app'); // with a new copy of the app nobody is signed in
  if (built) { await run('xcrun', ['simctl', 'uninstall', device, app]).catch(() => {}); await run('xcrun', ['simctl', 'install', device, built]); }
  await run('xcrun', ['simctl', 'privacy', device, 'grant', 'location-always', app]);
  const test = spawn('xcodebuild', ['-project', 'SearchTogether.xcodeproj', '-scheme', 'Walk', '-destination', `id=${device}`, '-derivedDataPath', opt('build', path.join(root, 'ios/build/walk')), 'ARCHS=arm64', 'test'],
    { cwd: path.join(root, 'ios'), env: { ...process.env, TEST_RUNNER_WALK: `http://127.0.0.1:${next.address().port}` } });
  let log = ''; for (const s of [test.stdout, test.stderr]) s.on('data', (d) => { log = (log + d).slice(-6000); });
  const over = new Promise((_, no) => test.on('exit', (code) => no(new Error(`the UI test ended (${code})\n${log.split('\n').filter((l) => /error|failed|crash/i.test(l)).slice(-8).join('\n')}`)))); over.catch(() => {});
  await Promise.race([first, over]);
  const step = async (s) => {
    const answer = new Promise((ok) => { told = ok; }); give(s);
    const a = await Promise.race([answer, over]); if (a.error) throw new Error(a.error); return a.ok;
  };
  return {
    start: () => step({ do: 'start' }), tap: (text, wait) => step({ do: 'tap', text, wait }), see: (text, wait) => step({ do: 'see', text, wait }), gone: (text, wait) => step({ do: 'gone', text, wait }),
    is: async (text) => await step({ do: 'is', text }) === 'yes', type: (into, text) => step({ do: 'type', into, text }), link: (text) => step({ do: 'link', text }),
    point: (x, y) => step({ do: 'point', text: `${x},${y}` }), down: () => step({ do: 'down' }), close: () => step({ do: 'close' }), home: () => step({ do: 'home' }), front: () => step({ do: 'front' }), shot: (text) => step({ do: 'shot', text }),
    place: (at) => run('xcrun', ['simctl', 'location', device, 'set', `${at.lat},${at.lng}`]),
    screen: async () => [...(await step({ do: 'screen' })).matchAll(/(\w+), 0x[^\n]*?(?:label|placeholderValue): '([^']*)'/g)].filter((m) => !['Key', 'Image', 'Other', 'Toolbar', 'Application', 'Keyboard'].includes(m[1])).map((m) => `${m[1]}:${m[2]}`).join(' | '),
    alive: () => {}, // every step looks at that
    end: () => { give?.({ do: 'end' }); test.removeAllListeners('exit'); next.close(); },
  };
}

const dataDir = mkdtempSync(path.join(os.tmpdir(), 'search-walk-'));
const app = await createApp({ dataDir, adminKey: 'walk', lang: 'en' });
await new Promise((ok, no) => { app.server.once('error', no); app.server.listen(port, '127.0.0.1', ok); });
const base = `http://127.0.0.1:${port}`, { admin, people, ids, home } = await seed(base, 'walk', 'en');
await liveWalkers(people, ids[0], home);
const cid = ids[0], state = () => admin.call('GET', `/api/cases/${cid}`);
const until = async (what, fn, wait = 20) => { for (const end = Date.now() + wait * 1000; ;) { const v = await fn(); if (v) return v; if (Date.now() > end) throw new Error(`the server did not get it: ${what}`); await sleep(400); } };

const ui = await (kind === 'android' ? android() : ios());
let n = 0; const failed = [];
/** One path. After a failure the rest would only fail as well, so it ends there, unless --all is given. */
async function step(name, fn) {
  if (failed.length && !process.argv.includes('--all')) return;
  const from = Date.now();
  try { await fn(); await ui.alive(); console.log('ok   ', name, `${((Date.now() - from) / 1000).toFixed(0)} s`); }
  catch (e) { failed.push(name); console.log('FAIL ', name, '\n      ', e.message, '\n      ', await ui.screen().catch((x) => x.message)); }
  await ui.shot(path.join(shots, `${String(++n).padStart(2, '0')}-${name.replace(/\W+/g, '-')}.png`)).catch(() => {});
}
try {
  const account = (id) => app.db.run('UPDATE users SET email=?, verified=1 WHERE id=?', `${id}@example.org`, id); // as if they had signed up
  await import(opt('steps') ? path.resolve(opt('steps')) : './walk-steps.mjs').then((m) => m.default({ ui, step, until, state, admin, people, ids, cid, home, sleep, assert, kind, account }));
} finally {
  await ui.end(); app.server.closeAllConnections?.(); app.server.close(); rmSync(dataDir, { recursive: true, force: true });
}
console.log(failed.length ? `${failed.length} failed: ${failed.join(', ')}` : 'all went well', `(pictures in ${path.relative(process.cwd(), shots)})`);
process.exit(failed.length ? 1 : 0);
