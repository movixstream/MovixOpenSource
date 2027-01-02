import { useEffect, useState } from 'preact/hooks';
import type { MaxQuality, QualitySort } from '../../../../src/utils/qualityRule';
import * as followed from './followed';
import { SUB_COLORS, SubStyle } from './followed';

export { SUB_COLORS };
export type { SubStyle };

/** Clés enregistrées sur la télé. Mêmes noms que ceux du site pour ce qui se synchronise. */
type Values = { [key: string]: string };
const PREFIX = 'mx:';
const values: Values = {};
const listeners = new Set<() => void>();

for (let i = 0; i < localStorage.length; i++) {
  const k = localStorage.key(i)!;
  if (k.startsWith(PREFIX)) values[k.slice(PREFIX.length)] = localStorage.getItem(k)!;
}

/** Prévenu de chaque écriture faite sur la télé, avec la valeur d'avant (la synchro s'y branche). */
export const onWrite: { call: (key: string, before: string | null) => void } = { call: () => {} };

export function all(): Values {
  return values;
}
export function get(key: string): string | null {
  return key in values ? values[key] : null;
}
export function set(key: string, value: string | null, fromSync = false): void {
  const before = get(key);
  if (before === value) return;
  if (value === null) {
    delete values[key];
    localStorage.removeItem(PREFIX + key);
  } else {
    values[key] = value;
    try {
      localStorage.setItem(PREFIX + key, value);
    } catch (e) {
      console.warn('mémoire pleine', key);
    }
  }
  if (!fromSync) onWrite.call(key, before);
  changed();
}
export function json<T>(key: string, fallback: T): T {
  try {
    const v = JSON.parse(values[key]);
    return v === null || v === undefined ? fallback : v;
  } catch (e) {
    return fallback;
  }
}
export const setJson = (key: string, value: any) => set(key, JSON.stringify(value));

export function changed(): void {
  listeners.forEach((l) => l());
}
/** Redessine le composant à chaque changement. */
export function useStore(): void {
  const [, tick] = useState(0);
  useEffect(() => {
    const l = () => tick((n) => n + 1);
    listeners.add(l);
    return () => {
      listeners.delete(l);
    };
  }, []);
}

/** Couleurs d'accent, comme `AccentColor`. */
export const ACCENTS: { [id: string]: string } = { red: '#dc2626', blue: '#2563eb', green: '#16a34a', purple: '#9333ea', orange: '#ea580c', pink: '#db2777', yellow: '#eab308' };
export const SUB_STYLE = followed.TV_DEFAULTS.subtitles!;
export const subColor = (c: string) => SUB_COLORS[c] || (c[0] === '#' ? c : '#ffffff');
export const SUB_FONTS: { [id: string]: string } = {
  standard: 'Instrument', atkinson: 'Atkinson', lexend: 'Lexend', opendyslexic: 'OpenDyslexic', system: 'sans-serif', serif: 'serif', monospace: 'monospace',
};
/** Réglages de la télé (mêmes valeurs d'origine que `UiPrefs.kt`). */
export interface Prefs {
  lang: 'fr' | 'en' | '';
  accent: string;
  autoplay: boolean;
  banner: boolean;
  /** Minutes avant l'écran de veille ; 0 : coupé. */
  saver: number;
  /** « Qui regarde ? » au lancement. */
  prompt: boolean;
  railHidden: string[];
  rowOrder: string[];
  rowHidden: string[];
  sub: SubStyle;
  kids: number;
  /** Qualité maximale, propre à la télé ; 0 : sans limite. */
  maxQuality: MaxQuality;
  tmdbKey: string;
}
const DEFAULTS: Prefs = { lang: '', accent: 'red', autoplay: true, banner: true, saver: 5, prompt: true, railHidden: [], rowOrder: [], rowHidden: [], sub: SUB_STYLE, kids: 0, maxQuality: 0, tmdbKey: '' };
/** Profil relié ; vide sans compte. */
const owner = () => {
  const a = json<any>('tv_account', null);
  return a ? `${a.userType}/${a.userId}/${a.profileId}` : '';
};
/** Profils dont la première synchronisation des réglages est faite : ce que le compte n'a pas y vaut l'origine, plus le choix fait sur la télé avant. */
const SETTLED = 'tv_followed';
const settled = () => json<string[]>(SETTLED, []).indexOf(owner()) >= 0;
/** Choix gardés sur la télé ; langue « tv » : cet appareil ne suit pas la langue du compte. */
const device = () => json<any>('tv_prefs', {});
export function prefs(): Prefs {
  const mine = device();
  const p: Prefs = { ...DEFAULTS, ...mine };
  if (settled()) Object.assign(p, { lang: DEFAULTS.lang, autoplay: DEFAULTS.autoplay, saver: DEFAULTS.saver, sub: DEFAULTS.sub });
  const f = owner() ? followed.read(values) : {};
  if (f.language) p.lang = f.language;
  if (f.autoplay !== undefined) p.autoplay = f.autoplay;
  if (f.saver !== undefined) p.saver = f.saver / 60;
  if (f.subtitles) p.sub = f.subtitles;
  if (mine.lang === 'tv') p.lang = '';
  return p;
}
/** Avec un compte, les réglages qui le suivent y sont écrits ; les autres restent sur la télé. */
export function setPrefs(p: Partial<Prefs>): void {
  const mine: any = { ...p };
  if (p.lang === '') mine.lang = 'tv';
  if (owner()) {
    follow({ language: p.lang || undefined, autoplay: p.autoplay, saver: p.saver === undefined ? undefined : p.saver * 60, subtitles: p.sub });
    ['autoplay', 'saver', 'sub'].forEach((k) => delete mine[k]);
    if (p.lang) mine.lang = '';
  }
  if (Object.keys(mine).length) setJson('tv_prefs', { ...device(), ...mine });
}
function follow(change: followed.Followed): void {
  const keys = followed.write(values, change);
  Object.keys(keys).forEach((k) => set(k, keys[k]));
}
/** Première synchronisation du profil : le vrai choix du compte gagne, sinon celui de la télé y est envoyé. [pending] : clés déjà changées ici. */
export function settle(pending: string[]): void {
  if (settled()) return;
  const mine = device();
  const { quality, version } = ownPlayback();
  const tv = { language: mine.lang === 'fr' || mine.lang === 'en' ? mine.lang : undefined, autoplay: mine.autoplay, saver: mine.saver === undefined ? undefined : mine.saver * 60, subtitles: mine.sub && { ...SUB_STYLE, ...mine.sub }, quality, version, partyName: get(PARTY_NAME) || undefined };
  const keys = followed.first(values, tv, pending);
  setJson(SETTLED, json<string[]>(SETTLED, []).concat(owner()));
  Object.keys(keys).forEach((k) => set(k, keys[k]));
}
/** Compte quitté par [leave] : ses derniers réglages restent sur la télé, sauf le nom de salon : il partirait dans le compte suivant. */
export function keepSettings(leave: () => void): void {
  const { lang, autoplay, saver, sub } = prefs();
  const { quality, version } = playback();
  // Un choix fait sur la télé entre-temps vaudra comme le premier, si le même profil revient.
  const { quality: _q, version: _v, ...mine } = json<any>(scoped('tv_playback'), {});
  if (Object.keys(mine).length) setJson(scoped('tv_playback'), mine);
  setJson(SETTLED, json<string[]>(SETTLED, []).filter((o) => o !== owner()));
  leave();
  setPrefs({ autoplay, saver, sub, ...(lang ? { lang } : {}) });
  setPlayback({ quality, version });
}
const PARTY_NAME = 'tv_party_name';
/** Dernier nom choisi dans un salon ; vide : celui du profil. */
export const partyName = (): string => (owner() && followed.read(values).partyName) || (settled() ? '' : get(PARTY_NAME) || '');
export const setPartyName = (name: string) => (owner() ? follow({ partyName: name }) : set(PARTY_NAME, name));

/** Préférences de lecture, propres au profil relié. */
export interface Playback {
  audio: string;
  version: 'VF' | 'VOSTFR' | 'VO';
  /** Choix de la source au lancement, mêmes valeurs que le site. */
  quality: QualitySort;
  /** Par version : `off` ou une langue ; absente : choix automatique. */
  subtitles: { [version: string]: string };
  remember: boolean;
}
export const PLAYBACK: Playback = { audio: 'fr', version: 'VF', quality: 'manual', subtitles: {}, remember: true };
/** Clé propre au profil relié ; sans compte, celle de la télé. */
const scoped = (key: string) => {
  const a = json<any>('tv_account', null);
  return a ? `${key}_${a.userId}_${a.profileId}` : key;
};
/** Sans ce que dit le compte. */
const ownPlayback = (): Playback => ({ ...PLAYBACK, ...json<Partial<Playback>>('tv_playback', {}), ...json<Partial<Playback>>(scoped('tv_playback'), {}) });
export function playback(): Playback {
  const p = ownPlayback();
  const f = owner() ? followed.read(values) : {};
  // « VO » n'existe pas sur le site : choisie ici, elle reste.
  return { ...p, quality: f.quality || p.quality, version: p.version === 'VO' ? 'VO' : f.version || p.version };
}
export function setPlayback(p: Partial<Playback>): void {
  const now = playback();
  setJson(scoped('tv_playback'), { ...now, ...p });
  if (owner()) follow({ quality: p.quality === now.quality ? undefined : p.quality, version: p.version === now.version ? undefined : p.version });
}

/** Recherches récentes, la dernière d'abord ; un profil ne voit pas celles des autres. */
export const recent = () => json<string[]>(scoped('tv_searches'), []);
export const setRecent = (list: string[]) => set(scoped('tv_searches'), list.length ? JSON.stringify(list) : null);

export function deviceId(): string {
  let id = get('tv_device');
  if (!id) {
    const b = crypto.getRandomValues(new Uint8Array(16));
    b[6] = (b[6] & 15) | 64;
    b[8] = (b[8] & 63) | 128;
    const h = Array.from(b).map((x) => (x + 256).toString(16).slice(1)).join('');
    id = `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
    set('tv_device', id);
  }
  return id;
}
