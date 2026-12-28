// Spatial logic shared by the server and the browser.
// Covered ground is stored as squares of a Mercator grid, about 6.5 m wide at 47° latitude.

export const GRID = 2 ** 22;
const R = 6371008.8;
const rad = Math.PI / 180;

// radius: how far a searcher sees to each side (m); maxSpeed: faster than this is travelling, not searching (m/s)
export const MODES = {
  foot: { label: 'On foot', radius: 12, maxSpeed: 4 },
  dog: { label: 'With a dog', radius: 18, maxSpeed: 5 },
  bike: { label: 'By bike', radius: 10, maxSpeed: 9 },
  // Not offered any more: nobody sees enough from a car. Older apps still send it; a drive is on the route, but no ground counts.
  car: { label: 'By car', radius: 0, maxSpeed: 14 },
};
export const SEARCHING = Object.keys(MODES).filter((k) => MODES[k].radius);
export const MAX_ACC = 40; // less accurate GPS points don’t count as coverage
export const MAX_GAP_S = 120; // longer gaps are not bridged
export const MAX_GAP_M = 250;
export const REPASS_S = 30 * 60; // after this long, the same person counts as a new pass

const onGrid = (lat, lng) => {
  const s = Math.sin(lat * rad);
  return [(lng / 360 + 0.5) * GRID, (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * GRID];
};
export const toCell = (lat, lng) => onGrid(lat, lng).map(Math.floor);
export const cellCenter = (x, y) => [
  Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + 0.5)) / GRID))) / rad,
  ((x + 0.5) / GRID - 0.5) * 360,
];
export const cellMeters = (lat) => (2 * Math.PI * R * Math.cos(lat * rad)) / GRID;

// About a kilometre: enough to find who is nearest, without telling where somebody lives.
export const roughly = ({ lat, lng }) => ({ lat: Math.round(lat * 100) / 100, lng: Math.round(lng * 100) / 100 });
export function distance(a, b) {
  const dLat = (b.lat - a.lat) * rad, dLng = (b.lng - a.lng) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

// Cells whose center is within `radius` meters of the segment a–b, and always the ones under it.
export function cellsAlong(a, b, radius) {
  const m = cellMeters((a.lat + b.lat) / 2);
  const [ax, ay] = onGrid(a.lat, a.lng), [bx, by] = onGrid(b.lat, b.lng);
  const r = Math.max(radius / m, 0.71); // half a diagonal
  const dx = bx - ax, dy = by - ay, len2 = dx * dx + dy * dy;
  const out = [];
  for (let y = Math.floor(Math.min(ay, by) - r); y <= Math.max(ay, by) + r; y++) {
    for (let x = Math.floor(Math.min(ax, bx) - r); x <= Math.max(ax, bx) + r; x++) {
      const px = x + 0.5 - ax, py = y + 0.5 - ay, t = len2 ? Math.max(0, Math.min(1, (px * dx + py * dy) / len2)) : 0;
      if (Math.hypot(px - t * dx, py - t * dy) <= r) out.push([x, y]);
    }
  }
  return out;
}

// Which cells count as searched, given two consecutive GPS points.
export function searchedCells(prev, next, mode, m = MODES[mode]) {
  if (!prev || !m?.radius || prev.acc > MAX_ACC || next.acc > MAX_ACC) return [];
  const dt = (next.t - prev.t) / 1000, d = distance(prev, next);
  if (dt <= 0 || dt > MAX_GAP_S || d > MAX_GAP_M || d / dt > m.maxSpeed) return [];
  return cellsAlong(prev, next, m.radius);
}

// How far somebody has walked. GPS wanders even on one spot, so distance only counts once they are clearly away from the
// last point it was counted from (the anchor). counted: was the ground between the last two points searched?
export const MIN_STEP_M = 10;
export function walked(anchor, next, counted) {
  if (!anchor || !counted) return { anchor: next, meters: 0 };
  const d = distance(anchor, next);
  return d >= Math.max(MIN_STEP_M, anchor.acc, next.acc) ? { anchor: next, meters: d } : { anchor, meters: 0 };
}

export function inPolygon(lat, lng, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [yi, xi] = poly[i], [yj, xj] = poly[j];
    if (yi > lat !== yj > lat && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

export function polygonKm2(poly) {
  const k = Math.cos(poly[0][0] * rad);
  let s = 0;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    s += (poly[j][1] * poly[i][0] - poly[i][1] * poly[j][0]) * k;
  }
  return (Math.abs(s) / 2) * ((rad * R) / 1000) ** 2;
}

// Metres east and north of a place, and back. Good enough for anything that fits on one map.
export const offset = (from, { lat, lng }) => ({ x: (lng - from.lng) * rad * R * Math.cos(from.lat * rad), y: (lat - from.lat) * rad * R });
export const shifted = (from, { x, y }) => ({ lat: from.lat + y / (rad * R), lng: from.lng + x / (rad * R * Math.cos(from.lat * rad)) });
export const turned = ({ x, y }, angle) => ({ x: x * Math.cos(angle) - y * Math.sin(angle), y: x * Math.sin(angle) + y * Math.cos(angle) });
// Outlines are stored as polygons. A circle is one with 48 corners.
export const circle = (mid, radius) => Array.from({ length: 48 }, (_, i) => { const p = shifted(mid, turned({ x: radius, y: 0 }, (i * Math.PI) / 24)); return [p.lat, p.lng]; });
export const CORNERS = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
export const rectangle = (mid, w, h, angle) => CORNERS.map(([i, j]) => { const p = shifted(mid, turned({ x: (i * w) / 2, y: (j * h) / 2 }, angle)); return [p.lat, p.lng]; });

// Do two sides of the outline cross? Then its area means nothing.
export function crosses(poly) {
  const n = poly.length, side = (a, b, c) => Math.sign((b[1] - a[1]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[1] - a[1]));
  for (let i = 0; i < n; i++) {
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue; // neighbours
      const a = poly[i], b = poly[i + 1], c = poly[j], d = poly[(j + 1) % n];
      if (side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0) return true;
    }
  }
  return false;
}

// All cells whose center lies in the polygon.
export function polygonCells(poly) {
  const lats = poly.map((p) => p[0]), lngs = poly.map((p) => p[1]);
  const [x0, y0] = toCell(Math.max(...lats), Math.min(...lngs));
  const [x1, y1] = toCell(Math.min(...lats), Math.max(...lngs));
  const out = [];
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const [lat, lng] = cellCenter(x, y);
      if (inPolygon(lat, lng, poly)) out.push([x, y]);
    }
  }
  return out;
}
// Share of the polygon that has been covered (0–1). `has(x, y)`: is this cell covered?
export function polygonCoverage(poly, has) {
  const all = polygonCells(poly);
  return all.length ? all.filter(([x, y]) => has(x, y)).length / all.length : 0;
}
