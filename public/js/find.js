// Everything of a search that can be told apart: on the map, in its filter and in the one search over all of it. The same as Find in the core of the apps.
import { fold } from '../help.js';
import { t } from './i18n.js';
import { S, HELP, JOB_ICON, PINS, ZONES, isStaff, jobOf, needIcon, who } from './core.js';

// What can be told apart within a layer. With a dot: what it is; with a colon: how it stands. Something of a newer kind is always shown.
export const PARTS = {
  heat: { 'heat.app': t('Walked with the app'), 'heat.told': t('Searched without the app') },
  people: { 'people:live': t('Connected'), 'people:lost': t('No signal') },
  pins: { ...Object.fromEntries(Object.entries(PINS).map(([k, p]) => [`pins.${k}`, p.long])), 'pins:open': t('To be checked'), 'pins:verified': t('Confirmed'), 'pins:done': t('Settled') },
  areas: { 'jobs:free': t('Free to take'), 'jobs:taken': t('Taken'), 'jobs:mine': t('You took it'), 'jobs:done': t('Done') },
  zones: Object.fromEntries(Object.entries(ZONES).map(([k, z]) => [`zones.${k}`, z.label])),
  needs: { ...Object.fromEntries(HELP.map((h) => [`needs.${h.id}`, h.label])), 'needs.': t('Other'), 'needs:open': t('Nobody has taken it yet'), 'needs:taken': t('Taken'), 'needs:ways': t('Who goes where') },
  offers: { 'offers:free': t('available'), 'offers:asked': t('Was asked'), 'offers:moving': t('On the way'), 'offers:phone': t('Can only be called') },
};
const NAMES = { ...Object.assign({}, ...Object.values(PARTS)), 'pins:rejected': t('Ruled out') };
export const tagsOf = {
  pins: (p) => [`pins.${p.type}`, `pins:${p.status}`],
  people: (s) => [s.live ? 'people:live' : 'people:lost'],
  areas: (a) => [`jobs:${a.status === 'done' ? 'done' : a.mine ? 'mine' : a.status === 'open' ? 'free' : a.status}`],
  zones: (z) => [`zones.${z.kind}`],
  needs: (n) => [`needs.${n.kind ?? ''}`, `needs:${n.status}`],
  offers: (o) => [`offers:${jobOf(o)}`],
};
// Somebody calls for help. No filter hides it.
export const calls = (p) => p.type === 'sos' && ['open', 'verified'].includes(p.status);

export const SORTS = { people: [t('Searchers'), 'footprints'], pins: [t('Reports'), 'flag'], areas: [t('Tasks'), 'list-checks'], zones: [t('Zones'), 'map-pin'], needs: [t('Requests'), 'users-round'], offers: [t('Offers of help'), 'heart-handshake'], team: [t('Members'), 'shield'] };
const middle = (p) => (p?.length ? { lat: p.reduce((n, q) => n + q[0], 0) / p.length, lng: p.reduce((n, q) => n + q[1], 0) / p.length } : null);
// Everything there is, with the words it can be found by: those of the screen too.
export function everything() {
  const d = S.data, out = [];
  const add = (sort, x, title, text, more, at, icon, kind) => {
    const tags = (tagsOf[sort]?.(x) ?? []), names = tags.map((k) => NAMES[k]).filter(Boolean), first = title || (sort === 'people' ? t('Searcher') : names[0] ?? '');
    const sub = [...text, ...names].filter((s) => s && s !== first).join(' · ');
    out.push({ sort, x, id: x.id ?? x.user_id, kind, tags, title: first, text: sub, at, icon, words: fold([first, sub, ...more].filter(Boolean).join(' ')) });
  };
  for (const s of [...d.searchers].sort((a, b) => b.live - a.live)) add('people', s, who(s.name), [], [s.phone], s, s.live ? 'footprints' : 'wifi-off', 'walk');
  for (const p of [...d.pins].sort((a, b) => calls(b) - calls(a) || b.t - a.t)) if (!p.hidden) add('pins', p, p.text, [who(p.author)], [p.phone], p, PINS[p.type]?.icon ?? 'info', 'pin');
  for (const a of d.areas) add('areas', a, a.name, [who(a.who)], [], middle(a.polygon), 'list-checks', 'area');
  for (const k of d.tasks) add('areas', k, k.text, [who(k.who)], [], null, 'list-checks', 'task');
  for (const z of d.zones ?? []) add('zones', z, z.name, [z.note], [], middle(z.polygon), ZONES[z.kind]?.icon ?? 'map-pin', 'zone');
  for (const n of d.needs) add('needs', n, n.text, [], (n.people ?? []).map((p) => who(p.name)), n, needIcon(n), 'need');
  for (const o of d.offers) add('offers', o, who(o.name), [o.text], [o.phone], o, JOB_ICON[jobOf(o)], 'offer');
  if (isStaff()) for (const m of d.team ?? []) add('team', m, who(m.name), [], [m.phone], null, 'user-round', 'team');
  return out;
}
export const said = (list, words) => { const all = fold(words).split(/\s+/).filter(Boolean); return all.length ? list.filter((x) => all.every((w) => x.words.includes(w))) : list; };
