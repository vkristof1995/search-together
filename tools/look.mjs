// Quick look: screenshots of a running server. Usage: node tools/look.mjs <base> <case id> [out folder]
import { mkdirSync } from 'node:fs';
import { chromium, devices } from 'playwright-core';
const [base, id, out = 'shots/look'] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
const b = await chromium.launch({ channel: 'chrome' });
const go = async (name, opts, url, tab) => {
  const p = await (await b.newContext({ locale: 'hu', ...opts })).newPage();
  p.on('pageerror', (e) => console.log(name, 'ERR', e.message));
  p.on('console', (m) => m.type() === 'error' && console.log(name, m.text()));
  await p.goto(base + url);
  await p.waitForTimeout(5000);
  if (tab) { await p.locator(`[data-act=tab][data-id=${tab}]`).first().click(); await p.waitForTimeout(2500); }
  await p.screenshot({ path: `${out}/${name}.png` });
};
const desk = { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 };
await go('phone-home', devices['iPhone 14'], '/');
await go('phone-case', devices['iPhone 14'], `/s/${id}`);
await go('desk', desk, `/s/${id}`);
await go('desk-dark-areas', { ...desk, colorScheme: 'dark' }, `/s/${id}`, 'areas');
await b.close();
