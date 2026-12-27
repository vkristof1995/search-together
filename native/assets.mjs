// Writes the files both phone apps share: the Hungarian dictionary and the map styles, from the ones the web page uses.
//   node native/assets.mjs
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import extra from './hu.extra.mjs';
import hu from '../public/js/hu.js';
import { mapStyle } from '../public/js/style.js';

const save = (name, data) => writeFileSync(path.join(import.meta.dirname, name), `${JSON.stringify(data)}\n`);
save('hu.json', { ...hu, ...extra });
save('map-light.json', mapStyle(false, false));
save('map-dark.json', mapStyle(true, false));
save('map-photo.json', mapStyle(true, true));
