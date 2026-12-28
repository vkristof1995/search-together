// Writes the expected results of public/geo.js to test/vectors/geo.json. The phone apps run the same cases,
// so every client agrees on what counts as searched ground.   node tools/vectors.mjs
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { GRID, MAX_ACC, MAX_GAP_M, MAX_GAP_S, MODES, cellCenter, distance, polygonKm2, searchedCells, toCell, walked } from '../public/geo.js';

const at = (lat, lng, t = 0, acc = 10) => ({ lat, lng, t: t * 1000, acc });
const A = at(47.5, 19.05);
const walks = {
  'walking 20 m in 15 s': [A, at(47.5001, 19.0502, 15), 'foot'],
  'standing still': [A, at(47.5, 19.05, 10), 'foot'],
  'dog, diagonal': [A, at(47.4994, 19.0492, 60), 'dog'],
  'bike, west to east': [A, at(47.5, 19.0512, 15), 'bike'],
  'car, slowly': [A, at(47.501, 19.05, 10), 'car'],
  'driving while in foot mode': [A, at(47.501, 19.05, 10), 'foot'],
  'second point inaccurate': [A, at(47.5001, 19.05, 10, 41), 'foot'],
  'accuracy exactly at the limit': [at(47.5, 19.05, 0, 40), at(47.5001, 19.05, 10, 40), 'foot'],
  'gap of exactly 120 s': [A, at(47.5001, 19.05, 120), 'foot'],
  'gap longer than 120 s': [A, at(47.5001, 19.05, 121), 'foot'],
  'more than 250 m apart': [A, at(47.5025, 19.05, 100), 'bike'],
  'time does not advance': [A, at(47.5001, 19.05, 0), 'foot'],
  'southern and western hemisphere': [at(-33.9, -70.6), at(-33.9001, -70.6001, 10), 'foot'],
  'first point': [null, A, 'foot'],
};
// Whole walks: a point every 5 seconds, x and y in metres from the start, the same wobble on every run.
const wobble = (i, size) => [Math.sin(i * 12.9898) * size, Math.sin(i * 78.233) * size];
const line = (n, place, { acc = 8, noise = 0, every = 5 } = {}) => Array.from({ length: n }, (_, i) => {
  const [x, y] = place(i), [dx, dy] = wobble(i, noise);
  return at(+(47.5 + (y + dy) / 111195).toFixed(7), +(19.05 + (x + dx) / 75122).toFixed(7), i * every, acc);
});
const routes = {
  'standing for ten minutes': line(121, () => [0, 0], { noise: 5 }),
  'standing among trees, bad signal': line(121, () => [0, 0], { noise: 14, acc: 30 }),
  'straight walk of 600 m': line(101, (i) => [i * 6, 0], { noise: 2 }),
  'winding walk': line(121, (i) => [i * 5, 25 * Math.sin(i / 6)], { noise: 2 }),
  'slow walk, half a metre a second': line(121, (i) => [i * 2.5, 0], { noise: 2 }),
  'too inaccurate to count': line(41, (i) => [i * 6, 0], { acc: 60 }),
  'two walks with a long gap between them': [...line(21, (i) => [i * 6, 0]), ...line(21, (i) => [500 + i * 6, 0]).map((p) => ({ ...p, t: p.t + 600_000 }))],
};
const total = (points, mode) => {
  let anchor = null, meters = 0;
  points.forEach((p, i) => { const step = walked(anchor, p, searchedCells(points[i - 1] ?? null, p, mode).length > 0); anchor = step.anchor; meters += step.meters; });
  return meters;
};
const square = [[47.5, 19.05], [47.51, 19.05], [47.51, 19.06], [47.5, 19.06]];
const out = {
  constants: { GRID, MAX_ACC, MAX_GAP_S, MAX_GAP_M, modes: Object.fromEntries(Object.entries(MODES).map(([k, { radius, maxSpeed }]) => [k, { radius, maxSpeed }])) },
  toCell: [[47.5, 19.05], [0, 0], [-33.9, -70.6], [69.6, 18.9]].map(([lat, lng]) => ({ lat, lng, cell: toCell(lat, lng), center: cellCenter(...toCell(lat, lng)) })),
  distance: [[47.5, 19.05, 47.501, 19.05], [47.5, 19.05, 47.5, 19.051], [-33.9, -70.6, 47.5, 19.05]].map(([a, b, c, d]) => ({ from: [a, b], to: [c, d], meters: distance(at(a, b), at(c, d)) })),
  polygonKm2: [{ polygon: square, km2: polygonKm2(square) }],
  searchedCells: Object.entries(walks).map(([name, [prev, next, mode]]) => ({ name, prev, next, mode, cells: searchedCells(prev, next, mode) })),
  walked: Object.entries(routes).map(([name, points]) => ({ name, mode: 'foot', points, meters: total(points, 'foot') })),
};
// One line for each point of the walks, to keep the file readable.
export const vectors = `${JSON.stringify(out, null, 1).replace(/\{\s*("lat": [^{}]*?)\s*\}/g, (_, p) => `{ ${p.replace(/\s+/g, ' ')} }`)}\n`;
const file = path.join(import.meta.dirname, '..', 'test', 'vectors', 'geo.json');
if (process.argv[1] === import.meta.filename) { mkdirSync(path.dirname(file), { recursive: true }); writeFileSync(file, vectors); }
