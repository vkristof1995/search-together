// Browser test: starts a throwaway server with sample data, plays through the real flows on a phone
// and on a desktop, and saves screenshots to shots/. Usage: npm run e2e [-- --lang en]
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium, devices } from 'playwright-core';
import { createApp } from '../server/app.mjs';
import { liveWalkers, seed, walk } from './demo.mjs';

const lang = process.argv.includes('--lang') ? process.argv[process.argv.indexOf('--lang') + 1] : 'hu';
const shots = path.join(import.meta.dirname, '../shots', lang);
mkdirSync(shots, { recursive: true });
const dataDir = mkdtempSync(path.join(os.tmpdir(), 'search-together-'));
const app = await createApp({ dataDir, adminKey: 'e2e' });
await new Promise((ok) => app.server.listen(0, '127.0.0.1', ok));
const base = `http://127.0.0.1:${app.server.address().port}`; // loopback counts as a secure origin, so GPS works
const { admin, people, ids, home } = await seed(base, 'e2e', lang);
const live = await liveWalkers(people, ids[0], home);

const browser = await chromium.launch({ channel: 'chrome' });
const errors = [];
async function open(opts, url, cookie) {
  const ctx = await browser.newContext({ locale: lang, permissions: ['geolocation'], geolocation: { latitude: home.lat, longitude: home.lng, accuracy: 6 }, ...opts });
  if (cookie) await ctx.addCookies([{ name: 'st', value: cookie.split('=')[1], url: base }]);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/ERR_INTERNET_DISCONNECTED|ERR_FAILED|Failed to load resource/.test(m.text())) errors.push(m.text()); });
  await page.goto(base + url);
  return page;
}
const shot = async (page, name) => { await page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => {}); await page.waitForTimeout(700); await page.screenshot({ path: path.join(shots, `${name}.png`) }); };
const act = (page, a, extra = '') => page.locator(`[data-act="${a}"]${extra}:visible`).first();
const step = async (name, fn) => { await fn(); console.log('ok  ', name); };
const caseUrl = `/api/cases/${ids[0]}`;

try {
  const phone = await open(devices['iPhone 14'], '/');
  await step('home shows every search on the map', async () => {
    assert.equal(await phone.locator('.case-mk').count(), 3);
    await shot(phone, 'phone-1-home');
  });
  await step('a visitor can choose which person to look for', async () => {
    await act(phone, 'cases').click();
    await shot(phone, 'phone-2-choose');
    await phone.locator(`[data-act="open-case"][data-id="${ids[0]}"]`).click();
    await phone.locator('.person.live').first().waitFor();
    assert.equal(await phone.locator('.person.live').count(), 6);
    await shot(phone, 'phone-3-map');
  });
  await step('volunteer sees no editing tools', async () => {
    await act(phone, 'tab', '[data-id="info"]').click();
    await phone.locator('.hero').waitFor();
    assert.equal(await phone.locator('.tools').count(), 0);
    await shot(phone, 'phone-4-info');
    await phone.locator('#dock [data-id="info"]').click();
  });
  const w = walk(home, 3.9, 555);
  const go = async (n) => { for (let i = 0; i < n; i++) { const p = w.next().value; await phone.context().setGeolocation({ latitude: p.lat, longitude: p.lng, accuracy: 6 }); await phone.waitForTimeout(2100); } };
  await step('joining anonymously and starting a search', async () => {
    await act(phone, 'start').click();
    await phone.locator('input[name=anon][value="1"] + span').click();
    await shot(phone, 'phone-5-join');
    await phone.locator('dialog .btn.big').click();
    await phone.locator('input[name=mode]').first().waitFor({ state: 'attached' });
    await shot(phone, 'phone-6-start');
    await phone.locator('dialog .btn.big').click();
    await phone.locator('.me-dot').waitFor();
    await go(4);
    await phone.waitForTimeout(8500);
    const mine = (await admin.call('GET', caseUrl)).searchers.find((s) => s.name.match(/\d{4}$/) && s.meters < 200 && s.meters > 0);
    assert.ok(mine, 'the others see the anonymous searcher');
    await shot(phone, 'phone-7-searching');
  });
  await step('no signal: keeps recording, survives reload, syncs later with original times', async () => {
    const before = (await admin.call('GET', caseUrl)).pins.length;
    await phone.evaluate(() => navigator.serviceWorker.ready);
    await phone.reload(); // lets the service worker store the search
    await phone.locator('.me-dot').waitFor();
    await phone.waitForTimeout(1500);
    await phone.context().setOffline(true);
    await go(5);
    const queued = () => phone.evaluate(() => JSON.parse(localStorage.getItem('jobs')).reduce((n, j) => n + j.queue.length, 0));
    assert.ok(await queued() >= 3);
    await phone.reload();
    await phone.locator('.me-dot').waitFor();
    await phone.locator('.hero').waitFor({ state: 'attached' });
    await act(phone, 'report').click();
    await act(phone, 'place-ok').click();
    await phone.locator('dialog textarea').fill('offline note');
    await phone.locator('dialog .btn.big').click();
    await phone.locator('#toast.on').waitFor();
    await shot(phone, 'phone-8-offline');
    await phone.waitForTimeout(3200);
    await act(phone, 'stop').click();
    await phone.locator('dialog .btn.big').click();
    assert.ok(await queued() >= 3, 'finished search still waits on the phone');
    const offlineAt = Date.now();
    await phone.waitForTimeout(3000);
    await phone.context().setOffline(false);
    await phone.waitForFunction(() => JSON.parse(localStorage.getItem('jobs')).length === 0, null, { timeout: 30_000 });
    await phone.waitForTimeout(16_000);
    const pins = (await admin.call('GET', caseUrl)).pins;
    assert.equal(pins.length, before + 1);
    assert.ok(pins[0].t < offlineAt, 'keeps the time it was written');
  });
  await step('satellite view', async () => {
    await act(phone, 'satellite').click();
    await phone.locator('.tiles-satellite').first().waitFor({ state: 'attached' });
    await shot(phone, 'phone-9-satellite');
    await act(phone, 'satellite').click();
  });
  await step('chat reaches the other side live', async () => {
    await act(phone, 'tab', '[data-id="chat"]').click();
    await admin.call('POST', `${caseUrl}/messages`, { text: 'ping-123' });
    await phone.getByText('ping-123').waitFor({ timeout: 5000 });
    await shot(phone, 'phone-10-chat');
  });

  const desk = await open({ viewport: { width: 1440, height: 900 } }, `/s/${ids[0]}`, admin.cookie);
  await step('desktop control room', async () => {
    await desk.locator('.person.live').first().waitFor();
    await desk.locator('.tools').waitFor({ state: 'attached' });
    await live.step();
    await shot(desk, 'desktop-1-info');
    await act(desk, 'tab', '[data-id="areas"]').click();
    await shot(desk, 'desktop-2-areas');
    await act(desk, 'tab', '[data-id="pins"]').click();
    await shot(desk, 'desktop-3-reports');
    await act(desk, 'tab', '[data-id="people"]').click();
    await shot(desk, 'desktop-4-people');
  });
  await step('drawing an area', async () => {
    const n = (await admin.call('GET', caseUrl)).areas.length;
    await act(desk, 'tab', '[data-id="areas"]').click();
    await act(desk, 'draw-area').click();
    for (const [x, y] of [[600, 200], [800, 220], [780, 350]]) { await desk.mouse.click(x, y); await desk.waitForTimeout(400); }
    await act(desk, 'place-ok').click();
    await desk.locator('dialog input[name=name]').fill('E2E');
    await desk.locator('dialog .btn.big').click();
    await desk.locator('.card', { hasText: 'E2E' }).waitFor();
    assert.equal((await admin.call('GET', caseUrl)).areas.length, n + 1);
  });
  await step('team dialog and invitation', async () => {
    await act(desk, 'tab', '[data-id="info"]').click();
    await act(desk, 'team').click();
    await shot(desk, 'desktop-5-team');
    await act(desk, 'invite', '[data-id="moderator"]').click();
    const link = await desk.locator('dialog .copy').inputValue();
    await act(desk, 'close').click();
    const mod = await open(devices['Pixel 7'], new URL(link).pathname, people[1].cookie);
    await mod.locator('dialog .btn.big').click();
    await mod.locator('.tools').waitFor({ state: 'attached' });
    await mod.context().close();
  });
  await step('"found" alerts everyone without revealing the place', async () => {
    await people[2].call('POST', `${caseUrl}/pins`, { type: 'found', text: 'secret-spot', lat: home.lat, lng: home.lng });
    await phone.locator('#alert.found').waitFor({ timeout: 5000 });
    assert.ok(!(await phone.content()).includes('secret-spot'));
    await desk.locator('#alert.found').waitFor();
    await shot(desk, 'desktop-6-found');
  });
  await step('poster', async () => {
    const poster = await open({ viewport: { width: 900, height: 1240 } }, `/poster/${ids[0]}`);
    await poster.locator('h1').waitFor();
    assert.ok(!(await poster.content()).includes('555 0102'), 'staff-only number stays off the poster');
    await shot(poster, 'poster');
  });
  await step('dark mode and tablet width', async () => {
    const dark = await open({ viewport: { width: 1024, height: 768 }, colorScheme: 'dark' }, `/s/${ids[0]}`);
    await dark.locator('.person.live').first().waitFor();
    await shot(dark, 'tablet-dark');
  });
  assert.deepEqual(errors, [], 'no script errors');
  console.log('all good');
} catch (e) {
  console.error('FAILED', e, errors);
  for (const [i, ctx] of browser.contexts().entries()) for (const p of ctx.pages()) await p.screenshot({ path: path.join(shots, `fail-${i}.png`) }).catch(() => {});
  process.exitCode = 1;
} finally {
  await browser.close();
  await app.close();
  rmSync(dataDir, { recursive: true, force: true });
}
