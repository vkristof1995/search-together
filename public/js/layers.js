// What the map shows: what the team set, then what somebody chose for themselves in this search. The choice stays on this phone.
import { inPolygon } from '../geo.js';
import { S, isStaff, wide } from './core.js';
import { myJob } from './duty.js';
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
export function showAll() {
  if (focus()) { S.whole = taken(); S.only = S.area = null; return; }
  S.only = S.area = null;
  localStorage.setItem(key(), JSON.stringify(Object.fromEntries(LAYERS.map((k) => [k, true]))));
  setLayers();
}
export function forgetChoice() { S.only = S.area = null; localStorage.removeItem(key()); setLayers(); }
setLayers();
