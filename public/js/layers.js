// What the map shows: what the team set, then what somebody chose for themselves in this search. The choice stays on this phone.
import { distance, inPolygon } from '../geo.js';
import { S, isStaff, wide } from './core.js';
import { t } from './i18n.js';
import { myJob, myPlace } from './duty.js';
import { PARTS, calls, tagsOf } from './find.js';

// `areas` are the jobs of the server. As in the apps, everything is shown until the team or the person says otherwise.
export const LAYERS = ['heat', 'people', 'pins', 'areas', 'zones', 'needs', 'offers'];
export const nameOf = (k) => (k === 'areas' ? 'jobs' : k);
const read = (key) => { try { return JSON.parse(localStorage.getItem(key)) ?? {}; } catch { return {}; } };
const key = () => `layers-${S.caseId}`;
export const given = (k) => S.data?.case.layers?.[nameOf(k)];
export const chosen = () => Object.keys(read(key())).length > 0;
export function setLayers() {
  const mine = read(key());
  S.layers = {};
  for (const k of LAYERS) {
    const v = given(k);
    S.layers[k] = v === 'must' ? true : v === 'team' && !isStaff() ? false : mine[k] ?? v !== 'off';
  }
}
export function choose(k, on) {
  S.only = null;
  localStorage.setItem(key(), JSON.stringify({ ...read(key()), [k]: on }));
  setLayers();
}
// Within a layer everything is shown until somebody switches a kind or a state off. What the team forces cannot be filtered.
export const partOn = (part, k = Object.keys(PARTS).find((l) => part in PARTS[l])) => given(k) === 'must' || read(key())[part] !== false;
// Whether any of it is in the outline the map and the lists are narrowed to.
export const inArea = (x) => {
  if (!S.area) return true;
  const at = x.polygon ?? (x.lat != null ? [[x.lat, x.lng]] : []);
  return at.some(([lat, lng]) => inPolygon(lat, lng, S.area)) || (at.length > 2 && S.area.some(([lat, lng]) => inPolygon(lat, lng, at)));
};
const passes = (k, x, only) => (k === 'pins' && calls(x)) || (inArea(x) && (only ? only.ids.has(`${k} ${x.id}`) : S.layers[k] && tagsOf[k](x).every((part) => partOn(part, k))));
// What was opened last is always on the map, or nobody would see where the map went.
// Whoever has taken something on sees that, what is dangerous and where the base is. Everything else can wait. At a big screen somebody coordinates.
export function ownTask() {
  if (!S.data || S.data.case.status !== 'active' || myJob()) return null;
  for (const kind of ['areas', 'tasks']) { const x = S.data[kind].find((a) => a.mine && a.status === 'taken'); if (x) return { kind, x }; }
  return null;
}
const taken = () => { const n = S.data?.case.status === 'active' && myJob(), o = ownTask(); return n ? (n.mine.status === 'accepted' ? `needs ${n.id}` : null) : o && `${o.kind} ${o.x.id}`; };
export function focus() {
  const key = taken();
  if (!key || S.whole === key || (isStaff() && wide.matches)) return null;
  return { ids: new Set([key, ...(S.data.mine ?? []).map((id) => `people ${id}`), ...S.data.zones.filter((z) => z.kind !== 'likely').map((z) => `zones ${z.id}`),
    ...S.data.pins.filter((p) => ['danger', 'meeting'].includes(p.type) && !['rejected', 'done'].includes(p.status) && !p.hidden).map((p) => `pins ${p.id}`)]) };
}
const chosenOnly = () => S.only ?? (S.area ? null : focus());
export const shows = (k, x) => S.opened === `${k} ${x.id}` || passes(k, x, chosenOnly());
// On a phone the areas and requests stay away from the map until somebody looks at the tasks.
export const jobsOn = (k, x) => S.opened === `${k} ${x.id}` || wide.matches || isStaff() || S.view === 'areas' || !!chosenOnly();
// What a list shows. What I took on stays. One thing alone on the map is only pointed at, so the lists keep the rest.
export const listed = (k, list) => { const only = S.only?.ids.size > 1 ? S.only : null; return list.filter((x) => (k !== 'pins' && x.mine) || passes(k, x, only)); };
// A sign of the legend beside the map, a layer or one kind of report: a tap shows or hides just that.
export const signOn = (k, part) => !!S.layers[k] && (!part || partOn(part, k));
export function sign(k, part) {
  const on = signOn(k, part);
  if (!part) { choose(k, !on); return; }
  // From a layer that is off, only what was asked for comes back.
  if (!S.layers[k]) for (const p of Object.keys(PARTS[k])) if (p.includes('.') && p !== part) choose(p, false);
  if (!on) choose(k, true);
  choose(part, !on);
}
export const less = () => !!S.only || !!S.area || LAYERS.some((k) => !S.layers[k] && given(k) !== 'team' && (k !== 'offers' || isStaff())) || Object.keys(read(key())).some((part) => /[.:]/.test(part) && !partOn(part));
// Ready-made filters: what the team and the searchers look for most, one tap away. What is settled does not count.
const QUICK = { waiting: t('Waits for a decision'), fresh: t('New in the last hour'), silent: t('No signal'), near: t('Near me'), mine: t('Mine'), danger: t('Dangerous places') };
const corners = (x) => x.polygon ?? (x.lat != null ? [[x.lat, x.lng]] : []);
function found(q) {
  const { searchers, areas, zones = [] } = S.data, me = myPlace(), hour = Date.now() - 3600_000;
  const open = S.data.pins.filter((p) => !p.hidden && ['open', 'verified'].includes(p.status)), needs = S.data.needs.filter((n) => n.status !== 'done'), jobs = areas.filter((a) => a.status !== 'done');
  const [pins, wanted, own, people, zone] = {
    waiting: () => [open.filter((p) => p.status === 'open'), needs.filter((n) => n.status === 'open')],
    fresh: () => [open.filter((p) => p.t > hour), needs.filter((n) => n.changed_t > hour)],
    silent: () => [[], [], [], searchers.filter((s) => !s.live)],
    mine: () => [open.filter((p) => p.mine), needs.filter((n) => n.mine?.status === 'accepted'), jobs.filter((a) => a.mine), searchers.filter((s) => S.data.mine.includes(s.id))],
    danger: () => [open.filter((p) => p.type === 'danger'), [], [], [], zones.filter((z) => ['danger', 'closed'].includes(z.kind))],
    near: () => (me ? [open, needs, jobs.filter((a) => a.status === 'open'), [], zones].map((l) => l.filter((x) => corners(x).some(([lat, lng]) => distance({ lat, lng }, me) < 2000))) : []),
  }[q]();
  return Object.entries({ pins, needs: wanted, areas: own, people, zones: zone }).flatMap(([k, l]) => (l ?? []).filter((x) => corners(x).length).map((x) => ({ key: `${k} ${x.id}`, at: corners(x) })));
}
export const quicks = () => (isStaff() ? ['waiting', 'fresh', 'silent'] : ['near', 'mine', 'danger']).map((q) => ({ q, name: QUICK[q], n: found(q).length, on: S.only?.quick === q })).filter((x) => x.n || x.on);
// Leaves only that on the map, and tells where it is.
export function narrow(q) {
  const x = found(q);
  S.only = { ids: new Set(x.map((f) => f.key)), quick: q, label: `${QUICK[q]} · ${x.length}` };
  return x.flatMap((f) => f.at);
}
// It follows what happens.
export const follow = () => { if (S.data && S.only?.quick) narrow(S.only.quick); };
export function showAll() {
  if (focus()) { S.whole = taken(); S.only = S.area = null; return; }
  S.only = S.area = null;
  localStorage.setItem(key(), JSON.stringify(Object.fromEntries(LAYERS.map((k) => [k, true]))));
  setLayers();
}
export function forgetChoice() { S.only = S.area = null; localStorage.removeItem(key()); setLayers(); }
setLayers();
