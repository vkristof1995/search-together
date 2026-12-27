// Texts are written in English in the code; other languages come from a dictionary keyed by the English text.
// To add a language: copy shared/texts/hu.json, translate it, run npm run shared, and register it here.
import hu from './hu.js';

const DICTS = { hu };
const wanted = localStorage.getItem('lang') ?? navigator.language.slice(0, 2);
export const lang = DICTS[wanted] ? wanted : 'en';
document.documentElement.lang = lang;

export const t = (text, params) => {
  const s = DICTS[lang]?.[text] ?? text;
  return params ? s.replace(/\{(\w+)\}/g, (all, k) => params[k] ?? all) : s;
};
export const setLang = (l) => { localStorage.setItem('lang', l); location.reload(); };
