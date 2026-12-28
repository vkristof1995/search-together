// The kinds of help people offer and searches need. The server uses it too, to find somebody who fits.
// Offers are free text. `words`: beginnings of words that also count as this kind of help; without them the label does.
export const KINDS = [
  { label: 'Dog', icon: 'dog' }, { label: 'Drone', icon: 'drone' }, { label: 'Search by boat', icon: 'sailboat', words: 'boat, ship, kayak, canoe' },
  { label: 'Plane, helicopter', icon: 'plane', words: 'plane, airplane, aircraft, helicopter, glider, paraglid' }, { label: 'Off-road vehicle', icon: 'truck', words: 'off-road, 4x4, quad, tractor' },
  { label: 'Transport', icon: 'car', words: 'transport, ride, lift, minibus, drive, by car, car with' }, { label: 'Accommodation', icon: 'bed', words: 'accommodation, room, sleep, stay' },
  { label: 'Camera footage', icon: 'cctv', words: 'camera, footage, cctv, dashcam, recording' }, { label: 'First aid', icon: 'heart-pulse' },
  { label: 'Food', icon: 'soup', words: 'food, meal, tea, sandwich' }, { label: 'Posters', icon: 'printer', words: 'poster, print, leaflet' }, { label: 'Phone calls', icon: 'phone' },
  { label: 'On foot', icon: 'footprints', words: 'on foot, walk, hike' },
];
export const wordsOf = (kind, tr) => tr(kind.words ?? kind.label).split(/,\s*/);
// Ignores accents and case, so "dron" finds "Drónnal".
export const fold = (s) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
export const mentions = (text, words) => { const s = ` ${fold(text).replace(/[^\p{L}\p{N}-]+/gu, ' ')}`; return words.some((w) => s.includes(` ${fold(w)}`)); };
