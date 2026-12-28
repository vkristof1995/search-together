// What the map shows: what the team set, then what somebody chose for themselves in this search. The choice stays on this phone.
import { S, isStaff } from './core.js';
import { PARTS, calls, tagsOf } from './find.js';

// shown: when neither the team nor the person said anything; who goes where is then only for the team. `areas` are the jobs of the server.
export const LAYERS = { heat: true, people: true, pins: false, areas: false, zones: true, needs: false, offers: false };
export const nameOf = (k) => (k === 'areas' ? 'jobs' : k);
const read = (key) => { try { return JSON.parse(localStorage.getItem(key)) ?? {}; } catch { return {}; } };
const key = () => `layers-${S.caseId}`;
export const given = (k) => S.data?.case.layers?.[nameOf(k)];
export const chosen = () => Object.keys(read(key())).length > 0;
export function setLayers() {
  const mine = read(key());
  S.layers = {};
  for (const [k, usual] of Object.entries(LAYERS)) {
    const v = given(k);
    S.layers[k] = v === 'must' ? true : v === 'team' && !isStaff() ? false : mine[k] ?? (v === 'on' ? true : v === 'off' ? false : usual || (k === 'needs' && isStaff()));
  }
}
export function choose(k, on) {
  S.only = null;
  localStorage.setItem(key(), JSON.stringify({ ...read(key()), [k]: on }));
  setLayers();
}
// Within a layer everything is shown until somebody switches a kind or a state off. What the team forces cannot be filtered.
export const partOn = (part, k = Object.keys(PARTS).find((l) => part in PARTS[l])) => given(k) === 'must' || read(key())[part] !== false;
// on: whether its layer is shown now.
export const shows = (on, k, x) => (k === 'pins' && calls(x)) || (S.only ? S.only.ids.has(`${k} ${x.id}`) : !!on && tagsOf[k](x).every((part) => partOn(part, k)));
export const less = () => !!S.only || Object.keys(read(key())).some((part) => /[.:]/.test(part) && !partOn(part));
export function showAll() {
  S.only = null;
  localStorage.setItem(key(), JSON.stringify(Object.fromEntries(Object.entries(read(key())).filter(([k]) => !/[.:]/.test(k)))));
  setLayers();
}
export function forgetChoice() { S.only = null; localStorage.removeItem(key()); setLayers(); }
setLayers();
