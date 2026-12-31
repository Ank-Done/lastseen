// English and Spanish, written side by side where the words are used, so a sentence is never half translated.
export type Lang = 'en' | 'es';

const KEY = 'lastseen.lang';
let lang: Lang = pick();

function pick(): Lang {
  try {
    // A link may fix the language: index.html?lang=es
    const asked = typeof location !== 'undefined' ? new URLSearchParams(location.search).get('lang') : null;
    if (asked === 'en' || asked === 'es') return asked;
  } catch { /* no address to read */ }
  try {
    const saved = localStorage.getItem(KEY);
    if (saved === 'en' || saved === 'es') return saved;
  } catch { /* private mode */ }
  return typeof navigator !== 'undefined' && navigator.language?.toLowerCase().startsWith('es') ? 'es' : 'en';
}

export const getLang = (): Lang => lang;
export function setLang(l: Lang): void {
  lang = l;
  try { localStorage.setItem(KEY, l); } catch { /* private mode */ }
  if (typeof document !== 'undefined') document.documentElement.lang = l;
}

/** The sentence in the visitor's language. */
export const tr = (en: string, es: string): string => (lang === 'es' ? es : en);

/** A name that exists in both languages (rooms and furniture of the demo house). */
export interface Two { en: string; es: string }
export const two = (n: Two): string => n[lang];

export function ago(ms: number): string {
  const min = Math.round(ms / 60000);
  if (min < 2) return tr('just now', 'hace un momento');
  if (min < 60) return tr(`${min} minutes ago`, `hace ${min} minutos`);
  const hrs = Math.round(min / 60);
  if (hrs < 24) return hrs === 1 ? tr('1 hour ago', 'hace 1 hora') : tr(`${hrs} hours ago`, `hace ${hrs} horas`);
  const days = Math.round(hrs / 24);
  return days === 1 ? tr('yesterday', 'ayer') : tr(`${days} days ago`, `hace ${days} días`);
}

export function clock(at: number): string {
  return new Date(at).toLocaleString(lang === 'es' ? 'es-MX' : 'en-GB', { weekday: 'long', hour: '2-digit', minute: '2-digit' });
}

export function metres(m: number): string {
  if (m < 1) return `${Math.max(5, Math.round(m * 20) * 5)} cm`;
  return `${m.toFixed(m < 10 ? 1 : 0).replace('.', lang === 'es' ? ',' : '.')} m`;
}
