import strings from 'virtual:strings';
import { formatDay, upcomingDay } from '../../../../src/utils/episodeDates';
import { formatDuration } from '../../../../src/utils/duration';
import { localDay } from '../../../../src/utils/tvSeasons';
import { prefs } from './store';

/** Textes propres à cette version ; les autres viennent de l'appli Android TV. */
const OWN: { [lang: string]: { [k: string]: string } } = {
  fr: {
    service_title: 'Movix ne démarre pas', service_body: 'Le service de l’appli ne répond pas. Réessaie, ou éteins puis rallume la télé.',
    source_gone: 'vidéo introuvable',
  },
  en: {
    service_title: 'Movix can’t start', service_body: 'The app’s service isn’t responding. Try again, or turn the TV off and on.',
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
/** Pourquoi une page ne se charge pas ; [movix] : elle vient du serveur de Movix, pas de TMDB. */
export const failure = (movix = false): string => t(navigator.onLine === false ? 'error_offline' : movix ? 'error_server' : 'error_body');
const LANGUAGES: { [ui: string]: { [code: string]: string } } = {
  fr: { fr: 'Français', en: 'Anglais', es: 'Espagnol', de: 'Allemand', it: 'Italien', pt: 'Portugais', nl: 'Néerlandais', ar: 'Arabe', tr: 'Turc', pl: 'Polonais', ru: 'Russe', ja: 'Japonais', ko: 'Coréen', zh: 'Chinois', hi: 'Hindi', ro: 'Roumain', sv: 'Suédois', el: 'Grec' },
  en: { fr: 'French', en: 'English', es: 'Spanish', de: 'German', it: 'Italian', pt: 'Portuguese', nl: 'Dutch', ar: 'Arabic', tr: 'Turkish', pl: 'Polish', ru: 'Russian', ja: 'Japanese', ko: 'Korean', zh: 'Chinese', hi: 'Hindi', ro: 'Romanian', sv: 'Swedish', el: 'Greek' },
};
/** Langues proposées pour traduire des sous-titres. */
export const LANGUAGE_CODES = Object.keys(LANGUAGES.fr);
export const langName = (code: string) => LANGUAGES[uiLang()][code] || code.toUpperCase();

/** Nom d'une saison ; « À venir » tant que son premier épisode n'est pas sorti. */
export const seasonName = (number: number, upcoming: boolean): string => upcoming ? t('season_upcoming', t('season_n', number)) : t('season_n', number);
/** « Diffusion prévue le 13 janv. 2027 » ; vide pour un épisode sorti ou sans date. */
export function scheduled(airDate?: string): string {
  const day = upcomingDay(airDate, localDay());
  return day ? t('scheduled_date', formatDay(day, tmdbLang())) : '';
}

/** « À venir · aujourd’hui à 21:00 » ; vide si l'instant est passé. */
export function airing(instant: number, now = Date.now()): string {
  if (instant <= now) return '';
  const day = localDay(instant);
  const time = new Intl.DateTimeFormat(tmdbLang(), { hour: '2-digit', minute: '2-digit' }).format(instant);
  if (day === localDay(now)) return t('airing_today', time);
  const tomorrow = new Date(now);
  tomorrow.setDate(tomorrow.getDate() + 1);
  return day === localDay(tomorrow.getTime()) ? t('airing_tomorrow', time) : t('airing_at', formatDay(day, tmdbLang()), time);
}

/** Jour d'un film pas encore sorti, « 13 janv. 2027 » ; vide pour un film sorti ou sans date. */
const later = (date?: string): string => {
  const day = upcomingDay(date, localDay());
  return day ? formatDay(day, tmdbLang()) : '';
};
/** « Sortie prévue le 13 janv. 2027 ». */
export const releasing = (date?: string): string => (later(date) ? t('release_date', later(date)) : '');
/** « Pas sorti · 13 janv. 2027 ». */
export const unreleased = (date?: string): string => (later(date) ? t('not_released', later(date)) : '');

export const duration = (minutes: number): string => formatDuration(minutes, uiLang());
/** « 3 saisons » d'une série, « 2 h 45 » d'un film ; vide si la fiche ne le dit pas. */
export function lengthText(type: string, seasons: number, minutes: number): string {
  if (type === 'tv') return seasons === 1 ? t('season_one') : seasons ? t('seasons_count', seasons) : '';
  return minutes > 0 ? duration(minutes) : '';
}
/** « 19 épisodes » ; vide si aucun n'est sorti. */
export const episodesText = (count: number) => (count === 1 ? t('episode_one') : count ? t('episodes_count', count) : '');
/** Une virgule en français, un point en anglais. */
export const comma = (n: number | string) => (uiLang() === 'fr' ? String(n).replace('.', ',') : String(n));
/** « ★ 8,3 ». */
export const stars = (rating: number) => `★ ${comma(rating.toFixed(1))}`;
const STATUS: { [status: string]: string } = { 'Returning Series': 'show_ongoing', Ended: 'show_ended', Canceled: 'show_canceled', 'In Production': 'show_in_production', Planned: 'show_planned', Pilot: 'show_pilot' };
/** Statut TMDB d'une série, avec les mots du site ; un statut inconnu reste tel quel. */
export const showStatus = (status: string) => (STATUS[status] ? t(STATUS[status]) : status);
/** Texte [key], ou [name] si l'appli ne le traduit pas. */
export const known = (key: string, name: string) => (t(key) === key ? name : t(key));
/** Trois genres au plus d'un film, deux d'une série, comme le site : « Drame, Policier ». */
export const genresText = (type: string, names: string[]) => names.slice(0, type === 'tv' ? 2 : 3).join(', ');
export function clock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const two = (n: number) => String(n).padStart(2, '0');
  return h ? `${h}:${two(m)}:${two(s % 60)}` : `${m}:${two(s % 60)}`;
}
