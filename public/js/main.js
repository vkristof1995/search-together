import { t } from './i18n.js';
import { $, PINS, S, api, html, icon, isStaff, km, matches, toast, uploadPhoto, ultra, who, wide } from './core.js';
import * as V from './views.js';
import * as D from './dialogs.js';
import * as M from './map.js';
import { flush, gpsProblem, locate, resume, start, stop, track, waiting } from './track.js';
import { drawCard } from './card.js';
import { duty, followDuty, myJob } from './duty.js';
import { inPolygon } from '/geo.js';
import { flushOutbox, outbox, send } from './outbox.js';
import { inbox, loadInbox } from './inbox.js';

// ---- rendering ----
const put = (sel, content) => {
  const el = $(sel), next = Array.isArray(content) ? content.join('') : String(content ?? '');
  if (el.last !== next) { el.last = next; el.innerHTML = next; }
};
const chatVisible = () => !!S.data && (ultra.matches || S.view === 'chat');
function draw() {
  const has = !!S.data;
  document.body.classList.toggle('case', has);
  if (ultra.matches && S.view === 'chat') S.view = 'info';
  put('#head', V.head()); put('#controls', V.controls()); put('#tabs', V.tabs());
  drawMain();
  const chat = $('#chat'), parent = ultra.matches ? $('#rail') : $('#side');
  if (chat.parentNode !== parent) parent.append(chat);
  chat.hidden = !chatVisible();
  $('#view').hidden = has && S.view === 'chat';
  $('#rail').hidden = !has || !ultra.matches;
  if (!has) put('#view', S.caseId ? '' : V.home());
  else if (S.view !== 'chat') {
    const opened = !!$('#view details[open]');
    // Typing in the search box must survive a live update.
    const q = document.activeElement?.name === 'query' ? document.activeElement.selectionStart : null;
    put('#view', V.VIEWS[S.view]());
    if (q !== null) { const box = $('[name=query]'); box?.focus(); box?.setSelectionRange(q, q); }
    if (opened && $('#view details')) $('#view details').open = true;
  }
  drawChat();
  layoutSheet();
  followDuty();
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
  $('#composer').hidden = !S.data.can.chat;
  if (!$('#composer').firstChild) put('#composer', V.composer());
  if (box.last !== before && atEnd) requestAnimationFrame(() => { box.scrollTop = box.scrollHeight; });
  if (!document.hidden) {
    const what = S.channel === 'staff' ? 'staff' : 'chat', seen = Math.max(0, ...S.data.messages.filter((m) => m.staff === (what === 'staff')).map((m) => m.t));
    if (S.me && seen > (S.data.read[what] ?? 0)) { S.data.read[what] = seen; put('#tabs', V.tabs()); api('POST', `/api/cases/${S.caseId}/read`, { with: what, t: seen }).catch(() => {}); }
  }
}
const drawMap = () => { M.drawOverview(openCase); M.drawCase(); M.drawPins(showPin); M.drawAreas(showArea); M.drawGrounds(); M.drawPeople(showPerson); drawHelpers(); M.heat.soon(); };

function showTab(view, open = true) {
  S.view = view; S.open = open;
  if (view === 'chat') S.full = true;
  draw(); drawMap();
  if (view === 'chat') requestAnimationFrame(() => { $('#messages').scrollTop = 1e9; });
  else $('#view').scrollTop = 0;
}
const showPin = (id) => { const p = S.data.pins.find((x) => x.id === id); if (p) D.pin(p); };
const showArea = () => { if (!placing) showTab('areas'); };
const showPerson = () => { if (!placing) showTab('people'); };
function findOffers(query) {
  S.query = query;
  if ($('[name=query]').value !== query) $('[name=query]').value = query;
  put('#offer-chips', V.offerChips()); put('#offers', V.offerList());
  drawHelpers();
  const hits = S.data.offers.filter((o) => query && matches(o, query));
  if (hits.length && wide.matches) M.fit([[S.data.case.seen_lat, S.data.case.seen_lng], ...hits.map((o) => [o.lat, o.lng])], 14);
}
const showNeed = (id) => { const n = S.data?.needs.find((x) => x.id === id); if (n && isStaff() && !placing) D.need(n); };
const showOffer = (id, guest) => (guest ? showNeed(id) : D.offer(S.data.offers.find((o) => o.id === id)));
const sendTo = async (id, pos) => {
  const sent = await D.needForm(pos, S.data.areas.find((a) => a.status === 'open' && inPolygon(pos.lat, pos.lng, a.polygon)), S.data.offers.find((o) => o.id === id));
  if (sent) toast(t('We are looking for somebody. You can follow it here.'));
};
const drawHelpers = () => M.drawOffers(showOffer, sendTo);
M.onNeed(showNeed);

// ---- data ----
let es = null, lastPing = 0;
async function loadOverview() {
  if (S.solo) return;
  [S.overview, S.config] = await Promise.all([api('GET', '/api/overview').catch(() => S.overview), api('GET', '/api/config').catch(() => S.config)]);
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
async function loadCase() {
  const id = S.caseId, url = `/api/cases/${id}`;
  held ??= []; loading++;
  try {
    const [data, cells, searchers] = await Promise.all([api('GET', url), api('GET', `${url}/cells`), api('GET', `${url}/searchers`)]);
    if (S.caseId !== id) return;
    S.data = Object.assign(data, { searchers, needs: data.needs ?? [], direct: data.direct ?? [], read: data.read ?? {} }); // a copy saved by an older version has none
    named(data.case);
    S.cells.clear(); M.addCells(cells);
    drawMap(); draw(); drawAlert(); ensureCard();
  } finally {
    if (!--loading) { const list = held; held = null; for (const fn of list) fn(); }
  }
}
// The search may have been deleted in the meantime.
const reload = () => loadCase().catch(async (e) => { if (e.code === 404) { toast(e.message, true); await openCase(null); } });
async function openCase(id, push = true) {
  D.closeDialog(); placing?.done(null);
  es?.close(); es = null;
  Object.assign(S, { caseId: id, data: null, weather: null, channel: 'all', view: 'info', open: !id, full: false, query: '' });
  S.cells.clear();
  drawAlert(); // the bar of the previous search must not stay
  // Whoever came from the list can go back to it, also after a reload. From a shared link there is nothing to go back to.
  if (S.solo) { if (id) history.replaceState(null, '', `/s/${id}`); } else if (push) history.pushState({ list: true }, '', id ? `/s/${id}` : '/');
  if (!id) { drawMap(); draw(); fitHome(); await loadOverview(); return; }
  connect(); // first, so that nothing is missed between loading and listening
  try { await loadCase(); } catch (e) { if (S.caseId !== id) return; toast(e.message, true); if (e.code === 404) await openCase(null); return; }
  if (S.caseId !== id) return;
  // Someone arriving through a shared link first needs to see who is missing.
  if (!S.me && !wide.matches) { S.open = true; draw(); }
  M.fitCase();
  api('GET', `/api/cases/${id}/weather`).then((r) => { if (S.caseId === id) { S.weather = r.weather; draw(); } }).catch(() => {});
}
const fitHome = () => M.fit(S.overview.filter((c) => c.status === 'active' && !c.deleted_t).map((c) => [c.seen_lat, c.seen_lng]), 12);
const setOnline = (v) => { if (S.online !== v) { S.online = v; draw(); if (v) { flush(); flushOutbox(); } } };

function connect() {
  es?.close();
  if (!S.caseId) return;
  const src = new EventSource(`/api/cases/${S.caseId}/stream`);
  es = src; lastPing = Date.now();
  const on = (name, fn) => src.addEventListener(name, (e) => {
    const data = JSON.parse(e.data), run = () => { if (es === src && S.data) fn(data); };
    if (held && name !== 'ping') held.push(run); else run();
  });
  let first = true;
  src.onopen = () => { setOnline(true); if (!first) reload(); first = false; };
  src.onerror = () => { setOnline(false); if (src.readyState === EventSource.CLOSED) setTimeout(() => { if (es === src) reconnect(); }, 5000); };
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
  for (const k of ['stats', 'resources', 'tasks', 'team']) on(k, (d) => { S.data[k] = d; draw(); });
  on('case', (d) => { S.data.case = named(d); M.drawCase(); draw(); ensureCard(); });
  on('settings', (d) => { S.data.settings = d; });
  on('grounds', (d) => { S.data.grounds = d; M.drawGrounds(); draw(); });
  on('pins', (d) => { S.data.pins = d; M.drawPins(showPin); draw(); drawAlert(); });
  on('areas', (d) => { S.data.areas = d; M.drawAreas(showArea); draw(); });
  on('needs', (d) => { S.data.needs = d; drawHelpers(); draw(); });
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
setInterval(() => { if (S.caseId && Date.now() - lastPing > 40_000) { setOnline(false); reconnect(); } }, 10_000);
setInterval(() => { if (document.hidden) return; if (S.caseId) draw(); else { loadOverview(); freshInbox(0); } }, 30_000);
document.addEventListener('visibilitychange', () => { if (!document.hidden && Date.now() - lastPing > 20_000) reconnect(); });
addEventListener('offline', () => setOnline(false));

// Emergency bar at the top until someone settles it.
const muted = new Set();
function drawAlert() {
  const p = S.data?.pins.find((x) => (x.type === 'sos' || x.type === 'found') && x.status === 'open' && !muted.has(x.id) && Date.now() - x.t < 12 * 3600_000);
  $('#alert').hidden = !p;
  if (!p) return;
  $('#alert').className = p.type;
  put('#alert', html`${icon(PINS[p.type].icon)}<b>${p.type === 'sos' ? t('{who} needs help', { who: who(p.author) ?? t('A searcher') }) : p.quiet ? t('Found? Only the organisers know') : t('Someone reported finding them')}</b>
    ${p.hidden ? '' : html`<button class="btn sm" data-act="pin-goto" data-id="${p.id}">${t('Show')}</button>`}<button class="mini" data-act="mute" data-id="${p.id}" aria-label="${t('Hide')}">${icon('x')}</button>`);
}

// ---- picking a place on the map ----
let placing = null;
function place(text, from) {
  placing?.done(null);
  if (from) M.jumpTo(from.lat, from.lng, 16);
  document.body.classList.add('placing');
  $('#placing').hidden = false; $('#cross').hidden = false;
  put('#placing', html`<p>${text}</p><div><button class="btn" data-act="place-no">${t('Cancel')}</button><button class="btn solid" data-act="place-ok">${t('Here')}</button></div>`);
  return new Promise((ok) => {
    placing = { done: (v) => { placing = null; document.body.classList.remove('placing'); $('#placing').hidden = true; $('#cross').hidden = true; ok(v); } };
  });
}
const crossPos = () => {
  const r = $('#cross').getBoundingClientRect();
  return M.atPixel(r.x + r.width / 2, r.y + r.height / 2);
};
async function outline(save) {
  S.open = false; draw();
  const tool = M.drawArea((n) => put('#placing', html`<p>${n < 3 ? t('Tap the corners of the area on the map.') : t('{n} corners. Save when the outline is complete.', { n })}</p><div><button class="btn" data-act="place-no">${t('Cancel')}</button><button class="btn" data-act="area-undo" aria-label="${t('Undo')}">${icon('undo-2')}</button><button class="btn solid" data-act="place-ok" ${n < 3 ? html`disabled` : ''}>${t('Done')}</button></div>`));
  document.body.classList.add('placing');
  $('#placing').hidden = false;
  put('#placing', html`<p>${t('Tap the corners of the area on the map.')}</p><div><button class="btn" data-act="place-no">${t('Cancel')}</button></div>`);
  const ok = await new Promise((done) => { placing = { done, undo: () => tool.undo() }; });
  placing = null; document.body.classList.remove('placing'); $('#placing').hidden = true;
  if (ok) await save(tool.pts);
  tool.stop();
  showTab('areas');
}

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
const busy = () => { if (!track.on && !waiting()) return false; toast(t('Finish your search and wait until it is uploaded.'), true); return true; };
const leave = async () => { await caches.delete('data-1').catch(() => {}); location.href = S.solo && S.caseId ? `/s/${S.caseId}` : '/'; };
const afterMe = () => { put('#composer', ''); if (S.caseId) reconnect(); draw(); loadOverview(); };
const here = async () => { if (track.pos) return track.pos; if (gpsProblem() === 'insecure') { D.insecure(); return null; } return locate(); };
const sendPin = async (body, file) => toast(await send(`/api/cases/${S.caseId}/pins`, body, file) ? t('Sent, thank you') : t('No signal. Saved, and it will be sent automatically.'));
const url = () => `/api/cases/${S.caseId}`;

const ACT = {
  lang: () => D.switchLang(),
  close: () => D.closeDialog(),
  'open-case': (id) => openCase(id),
  home: () => openCase(null),
  async 'new-case'() {
    D.closeDialog();
    if (!await needAccount(t('Whoever starts a search is responsible for it, so it needs an account.'))) return;
    const pos = await place(t('Drag the map to where they were last seen.'), await (gpsProblem() ? null : locate().catch(() => null)));
    if (!pos) return;
    const r = await D.caseForm(null, { seen_lat: pos.lat, seen_lng: pos.lng });
    if (r?.id) { await openCase(r.id); toast(t('The search is live. Share the link!')); }
  },
  async profile() { if (!S.me && busy()) return; if (await D.profile()) afterMe(); },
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
  devices: D.devices,
  async 'drop-device'(id) { await api('DELETE', `/api/me/devices/${id}`); await D.devices(); },
  async 'admin-key'() { if (await D.adminKey()) { toast(t('You are signed in as operator')); afterMe(); } },
  operators: D.operators,
  async notifications() { if (await D.notifications(locate)) toast(t('Saved')); },
  async follow() { if (await needMe(t('Choose how the team sees you.')) && await D.follow()) toast(t('Saved')); },
  async 'invite-operator'() { const { code } = await api('POST', '/api/operators'); D.showLink(t('Invite an operator'), t('Send it only to the person you mean. Works once, for 24 hours. They will need an account.'), `${location.origin}/join/${code}`); },
  async 'drop-operator'(id) { if (await D.confirmBox(t('Remove this operator?'), t('They keep their account and their role in single searches.'), t('Remove'), 'red')) await api('DELETE', `/api/operators/${id}`); await D.operators(); },
  async 'device-link'() { const { code } = await api('POST', '/api/me/link'); D.showLink(t('Use on another device'), t('Scan it with the other phone, or open the link there. Works once, for 15 minutes. Don’t give it to anyone: they could act in your name.'), `${location.origin}/join/${code}`); },
  async copy(id) { try { await navigator.clipboard.writeText(id); } catch { $('.copy').select(); document.execCommand('copy'); } toast(t('Link copied')); },
  tab: (id) => showTab(id),
  layers: () => D.layers((name, on) => {
    if (name === 'base') { M.setSatellite(!!on); return; }
    S.layers[name] = on;
    localStorage.setItem('layers', JSON.stringify(S.layers));
    drawMap();
  }),
  manage: D.manage,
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
    S.open = false; draw();
    const pos = await place(t('Drag the map to where help is needed.'));
    S.open = true; draw();
    if (pos) await sendTo(null, pos);
  },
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
    if (n.pin) showPin(n.pin); else { S.open = true; draw(); }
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
  'need-goto'(id) { const n = S.data.needs.find((x) => x.id === id); D.closeDialog(); S.view = 'people'; S.crew = 'offers'; S.open = false; draw(); drawMap(); M.goTo(n.lat, n.lng, 14); },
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
  'order-map'() { const g = myJob(); S.open = false; draw(); M.goTo(g.lat, g.lng); },
  async 'available-off'() { await api('POST', `${url()}/available`, { on: false }); toast(t('The team no longer sees where you are.')); },
  'offer-goto'(id) { const o = S.data.offers.find((x) => x.id === id); D.closeDialog(); S.view = 'people'; S.crew = 'offers'; S.open = false; draw(); drawMap(); M.goTo(o.lat, o.lng, 14); },
  'offer-status': async (id, d) => { await api('PATCH', `${url()}/offers/${id}`, { status: d.v }); D.closeDialog(); },
  'offer-del': async (id) => { await api('DELETE', `${url()}/offers/${id}`); D.closeDialog(); },
  'pin-open': (id) => showPin(id),
  async locate() { const p = await here(); if (p) { M.showMe(p); M.goTo(p.lat, p.lng); } },
  async start() {
    if (gpsProblem()) { D.insecure(); return; }
    if (!await needMe(t('You can help with your name or anonymously.'))) return;
    const r = await D.startSearch();
    if (!r) return;
    await start(S.caseId, r.mode, r.people);
    navigator.storage?.persist?.();
    M.saveMapAround({ lat: S.data.case.seen_lat, lng: S.data.case.seen_lng });
    centered = false; S.open = false; draw();
  },
  async stop() {
    if (!await D.confirmBox(t('Finish searching?'), t('Your location disappears from the map, the covered strip stays.'), t('Finish'))) return;
    const j = stop();
    M.showMe(null); draw();
    toast(S.online ? t('Thank you! You searched {n} meters.', { n: Math.round(j.meters) }) : t('Thank you! Your track is on your phone and uploads once there is signal.'));
  },
  async pocket() { $('#pocket').hidden = false; put('#pocket', pocketView()); await document.documentElement.requestFullscreen?.().catch(() => {}); },
  'gap-ok': () => { track.gap = 0; drawMain(); layoutSheet(); },
  sos: () => urgent('sos'), found: () => urgent('found'),
  async report() {
    if (!await needMe(t('Join with your name or anonymously to report.'))) return;
    S.open = false; draw();
    const pos = await place(t('Drag the map to the exact place.'), track.pos);
    const r = pos && await D.report();
    if (r) await sendPin({ ...r.body, ...pos }, r.file);
  },
  photo: (id) => D.photo(id),
  'pin-goto'(id) { const p = S.data.pins.find((x) => x.id === id); D.closeDialog(); S.view = 'pins'; S.open = false; draw(); drawMap(); M.goTo(p.lat, p.lng, 17); },
  'pin-status': async (id, d) => { await api('PATCH', `${url()}/pins/${id}`, { status: d.v }); D.closeDialog(); },
  async 'pin-tell'(id) { if (await D.confirmBox(t('Tell everyone?'), t('Every searcher sees that somebody was found, but not where. This can’t be undone.'), t('Tell everyone'))) await api('POST', `${url()}/pins/${id}/tell`); },
  async 'pin-del'(id) { if (await D.confirmBox(t('Delete this report?'), t('This can’t be undone.'), t('Delete'), 'red')) await api('DELETE', `${url()}/pins/${id}`); },
  mute: (id) => { muted.add(id); drawAlert(); },
  'area-goto'(id) { const a = S.data.areas.find((x) => x.id === id); S.open = false; draw(); M.fit(a.polygon, 17); },
  'person-goto'(id) { const s = S.data.searchers.find((x) => x.id === id); S.open = false; draw(); M.goTo(s.lat, s.lng); },
  'person-menu'(id) { const s = S.data.searchers.find((x) => x.id === id); D.memberForm({ ...s, role: S.data.team.find((m) => m.user_id === s.user_id)?.role }); },
  member: (id) => D.memberForm(S.data.team.find((m) => m.user_id === id)),
  async claim(id, d) { if (await needMe(t('Tell us who is taking it.'))) {
    await api('PATCH', `${url()}/${d.kind}/${id}`, { status: d.v });
    const a = d.v === 'done' && d.kind === 'areas' && S.data.areas.find((x) => x.id === id), p = a && V.covered(a);
    if (a && p < 60 && await D.confirmBox(t('Was the rest searched too?'), t('Phones recorded only {n}% of this area. If others searched it without the app, mark it as searched.', { n: p }), t('Yes, mark it'))) await D.groundForm(a.polygon);
  } },
  async 'del-claim'(id, d) { if (await D.confirmBox(t('Delete it?'), t('This can’t be undone.'), t('Delete'), 'red')) await api('DELETE', `${url()}/${d.kind}/${id}`); },
  'draw-area': () => outline(D.areaForm),
  async 'add-ground'() { if (await needMe(t('Tell us who is reporting it.'))) await outline((pts) => D.groundForm(pts)); },
  'ground-ok': (id) => api('PATCH', `${url()}/grounds/${id}`, {}),
  async 'ground-del'(id) { if (await D.confirmBox(t('Delete it?'), t('This can’t be undone.'), t('Delete'), 'red')) await api('DELETE', `${url()}/grounds/${id}`); },
  'ground-goto'(id) { const g = S.data.grounds.find((x) => x.id === id); S.open = false; draw(); M.fit(g.polygon, 17); },
  async join() { if (await needMe(t('The team sees this name when deciding.'))) { await api('POST', `${url()}/join`, {}); toast(t('Sent. The team will let you in.')); } },
  'let-in': (id) => api('POST', `${url()}/roles`, { user_id: id, role: 'trusted' }), refuse: (id) => api('POST', `${url()}/roles`, { user_id: id, role: null }),
  privacy: D.privacy, 'area-undo': () => placing?.undo?.(),
  'place-ok': () => placing?.done($('#cross').hidden ? true : crossPos()), 'place-no': () => placing?.done(null),
  'add-task': D.taskForm, 'add-resource': D.resourceForm, notice: D.noticeForm, team: D.team, log: D.logBox,
  async 'del-resource'(id) { if (await D.confirmBox(t('Delete it?'), t('This can’t be undone.'), t('Delete'), 'red')) await api('DELETE', `${url()}/resources/${id}`); },
  'edit-case': () => D.caseForm(S.data.case),
  async 'close-case'() {
    if (S.data.case.status === 'active') { if ((await D.closeForm())?.backup) await ACT.backups(); }
    else if (await D.confirmBox(t('Reopen the search?'), t('People can search and report again.'), t('Reopen'))) await api('POST', `${url()}/status`, { status: 'active' });
  },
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
  share: () => D.share(`${location.origin}/s/${S.caseId}`),
  channel: (id) => { S.channel = id; draw(); $('#messages').scrollTop = 1e9; },
  'msg-goto': (id, d) => { S.open = false; draw(); M.goTo(+d.lat, +d.lng); },
  async 'msg-here'() { const p = await here(); if (p) await say({ lat: p.lat, lng: p.lng }); },
  'del-msg': (id) => api('DELETE', `${url()}/messages/${id}`),
};
const answer = (id, status) => api('PATCH', `${url()}/orders/${id}`, { status });
async function urgent(type) {
  const r = await D.urgent(type);
  if (!r) return;
  const pos = await here().catch(() => null) ?? await place(t('No GPS signal. Show on the map where you are.'));
  if (pos) await sendPin({ ...r.body, lat: pos.lat, lng: pos.lng }, null);
}
const say = async (body, file) => { if (!await needMe()) return; if (!await send(`${url()}/messages`, { ...body, staff: S.channel === 'staff' }, file)) toast(t('No signal. Saved, and it will be sent automatically.')); };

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
let centered = false;
track.change = () => {
  drawMain(); layoutSheet();
  if (track.on) M.showMe(track.pos);
  if (track.pos && !centered && track.on?.caseId === S.caseId) { centered = true; M.drawPeople(showPerson); M.goTo(track.pos.lat, track.pos.lng); }
};
duty.moved = () => M.showMe(duty.pos);
track.cells = (cells, at) => { if (track.on?.caseId === S.caseId) M.addCells(cells.filter(([x, y]) => !S.cells.has(x * 2 ** 21 + y)).map(([x, y]) => [x, y, 1, at])); };
track.taken = () => { M.showMe(null); draw(); toast(t('Tracking continues in your other tab.')); };
track.dropped = (msg) => { M.showMe(null); draw(); toast(t('Tracking stopped: {error}', { error: msg }), true); };
outbox.change = () => draw();
outbox.failed = (msg) => toast(t('A saved report could not be sent: {error}', { error: msg }), true);

// ---- startup ----
const route = () => /^\/s\/([\w-]+)/.exec(location.pathname)?.[1] ?? null;
addEventListener('popstate', () => openCase(route(), false));
async function acceptLink(code) {
  history.replaceState(null, '', '/');
  const l = await api('GET', `/api/links/${code}`);
  if (l.kind === 'reset') {
    if (!await D.newPassword((d) => api('POST', `/api/links/${code}`, { password: d.password }))) return null;
    await refreshMe(); toast(t('Password changed')); return null;
  }
  if (l.kind === 'device') {
    if (busy() || !await D.confirmBox(t('Sign in on this device'), t('You’ll use the same profile that created the link.'), t('Join'))) return null;
  } else if (l.kind === 'operator') {
    if (!await D.confirmBox(t('Invitation'), t('You will be an operator of this site, with access to every search.'), t('Accept'))) return null;
    if (!await needAccount(t('Operators need an account.'))) return null;
  } else if (l.kind === 'invite') {
    const role = { admin: 'admin', moderator: t('moderator'), family: t('close relative'), trusted: t('approved volunteer') }[l.role];
    if (!await D.confirmBox(t('Invitation'), t('You will be {role} in the search for {name}.', { role, name: l.case_name }), t('Accept'))) return null;
    if (!await (l.role === 'trusted' || l.role === 'family' ? needMe(t('Choose how the team sees you.')) : needAccount(t('Members of the team need an account.')))) return null;
  }
  const r = await api('POST', `/api/links/${code}`);
  await refreshMe();
  toast(l.kind === 'verify' ? t('E-mail address confirmed') : t('You’re in'));
  return r.case_id;
}
async function refreshMe() { const me = await api('GET', '/api/me'); S.me = me.id ? me : null; }
async function boot() {
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch((e) => console.error('Offline mode unavailable:', e));
  const [me, config] = await Promise.all([api('GET', '/api/me').catch(() => ({})), api('GET', '/api/config').catch(() => ({}))]);
  S.me = me.id ? me : null; S.config = config;
  let id = route();
  S.solo = !!id && !history.state?.list;
  await loadOverview();
  await resume();
  flushOutbox().catch((e) => console.error(e));
  const invite = /^\/join\/([\w-]+)/.exec(location.pathname)?.[1];
  if (invite) { draw(); fitHome(); try { id = await acceptLink(invite); S.solo = !!id; await loadOverview(); } catch (e) { fail(e); } }
  await openCase(id ?? track.on?.caseId ?? null, location.pathname !== '/phone' && id !== route());
  drawAlert();
  if (S.me && !S.me.terms && S.online) D.terms();
  if (location.pathname === '/phone' && gpsProblem()) D.insecure();
}
boot().catch(fail);
