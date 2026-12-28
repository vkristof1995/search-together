// The bell: what I was notified of, and all my conversations. The list comes from the server, so it is the same on all my devices.
import { lang, t } from './i18n.js';
import { S, ago, commonChat, api, face, html, icon, isStaff, when, who } from './core.js';

export const inbox = { notices: [], talks: [], unread: { notices: 0, messages: 0 }, tab: 'notices', fresh: new Set() };
export const waitingFor = () => inbox.unread.notices + inbox.unread.messages;
export async function loadInbox() {
  if (!S.me) { Object.assign(inbox, { notices: [], talks: [], unread: { notices: 0, messages: 0 } }); return; }
  try { Object.assign(inbox, { talks: [] }, await api('GET', `/api/me/notices?lang=${lang}`)); } catch (e) { console.warn('Notifications not loaded:', e.message); }
}
export const bell = () => (S.me ? html`<button class="circle" data-act="inbox" aria-label="${t('Notifications')}">${icon('bell')}${waitingFor() ? html`<i class="n">${Math.min(99, waitingFor())}</i>` : ''}</button>` : '');

const SAID = { accepted: t('You said yes'), declined: t('You said no'), missed: t('Expired'), done: t('Done'), gone: t('Called off') };
const notice = (n) => html`<div class="row notice-row"><button data-act="notice-open" data-id="${n.id}"><span class="ic ${n.urgent ? 'hot' : ''}">${icon(n.order ? 'navigation' : n.pin ? 'map-pin' : n.topic === 'notice' ? 'info' : 'bell')}</span>
    <span class="t two"><b>${n.text}</b><small>${[n.case === S.caseId ? '' : n.case_name, when(n.t), n.status === 'sent' && n.others ? t('{n} going already', { n: n.others }) : n.status && SAID[n.status]].filter(Boolean).join(' · ')}</small></span>${inbox.fresh.has(n.id) ? html`<i class="dot"></i>` : ''}</button></div>
  ${n.status === 'sent' ? html`<div class="duo ask"><button type="button" class="btn go" data-act="notice-say" data-id="${n.id}" data-v="${n.others ? 'also' : 'accepted'}">${n.others ? t('I’m going too') : t('I’m going')}</button><button type="button" class="btn" data-act="notice-say" data-id="${n.id}" data-v="declined">${t('I can’t')}</button></div>` : ''}`;
const line = ({ act, id, cid = '', pic, title, text, t: at, unread }) => html`<div class="row"><button data-act="${act}" data-id="${id}" data-case="${cid}">${pic}<span class="t two"><b>${title}</b><small>${text}</small></span>${at ? html`<small>${ago(at)}</small>` : ''}${unread ? html`<i class="n">${unread}</i>` : ''}</button></div>`;
function talks() {
  const rows = [], c = S.data, last = (staff) => c.messages.filter((m) => m.staff === staff).at(-1), say = (m) => (m ? `${m.mine ? t('You') : who(m.author)}: ${m.text || t('Photo')}` : t('No messages yet'));
  const unread = (what, staff) => c.messages.filter((m) => m.staff === staff && !m.mine && m.t > (c.read?.[what] ?? 0)).length;
  if (commonChat()) rows.push({ act: 'inbox-chat', id: 'all', pic: html`<span class="ic">${icon('users-round')}</span>`, title: t('Common chat'), text: say(last(false)), t: last(false)?.t, unread: unread('chat', false) });
  if (c && isStaff()) rows.push({ act: 'inbox-chat', id: 'staff', pic: html`<span class="ic">${icon('lock')}</span>`, title: t('Chat of the team'), text: say(last(true)), t: last(true)?.t, unread: unread('staff', true) });
  for (const x of inbox.talks) {
    const helper = x.with === S.me?.id;
    rows.push({ act: 'talk', id: x.with, cid: x.case, pic: helper ? html`<span class="ic">${icon('shield')}</span>` : face(x), title: helper ? t('The team') : who(x.name), text: `${x.case === S.caseId ? '' : `${x.case_name} · `}${x.text}`, t: x.t, unread: x.unread });
  }
  if (c?.can.direct && !isStaff() && !inbox.talks.some((x) => x.case === S.caseId)) rows.push({ act: 'talk', id: S.me.id, cid: S.caseId, pic: html`<span class="ic">${icon('shield')}</span>`, title: t('The team'), text: t('Only the team sees what you write here.') });
  return rows.sort((a, b) => (b.t ?? 0) - (a.t ?? 0));
}
export const inboxView = () => {
  if (inbox.tab === 'messages') { const list = talks(); return list.length ? html`<div class="group">${list.map(line)}</div>` : html`<p class="hint pad">${t('No messages yet')}</p>`; }
  return inbox.notices.length ? html`<div class="group">${inbox.notices.map(notice)}</div>` : html`<p class="hint pad">${t('Nothing yet. Announcements, requests and everything important will be here.')}</p>`;
};
