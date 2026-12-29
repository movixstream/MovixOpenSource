import strings from 'virtual:strings';
import { prefs } from './store';

/** Textes propres à cette version ; les autres viennent de l'appli Android TV. */
const OWN: { [lang: string]: { [k: string]: string } } = {
  fr: {
    settings_language: 'Langue',
    service_title: 'Movix ne démarre pas', service_body: 'Le service de l’appli ne répond pas. Réessaie, ou éteins puis rallume la télé.',
    lang_auto: 'Langue de la télé',
    source_gone: 'vidéo introuvable',
  },
  en: {
    settings_language: 'Language',
    service_title: 'Movix can’t start', service_body: 'The app’s service isn’t responding. Try again, or turn the TV off and on.',
    lang_auto: 'TV language',
    source_gone: 'video not found',
  },
};

export const uiLang = (): 'fr' | 'en' => prefs().lang || (/^fr/i.test(navigator.language || 'fr') ? 'fr' : 'en');
export const tmdbLang = () => (uiLang() === 'fr' ? 'fr-FR' : 'en-US');

/** Texte [key], avec ses `%d`, `%s`, `%1$d`, `%2$02d` remplacés. */
export function t(key: string, ...args: Array<string | number>): string {
  const l = uiLang();
  const raw = OWN[l][key] || strings[l][key] || strings.fr[key] || key;
  if (!args.length) return raw;
  let n = 0;
  return raw.replace(/%(?:(\d)\$)?(0\d)?([ds%])/g, (_m, pos, pad, kind) => {
    if (kind === '%') return '%';
    const v = String(args[pos ? Number(pos) - 1 : n++]);
    return pad ? v.padStart(Number(pad), '0') : v;
  });
}
const LANGUAGES: { [ui: string]: { [code: string]: string } } = {
  fr: { fr: 'Français', en: 'Anglais', es: 'Espagnol', de: 'Allemand', it: 'Italien', pt: 'Portugais', nl: 'Néerlandais', ar: 'Arabe', tr: 'Turc', pl: 'Polonais', ru: 'Russe', ja: 'Japonais', ko: 'Coréen', zh: 'Chinois', hi: 'Hindi', ro: 'Roumain', sv: 'Suédois', el: 'Grec' },
  en: { fr: 'French', en: 'English', es: 'Spanish', de: 'German', it: 'Italian', pt: 'Portuguese', nl: 'Dutch', ar: 'Arabic', tr: 'Turkish', pl: 'Polish', ru: 'Russian', ja: 'Japanese', ko: 'Korean', zh: 'Chinese', hi: 'Hindi', ro: 'Romanian', sv: 'Swedish', el: 'Greek' },
};
/** Langues proposées pour traduire des sous-titres. */
export const LANGUAGE_CODES = Object.keys(LANGUAGES.fr);
export const langName = (code: string) => LANGUAGES[uiLang()][code] || code.toUpperCase();

export function duration(minutes: number): string {
  return minutes < 60 ? t('duration_min', minutes) : t('duration_hm', Math.floor(minutes / 60), minutes % 60);
}
export function clock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const two = (n: number) => String(n).padStart(2, '0');
  return h ? `${h}:${two(m)}:${two(s % 60)}` : `${m}:${two(s % 60)}`;
}
