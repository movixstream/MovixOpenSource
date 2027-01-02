import { useEffect, useState } from 'preact/hooks';
import type { MaxQuality, QualitySort } from '../../../../src/utils/qualityRule';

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
export interface SubStyle {
  size: number;
  color: string;
  /** Opacité du fond, en %. */
  background: number;
  position: 'bottom' | 'raised';
  outline: boolean;
  font: string;
}
export const SUB_STYLE: SubStyle = { size: 100, color: 'white', background: 45, position: 'bottom', outline: false, font: 'standard' };
export const SUB_COLORS: { [id: string]: string } = { white: '#ffffff', yellow: '#ffe066', cyan: '#7de3f4', green: '#8be28b' };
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
export const prefs = (): Prefs => ({ ...DEFAULTS, ...json<Partial<Prefs>>('tv_prefs', {}) });
export const setPrefs = (p: Partial<Prefs>) => setJson('tv_prefs', { ...prefs(), ...p });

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
export const playback = (): Playback => ({ ...PLAYBACK, ...json<Partial<Playback>>('tv_playback', {}), ...json<Partial<Playback>>(scoped('tv_playback'), {}) });
export const setPlayback = (p: Partial<Playback>) => setJson(scoped('tv_playback'), { ...playback(), ...p });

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
