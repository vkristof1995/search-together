// What we show: the side sheet (header, main action, tabs, views) and the chat.
import { cellMeters, polygonCoverage, GRID } from '../geo.js';
import { lang, t } from './i18n.js';
import { wide, ZONES, PINS, PIN_STATUS, S, HELP, ago, areaState, face, kindOf, html, icon, isAdmin, isStaff, km, matches, maxKmh, modeLabel, channel, commonChat, hasChat, muted, mustJoin, ultra, when, who, JOB_ICON, jobOf, needIcon } from './core.js';
import { isMine, track, waiting } from './track.js';
import { myJob, myOffer, myPlace } from './duty.js';
import { outbox } from './outbox.js';
import { bell } from './inbox.js';
import { focus, given, inArea, less, listed, ownTask, partOn, signOn } from './layers.js';
import { distance } from '../geo.js';

const btn = (act, label, { ic, cls = '', id = '' } = {}) => html`<button class="btn ${cls}" data-act="${act}" data-id="${id}">${ic && icon(ic)}<span>${label}</span></button>`;
// The apps have an address of their own (searchtogether://…), because the same app can belong to any server.
export const inApp = (path) => (/Android|iPhone|iPad/.test(navigator.userAgent) ? html`<a class="btn big" href="searchtogether://${path}"><span>${t('I have the app: open it there')}</span></a>` : '');
const circle = (act, ic, label, cls = '') => html`<button class="circle ${cls}" data-act="${act}" aria-label="${label}">${icon(ic)}</button>`;
const empty = (ic, title, text) => html`<div class="empty">${icon(ic)}<b>${title}</b><p>${text}</p></div>`;
const active = () => S.data.case.status === 'active';
const live = () => S.data.stats.live;
export const caseTitle = (c) => (c.age === null ? c.name : `${c.name}, ${c.age}`);
const searching = (n) => (n ? html`<i class="on"></i>${t('{n} searching now', { n })}` : t('nobody is searching right now'));

export const controls = () => html`
  ${circle('profile', 'user-round', t('Profile'))}${bell()}${ultra.matches && hasChat() ? circle('rail', 'message-circle', S.rail ? t('Hide') : t('Chat'), S.rail ? 'on' : unread() ? 'new' : '') : ''}
  <div class="pill"><button data-act="layers" aria-label="${t('Map layers')}">${icon(S.data && less() ? 'list-filter' : 'layers')}</button>
  <button data-act="locate" aria-label="${t('Where am I?')}">${icon('navigation')}</button></div>`;

// The signs of the map: what is what, and at the same time the quickest filter. Their names can be hidden.
export function signs() {
  const count = (list) => list.filter(inArea).length, d = S.data, pins = d.pins.filter((p) => !p.hidden && !p.same_as && p.status !== 'rejected');
  const all = [
    ['heat', '', html`<i class="sg heat"></i>`, t('Searched ground')],
    ['people', '', html`<i class="sg pin people">${icon('footprints')}</i>`, t('Searchers'), count(d.searchers)],
    ...Object.entries(PINS).map(([k, p]) => ['pins', `pins.${k}`, html`<i class="sg pin t-${p.tone}">${icon(p.icon)}</i>`, p.long, count(pins.filter((x) => x.type === k))]).filter(([, part, , , n]) => n || !partOn(part, 'pins')),
    ['areas', '', html`<i class="sg box"></i>`, t('Tasks'), count(d.areas)], ['zones', '', html`<i class="sg box zone"></i>`, t('Zones'), count(d.zones ?? [])],
    ['needs', '', html`<i class="sg pin goal asked">${icon('map-pin')}</i>`, t('Requests'), count(d.needs.filter((n) => n.status !== 'done'))], ...(isStaff() ? [['offers', '', html`<i class="sg pin offer free">${icon('user-round')}</i>`, t('Offers of help'), count(d.offers)]] : []),
  ].filter(([k, , , , n]) => (n !== 0 || !S.layers[k] || k === 'pins') && (given(k) !== 'team' || isStaff()));
  return html`${all.map(([k, part, look, label, n]) => {
    const fixed = given(k) === 'must' || part === 'pins.sos'; // nothing hides a call for help
    return html`<button data-act="sign" data-id="${k}" data-part="${part}" aria-pressed="${String(fixed || signOn(k, part))}" ${fixed ? html`disabled` : ''} title="${label}" aria-label="${label}">${look}${S.legend ? html`<span>${label}</span>${n ? html`<small>${n}</small>` : ''}` : ''}</button>`;
  })}<button class="names" data-act="legend" aria-expanded="${String(S.legend)}" title="${t('Legend')}" aria-label="${t('Legend')}">${icon('chevron-right')}</button>`;
}

// ---- header and the one main action ----
export function head() {
  const c = S.data?.case;
  if (!c) return html`<h1>${S.solo ? t('Search Together') : t('Missing people')}</h1>`;
  let status = searching(live());
  if (!S.online) status = html`<i class="off"></i>${track.on ? t('No signal, your phone is recording') : t('No signal')}`;
  else if (S.stale) status = html`<i class="off"></i>${t('Weak signal, this is not up to date')}`;
  else if (c.status !== 'active') status = c.status === 'found' ? t('Found') : t('Closed');
  return html`${face(c, 'lg')}<div class="t"><h1>${c.name}</h1><small>${status}</small></div>${isStaff() ? circle('manage', 'settings', t('Coordination')) : ''}${S.solo ? '' : circle('home', 'x', t('All missing people'))}`;
}

// Like a courier: available, asked, on the way. Nobody is sent without saying yes.
function onDuty() {
  if (!active()) return '';
  const o = S.data.offers.find((x) => x.mine && x.ready), n = myJob(), at = myPlace();
  if (!n) return o ? html`<div class="row duty"><div class="cell"><i class="on"></i><span class="t"><b>${t('You are available')}</b><small>${t('The team sees roughly where you are while this page is open.')}</small></span></div><button class="btn sm" data-act="available-off">${t('Turn off')}</button></div>` : '';
  const { id, status, checking, others } = n.mine, full = n.status === 'taken' && others > 0, going = status === 'accepted', kind = kindOf(n.kind);
  let company = '';
  if (going) company = others ? t('{n} more on the way', { n: others }) : '';
  else if (full) company = n.count > 1 ? t('Enough people are going already. You can go too, if you like.') : t('Somebody is going already. You can go too, if you like.');
  else if (n.count > 1) company = t('{count} people needed, {n} going so far', { count: n.count, n: others });
  const top = html`<div class="spread"><small>${!going ? t('The team needs you') : checking ? t('Are you still on it?') : t('On your way')}${at ? ` · ${km(distance(at, n))}` : ''}</small><button class="lnk" data-act="order-map">${t('On map')}</button></div>${kind ? html`<b class="kind">${icon(kind.icon)}${kind.label}</b>` : ''}<p class="big">${n.text}</p>${company ? html`<p class="hint">${company}</p>` : ''}`;
  const links = html`<div class="links">${!track.on && S.data.can.ground ? html`<button class="lnk" data-act="start">${t('Search')}</button>` : ''}${track.on ? '' : html`<button class="lnk" data-act="report">${t('Report')}</button>`}${S.data.can.direct ? html`<button class="lnk" data-act="talk" data-id="${S.me.id}">${t('Message the team')}</button>` : ''}<button class="lnk" data-act="order-back" data-id="${id}">${t('I can’t go after all')}</button></div>`;
  if (!going) return html`<div class="notice">${top}<div class="duo">${full ? btn('order-also', t('I’m going too'), { cls: 'go', id }) : btn('order-go', t('I’m going'), { cls: 'go', id })}${btn('order-no', t('I can’t'), { id })}</div>${o ? '' : html`<p class="hint">${t('If you go, the team sees where you are until you are done.')}</p>`}${track.on ? '' : html`<div class="links"><button class="lnk" data-act="found">${t('I found them')}</button><button class="lnk" data-act="sos">${t('SOS')}</button></div>`}</div>`; // nobody in trouble has to answer first
  if (checking) return html`<div class="notice">${top}<div class="duo">${btn('order-go', t('Still on it'), { cls: 'go', id })}${btn('order-done', t('Done'), { id })}</div>${links}</div>`;
  return html`<div class="notice">${top}<div class="duo"><a class="btn go" target="_blank" rel="noopener" href="https://www.google.com/maps/dir/?api=1&destination=${n.lat},${n.lng}">${t('Directions')}</a>${btn('order-done', t('Done'), { id })}</div>${links}</div>`;
}
// Somebody who is out searching must find the way back, and help, from everywhere.
const elsewhere = () => html`<div class="notice"><p>${t('You are still searching for {name}.', { name: track.on.name ?? t('somebody') })}</p><div class="duo">${btn('open-case', t('Go back'), { id: track.on.caseId })}${btn('sos', t('SOS'), { ic: 'siren', cls: 'red' })}</div></div>`;
export function main() {
  if (!S.data) return track.on ? elsewhere() : '';
  // One question at a time: with a request on the screen, the usual two buttons would only compete with it.
  const own = ownTask();
  if (!focus()) return html`${onDuty()}${own ? html`<div class="notice">${claimRow(own.kind, own.x)}</div>` : ''}${brief()}${!wide.matches && !track.on ? waitingForTeam() : ''}${active() && myJob() && !track.on ? '' : mainAction()}`; // on a phone what waits for the team is in sight
  // One task, and nothing beside it but what may be needed on the way.
  const go = own && S.data.can.ground && !track.on && !S.data.case.hold ? btn('start', t('Search'), { ic: 'footprints', cls: 'go big main' }) : '';
  return html`${dangerNote(S.data.case)}${own ? html`<div class="notice">${claimRow(own.kind, own.x)}</div>${go}` : onDuty()}${track.on ? mainAction() : own ? html`<div class="duo">${btn('report', t('Report'))}<button class="btn sos" data-act="sos">${t('SOS')}</button></div>` : ''}
    <div class="links">${!hasChat() || ultra.matches ? '' : S.view === 'chat' ? html`<button class="lnk" data-act="tab" data-id="info">${t('Go back')}</button>` : html`<button class="lnk" data-act="tab" data-id="chat">${t('Chat')}</button>`}<button class="lnk" data-act="show-all">${t('Show everything')}</button></div>`;
}
// Who is missing and what the team has announced, before anything to press. A tap shows all of it.
const briefs = () => active() && !isStaff() && !track.on && !focus() && !myJob() && !myOffer()?.ready;
function brief() {
  const c = S.data.case, line = (ic, text, cls = '') => text && html`<span class="${cls}">${icon(ic)}<span>${text}</span></span>`;
  return briefs() ? html`<button class="brief ${S.brief ? 'all' : ''}" data-act="brief" aria-expanded="${String(!!S.brief)}">${line('megaphone', c.notice, 'said')}${line('clock', `${t('Last seen')}: ${[ago(c.seen_at), c.seen_place].filter(Boolean).join(', ')}`)}${line('shirt', c.clothing)}</button>` : '';
}
function mainAction() {
  if (track.on?.caseId === S.caseId) return tracking();
  if (track.on) return html`${elsewhere()}${active() ? btn('report', t('Report'), { cls: 'big' }) : ''}`;
  if (!active()) return '';
  if (!S.data.can.ground) return html`<div class="duo">${S.data.role === 'pending' ? html`<button class="btn go" disabled>${t('Waiting for approval')}</button>` : btn('join', t('Ask to join'), { cls: 'go' })}${btn('report', t('Report'))}</div>`;
  // One thing stands out. Whoever is available already has offered their help.
  if (isStaff()) return html`${btn('start', t('Search'), { ic: 'footprints', cls: 'go big main' })}<div class="duo three">${btn('need-new', t('New task'))}${btn('report', t('Report'))}<button class="btn sos" data-act="sos">${t('SOS')}</button></div>`;
  const second = myOffer()?.ready ? '' : btn('offer', t('Help in another way'));
  return html`${S.data.case.hold ? dangerNote(S.data.case) : btn('start', t('Search'), { ic: 'footprints', cls: 'go big main' })}<div class="duo three">${second}${btn('report', t('Report'))}<button class="btn sos" data-act="sos">${t('SOS')}</button></div>`;
}
function tracking() {
  const j = track.on, min = Math.floor((Date.now() - j.started) / 60_000), acc = track.pos?.acc;
  let note = '';
  if (track.error) note = html`<p class="warn">${track.error}</p>`;
  else if (!acc) note = html`<p class="hint">${t('Looking for GPS signal…')}</p>`;
  else if (acc > 40) note = html`<p class="warn">${t('Weak GPS (±{acc} m), this doesn’t count as searched', { acc })}</p>`;
  else if (track.fast) note = html`<p class="warn fast" role="status"><b>${t('Too fast: {n} km/h', { n: track.fast })}</b>${t('Above {n} km/h the ground does not count as searched.', { n: maxKmh(j.mode) })}</p>`;
  else if (!S.online) note = html`<p class="hint">${t('No signal · {n} points waiting on your phone', { n: waiting() })}</p>`;
  else note = html`<p class="hint">${t('It counts as searched up to {n} km/h.', { n: maxKmh(j.mode) })}</p>`;
  if (track.gap) note = html`<button class="warn" data-act="gap-ok">${t('Tracking was off for {n} minutes, because the screen was off or the page was closed. Keep this page open, or use pocket mode.', { n: track.gap })}</button>`;
  const { notice, notice_t: at } = S.data.case;
  return html`${notice && at > j.started && !S.heard ? html`<button class="warn" data-act="notice-ok">${notice}</button>` : ''}<div class="nums"><div><b>${Math.floor(min / 60)}:${String(min % 60).padStart(2, '0')}</b><small>${t('time')}</small></div><div><b>${km(j.meters)}</b><small>${t('searched')}</small></div>${btn('stop', t('Finish'), { cls: 'stop' })}</div>
    ${note}
    <div class="quad">${[['report', 'plus', t('Report')], ['pocket', 'moon', t('Pocket')], ['sos', 'siren', t('SOS')]].map(([act, ic, label]) => html`<button data-act="${act}" class="${act}"><span>${icon(ic)}</span>${label}</button>`)}</div>`;
}

export const unread = () => {
  const read = S.data?.read ?? {};
  return (S.data?.messages ?? []).filter((m) => m.t > (read[m.staff ? 'staff' : 'chat'] ?? 0) && !m.mine).length;
};
const requests = () => (isStaff() ? S.data.team.filter((m) => m.role === 'pending') : []);
const newOffers = () => (isStaff() ? S.data.offers.filter((o) => o.status === 'open').length : 0);
const TABS = [['info', t('Details')], ['pins', t('Reports')], ['areas', t('Tasks')], ['people', t('Helpers')], ['chat', t('Chat')]];
export const tabs = () => (S.data && !focus() ? TABS.filter(([id]) => (id !== 'chat' || (!ultra.matches && hasChat())) && (id !== 'people' || (isStaff() && ultra.matches))).map(([id, label]) => {
  const on = S.view === id || (id === 'info' && S.view === 'people' && !(isStaff() && ultra.matches));
  return html`<button role="tab" aria-selected="${String(on)}" data-act="tab" data-id="${id}">${label}${(id === 'chat' && unread()) || (id === 'people' && (newOffers() || requests().length)) || (id === 'pins' && isStaff() && S.data.pins.some((p) => p.status === 'open' && p.type !== 'danger' && p.type !== 'meeting')) || (id === 'areas' && isStaff() && S.data.grounds.some((g) => g.status === 'open')) ? html`<i></i>` : ''}</button>`;
}) : '');

// ---- views ----
const legal = () => html`<div class="links legal"><a class="lnk" href="terms" target="_blank">${t('Terms of use')}</a><a class="lnk" href="privacy" target="_blank">${t('Privacy notice')}</a>${S.config.operator?.email && html`<a class="lnk" href="mailto:${S.config.operator.email}?subject=${encodeURIComponent(`${t('Problem with this page')}: ${location.href}`)}">${t('Report a problem with this page')}</a>`}</div>`;
const help112 = () => html`<div class="row"><a href="tel:112"><span class="t"><b>112</b><small>${t('If you found them, or someone is in trouble')}</small></span><span class="tint">${icon('phone')}</span></a></div>`;
export const home = () => (S.solo ? html`${empty('search', t('This search is no longer available'), t('It may have been closed and deleted.'))}<div class="group">${help112()}</div>` : html`
  ${S.config.found == null ? '' : html`<p class="total">${icon('heart')}${t('People found so far: {n}', { n: S.config.found })}</p>`}
  ${S.lost ? html`<div class="notice"><b>${t('Can’t reach the server')}</b>${S.overview.length ? html`<p>${t('Your phone saved this list earlier.')}</p>` : ''}</div>` : ''}
  <div class="group">${S.overview.filter((c) => !c.deleted_t).map((c) => html`<div class="row"><button data-act="open-case" data-id="${c.id}">${face(c, 'lg')}
    <span class="t"><b>${caseTitle(c)}</b><small>${c.status === 'active' ? c.seen_place || t('unknown place') : c.status === 'found' ? t('Found') : t('Closed')}</small>
    <small>${!c.listed ? t('Waiting for approval') : c.status === 'active' ? c.live ? searching(c.live) : t('Last seen {when}', { when: ago(c.seen_at) }) : ''}</small></span>${icon('chevron-right')}</button></div>`)}</div>
  ${S.overview.length || S.lost ? '' : empty('heart', t('Nobody is missing right now'), '')}
  ${btn('new-case', t('Someone is missing'), { cls: 'big' })}
  <div class="group">${help112()}</div>${legal()}
  ${S.overview.some((c) => c.deleted_t) ? html`<h2>${t('Deleted, can be restored')}</h2><div class="group">${S.overview.filter((c) => c.deleted_t).map((c) => html`<div class="row"><div class="cell"><span class="t"><b>${c.name}</b><small>${t('until {date}', { date: new Date(c.deleted_t + 30 * 86400_000).toLocaleDateString(lang, { month: 'short', day: 'numeric' }) })}</small></span></div><button class="btn sm" data-act="restore" data-id="${c.id}">${t('Restore')}</button><button class="mini" data-act="purge" data-id="${c.id}" aria-label="${t('Delete for good')}">${icon('trash-2')}</button></div>`)}</div>` : ''}`);

const row = (inner, act, id, side = '') => html`<div class="row"><button data-act="${act}" data-id="${id}">${inner}${icon('chevron-right')}</button>${side}</div>`;
const resource = (r) => {
  const del = isStaff() ? html`<button class="mini" data-act="del-resource" data-id="${r.id}" aria-label="${t('Delete')}">${icon('trash-2')}</button>` : '';
  const body = html`<span class="t"><b>${r.title}</b><small>${r.staff ? html`${icon('lock')}` : ''}${r.kind === 'link' ? r.value.replace(/^https?:\/\/(www\.)?/, '') : r.value}</small></span>`;
  if (r.kind === 'note') return html`<div class="row note">${body}${del}</div>`;
  const href = r.kind === 'phone' ? `tel:${r.value.replace(/[^+\d]/g, '')}` : r.value;
  return html`<div class="row"><a href="${href}" target="${r.kind === 'link' ? '_blank' : '_self'}" rel="noopener noreferrer">${body}<span class="tint">${icon(r.kind === 'link' ? 'external-link' : 'phone')}</span></a>${del}</div>`;
};

const offerTitle = () => (isStaff() && newOffers() ? t('{n} new offers of help', { n: newOffers() }) : S.data.offers.some((o) => o.mine) ? t('Your offer of help') : t('Offer other help'));
// Looks like a field over the map, opens the search over everything. Those who only search get it when there is much to find.
export const finder = () => { const d = S.data; if (focus()) return ''; return isStaff() || d.pins.length + d.needs.length + d.areas.length > 8 ? html`<button class="finder" data-act="find">${icon('search')}<span>${t('Find a person, request, report…')}</span></button>` : ''; };
const traitName = (id) => (id.startsWith('own:') ? id.slice(4) : t(S.config?.traits?.find((x) => x.id === id)?.label ?? id));
const dangerNote = (c) => (c.danger && active() ? html`<div class="notice bad"><b>${icon('triangle-alert')} ${t('This person may be dangerous.')}</b><p>${c.hold ? t('Nobody should go out to search now. If you see them, keep away, and tell the team from where.') : t('Do not approach. Call 112.')}</p>
  ${c.risk ? html`<div class="chips red">${c.risk.is.map((x) => html`<span class="tag">${traitName(x)}</span>`)}</div><small>${t('Who says so')}: ${t(S.config?.sources?.find((x) => x.id === c.risk.by)?.label ?? '')}</small>` : ''}<a class="btn stop" href="tel:112">${icon('phone')}<span>112</span></a></div>` : '');
const tellNote = (c) => (c.tell?.length && active() ? html`<div class="fact"><small>${t('What to look out for')}</small><ul class="tell">${c.tell.map((x) => html`<li>${t(x)}</li>`)}</ul></div>` : '');
// All that somebody on their way has to know about the missing person: how to recognise them, and what to do.
export function whom() {
  const c = S.data.case, fact = (label, v) => v && html`<div class="fact"><small>${label}</small><p>${v}</p></div>`;
  return html`${c.photo ? html`<button class="photo" data-act="photo" data-id="${c.photo}"><img src="photos/${c.photo}" alt="${t('Photo of {name}', { name: c.name })}"></button>` : ''}<div class="group">${fact(t('Clothing'), c.clothing)}${tellNote(c)}${fact(t('Description'), c.description)}</div>`;
}
function info() {
  const { case: c, stats, resources } = S.data, staff = isStaff(), w = S.weather;
  const km2 = ((S.data.can.ground ? S.cells.size + [...S.manual].filter((k) => !S.cells.has(k)).length : stats.cells) * cellMeters(c.seen_lat) ** 2) / 1e6;
  const fact = (label, v) => v && html`<div class="fact"><small>${label}</small><p>${v}</p></div>`;
  return html`${c.status === 'found' ? html`<div class="notice good"><b>${t('Found')}</b><p>${t('Thank you to everyone who helped.')}</p>${c.thanks ? btn('thanks', t('What you did together'), { cls: 'go' }) : ''}</div>` : c.status === 'closed' ? html`<div class="notice"><b>${t('This search is closed.')}</b><p>${t('The organisers have ended this search. Nobody needs to go out any more. Thank you for your help.')}</p>${S.data.settings?.outcome === 'dead' ? html`<small>${icon('lock')} ${t('Found, not alive')} · ${t('Only visible to the team')}</small>` : ''}</div>` : ''}
    ${!c.listed ? html`<div class="notice"><b>${t('Only reachable by link')}</b><p>${t('It appears on the public list once the site operator approves it. You can share the link in the meantime.')}</p>${S.me?.admin ? btn('approve', t('Approve'), { cls: 'go' }) : ''}</div>` : ''}
    ${c.vague && active() ? html`<div class="notice"><b>${t('Some details are protected')}</b><p>${t('For the safety of {name}, only approved volunteers see the exact place and the live map. You can still send a report.', { name: c.name })}</p></div>` : ''}
    ${c.notice && !briefs() ? html`<div class="notice"><p>${c.notice}</p><small>${when(c.notice_t)}</small></div>` : ''}
    ${mustJoin() ? html`<div class="notice"><b>${t('Join to see the searchers and reports')}</b><p>${t('Until then the map shows only the place and the searched ground. A name is enough, or stay anonymous.')}</p>${btn('profile', t('Join'), { cls: 'go' })}</div>` : ''}
    ${wide.matches ? waitingForTeam() : ''}
    ${c.hold && !staff && S.data.can.ground && !track.on && !myJob() ? '' : dangerNote(c)}
    ${c.photo ? html`<button class="photo" data-act="photo" data-id="${c.photo}"><img src="photos/${c.photo}" alt="${t('Photo of {name}', { name: c.name })}"></button>` : ''}
    <div class="group">
      ${c.demo ? fact(t('Note'), t('Sample, fictional person')) : ''}
      ${!briefs() && fact(t('Last seen'), html`${ago(c.seen_at)}${c.seen_place && html`<br>${c.seen_place}`}`)}
      ${fact(t('Age'), c.age !== null && String(c.age))}
      ${!briefs() && fact(t('Clothing'), c.clothing)}
      ${fact(t('Description'), c.description)}
      ${tellNote(c)}
      ${c.traits?.length ? html`<div class="fact"><small>${icon('lock')} ${t('What one has to know about them')}</small><div class="chips">${c.traits.map((x) => html`<span class="tag">${traitName(x)}</span>`)}</div></div>` : ''}
      ${fact(t('Health'), c.health)}
      ${fact(t('Police case number'), c.police_ref)}
      ${c.facts.map((x) => html`<div class="fact more"><div><small>${x.staff ? html`${icon('lock')} ` : ''}${x.label}</small>${x.value ? html`<p>${x.value}</p>` : ''}</div>${x.photo ? html`<button data-act="photo" data-id="${x.photo}"><img src="photos/${x.photo}" alt="${x.label}"></button>` : ''}</div>`)}
    </div>
    <div class="group">
      ${row(html`<span class="t two"><b>${live() ? t('{n} searching now', { n: live() }) : t('Nobody is searching right now')}</b><small>${t('{n} people helped · {km2} km² searched', { n: stats.helpers, km2: km2.toLocaleString(lang, { maximumFractionDigits: 1 }) })}</small></span>`, 'tab', 'people')}
      ${active() && (isStaff() || myOffer() || !S.data.can.ground) ? row(html`<span class="t"><b>${offerTitle()}</b><small>${t('Dog, boat, transport, camera footage, anything')}</small></span>`, 'offer') : ''}
      ${w ? html`<div class="fact"><small>${t('Weather on site')}</small><p>${t('{temp}°, {min}° at night · dark from {sunset}', { temp: Math.round(w.temp), min: Math.round(w.min), sunset: w.sunset })}</p></div>` : ''}
    </div>
    <div class="group">${help112()}${resources.map(resource)}
      ${staff ? html`<div class="row"><button class="add" data-act="add-resource">${t('Add a link or phone number')}</button></div>` : ''}</div>
    ${btn('follow', t('Notifications'), { ic: 'bell', cls: 'big' })}
    <div class="duo">${btn('share', t('Share'))}<a class="btn" href="poster/${c.id}" target="_blank"><span>${t('Poster')}</span></a></div>
    ${inApp(`s/${c.id}`)}
    <details class="group"><summary>${t('How to search safely')}${icon('chevron-down')}</summary><ul>
      <li>${t('Don’t go alone, and tell someone where you are heading.')}</li>
      <li>${t('Take a charged phone, a torch, water and a high-visibility vest.')}</li>
      <li>${t('Look into thickets, ditches, sheds and under cars. Stop now and then, call their name, and listen.')}</li>
      <li>${t('If you find an object, don’t touch it. Photograph it, report it, and call 112.')}</li>
      <li>${t('Only enter private land with permission.')}</li>
      <li>${t('If you find them: call 112, stay with them, keep them warm. Don’t post photos of them.')}</li></ul></details>${legal()}`;
}
const tool = (act, label) => html`<div class="row"><button type="button" data-act="${act}"><span class="t"><b>${label}</b></span>${icon('chevron-right')}</button></div>`;
export const manage = (c) => html`<div class="group">
  ${tool('notice', t('Announcement'))}${tool('invite', t('Invite'))}${tool('settings', t('Settings'))}${active() ? tool('close-case', t('Close the search')) : isAdmin() ? tool('close-case', t('Reopen')) : ''}</div>`;
// What is set once, or needed seldom.
export const settings = (c) => html`<div class="group">
  ${tool('edit-case', t('Edit details'))}${isAdmin() ? tool('privacy', t('Who sees what')) : tool('layers-team', t('What others see'))}${tool('team', t('Team'))}${tool('rules', t('Chat and reports'))}${active() ? tool('add-track', t('Add a recorded track')) : ''}${tool('log', t('Log'))}
  <div class="row"><a href="api/cases/${c.id}/gpx" download><span class="t"><b>${t('GPX for rescue teams')}</b></span>${icon('download')}</a></div>
  ${isAdmin() && !active() ? tool('backups', t('Backup and deletion')) : ''}${S.me?.admin && c.listed ? tool('unlist', t('Remove from list')) : ''}</div>`;

// A long list shows its beginning first, so that what comes after it stays within reach.
// Says that the filter of the map leaves something out of a list.
const hides = (n) => (n > 0 ? html`<div class="row less"><div class="cell">${icon('list-filter')}<span class="t">${t('The filter hides {n} here.', { n })}</span></div><button class="lnk" data-act="show-all">${t('Show everything')}</button></div>` : '');
const few = (key, list, n, row) => {
  const short = !S.more.has(key) && list.length > n + 2;
  return html`${(short ? list.slice(0, n) : list).map(row)}${short ? html`<div class="row"><button class="add" data-act="more" data-id="${key}">${t('Show all {n}', { n: list.length })}</button></div>` : ''}`;
};
const canPick = (p) => !p.hidden && !['sos', 'found'].includes(p.type);
function pins() {
  const waits = (p) => (p.status !== 'open' ? 2 : ['sos', 'found'].includes(p.type) ? 0 : 1), every = S.data.pins.filter((p) => !p.same_as), list = listed('pins', every).sort((a, b) => waits(a) - waits(b)), some = isStaff() && list.filter(canPick).length > 1, pick = some && S.pick;
  if (!S.data.can.reports && !every.length) return empty('lock', t('Only the team sees the reports'), t('Did you see them? Found something? Put it on the map with the Report button.'));
  if (!every.length) return empty('flag', t('No reports yet'), t('Did you see them? Found something? Put it on the map with the Report button.'));
  if (!list.length) return hides(every.length);
  return html`${hides(every.length - list.length)}${some ? html`<div class="picking">${pick ? html`<b>${t('{n} selected', { n: pick.size })}</b><button class="btn sm" data-act="pick">${t('Cancel')}</button>` : html`<button class="lnk" data-act="pick">${t('Select several')}</button>`}</div>` : ''}<div class="group">${few('pins', pick ? list.filter(canPick) : list, pick ? 1e4 : 10, (p) => (pick ? html`<label class="row pick-row"><input type="checkbox" data-act="pick-one" data-id="${p.id}" ${pick.has(p.id) ? html`checked` : ''}><span class="ic t-${PINS[p.type].tone}">${icon(PINS[p.type].icon)}</span><span class="t two"><b>${p.text || PINS[p.type].long}</b><small>${[who(p.author), ago(p.t), p.same && t('{n} similar', { n: p.same })].filter(Boolean).join(' · ')}</small></span></label>` : p.hidden
    ? html`<div class="row"><div class="cell"><span class="ic t-green">${icon('heart')}</span><span class="t"><b>${t('Someone reported finding them')}</b><small>${p.status === 'open' ? t('{when} · the team is checking', { when: ago(p.t) }) : `${ago(p.t)} · ${PIN_STATUS[p.status]}`}</small></span></div></div>`
    : row(html`${p.photo ? html`<img class="thumb" src="photos/${p.photo}" alt="" loading="lazy">` : html`<span class="ic t-${PINS[p.type].tone}">${icon(PINS[p.type].icon)}</span>`}
      <span class="t two"><b>${p.text || PINS[p.type].long}</b><small class="st ${p.status}">${p.staff ? icon('lock') : ''}${ago(p.t)}${p.waiting ? ` · ${t('the team is checking')}` : p.status === 'open' ? isStaff() ? ` · ${PIN_STATUS.open}` : '' : ` · ${PIN_STATUS[p.status]}`}${p.same ? ` · ${t('{n} similar', { n: p.same })}` : ''}</small></span>`, 'pin-open', p.id)))}</div>${pick?.size ? html`<div class="picked">${pick.size > 1 ? html`<button class="btn go" data-act="pick-merge">${t('Merge')}</button>` : ''}<button class="btn" data-act="pick-set" data-v="verified">${t('Confirm')}</button><button class="btn" data-act="pick-set" data-v="rejected">${t('Rule out')}</button></div>` : ''}`;
}
export const awayText = (at) => { const me = myPlace(); return me ? ` · ${t('{km} away', { km: km(distance(at, me)) })}` : ''; };
export const middle = (polygon) => polygon.reduce((s, [lat, lng]) => ({ lat: s.lat + lat / polygon.length, lng: s.lng + lng / polygon.length }), { lat: 0, lng: 0 });
// The full report, shown in a dialog.
export function pinCard(p) {
  const staff = isStaff();
  const set = (status, label) => html`<button type="button" class="btn" data-act="pin-status" data-id="${p.id}" data-v="${status}">${label}</button>`;
  return html`${p.photo ? html`<button type="button" class="photo" data-act="photo" data-id="${p.photo}"><img src="photos/${p.photo}" alt="${t('Photo attached to the report')}"></button>` : ''}${(p.files ?? []).map((f) => (f.endsWith('.mp4') ? html`<video class="film" src="photos/${f}" controls playsinline preload="metadata"></video>` : html`<button type="button" class="photo" data-act="photo" data-id="${f}"><img src="photos/${f}" alt="${t('Photo attached to the report')}" loading="lazy"></button>`))}
    ${p.state ? html`<p class="big"><b>${{ alive: t('Alive'), dead: t('Not alive'), unsure: t('Not sure') }[p.state]}</b></p>` : ''}${p.text ? html`<p class="big">${p.text}</p>` : ''}
    <p class="hint">${when(p.t)}${p.author && html` · ${staff && p.user_id && !p.mine ? html`<button type="button" class="lnk" data-act="author" data-id="${p.user_id}" data-name="${p.author}">${who(p.author)}</button>` : who(p.author)}`} · ${PIN_STATUS[p.status]}${p.lat != null ? awayText(p) : ''}</p>
    ${staff && p.same ? html`<h2>${t('{n} similar', { n: p.same })}</h2><div class="group">${S.data.pins.filter((x) => x.same_as === p.id).map((x) => html`<div class="row"><button type="button" data-act="pin-open" data-id="${x.id}"><span class="t two"><b>${x.text || PINS[x.type].long}</b><small>${[who(x.author), when(x.t)].filter(Boolean).join(' · ')}</small></span></button><button type="button" class="btn sm" data-act="pin-apart" data-id="${x.id}">${t('Separate')}</button></div>`)}</div>` : ''}
    <div class="duo"><button type="button" class="btn" data-act="pin-goto" data-id="${p.id}">${t('On map')}</button><a class="btn" target="_blank" rel="noopener" href="https://www.google.com/maps/dir/?api=1&destination=${p.lat},${p.lng}">${t('Directions')}</a></div>
    ${p.phone ? html`<a class="btn big ${p.type === 'sos' ? 'red' : ''}" href="tel:${tel(p.phone)}">${icon('phone')}<span>${t('Call')} · ${p.phone}</span></a>` : ''}
    ${p.quiet ? html`<p class="hint">${icon('lock')} ${t('Only the organisers and the sender know about this.')}</p>${staff && (!p.state || p.state === 'alive') ? html`<button type="button" class="btn" data-act="pin-tell" data-id="${p.id}">${t('Tell everyone')}</button>` : ''}` : ''}
    ${staff ? html`<div class="duo">${p.status !== 'verified' && p.type !== 'sos' ? set('verified', t('Confirm')) : ''}${p.status !== 'rejected' ? set('rejected', t('Rule out')) : ''}</div>` : ''}
    ${staff && active() && p.lat != null ? html`<button type="button" class="btn" data-act="pin-task" data-id="${p.id}">${t('New task here')}</button>` : ''}
    ${staff && active() && p.status !== 'rejected' && !['sos', 'found'].includes(p.type) ? html`<button type="button" class="btn" data-act="pin-zone" data-id="${p.id}">${t('Mark an area')}</button>` : ''}
    ${(staff || (p.mine && p.type === 'sos')) && !['done', 'rejected'].includes(p.status) ? set('done', p.type === 'sos' ? t('Resolved') : t('Settled')) : ''}
    ${staff || p.mine ? html`<button type="button" class="btn bad" data-act="pin-del" data-id="${p.id}">${t('Delete')}</button>` : ''}`;
}

export const covered = (a) => Math.round(polygonCoverage(a.polygon, (x, y) => S.cells.has(x * GRID + y) || S.manual.has(x * GRID + y)) * 100);
function claimRow(kind, x) {
  const attrs = (v) => html`data-act="claim" data-kind="${kind}" data-id="${x.id}" data-v="${v}"`, area = kind === 'areas', p = area && covered(x);
  const state = { open: '', taken: x.mine ? t('You took it') : who(x.who) ?? t('Taken'), done: t('Done') }[x.status];
  const sub = [area && t('{n}% covered', { n: p }), state].filter(Boolean).join(' · ');
  const body = html`${area ? html`<span class="ringp" style="--p:${p}"></span>` : ''}<span class="t two"><b>${x.name ?? x.text}</b><small>${sub}</small></span>`;
  return html`<div class="row ${x.status}">${area ? html`<button data-act="area-goto" data-id="${x.id}">${body}</button>` : html`<div class="cell">${body}</div>`}
    ${x.status === 'open' && active() ? html`<button class="btn sm" ${attrs('taken')}>${t('I’ll take it')}</button>` : ''}
    ${x.status === 'taken' && (x.mine || isStaff()) ? html`<button class="btn sm" ${attrs('done')}>${t('Done')}</button>` : ''}
    ${x.status !== 'open' && (x.mine || isStaff()) && active() ? html`<button class="mini" ${attrs('open')} aria-label="${t('Give back')}">${icon('undo-2')}</button>` : ''}
    ${area && isStaff() && x.status !== 'done' ? html`<a class="mini" href="paper/${S.caseId}/${x.id}" target="_blank" aria-label="${t('Print a paper map')}">${icon('printer')}</a>` : ''}
    ${isStaff() && x.status !== 'taken' ? html`<button class="mini" data-act="del-claim" data-kind="${kind}" data-id="${x.id}" aria-label="${t('Delete')}">${icon('trash-2')}</button>` : ''}</div>`;
}
// A tap on an area of the map: what it is, how far it is, and what I can do about it.
export function areaCard(a) {
  const at = myPlace(), mine = a.status === 'taken' && a.mine, may = active() && a.status !== 'open' && (a.mine || isStaff());
  const claim = (v, label, cls = '') => html`<button type="button" class="btn ${cls}" data-act="claim" data-kind="areas" data-id="${a.id}" data-v="${v}">${label}</button>`;
  const mid = middle(a.polygon);
  return html`<p class="hint">${[t('{n}% covered', { n: covered(a) }), a.status === 'taken' && !a.mine ? who(a.who) ?? t('Taken') : areaState(a), at && t('{km} away', { km: km(distance(at, mid)) })].filter(Boolean).join(' · ')}</p>
    ${a.status === 'open' && active() ? claim('taken', t('I’ll take it'), 'big go') : ''}
    ${mine && active() && !track.on ? html`<button type="button" class="btn big go" data-act="start">${icon('footprints')}<span>${t('Search')}</span></button>` : ''}
    ${may ? html`<div class="duo">${a.status === 'taken' ? claim('done', t('Done')) : ''}${claim('open', t('Give back'))}</div>` : ''}
    <p>${{ open: t('The team marked this part to be searched. Take it, so that others go elsewhere.'), taken: a.mine ? t('Walk through it. The app draws where you have been.') : t('Somebody took it already. Choose another part, so that more ground is covered.'), done: t('This part has been searched.') }[a.status]}</p>`;
}
const groundRow = (g) => html`<div class="row"><button data-act="ground-goto" data-id="${g.id}"><span class="t two"><b>${g.note}</b><small>${t('{n} people', { n: g.people })} · ${when(g.t)}${g.status === 'open' && !isStaff() ? ` · ${t('the team is checking')}` : ''}</small></span></button>
  ${g.status === 'open' && isStaff() ? html`<button class="btn sm" data-act="ground-ok" data-id="${g.id}">${t('Confirm')}</button>` : ''}${isStaff() || g.mine ? html`<button class="mini" data-act="ground-del" data-id="${g.id}" aria-label="${t('Delete')}">${icon('trash-2')}</button>` : ''}</div>`;
// What is needed, for everybody who may see the tasks: whoever is in trouble first, then what the team is looking for people for.
const goingText = (n) => (n.count > 1 ? t('{count} people needed, {n} going so far', { count: n.count, n: n.going }) : n.going ? t('{n} going already', { n: n.going }) : `${kindOf(n.kind)?.label ?? t('Anybody')} · ${ago(n.t)}`);
export const goLabel = (n) => (n.status === 'taken' ? t('I’m going too') : t('I’m going'));
export const takeCard = (n) => html`<p class="hint">${goingText(n)}</p><p>${t('If you go, the team sees where you are until you are done.')}</p>`;
// Areas to search and older tasks stand in the same list: to whoever wants to help, all of them are something to do.
function needed(claims, add) {
  const sos = !active() ? [] : S.data.pins.filter((p) => p.type === 'sos' && !p.hidden && ['open', 'verified'].includes(p.status)), list = !active() ? [] : listed('needs', S.data.needs).filter((n) => n.status !== 'done').sort((a, b) => ORDER[a.status] - ORDER[b.status] || b.t - a.t);
  const busy = myJob()?.mine.status === 'accepted'; // one at a time
  return sos.length || list.length || claims.length || add ? html`<h2>${t('Tasks')}</h2><div class="group" id="needed">${sos.map((p) => html`<div class="row"><button data-act="pin-goto" data-id="${p.id}"><span class="ic sos">${icon('siren')}</span><span class="t two"><b>${t('{who} needs help', { who: who(p.author) ?? t('A searcher') })}</b><small>${[p.text, ago(p.t)].filter(Boolean).join(' · ')}</small></span></button></div>`)}
    ${few('needs', list, 8, (n) => html`<div class="row"><button data-act="need-see" data-id="${n.id}"><span class="ic job ${jobTone[n.status]}">${icon(needIcon(n))}</span><span class="t two"><b>${n.text}</b><small>${n.mine?.status === 'accepted' ? t('On your way') : goingText(n)}</small></span></button>${busy ? '' : html`<button class="btn sm" data-act="need-take" data-id="${n.id}">${goLabel(n)}</button>`}</div>`)}${claims}${add}</div>` : '';
}
const fold = (key, n) => html`<div class="row"><button data-act="more" data-id="${key}" aria-expanded="${String(S.more.has(key))}"><span class="t"><b>${t('Done')}</b></span><b class="count">${n}</b>${icon('chevron-down')}</button></div>`;
function areas() {
  const { grounds, can } = S.data, every = [S.data.areas, S.data.tasks, S.data.zones ?? [], S.data.needs], [list, tasks, zones] = ['areas', 'areas', 'zones'].map((k, i) => listed(k, every[i])), staff = isStaff() && active();
  const gone = every.flat().length - list.length - tasks.length - zones.length - listed('needs', S.data.needs).length;
  if (!can.ground) return empty('lock', t('Only for approved volunteers'), t('Ask to join, and the team will let you in.'));
  if (!every.flat().length && !grounds.length && !active()) return empty('list-checks', t('No tasks'), t('When the team posts one, you can take it on here.'));
  const add = (act, label) => staff && html`<div class="row"><button class="add" data-act="${act}">${label}</button></div>`;
  // Mine first, then what nobody has taken yet. What is done is folded away.
  const ahead = (all) => all.filter((x) => x.status !== 'done').sort((a, b) => !!b.mine - !!a.mine || ORDER[a.status] - ORDER[b.status]), done = (all) => all.filter((x) => x.status === 'done');
  const over = done(list).length + done(tasks).length, rows = [few('areas', ahead(list), 8, (a) => claimRow('areas', a)), few('tasks', ahead(tasks), 8, (k) => claimRow('tasks', k)), ...(over ? [fold('done', over), S.more.has('done') ? html`${few('areas-done', done(list), 8, (a) => claimRow('areas', a))}${few('tasks-done', done(tasks), 8, (k) => claimRow('tasks', k))}` : ''] : [])];
  return html`${hides(gone)}${needed(list.length + tasks.length ? rows : [], add('need-new', t('Ask for something')))}${staff ? html`<p class="hint pad">${t('Click the map, or hold it on a phone, to mark an area or to ask for something there.')}</p>` : ''}
    ${zones.length ? html`<h2>${t('Marked on the map')}</h2><div class="group" id="zones">${few('zones', zones, 8, (z) => html`<div class="row t-${ZONES[z.kind].tone}"><button data-act="zone-goto" data-id="${z.id}"><span class="ic zone">${icon(ZONES[z.kind].icon)}</span><span class="t two"><b>${z.name}</b><small>${[ZONES[z.kind].label, z.note].filter(Boolean).join(' · ')}</small></span></button></div>`)}</div>` : ''}
    <h2>${t('Searched without the app')}</h2><div class="group">${few('grounds', [...grounds].sort((a, b) => (b.status === 'open') - (a.status === 'open')), 5, groundRow)}${active() ? html`<div class="row"><button class="add" data-act="add-ground">${t('Mark searched ground')}</button></div>` : ''}</div>
    <p class="hint pad">${t('For neighbours, firefighters, or anyone who searched without a phone.')}</p>
    ${staff ? html`<h2>${t('Wrongly shown as searched')}</h2><div class="group">${add('walks', t('Choose a walk'))}${add('clear-ground', t('Mark an area'))}</div><p class="hint pad">${t('For example when somebody only drove through.')}</p>` : ''}`;
}

const jobText = (o) => {
  const g = o.order, seen = o.at_t && Date.now() - o.at_t > 5 * 60_000 ? ` · ${t('last seen {when}', { when: ago(o.at_t) })}` : '';
  const say = { missed: () => t('no answer: {place}', { place: g.text }), sent: () => t('asked {when}: {place}', { when: ago(g.t), place: g.text }), accepted: () => t('on the way, {km} left: {place}', { km: km(distance(o, g)), place: g.text }), declined: () => t('can’t go: {place}', { place: g.text }), done: () => t('done: {place}', { place: g.text }) }[g?.status];
  return `${say ? say() : t('available')}${seen}`;
};
export const freeHelpers = (at) => S.data.offers.filter((o) => o.ready && jobOf(o) === 'free').sort((a, b) => distance(at, a) - distance(at, b));
const USE = { free: 0, asked: 1, moving: 1, phone: 2 };
const byUse = (at) => (a, b) => USE[jobOf(a)] - USE[jobOf(b)] || (!a.ready && (a.status === 'contacted') - (b.status === 'contacted')) || distance(at, a) - distance(at, b);
const offerRow = (o, at, end) => html`<div class="row ${!o.ready && o.status === 'contacted' ? 'done' : ''}"><button data-act="offer-open" data-id="${o.id}"><span class="ic job ${jobOf(o)}">${icon(JOB_ICON[jobOf(o)])}</span><span class="t two"><b>${o.text}</b><small>${who(o.name)} · ${o.ready ? jobText(o) : `${km(distance(at, o))}${o.status === 'contacted' ? ` · ${t('contacted')}` : ''}`}</small></span></button>${end ?? html`<a class="mini tint" href="tel:${tel(o.phone)}" aria-label="${t('Call')}">${icon('phone')}</a>`}</div>`;
// On the first screen of a search the team sees only what waits for it: reports, people at the door, requests nobody took, and who could be sent.
function waitingForTeam() {
  if (!isStaff() || !active()) return '';
  const pins = S.data.pins.filter((p) => p.status === 'open' && !p.hidden && !p.same_as), needs = S.data.needs.filter((n) => n.status === 'open'), grounds = S.data.grounds.filter((g) => g.status === 'open');
  const decide = (n, ic, label, act, id, tone = '') => (n ? html`<div class="row"><button data-act="${act}" data-id="${id}"><span class="ic ${tone}">${icon(ic)}</span><span class="t"><b>${label}</b></span><b class="count">${n}</b>${icon('chevron-right')}</button></div>` : '');
  // The most urgent first: a life, then a place nobody goes to, then what may lead to the missing person. Decided on the spot, a tap tells more.
  const small = (act, id, v, ic, label) => html`<button class="mini" data-act="${act}" data-id="${id}" data-v="${v}" aria-label="${label}" title="${label}">${icon(ic)}</button>`;
  const line = (act, id, ic, tone, title, sub, more = '') => html`<div class="row"><button data-act="${act}" data-id="${id}"><span class="ic ${tone}">${icon(ic)}</span><span class="t two"><b>${title}</b><small>${sub}</small></span></button>${more}</div>`;
  const rank = (p) => { const n = ['sos', 'found'].indexOf(p.type); return n >= 0 ? n : ['danger', 'sighting'].includes(p.type) ? 2 : 3; };
  const report = (p) => { const name = p.text || PINS[p.type].long; return line('pin-open', p.id, PINS[p.type].icon, `t-${PINS[p.type].tone}`, name, `${PINS[p.type].long} · ${ago(p.t)}`, rank(p) < 2 ? '' : html`${small('pin-status', p.id, 'verified', 'check', `${t('Confirm')}: ${name}`)}${small('pin-status', p.id, 'rejected', 'x', `${t('Rule out')}: ${name}`)}`); };
  const sorted = [...pins].sort((a, b) => rank(a) - rank(b) || b.t - a.t);
  const all = [...sorted.filter((p) => rank(p) < 2).map((p) => () => report(p)), ...[...needs].sort((a, b) => a.changed_t - b.changed_t).map((n) => () => line('need-see', n.id, 'users-round', 'job asked', n.text, t('Nobody has taken it yet'))),
    ...sorted.filter((p) => rank(p) > 1).map((p) => () => report(p)), ...requests().map((m) => () => html`<div class="row"><div class="cell"><span class="ic t-blue">${icon('user-plus')}</span><span class="t two"><b>${who(m.name)}</b><small>${t('Asking to join')}</small></span></div>${small('let-in', m.user_id, '', 'check', `${t('Let in')}: ${who(m.name)}`)}${small('refuse', m.user_id, '', 'x', `${t('Refuse')}: ${who(m.name)}`)}</div>`)];
  const first = wide.matches ? 3 : 2; // on a phone SOS has to stay in sight
  const rows = [all.length && html`${(S.more.has('decide') ? all : all.slice(0, first)).map((f) => f())}${!S.more.has('decide') && all.length > first ? html`<div class="row"><button class="add" data-act="more" data-id="decide">${t('Show all {n}', { n: all.length })}</button></div>` : ''}`, wide.matches && decide(grounds.length, 'footprints', t('Searched without the app'), 'tab', 'areas'), wide.matches && decide(S.data.offers.length, 'heart-handshake', t('Who offered help'), 'all-helpers', '', 'job free')].filter(Boolean);
  if (!rows.length) return html`<p class="hint pad" id="decide">${t('Nothing is waiting for you right now.')}</p>`;
  return html`<div class="group" id="decide">${rows}</div>`;
}
// The control room's list of offers: type what is needed, the list and the map follow. Nearest first, one tap to call.
export const offerList = () => {
  const c = S.data.case, at = { lat: c.seen_lat, lng: c.seen_lng };
  const list = listed('offers', S.data.offers).filter((o) => !S.query || matches(o, S.query)).sort(byUse(at));
  if (!list.length) return html`<p class="hint pad">${t('Nobody matches')}</p>`;
  return html`<div class="group">${few('offers', list, 8, (o) => offerRow(o, at))}</div>`;
};
export const offerChips = () => HELP.filter((h) => S.data.offers.some((o) => matches(o, h.label))).map((h) => html`<button data-act="query" data-id="${h.label}" aria-pressed="${String(S.query === h.label)}">${icon(h.icon)}${h.label}</button>`);
// What the team needs, and how far the search for somebody has got.
const jobTone = { open: 'asked', taken: 'moving', done: 'free' };
const minutes = (o) => Math.max(1, Math.ceil((o.until - Date.now()) / 60_000));
export const whereIs = (p) => S.data.offers.find((o) => o.id === p.offer) ?? (p.lat === null ? null : p);
function needText(n) {
  const asked = n.people.filter((p) => p.status === 'sent'), p = n.people.find((x) => x.status === 'accepted') ?? n.people.find((x) => x.status === 'done'), name = p && who(p.name), at = p && whereIs(p);
  if (n.status === 'done') return name ? t('done, {name}', { name }) : t('done');
  const going = n.people.filter((x) => x.status === 'accepted').length;
  if (n.status === 'open' && n.count > 1) return `${t('{n} of {count} found', { n: going + n.people.filter((x) => x.status === 'done').length, count: n.count })} · ${asked.length ? t('{n} asked', { n: asked.length }) : t('still looking')}`;
  if (going > 1) return t('{n} people are on the way', { n: going });
  if (n.status === 'taken') return !p ? t('Taken') : p.checking ? t('{name} was asked: still on it?', { name }) : at ? t('{name} is on the way, {km} left', { name, km: km(distance(at, n)) }) : t('{name} is on the way', { name });
  if (!asked.length) return t('nobody yet, still looking');
  return asked.length > 1 ? t('asked {n} people, {min} min left', { n: asked.length, min: minutes(asked[0]) }) : t('asked {name}, {min} min left', { name: who(asked[0].name), min: minutes(asked[0]) });
}
const ORDER = { open: 0, taken: 1, done: 2 };
const needRow = (n) => html`<div class="row ${n.status === 'done' ? 'done' : ''}"><button data-act="need-open" data-id="${n.id}"><span class="ic job ${jobTone[n.status]}">${icon(needIcon(n))}</span><span class="t two"><b>${n.text}</b><small>${needText(n)}</small></span></button></div>`;
const SAID = { sent: t('waiting for an answer'), accepted: t('on the way'), declined: t('can’t go'), missed: t('no answer'), done: t('done') };
const FIRST = ['accepted', 'sent', 'done']; // whoever said no comes last
const peopleOf = (n) => { const rank = (p) => (FIRST.indexOf(p.status) + 4) % 4; return [...n.people].sort((a, b) => rank(a) - rank(b) || b.changed_t - a.changed_t); };
export const needCard = (n) => html`<p class="hint">${kindOf(n.kind)?.label ?? t('Anybody')} · ${needText(n)}</p>
  ${n.people.length ? html`<div class="group">${peopleOf(n).slice(0, S.more.has(n.id) ? undefined : 8).map((p) => html`<div class="row"><button type="button" data-act="contact" data-id="${p.id}">${face(p)}<span class="t"><b>${who(p.name)}</b><small>${SAID[p.status]}${p.status === 'sent' ? '' : ` · ${ago(p.changed_t)}`}</small></span>${icon('chevron-right')}</button>${p.phone || p.offer ? html`<a class="mini tint" href="tel:${tel(S.data.offers.find((o) => o.id === p.offer)?.phone ?? p.phone)}" aria-label="${t('Call')}">${icon('phone')}</a>` : ''}</div>`)}${n.people.length > 8 && !S.more.has(n.id) ? html`<div class="row"><button type="button" class="add" data-act="need-all" data-id="${n.id}">${t('Show all {n}', { n: n.people.length })}</button></div>` : ''}</div>` : ''}
  ${n.status !== 'done' && active() ? html`<div class="duo">${n.status === 'taken' && n.people.filter((p) => p.status === 'accepted').length === 1 ? btnIn('need-next', t('Ask somebody else'), n.id) : ''}${btnIn('need-done', t('Done'), n.id)}</div>` : ''}
  <div class="duo">${btnIn('need-goto', t('On map'), n.id)}${btnIn('need-off', n.status === 'done' ? t('Delete') : t('Call off'), n.id)}</div>`;
// How to reach somebody who was asked: by phone, or here.
export const contactCard = (p) => { const o = S.data.offers.find((x) => x.id === p.offer), phone = o?.phone ?? p.phone; return html`${o ? html`<p>${o.text}</p>` : ''}${phone ? callText(phone, 'go') : ''}${writeTo(p)}`; };
const callText = (phone, cls) => html`<div class="duo"><a class="btn ${cls}" href="tel:${tel(phone)}">${icon('phone')}${t('Call')}</a><a class="btn" href="sms:${tel(phone)}">${icon('message-circle')}${t('Text message')}</a></div>`;
const writeTo = (p) => (p.with && active() ? html`<button type="button" class="btn big" data-act="talk" data-id="${p.with}" data-name="${p.name ?? ''}">${icon('mail')}${t('Message in the app')}</button>` : '');
const btnIn = (act, label, id) => html`<button type="button" class="btn" data-act="${act}" data-id="${id}">${label}</button>`;
const needRows = () => { const all = listed('needs', S.data.needs).sort((a, b) => ORDER[a.status] - ORDER[b.status] || b.changed_t - a.changed_t), done = all.filter((n) => n.status === 'done'); return html`${few('asked', all.filter((n) => n.status !== 'done'), 8, needRow)}${done.length ? fold('met', done.length) : ''}${S.more.has('met') ? few('asked-done', done, 8, needRow) : ''}`; };
function offers() {
  if (!isStaff()) return '';
  const free = S.data.offers.filter((o) => o.ready && jobOf(o) === 'free').length, n = (s) => S.data.needs.filter((x) => x.status === s).length;
  return html`${hides(S.data.offers.length + S.data.needs.length - listed('offers', S.data.offers).length - listed('needs', S.data.needs).length)}${active() ? html`<button class="btn big orange" data-act="need-new">${t('Ask for something')}</button>` : ''}
    ${free || S.data.needs.length ? html`<div class="board">${[['asked', n('open'), t('looking for somebody')], ['moving', n('taken'), t('on the way')], ['free', free, t('available')]].map(([k, v, l]) => html`<div class="job ${k}"><b>${v}</b><small>${l}</small></div>`)}</div>` : ''}
    ${S.data.needs.length ? html`<h2>${t('What is needed')}</h2><div class="group">${needRows()}</div>` : ''}
    ${S.data.offers.length ? html`<h2>${t('Who offered help')}</h2><label class="search">${icon('search')}<input name="query" type="search" placeholder="${t('Name, or what they offer')}" aria-label="${t('Name, or what they offer')}" value="${S.query}" autocomplete="off" enterkeyhint="search"></label>
    <div class="chips" id="offer-chips">${offerChips()}</div><div id="offers">${offerList()}</div>` : html`<p class="hint pad">${t('Offers appear here as people volunteer.')}</p>`}`;
}
const tel = (p) => p.replace(/[^+\d]/g, '');
export const offerCard = (o) => html`<p class="big">${o.text}</p><p class="hint">${o.phone} · ${t('{km} away', { km: km(distance({ lat: S.data.case.seen_lat, lng: S.data.case.seen_lng }, o)) })} · ${when(o.t)}</p>
  ${o.ready ? html`<p>${jobText(o)}</p><div class="duo">${jobOf(o) !== 'free' ? html`<button type="button" class="btn" data-act="need-open" data-id="${o.order.need_id}">${t('Show the request')}</button>` : active() ? html`<button type="button" class="btn" data-act="offer-send" data-id="${o.id}">${icon('navigation')}${t('Send somewhere')}</button>` : ''}</div>` : ''}
  ${callText(o.phone, o.ready ? '' : 'go')}${o.mine ? '' : writeTo(o)}
  <div class="duo"><button type="button" class="btn" data-act="offer-goto" data-id="${o.id}">${t('On map')}</button><button type="button" class="btn" data-act="offer-status" data-id="${o.id}" data-v="${o.status === 'open' ? 'contacted' : 'open'}">${o.status === 'open' ? t('Mark as contacted') : t('Not contacted yet')}</button></div>`;

function people() {
  return html`${requests().length ? html`<h2>${t('Asking to join')} · ${requests().length}</h2><div class="group">${few('requests', requests(), 3, (m) => html`<div class="row"><div class="cell">${face(m)}<span class="t"><b>${who(m.name)}</b>${m.phone ? html`<small>${m.phone}</small>` : ''}</span></div><button class="btn sm" data-act="let-in" data-id="${m.user_id}">${t('Let in')}</button><button class="mini" data-act="refuse" data-id="${m.user_id}" aria-label="${t('Refuse')}">${icon('x')}</button></div>`)}</div>` : ''}${isStaff() ? html`<div class="seg">${[['ground', `${t('On the ground')} · ${live()}`], ['offers', `${t('Resources')} · ${S.data.offers.length}`]].map(([id, l]) => html`<button data-act="crew" data-id="${id}" aria-pressed="${String(S.crew === id)}">${l}</button>`)}</div>` : ''}${isStaff() && S.crew === 'offers' ? offers() : searchersList()}`;
}
function searchersList() {
  const all = listed('people', S.data.searchers).sort((a, b) => isMine(b) - isMine(a) || b.live - a.live || b.t - a.t), list = all.slice(0, S.more.has('searchers') || all.length < 11 ? 300 : 8);
  const gone = S.data.searchers.length - all.length;
  if (!list.length && gone) return hides(gone);
  if (!list.length && isStaff()) return html`<p class="hint pad">${t('Nobody is searching right now')}</p>`;
  if (!list.length && live()) return empty('users-round', t('{n} searching now', { n: live() }), t('To protect them, only volunteers of this search see where they are.'));
  if (!list.length) return empty('users-round', t('Nobody is searching right now'), active() ? t('Start searching and you’ll be the first on the map.') : t('This search is closed.'));
  return html`${hides(gone)}<div class="group">${list.map((s) => html`<div class="row"><button data-act="person-goto" data-id="${s.id}">
      <span class="person ${s.live ? 'live' : 'lost'}">${face(s)}</span>
      <span class="t"><b>${isMine(s) ? t('{name} (you)', { name: who(s.name) }) : who(s.name) ?? t('Volunteer')}</b><small>${s.live ? `${modeLabel(s.mode)}${s.people > 1 ? ` · ${t('{n} people', { n: s.people })}` : ''} · ${km(s.meters)}` : t('no signal, {when}', { when: ago(s.t) })}${s.battery !== null && s.battery !== undefined && s.battery <= 20 ? html` · <em>${icon('battery-low')}${s.battery}%</em>` : ''}</small></span></button>
      ${s.phone ? html`<a class="mini" href="tel:${s.phone.replace(/[^+\d]/g, '')}" aria-label="${t('Call')}">${icon('phone')}</a>` : ''}
      ${isStaff() && !isMine(s) ? html`<button class="mini" data-act="person-menu" data-id="${s.id}" aria-label="${t('Permissions')}">${icon('ellipsis')}</button>` : ''}</div>`)}${all.length > list.length && !S.more.has('searchers') ? html`<div class="row"><button class="add" data-act="more" data-id="searchers">${t('Show all {n}', { n: all.length })}</button></div>` : ''}</div>${all.length > list.length && S.more.has('searchers') ? html`<p class="hint pad">${t('and {n} more on the map', { n: all.length - list.length })}</p>` : ''}`;
}
export const VIEWS = { info, pins, areas, people };

// ---- chat ----
export const channels = () => {
  const fb = S.data.resources.find((r) => r.kind === 'link' && /(facebook|fb)\.com\/groups/i.test(r.value));
  return html`${isStaff() && commonChat() ? html`<div class="seg">${[['all', t('Everyone')], ['staff', t('Team')]].map(([id, l]) => html`<button data-act="channel" data-id="${id}" aria-pressed="${String(S.channel === id)}">${l}</button>`)}</div>` : isStaff() ? html`<b>${t('Chat of the team')}</b>` : ultra.matches ? html`<b>${t('Chat')}</b>` : ''}
    ${fb ? html`<a class="lnk" href="${fb.value}" target="_blank" rel="noopener noreferrer">${t('Facebook group')}</a>` : ''}`;
};
export const pinned = () => {
  const m = channel() === 'all' && S.data.can.chat && S.data.rules?.pinned;
  return m ? html`<div class="pinned"><button data-act="${m.photo ? 'photo' : m.lat != null ? 'msg-goto' : 'pinned'}" data-id="${m.photo ?? ''}" data-lat="${m.lat ?? ''}" data-lng="${m.lng ?? ''}">${icon('pin')}<span><b>${who(m.author)}</b> ${m.text || (m.photo ? t('Photo') : t('I am here'))}</span></button>${isStaff() ? html`<button class="mini" data-act="msg-unpin" aria-label="${t('Unpin')}">${icon('x')}</button>` : ''}</div>` : '';
};
export function messages() {
  if (S.me && !S.data.can.chat) return empty('lock', t('Only for approved volunteers'), t('Ask to join, and the team will let you in.'));
  if (!S.me) return html`<div class="empty">${icon('message-circle')}<b>${t('Agree on who goes where')}</b><p>${t('Join with your name or anonymously to use the chat.')}</p>${btn('profile', t('Join'), { cls: 'go' })}</div>`;
  const list = S.data.messages.filter((m) => m.staff === (channel() === 'staff'));
  if (!list.length) return empty('message-circle', channel() === 'staff' ? t('Only the team can see this') : t('No messages yet'), channel() === 'staff' ? t('Discuss sensitive details here.') : t('Say where you are heading, or ask a question.'));
  return bubbles(list, 'del-msg', isStaff() && channel() === 'all');
}
// tools: the team can pin a message and open its author.
export function bubbles(list, del, tools) {
  let prev = null;
  return list.map((m) => {
    const same = prev?.author === m.author && m.t - prev.t < 10 * 60_000, gap = !prev || m.t - prev.t > 30 * 60_000;
    prev = m;
    return html`${gap ? html`<time>${when(m.t)}</time>` : ''}<div class="msg ${m.mine ? 'mine' : ''} ${same ? 'same' : ''}">${same || m.mine ? '' : face({ name: m.author, avatar: m.avatar }, 'sm')}
      <div>${same || m.mine ? '' : html`<small>${tools && !m.role ? html`<button data-act="author" data-id="${m.user_id}" data-name="${m.author}">${who(m.author)}</button>` : who(m.author)}${m.role ? ` · ${m.role === 'admin' ? 'admin' : t('moderator')}` : ''}</small>`}
      <div class="bub">${m.photo ? html`<button class="photo" data-act="photo" data-id="${m.photo}"><img src="photos/${m.photo}" alt="${t('Photo')}" loading="lazy"></button>` : ''}${m.text ? html`<p>${linkify(m.text)}</p>` : ''}
      ${m.lat != null ? html`<button class="lnk" data-act="msg-goto" data-lat="${m.lat}" data-lng="${m.lng}">${icon('map-pin')}${t('I am here')}</button>` : ''}
      ${tools && S.data.rules?.pinned?.id !== m.id ? html`<button type="button" class="del up" data-act="msg-pin" data-id="${m.id}" aria-label="${t('Pin')}">${icon('pin')}</button>` : ''}${m.mine || isStaff() ? html`<button type="button" class="del" data-act="${del}" data-id="${m.id}" aria-label="${t('Delete message')}">${icon('trash-2')}</button>` : ''}</div></div></div>`;
  });
}
const linkify = (text) => text.split(/(https?:\/\/[^\s<>"]+)/g).map((p, i) => (i % 2 ? html`<a href="${p}" target="_blank" rel="noopener noreferrer">${p}</a>` : p));
// Why I can’t write in the common chat now, or nothing.
export const silenced = () => {
  const why = isStaff() ? '' : S.data.rules?.team ? t('Only the team writes here now.') : muted('chat') ? t('The team stopped your messages until {when}.', { when: when(muted('chat')) }) : '';
  return why && html`${why}${S.data.can.direct ? html` <button class="lnk" data-act="talk" data-id="${S.me.id}" data-cid="${S.caseId}">${t('Write to the team')}</button>` : ''}`;
};
export const composer = () => html`<form data-form="message">
  <label class="mini" aria-label="${t('Send a photo')}">${icon('camera')}<input type="file" name="photo" accept="image/*" hidden></label>
  <button type="button" class="mini" data-act="msg-here" aria-label="${t('Send my location')}">${icon('map-pin')}</button>
  <textarea name="text" rows="1" maxlength="2000" placeholder="${t('Message')}" aria-label="${t('Message')}" enterkeyhint="send"></textarea>
  <button class="mini send" aria-label="${t('Send')}">${icon('arrow-up')}</button></form>`;
export const queued = () => (outbox.count ? html`<p class="hint">${t('{n} messages or reports are waiting for signal. They are sent automatically.', { n: outbox.count })}</p>` : '');
