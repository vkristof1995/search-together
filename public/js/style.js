// Our own calm map style on top of OpenFreeMap vector tiles (OpenMapTiles schema).
// Forest tracks and footpaths are emphasized on purpose: that is where people search.
const LIGHT = {
  land: '#f7f5f0', wood: '#cfe6c3', grass: '#e0efd3', park: '#d3ebc6', built: '#efece6', sand: '#f3ead2', water: '#9fd3f2', building: '#e4dfd7',
  road: '#ffffff', edge: '#dcd7cd', main: '#ffe9a8', mainEdge: '#ecc667', motor: '#ffd071', path: '#a98d68', rail: '#c5c1ba', border: '#a9a6b5',
  text: '#4a4d52', soft: '#7b7f86', halo: 'rgba(255,255,255,.9)', waterText: '#3f86ad', green: '#4c7d45',
};
const DARK = {
  land: '#1c1e22', wood: '#1f3127', grass: '#22302a', park: '#203329', built: '#24262b', sand: '#33302a', water: '#15303f', building: '#2c2f35',
  road: '#3a3e45', edge: '#17191c', main: '#5c5336', mainEdge: '#17191c', motor: '#7a6838', path: '#8d7a5f', rail: '#43474e', border: '#5b5e69',
  text: '#d6d8dc', soft: '#979ba3', halo: 'rgba(20,22,25,.9)', waterText: '#6fb0d2', green: '#86b77c',
};
const PHOTO = { ...DARK, text: '#ffffff', soft: '#ffffff', path: '#ffe2a8', halo: 'rgba(0,0,0,.65)', waterText: '#d3efff', green: '#ffffff' };

const zoom = (...stops) => ['interpolate', ['exponential', 1.5], ['zoom'], ...stops];
const cls = (...c) => ['match', ['get', 'class'], c, true, false];
const NAME = ['coalesce', ['get', 'name'], ['get', 'name:latin']];

export function mapStyle(dark, satellite) {
  const c = satellite ? PHOTO : dark ? DARK : LIGHT;
  const layers = [];
  const add = (id, type, source, filter, paint, extra = {}) => layers.push({ id, type, source: 'omt', 'source-layer': source, ...(filter && { filter }), paint, ...extra });
  const line = (id, source, filter, color, width, extra = {}, paint = {}) => add(id, 'line', source, filter, { 'line-color': color, 'line-width': width, ...paint }, { layout: { 'line-cap': 'round', 'line-join': 'round' }, ...extra });
  const label = (id, source, filter, color, size, layout = {}, extra = {}) => add(id, 'symbol', source, filter, { 'text-color': color, 'text-halo-color': c.halo, 'text-halo-width': 1.4 }, {
    layout: { 'text-field': NAME, 'text-font': ['Noto Sans Regular'], 'text-size': size, 'text-max-width': 8, 'text-padding': 6, ...layout }, ...extra,
  });

  if (satellite) layers.push({ id: 'photo', type: 'raster', source: 'photo' });
  else {
    layers.push({ id: 'land', type: 'background', paint: { 'background-color': c.land } });
    add('built', 'fill', 'landuse', cls('residential', 'suburb', 'neighbourhood', 'commercial', 'industrial', 'retail'), { 'fill-color': c.built });
    add('park', 'fill', 'park', null, { 'fill-color': c.park, 'fill-opacity': 0.5 });
    add('grass', 'fill', 'landcover', cls('grass', 'farmland', 'wetland'), { 'fill-color': c.grass, 'fill-opacity': 0.7 });
    add('wood', 'fill', 'landcover', cls('wood'), { 'fill-color': c.wood });
    add('sand', 'fill', 'landcover', cls('sand', 'rock'), { 'fill-color': c.sand });
    add('green', 'fill', 'landuse', cls('cemetery', 'pitch', 'playground', 'track', 'stadium'), { 'fill-color': c.park });
    add('water', 'fill', 'water', null, { 'fill-color': c.water });
    line('stream', 'waterway', null, c.water, zoom(9, 0.6, 14, 2, 18, 8));
    add('building', 'fill', 'building', null, { 'fill-color': c.building, 'fill-opacity': ['interpolate', ['linear'], ['zoom'], 13.5, 0, 15, 1] }, { minzoom: 13.5 });
  }
  const PATH = ['all', cls('path', 'track')], MINOR = cls('minor', 'service', 'raceway', 'busway'), MID = cls('secondary', 'tertiary'), MAIN = cls('primary', 'trunk'), MOTOR = cls('motorway');
  line('path', 'transportation', PATH, c.path, zoom(12, 0.6, 15, 1.4, 18, 3), { minzoom: 12 }, { 'line-dasharray': [2, 1.6] });
  if (!satellite) {
    line('minor-edge', 'transportation', MINOR, c.edge, zoom(12, 0.8, 15, 5.5, 18, 19), { minzoom: 12 });
    line('mid-edge', 'transportation', MID, c.edge, zoom(9, 0.8, 14, 6, 18, 24), { minzoom: 9 });
    line('main-edge', 'transportation', MAIN, c.mainEdge, zoom(6, 0.8, 14, 8, 18, 28));
    line('minor', 'transportation', MINOR, c.road, zoom(12, 0.4, 15, 4, 18, 17), { minzoom: 12 });
    line('mid', 'transportation', MID, c.road, zoom(9, 0.5, 14, 4.5, 18, 22), { minzoom: 9 });
    line('main', 'transportation', MAIN, c.main, zoom(6, 0.5, 14, 6, 18, 25));
    line('motor-edge', 'transportation', MOTOR, c.mainEdge, zoom(5, 1, 14, 10, 18, 32));
    line('motor', 'transportation', MOTOR, c.motor, zoom(5, 0.7, 14, 8, 18, 28));
    line('rail', 'transportation', cls('rail', 'transit'), c.rail, zoom(9, 0.5, 16, 2), { minzoom: 9 });
    line('border', 'boundary', ['<=', ['get', 'admin_level'], 2], c.border, zoom(4, 0.8, 12, 2.4), {}, { 'line-dasharray': [4, 2] });
  }
  layers.push({ id: 'overlay-anchor', type: 'background', paint: { 'background-opacity': 0 } }); // coverage and areas go below this line
  const along = { 'symbol-placement': 'line', 'text-max-width': 100 };
  label('stream-l', 'waterway', null, c.waterText, 12, { ...along }, { minzoom: 13 });
  label('road-l', 'transportation_name', null, c.soft, zoom(13, 11, 18, 15), { ...along }, { minzoom: 13.5 });
  label('peak-l', 'mountain_peak', null, c.green, 12, { 'text-field': ['concat', '▲\n', NAME, ['case', ['has', 'ele'], ['concat', '\n', ['to-string', ['get', 'ele']], ' m'], '']] }, { minzoom: 12 });
  label('water-l', 'water_name', null, c.waterText, 13);
  label('poi-l', 'poi', ['all', ['<=', ['get', 'rank'], 14], cls('place_of_worship', 'school', 'hospital', 'railway', 'bus', 'grocery', 'town_hall', 'castle', 'attraction', 'campsite', 'lodging', 'cemetery')], c.soft, 12, {}, { minzoom: 15 });
  label('hamlet-l', 'place', cls('hamlet', 'suburb', 'neighbourhood', 'quarter', 'isolated_dwelling', 'locality'), c.soft, 12, {}, { minzoom: 12 });
  label('village-l', 'place', cls('village'), c.text, zoom(9, 11, 14, 17), { 'text-font': ['Noto Sans Bold'] }, { minzoom: 9 });
  label('town-l', 'place', cls('town'), c.text, zoom(6, 11, 13, 20), { 'text-font': ['Noto Sans Bold'] }, { minzoom: 7 });
  label('city-l', 'place', cls('city'), c.text, zoom(4, 12, 12, 26), { 'text-font': ['Noto Sans Bold'] });

  return {
    version: 8, glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
    sources: {
      omt: { type: 'vector', url: 'https://tiles.openfreemap.org/planet' },
      ...(satellite && { photo: { type: 'raster', tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'], tileSize: 256, maxzoom: 18, attribution: '© Esri, Maxar, Earthstar Geographics' } }),
    },
    layers,
  };
}
