// What one has to know about the missing person, chosen as chips. The apps get this list from the server (/api/config).
// tell: what everybody who searches is told instead, never why. A condition is health data and follows the rule for "Health".
export const TRAITS = [
  { id: 'dementia', group: 'state', label: 'Dementia', tell: ['answer', 'hidden', 'calm'] },
  { id: 'mind', group: 'state', label: 'Intellectual disability', tell: ['answer', 'calm'] },
  { id: 'autism', group: 'state', label: 'Autism', tell: ['answer', 'calm'] },
  { id: 'confused', group: 'state', label: 'Mental illness or confusion', tell: ['calm', 'team'] },
  { id: 'selfharm', group: 'state', label: 'May harm themselves', tell: ['calm', 'team'] },
  { id: 'epilepsy', group: 'state', label: 'Epilepsy', tell: ['fast'] },
  { id: 'diabetes', group: 'state', label: 'Diabetes', tell: ['fast'] },
  { id: 'medicine', group: 'state', label: 'Needs medicine', tell: ['fast'] },
  { id: 'pregnant', group: 'state', label: 'Pregnant', tell: ['fast'] },
  { id: 'hearing', group: 'state', label: 'Hard of hearing', tell: ['answer', 'seen'] },
  { id: 'speech', group: 'state', label: 'Does not speak', tell: ['answer'] },
  { id: 'sight', group: 'state', label: 'Sees badly', tell: ['calm'] },
  { id: 'walking', group: 'state', label: 'Walks badly', tell: ['near'] },
  { id: 'drunk', group: 'state', label: 'Drunk or drugged', tell: ['hidden', 'calm'] },
  { id: 'hides', group: 'ways', label: 'Hides from searchers', tell: ['hidden', 'answer'] },
  { id: 'noname', group: 'ways', label: 'Does not answer to their name', tell: ['answer'] },
  { id: 'dogs', group: 'ways', label: 'Afraid of dogs', tell: ['leash'] },
  { id: 'uniform', group: 'ways', label: 'Afraid of uniforms', tell: ['calm'] },
  { id: 'water', group: 'ways', label: 'Drawn to water', tell: ['water'] },
  { id: 'travels', group: 'ways', label: 'Likes to get on buses and trains', tell: ['stops'] },
  { id: 'aggressive', group: 'danger', label: 'May be aggressive' },
  { id: 'armed', group: 'danger', label: 'Has a weapon' },
  { id: 'wanted', group: 'danger', label: 'Wanted by the police' },
  { id: 'dog', group: 'danger', label: 'Has a dangerous dog with them' },
];
export const TELL = {
  fast: 'They need help quickly. When you find them, call 112 at once.',
  calm: 'Speak calmly and slowly, do not touch them, and stay close.',
  team: 'When you see them, keep your distance and tell the team at once.',
  answer: 'They may not answer when called.',
  hidden: 'Look into bushes, sheds, ditches and under cars too.',
  seen: 'Let them see you, a call may not be enough.',
  near: 'Look closely around the last place first.',
  water: 'Look along the water first, but do not go in.',
  stops: 'Ask at bus stops and stations.',
  leash: 'Keep dogs on a leash and at a distance.',
};
export const SOURCES = { police: 'The police', family: 'The family', other: 'Somebody else' };
export const DANGER = TRAITS.filter((x) => x.group === 'danger').map((x) => x.id);
const own = (x) => x.startsWith('own:');
export const labelOf = (id) => (own(id) ? id.slice(4) : TRAITS.find((x) => x.id === id)?.label ?? id);
// The stored list, checked. Own ones are kept as "own:text".
export const cleanTraits = (list) => {
  if (!Array.isArray(list) || list.length > 30) return null;
  const ids = [...new Set(list.map((x) => { const s = String(x).trim(); return own(s) ? `own:${s.slice(4).replace(/\s+/g, ' ').trim()}` : s; }))];
  return ids.every((x) => (own(x) ? x.length > 4 && x.length <= 64 : TRAITS.some((k) => k.id === x && k.group !== 'danger'))) ? ids : null;
};
// In the order of TELL, each once. For somebody dangerous nothing is said that would send people closer.
export const tellOf = (traits, danger) => (danger ? [] : Object.keys(TELL).filter((k) => TRAITS.some((x) => traits.includes(x.id) && x.tell?.includes(k))).map((k) => TELL[k]));
// Volunteers stay at home while somebody may be dangerous, unless an admin decided otherwise.
export const dangerOf = (c) => { const d = JSON.parse(c.danger || '{}'); return { is: d.is ?? [], by: d.by ?? 'other', out: !!d.out }; };
export const held = (c) => { const d = dangerOf(c); return d.is.length > 0 && !d.out; };
