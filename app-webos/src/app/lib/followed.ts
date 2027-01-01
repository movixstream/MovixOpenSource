import type { QualitySort } from '../../../../src/utils/qualityRule';

/** Réglages de la télé qui suivent le compte, rangés dans le profil sous les clés du site. Fonctions pures, mêmes règles que `FollowedSettings.kt` (cas communs : `tests/fixtures/reglages.json`). */
export interface SubStyle {
  size: number;
  /** Un nom de [SUB_COLORS], ou la couleur `#rrggbb` choisie sur le site. */
  color: string;
  /** Opacité du fond, en %. */
  background: number;
  position: 'bottom' | 'raised';
  outline: boolean;
  font: string;
}
export const SUB_COLORS: { [id: string]: string } = { white: '#ffffff', yellow: '#ffe066', cyan: '#7de3f4', green: '#8be28b' };
export interface Followed {
  language?: 'fr' | 'en';
  autoplay?: boolean;
  /** Secondes avant l'écran de veille ; 0 : coupé. */
  saver?: number;
  subtitles?: SubStyle;
  quality?: QualitySort;
  /** « VO » n'existe pas sur le site : elle n'y est pas écrite. */
  version?: 'VF' | 'VOSTFR' | 'VO';
  partyName?: string;
}
type Values = { [key: string]: string };
type Json = any;

const SOURCES = 'settings_source_priority_prefs';
const SUBTITLES = 'subtitleStyle';
const KEYS: { [f in keyof Followed]-?: string[] } = {
  language: ['user_language'],
  autoplay: ['playerAutoNextEpisodePref'],
  saver: ['screensaver_enabled', 'screensaver_timeout'],
  subtitles: [SUBTITLES],
  quality: [SOURCES],
  version: [SOURCES],
  partyName: ['watchPartyNickname'],
};
const FIELDS = Object.keys(KEYS) as Array<keyof Followed>;
const ALL = FIELDS.reduce((all, f) => all.concat(KEYS[f]), [] as string[]);
export const isFollowed = (key: string) => ALL.indexOf(key) >= 0;

export const TV_DEFAULTS: Followed = { autoplay: true, saver: 300, subtitles: { size: 100, color: 'white', background: 45, position: 'bottom', outline: false, font: 'standard' }, quality: 'manual', version: 'VF' };
const SITE_DEFAULTS: Followed = { ...TV_DEFAULTS, saver: 0, subtitles: { ...TV_DEFAULTS.subtitles!, background: 40 } };
/** Sources quand le compte n'a rien : le site ignore l'objet si une liste manque, et complète celles qui sont vides. */
const NO_SOURCES = {
  version: 5,
  categories: {
    moviesTv: { qualitySort: 'manual', sourceOrder: [], hosterOrder: [], languageOrder: [], overrides: {}, pinnedSource: null, pinnedHoster: null, pinnedLanguage: null },
    anime: { languageOrder: [], hosterOrder: [], overrides: {}, pinnedLanguage: null, pinnedHoster: null },
  },
  customHosters: [],
  patternOverrides: {},
  updatedAt: 0,
};

const isObject = (x: Json) => !!x && typeof x === 'object' && !Array.isArray(x);
const object = (raw: string | undefined): Json => {
  try {
    const v = JSON.parse(raw!);
    return isObject(v) ? v : null;
  } catch (e) {
    return null;
  }
};
const number = (v: Json, fallback: number) => (typeof v === 'number' && isFinite(v) ? v : fallback);
const same = (a: Json, b: Json) => (isObject(a) && isObject(b) ? Object.keys(a).every((k) => a[k] === b[k]) : a === b);

/** Polices du site sans équivalent ici : la plus proche. */
const FONTS: { [site: string]: string } = { arial: 'system', verdana: 'system', trebuchet: 'system', tahoma: 'system', atkinson: 'atkinson', lexend: 'lexend', opendyslexic: 'opendyslexic', serif: 'serif', monospace: 'monospace' };
function readSubtitles(s: Json): SubStyle {
  const hex = /^#[0-9a-f]{6}$/i.test(s.color) ? s.color.toLowerCase() : '#ffffff';
  return {
    size: s.fontSizeMode === 'auto' ? 100 : Math.round((number(s.fontSizePx, 24) / 24) * 100),
    color: Object.keys(SUB_COLORS).filter((c) => SUB_COLORS[c] === hex)[0] || hex,
    background: s.backgroundEnabled === false ? 0 : Math.round(number(s.backgroundOpacity, 0.4) * 100),
    // À mi-chemin entre les deux hauteurs que la télé propose.
    position: number(s.bottomOffsetPx, 96) >= 158 ? 'raised' : 'bottom',
    outline: s.edgeStyle === 'outline',
    font: FONTS[s.fontFamily] || 'standard',
  };
}
/** Seuls les champs qui changent ce que la télé montre sont réécrits. */
function writeSubtitles(old: Json, next: SubStyle): Json {
  const now = old ? readSubtitles(old) : null;
  const changed = (f: keyof SubStyle) => !now || now[f] !== next[f];
  const s: Json = old ? { ...old } : { version: 3 };
  if (changed('size')) Object.assign(s, { fontSizeMode: 'manual', fontSizePx: Math.round((next.size * 24) / 100) });
  if (changed('color')) s.color = SUB_COLORS[next.color] || next.color;
  if (changed('background')) Object.assign(s, { backgroundEnabled: next.background > 0 }, next.background > 0 ? { backgroundOpacity: next.background / 100 } : {});
  if (changed('position')) s.bottomOffsetPx = next.position === 'raised' ? 220 : 96;
  if (changed('outline')) s.edgeStyle = next.outline ? 'outline' : 'none';
  if (changed('font')) s.fontFamily = next.font === 'system' ? 'arial' : next.font;
  return s;
}

/** Sources lisibles par l'appli ; `undefined` : format plus récent, à ne pas toucher ; `null` : rien. */
function sources(raw: string | undefined): Json {
  const s = object(raw);
  if (s && s.version > 5) return undefined;
  return s && s.version >= 1 && isObject(s.categories) && isObject(s.categories.moviesTv) && isObject(s.categories.anime) ? s : null;
}
const order = (movies: Json): Json[] => (Array.isArray(movies.languageOrder) ? movies.languageOrder : []);

/** Réglages que le compte connaît ; absent : la télé garde le sien. */
export function read(account: Values): Followed {
  const f: Followed = {};
  const lang = account.user_language;
  if (lang === 'fr' || lang === 'en') f.language = lang;
  const next = account.playerAutoNextEpisodePref;
  if (next === 'true' || next === 'false') f.autoplay = next === 'true';
  if (account.screensaver_enabled !== undefined) f.saver = account.screensaver_enabled === 'true' ? parseInt(account.screensaver_timeout, 10) || 60 : 0;
  const style = object(account[SUBTITLES]);
  if (style) f.subtitles = readSubtitles(style);
  const s = sources(account[SOURCES]);
  if (s) {
    const movies = s.categories.moviesTv;
    if (['manual', 'best', 'lowest'].indexOf(movies.qualitySort) >= 0) f.quality = movies.qualitySort;
    const first = order(movies).filter((l) => l && l.enabled === true && (l.id === 'vf' || l.id === 'vostfr'))[0];
    if (first) f.version = first.id === 'vf' ? 'VF' : 'VOSTFR';
  }
  if ((account.watchPartyNickname || '').trim()) f.partyName = account.watchPartyNickname;
  return f;
}

/** Clés du compte à réécrire pour y porter [change]. */
export function write(account: Values, change: Followed): Values {
  const out: Values = {};
  const now = read(account);
  const changed = (f: keyof Followed) => change[f] !== undefined && !same(change[f], now[f]);
  if (changed('language')) out.user_language = change.language!;
  if (changed('autoplay')) out.playerAutoNextEpisodePref = String(change.autoplay);
  if (changed('saver')) {
    out.screensaver_enabled = String(change.saver! > 0);
    if (change.saver) out.screensaver_timeout = String(change.saver);
  }
  if (changed('subtitles')) out[SUBTITLES] = JSON.stringify(writeSubtitles(object(account[SUBTITLES]), change.subtitles!));
  if (changed('partyName')) out.watchPartyNickname = change.partyName!;
  const old = sources(account[SOURCES]);
  const version = changed('version') && change.version !== 'VO';
  if (old !== undefined && (changed('quality') || version)) {
    const s = old || NO_SOURCES;
    const movies = { ...s.categories.moviesTv };
    if (changed('quality')) movies.qualitySort = change.quality;
    if (version) {
      const id = change.version!.toLowerCase();
      movies.languageOrder = [{ id, enabled: true }].concat(order(movies).filter((l) => l && l.id !== id));
      // Comme sur le site quand on reclasse la liste à la main.
      movies.pinnedLanguage = null;
    }
    out[SOURCES] = JSON.stringify({ ...s, categories: { ...s.categories, moviesTv: movies } });
  }
  return out;
}

/**
 * Première synchronisation d'un profil : un vrai choix du compte gagne ; s'il n'a rien, ou la valeur d'origine du site,
 * le vrai choix de la télé y est écrit. [pending] : clés déjà changées sur la télé.
 */
export function first(account: Values, tv: Followed, pending: string[]): Values {
  const now = read(account);
  const change: Json = {};
  for (const f of FIELDS)
    if (tv[f] !== undefined && !same(tv[f], TV_DEFAULTS[f]) && (now[f] === undefined || same(now[f], SITE_DEFAULTS[f])) && !KEYS[f].some((k) => pending.indexOf(k) >= 0)) change[f] = tv[f];
  return write(account, change);
}
