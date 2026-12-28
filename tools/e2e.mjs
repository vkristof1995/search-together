// Browser test: starts a throwaway server with sample data, plays through the real flows on a phone
// and on a desktop, and saves screenshots to shots/<lang>/. Usage: npm run e2e [-- --lang en --browser webkit]
// Browsers other than Chrome: npx playwright-core install webkit firefox
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import * as playwright from 'playwright-core';
import { createApp } from '../server/app.mjs';
import { distance } from '../public/geo.js';
import { liveWalkers, seed, walk } from './demo.mjs';

os.setPriority(os.constants.priority.PRIORITY_LOW); // the browser inherits it, so that nothing else on this machine is slowed down
const { devices } = playwright;
const opt = (name, or) => (process.argv.includes(`--${name}`) ? process.argv[process.argv.indexOf(`--${name}`) + 1] : or);
const lang = opt('lang', 'hu'), kind = opt('browser', 'chrome');
const shots = path.join(import.meta.dirname, '../shots', kind === 'chrome' ? lang : `${lang}-${kind}`);
mkdirSync(shots, { recursive: true });
const dataDir = mkdtempSync(path.join(os.tmpdir(), 'search-together-'));
const mails = [];
const app = await createApp({ dataDir, adminKey: 'e2e', lang, httpsUrl: 'https://search.example', mail: async (m) => { mails.push(m); } });
await new Promise((ok) => app.server.listen(0, '127.0.0.1', ok));
const base = `http://127.0.0.1:${app.server.address().port}`; // loopback counts as a secure origin, so GPS works
const { admin, people, ids, home } = await seed(base, 'e2e', lang);
const live = await liveWalkers(people, ids[0], home);

const browser = await (kind === 'chrome' ? playwright.chromium.launch({ channel: 'chrome' }) : playwright[kind].launch());
const errors = [];
async function open(opts, url, cookie) {
  if (kind === 'firefox') opts = { ...opts, isMobile: undefined }; // it can't imitate one, and then clicks beside everything
  const ctx = await browser.newContext({ locale: lang, permissions: ['geolocation'], geolocation: { latitude: home.lat, longitude: home.lng, accuracy: 6 }, ...opts });
  if (cookie) await ctx.addCookies([{ name: 'st', value: cookie.split('=')[1], url: base }]);
  const page = await ctx.newPage();
  page.setDefaultTimeout(10_000);
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (/already exists on this map/.test(m.text()) || m.type() === 'error' && !/ERR_INTERNET_DISCONNECTED|ERR_FAILED|Failed to load resource|Failed to fetch|AJAXError|Fetch API cannot load|respondWith received an error: TypeError: Load failed|NetworkError|Cross-Origin Request Blocked|can’t establish a connection/.test(m.text())) errors.push(m.text()); });
  await page.goto(base + url);
  return page;
}
const settle = async (page) => { await page.waitForLoadState('networkidle', { timeout: 4000 }).catch(() => {}); await page.waitForTimeout(900); };
const shot = async (page, name) => { await settle(page); await page.screenshot({ path: path.join(shots, `${name}.png`) }); };
const act = (page, a, extra = '') => page.locator(`[data-act="${a}"]${extra}:visible`).first();
const tab = (page, id) => act(page, 'tab', `[data-id="${id}"]`).click();
const press = (page) => page.locator('dialog form button.btn.big:not([type=button])').first().click();
const submit = async (page) => { const terms = page.locator('dialog [name=terms]'); if (await terms.isVisible()) await terms.check(); await press(page); };
const step = async (name, fn) => { await fn(); console.log('ok  ', name); };
const caseUrl = `/api/cases/${ids[0]}`, state = () => admin.call('GET', caseUrl);
const desktop = { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 };

try {
  const phone = await open(devices['iPhone 14'], '/');
  await step('home: choose which person to look for', async () => {
    await phone.locator('.case-mk').first().waitFor();
    assert.equal(await phone.locator('.case-mk').count(), 3);
    await shot(phone, 'phone-1-home');
    await phone.locator(`#view [data-act="open-case"][data-id="${ids[0]}"]`).click();
    await phone.locator('#view .photo').waitFor();
    assert.equal(await phone.locator('.mk .person').count(), 0, 'strangers do not see where people are');
    await shot(phone, 'phone-2-details');
  });
  await step('a volunteer sees no editing tools', async () => {
    for (const a of ['manage', 'add-resource']) assert.equal(await phone.locator(`[data-act="${a}"]`).count(), 0);
  });
  await step('the sheet can be dragged down to see the map', async () => {
    const g = await phone.locator('#grip').boundingBox();
    await phone.mouse.move(g.x + g.width / 2, g.y + 8); await phone.mouse.down();
    await phone.mouse.move(g.x + g.width / 2, g.y + 200, { steps: 5 }); await phone.mouse.move(g.x + g.width / 2, Math.min(g.y + 420, phone.viewportSize().height - 20), { steps: 5 }); await phone.mouse.up();
    await phone.waitForTimeout(600);
    assert.ok((await phone.locator('#side').boundingBox()).height < 260);
  });
  const w = walk(home, 3.9, 555);
  let here = home;
  const go = async (n) => { for (let i = 0; i < n; i++) { const p = here = w.next().value; await phone.context().setGeolocation({ latitude: p.lat, longitude: p.lng, accuracy: 6 }); await phone.waitForTimeout(2100); } };
  await step('join anonymously, start searching as a group of three', async () => {
    await act(phone, 'start').click();
    await phone.locator('input[name=anon][value="1"] + span').click();
    await press(phone);
    await phone.locator('.err:not(:empty)').waitFor(); // not without the terms
    await phone.locator('dialog [name=terms]').check();
    await shot(phone, 'phone-3-join');
    await submit(phone);
    await phone.locator('input[name=people]').fill('3');
    await shot(phone, 'phone-4-start');
    await submit(phone);
    await phone.locator('.me-dot').waitFor();
    await go(4);
    await phone.waitForTimeout(8500);
    const mine = (await admin.call('GET', `${caseUrl}/searchers`)).find((s) => s.people === 3);
    assert.ok(mine && /\d{4}$/.test(mine.name), 'the team sees the anonymous group');
    assert.ok(await phone.locator('.mk .person.live').count() >= 5);
    await shot(phone, 'phone-5-searching');
  });
  await step('a call for help without signal: says that nobody knows yet, until it has arrived', async () => {
    const bar = phone.locator('#alert.sos a[href="tel:112"]'), calls = async () => (await state()).pins.filter((p) => p.type === 'sos' && p.text === 'e2e').length;
    await phone.evaluate(() => navigator.serviceWorker.ready);
    await phone.reload(); // lets the service worker store the search
    await act(phone, 'sos').waitFor();
    await phone.waitForTimeout(1000);
    await phone.context().setOffline(true);
    await act(phone, 'sos').click();
    await phone.locator('dialog [name=text]').fill('e2e');
    await press(phone);
    await bar.waitFor();
    await phone.waitForTimeout(4000);
    assert.ok(await bar.isVisible(), 'it does not go away by itself');
    await shot(phone, 'phone-6b-not-sent');
    await phone.reload(); // the page is loaded again without signal: it still knows whose call it is
    await bar.waitFor();
    await phone.context().setOffline(false);
    await bar.waitFor({ state: 'hidden' });
    assert.equal(await calls(), 1);
    const { id } = (await state()).pins.find((p) => p.text === 'e2e');
    await admin.call('DELETE', `${caseUrl}/pins/${id}`);
  });
  await step('the map goes along during a walk, but not while somebody looks around; a fast stretch is on the route', async () => {
    const at = async (dx) => { const p = { latitude: home.lat, longitude: home.lng + dx / 75_000 }; await phone.context().setGeolocation({ ...p, accuracy: 6 }); await phone.waitForTimeout(1300); return p; };
    // How far from the middle of the free part of the map I am, in pixels.
    const off = () => phone.evaluate(() => { const d = document.querySelector('.me-dot').getBoundingClientRect(), top = 80, bottom = Math.min(document.querySelector('#side').offsetHeight, innerHeight * 0.58) + 60; return Math.hypot(d.x + d.width / 2 - (50 + innerWidth - 70) / 2, d.y + d.height / 2 - (top + innerHeight - bottom) / 2); });
    await phone.waitForTimeout(16_000);
    for (const dx of [30, 60, 90]) await at(dx); // far too fast for somebody on foot
    await phone.waitForTimeout(700);
    assert.ok(await off() < 15, `${await off()} px`);
    assert.ok(await phone.locator('#main .fast').isVisible(), 'says that this ground does not count');
    await shot(phone, 'phone-5b-too-fast');
    await phone.evaluate(() => import(`${document.baseURI}js/map.js`).then(({ map }) => map.getSource('path').serialize().data.features.length)).then((n) => assert.ok(n > 0, 'the route is drawn'));
    const box = await phone.locator('#map').boundingBox(), x = box.x + box.width / 2, y = box.y + 200;
    await phone.mouse.move(x, y); await phone.mouse.down(); await phone.mouse.move(x - 90, y + 60, { steps: 5 }); await phone.mouse.up();
    await at(100);
    assert.ok(await off() > 40, 'left alone while looking around');
    await phone.waitForTimeout(15_500);
    await at(102); await phone.waitForTimeout(9000);
    assert.ok(await off() < 15, 'and comes back');
    await phone.context().setGeolocation({ latitude: home.lat, longitude: home.lng, accuracy: 6 });
  });
  await step('no signal: keeps recording, survives reload, syncs later with original times', async () => {
    const before = (await state()).pins.length;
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
    await act(phone, 'report').click();
    await act(phone, 'place-ok').click();
    assert.equal(await phone.locator('dialog [name=type]').count(), 3);
    await phone.locator('dialog textarea').fill('offline note');
    await shot(phone, 'phone-6-report');
    await submit(phone);
    await phone.locator('#toast.on').waitFor();
    await phone.waitForTimeout(3200);
    await shot(phone, 'phone-7-offline');
    // Finding them is the first line of a report.
    await act(phone, 'report').click();
    await act(phone, 'place-ok').click();
    await act(phone, 'found').click();
    const tell = phone.locator('dialog [name=tell][value=""]');
    await phone.locator('dialog label', { has: phone.locator('[name=state][value=dead]') }).click();
    assert.ok(await phone.locator('.alive-only').isHidden(), 'bad news cannot be told to everyone');
    await phone.locator('dialog label', { has: phone.locator('[name=state][value=alive]') }).click();
    assert.ok(await phone.locator('.alive-only').isVisible() && await tell.isChecked(), 'discreet by default');
    await shot(phone, 'phone-13-found');
    await act(phone, 'close').click();
    await act(phone, 'stop').click();
    await submit(phone);
    assert.ok(await queued() >= 3, 'the finished search still waits on the phone');
    const offlineAt = Date.now();
    await phone.waitForTimeout(3000);
    await phone.context().setOffline(false);
    await phone.waitForFunction(() => JSON.parse(localStorage.getItem('jobs')).length === 0, null, { timeout: 30_000 });
    await phone.waitForTimeout(16_000);
    const { pins } = await state();
    assert.equal(pins.length, before + 1);
    assert.ok(pins[0].t < offlineAt, 'keeps the time it was written');
    assert.ok(distance(pins[0], here) < 3, 'a report starts where the person stands');
  });
  await step('layers: satellite, and switching one off', async () => {
    await act(phone, 'layers').click();
    await shot(phone, 'phone-8-layers');
    await phone.locator('dialog [name=base][value="1"] + span').click();
    await phone.locator('dialog [name=pins]').check();
    await phone.locator('dialog [name=grouped]').check();
    assert.equal(await phone.evaluate(() => localStorage.getItem('grouped')), '1');
    await phone.locator('dialog [name=grouped]').uncheck();
    await act(phone, 'close').click();
    await shot(phone, 'phone-9-satellite');
    await act(phone, 'layers').click();
    await phone.locator('dialog [name=base][value=""] + span').click();
    await phone.locator('dialog [name=pins]').uncheck();
    await act(phone, 'close').click();
  });

  const desk = await open(desktop, `/s/${ids[0]}`, admin.cookie);
  await step('control room: details, link preview picture', async () => {
    await live.step();
    await desk.locator('.mk .person.live').first().waitFor();
    await shot(desk, 'desktop-1-details');
    for (let i = 0; i < 20 && !(await state()).case.card; i++) await desk.waitForTimeout(500);
    const { case: c } = await state(), page = await (await fetch(`${base}/s/${ids[0]}`)).text();
    assert.ok(c.card && page.includes(`/photos/${c.card}`), 'the preview picture is in the page');
  });
  await step('other details with a picture; one is for the team only', async () => {
    const add = async (label, value) => { await desk.locator('[data-fact=add]').click(); const f = desk.locator('.fact-f').last(); await f.locator('[data-k=label]').fill(label); await f.locator('[data-k=value]').fill(value); return f; };
    await act(desk, 'manage').click(); await act(desk, 'settings').click(); await act(desk, 'edit-case').click();
    const car = await add('Rendszám', 'ABC-123');
    await car.locator('[data-k=file]').setInputFiles(path.join(shots, 'phone-1-home.png'));
    await (await add('', 'x')).locator('[data-k=value]').waitFor();
    await submit(desk);
    await desk.locator('.err:not(:empty)').waitFor(); // a detail needs a name
    await desk.locator('.fact-f [data-fact=drop]').last().click();
    await (await add('Bankkártya', 'Győr, 14:20')).locator('.check input').check();
    await shot(desk, 'desktop-1b-other-details-form');
    await submit(desk);
    await desk.locator('dialog[open]').waitFor({ state: 'detached' });
    await desk.locator('.fact.more').nth(1).scrollIntoViewIfNeeded();
    assert.equal(await desk.locator('.fact.more').count(), 2);
    await shot(desk, 'desktop-1c-other-details');
    await phone.locator('.fact.more img').waitFor({ state: 'attached' });
    assert.equal(await phone.locator('.fact.more').count(), 1);
    // Opened again and saved without a change, or with only one removed, the rest stays.
    await act(desk, 'manage').click(); await act(desk, 'settings').click(); await act(desk, 'edit-case').click();
    await desk.locator('.fact-f [data-fact=drop]').last().click();
    await submit(desk);
    await desk.locator('dialog[open]').waitFor({ state: 'detached' });
    const { case: c } = await state();
    assert.ok(c.facts.length === 1 && c.facts[0].photo);
  });
  await step('offer help in own words; the team finds it by typing and calls', async () => {
    await phone.locator('#grip').click();
    await tab(phone, 'info');
    await act(phone, 'offer').click();
    await phone.locator('dialog .chips button').first().click();
    await phone.locator('dialog textarea').pressSequentially(', Kétkezi FŰRÉSZ');
    await phone.locator('dialog [name=phone]').fill('+36 1 555 0999');
    await shot(phone, 'phone-10-offer');
    await submit(phone);
    await act(phone, 'place-ok').click();
    await tab(desk, 'people');
    await shot(desk, 'desktop-2-people');
    await act(desk, 'crew', '[data-id="offers"]').click();
    await desk.locator('#offers .row', { hasText: 'FŰRÉSZ' }).waitFor();
    await shot(desk, 'desktop-2-offers');
    const all = await desk.locator('.pin.offer').count();
    await desk.locator('[name=query]').pressSequentially('furesz', { delay: 60 });
    await live.step();
    await desk.waitForTimeout(2600); // a live update must not disturb typing
    assert.equal(await desk.locator('[name=query]').inputValue(), 'furesz');
    assert.equal(await desk.evaluate(() => document.activeElement.name), 'query');
    assert.equal(await desk.locator('#offers .row').count(), 1);
    assert.equal(await desk.locator('.pin.offer').count(), 1);
    assert.ok(all > 5);
    await desk.locator('[name=query]').fill('');
    // Kinds of help are recognised by other words too, but only at the beginning of a word.
    const kinds = await desk.evaluate(async (lang) => {
      const { HELP, matches } = await import('/js/core.js'), texts = lang === 'hu'
        ? ['Van egy csónakom', 'Kisrepülővel felszállok', 'Helikopterrel jövök', 'Kisbusszal elviszek 8 embert', 'Két embernek van szobám', 'Átadom a kapum felvételeit', 'Hőkamerás drón']
        : ['I have a kayak', 'I can fly a small airplane', 'Helicopter pilot', 'I can drive 8 people', 'A room for two', 'Recordings of my gate', 'Drone'];
      return texts.map((text) => HELP.find((h) => matches({ text, name: '' }, h.label))?.icon).concat(HELP.length);
    }, lang);
    assert.deepEqual(kinds, ['sailboat', 'plane', 'plane', 'car', 'bed', 'cctv', 'drone', 13]);
    await desk.locator('#offer-chips button').nth(1).click();
    await shot(desk, 'desktop-3-filter');
    await desk.locator('#offers [data-act="offer-open"]').first().click();
    assert.match(await desk.locator('dialog a[href^="tel:"]').getAttribute('href'), /^tel:\+36/);
    await shot(desk, 'desktop-4-offer');
    await act(desk, 'close').click();
  });
  await step('the team drags somebody who is available to a place; they accept, are followed live, and finish', async () => {
    await act(phone, 'offer').click();
    await phone.locator('dialog .check', { has: phone.locator('[name=ready]') }).click();
    await shot(phone, 'phone-10-available');
    await submit(phone);
    await act(phone, 'place-ok').click();
    await phone.locator('dialog [name=mine]').waitFor(); // who can be sent has to turn on notifications
    await act(phone, 'close').click();
    await phone.locator('.row.duty').waitFor();
    const mine = async () => (await state()).offers.find((o) => o.text.includes('FŰRÉSZ')), id = (await mine()).id;
    await desk.locator('[name=query]').fill('furesz');
    await desk.waitForTimeout(1200);
    const pin = await desk.locator('.pin.offer.free').boundingBox(), x = pin.x + 20, y = pin.y + 20;
    await desk.mouse.move(x, y); await desk.mouse.down();
    await desk.mouse.move(x + 60, y + 40, { steps: 4 }); await desk.mouse.move(x + 150, y + 90, { steps: 6 }); await desk.mouse.up();
    await desk.locator('dialog [name=text]').fill('Nézd át a régi malmot');
    await shot(desk, 'desktop-4-send');
    await submit(desk);
    await desk.locator('.pin.offer.asked').waitFor();
    await phone.locator('#main .notice', { hasText: 'Nézd át a régi malmot' }).waitFor();
    assert.equal(await phone.locator('#main .btn').count(), 2, 'a request asks one thing: yes or no');
    await shot(phone, 'phone-10-asked');
    await act(phone, 'order-go').click();
    await desk.locator('.pin.offer.moving').waitFor();
    const before = await mine();
    assert.equal(before.order.status, 'accepted');
    assert.notDeepEqual([before.order.lat, before.order.lng], [before.lat, before.lng]);
    for (let i = 1; i < 10 && (await mine()).lng === before.lng; i++) { await phone.context().setGeolocation({ latitude: home.lat + 0.004, longitude: home.lng + 0.004 + i / 1e5, accuracy: 6 }); await phone.waitForTimeout(2500); }
    assert.notEqual((await mine()).lng, before.lng, 'the team follows them live');
    assert.equal(await phone.locator('#main .btn').count(), 2);
    await shot(phone, 'phone-10-on-the-way');
    await desk.locator('[name=query]').fill('');
    await shot(desk, 'desktop-4-board');
    await act(phone, 'order-done').click();
    await desk.waitForFunction(() => document.querySelectorAll('.pin.offer.moving').length === 1);
    // Usually the team only says what it needs and where. Whoever is nearest gets it.
    await act(desk, 'need-new').click();
    await desk.waitForTimeout(400);
    await act(desk, 'place-ok').click();
    await desk.locator('dialog [name=text]').fill('Vigyetek teát a pihenőhöz');
    await shot(desk, 'desktop-4-need');
    await submit(desk);
    await phone.locator('#main .notice', { hasText: 'Vigyetek teát' }).waitFor();
    assert.ok((await state()).needs.find((n) => n.text.startsWith('Vigyetek')).people.length > 0);
    await desk.locator('[data-act="need-open"]', { hasText: 'Vigyetek teát' }).waitFor();
    await shot(desk, 'desktop-4-looking');
    await desk.locator('[data-act="need-open"]', { hasText: 'Vigyetek teát' }).click();
    await shot(desk, 'desktop-4-need-open');
    await act(desk, 'close').click();
    await act(phone, 'order-no').click();
    await phone.locator('.row.duty').waitFor();
    await act(phone, 'available-off').click();
    await phone.locator('.row.duty').waitFor({ state: 'detached' });
    assert.deepEqual([(await mine()).id, (await mine()).ready, (await mine()).order.status], [id, false, 'declined']);
    // It is in the list of tasks too, for everybody.
    await tab(phone, 'areas');
    await phone.locator('#needed .row', { hasText: 'Vigyetek teát' }).locator('.btn').waitFor();
    await shot(phone, 'phone-10-needed');
    await phone.locator('#needed .row', { hasText: 'Vigyetek teát' }).locator('.btn').click();
    await shot(phone, 'phone-10-take');
    await submit(phone);
    await act(phone, 'order-done').waitFor();
    assert.ok((await state()).needs.find((n) => n.text.startsWith('Vigyetek')).going === 1);
    await act(phone, 'order-done').click();
    await phone.locator('#needed .row', { hasText: 'Vigyetek teát' }).waitFor({ state: 'detached' });
  });
  await step('the team writes to one helper in private; the bell shows it, and the answer arrives', async () => {
    await desk.locator('[name=query]').fill('furesz');
    await desk.locator('#offers [data-act="offer-open"]').first().click();
    await shot(desk, 'desktop-4-contact');
    await act(desk, 'talk').click();
    await desk.locator('dialog textarea').fill('Hozd a fűrészt is');
    await desk.locator('dialog .send').click();
    await desk.locator('#talk .bub', { hasText: 'Hozd a fűrészt is' }).waitFor();
    await phone.locator('[data-act="inbox"] i.n').waitFor();
    await act(phone, 'inbox').click();
    await act(phone, 'inbox-tab', '[data-id="notices"]').click();
    await shot(phone, 'phone-10-notices');
    await act(phone, 'inbox-tab', '[data-id="messages"]').click();
    await shot(phone, 'phone-10-messages');
    await phone.locator('#inbox [data-act="talk"]').click();
    await phone.locator('dialog textarea').fill('Viszem, 10 perc');
    await phone.locator('dialog .send').click();
    await desk.locator('#talk .bub', { hasText: 'Viszem, 10 perc' }).waitFor();
    await shot(phone, 'phone-10-talk'); await shot(desk, 'desktop-4-talk');
    await act(phone, 'close').click(); await act(desk, 'close').click();
    await phone.waitForTimeout(1500);
    assert.equal(await phone.evaluate(async () => (await (await fetch('/api/me/notices')).json()).unread.messages), 0, 'reading it is enough');
    await desk.locator('[name=query]').fill('');
  });
  await step('the empty map offers what can be done there; a request for an area; a notification opens what it is about', async () => {
    const menu = desk.locator('#here'), at = [820, 560];
    await tab(desk, 'info'); await desk.waitForTimeout(500);
    await desk.locator('#decide [data-act=all-helpers]').first().waitFor();
    await desk.mouse.click(...at, { button: 'right' });
    await menu.waitFor();
    await shot(desk, 'desktop-4-here');
    await desk.keyboard.press('Escape');
    assert.equal(await menu.isHidden(), true);
    await desk.mouse.click(...at, { button: 'right' });
    await menu.locator('[data-id=need]').click();
    await act(desk, 'need-area').click();
    await desk.locator('.handle').nth(1).waitFor();
    await act(desk, 'place-ok').click();
    await desk.locator('dialog [name=text]').fill('E2E nádas');
    await submit(desk);
    await desk.locator('dialog[open]').waitFor({ state: 'detached' });
    const need = (await state()).needs.find((n) => n.text === 'E2E nádas');
    assert.equal(need.polygon.length, 48);
    await shot(desk, 'desktop-4-need-area');
    const tapped = await open(desktop, `/s/${ids[0]}?about=need.${need.id}`, admin.cookie);
    await tapped.locator('dialog h2', { hasText: 'E2E nádas' }).waitFor();
    assert.ok(!tapped.url().includes('about'), 'not again after a reload');
    await act(tapped, 'close').click();
    await shot(tapped, 'desktop-4-about');
    await tapped.context().close();
    await admin.call('DELETE', `${caseUrl}/needs/${need.id}`);
    // A long press on a phone; strangers and volunteers get only what is for them.
    await phone.evaluate(() => document.querySelector('[data-act=tab][data-id=info]').click());
    const cdp = kind === 'chrome' && await phone.context().newCDPSession(phone);
    if (cdp) {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 60, y: 180 }] }); await phone.waitForTimeout(900);
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await phone.locator('#here').waitFor();
      assert.equal(await phone.locator('#here button').count(), 2);
      await shot(phone, 'phone-10-here');
      await phone.touchscreen.tap(60, 260);
      await phone.locator('#here').waitFor({ state: 'hidden' });
    }
  });
  await step('one search over everything; only what was found on the map; every kind of report can be switched off', async () => {
    const all = (await state()).pins.filter((p) => !p.hidden && p.status !== 'rejected'), pins = desk.locator('.maplibregl-marker .pin:not(.offer, .goal)');
    await tab(desk, 'info');
    await act(desk, 'find').click();
    await shot(desk, 'desktop-4-find');
    await desk.locator('dialog [name=words]').fill('furesz');
    await desk.locator('#found .row').first().waitFor();
    assert.equal(await desk.locator('#found .row').count(), 1, 'accents do not matter');
    await desk.locator('dialog [name=words]').press('Enter');
    assert.ok(await desk.locator('dialog[open]').isVisible());
    await desk.locator('dialog [name=words]').fill('');
    await desk.locator('#found [data-f=sort][data-id=pins]').first().click();
    await shot(desk, 'desktop-4-find-reports');
    await desk.locator('#found [data-f=only]').click();
    await act(desk, 'only-off').waitFor();
    assert.ok(await pins.count() > 1 && await desk.locator('.mk .person').count() === 0, 'nothing but the reports');
    await shot(desk, 'desktop-4-only');
    await act(desk, 'only-off').click();
    await desk.locator('.mk .person').first().waitFor();
    // Somebody opened from the search is the only one left, with their name.
    await act(desk, 'find').click();
    await desk.locator('#found [data-f=open][data-id^="people "]').first().click();
    await act(desk, 'only-off').waitFor();
    assert.equal(await desk.locator('.mk .person').count(), 1);
    await act(desk, 'only-off').click();
    // The filter: a kind that is switched off is gone from the map until everything is shown again.
    await tab(desk, 'pins');
    const before = await pins.count(), kind = all.find((p) => p.type !== 'sos').type;
    await act(desk, 'layers').click();
    await desk.locator('dialog .parts:has([name="pins.sighting"]) summary').click();
    await shot(desk, 'desktop-4-filter');
    await desk.locator(`dialog [name="pins.${kind}"]`).uncheck();
    await act(desk, 'close').click();
    assert.equal(await pins.count(), before - all.filter((p) => p.type === kind).length);
    await act(desk, 'layers').click();
    await act(desk, 'show-all').click();
    assert.equal(await pins.count(), before);
  });
  await step('without the live stream the page goes on with ordinary requests, and shows no outage', async () => {
    const ctx = await browser.newContext({ locale: lang, serviceWorkers: 'block' }); await ctx.addCookies([{ name: 'st', value: admin.cookie.split('=')[1], url: base }]);
    await ctx.route('**/stream', (r) => r.abort());
    const cut = await ctx.newPage(); await cut.goto(`${base}/s/${ids[0]}`); await cut.locator('#view .photo').waitFor(); await cut.waitForTimeout(3000);
    assert.equal(await cut.locator('#head .off').count(), 0);
    const { id } = await admin.call('POST', `${caseUrl}/needs`, { text: 'E2E stream', lat: home.lat, lng: home.lng });
    await tab(cut, 'people'); await act(cut, 'crew', '[data-id="offers"]').click();
    await cut.locator('[data-act="need-open"]', { hasText: 'E2E stream' }).waitFor({ timeout: 45_000 });
    await admin.call('DELETE', `${caseUrl}/needs/${id}`);
    await ctx.close();
  });
  const draw = async (page, pts) => { await act(page, 'shape', '[data-id="free"]').click(); for (const [x, y] of pts) { await page.mouse.click(x, y); await page.waitForTimeout(400); } await act(page, 'place-ok').click(); };
  await step('areas, and ground searched without the app', async () => {
    const before = await state(), mark = async () => { await desk.mouse.click(820, 560, { button: 'right' }); await desk.locator('#here [data-id=area]').click(); await act(desk, 'place-ok').waitFor(); };
    await tab(desk, 'areas');
    await shot(desk, 'desktop-5-tasks');
    await mark();
    await draw(desk, [[600, 200], [800, 220], [780, 350]]);
    await desk.locator('dialog input[name=name]').fill('E2E');
    await submit(desk);
    await desk.locator('#view .row', { hasText: 'E2E' }).waitFor();
    // A tap on it says what it is, and it can be taken right there.
    await desk.waitForTimeout(800);
    await desk.mouse.click(745, 250);
    await desk.locator('dialog h2', { hasText: 'E2E' }).waitFor();
    await shot(desk, 'desktop-5-area');
    await desk.locator('dialog [data-act=claim][data-v=taken]').click();
    await desk.locator('dialog[open]').waitFor({ state: 'detached' });
    for (let i = 0; i < 20 && !(await state()).areas.some((x) => x.name === 'E2E' && x.mine); i++) await desk.waitForTimeout(200);
    await desk.waitForTimeout(500);
    await desk.mouse.click(745, 250);
    await desk.locator('dialog [data-act=start]').waitFor();
    await shot(desk, 'desktop-5-area-mine');
    await desk.locator('dialog [data-act=claim][data-v=open]').click();
    await desk.locator('dialog[open]').waitFor({ state: 'detached' });
    // A rectangle is there at once; its corners are pulled, and it can be turned. Not everything on the map is searched.
    const pull = async (page, handle, dx, dy) => { const b = await handle.boundingBox(), x = b.x + b.width / 2, y = b.y + b.height / 2; await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x + dx, y + dy, { steps: 6 }); await page.mouse.up(); };
    const size = () => desk.locator('#placing p').innerText();
    await mark();
    await act(desk, 'shape', '[data-id="rect"]').click();
    await desk.locator('.handle').nth(5).waitFor();
    const first = await size(), corners = desk.locator('.handle:has(.corner)'), still = await corners.nth(0).boundingBox();
    await pull(desk, corners.nth(2), 60, -50);
    assert.notEqual(await size(), first);
    const after0 = await corners.nth(0).boundingBox();
    assert.ok(Math.hypot(after0.x - still.x, after0.y - still.y) < 2, 'the opposite corner stays');
    const flat = await size();
    await pull(desk, desk.locator('.handle:has(.small)'), 90, 40);
    assert.equal(await size(), flat, 'turning does not change the size');
    await shot(desk, 'desktop-5-rectangle');
    await act(desk, 'shape', '[data-id="circle"]').click();
    await pull(desk, desk.locator('.handle:has(.corner)'), -60, 0);
    await shot(desk, 'desktop-5-circle');
    await act(desk, 'place-ok').click();
    await desk.locator('dialog .kinds label', { has: desk.locator('[value=danger]') }).click();
    await desk.locator('dialog input[name=name]').fill('E2E mine');
    await desk.locator('dialog [name=note]').fill('Open shafts');
    await shot(desk, 'desktop-5-zone-form');
    await submit(desk);
    await desk.locator('#zones .row', { hasText: 'E2E mine' }).waitFor();
    assert.equal((await state()).zones[0].polygon.length, 48);
    await shot(desk, 'desktop-5-zone');
    // The team decides what the others see; somebody's own choice comes first, unless it is always shown.
    await act(desk, 'manage').click(); await act(desk, 'settings').click(); await act(desk, 'privacy').click();
    await desk.locator('dialog summary').click();
    await act(desk, 'layers-team').click();
    await desk.locator('dialog [name=zones]').selectOption('must');
    await desk.locator('dialog [name=pins]').selectOption('on');
    await shot(desk, 'desktop-5-team-layers');
    await submit(desk);
    await desk.locator('dialog[open]').waitFor({ state: 'detached' });
    await phone.waitForTimeout(1500);
    await act(phone, 'layers').click();
    assert.equal(await phone.locator('dialog [name=zones]').isDisabled(), true);
    assert.equal(await phone.locator('dialog [name=pins]').isChecked(), false, 'they had switched it off themselves');
    await shot(phone, 'phone-8-layers-set');
    await act(phone, 'layers-back').click();
    await act(phone, 'layers').click();
    assert.equal(await phone.locator('dialog [name=pins]').isChecked(), true);
    await phone.locator('dialog [name=pins]').uncheck();
    await act(phone, 'close').click();
    await act(desk, 'add-ground').click();
    await draw(desk, [[820, 500], [960, 500], [960, 640], [820, 640]]);
    await desk.locator('dialog [name=note]').fill('E2E seniors');
    await desk.locator('dialog [name=people]').fill('9');
    await shot(desk, 'desktop-6-ground');
    await submit(desk);
    await desk.locator('#view .row', { hasText: 'E2E seniors' }).waitFor();
    const after = await state();
    assert.equal(after.areas.length, before.areas.length + 1);
    assert.equal(after.grounds.length, before.grounds.length + 1);
    assert.equal(after.stats.helpers, before.stats.helpers + 9);
    const paper = await open({ viewport: { width: 900, height: 1240 } }, `/paper/${ids[0]}/${after.areas[2].id}`, admin.cookie);
    await paper.locator('#map canvas').waitFor();
    await shot(paper, 'paper-map');
  });
  await step('sharing: picture, text and Facebook link', async () => {
    await tab(desk, 'info');
    await act(desk, 'share').click();
    await desk.locator('.share-img').waitFor();
    assert.match(await desk.locator('dialog a[href*="facebook.com/sharer"]').getAttribute('href'), new RegExp(ids[0]));
    await shot(desk, 'desktop-7-share');
    await act(desk, 'close').click();
  });
  await step('protected mode: a stranger sees neither place nor map until let in', async () => {
    await act(desk, 'manage').click();
    await shot(desk, 'desktop-8-manage');
    await act(desk, 'settings').click();
    await shot(desk, 'desktop-8-settings');
    await act(desk, 'privacy').click();
    await desk.locator('dialog [value=protected] + span').click();
    await shot(desk, 'desktop-8-privacy');
    await submit(desk);
    const guest = await open(devices['Pixel 7'], `/s/${ids[0]}`);
    await guest.locator('.case-mk.vague').waitFor();
    assert.ok(!/Pilisszentkereszt/.test(await guest.locator('#side').innerText()));
    await shot(guest, 'phone-11-protected');
    await act(guest, 'join').click();
    await guest.locator('dialog [name=name]').fill('Gina Guest');
    await submit(guest);
    await tab(desk, 'people');
    await desk.locator('#view .row', { hasText: 'Gina Guest' }).waitFor();
    await shot(desk, 'desktop-9-request');
    await act(desk, 'let-in').click();
    await act(guest, 'start').waitFor();
    await guest.waitForFunction(() => !document.querySelector('.case-mk.vague'));
    await guest.context().close();
    await admin.call('POST', `${caseUrl}/settings`, { place: 0, health: 3, people: 1, ground: 0, reports: 1, chat: 1, review: true, hide_closed: true });
  });
  await step('team dialog and invitation', async () => {
    await tab(desk, 'info');
    await act(desk, 'manage').click();
    await act(desk, 'settings').click();
    await act(desk, 'team').click();
    await shot(desk, 'desktop-10-team');
    await act(desk, 'invite').click();
    await desk.locator('dialog [name=role]').selectOption('moderator');
    const link = await desk.locator('#inv-qr[data-url*="/join/"]').getAttribute('data-url');
    await shot(desk, 'desktop-12-invite');
    await desk.locator('[data-way=sms]').click();
    await desk.locator('[name=sms]').fill('+36 1 555 0123');
    await desk.locator('[data-send=sms]').click();
    await desk.locator('#inv-more .qr').waitFor();
    await desk.locator('[data-way=email]').click();
    await desk.locator('[name=email]').fill('new@example.com');
    await desk.locator('[data-send=email]').click();
    await desk.waitForFunction(() => !document.querySelector('#inv-more').firstChild);
    assert.equal(mails.at(-1).to, 'new@example.com');
    await act(desk, 'close').click();
    const mod = await open(devices['Pixel 7'], new URL(link).pathname, people[1].cookie);
    await submit(mod);
    await mod.locator('[data-act="manage"]').waitFor();
    await mod.context().close();
  });
  await step('register from an invitation, sign out, sign in, reset the password', async () => {
    const { code } = await admin.call('POST', `${caseUrl}/invites`, { role: 'moderator' });
    const p = await open(devices['iPhone 14'], `/join/${code}`);
    await submit(p);
    await p.locator('dialog [name=name]').fill('Nora New');
    await p.locator('dialog [name=email]').fill('nora@example.com');
    await p.locator('dialog [name=password]').fill('long enough 1');
    await shot(p, 'phone-14-register');
    await submit(p);
    await act(p, 'manage').waitFor();
    await act(p, 'profile').click();
    await shot(p, 'phone-15-profile');
    await act(p, 'devices').click();
    await p.locator('dialog .row').first().waitFor();
    await act(p, 'close').click();
    await act(p, 'profile').click();
    await act(p, 'logout').click();
    await act(p, 'manage').waitFor({ state: 'detached' });
    await p.locator('#view .photo').waitFor();
    await act(p, 'profile').click();
    await p.locator('dialog [name=email]').fill('nora@example.com');
    await p.locator('dialog [name=password]').fill('wrong password');
    await submit(p);
    await p.locator('.err:not(:empty)').waitFor();
    await p.locator('dialog [name=go][value=forgot]').click();
    await p.locator('dialog', { hasNot: p.locator('[name=email]') }).first().waitFor();
    await p.waitForTimeout(500);
    const reset = /\/join\/[\w-]+/.exec(mails.at(-1).text)[0];
    await p.goto(base + reset);
    await p.locator('dialog [name=password]').fill('even longer 22');
    await submit(p);
    await p.locator('dialog[open]').waitFor({ state: 'detached' }).catch(async (e) => { throw new Error(`password dialog stayed open: ${await p.locator('.err').first().textContent()}`, { cause: e }); });
    await p.goto(`${base}/s/${ids[0]}`);
    await act(p, 'manage').waitFor();
    await p.context().close();
  });
  await step('one tap makes a zone of a report; an area to search comes from the same form as a request; the common chat can be off', async () => {
    const pin = (await state()).pins.find((p) => ['sighting', 'clue'].includes(p.type) && p.status !== 'rejected'), zones = (await state()).zones.length;
    await tab(desk, 'pins');
    await desk.locator(`#view [data-act="pin-open"][data-id="${pin.id}"]`).first().click();
    await act(desk, 'pin-zone').click();
    await desk.locator('.handle').nth(1).waitFor();
    await act(desk, 'place-ok').click();
    assert.ok(await desk.locator('dialog .kinds [value=likely]').isChecked());
    await desk.locator('dialog input[name=name]').fill('E2E likely');
    await submit(desk);
    await desk.locator('#zones .row', { hasText: 'E2E likely' }).waitFor();
    const made = (await state()).zones;
    assert.equal(made.length, zones + 1);
    const z = made.find((x) => x.name === 'E2E likely').polygon;
    assert.ok(distance(pin, { lat: z.reduce((n, p) => n + p[0], 0) / z.length, lng: z.reduce((n, p) => n + p[1], 0) / z.length }) < 5, 'around the report');
    await desk.waitForTimeout(600);
    await desk.locator('#view [data-act="need-new"]').click();
    if (await act(desk, 'place-ok').isVisible()) await act(desk, 'place-ok').click();
    await act(desk, 'need-area').click();
    await desk.locator('.handle').nth(1).waitFor();
    await act(desk, 'place-ok').click();
    await desk.locator('dialog [name=text]').fill('E2E field');
    await desk.locator('dialog [name=search]').check({ force: true });
    await shot(desk, 'desktop-10-job');
    await submit(desk);
    await desk.locator('dialog[open]').waitFor({ state: 'detached' });
    const after = await state();
    assert.ok(after.areas.some((a) => a.name === 'E2E field') && !after.needs.some((n) => n.text === 'E2E field'), 'its progress is counted');
    const set = (chat) => admin.call('POST', `${caseUrl}/settings`, { place: 0, health: 3, people: 1, ground: 0, reports: 1, chat, review: true, hide_closed: true });
    await set(3);
    await phone.locator('[data-act="tab"][data-id="chat"]').waitFor({ state: 'detached' });
    await desk.locator('#rail [data-act="channel"]').first().waitFor({ state: 'detached' });
    await shot(desk, 'desktop-10-team-chat');
    await set(1);
    await phone.locator('[data-act="tab"][data-id="chat"]').waitFor();
  });
  await step('chat reaches the other side live', async () => {
    await tab(phone, 'chat');
    await admin.call('POST', `${caseUrl}/messages`, { text: 'ping-123' });
    await phone.getByText('ping-123').waitFor({ timeout: 5000 });
    await shot(phone, 'phone-12-chat');
  });
  await step('"found" goes to the organisers first; they tell everyone, without the place', async () => {
    await people[2].call('POST', `${caseUrl}/pins`, { type: 'found', text: 'secret-spot', lat: home.lat, lng: home.lng });
    await desk.locator('#alert.found').waitFor({ timeout: 5000 });
    await phone.waitForTimeout(1000);
    assert.ok(await phone.locator('#alert').isHidden(), 'searchers do not learn it from an alert');
    await tab(desk, 'pins');
    await desk.locator('#view [data-act="pin-open"]', { hasText: 'secret-spot' }).click();
    await shot(desk, 'desktop-11-found-quiet');
    await act(desk, 'pin-tell').click();
    await submit(desk);
    await phone.locator('#alert.found').waitFor({ timeout: 5000 });
    assert.ok(!(await phone.content()).includes('secret-spot'));
    await desk.locator('#alert.found').waitFor();
    await tab(desk, 'pins');
    await shot(desk, 'desktop-11-found');
    await act(phone, 'home').click();
    await phone.locator('#alert').waitFor({ state: 'hidden' });
    await phone.locator(`#view [data-act="open-case"][data-id="${ids[0]}"]`).click();
    await phone.locator('#alert.found').waitFor();
  });
  await step('poster shows public data only', async () => {
    const poster = await open({ viewport: { width: 900, height: 1240 } }, `/poster/${ids[0]}`, admin.cookie);
    await poster.locator('h1').waitFor();
    assert.ok(!(await poster.content()).includes('555 0102'), 'team-only number stays off the poster');
    await shot(poster, 'poster');
  });
  await step('terms and privacy notice', async () => {
    for (const p of ['terms', 'privacy']) {
      const legal = await open(devices['iPhone 14'], `/${p}`);
      await legal.locator('h2').nth(5).waitFor();
      assert.ok(await legal.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      await shot(legal, `phone-16-${p}`);
      await legal.context().close();
    }
  });
  await step('dark mode and tablet width', async () => {
    await live.step(); // the walkers have been silent for minutes by now
    const dark = await open({ viewport: { width: 1024, height: 768 }, colorScheme: 'dark', deviceScaleFactor: 2 }, `/s/${ids[0]}`, people[0].cookie);
    await dark.locator('.mk .person.live').first().waitFor();
    await shot(dark, 'tablet-dark');
  });
  await step('from a shared link there is no way to the other searches; from the list there is', async () => {
    const shared = await open(devices['iPhone 14'], `/s/${ids[0]}`);
    await shared.locator('#view .photo').waitFor();
    assert.equal(await act(shared, 'home').count(), 0);
    await shot(shared, 'phone-14-shared-link');
    await shared.reload();
    await shared.locator('#view .photo').waitFor();
    assert.equal(await act(shared, 'home').count(), 0);
    await shared.goto(base);
    await shared.locator(`#view [data-act="open-case"][data-id="${ids[0]}"]`).click();
    await act(shared, 'home').waitFor();
    await shared.reload();
    await act(shared, 'home').click();
    await shared.locator('#view [data-act="open-case"]').first().waitFor();
    await shared.context().close();
  });
  await step('the whole site under a path of its own, also without signal', async () => {
    const proxy = http.createServer((q, a) => { // like a real one: takes the path off, and knows nothing outside it
      if (!q.url.startsWith('/find/')) { a.writeHead(404).end(); return; }
      const up = http.request({ port: inner.server.address().port, method: q.method, path: q.url.slice(5), headers: q.headers }, (r) => { a.writeHead(r.statusCode, r.headers); r.pipe(a); });
      up.on('error', () => a.destroy()); q.pipe(up);
    });
    await new Promise((ok) => proxy.listen(0, '127.0.0.1', ok));
    const site = `http://127.0.0.1:${proxy.address().port}/find`, dir = mkdtempSync(path.join(os.tmpdir(), 'search-together-')), inner = await createApp({ dataDir: dir, adminKey: 'e2e', lang, httpsUrl: site });
    await new Promise((ok) => inner.server.listen(0, '127.0.0.1', ok));
    const { admin: boss, ids: [first] } = await seed(`http://127.0.0.1:${inner.server.address().port}`, 'e2e', lang);
    const ctx = await browser.newContext({ locale: lang }), page = await ctx.newPage(), missing = [];
    page.on('response', (r) => { if (r.status() === 404) missing.push(r.url()); });
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(`${site}/`);
    await page.locator(`#view [data-act="open-case"][data-id="${first}"] img`).click();
    await page.waitForURL(`${site}/s/${first}`);
    await page.locator('#view .photo img').waitFor();
    await page.evaluate(() => navigator.serviceWorker.ready);
    await page.reload(); // lets the service worker store the search
    await page.locator('#view .photo img').waitFor();
    await ctx.setOffline(true); await page.reload();
    await page.locator('#head h1', { hasText: /./ }).waitFor();
    await ctx.setOffline(false);
    const { code } = await boss.call('POST', '/api/operators');
    await page.goto(`${site}/join/${code}`);
    await page.locator('dialog[open] form button.btn.big').waitFor();
    await page.goto(`${site}/poster/${first}`);
    await page.locator('.mid img').waitFor();
    assert.deepEqual(missing, [], 'nothing is asked for outside the path');
    await ctx.close(); proxy.closeAllConnections(); proxy.close(); await inner.close(); rmSync(dir, { recursive: true, force: true });
  });
  await step('no sideways scrolling, even with large text on a small phone', async () => {
    const small = await open({ ...devices['iPhone SE'], viewport: { width: 320, height: 568 } }, `/s/${ids[0]}`, people[0].cookie);
    await small.addStyleTag({ content: 'html { font-size: 130%; }' });
    await tab(small, 'areas').catch(async () => { await small.locator('#grip').click(); await tab(small, 'areas'); });
    await shot(small, 'phone-13-large-text');
    assert.ok(await small.evaluate(() => document.querySelector('#view').scrollWidth <= document.querySelector('#view').clientWidth + 1));
  });
  await step('the track of another GPS is added from a file', async () => {
    const before = (await admin.call('GET', `${caseUrl}/cells`)).length, from = Date.now() - 86400_000;
    const points = Array.from({ length: 40 }, (_, i) => `<trkpt lat="${home.lat + 0.012}" lon="${home.lng + i * 1e-4}"><time>${new Date(from + i * 6000).toISOString()}</time></trkpt>`).join('');
    await act(desk, 'manage').click();
    await act(desk, 'settings').click();
    await act(desk, 'add-track').click();
    await desk.locator('dialog [name=gpx]').setInputFiles({ name: 'dog.gpx', mimeType: 'application/gpx+xml', buffer: Buffer.from(`<gpx xmlns="http://www.topografix.com/GPX/1/1"><trk><trkseg>${points}</trkseg></trk></gpx>`) });
    await shot(desk, 'desktop-12b-track');
    await desk.locator('dialog [name=gpx]').dispatchEvent('cancel', { bubbles: true });
    assert.ok(await desk.locator('dialog[open]').isVisible(), 'dismissing the file picker keeps the form');
    await submit(desk);
    await desk.locator('dialog').waitFor({ state: 'hidden' });
    const added = (await admin.call('GET', `${caseUrl}/cells`)).length - before;
    assert.ok(added > 15, `${added} squares added`);
  });
  await step('a second tab continues the tracking, the first one lets go', async () => {
    const one = await open(devices['iPhone 14'], `/s/${ids[0]}`, people[1].cookie);
    await act(one, 'start').click();
    await submit(one);
    await act(one, 'stop').waitFor();
    const two = await one.context().newPage();
    await two.goto(`${base}/s/${ids[0]}`);
    await act(two, 'stop').waitFor();
    await act(one, 'start').waitFor({ state: 'attached' });
    await two.waitForTimeout(9000);
    assert.equal(await two.evaluate(() => JSON.parse(localStorage.getItem('jobs')).length), 1, 'the first tab must not erase it');
    await one.context().close();
  });
  await step('close with a backup, check the saved file, delete from the server', async () => {
    await act(desk, 'manage').click();
    await act(desk, 'close-case').click();
    await desk.locator('dialog [name=backup]').waitFor();
    await shot(desk, 'desktop-13-close');
    await desk.locator('dialog [name=end][value=dead]').click();
    await desk.locator('dialog .btn.red').click();
    await desk.waitForFunction(() => document.querySelector('dialog .err')?.textContent);
    assert.equal((await state()).case.status, 'active', 'not before the family has been told');
    await act(desk, 'close').click();
    await act(desk, 'manage').click();
    await act(desk, 'close-case').click();
    await desk.locator('dialog [value=alive]').click();
    await desk.locator('dialog .btn.red').click(); // it asks once more
    const [file] = await Promise.all([desk.waitForEvent('download'), desk.locator('dialog a[download]').click()]);
    const saved = path.join(dataDir, 'saved.zip');
    await file.saveAs(saved);
    assert.equal(await desk.locator('#b-delete').count(), 0);
    await desk.locator('#b-file').setInputFiles(saved);
    await desk.locator('#b-delete').waitFor();
    await shot(desk, 'desktop-14-backup');
    await desk.locator('#b-delete').click();
    await desk.locator('dialog .btn.red').click();
    await desk.locator('#view .empty').waitFor();
    assert.equal(await desk.locator('[data-act="open-case"]').count(), 0, 'from a link of one search the others never show');
    await desk.goto(base);
    // The operator can still bring it back.
    await desk.locator(`#view [data-act="restore"][data-id="${ids[0]}"]`).waitFor();
    assert.equal(await desk.locator(`#view [data-act="open-case"][data-id="${ids[0]}"]`).count(), 0);
    await shot(desk, 'desktop-15-deleted');
    await act(desk, 'restore').click();
    await desk.locator(`#view [data-act="open-case"][data-id="${ids[0]}"]`).waitFor();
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
