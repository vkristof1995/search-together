// Draws the picture used when a search is shared. It only ever gets public data (/api/cases/:id/public).
import { lang, t } from './i18n.js';

const loadImage = (src) => new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = src; });

function wrap(g, text, width, max) {
  const lines = [''];
  for (const word of text.split(/\s+/)) {
    const next = `${lines.at(-1)} ${word}`.trim();
    if (g.measureText(next).width <= width || !lines.at(-1)) lines[lines.length - 1] = next;
    else if (lines.length < max) lines.push(word);
    else { lines[max - 1] = `${lines[max - 1]}…`; break; }
  }
  return lines;
}

// wide: 1200×630 link preview; otherwise 1080×1080 for posting as a picture
export async function drawCard(c, wide) {
  await Promise.all([800, 600, 500].map((w) => document.fonts.load(`${w} 40px Inter`, 'Őá'))).catch(() => {});
  const [W, H] = wide ? [1200, 630] : [1080, 1080], bar = wide ? 110 : 150;
  const el = Object.assign(document.createElement('canvas'), { width: W, height: H }), g = el.getContext('2d');
  const font = (weight, size) => { g.font = `${weight} ${size}px Inter, sans-serif`; };
  g.textBaseline = 'top';
  g.fillStyle = '#fff'; g.fillRect(0, 0, W, H);

  const photo = c.photo && await loadImage(`/photos/${c.photo}`).catch(() => null);
  const box = wide ? [0, 0, photo ? 470 : 0, H - bar] : [0, 0, W, photo ? 540 : 0];
  if (photo) {
    const k = Math.max(box[2] / photo.width, box[3] / photo.height), w = box[2] / k, h = box[3] / k;
    g.drawImage(photo, (photo.width - w) / 2, (photo.height - h) * 0.3, w, h, ...box);
  }
  const x = wide ? box[2] + 50 : 56, width = W - x - 50;
  let y = wide ? 40 : box[3] + 34;
  font(800, wide ? 34 : 38);
  const tag = t('MISSING'), tagW = g.measureText(tag).width + 40;
  g.fillStyle = '#d70022'; g.beginPath(); g.roundRect(x, y, tagW, wide ? 56 : 62, 31); g.fill();
  g.fillStyle = '#fff'; g.fillText(tag, x + 20, y + (wide ? 11 : 12));
  y += wide ? 78 : 80;
  let size = wide ? 72 : 78;
  const name = c.age === null ? c.name : `${c.name}, ${c.age}`;
  do { font(800, size); size -= 4; } while (g.measureText(name).width > width && size > 40);
  g.fillStyle = '#1d1d1f';
  for (const l of wrap(g, name, width, 2)) { g.fillText(l, x, y); y += size * 1.16; }
  y += 10;
  const seen = new Date(c.seen_at).toLocaleDateString(lang, { month: 'long', day: 'numeric' });
  const facts = [[t('Last seen'), [seen, c.seen_place].filter(Boolean).join(', ')], [t('Clothing'), c.clothing]];
  for (const [label, value] of facts) {
    if (!value || y > H - bar - 100) continue;
    font(500, 24); g.fillStyle = '#66666b'; g.fillText(label, x, y); y += 32;
    font(600, wide ? 32 : 36); g.fillStyle = '#1d1d1f';
    for (const l of wrap(g, value, width, 2)) { if (y > H - bar - 40) break; g.fillText(l, x, y); y += wide ? 42 : 46; }
    y += 10;
  }
  g.fillStyle = '#1d1d1f'; g.fillRect(0, H - bar, W, bar);
  g.fillStyle = '#fff'; g.textBaseline = 'middle';
  const call = t('Seen them? Call 112');
  font(800, wide ? 42 : 46); g.fillText(call, wide ? 50 : 56, H - bar / 2);
  const left = (wide ? 50 : 56) + g.measureText(call).width + 40;
  font(500, wide ? 28 : 26); g.textAlign = 'right';
  const more = t('Help search');
  if (left + g.measureText(more).width < W - 50) g.fillText(more, W - 50, H - bar / 2);
  return new Promise((ok) => el.toBlob(ok, 'image/jpeg', 0.9));
}
