import { lang, t } from './i18n.js';
import { $, PINS, ROOT, S, ZONES, api, html, icon, isAdmin, isStaff, km, matches, old, route, toast, uploadPhoto, channel, hasChat, mustJoin, ultra, when, who, wide } from './core.js';
import * as V from './views.js';
import * as D from './dialogs.js';
import * as M from './map.js';
import { flush, forgetLeft, gpsProblem, left, locate, resume, start, stop, track, waiting } from './track.js';
import { drawCard } from './card.js';
import { duty, followDuty, myJob } from './duty.js';
import { GRID, crosses, inPolygon } from '../geo.js';
import { dismiss, flushOutbox, forget, outbox, recount, send, vital } from './outbox.js';
import { inbox, loadInbox } from './inbox.js';
import { choose, focus, follow, forgetChoice, narrow, ownTask, setLayers, showAll, sign } from './layers.js';

// ---- rendering ----
const put = (sel, content) => {
  const el = $(sel), next = Array.isArray(content) ? content.join('') : String(content ?? '');
  if (el.last !== next) { el.last = next; el.innerHTML = next; }
};
// What stands beside the map on a big screen. Each can be hidden, and stays so on this computer.
const kept = (k, usual) => { const v = localStorage.getItem(k); return v === null ? usual : v === '1'; };
S.rail = kept('rail', true); S.side = kept('side', true); S.filters = kept('filters', false); S.legend = kept('legend', true);
const keep = (k, on) => { S[k] = on; localStorage.setItem(k, on ? '1' : '0'); draw(); };
const chatVisible = () => hasChat() && (ultra.matches ? S.rail : S.view === 'chat');
let focused;
function draw() {
  const has = !!S.data;
  document.body.classList.toggle('case', has);
  if (S.view === 'chat' && (ultra.matches || (has && !hasChat()))) S.view = 'info';
  put('#head', V.head()); put('#controls', V.controls()); put('#tabs', V.tabs());
  drawMain();
  const chat = $('#chat'), parent = ultra.matches ? $('#rail') : $('#side');
  if (chat.parentNode !== parent) parent.append(chat);
  chat.hidden = !chatVisible();
  $('#view').hidden = has && S.view === 'chat';
  $('#rail').hidden = !hasChat() || !ultra.matches || !S.rail;
  $('#side').hidden = has && wide.matches && !S.side;
  $('#fold').hidden = !has || !wide.matches; put('#fold', html`<button class="circle glass" data-act="side" aria-expanded="${String(S.side)}" aria-label="${S.side ? t('Hide') : t('Details')}" title="${S.side ? t('Hide') : t('Details')}">${icon(S.side ? 'panel-left-close' : 'panel-left-open')}</button>`);
  $('#signs').hidden = !has || !wide.matches || !!focus();
  if (!$('#signs').hidden) { put('#signs', V.signs()); $('#signs').classList.toggle('named', S.legend); }
  $('#filters').hidden = !has || !wide.matches || !S.filters;
  if (!$('#filters').hidden) put('#filters', html`<header><h2>${t('Map layers')}</h2><button class="mini" data-act="filters-off" aria-label="${t('Hide')}">${icon('x')}</button></header><div class="body">${D.filters(true)}</div>`);
  for (const [k, sel] of [['side', '#side'], ['rail', '#rail'], ['filter', '#filters']]) document.body.classList.toggle(`no-${k}`, $(sel).hidden);
  if (!has) put('#view', S.caseId ? '' : V.home());
  else if (S.view !== 'chat') {
    const opened = !!$('#view details[open]');
    // Typing in the search box must survive a live update.
    const q = document.activeElement?.name === 'query' ? document.activeElement.selectionStart : null;
    put('#view', focus() ? V.whom() : V.VIEWS[S.view]());
    if (q !== null) { const box = $('[name=query]'); box?.focus(); box?.setSelectionRange(q, q); }
    if (opened && $('#view details')) $('#view details').open = true;
  }
  drawChat();
  layoutSheet();
  followDuty();
  const key = focus()?.ids.values().next().value ?? null;
  if (key !== focused) { // taken on, done, or everything is wanted again: the whole map changes
    const first = key && focused === undefined; focused = key; drawMap();
    if (key && !first) { S.open = false; const o = ownTask(); if (o?.x.polygon) M.fit(o.x.polygon, 17); else if (myJob()) toNeed(myJob(), 16); layoutSheet(); }
  }
  document.title = has ? `${S.data.case.name} · ${t('Search Together')}` : t('Search Together');
}
function drawMain() {
  put('#main', V.main());
  if (!$('#pocket').hidden) put('#pocket', pocketView());
}
// The sheet rests at one of three heights on phones; on desktops it is a sidebar.
const heights = () => {
  const small = $('#grip').offsetHeight + $('#head').offsetHeight + $('#main').offsetHeight;
  return [small, Math.max(small + 120, innerHeight * 0.58), innerHeight - 70];
};
function layoutSheet() {
  const side = $('#side'), shut = !wide.matches && !S.open;
  if (wide.matches) side.style.removeProperty('--h');
  else side.style.setProperty('--h', `${heights()[!S.open ? 0 : S.full ? 2 : 1]}px`);
  for (const sel of ['#tabs', '#view', '#chat']) $(sel).inert = shut && !(sel === '#chat' && ultra.matches);
}
function drawChat() {
  if (!chatVisible()) return;
  const box = $('#messages'), atEnd = box.scrollHeight - box.scrollTop - box.clientHeight < 80;
  put('#channels', V.channels());
  const before = box.last;
  put('#messages', html`${V.messages()}${V.queued()}`);
  put('#pinned', V.pinned());
  const why = channel() === 'staff' ? '' : V.silenced();
  $('#composer').hidden = !S.data.can.chat || !!why;
  $('#silenced').hidden = !S.data.can.chat || !why; put('#silenced', why);
  if (!$('#composer').firstChild) put('#composer', V.composer());
  if (box.last !== before && atEnd) requestAnimationFrame(() => { box.scrollTop = box.scrollHeight; });
  if (!document.hidden) {
    const what = channel() === 'staff' ? 'staff' : 'chat', seen = Math.max(0, ...S.data.messages.filter((m) => m.staff === (what === 'staff')).map((m) => m.t));
    if (S.me && seen > (S.data.read[what] ?? 0)) { S.data.read[what] = seen; put('#tabs', V.tabs()); api('POST', `/api/cases/${S.caseId}/read`, { with: what, t: seen }).catch(() => {}); }
  }
}
const drawOnly = () => { const o = S.only, a = S.data && S.area; const join = !o && mustJoin(), find = S.data && S.me && V.finder(); $('#only').hidden = !o && !a && !join && !find; put('#only', html`${find || ''}${join ? html`<button data-act="profile">${icon('user-plus')}<span>${t('Join to see the searchers and reports')}</span></button>` : ''}${a ? html`<button data-act="area-off" title="${t('The whole map again')}">${icon('move')}<span>${t('Only this area')}</span>${icon('x')}</button>` : ''}${o ? html`<button data-act="only-off" title="${t('Show everything')}">${icon('list-filter')}<span>${o.label ?? o.name ? o.label ?? t('Only {name} on the map', { name: o.name }) : t('Only {n} on the map', { n: o.ids.size })}</span>${icon('x')}</button>` : ''}`); };
// What stands at the top of the map moves below an alarm.
new ResizeObserver(([e]) => document.body.style.setProperty('--a', e.target.hidden ? '0px' : `${e.target.offsetHeight + 8}px`)).observe($('#alert'));
const drawMap = () => { follow(); drawOnly(); put('#controls', V.controls()); M.drawOverview(openCase); M.drawCase(); M.drawPins(showPin); M.drawAreas(showArea); M.drawZones(showZone); M.drawFilter(); M.drawGrounds(); M.drawPeople(showPerson); drawHelpers(); M.heat.soon(); };

// The map goes to something: it must be there, also when the filter leaves it out.
const see = (sort, id) => { S.opened = `${sort} ${id}`; };
function showTab(view, open = true) {
  S.view = view; S.open = open; S.pick = null;
  if (view === 'chat') S.full = true;
  draw(); drawMap();
  if (view === 'chat') requestAnimationFrame(() => { $('#messages').scrollTop = 1e9; });
  else $('#view').scrollTop = 0;
}
const showPin = (id) => { const p = S.data.pins.find((x) => x.id === id); if (p) D.pin(p); };
const showZone = (id) => { const z = !placing && S.data?.zones?.find((x) => x.id === id); if (z) D.zone(z); };
const showArea = (id) => { const a = !placing && S.data?.areas.find((x) => x.id === id); if (a) D.area(a); };
const showPerson = () => { if (!placing) showTab('people'); };
function findOffers(query) {
  S.query = query;
  if ($('[name=query]').value !== query) $('[name=query]').value = query;
  put('#offer-chips', V.offerChips()); put('#offers', V.offerList());
  drawHelpers();
  const hits = S.data.offers.filter((o) => query && matches(o, query));
  if (hits.length && wide.matches) M.fit([[S.data.case.seen_lat, S.data.case.seen_lng], ...hits.map((o) => [o.lat, o.lng])], 14);
}
const showNeed = (id) => { const n = S.data?.needs.find((x) => x.id === id); if (n && !placing) { if (isStaff()) D.need(n); else if (n.mine?.status !== 'accepted') ACT['need-take'](id); } };
const toNeed = (n, zoom) => (n.polygon ? M.fit(n.polygon, 17) : M.goTo(n.lat, n.lng, zoom));
// Opens what a notification is about, in the middle of the map. What is gone or not for this person leaves the search open.
function showAbout({ kind, id }) {
  const sort = { need: 'needs', offer: 'offers', pin: 'pins', area: 'areas', zone: 'zones', walk: 'people' }[kind];
  if (sort) see(sort, id);
  const d = S.data, find = (list) => list?.find((x) => x.id === id), go = (view, map) => { if (view === 'people' && isStaff()) S.crew = kind === 'walk' || kind === 'join' ? 'ground' : 'offers'; showTab(view, !map); map?.(); };
  const x = { need: () => find(d.needs), offer: () => find(d.offers), pin: () => find(d.pins), area: () => find(d.areas), task: () => find(d.tasks), zone: () => find(d.zones), ground: () => find(d.grounds), walk: () => find(d.searchers), join: () => isStaff() }[kind]?.();
  if (kind === 'chat' || kind === 'team_chat') ACT['inbox-chat'](kind === 'chat' ? 'all' : 'staff');
  else if (!x) showTab('info');
  else if (kind === 'need') { go(isStaff() ? 'people' : 'areas', () => toNeed(x, 15)); showNeed(id); }
  else if (kind === 'offer') { go(isStaff() ? 'people' : 'info', () => M.goTo(x.lat, x.lng, 14)); if (isStaff()) showOffer(id); }
  else if (kind === 'pin') { go('pins', x.hidden ? null : () => M.goTo(x.lat, x.lng, 16)); if (!x.hidden) showPin(id); }
  else if (kind === 'area' || kind === 'zone' || kind === 'ground') { go('areas', () => M.fit(x.polygon, 17)); if (kind === 'area') showArea(id); if (kind === 'zone') showZone(id); }
  else if (kind === 'walk') go('people', () => M.goTo(x.lat, x.lng));
  else showTab(kind === 'task' ? 'areas' : 'people');
}
const showOffer = (id, guest) => (guest ? showNeed(id) : D.offer(S.data.offers.find((o) => o.id === id)));
let wanted = null; // the place the open form is about
const sendTo = async (id, pos, polygon) => {
  wanted = pos;
  const sent = await D.needForm(pos, !polygon && S.data.areas.find((a) => a.status === 'open' && inPolygon(pos.lat, pos.lng, a.polygon)), S.data.offers.find((o) => o.id === id), polygon);
  if (sent && !sent.area) toast(t('We are looking for somebody. You can follow it here.'));
};
const drawHelpers = () => M.drawOffers(showOffer, sendTo);
M.onNeed(showNeed);

// ---- data ----
let es = null, lastPing = 0, failed = false;
async function loadOverview() {
  if (S.solo) return;
  const [list, config] = await Promise.all([api('GET', '/api/overview', undefined, S.lost).catch(() => null), api('GET', '/api/config').catch(() => S.config)]);
  S.lost = !list || old.has(list); // no answer does not mean that nobody is missing
  S.overview = list ?? S.overview; S.config = config;
  if (!S.caseId) M.drawOverview(openCase);
  if (!S.caseId) draw();
}
const named = (c) => { c.name ||= t('Closed search'); return c; }; // the name is not public any more

// Keeps the link preview picture up to date; the server drops it whenever the public data changes.
let drawing = false;
async function ensureCard() {
  const id = S.caseId;
  if (drawing || !isStaff() || S.data.case.card || S.data.case.status !== 'active') return;
  drawing = true;
  try {
    const { case: c } = await api('GET', `/api/cases/${id}/public`);
    await api('POST', `/api/cases/${id}/card`, { photo: await uploadPhoto(await drawCard(c, true)) });
  } catch (e) { console.warn('No link preview picture:', e.message); } finally { drawing = false; }
}
// Live updates that arrive while the search is loading wait here, and are applied on top of what was loaded.
let held = null, loading = 0;
async function loadCase(now) {
  const id = S.caseId, url = `/api/cases/${id}`;
  held ??= []; loading++;
  try {
    const [data, cells, searchers] = await Promise.all([url, `${url}/cells`, `${url}/searchers`].map((u) => api('GET', u, undefined, now)));
    if (S.caseId !== id) return;
    S.stale = [data, cells, searchers].some((x) => old.has(x));
    S.data = Object.assign(data, { searchers, needs: data.needs ?? [], direct: data.direct ?? [], read: data.read ?? {} }); // a copy saved by an older version has none
    named(data.case); setLayers();
    S.cells.clear(); M.addCells(cells);
    drawMap(); draw(); drawAlert(); ensureCard();
    if (!S.stale && track.on?.caseId === id && track.on.sid && !data.mine.includes(track.on.sid)) flush(true).catch((e) => console.error(e));
  } finally {
    if (!--loading) { const list = held; held = null; for (const fn of list) fn(); }
  }
}
// The search may have been deleted in the meantime.
const reload = () => loadCase(true).then(() => { if (!S.fitted && S.data) { S.fitted = true; M.fitCase(); } }).catch(async (e) => { if (e.code === 404) { toast(e.message, true); await openCase(null); } else { S.stale = true; draw(); } })
  .then(() => { if (es?.readyState !== EventSource.OPEN) setOnline(!S.stale); }); // only an ordinary request tells whether the server can be reached
// Some networks cut or block the live stream while everything else works. Then it is asked for now and then.
let asking = null;
const askInstead = (ms) => { asking ??= setTimeout(async () => { asking = null; if (!S.caseId || es?.readyState === EventSource.OPEN) return; await reload(); askInstead(20_000 + Math.random() * 10_000); }, ms); };
// After an outage thousands of phones come back at once, so each waits a little longer every time, and none at the same moment.
let tries = 0, nextTry = 0;
const pause = () => Math.min(30_000, 4000 * 2 ** tries) * (0.5 + Math.random() / 2);
setInterval(() => { if (S.caseId && (S.stale || !S.data) && !loading && Date.now() >= nextTry) reload().then(() => { tries = S.stale || !S.data ? tries + 1 : 0; nextTry = Date.now() + pause(); }); }, 2000);
const mapped = new Set();
async function openCase(id, push = true) {
  placing?.done(null); D.closeDialog();
  es?.close(); es = null;
  Object.assign(S, { caseId: id, data: null, stale: false, fitted: false, weather: null, channel: 'all', view: 'info', open: !id, full: false, query: '', more: new Set(), only: null, area: null, opened: null });
  S.cells.clear();
  drawAlert(); // the bar of the previous search must not stay
  // Whoever came from the list can go back to it, also after a reload. From a shared link there is nothing to go back to.
  if (S.solo) { if (id) history.replaceState(null, '', `${ROOT}s/${id}`); } else if (push) history.pushState({ list: true }, '', id ? `${ROOT}s/${id}` : ROOT);
  if (!id) { drawMap(); draw(); fitHome(); await loadOverview(); return; }
  connect(); // first, so that nothing is missed between loading and listening
  try { await loadCase(); } catch (e) { if (S.caseId !== id) return; toast(e.message, true); if (e.code === 404) await openCase(null); return; }
  if (S.caseId !== id) return;
  // Someone arriving through a shared link first needs to see who is missing.
  if (!S.me && !wide.matches) { S.open = true; draw(); }
  M.fitCase(); S.fitted = true;
  // The map around it, so that it is there when the signal is gone. Once for each search, and not where people pay for every megabyte.
  if (!S.stale && S.data.case.status === 'active' && !mapped.has(id) && !navigator.connection?.saveData) { mapped.add(id); M.saveMapAround({ lat: S.data.case.seen_lat, lng: S.data.case.seen_lng }); }
  api('GET', `/api/cases/${id}/weather`).then((r) => { if (S.caseId === id) { S.weather = r.weather; draw(); } }).catch(() => {});
}
const fitHome = () => M.fit(S.overview.filter((c) => c.status === 'active' && !c.deleted_t).map((c) => [c.seen_lat, c.seen_lng]), 12);
const setOnline = (v) => { if (S.online !== v) { S.online = v; draw(); if (v) { flush(); flushOutbox(); } } };

function connect() {
  es?.close();
  if (!S.caseId) return;
  const src = new EventSource(`${ROOT}api/cases/${S.caseId}/stream`);
  es = src; lastPing = Date.now();
  const on = (name, fn) => src.addEventListener(name, (e) => {
    const data = JSON.parse(e.data), run = () => { if (es === src && S.data) fn(data); };
    if (held && name !== 'ping') held.push(run);
    if (!held || name === 'ping' || name === 'pins') run(); // a call for help is shown at once
  });
  let first = true;
  src.onopen = () => { clearTimeout(asking); asking = null; setOnline(true); if (!first || failed) reload(); first = failed = false; };
  src.onerror = () => { failed = true; askInstead(pause()); if (src.readyState === EventSource.CLOSED) setTimeout(() => { if (es === src) connect(); }, 2 * pause()); };
  on('ping', () => { lastPing = Date.now(); setOnline(true); });
  on('cells', M.addMoved);
  on('moved', ({ t: at, set, gone, origin, at: list }) => {
    const rows = new Map(S.data.searchers.map((s) => [s.n, s]));
    for (const n of gone) rows.delete(n);
    for (const s of set) rows.set(s.n, s);
    for (let i = 0; i < list.length; i += 4) {
      const s = rows.get(list[i]);
      if (s) Object.assign(s, { lat: (origin[0] + list[i + 1]) / 1e5, lng: (origin[1] + list[i + 2]) / 1e5, meters: list[i + 3], t: at });
    }
    S.data.searchers = [...rows.values()];
    M.drawPeople(showPerson); draw();
  });
  on('searchers', (d) => { S.data.searchers = d; M.drawPeople(showPerson); draw(); });
  for (const k of ['stats', 'resources', 'tasks', 'team', 'rules', 'mutes']) on(k, (d) => { S.data[k] = d; draw(); });
  on('case', (d) => { if (d.notice_t !== S.data.case.notice_t) S.heard = false; S.data.case = named(d); setLayers(); drawMap(); draw(); ensureCard(); });
  on('settings', (d) => { S.data.settings = d; });
  on('grounds', (d) => { S.data.grounds = d; M.drawGrounds(); draw(); });
  on('pins', (d) => { S.data.pins = d; if (S.pick) S.pick = new Set([...S.pick].filter((id) => d.some((p) => p.id === id && !p.same_as))); M.drawPins(showPin); draw(); drawAlert(); });
  on('zones', (d) => { S.data.zones = d; M.drawZones(showZone); draw(); });
  on('areas', (d) => { S.data.areas = d; M.drawAreas(showArea); draw(); });
  on('needs', (d) => {
    // Whoever is on the way has to hear that they can turn round, unless they said so themselves.
    const was = myJob()?.mine;
    if (was?.status === 'accepted' && !was.checking && was.id !== answered && !d.some((n) => n.mine?.id === was.id && n.mine.status === 'accepted')) toast(t('The team called it off. You are not needed there any more.'), true);
    S.data.needs = d; drawHelpers(); draw();
  });
  on('order-at', ({ id, lat, lng, t: at }) => { const p = S.data.needs.flatMap((n) => n.people ?? []).find((x) => x.id === id); if (p) { Object.assign(p, { lat, lng, at_t: at }); drawHelpers(); draw(); } });
  on('offers', (d) => { S.data.offers = d; drawHelpers(); draw(); });
  on('offer-at', ({ id, lat, lng, t: at }) => { const o = S.data.offers.find((x) => x.id === id); if (o) { Object.assign(o, { lat, lng, at_t: at }); drawHelpers(); draw(); } });
  on('message', (m) => { if (!S.data.messages.some((x) => x.id === m.id)) S.data.messages.push(m); draw(); });
  on('direct', (m) => { if (!S.data.direct.some((x) => x.id === m.id)) S.data.direct.push(m); S.data.can.direct = true; readTalk(); freshInbox(0); draw(); });
  on('undirect', ({ id }) => { S.data.direct = S.data.direct.filter((m) => m.id !== id); D.drawTalk(); freshInbox(0); });
  on('read', ({ with: what, t: at }) => { S.data.read[what] = Math.max(at, S.data.read[what] ?? 0); freshInbox(0); draw(); });
  on('notice', () => freshInbox(3000));
  on('unmessage', ({ id }) => { S.data.messages = S.data.messages.filter((m) => m.id !== id); draw(); });
  on('alert', () => navigator.vibrate?.([300, 100, 300, 100, 300]));
  on('reload', () => reconnect());
}
// Many people hear of the same thing in the same moment, so not everybody asks for it at once.
let inboxTimer = null;
function freshInbox(within) {
  clearTimeout(inboxTimer);
  inboxTimer = setTimeout(async () => {
    const before = new Set(inbox.notices.map((n) => n.id));
    await loadInbox();
    if (D.inboxOpen()) { for (const n of inbox.notices) if (!n.read && !before.has(n.id)) inbox.fresh.add(n.id); D.drawInbox(); readNotices(); }
    draw();
  }, Math.random() * within);
}
const readNotices = () => { const n = inbox.notices; if (inbox.tab === 'notices' && inbox.unread.notices) api('POST', '/api/me/notices/read', { until: Math.max(...n.map((x) => x.t)) }).catch(() => {}); };
function readTalk() {
  const at = D.drawTalk(), id = D.talkWith;
  if (at && !document.hidden && at > (S.data.read[id] ?? 0)) { S.data.read[id] = at; api('POST', `${url()}/read`, { with: id, t: at }).then(() => freshInbox(0)).catch(() => {}); }
}
const reconnect = () => { if (!S.caseId) return; connect(); reload(); freshInbox(1000); };
setInterval(() => { if (S.caseId && Date.now() - lastPing > 40_000) reconnect(); }, 10_000);
setInterval(() => { if (document.hidden) return; if (S.caseId) draw(); else { loadOverview(); freshInbox(0); } }, 30_000);
document.addEventListener('visibilitychange', () => { if (!document.hidden && Date.now() - lastPing > 20_000) reconnect(); });
addEventListener('offline', () => setOnline(false));

// Emergency bar at the top until someone settles it.
const muted = new Set();
function drawAlert() {
  const all = S.data?.pins.filter((x) => (x.status === 'open' ? x.type === 'sos' || x.type === 'found' : x.type === 'sos' && x.status === 'verified') && !x.mine && !muted.has(x.id) && Date.now() - x.t < 12 * 3600_000) ?? [], p = all.find((x) => x.type === 'sos') ?? all[0]; // whoever needs help comes first
  // One's own that nobody has received; but one that will not go out by itself must not hide somebody else's.
  if (outbox.unheard && !(outbox.stuck && p?.type === 'sos')) {
    $('#alert').hidden = false; $('#alert').className = 'sos';
    put('#alert', html`${icon('siren')}<b>${outbox.stuck ? t('This could not be delivered, so nobody knows about it. Call 112!') : t('This has not been sent yet, so nobody knows about it. Call 112!')}</b>${outbox.asleep && S.online ? html`<button class="btn sm" data-act="${S.me ? 'sign-in' : 'me-again'}">${t('Sign in')}</button>` : ''}<a class="btn sm" href="tel:112">${t('Call 112')}</a>${outbox.stuck ? html`<button class="mini" data-act="unheard-ok" aria-label="${t('Hide')}">${icon('x')}</button>` : ''}`);
    return;
  }
  const waits = !p && !muted.has('left') && (outbox.left || left());
  $('#alert').hidden = !p && !waits;
  if (waits) {
    $('#alert').className = 'left';
    put('#alert', html`<b>${t('Something here was not sent, because its sender is signed out. Sign in and it goes.')}</b><button class="btn sm" data-act="sign-in">${t('Sign in')}</button><button class="mini" data-act="left-no" aria-label="${t('Hide')}">${icon('x')}</button>`);
  }
  if (!p) return;
  $('#alert').className = p.type;
  put('#alert', html`${icon(PINS[p.type].icon)}<b>${p.type === 'sos' ? t('{who} needs help', { who: who(p.author) ?? t('A searcher') }) : p.quiet ? t('Found? Only the organisers know') : t('Someone reported finding them')}${all.length > 1 ? ` (+${all.length - 1})` : ''}</b>
    ${p.phone ? html`<a class="btn sm" href="tel:${p.phone.replace(/[^+\d]/g, '')}">${t('Call')}</a>` : ''}${p.hidden ? '' : html`<button class="btn sm" data-act="pin-goto" data-id="${p.id}">${t('Show')}</button>`}<button class="mini" data-act="mute" data-id="${p.id}" aria-label="${t('Hide')}">${icon('x')}</button>`);
}

const filter = (name, on) => {
  if (name === 'grouped') { M.setGrouped(on); return; }
  if (name === 'base') { M.setSatellite(!!on); return; }
  choose(name, on); draw(); drawMap();
};
$('#filters').addEventListener('change', (e) => filter(e.target.name, e.target.type === 'checkbox' ? e.target.checked : e.target.value));

// ---- picking a place on the map ----
let placing = null;
function place(text, from) {
  placing?.done(null);
  document.body.classList.add('placing');
  $('#placing').hidden = false; $('#cross').hidden = false;
  if (from) M.jumpTo(from.lat, from.lng, 16, cross());
  put('#placing', html`<p>${text}</p><div><button class="btn" data-act="place-no">${t('Cancel')}</button><button class="btn solid" data-act="place-ok">${t('Here')}</button></div>`);
  return new Promise((ok) => {
    placing = { done: (v) => { placing = null; document.body.classList.remove('placing'); $('#placing').hidden = true; $('#cross').hidden = true; ok(v); } };
  });
}
// It stands a little above the middle of the map, where the thumb does not cover it.
const cross = () => { const r = $('#cross').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; };
const crossPos = () => { const { x, y } = cross(); return M.atPixel(x, y); };
// limit: km². what: what comes next, for the button.
// at: where it starts. point: a point will do too, then save gets no outline. then: what to show afterwards.
const middle = (pts) => ({ lat: pts.reduce((n, p) => n + p[0], 0) / pts.length, lng: pts.reduce((n, p) => n + p[1], 0) / pts.length });
async function outline(save, limit, { at, point, then = () => showTab('areas'), label = t('Done') } = {}) {
  S.open = false; draw();
  let kind = point ? 'point' : at ? 'circle' : 'rect';
  const SHAPES = [...(point ? [['point', t('Point')]] : []), ['rect', t('Rectangle')], ['circle', t('Circle')], ['free', t('Draw')]];
  const show = ({ pts, km2, w, h, r }) => {
    const n = pts.length, big = km2 > limit, area = `${km2.toLocaleString(lang, { maximumFractionDigits: km2 < 0.1 ? 3 : km2 < 10 ? 2 : 0 })} km²`;
    $('#cross').hidden = kind !== 'point';
    const size = kind === 'point' ? t('Drag the map to where help is needed.') : big ? t('The area is too large (max. {max} km²).', { max: limit }) : kind === 'rect' ? `${km(w)} × ${km(h)} · ${area}` : kind === 'circle' ? `${t('Radius {km}', { km: km(r) })} · ${area}` : n < 3 ? t('Tap the corners of the area on the map.') : `${t('{n} corners', { n })} · ${area}`;
    put('#placing', html`<div class="seg">${SHAPES.map(([id, label]) => html`<button data-act="shape" data-id="${id}" aria-pressed="${String(id === kind)}">${label}</button>`)}</div><p class="${big ? 'err' : ''}">${size}</p><div><button class="btn" data-act="place-no">${t('Cancel')}</button>${kind === 'free' ? html`<button class="btn" data-act="area-undo" aria-label="${t('Undo')}" ${n ? '' : html`disabled`}>${icon('undo-2')}</button>` : ''}<button class="btn solid" data-act="place-ok" ${kind !== 'point' && (n < 3 || big) ? html`disabled` : ''}>${kind === 'point' ? t('Here') : label}</button></div>`);
  };
  document.body.classList.add('placing');
  $('#placing').hidden = false;
  const tool = M.drawArea(kind, show, at);
  let ok;
  do {
    ok = await new Promise((done) => { placing = { done, undo: () => tool.undo(), shape: (id) => { kind = id; tool.begin(id); } }; });
    if (ok && !crosses(tool.points())) break;
    if (ok) toast(t('The lines cross each other. Draw it again.'), true);
  } while (ok);
  placing = null; document.body.classList.remove('placing'); $('#placing').hidden = true; $('#cross').hidden = true;
  const pts = tool.points();
  try { if (ok) await save(pts.length ? pts : null, pts.length ? middle(pts) : ok); } finally { tool.stop(); }
  then();
}

// ---- what can be done at a place of the map ----
let spot = null, closed = 0;
const closeSpot = () => { if (!spot) return; spot = null; M.dropSpot(null); $('#here').hidden = true; };
M.onSpot((pos) => {
  if (Date.now() - closed < 500 || placing || D.isOpen() || !S.data || S.data.case.status !== 'active' || !$('#pocket').hidden) return;
  const staff = isStaff(), list = [staff && ['need', 'heart-handshake', t('Ask for something')], staff && V.freeHelpers(pos).length && ['send', 'navigation', t('Send somebody here')], ['report', 'flag', t('Report')], staff && ['area', 'pencil', t('Mark an area')], ['sos', 'siren', t('SOS')]].filter(Boolean);
  spot = pos;
  M.dropSpot(pos);
  const box = $('#here'), at = M.toPixel(pos);
  put('#here', html`${list.map(([id, i, label]) => html`<button data-act="here" data-id="${id}" class="${id === 'sos' ? 'bad' : ''}">${icon(i)}<span>${label}</span></button>`)}`);
  box.hidden = false;
  // Beside the point, and always whole on the screen.
  const { offsetWidth: w, offsetHeight: h } = box, x = at.x + 24 + w > innerWidth - 8 ? at.x - 24 - w : at.x + 24;
  box.style.left = `${Math.max(8, x)}px`; box.style.top = `${Math.max(8, Math.min(innerHeight - h - 8, at.y - h / 2))}px`;
});
M.map.on('movestart', closeSpot);
document.addEventListener('pointerdown', (e) => { if (spot && !e.target.closest('#here')) { closeSpot(); closed = Date.now(); } }, true); // the press that closes it opens no other
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeSpot(); });

// ---- pocket mode: black screen that ignores accidental touches ----
const pocketView = () => html`<div><b>${t('{n} min', { n: Math.max(0, Math.floor((Date.now() - (track.on?.started ?? Date.now())) / 60_000)) })}</b><p>${track.error || t('Tracking is on.')}</p></div><button id="hold">${t('Hold for 2 seconds to exit')}</button>`;
let holdTimer;
$('#pocket').addEventListener('pointerdown', (e) => {
  e.preventDefault();
  if (e.target.id !== 'hold') return;
  e.target.classList.add('on');
  holdTimer = setTimeout(() => { $('#pocket').hidden = true; if (document.fullscreenElement) document.exitFullscreen(); }, 2000);
});
for (const ev of ['pointerup', 'pointercancel', 'pointerleave']) $('#pocket').addEventListener(ev, () => { clearTimeout(holdTimer); $('#hold')?.classList.remove('on'); });
$('#pocket').addEventListener('contextmenu', (e) => e.preventDefault());

// ---- actions ----
const needTerms = async () => !!S.me.terms || !!await D.terms();
const needMe = async (why) => { if (S.me) return needTerms(); const ok = await D.guest(why); if (ok) afterMe(); return ok; };
const needAccount = async (why) => { if (S.me?.email || S.me?.admin) return needTerms(); const ok = await D.account('register', why); if (ok) afterMe(); return ok; };
// Signing in as somebody else would orphan a track that is still on this phone.
const busy = () => { if (!track.on && !waiting() && !outbox.count) return false; toast(t('Finish your search and wait until it is uploaded.'), true); return true; };
const leave = async () => { S.me = null; await caches.delete(`search-together ${new URL(ROOT).pathname} data-1`).catch(() => {}); location.href = S.solo && S.caseId ? `${ROOT}s/${S.caseId}` : ROOT; };
const afterMe = () => { flush(); flushOutbox(); put('#composer', ''); if (S.caseId) reconnect(); draw(); loadOverview(); };
// Whether the browser tells the position without asking first.
const mayLocate = async () => !gpsProblem() && !!await navigator.permissions?.query({ name: 'geolocation' }).then((p) => p.state === 'granted', () => false);
const here = async (quick) => { if (track.pos) return track.pos; if (gpsProblem() === 'insecure') { D.insecure(); return null; } return locate(quick); };
const sendPin = async (body, files, cid = S.caseId) => {
  if (await send(`/api/cases/${cid}/pins`, body, null, files ?? [])) toast(t('Sent, thank you'));
  else if (!vital(body)) toast(t('No signal. Saved, and it will be sent automatically.')); // otherwise the bar at the top says it, and stays
};
const url = () => `/api/cases/${S.caseId}`;

const ACT = {
  lang: () => D.switchLang(),
  close: () => D.closeDialog(),
  'open-case': (id) => openCase(id),
  home: () => openCase(null),
  async 'new-case'() {
    if (!await D.first112()) return;
    if (!await needAccount(t('Whoever starts a search is responsible for it, so it needs an account.'))) return;
    const pos = await place(t('Drag the map to where they were last seen.'), await (gpsProblem() ? null : locate().catch(() => null)));
    if (!pos) return;
    const r = await D.caseForm(null, { seen_lat: pos.lat, seen_lng: pos.lng });
    if (r?.id) { await openCase(r.id); toast(t('The search is live. Share the link!')); }
  },
  async profile() { if (await D.profile()) afterMe(); },
  async register() { if (await D.account('register')) afterMe(); },
  async logout() {
    if (busy()) return;
    if (!S.me.email && !await D.confirmBox(t('Leave'), t('Without an account you can’t get this profile back.'), t('Leave'), 'red')) return;
    await api('POST', '/api/logout'); await leave();
  },
  async 'delete-me'() { if (!busy() && await D.deleteMe()) await leave(); },
  async 'change-password'() { if (await D.newPassword((d) => api('POST', '/api/me/password', d), true)) toast(t('Password changed')); },
  async 'change-email'() { if (await D.changeEmail()) toast(S.config.mail ? t('We sent a link to the new address.') : t('Saved')); },
  async verify() { await api('POST', '/api/me/verify'); toast(t('Sent. Check your e-mail.')); },
  account: D.mine,
  devices: D.devices,
  async 'drop-device'(id) { await api('DELETE', `/api/me/devices/${id}`); await D.devices(); },
  async 'admin-key'() { if (await D.adminKey()) { toast(t('You are signed in as operator')); afterMe(); } },
  operators: D.operators,
  async notifications() { if (await D.notifications(locate)) toast(t('Saved')); },
  async follow() { if (await needMe(t('Choose how the team sees you.')) && await D.follow()) toast(t('Saved')); },
  async 'invite-operator'() { const { code } = await api('POST', '/api/operators'); D.showLink(t('Invite an operator'), t('Send it only to the person you mean. Works once, for 24 hours. They will need an account.'), `${ROOT}join/${code}`); },
  async 'drop-operator'(id) { if (await D.confirmBox(t('Remove this operator?'), t('They keep their account and their role in single searches.'), t('Remove'), 'red')) await api('DELETE', `/api/operators/${id}`); await D.operators(); },
  async 'device-link'() { const { code } = await api('POST', '/api/me/link'); D.showLink(t('Use on another device'), t('Scan it with the other phone, or open the link there. Works once, for 15 minutes. Don’t give it to anyone: they could act in your name.'), `${ROOT}join/${code}`); },
  async copy(id) { try { await navigator.clipboard.writeText(id); } catch { $('.copy').select(); document.execCommand('copy'); } toast(t('Link copied')); },
  tab: (id) => showTab(id),
  layers: () => (S.data && wide.matches ? keep('filters', !S.filters) : D.layers(filter)),
  sign(id, d) { sign(id, d.part); draw(); drawMap(); }, legend: () => keep('legend', !S.legend),
  'filters-off': () => keep('filters', false), side: () => keep('side', !S.side), rail: () => keep('rail', !S.rail),
  async 'area-filter'() {
    D.closeDialog();
    await outline(async (polygon) => { S.only = null; S.area = polygon; }, Infinity, { then() { draw(); drawMap(); if (S.area) M.fit(S.area, 17); }, label: t('Only this area') });
  },
  'area-off'() { D.closeDialog(); S.area = null; draw(); drawMap(); },
  'show-all'() { D.closeDialog(); showAll(); draw(); drawMap(); },
  quick(id) { D.closeDialog(); if (S.only?.quick === id) S.only = null; else { const at = narrow(id); S.open = false; if (at.length) M.fit(at, 16); } draw(); drawMap(); },
  'only-off'() { S.only = null; draw(); drawMap(); },
  find: () => D.find((x) => {
    if (x.kind === 'team') { ACT.member(x.id); return; }
    // Among a hundred alike nobody would know which one it is.
    S.only = x.at && x.sort === 'people' ? { ids: new Set([`${x.sort} ${x.id}`]), name: x.title } : null;
    showAbout(x);
  }, (list) => {
    S.only = { ids: new Set(list.map((x) => `${x.sort} ${x.id}`)), name: list.length === 1 ? list[0].title : null };
    S.open = false; draw(); drawMap();
    M.fit(list.map((x) => [x.at.lat, x.at.lng]), 16);
  }),
  'layers-back'() { D.closeDialog(); forgetChoice(); draw(); drawMap(); },
  'layers-team': () => D.teamLayers(),
  manage: D.manage, settings: D.settings,
  crew: (id) => { S.crew = id; draw(); drawMap(); },
  query: (word) => findOffers(S.query === word ? '' : word),
  async offer() {
    if (isStaff() && S.data.offers.some((o) => !o.mine)) { S.crew = 'offers'; showTab('people'); return; }
    if (!await needMe(t('You can help with your name or anonymously.'))) return;
    const old = S.data.offers.find((o) => o.mine), r = await D.offerForm(old);
    if (!r?.text) return;
    const pos = await place(t('Show roughly where you are or can help.'), (old && { lat: old.base_lat ?? old.lat, lng: old.base_lng ?? old.lng }) ?? await (gpsProblem() ? null : locate().catch(() => null)));
    if (!pos) return;
    toast(await send(`${url()}/offers`, { ...r, ...pos }) ? r.ready ? t('Thank you! You will be asked when you are needed.') : t('Thank you! The team will contact you.') : t('No signal. Saved, and it will be sent automatically.'));
    if (r.ready && await D.deaf()) await D.follow();
  },
  'offer-open': (id) => showOffer(id),
  async 'need-new'() {
    await outline((polygon, pos) => sendTo(null, pos, polygon ?? undefined), D.MAX_ZONE, { point: true, then: () => { S.open = true; draw(); drawMap(); } });
  },
  async 'need-area'() {
    const at = wanted;
    D.closeDialog();
    await new Promise((ok) => setTimeout(ok)); // the drawing before it clears away first, or it would take this one with it
    await outline((polygon, pos) => sendTo(null, pos, polygon), D.MAX_ZONE, { at, then: () => { draw(); drawMap(); } });
  },
  more(key) { if (!S.more.delete(key)) S.more.add(key); draw(); },
  'need-all'(id) { S.more.add(id); showNeed(id); },
  'all-helpers'() { S.crew = 'offers'; showTab('people'); },
  // What can be done at the place that was picked on the map.
  async here(what) {
    const pos = spot;
    closeSpot();
    if (what === 'need') await sendTo(null, pos);
    else if (what === 'send') { wanted = pos; await D.pickHelper(pos); }
    else if (what === 'area') await outline(D.areaForm, D.MAX_ZONE, { at: pos });
    else if (what === 'sos') await urgent('sos', pos);
    else if (await needMe(t('Join with your name or anonymously to report.'))) { wanted = pos; const r = await D.report(); if (r) await sendPin({ ...r.body, ...pos }, r.files); }
  },
  async 'here-who'(id) { const pos = wanted; D.closeDialog(); await sendTo(id, pos); },
  async inbox() {
    await loadInbox();
    inbox.fresh = new Set(inbox.notices.filter((n) => !n.read).map((n) => n.id));
    if (inbox.unread.messages && !inbox.unread.notices) inbox.tab = 'messages'; else if (inbox.unread.notices) inbox.tab = 'notices';
    D.inbox(); readNotices();
  },
  'inbox-tab'(id) { inbox.tab = id; D.drawInbox(); readNotices(); },
  'inbox-settings': () => (S.caseId ? ACT.follow() : ACT.notifications()),
  'inbox-chat'(id) { D.closeDialog(); S.channel = id; if (ultra.matches) draw(); else showTab('chat'); },
  async 'notice-open'(id) {
    const n = inbox.notices.find((x) => x.id === id);
    D.closeDialog();
    if (n.case !== S.caseId) await openCase(n.case);
    if (!S.data) return;
    if (n.about || n.pin) showAbout(n.about ?? { kind: 'pin', id: n.pin }); else { S.open = true; draw(); }
  },
  async 'notice-say'(id, { v }) {
    const n = inbox.notices.find((x) => x.id === id);
    try { await api('PATCH', `/api/cases/${n.case}/orders/${n.order}`, { status: v }); toast(t('Thank you!')); } catch (e) { fail(e); }
    freshInbox(0);
  },
  // d.case: from the list, which can be about another search.
  async talk(id, d) {
    if (d.case && d.case !== S.caseId) await openCase(d.case);
    if (!S.data) return;
    const m = S.data.direct.find((x) => x.with === id), mine = id === S.me.id;
    D.talk(id, mine ? t('The team') : who(m?.name ?? (d.name || null)), async (text) => { if (!await send(`${url()}/direct`, { text, ...(mine ? {} : { with: id }) })) toast(t('No signal. Saved, and it will be sent automatically.')); });
    readTalk();
  },
  async 'del-direct'(id) { await api('DELETE', `${url()}/direct/${id}`); },
  contact(id) { const p = S.data.needs.flatMap((n) => n.people ?? []).find((x) => x.id === id); if (p) D.contact(p); },
  'need-open'(id) { D.closeDialog(); showNeed(id); },
  'need-goto'(id) { see('needs', id); const n = S.data.needs.find((x) => x.id === id); D.closeDialog(); S.view = 'people'; S.crew = 'offers'; S.open = false; draw(); drawMap(); toNeed(n, 14); },
  'need-see'(id) { see('needs', id); const n = S.data.needs.find((x) => x.id === id); S.open = false; draw(); drawMap(); toNeed(n, 15); },
  async 'need-take'(id) {
    if (!await needMe(t('You can help with your name or anonymously.'))) return;
    const n = S.data.needs.find((x) => x.id === id);
    if (n) await D.take(n); else toast(t('It is already settled'), true);
  },
  async 'need-next'(id) { D.closeDialog(); await api('POST', `${url()}/needs/${id}/next`); },
  async 'need-done'(id) { D.closeDialog(); await api('PATCH', `${url()}/needs/${id}`, { status: 'done' }); },
  async 'need-off'(id) { D.closeDialog(); await api('DELETE', `${url()}/needs/${id}`); },
  async 'offer-send'(id) {
    const o = S.data.offers.find((x) => x.id === id);
    D.closeDialog(); S.view = 'people'; S.crew = 'offers'; draw(); drawMap();
    const pos = await place(t('Drag the map to where they should go.'), o);
    if (pos) await sendTo(id, pos);
  },
  async 'order-go'(id) { await answer(id, 'accepted'); },
  async 'order-also'(id) { await answer(id, 'also'); },
  async 'order-no'(id) { await answer(id, 'declined'); },
  async 'order-done'(id) { await answer(id, 'done'); toast(t('Thank you!')); },
  async 'order-back'(id) { if (await D.confirmBox(t('I can’t go after all'), t('The team is told, and can send somebody else.'), t('I can’t'))) await answer(id, 'declined'); },
  'order-map'() { const g = myJob(); S.open = false; draw(); toNeed(g, 16); },
  async 'available-off'() { await api('POST', `${url()}/available`, { on: false }); toast(t('The team no longer sees where you are.')); },
  'offer-goto'(id) { see('offers', id); const o = S.data.offers.find((x) => x.id === id); D.closeDialog(); S.view = 'people'; S.crew = 'offers'; S.open = false; draw(); drawMap(); M.goTo(o.lat, o.lng, 14); },
  'offer-status': async (id, d) => { await api('PATCH', `${url()}/offers/${id}`, { status: d.v }); D.closeDialog(); },
  'offer-del': async (id) => { await api('DELETE', `${url()}/offers/${id}`); D.closeDialog(); },
  'pin-open': (id) => showPin(id),
  async locate() { const p = await here(); if (p) { M.showMe(p); M.goTo(p.lat, p.lng); } },
  async start() {
    if (gpsProblem()) { D.insecure(); return; }
    if (!await needMe(t('You can help with your name or anonymously.'))) return;
    if (S.data.case.hold && !isStaff()) { S.view = 'info'; S.open = true; draw(); toast(t('This person may be dangerous, so nobody should go out now. If you see them, keep away and call 112.')); return; }
    const r = await D.startSearch();
    if (!r) return;
    await start(S.caseId, S.data.case.name, r.mode, r.people);
    navigator.storage?.persist?.();
    M.saveMapAround({ lat: S.data.case.seen_lat, lng: S.data.case.seen_lng });
    centered = false; S.open = false; draw();
    setTimeout(() => askMore(S.caseId).catch(fail), 1000);
  },
  async stop() {
    if (!await D.confirmBox(t('Finish searching?'), t('Your location disappears from the map, the covered strip stays.'), t('Finish'))) return;
    const j = stop();
    M.showMe(null); draw();
    toast(S.online ? t('Thank you! You searched {n} meters.', { n: Math.round(j.meters) }) : t('Thank you! Your track is on your phone and uploads once there is signal.'));
  },
  async pocket() { $('#pocket').hidden = false; put('#pocket', pocketView()); await document.documentElement.requestFullscreen?.().catch(() => {}); },
  brief: () => { S.brief = !S.brief; drawMain(); layoutSheet(); },
  'notice-ok': () => { S.heard = true; drawMain(); layoutSheet(); },
  'gap-ok': () => { track.gap = 0; drawMain(); layoutSheet(); },
  sos: () => urgent('sos'), found: () => urgent('found', wanted), // found: from the form of a report, whose place is known
  async report() {
    if (!await needMe(t('Join with your name or anonymously to report.'))) return;
    S.open = false; draw();
    const asked = place(t('Drag the map to the exact place.'), track.pos), mine = placing;
    // Most people report where they stand. Not over a place they are looking at closely, and without a question for permission.
    let moved = !!track.pos || M.map.getZoom() >= 15;
    M.map.once('movestart', () => { moved = true; });
    if (!moved && await mayLocate()) locate(true).then((p) => { if (!moved && placing === mine && p.acc <= 100) M.jumpTo(p.lat, p.lng, 16, cross()); }, () => {});
    const pos = wanted = await asked, r = pos && await D.report();
    if (r) await sendPin({ ...r.body, ...pos }, r.files);
  },
  photo: (id) => D.photo(id),
  async 'pin-task'(id) { const p = S.data.pins.find((x) => x.id === id); D.closeDialog(); await sendTo(null, { lat: p.lat, lng: p.lng }); },
  'pin-goto'(id) { see('pins', id); const p = S.data.pins.find((x) => x.id === id); D.closeDialog(); S.view = 'pins'; S.open = false; draw(); drawMap(); M.goTo(p.lat, p.lng, 17); },
  'pin-status': async (id, d) => { await api('PATCH', `${url()}/pins/${id}`, { status: d.v }); D.closeDialog(); },
  async 'pin-tell'(id) { if (await D.confirmBox(t('Tell everyone?'), t('Every searcher sees that somebody was found, but not where. This can’t be undone.'), t('Tell everyone'))) await api('POST', `${url()}/pins/${id}/tell`); },
  async 'pin-del'(id) { if (await D.confirmBox(t('Delete this report?'), t('This can’t be undone.'), t('Delete'), 'red')) await api('DELETE', `${url()}/pins/${id}`); },
  mute: (id) => { muted.add(id); drawAlert(); },
  async 'unheard-ok'() { if (!outbox.asleep || await D.confirmBox(t('Delete it?'), t('It has not been sent. It would still go if you signed in.'), t('Delete'), 'red')) await dismiss(); },
  // A guest can't sign in again, so what they left must not follow the next person forever.
  async 'left-no'() { if (await D.confirmBox(t('Delete it?'), t('It has not been sent. It would still go if its sender signed in.'), t('Delete'), 'red')) { await forget(); forgetLeft(); } muted.add('left'); drawAlert(); },
  async 'me-again'() { if (await D.guest()) afterMe(); },
  async 'sign-in'() { if (await D.account('login')) afterMe(); },
  'area-goto'(id) { see('areas', id); const a = S.data.areas.find((x) => x.id === id); S.open = false; draw(); drawMap(); M.fit(a.polygon, 17); },
  'person-goto'(id) { see('people', id); const s = S.data.searchers.find((x) => x.id === id); S.open = false; draw(); drawMap(); M.goTo(s.lat, s.lng); },
  'person-menu'(id) { const s = S.data.searchers.find((x) => x.id === id); D.memberForm({ ...s, role: S.data.team.find((m) => m.user_id === s.user_id)?.role }); },
  member: (id) => D.memberForm(S.data.team.find((m) => m.user_id === id)),
  async claim(id, d) { D.closeDialog(); if (await needMe(t('Tell us who is taking it.'))) {
    await api('PATCH', `${url()}/${d.kind}/${id}`, { status: d.v });
    const a = d.v === 'done' && d.kind === 'areas' && S.data.areas.find((x) => x.id === id), p = a && V.covered(a);
    if (a && p < 60 && await D.confirmBox(t('Was the rest searched too?'), t('Phones recorded only {n}% of this area. If others searched it without the app, mark it as searched.', { n: p }), t('Yes, mark it'))) await D.groundForm(a.polygon);
  } },
  async 'del-claim'(id, d) { if (await D.confirmBox(t('Delete it?'), t('This can’t be undone.'), t('Delete'), 'red')) await api('DELETE', `${url()}/${d.kind}/${id}`); },
  // One tap makes a zone of a report: it starts as a circle around it.
  async 'pin-zone'(id) { const p = S.data.pins.find((x) => x.id === id); D.closeDialog(); M.goTo(p.lat, p.lng, 15); await outline((pts, at) => D.areaForm(pts, at, p.type === 'danger' ? 'danger' : 'likely'), D.MAX_ZONE, { at: { lat: p.lat, lng: p.lng } }); },
  shape: (id) => placing?.shape?.(id),
  'zone-goto'(id) { see('zones', id); const z = S.data.zones.find((x) => x.id === id); D.closeDialog(); S.open = false; draw(); drawMap(); M.fit(z.polygon, 17); },
  'zone-edit'(id) { D.zoneForm(S.data.zones.find((x) => x.id === id)); },
  async 'zone-del'(id) { D.closeDialog(); if (await D.confirmBox(t('Delete it?'), t('This can’t be undone.'), t('Delete'), 'red')) await api('DELETE', `${url()}/zones/${id}`); },
  async 'add-ground'() { if (await needMe(t('Tell us who is reporting it.'))) await outline((pts) => D.groundForm(pts), D.MAX_AREA); },
  author(id, d) { const role = S.data.team.find((m) => m.user_id === id)?.role; D.closeDialog(); return D.memberForm({ user_id: id, name: d.name, role, account: S.data.team.find((m) => m.user_id === id)?.account ?? true }); },
  mute(id, d) { D.closeDialog(); return D.mute(id, d.name); },
  rules() { D.closeDialog(); return D.rules(); },
  async 'posts-del'(id, d) {
    D.closeDialog();
    if (!await D.confirmBox(t('Delete all they wrote?'), t('Every message of {name} in the common chat, and every report the team has not confirmed. Calls for help and “found” stay. This can’t be undone.', { name: who(d.name) }), t('Delete'), 'red')) return;
    const r = await api('DELETE', `${url()}/people/${id}/posts`);
    toast(t('Deleted: {n}', { n: r.messages + r.pins + r.grounds }));
  },
  'msg-pin': (id) => api('POST', `${url()}/rules`, { pinned: id }), 'msg-unpin': () => api('POST', `${url()}/rules`, { pinned: null }),
  pinned() { $('#pinned').classList.toggle('all'); },
  pick() { S.pick = S.pick ? null : new Set(); draw(); },
  'pick-one'(id) { if (!S.pick.delete(id)) S.pick.add(id); draw(); },
  async 'pick-set'(_, d) { await api('PATCH', `${url()}/pins`, { ids: [...S.pick], status: d.v }); S.pick = null; draw(); },
  async 'pick-merge'() {
    const all = S.data.pins.filter((p) => S.pick.has(p.id)), into = await D.mergeInto(all);
    if (!into) return;
    await api('POST', `${url()}/pins/merge`, { ids: all.map((p) => p.id), into }); S.pick = null; draw();
  },
  async 'pin-apart'(id) { await api('POST', `${url()}/pins/merge`, { ids: [id], into: null }); D.closeDialog(); },
  walks(id) { D.closeDialog(); return D.walks(id || undefined); },
  async 'walk-count'(id, d) { await api('PATCH', `${url()}/walks/${id}`, { counts: !!d.v }); D.closeDialog(); await D.walks(d.user || undefined); },
  async 'clear-ground'() {
    await outline(async (polygon) => {
      if (!await D.confirmBox(t('Remove the searched ground here?'), t('Everything walked in this area until now stops counting, and this can’t be undone. What somebody walks here from now on counts again. Ground marked by hand stays; delete it in the list.'), t('Remove'), 'red')) return;
      await api('POST', `${url()}/clear`, { polygon });
      toast(t('Removed from the map'));
    }, D.MAX_ZONE);
  },
  'ground-ok': (id) => api('PATCH', `${url()}/grounds/${id}`, {}),
  async 'ground-del'(id) { if (await D.confirmBox(t('Delete it?'), t('This can’t be undone.'), t('Delete'), 'red')) await api('DELETE', `${url()}/grounds/${id}`); },
  'ground-goto'(id) { const g = S.data.grounds.find((x) => x.id === id); S.open = false; draw(); M.fit(g.polygon, 17); },
  async join() { if (await needMe(t('The team sees this name when deciding.'))) { await api('POST', `${url()}/join`, {}); toast(t('Sent. The team will let you in.')); } },
  'let-in': (id) => api('POST', `${url()}/roles`, { user_id: id, role: 'trusted' }), refuse: (id) => api('POST', `${url()}/roles`, { user_id: id, role: null }),
  privacy: D.privacy, 'area-undo': () => placing?.undo?.(),
  'place-ok': () => placing?.done($('#cross').hidden ? true : crossPos()), 'place-no': () => placing?.done(null),
  'add-resource': D.resourceForm, notice: D.noticeForm, team: D.team, log: D.logBox,
  async 'del-resource'(id) { if (await D.confirmBox(t('Delete it?'), t('This can’t be undone.'), t('Delete'), 'red')) await api('DELETE', `${url()}/resources/${id}`); },
  'edit-case': () => D.caseForm(S.data.case),
  async 'close-case'() {
    if (S.data.case.status === 'active') { if ((await D.closeForm())?.backup && isAdmin()) await ACT.backups(); }
    else if (await D.confirmBox(t('Reopen the search?'), t('People can search and report again.'), t('Reopen'))) await api('POST', `${url()}/status`, { status: 'active' });
  },
  thanks: D.thanks,
  async backups() {
    const r = await D.backups();
    if (!r?.remove || !await D.confirmBox(t('Delete from the server'), t('Everything about this search disappears for everyone. For 30 days the site operator can still restore it, then only your saved file remains.'), t('Delete for good'), 'red')) return;
    await api('DELETE', url()); await openCase(null); toast(t('Deleted'));
  },
  async 'add-track'() { const r = await D.trackForm(); if (r?.meters >= 0) toast(t('Added: {km}', { km: km(r.meters) })); },
  async restore(id) { await api('POST', `/api/cases/${id}/restore`); await loadOverview(); },
  async purge(id) { if (await D.confirmBox(t('Delete for good'), t('This can’t be undone.'), t('Delete for good'), 'red')) { await api('DELETE', `/api/cases/${id}`); await loadOverview(); } },
  approve: () => api('POST', `${url()}/listed`, { listed: true }), unlist: () => api('POST', `${url()}/listed`, { listed: false }),
  invite: D.invite,
  async uninvite(id) { await api('DELETE', `${url()}/invites/${id}`); await D.team(); },
  share: () => D.share(`${ROOT}s/${S.caseId}`),
  channel: (id) => { S.channel = id; draw(); $('#messages').scrollTop = 1e9; },
  'msg-goto': (id, d) => { S.open = false; draw(); M.goTo(+d.lat, +d.lng); },
  async 'msg-here'() { const p = await here(); if (p) await say({ lat: p.lat, lng: p.lng }); },
  'del-msg': (id) => api('DELETE', `${url()}/messages/${id}`),
};
let answered = null; // what this person has just ended themselves
const answer = (id, status) => { if (['declined', 'done'].includes(status)) answered = id; return api('PATCH', `${url()}/orders/${id}`, { status }); };
// at: shown on the map; otherwise it is where this phone is.
async function urgent(type, at) {
  // Finding the position can take 20 seconds, so it starts while they are still typing, unless the browser would ask for permission over the 112 button.
  // Someone may have walked on for an hour with the screen off since the last position.
  const known = track.pos, exact = known && Date.now() - known.t < 120_000 && known.acc <= 100;
  const allowed = !exact && await mayLocate();
  const cid = track.on?.caseId ?? S.caseId; // whoever is out searching needs their own team, whatever they are looking at
  if (at) { const r = await D.urgent(type); if (r) await sendPin({ ...r.body, ...at }, null); return; }
  const early = allowed ? locate(true).catch(() => null) : null;
  const r = await D.urgent(type);
  if (!r) return;
  if (!exact && !gpsProblem()) toast(t('Looking for GPS signal…'));
  const pos = (exact ? known : await (early ?? (gpsProblem() ? null : locate(true).catch(() => null)))) ?? known ?? await place(t('No GPS signal. Show on the map where you are.'));
  // Whoever goes there must know when the place is old or rough.
  const rough = pos?.t && (pos.acc > 100 || Date.now() - pos.t > 180_000) && t('Position: {time}, ±{acc} m', { time: when(pos.t), acc: Math.round(pos.acc) });
  if (pos) await sendPin({ ...r.body, ...(rough && { text: [r.body.text, rough].filter(Boolean).join('\n') }), lat: pos.lat, lng: pos.lng }, null, cid);
  else toast(t('Nothing was sent. Call 112!'), true);
}
const say = async (body, file) => { if (!await needMe()) return; if (!await send(`${url()}/messages`, { ...body, staff: channel() === 'staff' }, file)) toast(t('No signal. Saved, and it will be sent automatically.')); };

// Whoever has just started to search is asked once in each search whether they offer other help too.
async function askMore(id) {
  const key = `offer ${id}`, asked = () => { try { return localStorage.getItem(key); } catch { return true; } };
  if (!track.on || S.caseId !== id || !S.data || isStaff() || S.data.offers.some((o) => o.mine) || D.isOpen() || !$('#placing').hidden || asked()) return;
  try { localStorage.setItem(key, 1); } catch {}
  if (await D.askMore()) await ACT.offer();
}
const fail = (e) => { console.error(e); toast(e.message, true); };
document.addEventListener('click', async (e) => {
  const b = e.target.closest('[data-act]');
  if (!b) return;
  try { await ACT[b.dataset.act]?.(b.dataset.id, b.dataset); } catch (err) { fail(err); }
});
$('#view').addEventListener('input', (e) => { if (e.target.name === 'query') findOffers(e.target.value.trimStart()); });
document.addEventListener('submit', async (e) => {
  if (e.target.dataset.form !== 'message') return;
  e.preventDefault();
  const box = e.target.elements.text, text = box.value.trim();
  if (!text) return;
  box.value = ''; box.style.height = '';
  try { await say({ text }); $('#messages').scrollTop = 1e9; } catch (err) { box.value = text; fail(err); }
});
$('#composer').addEventListener('input', (e) => { if (e.target.name === 'text') { e.target.style.height = 'auto'; e.target.style.height = `${Math.min(120, e.target.scrollHeight)}px`; } });
$('#composer').addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); e.target.form.requestSubmit(); } });
$('#composer').addEventListener('change', async (e) => {
  const f = e.target.files?.[0];
  if (!f) return;
  e.target.value = '';
  toast(t('Sending photo…'));
  try { await say({}, f); } catch (err) { fail(err); }
});
// Dragging the sheet between its resting heights.
let grab = null;
for (const sel of ['#grip', '#head']) {
  $(sel).addEventListener('pointerdown', (e) => {
    if (wide.matches || e.target.closest('button')) return;
    grab = { y: e.clientY, h: $('#side').offsetHeight, last: e.clientY, v: 0 };
    $(sel).setPointerCapture(e.pointerId);
    $('#side').classList.add('drag');
  });
  $(sel).addEventListener('pointermove', (e) => {
    if (!grab) return;
    grab.v = e.clientY - grab.last; grab.last = e.clientY;
    $('#side').style.setProperty('--h', `${Math.max(heights()[0], grab.h + grab.y - e.clientY)}px`);
  });
  const release = (e) => {
    if (!grab) return;
    const g = grab, moved = Math.abs(e.clientY - g.y) > 6, target = g.h + g.y - e.clientY - g.v * 12;
    grab = null;
    $('#side').classList.remove('drag');
    const h = heights(), i = moved ? h.reduce((a, x, k) => (Math.abs(x - target) < Math.abs(h[a] - target) ? k : a), 0) : S.open ? 0 : 1;
    S.open = i > 0; S.full = i === 2;
    layoutSheet();
  };
  $(sel).addEventListener('pointerup', release);
  $(sel).addEventListener('pointercancel', release);
}
addEventListener('resize', layoutSheet);
M.map.on('dragstart', () => { if (!placing && S.open && !wide.matches && S.data) { S.open = false; draw(); } });
for (const q of [wide, ultra]) q.addEventListener('change', draw);

// ---- feedback from tracking ----
let centered = false, drawn = 0;
// Told by this phone alone, once each time somebody walks in.
const inside = new Set();
function warnZone() {
  if (!track.pos || track.on?.caseId !== S.caseId) { inside.clear(); return; }
  for (const z of S.data?.zones ?? []) {
    if (z.kind !== 'danger' && z.kind !== 'closed') continue;
    if (!inPolygon(track.pos.lat, track.pos.lng, z.polygon)) { inside.delete(z.id); continue; }
    if (inside.has(z.id)) continue;
    inside.add(z.id);
    navigator.vibrate?.([300, 100, 300]);
    toast(`${ZONES[z.kind].label}: ${z.name}${z.note ? `. ${z.note}` : ''}`, true);
  }
}
track.change = () => {
  drawMain(); layoutSheet();
  if (track.on) M.showMe(track.pos);
  warnZone();
  const walk = track.on?.caseId === S.caseId, points = walk ? track.path.reduce((n, p) => n + p.length, 0) : 0;
  if (points !== drawn) { drawn = points; M.drawPath(walk ? track.path : []); }
  if (track.pos && walk) {
    if (!centered) { centered = true; M.drawPeople(showPerson); M.goTo(track.pos.lat, track.pos.lng, 16, 2000); } else if (!placing && !document.hidden) M.follow(track.pos);
  }
};
duty.moved = () => M.showMe(duty.pos);
track.cells = (cells, at) => { if (track.on?.caseId === S.caseId) M.addCells(cells.filter(([x, y]) => !S.cells.has(x * GRID + y)).map(([x, y]) => [x, y, 1, at])); };
track.taken = () => { M.showMe(null); draw(); toast(t('Tracking continues in your other tab.')); };
track.dropped = (msg) => { M.showMe(null); draw(); toast(t('Tracking stopped: {error}', { error: msg }), true); };
outbox.change = () => { draw(); drawAlert(); };
// Never over a form that is being filled in, and not again and again.
let asked = 0;
outbox.terms = track.terms = async () => {
  if (!S.me || D.isOpen() || placing || Date.now() - asked < 5 * 60_000) return;
  asked = Date.now();
  if (await D.terms()) { flush(); flushOutbox(); }
};
// Signed out from another device. What waits here stays until they are back.
outbox.signedOut = track.signedOut = () => refreshMe().then(() => { draw(); drawAlert(); }, () => {});
S.busy = busy;
addEventListener('storage', (e) => { if (e.key === 'search-me') { draw(); drawAlert(); } });
outbox.failed = (msg) => toast(t('A saved report could not be sent: {error}', { error: msg }), true);

// ---- startup ----
const linked = () => /^\/s\/([\w-]+)/.exec(route())?.[1] ?? null;
addEventListener('popstate', () => openCase(linked(), false));
// A notification was tapped: /s/<id>?about=<kind>.<id>
const aboutIn = (search) => { const [, kind, id] = /^([a-z_]+)(?:\.(.+))?$/.exec(new URLSearchParams(search).get('about') ?? '') ?? []; return kind ? { kind, id } : null; };
navigator.serviceWorker?.addEventListener('message', async ({ data }) => {
  if (!data?.open) return;
  const u = new URL(data.open), cid = /\/s\/([\w-]+)$/.exec(u.pathname)?.[1], about = aboutIn(u.search);
  if (!cid || placing) return;
  if (cid !== S.caseId) await openCase(cid); else { D.closeDialog(); await reload(); }
  if (about && S.data) showAbout(about);
});
async function acceptLink(code) {
  history.replaceState(null, '', ROOT);
  const l = await api('GET', `/api/links/${code}`), app = V.inApp(`join/${code}`);
  if (l.kind === 'reset') {
    if (busy()) return null;
    if (!await D.newPassword((d) => api('POST', `/api/links/${code}`, { password: d.password }))) return null;
    await refreshMe(); toast(t('Password changed')); return null;
  }
  if (l.kind === 'device') {
    if (busy() || !await D.confirmBox(t('Sign in on this device'), t('You’ll use the same profile that created the link.'), t('Join'), 'solid', app)) return null;
  } else if (l.kind === 'operator') {
    if (!await D.confirmBox(t('Invitation'), t('You will be an operator of this site, with access to every search.'), t('Accept'), 'solid', app)) return null;
    if (!await needAccount(t('Operators need an account.'))) return null;
  } else if (l.kind === 'invite') {
    const role = { admin: 'admin', moderator: t('moderator'), family: t('close relative'), trusted: t('approved volunteer') }[l.role];
    if (!await D.confirmBox(t('Invitation'), t('You will be {role} in the search for {name}.', { role, name: l.case_name }), t('Accept'), 'solid', app)) return null;
    if (!await (l.role === 'trusted' || l.role === 'family' ? needMe(t('Choose how the team sees you.')) : needAccount(t('Members of the team need an account.')))) return null;
  }
  const r = await api('POST', `/api/links/${code}`);
  await refreshMe();
  toast(l.kind === 'verify' ? t('E-mail address confirmed') : t('You’re in'));
  return r.case_id;
}
async function refreshMe() { const me = await api('GET', '/api/me', undefined, true); S.me = me.id ? me : null; }
async function boot() {
  recount().catch((e) => console.error(e)); // first of all: a call for help may still wait here
  if ('serviceWorker' in navigator) navigator.serviceWorker.register(`${ROOT}sw.js`).catch((e) => console.error('Offline mode unavailable:', e));
  const [me, config] = await Promise.all([api('GET', '/api/me').catch(() => null), api('GET', '/api/config').catch(() => ({}))]);
  if (me && !old.has(me)) S.me = me.id ? me : null; // otherwise whoever was here last
  S.config = config;
  let id = linked();
  S.solo = !!id && !history.state?.list;
  await loadOverview();
  await resume();
  flushOutbox().catch((e) => console.error(e));
  const invite = /^\/join\/([\w-]+)/.exec(route())?.[1];
  if (invite) { draw(); fitHome(); try { id = await acceptLink(invite); S.solo = !!id; await loadOverview(); } catch (e) { fail(e); } }
  const about = aboutIn(location.search);
  if (about) history.replaceState(history.state, '', location.pathname); // not again after a reload
  await openCase(id ?? track.on?.caseId ?? null, route() !== '/phone' && id !== linked());
  if (about && S.data) showAbout(about);
  drawAlert();
  if (S.me && !S.me.terms && S.online) D.terms();
  if (route() === '/phone' && gpsProblem()) D.insecure();
}
boot().catch(fail);
