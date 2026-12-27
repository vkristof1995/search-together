// Writes the expected results of public/geo.js to test/vectors/geo.json. The phone apps run the same cases,
// so every client agrees on what counts as searched ground.   node tools/vectors.mjs
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { GRID, MAX_ACC, MAX_GAP_M, MAX_GAP_S, MODES, cellCenter, distance, polygonKm2, searchedCells, toCell } from '../public/geo.js';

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
const square = [[47.5, 19.05], [47.51, 19.05], [47.51, 19.06], [47.5, 19.06]];
const out = {
  constants: { GRID, MAX_ACC, MAX_GAP_S, MAX_GAP_M, modes: Object.fromEntries(Object.entries(MODES).map(([k, { radius, maxSpeed }]) => [k, { radius, maxSpeed }])) },
  toCell: [[47.5, 19.05], [0, 0], [-33.9, -70.6], [69.6, 18.9]].map(([lat, lng]) => ({ lat, lng, cell: toCell(lat, lng), center: cellCenter(...toCell(lat, lng)) })),
  distance: [[47.5, 19.05, 47.501, 19.05], [47.5, 19.05, 47.5, 19.051], [-33.9, -70.6, 47.5, 19.05]].map(([a, b, c, d]) => ({ from: [a, b], to: [c, d], meters: distance(at(a, b), at(c, d)) })),
  polygonKm2: [{ polygon: square, km2: polygonKm2(square) }],
  searchedCells: Object.entries(walks).map(([name, [prev, next, mode]]) => ({ name, prev, next, mode, cells: searchedCells(prev, next, mode) })),
};
export const vectors = `${JSON.stringify(out, null, 1)}\n`;
const file = path.join(import.meta.dirname, '..', 'test', 'vectors', 'geo.json');
if (process.argv[1] === import.meta.filename) { mkdirSync(path.dirname(file), { recursive: true }); writeFileSync(file, vectors); }
