// What the map shows: what the team set, then what somebody chose for themselves in this search. The choice stays on this phone.
import { S, isStaff } from './core.js';

// shown: when neither the team nor the person said anything; who goes where is then only for the team. `areas` are the jobs of the server.
export const LAYERS = { heat: true, people: true, pins: false, areas: false, zones: true, needs: false, rings: false, offers: false };
export const nameOf = (k) => (k === 'areas' ? 'jobs' : k);
const read = (key) => { try { return JSON.parse(localStorage.getItem(key)) ?? {}; } catch { return {}; } };
const key = () => `layers-${S.caseId}`;
export const given = (k) => S.data?.case.layers?.[nameOf(k)];
export const chosen = () => Object.keys(read(key())).length > 0;
export function setLayers() {
  const mine = read(key());
  S.layers = { recent: localStorage.getItem('recent') === '1' };
  for (const [k, usual] of Object.entries(LAYERS)) {
    const v = given(k);
    S.layers[k] = v === 'must' ? true : v === 'team' && !isStaff() ? false : mine[k] ?? (v === 'on' ? true : v === 'off' ? false : usual || (k === 'needs' && isStaff()));
  }
}
export function choose(k, on) {
  if (k === 'recent') localStorage.setItem('recent', on ? '1' : '0');
  else localStorage.setItem(key(), JSON.stringify({ ...read(key()), [k]: on }));
  setLayers();
}
export function forgetChoice() { localStorage.removeItem(key()); setLayers(); }
setLayers();
