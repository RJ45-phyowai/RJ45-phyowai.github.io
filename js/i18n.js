// Tiny i18n: Myanmar (Unicode) + English. Dictionaries live in strings.js
const dict = { my: {}, en: {} };
let cur = localStorage.getItem('lang') || 'my';
export const lang = () => cur;
export function setLang(l) { cur = l; localStorage.setItem('lang', l); document.documentElement.lang = l; }
export function register(d) { for (const l of ['my', 'en']) Object.assign(dict[l], d[l] || {}); }
export function t(key, p) {
  let s = dict[cur][key] ?? dict.en[key] ?? key;
  if (p) s = s.replace(/\{(\w+)\}/g, (_, k) => p[k] ?? '');
  return s;
}
export const hasKey = (l, k) => k in dict[l];
