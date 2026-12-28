// Adds link preview tags to the page of a search. Only gets data that strangers may see.
import { readFile } from 'node:fs/promises';
import { translator } from './text.mjs';

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

const ENDED = 'The organisers have ended this search. Nobody needs to go out any more. Thank you for your help.';

export const baseOf = (site) => `${new URL(site).pathname.replace(/\/+$/, '')}/`;
export const withBase = (page, base) => page.replace('<base href="/">', () => `<base href="${esc(base)}">`);

// site: the address the visitor used, without a slash at the end
export async function sharePage(file, c, site, lang) {
  const t = translator(lang);
  const active = c.status === 'active', who = c.age === null ? c.name : `${c.name}, ${c.age}`;
  const title = active ? t('Missing: {name}', { name: who }) : t('This search is closed.');
  const seen = new Date(c.seen_at).toLocaleDateString(lang, { year: 'numeric', month: 'long', day: 'numeric' });
  const text = active ? [[seen, c.seen_place].filter(Boolean).join(', '), c.clothing, c.danger ? t('Do not approach. Call 112.') : t('Seen them? Call 112. Open the link to help with the search.')].filter(Boolean).join(' · ') : t(c.status === 'found' ? 'Thank you to everyone who helped.' : ENDED);
  const image = active && (c.card ?? c.photo);
  const tags = {
    'og:type': 'website', 'og:site_name': t('Search Together'), 'og:title': title, 'og:description': text, 'og:url': `${site}/s/${c.id}`,
    ...(image && { 'og:image': `${site}/photos/${image}`, 'og:image:alt': title }), ...(c.card && image && { 'og:image:width': 1200, 'og:image:height': 630 }),
  };
  const head = Object.entries(tags).map(([k, v]) => `<meta property="${k}" content="${esc(v)}">`).join('\n')
    + `\n<meta name="twitter:card" content="${c.card ? 'summary_large_image' : 'summary'}">${c.listed && active ? '' : '\n<meta name="robots" content="noindex">'}\n`;
  return withBase(await readFile(file, 'utf8'), baseOf(site)).replace(/<title>.*?<\/title>/, () => `<title>${esc(title)}</title>`).replace(/content="Find missing people[^"]*"/, () => `content="${esc(text)}"`).replace('</head>', () => `${head}</head>`);
}
