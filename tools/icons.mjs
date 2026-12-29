// Builds one SVG sprite from the Lucide icons listed here. Usage: node tools/icons.mjs <lucide-static/icons folder>
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const names = `log-out mail share-2 settings arrow-up battery-low bed bell bike camera car cctv chevron-down chevron-right dog download drone ellipsis external-link eye flag
footprints heart heart-handshake heart-pulse house info layers link list-checks lock map-pin message-circle moon navigation
pencil phone plane plus printer radio sailboat search shield siren smartphone soup trash-2 triangle-alert truck undo-2 user-plus
user-round users-round x ban move rotate-cw hourglass wifi-off list-filter pin megaphone panel-left-close panel-left-open check`.split(/\s+/);

const src = process.argv[2];
const out = names.map((n) => {
  const svg = readFileSync(path.join(src, `${n}.svg`), 'utf8');
  const body = svg.replace(/^[\s\S]*?<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '').replace(/\s+/g, ' ').trim();
  return `<symbol id="${n}" viewBox="0 0 24 24">${body}</symbol>`;
});
writeFileSync(path.join(import.meta.dirname, '../public/icons.svg'), `<svg xmlns="http://www.w3.org/2000/svg"><!-- Lucide (ISC), lucide.dev -->\n${out.join('\n')}\n</svg>\n`);
console.log(`${names.length} icons`);
