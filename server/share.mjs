// Adds link preview tags to the page of a search. Only gets data that strangers may see.
import { readFile } from 'node:fs/promises';
import hu from '../public/js/hu.js';

const DICTS = { hu };
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export async function sharePage(file, c, origin, lang) {
  const t = (s, p = {}) => (DICTS[lang]?.[s] ?? s).replace(/\{(\w+)\}/g, (all, k) => p[k] ?? all);
  const active = c.status === 'active', who = c.age === null ? c.name : `${c.name}, ${c.age}`;
  const title = active ? t('Missing: {name}', { name: who }) : t('This search is closed.');
  const seen = new Date(c.seen_at).toLocaleDateString(lang, { year: 'numeric', month: 'long', day: 'numeric' });
  const text = active ? [[seen, c.seen_place].filter(Boolean).join(', '), c.clothing, t('Seen them? Call 112. Open the link to help with the search.')].filter(Boolean).join(' · ') : t('Thank you to everyone who helped.');
  const image = active && (c.card ?? c.photo);
  const tags = {
    'og:type': 'website', 'og:site_name': t('Search Together'), 'og:title': title, 'og:description': text, 'og:url': `${origin}/s/${c.id}`,
    ...(image && { 'og:image': `${origin}/photos/${image}`, 'og:image:alt': title }), ...(c.card && image && { 'og:image:width': 1200, 'og:image:height': 630 }),
  };
  const head = Object.entries(tags).map(([k, v]) => `<meta property="${k}" content="${esc(v)}">`).join('\n')
    + `\n<meta name="twitter:card" content="${c.card ? 'summary_large_image' : 'summary'}">${c.listed && active ? '' : '\n<meta name="robots" content="noindex">'}\n`;
  return (await readFile(file, 'utf8')).replace(/<title>.*?<\/title>/, () => `<title>${esc(title)}</title>`).replace(/content="Find missing people[^"]*"/, () => `content="${esc(text)}"`).replace('</head>', () => `${head}</head>`);
}
