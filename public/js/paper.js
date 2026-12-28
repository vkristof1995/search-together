// A printed map of one area, for people who search without a phone. They hand it back, and the team marks the ground as searched.
import { LngLatBounds, Map as GlMap, ScaleControl, setWorkerUrl } from '../vendor/maplibre/maplibre-gl.mjs';
import { $, ROOT, api, html } from './core.js';
import { t } from './i18n.js';
import { mapStyle } from './style.js';

const [cid, aid] = location.pathname.split('/').slice(-2);
const { case: c, areas, resources } = await api('GET', `/api/cases/${cid}`);
const area = areas.find((a) => a.id === aid);
const phones = resources.filter((r) => r.kind === 'phone' && !r.staff).slice(0, 2);
$('#print').textContent = t('Print');
$('#print').onclick = () => print();
if (!area) $('#p').textContent = t('Not found');
else {
  document.title = area.name;
  const line = (label) => html`<div class="line"><b>${label}</b><i></i></div>`;
  $('#p').innerHTML = html`<div class="top">${c.photo ? html`<img src="photos/${c.photo}" alt="">` : ''}<div><h1>${area.name}</h1><p>${t('We are looking for {name}.', { name: c.age === null ? c.name : `${c.name}, ${c.age}` })} ${c.clothing}</p></div></div>
    <div id="map"></div>
    <div class="fill"><div class="line"><b>${t('Searched')}</b><span>☐ ${t('all of it')}</span><span>☐ ${t('partly (cross out what was not)')}</span></div>${line(t('When'))}${line(t('Who, how many people'))}${line(t('What did you see?'))}</div>
    <div class="foot"><div><b>${t('Found them? Call 112')}</b>${phones.map((p) => html`<p>${p.title}: <strong>${p.value}</strong></p>`)}<p>${t('Please give this sheet back to the organisers.')}</p></div></div>`;
  setWorkerUrl(`${ROOT}vendor/maplibre/maplibre-gl-worker.mjs`);
  const ring = [...area.polygon, area.polygon[0]].map(([lat, lng]) => [lng, lat]), bounds = new LngLatBounds();
  for (const p of ring) bounds.extend(p);
  const map = new GlMap({ container: 'map', style: mapStyle(false, false), bounds, fitBoundsOptions: { padding: 50 }, interactive: false, attributionControl: { compact: false }, canvasContextAttributes: { preserveDrawingBuffer: true }, pixelRatio: 2 });
  map.addControl(new ScaleControl({ maxWidth: 160 }), 'bottom-left');
  map.on('load', () => {
    map.addSource('area', { type: 'geojson', data: { type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [ring] } } });
    map.addLayer({ id: 'area', type: 'line', source: 'area', paint: { 'line-color': '#d70022', 'line-width': 4 } });
  });
}
