// Pop-up forms. Each returns a promise that resolves to null when dismissed.
import { MODES } from '/geo.js';
import { lang, setLang, t } from './i18n.js';
import { $, MODE_ICON, PINS, S, ago, api, face, HELP, html, icon, isAdmin, isStaff, rich, uploadPhoto, when, who } from './core.js';
import { caseTitle, manage as tools, offerCard, pinCard } from './views.js';
import { satellite } from './map.js';
import { drawCard } from './card.js';

const el = $('#dialog');
let current = null;

export const closeDialog = (value = null) => { const c = current; current = null; if (el.open) el.close(); c?.(value); };
el.addEventListener('cancel', (e) => { e.preventDefault(); closeDialog(); });
el.addEventListener('mousedown', (e) => { if (e.target === el) closeDialog(); });
addEventListener('popstate', () => closeDialog());

// submit(data, form): if it throws, the dialog stays open and shows what went wrong.
export function dialog(title, body, submit) {
  if (current) closeDialog();
  el.innerHTML = html`<form method="dialog" novalidate><header><h2>${title}</h2><button type="button" class="mini" data-act="close" aria-label="${t('Dismiss')}">${icon('x')}</button></header>
    <div class="body">${body}<p class="err" role="alert"></p></div></form>`;
  const form = $('form', el);
  form.onsubmit = async (e) => {
    e.preventDefault();
    if (!submit) return;
    const b = e.submitter, data = Object.fromEntries(new FormData(form));
    if (b?.name) data[b.name] = b.value;
    $('.err', el).textContent = '';
    if (b) b.disabled = true;
    try { closeDialog((await submit(data, form)) ?? true); } catch (err) { if (el.open) $('.err', el).textContent = err.message; } finally { if (b) b.disabled = false; }
  };
  el.showModal();
  return new Promise((ok) => { current = ok; });
}

const field = (name, label, { value = '', type = 'text', max = 200, hint, req, ph = '', rows } = {}) => html`<label class="f"><span>${label}${req ? '' : html` <i>${t('optional')}</i>`}</span>
  ${rows ? html`<textarea name="${name}" rows="${rows}" maxlength="${max}" placeholder="${ph}">${value}</textarea>` : html`<input name="${name}" type="${type}" value="${value}" maxlength="${max}" placeholder="${ph}" autocomplete="off">`}
  ${hint ? html`<small>${hint}</small>` : ''}</label>`;
const photoField = (label, photo) => html`<label class="photo-f">${photo ? html`<img src="/photos/${photo}" alt="">` : icon('camera')}<span>${label}</span><input type="file" name="photo" accept="image/*" hidden></label>`;
const submitBtn = (label, cls = 'solid') => html`<button class="btn big ${cls}">${label}</button>`;
const check = (name, label, hint, on) => html`<label class="check"><input type="checkbox" name="${name}" ${on ? html`checked` : ''}><span><b>${label}</b>${hint ? html`<small>${hint}</small>` : ''}</span></label>`;
const fileOf = (d) => (d.photo?.size ? d.photo : null);

el.addEventListener('change', (e) => {
  const box = e.target.closest('.photo-f');
  if (!box || !e.target.files[0]) return;
  box.querySelector('img, svg').outerHTML = `<img src="${URL.createObjectURL(e.target.files[0])}" alt="">`;
});

export const confirmBox = (title, text, label, cls = 'solid') => dialog(title, html`<p>${text}</p>${submitBtn(label, cls)}`, () => true);

// ---- who am I ----
export async function profile(why) {
  const me = S.me, anon = me?.anon ?? false;
  const r = await dialog(me ? t('Profile') : t('How do you want to help?'), html`
    ${why ? html`<p>${why}</p>` : ''}
    <div class="pick two"><label><input type="radio" name="anon" value="" ${anon ? '' : html`checked`}><span>${icon('user-round')}<b>${t('With my name')}</b><small>${t('Others can see who you are')}</small></span></label>
      <label><input type="radio" name="anon" value="1" ${anon ? html`checked` : ''}><span>${icon('lock')}<b>${t('Anonymously')}</b><small>${me ? `${t('Anonymous')} ${me.num}` : t('Only a number is shown')}</small></span></label></div>
    <div class="named">${photoField(me?.avatar ? t('Change picture') : t('Profile picture'), me?.avatar)}${field('name', t('Your name'), { value: me?.name, max: 40, req: true })}</div>
    <p class="hint anon-h">${t('Nobody can see your name, not even the team. Your location is still on the map while you search. You can switch any time, and it applies to your earlier posts too.')}</p>
    ${field('phone', t('Phone number'), { value: me?.phone, type: 'tel', max: 30, hint: t('Only the team of this search can see it, to reach you in an emergency.') })}
    ${submitBtn(me ? t('Save') : t('Continue'))}
    <div class="links"><button type="button" class="lnk" data-act="lang">${t('Language: English')}</button></div>
    ${me ? html`<div class="links"><button type="button" class="lnk" data-act="device-link">${t('Use on another device')}</button>${me.admin ? '' : html`<button type="button" class="lnk" data-act="admin-key">${t('Operator key')}</button>`}</div>` : ''}`,
  async (d) => {
    const base = { name: d.name, anon: !!d.anon, phone: d.phone, avatar: S.me?.avatar ?? null };
    if (!d.anon && !d.name.trim()) throw new Error(t('Enter your name, or choose anonymous.'));
    S.me = await api('POST', '/api/me', base);
    const file = fileOf(d);
    if (file && !d.anon) S.me = await api('POST', '/api/me', { ...base, avatar: await uploadPhoto(file, 400) });
  });
  return !!r;
}
export const adminKey = () => dialog(t('Operator key'), html`<p>${t('The site operator can edit every search and approves new ones.')}</p>${field('key', t('Key'), { type: 'password', req: true })}${submitBtn(t('Sign in'))}`,
  async (d) => { S.me = await api('POST', '/api/admin', { key: d.key.trim() }); });

export function showLink(title, text, url) {
  const q = window.qrcode(0, 'M'); q.addData(url); q.make();
  return dialog(title, html`<p>${text}</p><img class="qr" alt="${t('QR code')}" src="${q.createDataURL(6, 0)}"><input class="copy" readonly value="${url}" aria-label="Link">
    <button type="button" class="btn big solid" data-act="copy" data-id="${url}">${icon('link')}<span>${t('Copy link')}</span></button>`);
}

// ---- a search ----
const localTime = (at) => { const d = new Date(at - new Date(at).getTimezoneOffset() * 60_000); return d.toISOString().slice(0, 16); };
export const caseForm = (c, pos) => dialog(c ? t('Edit details') : t('Someone is missing'), html`
  ${c ? '' : html`<div class="banner red">${icon('phone')}<div><b>${t('Call 112 first')}</b><p>${t('Don’t wait. This site supports the police search, it doesn’t replace it.')}</p></div></div>`}
  <div class="named">${photoField(t('Picture'), c?.photo)}${field('name', t('Name'), { value: c?.name, max: 80, req: true })}</div>
  <div class="two-f">${field('age', t('Age'), { value: c?.age ?? '', type: 'number' })}${field('seen_at', t('Last seen'), { value: localTime(c?.seen_at ?? Date.now()), type: 'datetime-local', req: true })}</div>
  ${field('seen_place', t('Where were they last seen'), { value: c?.seen_place, ph: t('Town, street, landmark') })}
  ${field('clothing', t('Clothing'), { value: c?.clothing, max: 600 })}
  ${field('description', t('Description'), { value: c?.description, max: 3000, rows: 3, ph: t('Height, hair, distinguishing marks, where they may be heading') })}
  ${field('health', t('Health'), { value: c?.health, max: 600, hint: t('Under “Who sees what” you decide who can read this. By default only the team.') })}
  ${field('police_ref', t('Police case number'), { value: c?.police_ref, max: 80 })}
  ${c ? '' : check('ok', t('I am a relative, or acting at their request'), t('We don’t look for people who are fleeing abuse. Misuse gets reported.'))}
  ${submitBtn(c ? t('Save') : t('Start the search'))}`, async (d) => {
  if (!c && !d.ok) throw new Error(t('Tick the box to confirm you may start this search.'));
  const file = fileOf(d), body = { ...d, seen_at: new Date(d.seen_at).getTime(), ...pos };
  delete body.photo; delete body.ok;
  if (file) body.photo = await uploadPhoto(file);
  return c ? api('PATCH', `/api/cases/${c.id}`, body) : api('POST', '/api/cases', body);
});

// ---- searching, reporting ----
export const startSearch = () => dialog(t('Ready to search?'), html`
  <div class="pick four">${Object.entries(MODES).map(([id, m], i) => html`<label><input type="radio" name="mode" value="${id}" ${i ? '' : html`checked`}><span>${icon(MODE_ICON[id])}<b>${t(m.label)}</b></span></label>`)}</div>
  ${field('people', t('How many of you are there?'), { value: 1, type: 'number', req: true, hint: t('One phone is enough for a group.') })}
  <ul class="plain">
    <li>${icon('smartphone')}<span><b>${t('Keep this page open.')}</b> ${t('Phones stop GPS when the screen is locked. Use pocket mode while you walk.')}</span></li>
    <li>${icon('radio')}<span><b>${t('It works without signal.')}</b> ${t('Your track stays on your phone and uploads by itself later.')}</span></li>
    <li>${icon('eye')}<span><b>${t('Your location is on the map')}</b> ${t('until you press Finish.')}</span></li></ul>
  ${submitBtn(t('Go'), 'go')}`, (d) => ({ mode: d.mode, people: Math.min(500, Math.max(1, Math.round(Number(d.people)) || 1)) }));

const REPORTS = ['sighting', 'clue', 'camera', 'building', 'danger', 'meeting', 'other'];
export const report = () => dialog(t('What are you reporting?'), html`
  <div class="pick three">${REPORTS.map((id, i) => html`<label class="t-${PINS[id].tone}"><input type="radio" name="type" value="${id}" ${i ? '' : html`checked`}><span>${icon(PINS[id].icon)}<b>${PINS[id].label}</b></span></label>`)}</div>
  ${field('text', t('Description'), { max: 1500, rows: 3, req: true, ph: t('When, which way were they going, what were they wearing?') })}
  ${photoField(t('Add a photo'))}
  ${check('staff', t('Only visible to the team'), t('For sensitive details, such as someone’s home.'))}
  ${submitBtn(t('Submit'))}`, (d) => ({ body: { type: d.type, text: d.text, staff: !!d.staff }, file: fileOf(d) }));
export const urgent = (type) => dialog(type === 'sos' ? t('Are you in trouble?') : t('Did you find them?'), html`
  <a class="btn big red" href="tel:112">${icon('phone')}<span>${t('Call 112')}</span></a>
  <p>${type === 'sos' ? t('Call 112 first. If you also report it here, other searchers can see where you are.') : t('Call 112 first and stay with them. If you also report it here, only the team sees the exact place. Others only see that a report came in.')}</p>
  ${field('text', t('What happened?'), { max: 1500, rows: 2 })}
  ${submitBtn(type === 'sos' ? t('Ask searchers for help') : t('Report that I found them'), type === 'sos' ? 'solid' : 'green')}`, (d) => ({ body: { type, text: d.text }, file: null }));
export const pin = (p) => dialog(PINS[p.type].long, pinCard(p));
export const photo = (f) => dialog(t('Photo'), html`<img class="full" src="/photos/${f}" alt="${t('Large photo')}">`);

const layer = (id, label) => check(id, label, null, S.layers[id]);
export const layers = (change) => {
  const done = dialog(t('Map'), html`<div class="pick two maps"><label><input type="radio" name="base" value="" ${satellite ? '' : html`checked`}><span class="m1"><b>${t('Map')}</b></span></label><label><input type="radio" name="base" value="1" ${satellite ? html`checked` : ''}><span class="m2"><b>${t('Satellite')}</b></span></label></div>
    <div class="group switches">${layer('heat', html`<i class="sw heat"></i>${t('Searched ground')}`)}${layer('recent', t('Only the last 24 hours'))}${layer('people', html`<i class="sw live"></i>${t('Searchers')}`)}${layer('pins', t('Reports'))}${layer('areas', t('Areas'))}${layer('rings', t('Distance circles'))}${S.data && isStaff() ? layer('offers', t('Offers of help')) : ''}</div>`);
  $('form', el).onchange = (e) => change(e.target.name, e.target.type === 'checkbox' ? e.target.checked : e.target.value);
  return done;
};
export function offerForm(old) {
  const done = dialog(old ? t('Your offer of help') : t('How can you help?'), html`
    <div class="chips">${HELP.map((h) => html`<button type="button" data-word="${h.label}">${icon(h.icon)}${h.label}</button>`)}</div>
    ${field('text', t('In your own words'), { value: old?.text, max: 600, rows: 4, req: true, ph: t('For example: I can come on Saturday with two friends and a thermal camera drone.') })}
    ${field('phone', t('Phone number'), { value: old?.phone ?? S.me?.phone, type: 'tel', max: 30, req: true, hint: t('Only the team sees it, so they can call you. Deleted when the search ends.') })}
    ${submitBtn(t('Continue'))}
    ${old ? html`<button type="button" class="btn bad" data-act="offer-del" data-id="${old.id}">${t('Withdraw my offer')}</button>` : ''}`, (d) => {
    if (!d.text.trim()) throw new Error(t('Write down how you can help.'));
    if (!d.phone.trim()) throw new Error(t('Enter a phone number so the team can reach you.'));
    return { text: d.text, phone: d.phone };
  });
  // Tapping an example only writes it into the text, so anything else can be added.
  $('.chips', el).onclick = (e) => {
    const word = e.target.closest('[data-word]')?.dataset.word, box = $('textarea', el);
    if (word && !box.value.includes(word)) box.value = [box.value.trim(), word].filter(Boolean).join(', ');
  };
  return done;
}
export const offer = (o) => dialog(who(o.name), offerCard(o));

export const groundForm = (polygon, note = '') => dialog(t('Searched without the app'), html`
  ${field('note', t('Who searched here?'), { value: note, max: 300, req: true, ph: t('Village seniors, volunteer firefighters…') })}
  <div class="two-f">${field('people', t('How many?'), { value: 1, type: 'number', req: true })}${field('at', t('When'), { value: localTime(Date.now()), type: 'datetime-local', req: true })}</div>
  ${isStaff() ? '' : html`<p class="hint">${t('It counts as searched once the team has confirmed it.')}</p>`}
  ${submitBtn(t('Save'))}`, (d) => {
  if (!d.note.trim()) throw new Error(t('Write down who searched here.'));
  return api('POST', `/api/cases/${S.caseId}/grounds`, { polygon, note: d.note, people: Math.round(Number(d.people)) || 1, late: Math.max(0, Date.now() - new Date(d.at).getTime()) || 0 });
});

// ---- sharing ----
export async function share(link, copyText) {
  const { case: c } = await api('GET', `/api/cases/${S.caseId}/public`);
  if (c.status !== 'active') return showLink(t('Share'), t('This search is closed.'), link);
  const blob = await drawCard(c, false), file = new File([blob], 'search.jpg', { type: 'image/jpeg' }), src = URL.createObjectURL(blob);
  const title = t('Missing: {name}', { name: caseTitle(c) }), canFile = navigator.canShare?.({ files: [file] });
  const text = [title, [c.seen_place, c.clothing].filter(Boolean).join('. '), t('Seen them? Call 112. Open the link to help with the search.')].filter(Boolean).join('\n');
  const q = window.qrcode(0, 'M'); q.addData(link); q.make();
  const done = dialog(t('Share'), html`<img class="share-img" src="${src}" alt="${t('Picture for sharing')}">
    ${canFile ? html`<button type="button" class="btn big solid" id="share-native">${t('Share picture and link')}</button>` : ''}
    <div class="duo"><a class="btn" target="_blank" rel="noopener" href="https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(link)}">Facebook</a><button type="button" class="btn" data-act="copy" data-id="${text}\n${link}">${t('Copy text')}</button></div>
    <div class="duo"><a class="btn" href="${src}" download="search.jpg">${t('Save picture')}</a><a class="btn" href="/poster/${S.caseId}" target="_blank">${t('Poster')}</a></div>
    <details class="group"><summary>${t('QR code')}${icon('chevron-down')}</summary><img class="qr" alt="${t('QR code')}" src="${q.createDataURL(6, 0)}"></details>`);
  const native = $('#share-native', el);
  if (native) native.onclick = () => navigator.share({ files: [file], title, text: `${text}\n${link}` }).catch(() => {});
  return done;
}

// ---- who sees what ----
const SEES = { place: t('Exact place last seen'), health: t('Health'), people: t('Where searchers are'), ground: t('Searched ground, tasks'), reports: t('Reports'), chat: t('Chat') };
const PRIVACY = {
  open: [t('Open'), t('For a well-known, simple search'), { place: 0, health: 0, people: 0, ground: 0, reports: 0, chat: 1, review: false, hide_closed: true }],
  balanced: [t('Balanced'), t('Health and unchecked reports stay with the team'), { place: 0, health: 3, people: 1, ground: 0, reports: 1, chat: 1, review: true, hide_closed: true }],
  protected: [t('Protected'), t('If someone may want to harm them: strangers see neither the place nor the map'), { place: 2, health: 3, people: 3, ground: 2, reports: 2, chat: 2, review: true, hide_closed: true }],
};
export function privacy() {
  const cur = S.data.settings, same = (p) => Object.entries(p).every(([k, v]) => cur[k] === v), preset = Object.keys(PRIVACY).find((k) => same(PRIVACY[k][2]));
  const levels = [t('Everyone'), t('Joined volunteers'), t('Approved volunteers'), t('Team')];
  const done = dialog(t('Who sees what'), html`<div class="pick one">${Object.entries(PRIVACY).map(([id, [label, hint]]) => html`<label><input type="radio" name="preset" value="${id}" ${preset === id ? html`checked` : ''}><span><b>${label}</b><small>${hint}</small></span></label>`)}</div>
    <details class="group" ${preset ? '' : html`open`}><summary>${t('Fine-tune')}${icon('chevron-down')}</summary>
      ${Object.entries(SEES).map(([k, label]) => html`<label class="sel"><span>${label}</span><select name="${k}">${levels.map((l, i) => (k === 'chat' && !i ? '' : html`<option value="${i}" ${cur[k] === i ? html`selected` : ''}>${l}</option>`))}</select></label>`)}
      <div class="sel">${check('review', t('The team checks reports first'), t('Volunteers see a sighting only after it is confirmed.'), cur.review)}</div>
      <div class="sel">${check('hide_closed', t('Hide everything once closed'), t('Name, photo and map disappear for everyone but the team.'), cur.hide_closed)}</div></details>
    <p class="hint">${t('Anyone can join, even anonymously. If someone dangerous may be watching, choose “approved volunteers”.')}</p>
    ${submitBtn(t('Save'))}`, (d) => {
    const s = { review: !!d.review, hide_closed: !!d.hide_closed };
    for (const k of Object.keys(SEES)) s[k] = Number(d[k]);
    return api('POST', `/api/cases/${S.caseId}/settings`, s);
  });
  const form = $('form', el);
  form.onchange = (e) => {
    if (e.target.name !== 'preset') { for (const r of form.querySelectorAll('[name=preset]')) r.checked = false; return; }
    for (const [k, v] of Object.entries(PRIVACY[e.target.value][2])) { const f = form.elements[k]; if (f.type === 'checkbox') f.checked = v; else f.value = v; }
  };
  return done;
}

// ---- coordination ----
export const resourceForm = () => dialog(t('New contact'), html`
  <div class="pick three"><label><input type="radio" name="kind" value="link" checked><span>${icon('link')}<b>Link</b></span></label><label><input type="radio" name="kind" value="phone"><span>${icon('phone')}<b>${t('Phone')}</b></span></label><label><input type="radio" name="kind" value="note"><span>${icon('info')}<b>${t('Information')}</b></span></label></div>
  ${field('title', t('Title'), { max: 80, req: true, ph: t('Facebook group, detective, shelter…') })}${field('value', t('Link, number or text'), { max: 1000, req: true })}
  ${check('staff', t('Only visible to the team'))}${submitBtn(t('Add'))}`,
(d) => api('POST', `/api/cases/${S.caseId}/resources`, { ...d, staff: !!d.staff }));
export const noticeForm = () => dialog(t('Announcement'), html`<p>${t('Everyone sees it highlighted at the top of the details.')}</p>${field('notice', t('Text'), { value: S.data.case.notice, max: 500, rows: 3, hint: t('Leave empty to remove it.') })}${submitBtn(t('Publish'))}`,
  (d) => api('PATCH', `/api/cases/${S.caseId}`, { notice: d.notice }));
export const taskForm = () => dialog(t('New task'), html`${field('text', t('What needs doing?'), { req: true, ph: t('Posters to the train station') })}${submitBtn(t('Post it'))}`, (d) => api('POST', `/api/cases/${S.caseId}/tasks`, d));
export const areaForm = (polygon) => dialog(t('New area'), html`${field('name', t('Area name'), { max: 60, req: true, ph: t('Creek, north side') })}${submitBtn(t('Save'))}`, (d) => api('POST', `/api/cases/${S.caseId}/areas`, { ...d, polygon }));
export const closeForm = () => dialog(t('Close the search'), html`<p>${t('GPS tracking stops for everyone and we delete who went where. Only the anonymous coverage map remains. If rescue teams need the GPX, download it first.')}</p>
  <button class="btn big green" name="status" value="found">${icon('heart')}<span>${t('Found')}</span></button><button class="btn big" name="status" value="closed">${t('Close for another reason')}</button>`,
(d) => api('POST', `/api/cases/${S.caseId}/status`, { status: d.status }));

export const manage = () => dialog(t('Coordination'), tools(S.data.case));
const ROLE = { admin: 'Admin', moderator: t('Moderator'), trusted: t('Approved volunteer'), pending: t('Asking to join'), blocked: t('Banned') };
export const team = () => dialog(t('Team'), html`
  <p>${rich(t('**Admins** manage everything, including the team. **Moderators** edit the details, links, phone numbers and areas, and check reports. Both apply to this search only.'))}</p>
  <div class="rows">${S.data.team.map((m) => html`<div class="row"><div class="cell">${face(m)}<span class="t"><b>${who(m.name)}</b><small>${ROLE[m.role]}${m.phone && ` · ${m.phone}`}</small></span></div>
    ${isAdmin() || !['admin', 'moderator'].includes(m.role) ? html`<button type="button" class="mini" data-act="member" data-id="${m.user_id}" aria-label="${t('Change role')}">${icon('pencil')}</button>` : ''}</div>`)}</div>
  ${isAdmin() ? html`<div class="duo"><button type="button" class="btn" data-act="invite" data-id="moderator">${icon('user-plus')}<span>${t('Invite a moderator')}</span></button><button type="button" class="btn" data-act="invite" data-id="admin">${icon('shield')}<span>${t('Invite an admin')}</span></button></div>` : ''}
  <button type="button" class="btn" data-act="invite" data-id="trusted">${icon('users-round')}<span>${t('Link for approved volunteers')}</span></button>`);
export const memberForm = ({ user_id, name, role }) => dialog(who(name), html`<div class="stack">
  ${isAdmin() ? html`${role !== 'admin' ? html`<button class="btn big" name="role" value="admin">${t('Make admin')}</button>` : ''}${role !== 'moderator' ? html`<button class="btn big" name="role" value="moderator">${t('Make moderator')}</button>` : ''}` : ''}
  ${role !== 'trusted' && !['admin', 'moderator'].includes(role) ? html`<button class="btn big" name="role" value="trusted">${t('Approve as volunteer')}</button>` : ''}
  ${role ? html`<button class="btn big" name="role" value="">${role === 'blocked' ? t('Lift the ban') : t('Make regular volunteer')}</button>` : ''}
  ${role !== 'blocked' ? html`<button class="btn big red" name="role" value="blocked">${t('Ban from this search')}</button>` : ''}</div>`,
(d) => api('POST', `/api/cases/${S.caseId}/roles`, { user_id, role: d.role || null }));
export async function logBox() {
  const rows = await api('GET', `/api/cases/${S.caseId}/log`);
  return dialog(t('Log'), html`<div class="log">${rows.map((r) => html`<p><b>${who(r.name)}</b> ${t(r.text, { detail: t(r.detail) })}${r.target ? html`: <b>${who(r.target)}</b>` : ''}<small>${when(r.t)}</small></p>`)}</div>`);
}
export const switchLang = () => setLang(lang === 'hu' ? 'en' : 'hu');
export const insecure = () => dialog(t('GPS needs a secure address'), html`<p>${t('Phones only share your location with https addresses.')} ${S.config.httpsUrl ? t('Open it here:') : t('This server has no https address set up yet.')}</p>
  ${S.config.httpsUrl ? html`<a class="btn big solid" href="${S.config.httpsUrl}${location.pathname}">${t('Open securely')}</a>` : ''}`);
