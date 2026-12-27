// Builds one SVG sprite from the Lucide icons listed here. Usage: node tools/icons.mjs <lucide-static/icons folder>
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const names = `drone truck sailboat flashlight soup bed ellipsis arrow-up satellite layers printer eye search cctv house triangle-alert
flag info siren heart footprints dog heart-pulse phone user-round x camera lock link smartphone radio pencil user-plus shield
undo-2 navigation chevron-right trash-2 chevron-down download list-checks message-circle users-round battery-low map-pin
bike car plus moon external-link`.split(/\s+/);

const src = process.argv[2];
const out = names.map((n) => {
  const svg = readFileSync(path.join(src, `${n}.svg`), 'utf8');
  const body = svg.replace(/^[\s\S]*?<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '').replace(/\s+/g, ' ').trim();
  return `<symbol id="${n}" viewBox="0 0 24 24">${body}</symbol>`;
});
writeFileSync(path.join(import.meta.dirname, '../public/icons.svg'), `<svg xmlns="http://www.w3.org/2000/svg"><!-- Lucide (ISC), lucide.dev -->\n${out.join('\n')}\n</svg>\n`);
console.log(`${names.length} icons`);
