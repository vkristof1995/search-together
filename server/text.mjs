// Texts written by the server itself (link previews, e-mails), in the language of the site.
import hu from '../public/js/hu.js';

const DICTS = { hu };
export const translator = (lang) => (s, p = {}) => (DICTS[lang]?.[s] ?? s).replace(/\{(\w+)\}/g, (all, k) => p[k] ?? all);
