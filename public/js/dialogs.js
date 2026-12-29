// Pop-up forms. Each returns a promise that resolves to null when dismissed.
import { MODES, SEARCHING, polygonKm2 } from '../geo.js';
import { lang, setLang, t } from './i18n.js';
import { S, $, ago, api, areaState, attach, commonChat, face, HELP, html, icon, isAdmin, isStaff, isVideo, km, matches, maxKmh, MODE_ICON, modeLabel, onceKey, PINS, rich, ROOT, route, toast, uploadPhoto, when, who, ZONES } from './core.js';
import { distance } from '../geo.js';
import { inbox as box, inboxView } from './inbox.js';
import { areaCard, awayText, middle, bubbles, contactCard, caseTitle, freeHelpers, goLabel, manage as tools, settings as more, needCard, takeCard, offerCard, pinCard } from './views.js';
import { grouped, satellite } from './map.js';
import { PARTS, SORTS, everything, said } from './find.js';
import { drawCard } from './card.js';
import { chosen, given, inArea, nameOf, less, partOn, quicks } from './layers.js';

const el = $('#dialog');
let current = null;

export const isOpen = () => el.open;
export const closeDialog = (value = null) => { const c = current; current = null; if (el.open) el.close(); c?.(value); };
// Dismissing the file picker also sends a cancel event, which must not close the form with everything typed in it.
el.addEventListener('cancel', (e) => { if (e.target !== el) return; e.preventDefault(); closeDialog(); });
// A tap beside the form must not throw away what was typed into it.
const touched = () => [...el.querySelectorAll('input, textarea')].some((i) => (/radio|checkbox/.test(i.type) ? i.checked !== i.defaultChecked : i.value !== i.defaultValue));
el.addEventListener('mousedown', (e) => { if (e.target === el && !touched()) closeDialog(); });
addEventListener('popstate', () => closeDialog());

// submit(data, form): if it throws, the dialog stays open and shows what went wrong. STAY: it worked, but there is more to do here.
export const STAY = Symbol('stay');
export function dialog(title, body, submit) {
  if (current) closeDialog();
  el.onclick = null;
  el.innerHTML = html`<form method="dialog" novalidate><header><h2 id="dialog-t">${title}</h2><button type="button" class="mini" data-act="close" aria-label="${t('Dismiss')}">${icon('x')}</button></header>
    <div class="body">${body}<p class="err" role="alert"></p></div></form>`;
  const form = $('form', el);
  form.onsubmit = async (e) => {
    e.preventDefault();
    if (!submit) return;
    const b = e.submitter, data = Object.fromEntries(new FormData(form));
    if (b?.name) data[b.name] = b.value;
    $('.err', el).textContent = '';
    if (b) b.disabled = true;
    try { const r = await submit(data, form); if (r !== STAY) closeDialog(r ?? true); } catch (err) { if (el.open) { $('.err', el).textContent = err.message; $('.err', el).scrollIntoView({ block: 'nearest', behavior: 'smooth' }); } } finally { if (b) b.disabled = false; }
  };
  el.showModal();
  return new Promise((ok) => { current = ok; });
}

const field = (name, label, { value = '', type = 'text', max = 200, hint, req, ph = '', rows, ac = 'off' } = {}) => html`<label class="f"><span>${label}${req ? '' : html` <i>${t('optional')}</i>`}</span>
  ${rows ? html`<textarea name="${name}" rows="${rows}" maxlength="${max}" placeholder="${ph}">${value}</textarea>` : html`<input name="${name}" type="${type}" value="${value}" maxlength="${max}" placeholder="${ph}" autocomplete="${ac}">`}
  ${hint ? html`<small>${hint}</small>` : ''}</label>`;
const photoField = (label, photo) => html`<label class="photo-f">${photo ? html`<img src="photos/${photo}" alt="">` : icon('camera')}<span>${label}</span><input type="file" name="photo" accept="image/*" hidden></label>`;
const submitBtn = (label, cls = 'solid') => html`<button class="btn big ${cls}">${label}</button>`;
const check = (name, label, hint, on) => html`<label class="check"><input type="checkbox" name="${name}" ${on ? html`checked` : ''}><span><b>${label}</b>${hint ? html`<small>${hint}</small>` : ''}</span></label>`;
const fileOf = (d) => (d.photo?.size ? d.photo : null);

// Pictures and videos of the report being written, made ready as soon as they are enclosed.
const MAX_FILES = 6;
let enclosed = [];
const tiles = () => { $('.tiles', el).innerHTML = html`${enclosed.map((x, i) => html`<span class="tile">${isVideo(x.file) ? html`<video src="${x.url}" muted preload="metadata"></video>` : html`<img src="${x.url}" alt="">`}<button type="button" class="mini" data-tile="${i}" aria-label="${t('Remove')}">${icon('x')}</button></span>`)}`; };
async function choose(input) {
  const files = [...input.files], err = $('.err', el), list = enclosed;
  input.value = ''; err.textContent = '';
  for (const f of files) {
    try {
      if (list.length >= MAX_FILES) throw new Error(t('A report can have {n} pictures and videos', { n: MAX_FILES }));
      const file = await attach(f);
      if (list !== enclosed || !$('.tiles', el)) return; // the form was closed meanwhile
      list.push({ file, url: URL.createObjectURL(file) });
    } catch (e) { err.textContent = e.message; }
  }
  tiles();
}
el.addEventListener('click', (e) => { const x = e.target.closest('[data-tile]'); if (x) { enclosed.splice(Number(x.dataset.tile), 1); tiles(); } });
el.addEventListener('change', (e) => {
  if (e.target.matches('[data-files]')) { choose(e.target); return; }
  const box = e.target.closest('.photo-f');
  if (!box || !e.target.files[0]) return;
  box.querySelector('img, svg').outerHTML = `<img src="${URL.createObjectURL(e.target.files[0])}" alt="">`;
});

export const askMore = () => dialog(t('Do you offer other help too?'), html`<p>${t('Your search is being recorded already. If you have a dog, a drone or a car, or would go where you are needed, tell the team.')}</p>${submitBtn(t('Yes, I offer help'))}<button type="button" class="btn big" data-act="close">${t('Now I only search')}</button>`, () => true);
export const confirmBox = (title, text, label, cls = 'solid', more = '') => dialog(title, html`<p>${text}</p>${submitBtn(label, cls)}${more}`, () => true);

// ---- terms ----
// Nothing personal is sent before this is ticked; the server refuses it too.
const termsCheck = () => html`<label class="check terms"><input type="checkbox" name="terms"><span>${t('I am at least 16, I accept the [terms of use], and I have read the [privacy notice].').split(/\[|\]/).map((p, i) => (i % 2 ? html`<a href="${i === 1 ? 'terms' : 'privacy'}" target="_blank">${p}</a>` : p))}</span></label>`;
const agreed = async (d) => {
  if (!d.terms) throw new Error(t('Accept the terms first'));
  return (S.config.terms = (await api('GET', '/api/config')).terms); // they may have changed since the page was opened
};
export const terms = () => dialog(t('Terms and privacy'), html`<p>${t('Please read and accept them before you share anything.')}</p>${termsCheck()}${submitBtn(t('Continue'))}`,
  async (d) => { S.me = await api('POST', '/api/me/terms', { terms: await agreed(d) }); });

// ---- who am I ----
const nameFields = (me) => html`<div class="named">${photoField(me?.avatar ? t('Change picture') : t('Profile picture'), me?.avatar)}${field('name', t('Your name'), { value: me?.name, max: 40, req: true, ac: 'name' })}</div>`;
const anonHint = () => html`<p class="hint anon-h">${t('Nobody can see your name, not even the team. Your location is still on the map while you search. You can switch any time, and it applies to your earlier posts too.')}</p>`;
const phoneField = (me) => field('phone', t('Phone number'), { value: me?.phone, type: 'tel', max: 30, ac: 'tel', hint: t('Only the team of this search can see it, to reach you in an emergency.') });
const anonPick = (me) => html`<div class="pick two"><label><input type="radio" name="anon" value="" ${me?.anon ? '' : html`checked`}><span>${icon('user-round')}<b>${t('With my name')}</b><small>${t('Others can see who you are')}</small></span></label>
  <label><input type="radio" name="anon" value="1" ${me?.anon ? html`checked` : ''}><span>${icon('lock')}<b>${t('Anonymously')}</b><small>${me ? `${t('Anonymous')} ${me.num}` : t('Only a number is shown')}</small></span></label></div>`;
async function saveMe(d) {
  const base = { name: d.name, anon: !!d.anon, phone: d.phone, avatar: S.me?.avatar ?? null };
  if (!d.anon && !d.name.trim()) throw new Error(t('Enter your name, or choose anonymous.'));
  if (!S.me) base.terms = await agreed(d);
  S.me = await api('POST', '/api/me', base);
  const file = fileOf(d);
  if (file && !d.anon) S.me = await api('POST', '/api/me', { ...base, avatar: await uploadPhoto(file, 400) });
}
const link = (act, label, type = 'button') => html`<button type="${type}" class="lnk" data-act="${act}">${label}</button>`;
const row = (act, label, ic = 'chevron-right') => html`<div class="row"><button type="button" data-act="${act}"><span class="t"><b>${label}</b></span>${icon(ic)}</button></div>`;

// Quick start for volunteers: no account needed.
export async function guest(why) {
  const r = await dialog(t('How do you want to help?'), html`${why ? html`<p>${why}</p>` : ''}${anonPick()}${nameFields()}${anonHint()}${phoneField()}${termsCheck()}
    ${submitBtn(t('Continue'))}<div class="links"><button class="lnk" name="go" value="account">${t('Sign in or register')}</button></div>`, async (d) => {
    if (d.go) return { account: true };
    await saveMe(d);
  });
  return r?.account ? account('login') : !!r;
}

// Registering and signing in. mode: 'register' | 'login'
export async function account(mode = 'login', why = '') {
  const tab = (id, label) => html`<label><input type="radio" name="mode" value="${id}" ${mode === id ? html`checked` : ''}><span>${label}</span></label>`;
  const done = dialog(t('Your account'), html`${why ? html`<p>${why}</p>` : ''}<div class="seg pickseg">${tab('login', t('Sign in'))}${tab('register', t('Register'))}</div>
    <div class="reg">${field('name', t('Your name'), { value: S.me?.name, max: 40, req: true, ac: 'name' })}</div>
    ${field('email', t('E-mail'), { type: 'email', req: true, ac: 'username' })}${field('password', t('Password'), { type: 'password', req: true, ac: 'current-password' })}
    <p class="hint reg">${t('At least 10 characters. A few random words are easy to remember.')}</p>
    ${S.me ? '' : html`<div class="reg">${termsCheck()}</div>`}
    <button class="btn big solid"><span class="reg">${t('Register')}</span><span class="log-in">${t('Sign in')}</span></button>
    <div class="links log-in"><button class="lnk" name="go" value="forgot">${t('Forgotten password')}</button></div>`, async (d) => {
    if (!d.email.trim()) throw new Error(t('Enter your e-mail address.'));
    if (d.go) {
      if (!S.config.mail) throw new Error(t('This site can’t send e-mail. Ask its operator for a new password.'));
      await api('POST', '/api/forgot', { email: d.email });
      return { sent: true };
    }
    if (d.mode !== 'register' && S.me && S.busy()) throw new Error(t('Finish your search and wait until it is uploaded.')); // it belongs to the profile used until now
    S.me = await api('POST', d.mode === 'register' ? '/api/register' : '/api/login', { name: d.name, email: d.email, password: d.password, ...(d.mode === 'register' && !S.me && { terms: await agreed(d) }) });
  });
  const form = $('form', el), sync = () => { form.elements.password.autocomplete = form.elements.mode.value === 'register' ? 'new-password' : 'current-password'; };
  form.addEventListener('change', sync); sync();
  const r = await done;
  if (r?.sent) { await dialog(t('Check your e-mail'), html`<p>${t('If this address has an account, a link is on its way. It works for an hour.')}</p>${submitBtn('OK')}`, () => true); return false; }
  return !!r;
}

export async function profile() {
  const me = S.me;
  if (!me) return account('login');
  return !!await dialog(t('Profile'), html`${anonPick(me)}${nameFields(me)}${anonHint()}${phoneField(me)}${submitBtn(t('Save'))}
    ${!me.email ? html`<div class="notice"><b>${t('You are helping without an account')}</b><p>${t('Register to keep your profile when you change phones, and to start or coordinate searches.')}</p><button type="button" class="btn go" data-act="register">${t('Register')}</button></div>`
    : me.verified || !S.config.mail ? '' : html`<p class="warn">${t('Your e-mail address is not confirmed yet.')} ${link('verify', t('Send the link again'))}</p>`}
    <div class="group">${row('notifications', t('Notifications'))}${row('account', t('Account'))}${me.admin ? row('operators', t('Operators')) : ''}</div>
    <div class="links">${link('lang', t('Language: English'))}<a class="lnk" href="terms" target="_blank">${t('Terms of use')}</a><a class="lnk" href="privacy" target="_blank">${t('Privacy notice')}</a></div>`, saveMe);
}
// What one needs about the account itself a few times a year: signing in and out, and one's data.
export const mine = () => dialog(t('Account'), html`<div class="group">${S.me.email ? html`${row('change-email', S.me.email)}${row('change-password', t('Change password'))}${row('devices', t('Signed-in devices'))}${row('device-link', t('Use on another device'))}` : ''}${row('logout', S.me.email ? t('Sign out') : t('Leave'), 'log-out')}</div>
  <div class="links"><a class="lnk" href="api/me/data" download>${t('Download my data')}</a>${link('delete-me', t('Delete my profile'))}${S.me.admin ? '' : link('admin-key', t('Operator key'))}</div>`);
// ---- notifications ----
const TOPICS = {
  notice: [t('Announcements'), () => ''],
  mine: [t('What concerns you'), () => t('The team needs you somewhere, your report was confirmed, you got a role')],
  safety: [t('Calls for help, dangers, meeting points'), () => nearOnly()],
  tasks: [t('New areas and tasks'), () => nearOnly()],
  end: [t('Somebody was found, or the search is over'), () => (S.data.role === 'family' ? t('Off for relatives unless you turn it on: this news should come from a person, not from a phone.') : '')],
  chat: [t('Chat messages'), () => ''],
  reports: [t('Confirmed reports'), () => ''],
  progress: [t('Progress of the search'), () => t('Somebody goes out searching, an area is done')],
  team: [t('Work for the team'), () => t('Reports to check, offers, requests to join, lost signals')],
};
const nearOnly = () => (['admin', 'moderator', 'family'].includes(S.data.role) ? '' : t('Only near you, while you are searching'));
const apple = /iPhone|iPad/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const canNotify = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
// Why this browser cannot show any, or nothing if it can.
const obstacle = () => (canNotify() ? Notification.permission === 'denied' ? t('Notifications are blocked. Allow them in the settings of your phone or browser.') : ''
  : apple ? t('On an iPhone, add this page to the home screen first (Share → Add to Home Screen), then open it from there.') : t('This browser can’t show notifications.'));
async function subscribe() {
  const why = obstacle();
  if (why || await Notification.requestPermission() !== 'granted') throw new Error(why || obstacle() || t('Notifications are blocked. Allow them in the settings of your phone or browser.'));
  const reg = await navigator.serviceWorker.ready, key = S.config.push?.web;
  if (!key) throw new Error(t('This browser can’t show notifications.'));
  const bytes = Uint8Array.from(atob(key.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
  const make = () => reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes });
  // A subscription made for another server key has to go first.
  const sub = await make().catch(async (e) => { const old = await reg.pushManager.getSubscription(); if (!old) throw e; await old.unsubscribe(); return make(); });
  const { endpoint, keys } = sub.toJSON();
  await api('POST', '/api/me/push', { kind: 'web', address: endpoint, ...keys, lang });
}
async function unsubscribe() {
  await api('DELETE', '/api/me/push');
  if (canNotify()) await (await (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription())?.unsubscribe();
}
const subscribed = async () => canNotify() && Notification.permission === 'granted' && !!await (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription() && (await api('GET', '/api/me/push')).on;
// What to hear about in this search. Saving also turns them on for this device.
export async function follow() {
  const [{ topics }, on] = await Promise.all([api('GET', `/api/cases/${S.caseId}/follow`), subscribed()]), why = obstacle();
  // Somebody who has not taken part yet starts with the usual ones, and decides here.
  const fresh = !topics.some((x) => x.on);
  return dialog(t('Notifications'), html`${why ? html`<p class="warn">${why}</p>` : ''}<p>${t('What do you want to hear about?')}</p>
    ${topics.map((x) => check(x.id, TOPICS[x.id][0], TOPICS[x.id][1](), x.on || (fresh && !on && ['notice', 'mine'].includes(x.id))))}${submitBtn(on || why ? t('Save') : t('Turn on notifications'))}`, async (d) => {
    await api('POST', `/api/cases/${S.caseId}/follow`, { topics: topics.map((x) => x.id).filter((k) => d[k]) });
    if (!on && !why) await subscribe();
  });
}
// For this device, and for searches that do not exist yet.
export async function notifications(where) {
  const [{ nearby }, on] = await Promise.all([api('GET', '/api/me/push'), subscribed()]), why = obstacle();
  return dialog(t('Notifications'), html`${why ? html`<p class="warn">${why}</p>` : check('on', t('Notifications on this device'), '', on)}
    <label class="sel box"><span>${t('Tell me when somebody is missing or help is needed near me')}</span><select name="km"><option value="">${t('Off')}</option>${[10, 25, 50, 100].map((km) => html`<option value="${km}" ${nearby?.km === km ? html`selected` : ''}>${t('Within {km} km', { km })}</option>`)}</select></label>
    <p class="hint">${t('Your place is stored rounded to about 5 km.')}</p>${submitBtn(t('Save'))}`, async (d) => {
    if (!d.km) { if (nearby) await api('POST', '/api/me/nearby', { km: null }); }
    else if (Number(d.km) !== nearby?.km) await api('POST', '/api/me/nearby', { ...await where(), km: Number(d.km) });
    if (!why && !!d.on !== on) await (d.on ? subscribe() : unsubscribe());
  });
}
// ---- notifications and conversations ----
export function inbox() {
  const done = dialog(t('Notifications'), html`<div class="seg">${[['notices', t('Notifications')], ['messages', t('Messages')]].map(([id, l]) => html`<button type="button" data-act="inbox-tab" data-id="${id}">${l}</button>`)}</div><div id="inbox"></div>
    <button type="button" class="lnk" data-act="inbox-settings">${icon('settings')}${t('What do you want to hear about?')}</button>`);
  drawInbox();
  return done;
}
export const inboxOpen = () => !!$('#inbox', el);
export function drawInbox() {
  const place = $('#inbox', el);
  if (!place) return;
  place.innerHTML = inboxView();
  for (const b of el.querySelectorAll('[data-act="inbox-tab"]')) b.setAttribute('aria-pressed', String(b.dataset.id === box.tab));
}
export let talkWith = null; // whose conversation was opened last
export function talk(id, name, submit) {
  const done = dialog(name, html`<div id="talk"></div><div class="say"><textarea name="text" rows="1" maxlength="2000" placeholder="${t('Message')}" aria-label="${t('Message')}" enterkeyhint="send"></textarea><button class="mini send" aria-label="${t('Send')}">${icon('arrow-up')}</button></div>`, async (d, form) => {
    if (d.text.trim()) { await submit(d.text.trim()); form.elements.text.value = ''; }
    return STAY;
  });
  talkWith = id;
  $('.say textarea', el).onkeydown = (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); e.target.form.requestSubmit($('.say .send', el)); } };
  drawTalk();
  return done;
}
export function drawTalk() {
  const place = $('#talk', el);
  if (!place) return null;
  const list = S.data.direct.filter((m) => m.with === talkWith);
  place.innerHTML = list.length ? bubbles(list, 'del-direct').join('') : html`<p class="hint pad">${isStaff() ? t('Only this person and the team see what you write here.') : t('Only the team sees what you write here.')}</p>`;
  place.scrollTop = 1e9;
  return list.at(-1)?.t ?? null;
}
export const contact = (p) => dialog(who(p.name), contactCard(p));
export const newPassword = (submit, old) => dialog(old ? t('Change password') : t('New password'), html`${old ? field('old', t('Current password'), { type: 'password', req: true, ac: 'current-password' }) : ''}
  ${field('password', t('New password'), { type: 'password', req: true, ac: 'new-password', hint: t('At least 10 characters. A few random words are easy to remember.') })}
  <p class="hint">${t('All your other devices will be signed out.')}</p>${submitBtn(t('Save'))}`, submit);
export const changeEmail = () => dialog(t('Change e-mail address'), html`${field('email', t('New e-mail address'), { type: 'email', req: true, ac: 'email' })}${field('password', t('Password'), { type: 'password', req: true, ac: 'current-password' })}${submitBtn(t('Save'))}`,
  async (d) => { S.me = await api('POST', '/api/me/email', d); });
export async function devices() {
  const list = await api('GET', '/api/me/devices');
  return dialog(t('Signed-in devices'), html`<div class="group">${list.map((d) => html`<div class="row"><div class="cell"><span class="t"><b>${d.device || t('Unknown device')}</b><small>${d.current ? t('this device') : t('last used {when}', { when: ago(d.last_t) })}</small></span></div>
    ${d.current ? '' : html`<button type="button" class="btn sm" data-act="drop-device" data-id="${d.id}">${t('Sign out')}</button>`}</div>`)}</div>`);
}
export const deleteMe = () => dialog(t('Delete my profile'), html`<p>${t('Your name, picture, e-mail, phone number, offers and GPS tracks are deleted for good. Your reports and messages stay under a number, because the search may depend on them.')}</p>
  ${S.me.email ? field('password', t('Password'), { type: 'password', req: true, ac: 'current-password' }) : ''}${submitBtn(t('Delete for good'), 'red')}`, (d) => api('DELETE', '/api/me', { password: d.password }));

export const adminKey = () => dialog(t('Operator key'), html`<p>${t('The site operator can edit every search and approves new ones.')}</p>${field('key', t('Key'), { type: 'password', req: true })}${submitBtn(t('Sign in'))}`,
  async (d) => { S.me = await api('POST', '/api/admin', { key: d.key.trim() }); });

export async function operators() {
  const list = await api('GET', '/api/operators');
  return dialog(t('Operators'), html`<p>${t('They can see and change every search, including phone numbers. Only invite people you trust completely.')}</p>
    <div class="group">${list.map((u) => html`<div class="row"><div class="cell">${face(u)}<span class="t"><b>${who(u.name)}</b>${u.mine ? html`<small>${t('you')}</small>` : ''}</span></div>
    ${u.mine ? '' : html`<button type="button" class="btn sm" data-act="drop-operator" data-id="${u.id}">${t('Remove')}</button>`}</div>`)}</div>
    <button type="button" class="btn big solid" data-act="invite-operator">${t('Invite an operator')}</button>`);
}

export function showLink(title, text, url) {
  const q = window.qrcode(0, 'M'); q.addData(url); q.make();
  return dialog(title, html`<p>${text}</p><img class="qr" alt="${t('QR code')}" src="${q.createDataURL(6, 0)}"><input class="copy" readonly value="${url}" aria-label="Link">
    <button type="button" class="btn big solid" data-act="copy" data-id="${url}">${icon('link')}<span>${t('Copy link')}</span></button>`);
}

// ---- a search ----
export const first112 = () => dialog(t('Call 112 first'), html`<p>${t('Don’t wait. This site supports the police search, it doesn’t replace it.')}</p><a class="btn big red" href="tel:112">${icon('phone')}<span>${t('Call 112')}</span></a>${submitBtn(t('Continue'), '')}`, () => true);
const localTime = (at) => { const d = new Date(at - new Date(at).getTimezoneOffset() * 60_000); return d.toISOString().slice(0, 16); };
// Any other detail, with a name of its own. The inputs have no name, so they stay out of the data of the form.
const factForm = (x = {}) => html`<fieldset class="fact-f" data-photo="${x.photo ?? ''}"><button type="button" class="mini" data-fact="drop" aria-label="${t('Remove')}">${icon('x')}</button>
  <input data-k="label" value="${x.label ?? ''}" maxlength="100" placeholder="${t('Name, for example licence plate')}" aria-label="${t('Name, for example licence plate')}">
  <textarea data-k="value" rows="1" maxlength="2000" placeholder="${t('Value')}" aria-label="${t('Value')}">${x.value ?? ''}</textarea>
  <label class="photo-f">${x.photo ? html`<img src="photos/${x.photo}" alt="">` : icon('camera')}<span>${t('Picture')}</span><input type="file" data-k="file" accept="image/*" hidden></label>
  ${check('', t('Only the team sees it'), '', x.staff)}</fieldset>`;
const readFacts = (form) => [...form.querySelectorAll('.fact-f')].map((f) => {
  const k = (name) => f.querySelector(`[data-k="${name}"]`);
  return { label: k('label').value.trim(), value: k('value').value.trim(), photo: f.dataset.photo || null, staff: f.querySelector('.check input').checked, file: k('file').files[0] };
}).filter((x) => x.label || x.value || x.photo || x.file);
// Chips for what one has to know about them. They have no name, so that they are read here and not with the rest of the form.
const chip = (id, label, on) => html`<label class="chip"><input type="checkbox" data-trait="${id}" ${on ? html`checked` : ''}><span>${label}</span></label>`;
const traitFields = (c) => {
  const all = S.config?.traits ?? [], has = c?.traits ?? [], of = (g) => all.filter((x) => x.group === g).map((x) => chip(x.id, t(x.label), has.includes(x.id)));
  if (!all.length) return ''; // an older server
  const risk = c?.risk ?? { is: [], by: 'police', out: false };
  return html`<div class="facts-f"><b>${t('What one has to know about them')}</b><p class="hint">${t('Seen by the same people as “Health”. Searchers are only told what to do, not why.')}</p>
    <small>${t('Condition')}</small><div class="chips">${of('state')}</div><small>${t('How they may behave')}</small><div class="chips">${of('ways')}${has.filter((x) => x.startsWith('own:')).map((x) => chip(x, x.slice(4), true))}</div>
    <div class="own"><input maxlength="60" data-own placeholder="${t('Add your own')}" aria-label="${t('Add your own')}"><button type="button" class="mini" data-fact="own" aria-label="${t('Add your own')}">${icon('plus')}</button></div></div>
  ${c && S.data.role !== 'admin' ? '' : html`<div class="facts-f danger-f"><b>${t('Danger to others')}</b><p class="hint">${t('Call 112 first: this is a matter for the police. Everybody sees that they may be dangerous, but only the team sees why.')}</p>
    <div class="chips red">${all.filter((x) => x.group === 'danger').map((x) => chip(x.id, t(x.label), risk.is.includes(x.id)))}</div>
    <div class="danger-more"><label class="f"><span>${t('Who says so')}</span><select data-by>${(S.config.sources ?? []).map((x) => html`<option value="${x.id}" ${x.id === risk.by ? html`selected` : ''}>${t(x.label)}</option>`)}</select></label>
    <label class="check"><input type="checkbox" data-out ${risk.out ? html`checked` : ''}><span><b>${t('Volunteers may still go out')}</b><small>${t('Only if the police agreed. Otherwise nobody can start searching, and those who are out are called back.')}</small></span></label></div></div>`}`;
};
const addOwn = (box) => {
  const f = box.querySelector('[data-own]'), text = f.value.trim();
  if (text) box.querySelectorAll('.chips')[1].insertAdjacentHTML('beforeend', chip(`own:${text}`, text, true));
  f.value = ''; return !!text;
};
// Only what differs from before, because anything sent replaces what somebody else may have changed.
const readTraits = (form, c) => {
  const own = form.querySelector('[data-own]');
  if (!own) return {};
  addOwn(own.closest('.facts-f')); // typed, but the plus was not pressed
  const on = [...form.querySelectorAll('[data-trait]:checked')], red = (x) => !!x.closest('.danger-f'), ids = (l) => [...new Set(l.map((x) => x.dataset.trait))];
  const traits = ids(on.filter((x) => !red(x))), is = ids(on.filter(red)), out = {}, same = (a, b) => JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());
  if (!same(traits, c?.traits ?? [])) out.traits = traits;
  if (form.querySelector('.danger-f')) {
    const now = { is, by: form.querySelector('[data-by]').value, out: form.querySelector('[data-out]').checked }, old = c?.risk ?? { is: [] };
    if (!same(is, old.is) || (is.length && (now.by !== old.by || now.out !== old.out))) out.danger = now;
  }
  return out;
};
export function caseForm(c, pos, once) {
  const done = caseDialog(c, pos, once);
  el.onclick = (e) => {
    const b = e.target.closest('[data-fact]');
    if (b?.dataset.fact === 'drop') b.closest('.fact-f').remove();
    if (b?.dataset.fact === 'own') addOwn(b.closest('.facts-f'));
    if (b?.dataset.fact === 'add') { b.insertAdjacentHTML('beforebegin', factForm()); b.previousElementSibling.querySelector('input').focus(); }
  };
  return done;
}
const caseDialog = (c, pos, once = onceKey()) => dialog(c ? t('Edit details') : t('Someone is missing'), html`
  ${c ? '' : html`<a class="banner red" href="tel:112">${icon('phone')}<div><b>${t('Call 112 first')}</b><p>${t('Don’t wait. This site supports the police search, it doesn’t replace it.')}</p></div></a>`}
  <div class="named">${photoField(t('Picture'), c?.photo)}${field('name', t('Name'), { value: c?.name, max: 80, req: true })}</div>
  <div class="two-f">${field('age', t('Age'), { value: c?.age ?? '', type: 'number' })}${field('seen_at', t('Last seen'), { value: localTime(c?.seen_at ?? Date.now()), type: 'datetime-local', req: true })}</div>
  ${field('seen_place', t('Where were they last seen'), { value: c?.seen_place, ph: t('Town, street, landmark') })}
  ${field('clothing', t('Clothing'), { value: c?.clothing, max: 600 })}
  ${field('description', t('Description'), { value: c?.description, max: 3000, rows: 3, ph: t('Height, hair, distinguishing marks, where they may be heading') })}
  ${traitFields(c)}
  ${field('health', t('Health'), { value: c?.health, max: 600, hint: t('Under “Who sees what” you decide who can read this. By default only the team.') })}
  ${field('police_ref', t('Police case number'), { value: c?.police_ref, max: 80 })}
  <div class="facts-f"><b>${t('Other details')}</b><p class="hint">${t('Shown to those who have joined the search, not on the public page, poster or shared picture.')}</p>
    ${(c?.facts ?? []).map(factForm)}<button type="button" class="btn" data-fact="add">${icon('plus')}<span>${t('Add a detail')}</span></button></div>
  ${c ? '' : check('ok', t('I am a relative, or acting at their request'), t('I may share these details and the photo, and I know that they become public. We don’t look for people who are fleeing abuse. Misuse gets reported.'))}
  ${submitBtn(c ? t('Save') : t('Start the search'))}`, async (d, form) => {
  if (!c && !d.ok) throw new Error(t('Tick the box to confirm you may start this search.'));
  const list = readFacts(form), missing = list.find((x) => !x.label || !(x.value || x.photo || x.file));
  if (missing) throw new Error(t('Missing field: {field}', { field: t(missing.label ? 'value' : 'name of the detail') }));
  const factsChanged = list.some((x) => x.file) || JSON.stringify(list) !== JSON.stringify(c?.facts ?? []);
  const file = fileOf(d), body = { ...d, seen_at: new Date(d.seen_at).getTime(), ...pos }, known = readTraits(form, c);
  delete body.photo; delete body.ok;
  if (c) { // only what was changed here, so that two people can edit at the same time
    for (const [k, v] of Object.entries(body)) if (k === 'seen_at' ? d.seen_at === localTime(c.seen_at) : String(v) === String(c[k] ?? '')) delete body[k];
    if (!file && !factsChanged && !Object.keys(body).length && !Object.keys(known).length) return true;
  }
  Object.assign(body, known);
  if (file) body.photo = await uploadPhoto(file);
  if (factsChanged) { body.facts = []; for (const { file: f, ...x } of list) body.facts.push(f ? { ...x, photo: await uploadPhoto(f) } : x); }
  return c ? api('PATCH', `/api/cases/${c.id}`, body) : api('POST', '/api/cases', { ...body, once });
});

// ---- searching, reporting ----
export const startSearch = () => dialog(t('Ready to search?'), html`${S.data.case.tell?.length ? html`<div class="notice"><b>${t('What to look out for')}</b><ul class="tell">${S.data.case.tell.map((x) => html`<li>${t(x)}</li>`)}</ul></div>` : ''}
  <div class="pick three">${SEARCHING.map((id) => [id, MODES[id]]).map(([id, m], i) => html`<label><input type="radio" name="mode" value="${id}" ${i ? '' : html`checked`}><span>${icon(MODE_ICON[id])}<b>${t(m.label)}</b><small>${t('up to {n} km/h', { n: maxKmh(id) })}</small></span></label>`)}</div>
  <p class="hint">${t('If you go faster, only your route is recorded. The ground does not count as searched, because nobody sees enough at that speed.')}</p>
  ${field('people', t('How many of you are there?'), { value: 1, type: 'number', req: true, hint: t('One phone is enough for a group.') })}
  <ul class="plain">
    <li>${icon('smartphone')}<span><b>${t('Keep this page open.')}</b> ${t('Phones stop GPS when the screen is locked. Use pocket mode while you walk.')}</span></li>
    <li>${icon('radio')}<span><b>${t('It works without signal.')}</b> ${t('Your track stays on your phone and uploads by itself later.')}</span></li>
    <li>${icon('eye')}<span><b>${t('Your location is on the map')}</b> ${t('until you press Finish.')}</span></li></ul>
  ${submitBtn(t('Go'), 'go')}`, (d) => ({ mode: d.mode, people: Math.min(500, Math.max(1, Math.round(Number(d.people)) || 1)) }));

const REPORTS = ['sighting', 'clue', 'danger']; // older ones stay readable, see PINS
export const report = () => (enclosed = [], dialog(t('What are you reporting?'), html`
  <button type="button" class="btn big green" data-act="found">${icon('heart')}<span>${t('I found them')}</span></button>
  <div class="pick three">${REPORTS.map((id, i) => html`<label class="t-${PINS[id].tone}"><input type="radio" name="type" value="${id}" ${i ? '' : html`checked`}><span>${icon(PINS[id].icon)}<b>${PINS[id].label}</b></span></label>`)}</div>
  <label class="photo-f">${icon('camera')}<span>${t('Add photos or videos')}</span><input type="file" data-files accept="image/*,video/mp4,video/quicktime" multiple hidden></label><div class="tiles"></div>
  ${field('text', t('Description'), { max: 1500, rows: 3, hint: t('A few words or a photo is enough.'), ph: t('When, which way were they going, what were they wearing?') })}
  ${check('staff', t('Only visible to the team'), t('For sensitive details, such as someone’s home.'))}
  ${submitBtn(t('Submit'), 'solid stay')}`, async (d) => {
  if (['sighting', 'clue'].includes(d.type) && !d.text.trim() && !enclosed.length) throw new Error(t('Missing field: {field}', { field: t('description') }));
  return { body: { type: d.type, text: d.text, staff: !!d.staff }, files: enclosed.map((x) => x.file) };
}));
export const STATE = { alive: t('Alive'), dead: t('Not alive'), unsure: t('Not sure') };
export const urgent = (type) => dialog(type === 'sos' ? t('Are you in trouble?') : t('Did you find them?'), html`
  <a class="btn big red" href="tel:112">${icon('phone')}<span>${t('Call 112')}</span></a>
  <p>${type === 'sos' ? t('Call 112 first. If you also report it here, other searchers can see where you are.') : t('Call 112 first and stay with them. Only the organisers see the exact place.')}</p>
  ${type === 'found' ? html`<div class="pick three">${Object.entries(STATE).map(([id, label]) => html`<label><input type="radio" name="state" value="${id}"><span><b>${label}</b></span></label>`)}</div>
    <p class="hint">${t('Only the organisers learn this. No notification tells it.')}</p>
    <div class="alive-only"><h2>${t('Who should know now?')}</h2><div class="pick one">
    <label><input type="radio" name="tell" value="" checked><span><b>${t('Only the organisers')}</b><small>${t('They tell the family first, then the others.')}</small></span></label>
    <label><input type="radio" name="tell" value="1"><span><b>${t('Everyone')}</b><small>${t('Only if they are well. Searchers see that somebody was found, but not where.')}</small></span></label></div></div>` : ''}
  ${field('text', t('What happened?'), { max: 1500, rows: 2 })}
  ${submitBtn(type === 'sos' ? t('Ask searchers for help') : t('Report that I found them'), type === 'sos' ? 'solid stay' : 'green stay')}`, (d) => ({ body: { type, text: d.text, ...(type === 'found' ? { state: d.state, tell: d.state === 'alive' && !!d.tell } : {}) }, file: null }));
export const area = (a) => dialog(a.name || areaState(a), areaCard(a));
export const pin = (p) => dialog(PINS[p.type].long, pinCard(p));
export const photo = (f) => dialog(t('Photo'), html`<img class="full" src="photos/${f}" alt="${t('Large photo')}">`);

const LAYER = {
  heat: [html`<i class="sw heat"></i>${t('Searched ground')}`, t('Searched only means that somebody walked there. The missing person can still be there.')],
  people: [html`<i class="sw live"></i>${t('Searchers')}`], pins: [t('Reports')], areas: [t('Tasks')], zones: [t('Zones')], needs: [t('Requests and who goes where'), t('The places where help is needed, and the lines to those who were asked or are on the way.')], offers: [t('Offers of help')],
};
// The filter: in a dialog, and with everything in sight (`flat`) beside the map on a big screen.
export const filters = (flat) => {
  // Every kind and state there is now, with how many there are; and what was switched off.
  const all = S.data ? everything().filter((x) => inArea(x.x)) : [], parts = (id) => {
    if (!S.data || given(id) === 'must') return '';
    const list = Object.entries(PARTS[id]).map(([k, label]) => [k, label, all.filter((x) => x.tags.includes(k)).length, partOn(k, id)]).filter(([k, , n, on]) => n || !on || id === 'heat' || (k === 'needs:ways' && isStaff()));
    const rows = list.map(([k, label, n, on]) => check(k, n ? html`${label} <i>${n}</i>` : label, null, on));
    if (flat) return S.layers[id] && list.length ? html`<div class="parts">${rows}</div>` : '';
    return list.length > 1 || list.some(([, , , on]) => !on) ? html`<details class="parts"><summary>${t('Fine-tune')}${icon('chevron-down')}</summary>${rows}</details>` : '';
  };
  const row = (id) => {
    const [label, hint] = LAYER[id], v = given(id), box = check(id, label, v === 'must' ? t('The team always shows it.') : v === 'team' ? t('Only the team sees it') : flat ? '' : hint, S.layers[id]);
    return id === 'offers' && !isStaff() || (v === 'team' && !isStaff()) ? '' : v === 'must' ? html`<fieldset disabled>${box}</fieldset>` : html`${box}${parts(id)}`;
  };
  const near = S.data ? S.data.searchers.filter(inArea).length : 0;
  const place = !S.data ? '' : S.area ? html`<div class="where"><p><b>${t('Only this area')}</b><span>${t('{n} searchers', { n: near })}</span></p><button type="button" class="lnk" data-act="area-filter">${t('Another area')}</button><button type="button" class="lnk" data-act="area-off">${t('The whole map again')}</button></div>` : html`<button type="button" class="btn" data-act="area-filter">${icon('move')}<span>${t('Only in an area')}</span></button>`;
  const ready = S.data ? quicks() : [];
  return html`${ready.length ? html`<small>${t('Show only')}</small><div class="chips">${ready.map((x) => html`<button type="button" data-act="quick" data-id="${x.q}" aria-pressed="${String(x.on)}">${x.name} <i>${x.n}</i></button>`)}</div>` : ''}<div class="pick two maps"><label><input type="radio" name="base" value="" ${satellite ? '' : html`checked`}><span class="m1"><b>${t('Map')}</b></span></label><label><input type="radio" name="base" value="1" ${satellite ? html`checked` : ''}><span class="m2"><b>${t('Satellite')}</b></span></label></div>
    ${place}${S.data && less() ? html`<button type="button" class="btn" data-act="show-all">${t('Show everything')}</button>` : ''}
    <div class="group switches">${Object.keys(LAYER).map((k) => row(k))}</div>
    <div class="group switches">${check('grouped', t('Group markers that are close together'), t('One circle shows how many there are, instead of small dots.'), grouped)}</div>${flat ? html`<p class="hint">${LAYER.heat[1]}</p>` : ''}
    ${S.data && chosen() ? html`<button type="button" class="btn" data-act="layers-back">${t('Back to what the team set')}</button>` : ''}`;
};
export const layers = (change) => {
  const done = dialog(t('Map'), filters());
  $('form', el).onchange = (e) => change(e.target.name, e.target.type === 'checkbox' ? e.target.checked : e.target.value);
  return done;
};
// For everybody in this search. Who may see something at all is a question for admins.
export const teamLayers = () => {
  const now = Object.fromEntries(Object.keys(LAYER).map((k) => [k, given(k) ?? 'on'])), WHO = ['heat', 'people', 'pins'];
  const ways = { on: t('Shown at first'), off: t('Hidden at first'), must: t('Always shown'), team: t('Only the team') };
  return dialog(t('What others see'), html`<p class="hint">${t('Everybody can change what is shown or hidden at first, on their own phone.')}</p>
    <div class="group">${Object.keys(LAYER).filter((k) => k !== 'offers').map((k) => { const fixed = WHO.includes(k) && !isAdmin(); return html`<label class="sel"><span>${LAYER[k][0]}</span><select name="${k}" ${fixed && now[k] === 'team' ? html`disabled` : ''}>${Object.entries(ways).filter(([v]) => v !== 'team' || !fixed || now[k] === 'team').map(([v, label]) => html`<option value="${v}" ${now[k] === v ? html`selected` : ''}>${label}</option>`)}</select></label>`; })}</div>
    ${submitBtn(t('Save'))}`, (d) => {
    const body = Object.fromEntries(Object.keys(now).filter((k) => d[k] !== undefined && d[k] !== now[k]).map((k) => [nameOf(k), d[k]]));
    return Object.keys(body).length ? api('POST', `/api/cases/${S.caseId}/layers`, body) : true;
  });
};
const PHONE = /^[+\d][\d\s/()-]{5,}$/; // as on the server
export function offerForm(old) {
  const done = dialog(old ? t('Your offer of help') : t('How can you help?'), html`
    <div class="chips">${HELP.map((h) => html`<button type="button" data-word="${h.label}">${icon(h.icon)}${h.label}</button>`)}</div>
    ${field('text', t('In your own words'), { value: old?.text, max: 600, rows: 4, req: true, ph: t('For example: I can come on Saturday with two friends and a thermal camera drone.') })}
    ${field('phone', t('Phone number'), { value: old?.phone ?? S.me?.phone, type: 'tel', max: 30, req: true, hint: t('Only the team sees it, so they can call you. Deleted when the search ends.') })}
    ${check('ready', t('The team may send me where I am needed'), t('You get a request each time, and you decide. Until you turn it off, the team sees roughly where you are, and exactly only while you are on the way. You can still search on your own.'), old?.ready)}
    <label class="sel box ready-only"><span>${t('How far can you go?')}</span><select name="km">${[5, 10, 25, 50, 100].map((n) => html`<option value="${n}" ${(old?.ready ? old.km : 25) === n ? html`selected` : ''}>${t('Within {km} km', { km: n })}</option>`)}<option value="" ${old?.ready && !old.km ? html`selected` : ''}>${t('Anywhere')}</option></select></label>
    ${submitBtn(t('Continue'))}
    ${old ? html`<button type="button" class="btn bad" data-act="offer-del" data-id="${old.id}">${t('Withdraw my offer')}</button>` : ''}`, (d) => {
    if (!d.text.trim()) throw new Error(t('Write down how you can help.'));
    if (!d.phone.trim()) throw new Error(t('Enter a phone number so the team can reach you.'));
    if (!PHONE.test(d.phone.trim())) throw new Error(t('Invalid phone number'));
    return { text: d.text, phone: d.phone, ready: !!d.ready, ...(d.ready && d.km ? { km: Number(d.km) } : {}) };
  });
  // Tapping an example only writes it into the text, so anything else can be added.
  $('.chips', el).onclick = (e) => {
    const word = e.target.closest('[data-word]')?.dataset.word, box = $('textarea', el);
    if (word && !box.value.includes(word)) box.value = [box.value.trim(), word].filter(Boolean).join(', ');
  };
  return done;
}
export const offer = (o) => dialog(who(o.name), offerCard(o));
// What is needed at this place. area: it is in one, so its name says what to do. o: whom to ask first; without it the nearest is.
export function needForm(pos, area, o, outline) {
  const done = dialog(o ? t('Send {name}', { name: who(o.name) }) : t('What do you need there?'), html`${o ? html`<p class="hint">${o.text} · ${t('{km} away', { km: km(distance(o, pos)) })}</p>` : html`<div class="chips"><button type="button" data-kind="" aria-pressed="true">${icon('users-round')}${t('Anybody')}</button>${HELP.map((h) => html`<button type="button" data-kind="${h.id}" aria-pressed="false">${icon(h.icon)}${h.label}</button>`)}</div>`}<input type="hidden" name="kind" value="">
    ${field('text', t('What should they do there?'), { value: area?.name, req: true, ph: t('Look around the old mill') })}
    ${o || outline ? '' : html`<button type="button" class="btn" data-act="need-area">${t('Mark an area instead of a point')}</button>`}
    ${outline && polygonKm2(outline) <= MAX_AREA ? check('search', t('Area to search'), t('Volunteers can take it, and you see how much of it is covered.')) : ''}${area ? check('area', t('Search the whole area “{name}”', { name: area.name }), t('When they are done, the area counts as done.'), true) : ''}${o ? '' : field('count', t('How many people are needed?'), { value: 1, type: 'number', req: true })}${submitBtn(o ? t('Send request') : t('Find somebody'), 'go')}<p class="hint">${o ? t('If they cannot go or do not answer in 10 minutes, somebody else is asked.') : t('Everybody close by is told at once. The 20 nearest are also asked in person, and 20 more every 3 minutes until enough have accepted.')}</p>`,
  (d) => (d.search ? api('POST', `/api/cases/${S.caseId}/areas`, { name: d.text.slice(0, 60), polygon: outline }) : api('POST', `/api/cases/${S.caseId}/needs`, { offer: o?.id, kind: d.kind, text: d.text, count: Math.round(Number(d.count)) || 1, area: d.area ? area.id : undefined, lat: pos.lat, lng: pos.lng, polygon: outline })).then(() => (d.search ? { area: true } : true)));
  // Another text is another errand: "look into the well" doesn't finish the area.
  if (area) $('[name=text]', el).oninput = (e) => { $('[name=area]', el).checked = e.target.value.trim() === area.name; };
  if (!o) $('.chips', el).onclick = (e) => {
    const b = e.target.closest('[data-kind]');
    if (!b) return;
    $('[name=kind]', el).value = b.dataset.kind;
    for (const x of el.querySelectorAll('[data-kind]')) x.setAttribute('aria-pressed', String(x === b));
  };
  return done;
}
const stay = (e) => { if (e.key === 'Enter') { e.preventDefault(); e.target.blur(); } }; // it only puts the keyboard away
// One search over everything. What is found can be opened, or shown on the map alone.
export function find(open, only) {
  const all = everything().filter((x) => x.sort === 'team' || inArea(x.x));
  let words = '', sort = null, tag = null, found = [];
  const chip = (act, id, label, ic, n, on) => html`<button type="button" data-f="${act}" data-id="${id}" aria-pressed="${String(on)}">${ic ? icon(ic) : ''}${label} <i>${n}</i></button>`;
  const row = (x) => html`<div class="row"><button type="button" data-f="open" data-id="${x.sort} ${x.id}"><span class="ic ${x.tags.includes('pins.sos') ? 'sos' : ''}">${icon(x.icon)}</span><span class="t two"><b>${x.title}</b>${x.text ? html`<small>${x.text}</small>` : ''}</span>${icon('chevron-right')}</button></div>`;
  const draw = () => {
    const hits = said(all, words), of = (s) => hits.filter((x) => x.sort === s), parts = Object.entries(PARTS[sort] ?? {}).map(([k, label]) => [k, label, of(sort).filter((x) => x.tags.includes(k)).length]).filter(([k, , n]) => n || k === tag);
    found = hits.filter((x) => (!sort || x.sort === sort) && (!tag || x.tags.includes(tag)));
    const placed = found.filter((x) => x.at).length;
    $('#found', el).innerHTML = html`<div class="chips">${chip('sort', '', t('All'), null, hits.length, !sort)}${Object.entries(SORTS).filter(([s]) => s === sort || of(s).length).map(([s, [label, ic]]) => chip('sort', s, label, ic, of(s).length, s === sort))}</div>
      ${parts.length > 1 ? html`<div class="chips small">${parts.map(([k, label, n]) => chip('tag', k, label, null, n, k === tag))}</div>` : ''}
      ${found.length ? Object.entries(SORTS).map(([s, [label]]) => { const list = found.filter((x) => x.sort === s); return list.length ? html`${sort ? '' : html`<h2>${label} · ${list.length}</h2>`}<div class="group">${list.slice(0, sort ? 200 : list.length > 5 ? 4 : 5).map(row)}${!sort && list.length > 5 ? html`<div class="row"><button type="button" class="add" data-f="sort" data-id="${s}">${t('Show all {n}', { n: list.length })}</button></div>` : ''}</div>` : ''; }) : html`<p class="hint pad">${t('Nothing like this.')}</p>`}
      ${placed && (words || sort) ? html`<button type="button" class="btn solid big only" data-f="only">${icon('map-pin')}<span>${t('Only these on the map ({n})', { n: placed })}</span></button>` : ''}`;
  };
  const label = t('Name, word, phone number'), done = dialog(t('Find'), html`<label class="search">${icon('search')}<input name="words" type="search" placeholder="${label}" aria-label="${label}" autocomplete="off" enterkeyhint="search"></label><div id="found"></div>`);
  draw();
  $('[name=words]', el).focus();
  $('[name=words]', el).onkeydown = stay;
  $('[name=words]', el).oninput = (e) => { words = e.target.value.trim(); draw(); };
  $('#found', el).onclick = (e) => {
    const b = e.target.closest('[data-f]'), id = b?.dataset.id;
    if (!b) return;
    if (b.dataset.f === 'sort') { sort = id && id !== sort ? id : null; tag = null; draw(); el.scrollTop = 0; }
    else if (b.dataset.f === 'tag') { tag = id === tag ? null : id; draw(); }
    else if (b.dataset.f === 'only') { closeDialog(); only(found.filter((x) => x.at)); }
    else { const x = all.find((y) => `${y.sort} ${y.id}` === id); closeDialog(); open(x); }
  };
  return done;
}
// Whom to send to this place, nearest first.
const NEAREST = 20;
export function pickHelper(pos) {
  const rows = (words) => {
    const all = freeHelpers(pos).filter((o) => !words || matches(o, words));
    return all.length ? html`${all.slice(0, NEAREST).map((o) => html`<div class="row"><button type="button" data-act="here-who" data-id="${o.id}"><span class="ic job free">${icon('user-round')}</span><span class="t two"><b>${who(o.name)}</b><small>${o.text}</small></span><span class="count">${km(distance(pos, o))}</span></button></div>`)}${all.length > NEAREST ? html`<p class="hint pad">${t('and {n} more on the map', { n: all.length - NEAREST })}</p>` : ''}` : html`<p class="hint pad">${t('Nobody matches')}</p>`;
  };
  const label = t('Name, or what they offer'), done = dialog(t('Send somebody here'), html`<label class="search">${icon('search')}<input name="words" type="search" placeholder="${label}" aria-label="${label}" autocomplete="off"></label><div class="group" id="whom">${rows('')}</div>`);
  $('[name=words]', el).onkeydown = stay;
  $('[name=words]', el).oninput = (e) => { $('#whom', el).innerHTML = rows(e.target.value.trim()); };
  return done;
}
export const need = (n) => dialog(n.text, needCard(n));
export const take = (n) => dialog(n.text, html`${takeCard(n)}${submitBtn(goLabel(n), 'go')}`, () => api('POST', `/api/cases/${S.caseId}/needs/${n.id}/take`, {}));
// Somebody who can be sent has to hear about it.
export const deaf = async () => !await subscribed();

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
    <div class="duo"><a class="btn" href="${src}" download="search.jpg">${t('Save picture')}</a><a class="btn" href="poster/${S.caseId}" target="_blank">${t('Poster')}</a></div>
    <details class="group"><summary>${t('QR code')}${icon('chevron-down')}</summary><img class="qr" alt="${t('QR code')}" src="${q.createDataURL(6, 0)}"></details>`);
  const native = $('#share-native', el);
  if (native) native.onclick = () => navigator.share({ files: [file], title, text: `${text}\n${link}` }).catch(() => {});
  return done;
}

// ---- who sees what ----
const SEES = { place: t('Exact place last seen'), health: t('Health'), people: t('Where searchers are'), ground: t('Searched ground, tasks'), reports: t('Reports'), chat: t('Common chat') };
const PRIVACY = {
  open: [t('Open'), t('For a well-known, simple search'), { place: 0, health: 0, people: 0, ground: 0, reports: 0, review: false, hide_closed: true }],
  balanced: [t('Balanced'), t('Health and unchecked reports stay with the team'), { place: 0, health: 3, people: 1, ground: 0, reports: 1, review: true, hide_closed: true }],
  protected: [t('Protected'), t('If someone may want to harm them: strangers see neither the place nor the map'), { place: 2, health: 3, people: 3, ground: 2, reports: 2, review: true, hide_closed: true }],
};
export function privacy() {
  const cur = S.data.settings, same = (p) => Object.entries(p).every(([k, v]) => cur[k] === v), preset = Object.keys(PRIVACY).find((k) => same(PRIVACY[k][2]));
  const levels = [t('Everyone'), t('Joined volunteers'), t('Approved volunteers'), t('Team')];
  const done = dialog(t('Who sees what'), html`<div class="pick one">${Object.entries(PRIVACY).map(([id, [label, hint]]) => html`<label><input type="radio" name="preset" value="${id}" ${preset === id ? html`checked` : ''}><span><b>${label}</b><small>${hint}</small></span></label>`)}</div>
    <details class="group" ${preset ? '' : html`open`}><summary>${t('Advanced')}${icon('chevron-down')}</summary>
      ${Object.entries(SEES).map(([k, label]) => html`<label class="sel"><span>${label}</span><select name="${k}">${levels.map((l, i) => (k === 'chat' && !i ? '' : html`<option value="${i}" ${cur[k] === i ? html`selected` : ''}>${k === 'chat' && i === 3 ? t('Off') : l}</option>`))}</select></label>`)}
      <div class="sel">${check('review', t('The team checks reports first'), t('Volunteers see a sighting only after it is confirmed.'), cur.review)}</div>
      <div class="sel">${check('hide_closed', t('Hide everything once closed'), t('Name, photo and map disappear for everyone but the team.'), cur.hide_closed)}</div>
      <div class="row"><button type="button" data-act="layers-team"><span class="t"><b>${t('What others see')}</b></span>${icon('chevron-right')}</button></div></details>
    <p class="hint">${t('Anyone can join, even anonymously. If someone dangerous may be watching, choose “approved volunteers”.')}</p>
    ${submitBtn(t('Save'))}`, (d) => {
    const s = { review: !!d.review, hide_closed: !!d.hide_closed };
    for (const k of Object.keys(SEES)) s[k] = Number(d[k]);
    // Another admin may have changed something while this was open.
    if (!picked) for (const k of Object.keys(s)) if (s[k] === cur[k]) delete s[k];
    if (!Object.keys(s).length) return true;
    return api('POST', `/api/cases/${S.caseId}/settings`, s);
  });
  let picked = false; // one of the three as a whole
  const form = $('form', el);
  form.onchange = (e) => {
    picked = e.target.name === 'preset';
    if (!picked) { for (const r of form.querySelectorAll('[name=preset]')) r.checked = false; return; }
    for (const [k, v] of Object.entries(PRIVACY[e.target.value][2])) { const f = form.elements[k]; if (f.type === 'checkbox') f.checked = v; else f.value = v; }
  };
  return done;
}

// ---- coordination ----
export const resourceForm = () => dialog(t('New contact'), html`
  <div class="pick three"><label><input type="radio" name="kind" value="link" checked><span>${icon('link')}<b>Link</b></span></label><label><input type="radio" name="kind" value="phone"><span>${icon('phone')}<b>${t('Phone')}</b></span></label><label><input type="radio" name="kind" value="note"><span>${icon('info')}<b>${t('Information')}</b></span></label></div>
  ${field('title', t('Title'), { max: 80, req: true, ph: t('Facebook group, detective, shelter…') })}${field('value', t('Link, number or text'), { max: 1000, req: true })}
  ${S.data.settings?.place ? html`<p class="hint">${t('Everyone sees a phone number; links and information only those who may see the exact place.')}</p>` : ''}${check('staff', t('Only visible to the team'))}${submitBtn(t('Add'))}`,
(d) => api('POST', `/api/cases/${S.caseId}/resources`, { ...d, staff: !!d.staff }));
export const noticeForm = () => dialog(t('Announcement'), html`<p>${S.data.settings?.place ? t('Only those who may see the exact place see it, and get it as a notification too.') : html`${t('Everyone sees it highlighted at the top of the details.')} ${t('Everyone who takes part gets it as a notification too.')}`}</p>${field('notice', t('Text'), { value: S.data.case.notice, max: 500, rows: 3, hint: t('Leave empty to remove it.') })}${submitBtn(t('Publish'))}`,
  (d) => api('PATCH', `/api/cases/${S.caseId}`, { notice: d.notice }));
// One question for everything that is marked on the map. An area to search is kept apart from the zones, because people take it.
export const MAX_AREA = 10, MAX_ZONE = 100; // km², as on the server
const kindPick = (now, search) => html`<div class="pick one kinds">${[...(search ? [['search', { label: t('Area to search'), hint: t('Volunteers can take it.'), icon: 'footprints', tone: 'blue' }]] : []), ...Object.entries(ZONES)].map(([id, z], i) => html`<label class="t-${z.tone}"><input type="radio" name="kind" value="${id}" ${(now ? id === now : !i) ? html`checked` : ''}><span>${icon(z.icon)}<b>${z.label}</b><small>${z.hint}</small></span></label>`)}</div>`;
const noteField = (value = '') => html`<div class="zone-note">${field('note', t('Description'), { value, max: 200, rows: 2 })}</div>`;
export const zone = (z) => dialog(z.name, html`<p class="hint">${ZONES[z.kind].label}${z.note ? '' : ` · ${ZONES[z.kind].hint}`}${awayText(middle(z.polygon))}</p>${z.note ? html`<p>${z.note}</p>` : ''}
  ${z.kind === 'base' ? html`<a class="btn" target="_blank" rel="noopener" href="https://www.google.com/maps/dir/?api=1&destination=${middle(z.polygon).lat},${middle(z.polygon).lng}">${t('Directions')}</a>` : ''}
  ${isStaff() ? html`<div class="duo"><button type="button" class="btn" data-act="zone-edit" data-id="${z.id}">${t('Edit')}</button><button type="button" class="btn" data-act="zone-del" data-id="${z.id}">${t('Delete')}</button></div>` : ''}`);
export const zoneForm = (z) => dialog(t('Edit'), html`${kindPick(z.kind, false)}${field('name', t('Name'), { value: z.name, max: 60, req: true })}${noteField(z.note)}${submitBtn(t('Save'))}`, (d) => api('PATCH', `/api/cases/${S.caseId}/zones/${z.id}`, d));
export const areaForm = (polygon, at, kind = '') => dialog(t('What is this?'), html`${kindPick(kind, polygonKm2(polygon) <= MAX_AREA)}${field('name', t('Name'), { max: 60, req: true, ph: t('Creek, north side') })}${noteField()}${submitBtn(t('Save'))}`, ({ kind, note, name }) => (kind === 'search'
  ? api('POST', `/api/cases/${S.caseId}/areas`, { name, polygon }) : api('POST', `/api/cases/${S.caseId}/zones`, { kind, name, note, polygon })));
// Handheld GPS units, sports watches and dog collars save their track as a GPX file.
const readGpx = async (file) => {
  const points = [];
  for (const p of new DOMParser().parseFromString(await file.text(), 'text/xml').getElementsByTagNameNS('*', 'trkpt')) {
    const at = Date.parse(p.getElementsByTagNameNS('*', 'time')[0]?.textContent);
    if (at && !(at - points.at(-1)?.t < 3000)) points.push({ lat: Number(p.getAttribute('lat')), lng: Number(p.getAttribute('lon')), t: at });
  }
  if (points.length < 2) throw new Error(t('There is no track with times in this file'));
  return points;
};
export function trackForm() {
  const done = dialog(t('Add a recorded track'), html`<p>${t('From a handheld GPS, a sports watch or a dog collar. The ground it covered appears on the map.')}</p>
  <div class="pick three">${SEARCHING.map((id) => [id, MODES[id]]).map(([id, m], i) => html`<label><input type="radio" name="mode" value="${id}" ${i ? '' : html`checked`}><span>${icon(MODE_ICON[id])}<b>${t(m.label)}</b></span></label>`)}</div>
  <label class="btn big"><span>${t('Choose a GPX file')}</span><input type="file" name="gpx" accept=".gpx,application/gpx+xml" hidden></label>
  ${submitBtn(t('Add'))}`, async (d) => {
  if (!d.gpx?.size) throw new Error(t('Choose a GPX file'));
  return api('POST', `/api/cases/${S.caseId}/tracks`, { mode: d.mode, points: await readGpx(d.gpx) });
  });
  $('[name=gpx]', el).onchange = (e) => { if (e.target.files[0]) e.target.previousElementSibling.textContent = e.target.files[0].name; };
  return done;
}
const closing = () => dialog(t('Close the search'), html`<p>${t('GPS tracking stops for everyone, and the tracks are deleted from the live site. Only the anonymous coverage map remains.')}</p>
  ${S.data.searchers.length ? html`<p class="warn">${t('Still out there: {n}. Tell them first that it is over.', { n: S.data.searchers.reduce((n, s) => n + s.people, 0) })}</p>` : ''}
  ${isAdmin() ? check('backup', t('Save everything first'), t('Reports, photos, chat, tracks and the log in one file, as evidence. You can download it in the next step.'), true)
    : html`<p>${t('Everything is saved first. Only an admin can open the saved file or reopen the search.')}</p>`}
  <button class="btn big green" name="end" value="alive">${icon('heart')}<span>${t('Found alive')}</span></button><button class="btn big" name="end" value="dead">${t('Found, not alive')}</button><button class="btn big" name="end" value="">${t('Close without a reason')}</button>
  <p class="hint">${t('Only the team sees that somebody was not found alive. Everybody else reads the same as when you give no reason.')}</p>`,
(d) => ({ status: d.end === 'alive' ? 'found' : 'closed', ...(d.end && { outcome: d.end }), backup: !isAdmin() || !!d.backup }));
export async function closeForm() {
  const d = await closing();
  return d && dialog(t('Close the search?'), html`<p>${t('Everyone will see: {what}', { what: d.status === 'found' ? t('Found') : t('Closed') })}</p><p>${t('It ends for everyone at once, and everybody who helped is told.')}</p>${d.outcome === 'alive' ? html`<p>${t('Whoever helped also sees what you did together.')}</p>` : ''}${d.outcome === 'dead' ? check('family', t('The family has been told in person')) : ''}${submitBtn(t('Close the search'), 'red')}`,
    async ({ family }) => {
      if (d.outcome === 'dead' && !family) throw new Error(t('Tell the family in person first.'));
      await api('POST', `/api/cases/${S.caseId}/status`, d);
      return d;
    });
}

// The good end: what everybody did together.
export async function thanks() {
  const { mine, total, people } = await api('GET', `/api/cases/${S.caseId}/thanks`), h = (ms) => (ms < 3600_000 ? t('{n} min', { n: Math.round(ms / 60_000) }) : t('{n} hours', { n: (ms / 3600_000).toLocaleString(lang, { maximumFractionDigits: 1 }) }));
  const fact = (v, label) => html`<div><b>${v}</b><small>${label}</small></div>`, max = people[0]?.meters;
  return dialog(t('Found alive'), html`<p>${t('Thank you! You did this together.')}</p>
    <div class="sums">${fact(km(total.meters), t('covered together'))}${fact(total.helpers, t('people helped'))}${fact(h(total.ms), t('of searching'))}${fact(`${total.km2.toLocaleString(lang)} km²`, t('searched'))}</div>
    ${mine.walks || mine.reports ? html`<h2>${t('Your part')}</h2><div class="sums">${mine.walks ? html`${fact(km(mine.meters), t('covered'))}${fact(h(mine.ms), t('of searching'))}` : ''}${mine.reports ? fact(mine.reports, t('reports')) : ''}</div>` : ''}
    ${people.length ? html`<h2>${t('Who walked how much')}</h2><div class="group">${people.map((p) => html`<div class="row"><div class="cell">${face(p)}<span class="t two"><b>${who(p.name)}${p.mine ? ` · ${t('You')}` : ''}</b><i class="bar"><i style="width:${Math.max(2, (p.meters / max) * 100)}%"></i></i></span><small>${km(p.meters)}</small></div></div>`)}</div><p class="hint">${t('Those who helped anonymously are only in the sums.')}</p>` : ''}`);
}

// Backups of a closed search. Deleting is only offered once the saved file has been checked.
export async function backups(list) {
  const url = `/api/cases/${S.caseId}`;
  list = Array.isArray(list) ? list : await api('GET', `${url}/archives`);
  const ready = list[0]?.current && list.every((a) => a.checked);
  const done = dialog(t('Backup and deletion'), html`${list.length ? '' : html`<p>${t('There is no backup of this search yet.')}</p>`}
    ${list.map((a) => html`<div class="group"><div class="row"><a href="${url}/archives/${a.id}" download><span class="t"><b>${when(a.t)}</b><small>${(a.size / 1e6).toLocaleString(lang, { maximumFractionDigits: 1 })} MB${a.checked ? ` · ${t('saved copy checked')}` : ''}</small></span>${icon('download')}</a></div>
      <div class="fact"><small>${t('Fingerprint (SHA-256)')}</small><p class="sum">${a.sha256}</p></div></div>`)}
    ${list.length && !list[0].current ? html`<p class="warn">${t('Something changed since the last backup.')}</p>` : ''}
    ${list[0]?.current ? '' : html`<button type="button" class="btn big solid" id="b-make">${t('Make a backup')}</button>`}
    ${list.length && !ready ? html`<label class="btn big ${list[0].current ? 'solid' : ''}">${t('Check the saved file')}<input type="file" id="b-file" accept=".zip,application/zip" hidden></label><p class="hint">${t('Download the backup and pick the saved file here. Once it is complete, the search can be deleted from the server.')}</p>` : ''}
    ${ready ? html`<p class="hint">${t('The file contains personal data. Keep it safe, and only give it to the authorities.')}</p><button type="button" class="btn big red" id="b-delete">${t('Delete from the server')}</button>` : ''}`);
  const run = (fn) => async (e) => { const b = e.target; b.disabled = true; try { await fn(e); } catch (err) { $('.err', el).textContent = err.message; b.disabled = false; b.value = ''; } };
  $('#b-make', el)?.addEventListener('click', run(async () => closeDialog({ list: await api('POST', `${url}/archives`) })));
  $('#b-file', el)?.addEventListener('change', run(async (e) => {
    const f = e.target.files[0], receipt = /search-together:([\w-]+)$/.exec(await f.slice(-60).text())?.[1];
    if (!list.some((a) => a.id === receipt)) throw new Error(t('This is not the complete backup. Download it again.'));
    closeDialog({ list: await api('POST', `${url}/archives/${receipt}/check`, { receipt, size: f.size }) });
  }));
  $('#b-delete', el)?.addEventListener('click', () => closeDialog({ remove: true }));
  const r = await done;
  return r?.list ? backups(r.list) : r;
}

export const manage = () => dialog(t('Coordination'), tools(S.data.case));
export const settings = () => dialog(t('Settings'), more(S.data.case));
const ROLE = { admin: 'Admin', moderator: t('Moderator'), family: t('Close relative'), trusted: t('Approved volunteer'), pending: t('Asking to join'), blocked: t('Banned') };
export const team = async () => {
  const open = await api('GET', `/api/cases/${S.caseId}/invites`);
  return dialog(t('Team'), html`
  <p>${rich(t('**Admins** manage everything, including the team. **Moderators** edit the details, links, phone numbers and areas, and check reports. Both apply to this search only.'))}</p>
  <div class="rows">${S.data.team.map((m) => html`<div class="row"><div class="cell">${face(m)}<span class="t"><b>${who(m.name)}</b><small>${ROLE[m.role]}${m.phone && ` · ${m.phone}`}</small></span></div>
    ${isAdmin() || !['admin', 'family'].includes(m.role) ? html`<button type="button" class="mini" data-act="member" data-id="${m.user_id}" aria-label="${t('Change role')}">${icon('pencil')}</button>` : ''}</div>`)}</div>
  <button type="button" class="btn big solid" data-act="invite">${icon('user-plus')}<span>${t('Invite')}</span></button>
  ${open.length ? html`<h2>${t('Open invitations')}</h2><div class="group">${open.map((l) => html`<div class="row"><div class="cell"><span class="t"><b>${ROLE[l.role]}</b><small>${who(l.name)} · ${t('until {when}', { when: when(l.expires) })}</small></span></div><button type="button" class="btn sm" data-act="uninvite" data-id="${l.id}">${t('Withdraw')}</button></div>`)}</div>` : ''}`);
};

// ---- inviting ----
const phoneLike = matchMedia('(pointer: coarse)').matches;
const qr = (text) => { const q = window.qrcode(0, 'M'); q.addData(text); q.make(); return q.createDataURL(6, 0); };
const INVITES = {
  volunteer: [t('Volunteer'), t('Anyone can use it, as often as needed.')],
  trusted: [t('Approved volunteer'), t('Sees protected details too. A whole group can use it for 7 days, so only send it to people you trust.')],
  family: [t('Close relative'), t('Always sees the exact place and the health details, also after the search is closed. For one person, within 7 days.')],
  moderator: [t('Moderator'), t('Edits details and checks reports. For one person, within 7 days.')],
  admin: ['Admin', t('Manages everything, including the team. For one person, within 7 days.')],
};
export function invite() {
  const c = S.data.case, links = {}, roles = Object.keys(INVITES).filter((r) => isAdmin() || !['admin', 'family'].includes(r));
  const done = dialog(t('Invite'), html`<label class="sel box"><span>${t('As')}</span><select name="role">${roles.map((r) => html`<option value="${r}">${INVITES[r][0]}</option>`)}</select></label>
    <p class="hint" id="inv-hint"></p><img class="qr" id="inv-qr" alt="${t('QR code')}">
    <div class="quad" id="inv-ways">${[['email', 'mail', t('E-mail')], ['sms', 'message-circle', 'SMS'], ['copy', 'link', t('Copy link')], ['share', 'share-2', t('More')]].filter(([id]) => id !== 'share' || navigator.share).map(([id, ic, label]) => html`<button type="button" data-way="${id}"><span>${icon(ic)}</span>${label}</button>`)}</div>
    <div id="inv-more"></div>`);
  const form = $('form', el), role = () => form.elements.role.value, more = $('#inv-more', el);
  // A link is only made when its role is chosen, and then used for every way of sending.
  const url = () => (links[role()] ??= role() === 'volunteer' ? Promise.resolve(`${ROOT}s/${c.id}`) : api('POST', `/api/cases/${c.id}/invites`, { role: role() }).then((r) => `${ROOT}join/${r.code}`));
  const fail = (e) => { $('.err', el).textContent = e.message; };
  const show = async () => {
    const r = role();
    more.innerHTML = ''; $('.err', el).textContent = '';
    $('#inv-hint', el).textContent = INVITES[r][1];
    try { const u = await url(); if (role() === r) { $('#inv-qr', el).src = qr(u); $('#inv-qr', el).dataset.url = u; } } catch (e) { delete links[r]; fail(e); }
  };
  const ask = (name, label, type, button) => { more.innerHTML = html`<div class="ask">${field(name, label, { type, req: true })}<button type="button" class="btn solid" data-send="${name}">${button}</button></div>`; $('input', more).focus(); };
  form.onchange = (e) => { if (e.target.name === 'role') show(); };
  form.onsubmit = (e) => { e.preventDefault(); $('[data-send]', more)?.click(); };
  el.onclick = async (e) => {
    const way = e.target.closest('[data-way]')?.dataset.way, sendTo = e.target.closest('[data-send]')?.dataset.send;
    if ((!way && !sendTo) || !form.isConnected) return;
    $('.err', el).textContent = '';
    try {
      const u = await url(), text = `${t('Help find {name}', { name: c.name })}: ${u}`;
      if (way === 'copy') { await navigator.clipboard.writeText(u).catch(() => { more.innerHTML = html`<input class="copy" readonly value="${u}">`; $('input', more).select(); document.execCommand('copy'); }); toast(t('Link copied')); }
      if (way === 'share') await navigator.share({ title: t('Help find {name}', { name: c.name }), text: t('Help find {name}', { name: c.name }), url: u }).catch(() => {});
      // Without a mail server, the visitor's own mail app sends it. Text messages always go out from their own phone: no cost, and a known sender.
      if (way === 'email') { if (S.config.mail) ask('email', t('E-mail'), 'email', t('Send')); else location.href = `mailto:?subject=${encodeURIComponent(t('Help find {name}', { name: c.name }))}&body=${encodeURIComponent(text)}`; }
      if (way === 'sms') { if (phoneLike) location.href = `sms:?&body=${encodeURIComponent(text)}`; else ask('sms', t('Phone number'), 'tel', t('Next')); }
      const value = sendTo && $('input', more).value.trim();
      if (sendTo && !value) return;
      if (sendTo === 'email') { await api('POST', `/api/cases/${c.id}/invites`, { role: role(), email: value }); more.innerHTML = ''; toast(t('Invitation sent')); }
      if (sendTo === 'sms') more.innerHTML = html`<p>${t('Scan this with your phone. It opens the finished text message, you only have to send it.')}</p><img class="qr" alt="${t('QR code')}" src="${qr(`SMSTO:${value.replace(/[^+\d]/g, '')}:${text}`)}">`;
    } catch (err) { fail(err); }
  };
  show();
  return done;
}
export const memberForm = ({ user_id, name, role, account }) => dialog(who(name), html`<div class="stack">
  ${account ? '' : html`<p class="hint">${t('They can only join the team once they have registered.')}</p>`}${isAdmin() && role !== 'admin' ? html`<button class="btn big" name="role" value="admin">${t('Make admin')}</button>` : ''}${role !== 'moderator' ? html`<button class="btn big" name="role" value="moderator">${t('Make moderator')}</button>` : ''}${isAdmin() && role !== 'family' ? html`<button class="btn big" name="role" value="family">${t('Mark as close relative')}</button>` : ''}
  ${role !== 'trusted' && !['admin', 'moderator'].includes(role) ? html`<button class="btn big" name="role" value="trusted">${t('Approve as volunteer')}</button>` : ''}
  ${role ? html`<button class="btn big" name="role" value="">${role === 'blocked' ? t('Lift the ban') : t('Make regular volunteer')}</button>` : ''}
  ${S.data.case.status === 'active' ? html`<button type="button" class="btn big" data-act="walks" data-id="${user_id}">${t('Walks')}</button>` : ''}${!['admin', 'moderator'].includes(role) ? html`<button type="button" class="btn big" data-act="mute" data-id="${user_id}" data-name="${name}">${S.data.mutes?.some((m) => m.user_id === user_id) ? t('Muted, change') : t('Mute')}</button>` : ''}${!['admin', 'moderator'].includes(role) ? html`<button type="button" class="btn big red" data-act="posts-del" data-id="${user_id}" data-name="${name}">${t('Delete all they wrote')}</button>` : ''}${role !== 'blocked' ? html`<button class="btn big red" name="role" value="blocked">${t('Ban from this search')}</button>` : ''}${role === 'trusted' ? html`<p class="hint">${t('A ban also ends the invitation link of the approved volunteers. Make a new one for the others.')}</p>` : ''}</div>`,
(d) => api('POST', `/api/cases/${S.caseId}/roles`, { user_id, role: d.role || null }));
// Which of the similar reports stays on the map: usually the one that tells the most.
export const mergeInto = (all) => dialog(t('Which one should stay?'), html`<p class="hint">${t('The others disappear from the map, and you find them in this one. You can separate them again.')}</p>
  <div class="stack">${[...all].sort((a, b) => !!b.photo - !!a.photo || b.text.length - a.text.length).map((p) => html`<button class="btn big" name="into" value="${p.id}">${p.photo ? icon('camera') : ''}<span>${p.text || PINS[p.type].long}</span></button>`)}</div>`, (d) => d.into);
// Against noise.
const choice = (name, label, list, value) => html`<label class="sel"><span>${label}</span><select name="${name}">${list.map(([v, l]) => html`<option value="${v}" ${String(v) === String(value) ? html`selected` : ''}>${l}</option>`)}</select></label>`;
export const mute = (id, name) => {
  const now = S.data.mutes?.find((m) => m.user_id === id), list = (at) => [...(at > Date.now() ? [['', t('Muted until {when}', { when: when(at) })]] : []), [0, t('Allowed')], [1, t('Not for an hour')], [24, t('Not for a day')], [168, t('Not for a week')]];
  return dialog(who(name), html`<div class="group">${choice('chat', t('Common chat'), list(now?.chat), now?.chat > Date.now() ? '' : 0)}${choice('pins', t('Reports'), list(now?.pins), now?.pins > Date.now() ? '' : 0)}</div>
    <p class="hint">${t('Calls for help and “found” always get through. They see that they are muted, and until when.')}</p>${submitBtn(t('Save'))}`, (d) => {
    const body = Object.fromEntries(['chat', 'pins'].filter((k) => d[k] !== '' && !(d[k] === '0' && !(now?.[k] > Date.now()))).map((k) => [k, Number(d[k])]));
    return Object.keys(body).length ? api('POST', `/api/cases/${S.caseId}/mutes`, { user_id: id, ...body }) : true;
  });
};
export const rules = () => {
  const r = S.data.rules, wait = (n) => (n < 60 ? t('{n} seconds', { n }) : t('{n} minutes', { n: n / 60 }));
  return dialog(t('Chat and reports'), html`<div class="group">${commonChat() ? html`${choice('team', t('Who writes in the common chat'), [['', t('Everyone')], [1, t('Only the team')]], r.team ? 1 : '')}
    ${choice('slow', t('Between two messages of the same person'), [[0, t('No waiting')], ...[30, 60, 300, 900].map((n) => [n, wait(n)])], r.slow)}` : ''}
    ${choice('reports', t('Reports from one person in an hour'), [[0, t('No limit')], [1, 1], [3, 3], [10, 10]], r.reports)}</div>
    <p class="hint">${t('Calls for help and “found” always get through.')}</p>${submitBtn(t('Save'))}`,
  (d) => api('POST', `/api/cases/${S.caseId}/rules`, { ...(d.team !== undefined ? { team: !!d.team, slow: Number(d.slow) } : {}), reports: Number(d.reports) }));
};
// What somebody walked, or everybody: the team decides what counts as searched.
export async function walks(user) {
  const list = (await api('GET', `/api/cases/${S.caseId}/walks`)).filter((w) => !user || w.user_id === user);
  return dialog(t('Walks'), html`<p class="hint">${t('A walk that does not count disappears from the searched ground. Its route is kept, so you can take this back.')}</p>
    ${list.length ? html`<div class="group" id="walks">${list.map((w) => html`<div class="row ${w.counts ? '' : 'done'}"><div class="cell"><span class="t two"><b>${w.track ? t('Recorded track') : who(w.name)}</b><small>${[when(w.started), modeLabel(w.mode), km(w.meters), !w.counts && t('does not count')].filter(Boolean).join(' · ')}</small></span></div>
      <button type="button" class="btn sm" data-act="walk-count" data-id="${w.id}" data-v="${w.counts ? '' : 'on'}" data-user="${user ?? ''}">${w.counts ? t('Don’t count') : t('Count again')}</button></div>`)}</div>` : html`<p>${t('Nobody has walked here yet.')}</p>`}`);
}
export async function logBox() {
  const rows = await api('GET', `/api/cases/${S.caseId}/log`);
  return dialog(t('Log'), html`<div class="log">${rows.map((r) => html`<p><b>${who(r.name)}</b> ${t(r.text, { detail: t(r.detail) })}${r.target ? html`: <b>${who(r.target)}</b>` : ''}<small>${when(r.t)}</small></p>`)}</div>`);
}
export const switchLang = () => setLang(lang === 'hu' ? 'en' : 'hu');
// GPS only works on https pages. In the local network, a certificate installed on the phone makes that possible.
export function insecure() {
  const { httpsUrl, lanPort } = S.config, lan = lanPort && `https://${location.hostname}:${lanPort}`, here = route() === '/phone' ? '/' : route(), apple = /iPhone|iPad|Macintosh/.test(navigator.userAgent);
  const steps = apple
    ? [html`<a class="lnk" href="phone.mobileconfig">${t('Download the profile')}</a> (${t('in Safari')})`, t('Settings → Profile Downloaded → Install'), t('Settings → General → About → Certificate Trust Settings: switch on “Search Together test”')]
    : [html`<a class="lnk" href="phone.crt" download>${t('Download the certificate')}</a>`, t('Settings → Security → Encryption & credentials → Install a certificate → CA certificate'), t('Choose the downloaded file, phone.crt')];
  return dialog(t('GPS needs a secure address'), html`<p>${t('Phones only share your location with https addresses.')} ${lan || httpsUrl ? '' : t('This server has no https address set up yet.')}</p>
    ${lan ? html`<h2>${t('In this network')}</h2><ol class="steps">${steps.map((s) => html`<li>${s}</li>`)}<li><a class="btn solid" href="${lan}${here}">${t('Open securely')}</a></li></ol><p class="hint">${t('Needed only once per phone, for testing. It is only valid for this address; you can remove it any time in the settings.')}</p>` : ''}
    ${httpsUrl ? html`${lan ? html`<h2>${t('With Tailscale')}</h2>` : ''}<a class="btn big ${lan ? '' : 'solid'}" href="${httpsUrl}${here}">${t('Open securely')}</a>` : ''}`);
}
