import { $, ROOT, api, html } from './core.js';
import { lang, t } from './i18n.js';

const id = location.pathname.split('/').pop();
const { case: c, resources } = await api('GET', `/api/cases/${id}/public`);
const q = window.qrcode(0, 'M');
q.addData(`${ROOT}s/${id}`); q.make();
const seen = new Date(c.seen_at).toLocaleString(lang, { dateStyle: 'long', timeStyle: 'short' });
const short = (s) => (s.length <= 400 ? s : `${s.slice(0, 400).replace(/\s+\S*$/, '')}…`);
const row = (k, v) => v && html`<dt>${k}</dt><dd>${v}</dd>`;
const phones = resources.filter((r) => r.kind === 'phone' && !r.staff).slice(0, 2); // team-only numbers must never appear on a poster
$('#p').innerHTML = html`<div class="head">${{ active: t('MISSING'), found: t('FOUND') }[c.status] ?? t('Closed')}</div>
  <div class="mid" ${c.photo ? '' : html`style="grid-template-columns:1fr"`}>${c.photo ? html`<img src="photos/${c.photo}" alt="">` : ''}<div><h1>${c.name}</h1><dl>
    ${c.danger ? row(t('Danger'), t('Do not approach. Call 112.')) : ''}${row(t('Age'), c.age !== null && t('{n} years', { n: c.age }))}${row(t('Last seen'), html`${seen}<br>${c.seen_place}`)}${row(t('Clothing'), c.clothing)}${row(t('Description'), short(c.description))}</dl></div></div>
  <div class="foot"><img src="${q.createDataURL(8, 0)}" alt="${t('QR code')}"><div>${c.status === 'active' ? html`<b>${t('Seen them? Call 112')}</b>${phones.map((p) => html`<p>${p.title}: <strong>${p.value}</strong></p>`)}<p>${t('Scan the code to join the search.')}</p>` : html`<b>${c.status === 'found' ? t('Thank you to everyone who helped.') : t('The organisers have ended this search. Nobody needs to go out any more. Thank you for your help.')}</b>`}</div></div>`;
// It has to fit on one page, whatever was written: people print it and put it on a tree.
await Promise.all([document.fonts.ready, ...[...document.images].map((i) => i.decode().catch(() => {}))]);
const page = $('#p'), long = $('.mid > div');
for (let z = 1; page.offsetHeight > page.offsetWidth * 296.5 / 210 && z > 0.4; z -= 0.05) long.style.zoom = z;
document.title = t('Poster: {name}', { name: c.name });
$('#print').textContent = t('Print');
$('#print').onclick = () => print();
