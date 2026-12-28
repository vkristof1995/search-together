import { dangerOf, held, tellOf } from './traits.mjs';
// Who sees what. Every search has its own settings, changed by its admins.
// Levels: 0 anyone, 1 joined volunteers, 2 volunteers approved by the team, 3 the team only.
// Anyone can join, even anonymously, so only level 2 and 3 keep a determined stranger out.
export const PRESETS = {
  open: { place: 0, health: 0, people: 0, ground: 0, reports: 0, chat: 1, review: false, hide_closed: true },
  balanced: { place: 0, health: 3, people: 1, ground: 0, reports: 1, chat: 1, review: true, hide_closed: true },
  protected: { place: 2, health: 3, people: 3, ground: 2, reports: 2, chat: 2, review: true, hide_closed: true },
};
export const LEVELS = ['place', 'health', 'people', 'ground', 'reports', 'chat'];
export const FLAGS = ['review', 'hide_closed'];
// These would give away the place, so they are never more visible than the place itself.
const REVEALS_PLACE = ['people', 'ground', 'reports', 'chat'];

export const settingsOf = (c, preset) => ({ ...PRESETS[preset], ...JSON.parse(c.settings) });
// What the map shows: 'on' or 'off' at first, which everybody may change for themselves; 'must' cannot be hidden; 'team' never
// leaves the server for anybody else. What is missing is left to the apps. For three of them 'team' is not stored here but is
// the setting of the same thing, so that there are no two switches for one question.
export const LAYERS = ['heat', 'people', 'pins', 'jobs', 'needs', 'offers', 'rings', 'zones'];
export const SHOWN = ['on', 'off', 'must', 'team'];
export const LAYER_SETTING = { heat: 'ground', people: 'people', pins: 'reports' };
export function layersOf(c, preset) {
  const { was, ...own } = JSON.parse(c.layers), s = settingsOf(c, preset);
  for (const [k, setting] of Object.entries(LAYER_SETTING)) if (s[setting] === 3) own[k] = 'team';
  return own;
}
// Against noise. team: only the team writes in the common chat; slow: seconds between two messages of one person;
// reports: how many one person can send in an hour. 0: no limit. Calls for help and "found" are never held back.
export const RULES = { team: [false, true], slow: [0, 30, 60, 300, 900], reports: [0, 1, 3, 10] };
export const rulesOf = (c) => ({ team: false, slow: 0, reports: 0, pinned: null, ...JSON.parse(c.rules) });
export const levelOf = (user, role) => {
  if (role === 'admin' || role === 'moderator') return 3;
  if (!user || role === 'blocked') return 0;
  return role === 'trusted' || role === 'family' ? 2 : 1;
};
// Close relatives know who is missing, and from where: they always see that, also after the search was closed.
export function access(c, level, preset, family = false) {
  const s = settingsOf(c, preset), over = c.status !== 'active' && s.hide_closed;
  const can = { review: s.review, details: !over || level === 3, names: level > 0 };
  for (const k of LEVELS) can[k] = level >= (over ? 3 : Math.max(s[k], REVEALS_PLACE.includes(k) ? s.place : 0, k === 'chat' ? 1 : 0));
  if (family) can.details = can.place = can.health = true;
  const own = JSON.parse(c.layers), open = (k) => level === 3 || own[k] !== 'team';
  can.jobs = can.ground && open('jobs');
  can.needs = can.jobs && open('needs');
  can.zones = can.place && open('zones');
  return can;
}
// What is needed and where, but never who goes.
export const seesNeeds = (can) => can.names && can.place && can.needs;
// The case as a person with this access may see it. Without access to the place, only a ~5 km area is given,
// and no announcement: "we meet at the mill" would tell it.
// The outcome never leaves the server here: the team gets it with the settings.
// Facts are free text of any kind, a licence plate too: never for strangers, and like an announcement they can give the place away.
// Of the condition only what to do reaches everybody, and that somebody may be dangerous is never kept from anyone. How they are is for the team alone.
export function caseView({ settings, outcome, facts, layers, rules, traits, danger, ...c }, can, staff) {
  const v = { ...c, listed: !!c.listed, demo: !!c.demo, facts: can.names && can.place && can.details ? JSON.parse(facts).filter((x) => staff || !x.staff) : [] };
  const is = JSON.parse(traits), risk = dangerOf({ danger });
  if (can.details) Object.assign(v, { traits: can.health ? is : [], tell: tellOf(is, risk.is.length > 0) });
  if (can.details && risk.is.length) Object.assign(v, { danger: true, hold: held({ danger }), ...(staff ? { risk } : {}) });
  const about = (x) => Math.round(x * 20) / 20;
  if (!can.health) v.health = '';
  if (!can.place) Object.assign(v, { seen_place: '', seen_lat: about(c.seen_lat), seen_lng: about(c.seen_lng), vague: true, notice: '', notice_t: null });
  if (!can.details) Object.assign(v, { name: '', age: null, photo: null, card: null, description: '', clothing: '', police_ref: '', notice: '' });
  if (!staff) delete v.card;
  return v;
}
