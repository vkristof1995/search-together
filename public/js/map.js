import { AttributionControl, LngLatBounds, Map as GlMap, Marker, setWorkerUrl } from '../vendor/maplibre/maplibre-gl.mjs';
import { CORNERS, GRID, cellCenter, circle, distance, offset, polygonCells, polygonKm2, rectangle, shifted, toCell, turned } from '../geo.js';
import { t } from './i18n.js';
import COLORS from './colors.js';
import { mapStyle } from './style.js';
import { isMine } from './track.js';
import { jobsOn, partOn, shows } from './layers.js';
import { calls } from './find.js';
import { $, JOB_ICON, PINS, ROOT, S, ZONES, ago, face, html, icon, isStaff, jobOf, matches, needIcon, wide, who, areaState } from './core.js';

setWorkerUrl(`${ROOT}vendor/maplibre/maplibre-gl-worker.mjs`);
const night = matchMedia('(prefers-color-scheme: dark)');
export let satellite = localStorage.getItem('satellite') === '1';
const style = () => mapStyle(night.matches, satellite);

export const map = new GlMap({ container: 'map', style: style(), center: [19.4, 47.16], zoom: 6.3, attributionControl: false, maxZoom: 19, dragRotate: false, pitchWithRotate: false });
map.touchZoomRotate.disableRotation();
map.addControl(new AttributionControl({ compact: true }), 'top-left');
map.once('load', () => { const a = $('.maplibregl-ctrl-attrib'); a?.classList.remove('maplibregl-compact-show'); a?.removeAttribute('open'); });
map.on('error', (e) => console.warn('Map:', e.error?.message)); // missing map pieces are normal without signal
export const setSatellite = (on) => { satellite = on; localStorage.setItem('satellite', on ? '1' : '0'); map.setStyle(style(), { diff: false }); };
night.addEventListener('change', () => map.setStyle(style(), { diff: false }));

// ---- our own layers, added again whenever the base style changes ----
const shapes = { filter: [], grounds: [], zones: [], areas: [], draft: [], orders: [], path: [] };
const collection = (features) => ({ type: 'FeatureCollection', features });
let ready = false;
map.on('style.load', () => {
  ready = true;
  const dark = night.matches || satellite;
  for (const k of Object.keys(shapes)) map.addSource(k, { type: 'geojson', data: collection(shapes[k]) });
  const color = ['match', ['get', 'status'], 'done', dark ? '#4cd471' : '#1f9d47', 'taken', dark ? '#5eb0ff' : COLORS.go[0], dark ? '#ffffff' : '#1d1d1f'];
  // Searched without the app: the same color as measured coverage, but flat and dashed, because it is somebody's word.
  map.addLayer({ id: 'ground-fill', type: 'fill', source: 'grounds', filter: ['==', ['get', 'status'], 'verified'], paint: { 'fill-color': COLORS.ground[0], 'fill-opacity': 0.32 } }, 'overlay-anchor');
  map.addLayer({ id: 'ground-line', type: 'line', source: 'grounds', paint: { 'line-color': dark ? '#ffb340' : '#c25e00', 'line-width': 2, 'line-dasharray': [2, 2] } }, 'overlay-anchor');
  const tone = ['match', ['get', 'kind'], ...Object.entries(ZONES).flatMap(([k, z]) => [k, z.tone === 'ink' ? (dark ? '#ffffff' : '#1d1d1f') : COLORS[z.tone][dark ? 1 : 0]]), '#8e8e93'];
  map.addLayer({ id: 'zone-fill', type: 'fill', source: 'zones', paint: { 'fill-color': tone, 'fill-opacity': ['match', ['get', 'kind'], ['danger', 'closed'], 0.2, 0.1] } }, 'overlay-anchor');
  map.addLayer({ id: 'zone-line', type: 'line', source: 'zones', filter: ['==', ['geometry-type'], 'Polygon'], paint: { 'line-color': tone, 'line-width': 2.5, 'line-dasharray': [3, 1.5] }, layout: { 'line-join': 'round' } }, 'overlay-anchor');
  map.addLayer({ id: 'area-fill', type: 'fill', source: 'areas', paint: { 'fill-color': color, 'fill-opacity': ['case', ['get', 'mine'], 0.16, 0.07] } }, 'overlay-anchor');
  map.addLayer({ id: 'area-line', type: 'line', source: 'areas', paint: { 'line-color': color, 'line-width': ['case', ['get', 'mine'], 3, 1.5], 'line-opacity': ['case', ['get', 'mine'], 1, 0.6] }, layout: { 'line-join': 'round' } }, 'overlay-anchor');
  map.addLayer({ id: 'filter-line', type: 'line', source: 'filter', paint: { 'line-color': dark ? '#ffffff' : '#1d1d1f', 'line-width': 2.5, 'line-dasharray': [3, 2] } });
  map.addLayer({ id: 'draft-fill', type: 'fill', source: 'draft', paint: { 'fill-color': COLORS.go[0], 'fill-opacity': 0.15 } });
  map.addLayer({ id: 'draft-line', type: 'line', source: 'draft', paint: { 'line-color': COLORS.go[0], 'line-width': 2.5 } });
  map.addLayer({
    id: 'area-l', type: 'symbol', source: 'areas', minzoom: NEAR, layout: { 'text-field': ['get', 'label'], 'text-font': ['Noto Sans Bold'], 'text-size': 13, 'text-max-width': 9 },
    paint: { 'text-color': color, 'text-halo-color': dark ? 'rgba(0,0,0,.8)' : '#fff', 'text-halo-width': 2 },
  });
  map.addLayer({ id: 'zone-l', type: 'symbol', source: 'zones', filter: ['==', ['geometry-type'], 'Point'], layout: { 'text-anchor': 'bottom', 'text-offset': [0, -0.4], 'text-field': ['get', 'label'], 'text-font': ['Noto Sans Bold'], 'text-size': 13, 'text-max-width': 9 }, paint: { 'text-color': tone, 'text-halo-color': dark ? 'rgba(0,0,0,.8)' : '#fff', 'text-halo-width': 2 } });
  // Who is on the way where; dashed until they have accepted.
  const way = dark ? '#5eb0ff' : COLORS.go[0];
  map.addLayer({ id: 'route', type: 'line', source: 'path', paint: { 'line-color': way, 'line-width': 2 }, layout: { 'line-join': 'round', 'line-cap': 'round' } });
  const need = ['match', ['get', 'status'], 'accepted', way, COLORS.asked[dark ? 1 : 0]];
  map.addLayer({ id: 'order-fill', type: 'fill', source: 'orders', filter: ['==', ['geometry-type'], 'Polygon'], paint: { 'fill-color': need, 'fill-opacity': 0.12 } });
  map.addLayer({ id: 'order-edge', type: 'line', source: 'orders', filter: ['==', ['geometry-type'], 'Polygon'], paint: { 'line-color': need, 'line-width': 3 }, layout: { 'line-join': 'round' } });
  map.addLayer({ id: 'order-asked', type: 'line', source: 'orders', filter: ['all', ['==', ['geometry-type'], 'LineString'], ['==', ['get', 'status'], 'sent']], paint: { 'line-color': way, 'line-width': 3, 'line-dasharray': [1.5, 1.5] } });
  map.addLayer({ id: 'order-way', type: 'line', source: 'orders', filter: ['all', ['==', ['geometry-type'], 'LineString'], ['==', ['get', 'status'], 'accepted']], paint: { 'line-color': way, 'line-width': 4 } });
  heat.draw();
});
const setShape = (id, features) => { shapes[id] = features; if (ready) map.getSource(id)?.setData(collection(features)); };
const polygon = (pts, properties = {}) => ({ type: 'Feature', properties, geometry: { type: 'Polygon', coordinates: [[...pts, pts[0]].map(([lat, lng]) => [lng, lat])] } });

// ---- coverage heatmap ----
// One color, one meaning: people have searched here. The stronger it is, the more often.
// One pixel per grid square, smoothed and laid on the map as an image, so it moves with the map by itself.
const HEAT = [null, ...['heat1', 'heat2', 'heat3', 'heat4'].map((k) => [1, 3, 5, 7].map((i) => parseInt(COLORS[k][0].slice(i, i + 2), 16)))];
export const heat = {
  k: 0, timer: 0,
  soon() { this.timer ||= setTimeout(() => { this.timer = 0; this.draw(); }, 250); },
  draw() {
    if (!ready) return;
    const cells = S.layers.heat && partOn('heat.app') ? [...S.cells.values()] : [];
    if (!cells.length) { if (map.getLayer('heat')) { map.removeLayer('heat'); map.removeSource('heat'); } return; }
    // Zoomed out, several squares are merged so that narrow strips stay visible.
    let k = this.k = mergeLevel();
    let x0 = Infinity, y0 = Infinity, x1 = 0, y1 = 0;
    for (const [x, y] of cells) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
    while (Math.max(x1 - x0, y1 - y0) >> k > 1400) k++;
    const gx = (x0 >> k) - 2, gy = (y0 >> k) - 2, w = (x1 >> k) - gx + 3, h = (y1 >> k) - gy + 3;
    const img = new ImageData(w, h), best = new Uint8Array(w * h);
    for (const [x, y, passes] of cells) {
      const i = ((y >> k) - gy) * w + (x >> k) - gx, v = Math.min(passes, HEAT.length - 1);
      if (v > best[i]) { best[i] = v; img.data.set(HEAT[v], i * 4); }
    }
    const small = Object.assign(document.createElement('canvas'), { width: w, height: h });
    small.getContext('2d').putImageData(img, 0, 0);
    const up = Math.max(1, Math.min(6, Math.floor(3000 / Math.max(w, h)))), big = Object.assign(document.createElement('canvas'), { width: w * up, height: h * up });
    const g = big.getContext('2d');
    g.imageSmoothingQuality = 'high';
    g.drawImage(small, 0, 0, big.width, big.height);
    const corner = (x, y) => { const [lat, lng] = cellCenter(x * 2 ** k - 0.5, y * 2 ** k - 0.5); return [lng, lat]; };
    const coordinates = [corner(gx, gy), corner(gx + w, gy), corner(gx + w, gy + h), corner(gx, gy + h)], url = big.toDataURL();
    const src = map.getSource('heat');
    if (src) { src.updateImage({ url, coordinates }); return; }
    map.addSource('heat', { type: 'image', url, coordinates });
    map.addLayer({ id: 'heat', type: 'raster', source: 'heat', paint: { 'raster-fade-duration': 0 } }, 'ground-line');
  },
};
const mergeLevel = () => Math.max(0, Math.round(15 - map.getZoom()));
map.on('zoomend', () => { if (S.cells.size && heat.k !== mergeLevel()) heat.soon(); });
// Compact form of a live update: every square is given by its distance from the previous one.
export const addMoved = ({ t: at, c }) => {
  const list = [];
  for (let i = 0, x = 0, y = 0; i < c.length; i += 3) list.push([x += c[i], y += c[i + 1], c[i + 2], at]);
  addCells(list);
};
export const addCells = (list) => { for (const c of list) S.cells.set(c[0] * GRID + c[1], c); heat.soon(); };

// ---- markers ----
const groups = { cases: [], seen: [], corners: [] };
const clear = (g) => { for (const m of groups[g].splice(0)) m.remove(); };
function mark(lat, lng, content, { title, z = 0, pick, anchor = 'center' } = {}) {
  const el = document.createElement(pick ? 'button' : 'div');
  el.className = 'mk';
  el.innerHTML = content;
  el.style.zIndex = z;
  if (title) { el.title = title; el.setAttribute('aria-label', title); }
  if (pick) el.addEventListener('click', (e) => { e.stopPropagation(); pick(); });
  return new Marker({ element: el, anchor }).setLngLat([lng, lat]).addTo(map);
}

// Many of a kind stand on the map as one marker with their number until the map is close enough, so that hundreds stay readable and fast.
// item: { id, lat, lng, content, title, z, pick, alone: never in a group, drop: it can be dragged, and this is told where to, off: moved aside on the screen }
// Usually they are tiny dots from far away instead; grouping is for whoever switches it on, on this device.
const MANY = 30, APART = 62, CLOSE_UP = 17, NEAR = 12.8;
export let grouped = localStorage.getItem('together') === '1';
const stand = () => map.getContainer().classList.toggle('far', !grouped && map.getZoom() < NEAR);
map.on('zoom', stand); stand();
export const setGrouped = (on) => { grouped = on; localStorage.setItem('together', on ? '1' : '0'); stand(); for (const k of Object.keys(kinds)) lay(k); };
const kinds = {}, GROUP = { pins: ['violet', 'flag'], helpers: ['green', 'user-round'], people: ['live', 'footprints'], goals: ['asked', 'map-pin'] };
let held = null; // the one being dragged stays in the hand during live updates
function show(kind, items) { (kinds[kind] ??= { on: new Map() }).items = items; lay(kind); }
function together(kind, items) {
  const zoom = map.getZoom();
  if (!grouped || items.length <= MANY || (zoom >= CLOSE_UP && items.length <= 500)) return items;
  const world = 512 * 2 ** zoom, out = items.filter((o) => o.alone), sets = [];
  for (const o of items) {
    if (o.alone) continue;
    const x = (o.lng + 180) / 360 * world, y = (0.5 - Math.asinh(Math.tan(o.lat * Math.PI / 180)) / 2 / Math.PI) * world, set = sets.find((s) => Math.hypot(s.x - x, s.y - y) < APART);
    if (set) set.list.push(o); else sets.push({ x, y, list: [o] });
  }
  for (const { list } of sets) {
    const n = list.length, mid = (k) => list.reduce((sum, o) => sum + o[k], 0) / n;
    out.push(n === 1 ? list[0] : { id: `many-${list[0].id}`, lat: mid('lat'), lng: mid('lng'), z: 10, title: `${list[0].many ?? ''} ${n}`.trim(), content: html`<div class="many ${GROUP[kind][0]}">${icon(GROUP[kind][1])}${n}</div>`, pick: () => fit(list.map((o) => [o.lat, o.lng]), CLOSE_UP) });
  }
  return out;
}
function lay(kind) {
  const { on, items } = kinds[kind], list = together(kind, items), ids = new Set(list.map((o) => o.id));
  for (const [id, m] of on) if (!ids.has(id) && held !== id) { m.remove(); on.delete(id); }
  for (const o of list) {
    if (held === o.id) continue;
    let m = on.get(o.id);
    if (!m) {
      let dropped = 0;
      m = mark(o.lat, o.lng, '', { title: o.title, pick: () => { if (Date.now() - dropped > 300) m.item.pick(); } });
      m.on('dragstart', () => { held = o.id; });
      m.on('dragend', async () => { const { lat, lng } = m.getLngLat(); dropped = Date.now(); try { await m.item.drop({ lat, lng }); } finally { held = null; lay(kind); } });
      on.set(o.id, m);
    }
    m.item = o;
    m.getElement().style.zIndex = o.z ?? 6;
    m.setOffset(o.off ?? [0, 0]).setLngLat([o.lng, o.lat]).setDraggable(!!o.drop);
    const content = String(o.content);
    if (m.content !== content) { m.content = content; m.getElement().innerHTML = content; }
  }
}
map.on('zoomend', () => { if (grouped) for (const k of Object.keys(kinds)) if (kinds[k].items.length > MANY) lay(k); });

export function drawOverview(onPick) {
  clear('cases');
  if (S.caseId) return;
  for (const c of S.overview) {
    if (c.status === 'active' && !c.deleted_t) groups.cases.push(mark(c.seen_lat, c.seen_lng, html`<div class="case-mk">${face(c)}<span>${c.name}</span></div>`, { title: c.name, z: 5, pick: () => onPick(c.id) }));
  }
}
export function drawCase() {
  clear('seen');
  const c = S.data?.case;
  if (c) groups.seen.push(mark(c.seen_lat, c.seen_lng, html`<div class="case-mk ${c.vague ? 'vague' : ''}">${face(c)}<span>${c.vague ? t('Somewhere around here') : t('Last seen here')}</span></div>`, { title: t('Last seen here: {name}', { name: c.name }), z: 4 }));
}

export function drawPins(onPick) {
  show('pins', (S.data?.pins ?? []).flatMap((p) => {
    const urgent = calls(p);
    if (p.hidden || ((p.same_as || p.status === 'rejected') && !S.only && S.opened !== `pins ${p.id}`) || !shows('pins', p)) return [];
    const k = PINS[p.type];
    return [{ id: p.id, lat: p.lat, lng: p.lng, content: html`<div class="pin t-${k.tone} ${urgent ? 'sos' : ''}">${icon(k.icon)}</div>`, title: k.long, many: t('Reports'), z: urgent ? 20 : 6, alone: urgent || p.type === 'found', pick: () => onPick(p.id) }];
  }));
}
export const drawFilter = () => setShape('filter', S.data && S.area ? [polygon(S.area)] : []);
export function drawGrounds() {
  const list = S.data?.grounds ?? [];
  setShape('grounds', S.layers.heat && partOn('heat.told') ? list.map((g) => polygon(g.polygon, { status: g.status })) : []);
  S.manual = new Set(list.filter((g) => g.status === 'verified').flatMap((g) => polygonCells(g.polygon).map(([x, y]) => x * GRID + y)));
}
let areaPick = () => {};
export function drawAreas(onPick) {
  areaPick = onPick;
  setShape('areas', (S.data?.areas ?? []).filter((a) => jobsOn('areas', a) && shows('areas', a)).map((a) => polygon(a.polygon, { id: a.id, label: a.status === 'done' && S.data.areas.length > 15 ? '' : [a.name, areaState(a)].filter(Boolean).join('\n'), status: a.status, mine: a.status === 'taken' && a.mine })));
}
map.on('click', 'area-fill', (e) => areaPick(e.features[0].properties.id)); // markers are elements of their own and keep their taps

// The team sees everybody who can be sent, and may drag one of them to a place.
const ASKED = 12; // the lines to more people than this, who were only asked, would cover the map
export function drawOffers(onPick, onSend) {
  const shown = isStaff() && S.layers.offers, needs = (S.data?.needs ?? []).filter((n) => n.status !== 'done' || S.only || S.opened === `needs ${n.id}`);
  // Somebody may be on the way without having offered anything.
  const guests = shown && !S.query && !S.only && !S.area && partOn('offers:moving') ? needs.flatMap((n) => n.people.filter((p) => p.status === 'accepted' && !p.offer && p.lat !== null).map((p) => ({ id: p.id, name: p.name, text: '', lat: p.lat, lng: p.lng, guest: n, order: { status: 'accepted' } }))) : [];
  const list = [...(isStaff() ? S.data.offers : []).filter((o) => (!S.query || matches(o, S.query)) && shows('offers', o)), ...guests], spots = new Map();
  show('helpers', list.map((o) => {
    const spot = `${o.lat} ${o.lng}`, nth = spots.get(spot) ?? 0, job = jobOf(o);
    spots.set(spot, nth + 1);
    return {
      id: o.id, lat: o.lat, lng: o.lng, off: [(nth % 5) * 30, Math.floor(nth / 5) * 30], z: o.ready ? 9 : 5, title: [who(o.name), o.text].filter(Boolean).join(': '), many: t('Who offered help'),
      content: html`<div class="pin offer ${job} ${o.status ?? ''}">${icon(JOB_ICON[job])}</div>`, pick: () => onPick(o.guest?.id ?? o.id, !!o.guest),
      drop: o.ready && S.data.case.status === 'active' ? (at) => onSend(o.id, at) : null,
    };
  }));
  // Where help is needed, and who is asked or on the way. Volunteers see where to go on every tab, the team when it looks at its helpers or tasks.
  const as = (type, coordinates, properties) => ({ type: 'Feature', properties, geometry: { type, coordinates } });
  const lines = isStaff() && (shown || S.layers.needs || S.only) && partOn('needs:ways'), where = new Map([...S.data?.offers ?? [], ...needs.flatMap((n) => (n.people ?? []).filter((p) => !p.offer && p.lat !== null))].map((o) => [o.id, o]));
  const goals = needs.filter((n) => n.mine || (jobsOn('needs', n) && shows('needs', n))), some = lines && needs.reduce((sum, n) => sum + n.people.filter((p) => p.status === 'sent').length, 0) <= ASKED;
  show('goals', goals.map((n) => ({ id: n.id, lat: n.lat, lng: n.lng, alone: !!n.mine, z: 6, title: n.text, many: t('What is needed'), content: html`<div class="pin goal ${n.status === 'taken' ? 'moving' : 'asked'}">${icon(needIcon(n))}</div>`, pick: () => needPick(n.id) })));
  setShape('orders', goals.flatMap((n) => {
    const goal = [n.lng, n.lat], busy = lines ? n.people.filter((p) => p.status === 'accepted' || (some && p.status === 'sent')).map((p) => [p, where.get(p.offer ?? p.id)]).filter(([, at]) => at) : [];
    return [...(n.polygon ? [polygon(n.polygon, { status: n.status === 'taken' ? 'accepted' : 'sent' })] : []), ...busy.map(([p, at]) => as('LineString', [[at.lng, at.lat], goal], { status: p.status }))];
  }));
}
let needPick = () => {};
export const onNeed = (fn) => { needPick = fn; };

export function drawPeople(onPick) {
  const faces = S.view === 'people' && S.crew === 'ground';
  show('people', (S.data?.searchers ?? []).filter((s) => !(myDot && isMine(s)) && shows('people', s)).map((s) => ({
    id: s.id, lat: s.lat, lng: s.lng, z: 8, title: `${who(s.name) ?? t('Searcher')}${s.live ? '' : `, ${t('no signal, {when}', { when: ago(s.t) })}`}`, many: t('Searchers'),
    content: html`<div class="person ${s.live ? 'live' : 'lost'}">${faces ? face(s) : icon(s.live ? 'footprints' : 'wifi-off')}</div>`, pick: () => onPick(s.id),
  })));
}

let myDot = null;
export function showMe(p) {
  if (!p) { myDot?.remove(); myDot = null; return; }
  myDot ??= mark(p.lat, p.lng, html`<i class="me-dot"></i>`, { z: 10 });
  myDot.setLngLat([p.lng, p.lat]);
}

// ---- viewport ----
// Center on the part of the map that the panels leave free.
const pad = () => {
  if (wide.matches) return { top: 70, bottom: 70, left: $('#side').offsetWidth + 60, right: ($('#rail').offsetWidth || 0) + ($('#filters').offsetWidth || 0) + 90 };
  return { top: 80, bottom: Math.min($('#side').offsetHeight, innerHeight * 0.58) + 60, left: 50, right: 70 };
};
// During a walk the map goes along, but whoever looks around or opens something on it is left alone for a while.
const LOOK = 15_000;
let rest = 0;
const look = (ms = LOOK) => { rest = Date.now() + ms; };
export const fit = (pts, maxZoom = 15, pause = LOOK) => {
  if (!pts.length) return;
  look(pause);
  const b = new LngLatBounds();
  for (const [lat, lng] of pts) b.extend([lng, lat]);
  map.fitBounds(b, { padding: pad(), maxZoom, duration: 700 });
};
map.on('move', (e) => { if (e.originalEvent) look(); });
for (const k of ['mousedown', 'touchstart']) map.on(k, () => look());
export function follow({ lat, lng }) {
  if (Date.now() < rest || map.isMoving()) return;
  const p = pad(), { clientWidth: w, clientHeight: h } = map.getContainer(), at = map.project([lng, lat]), to = [(p.left + w - p.right) / 2, (p.top + h - p.bottom) / 2];
  if (Math.hypot(at.x - to[0], at.y - to[1]) > 3) map.easeTo({ center: [lng, lat], offset: [to[0] - w / 2, to[1] - h / 2], duration: 500 });
}
export const drawPath = (pieces) => setShape('path', pieces.filter((p) => p.length > 1).map((p) => ({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: p.map(([lat, lng]) => [lng, lat]) } })));
export const goTo = (lat, lng, zoom = 16, pause = LOOK) => fit([[lat, lng]], Math.max(zoom, Math.min(map.getZoom(), 18)), pause);
// under: the point of the screen that it comes to lie under.
export const jumpTo = (lat, lng, zoom, under) => {
  const r = map.getContainer().getBoundingClientRect();
  map.easeTo({ center: [lng, lat], zoom: Math.max(zoom, map.getZoom()), offset: [under.x - r.x - r.width / 2, under.y - r.y - r.height / 2], duration: 0 });
};
export const fitCase = () => {
  const c = S.data.case, d = c.vague ? 0.05 : 0.007;
  fit([[c.seen_lat - d, c.seen_lng - d], [c.seen_lat + d, c.seen_lng + d], ...S.data.searchers.filter((s) => s.live).map((s) => [s.lat, s.lng])]);
};
export const atPixel = (x, y) => { const p = map.unproject([x, y]); return { lat: p.lat, lng: p.lng }; };

// Fetches the map around the search once, so that it is still there when the signal is gone. The service worker keeps it.
export async function saveMapAround({ lat, lng }, km = 5) {
  const url = map.getSource('omt')?.tiles?.[0];
  if (!url) return;
  const [cx, cy] = toCell(lat, lng), span = (km * 1000) / (40_075_016 * Math.cos((lat * Math.PI) / 180));
  for (let z = 9; z <= 14; z++) {
    const n = 2 ** z, at = (v, d) => Math.floor((v / GRID + d) * n);
    for (let x = at(cx, -span); x <= at(cx, span); x++) {
      for (let y = at(cy, -span); y <= at(cy, span); y++) await fetch(url.replace('{z}', z).replace('{x}', x).replace('{y}', y)).catch(() => {});
    }
  }
}

// ---- a place picked on the empty map ----
// A right click or a long press anywhere; with a mouse also a plain click where nothing else is.
let spot = null;
export const dropSpot = (p) => { spot?.remove(); spot = p && mark(p.lat, p.lng, html`<i class="spot">${icon('map-pin')}</i>`, { z: 15, anchor: 'bottom' }); };
export function onSpot(open) {
  // Not on a marker. What was touched is looked up, because a long press does not always say it.
  const mouse = matchMedia('(hover: hover) and (pointer: fine)'), bare = (e) => { const r = map.getContainer().getBoundingClientRect(); return document.elementFromPoint(r.x + e.point.x, r.y + e.point.y) === map.getCanvas(); };
  let timer = 0, last = 0;
  const once = (e) => { if (Date.now() - last > 800) { last = Date.now(); if (bare(e)) open({ lat: e.lngLat.lat, lng: e.lngLat.lng }); } }; // some phones report a long press as a right click too
  map.on('contextmenu', once);
  map.on('touchstart', (e) => { clearTimeout(timer); if (e.originalEvent.touches.length === 1) timer = setTimeout(once, 550, e); });
  for (const k of ['touchend', 'touchcancel', 'movestart']) map.on(k, () => clearTimeout(timer));
  map.on('click', (e) => {
    clearTimeout(timer);
    if (!mouse.matches || !bare(e) || map.queryRenderedFeatures(e.point, { layers: ['order-goal', 'crowd', 'area-fill', 'zone-fill'] }).length) return;
    timer = setTimeout(once, 260, e); // a double click zooms
  });
  map.on('dblclick', () => clearTimeout(timer));
}
export const toPixel = (p) => { const r = map.getContainer().getBoundingClientRect(), q = map.project([p.lng, p.lat]); return { x: r.x + q.x, y: r.y + q.y }; };

// ---- marking an area ----
// A rectangle or a circle is there at once and is pulled into place by its handles; or the corners are tapped one by one.
// The apps do the same: android/core/src/main/kotlin/core/Outline.kt
const LEAST = 20; // metres
// from: where it starts, without it in the middle of what is visible. The kind 'point' has no outline: the cross of the page shows it.
export function drawArea(kind, onChange, from) {
  const box = map.getContainer().getBoundingClientRect(), p = pad(), mid = map.unproject([(p.left + box.width - p.right) / 2, (p.top + box.height - p.bottom) / 2]);
  const scale = () => (2 * Math.PI * 6371008.8 * Math.cos((at.lat * Math.PI) / 180)) / (512 * 2 ** map.getZoom()); // metres in a pixel
  let at = from ?? { lat: mid.lat, lng: mid.lng }, angle = 0, pts = [], held = null;
  const size = Math.max(40, Math.min(2500, scale() * Math.min(box.width - p.left - p.right, box.height - p.top - p.bottom) * 0.5));
  let w = size, h = size * 0.7, r = size / 2;
  const handles = new Map();
  const handle = (id, content, title, onDrag) => {
    const m = mark(at.lat, at.lng, content, { title, z: id === 'mid' ? 11 : 12 });
    m.getElement().classList.add('handle');
    m.setDraggable(true);
    m.on('dragstart', () => { held = id; });
    m.on('drag', () => { onDrag(m.getLngLat()); redraw(); });
    m.on('dragend', () => { held = null; redraw(); });
    handles.set(id, m); groups.corners.push(m);
  };
  const put = (id, x, y) => { if (held !== id) { const q = shifted(at, turned({ x, y }, angle)); handles.get(id).setLngLat([q.lng, q.lat]); } };
  const redraw = () => {
    if (kind === 'point') pts = [];
    else if (kind === 'free') {
      clear('corners');
      for (const q of pts) groups.corners.push(mark(q[0], q[1], html`<i class="corner"></i>`));
    } else {
      put('mid', 0, 0);
      if (kind === 'circle') { pts = circle(at, r); put('edge', r, 0); } else {
        pts = rectangle(at, w, h, angle);
        CORNERS.forEach(([i, j], n) => put(`c${n}`, (i * w) / 2, (j * h) / 2));
        put('turn', 0, h / 2 + 44 * scale());
      }
    }
    setShape('draft', pts.length > 1 ? [polygon(pts)] : []);
    onChange({ pts, km2: kind === 'rect' ? (w * h) / 1e6 : kind === 'circle' ? (Math.PI * r * r) / 1e6 : pts.length > 2 ? polygonKm2(pts) : 0, w, h, r });
  };
  const begin = (next) => {
    // A rectangle and a circle become each other where they are. Corners always start from nothing.
    if (kind === 'circle') w = 2 * r; else r = w / 2;
    if (next !== kind) h = w * 0.7;
    kind = next; clear('corners'); handles.clear(); angle = 0; pts = [];
    if (kind !== 'free' && kind !== 'point') handle('mid', html`<i class="grip">${icon('move')}</i>`, t('Move'), (q) => { at = { lat: q.lat, lng: q.lng }; });
    if (kind === 'circle') handle('edge', html`<i class="corner"></i>`, t('Size'), (q) => { r = Math.max(LEAST / 2, distance(at, q)); });
    if (kind === 'rect') {
      // The opposite corner stays where it is.
      CORNERS.forEach(([i, j], n) => handle(`c${n}`, html`<i class="corner"></i>`, t('Size'), (q) => {
        const still = shifted(at, turned({ x: (-i * w) / 2, y: (-j * h) / 2 }, angle)), d = turned(offset(still, q), -angle);
        w = Math.max(LEAST, d.x * i); h = Math.max(LEAST, d.y * j);
        at = shifted(still, turned({ x: (i * w) / 2, y: (j * h) / 2 }, angle));
      }));
      handle('turn', html`<i class="grip small">${icon('rotate-cw')}</i>`, t('Turn'), (q) => { const d = offset(at, q); angle = Math.atan2(d.y, d.x) - Math.PI / 2; const straight = Math.round(angle / (Math.PI / 2)) * (Math.PI / 2); if (Math.abs(angle - straight) < Math.PI / 60) angle = straight; });
    }
    redraw();
  };
  const add = (e) => { if (kind === 'free') { pts.push([e.lngLat.lat, e.lngLat.lng]); redraw(); } };
  const zoomed = () => { if (kind === 'rect') redraw(); }; // the handle for turning stays at the same distance on the screen
  map.on('click', add); map.on('zoom', zoomed);
  map.doubleClickZoom.disable();
  begin(kind);
  return {
    begin, points: () => pts, undo() { pts.pop(); redraw(); },
    stop() { map.off('click', add); map.off('zoom', zoomed); map.doubleClickZoom.enable(); clear('corners'); setShape('draft', []); },
  };
}

// ---- zones ----
let zonePick = () => {};
export function drawZones(onPick) {
  zonePick = onPick;
  setShape('zones', (S.data?.zones ?? []).filter((z) => shows('zones', z)).flatMap((z) => {
    // The name stands above it, where no marker covers it.
    const top = Math.max(...z.polygon.map((p) => p[0])), mid = z.polygon.filter((p) => top - p[0] < 1e-7).reduce((n, p, i, all) => n + p[1] / all.length, 0);
    return [polygon(z.polygon, { id: z.id, kind: z.kind }), { type: 'Feature', properties: { kind: z.kind, label: `${ZONES[z.kind].label}: ${z.name}` }, geometry: { type: 'Point', coordinates: [mid, top] } }];
  }));
}
map.on('click', 'zone-fill', (e) => { if (!map.queryRenderedFeatures(e.point, { layers: ['area-fill'] }).length) zonePick(e.features[0].properties.id); });
