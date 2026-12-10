import { useSyncExternalStore } from 'react';
import { readLocalStorage, writeLocalStorage } from '@/utils/browserStorage';

/**
 * Thème Noël (Paramètres > Apparence, et boule de l'en-tête).
 *
 * Même règle que le thème Halloween : disponible seulement en décembre,
 * allumé tout seul à partir du 18 tant que la personne n'a rien choisi ; un
 * choix explicite (« 1 » ou « 0 ») l'emporte, mais seulement pendant décembre.
 *
 * La classe `christmas-theme` sur <html> ne change aucune couleur du site
 * (le rouge de Movix reste) : elle sert de porte à l'habillage
 * (utils/christmasThemeAssets.ts) et au décor plein écran, téléchargés
 * seulement si le thème est actif. `main.tsx` la pose avant le premier rendu,
 * puis `ChristmasAtmosphere` la tient à jour et la retire sur les lecteurs.
 *
 * Préfixe `settings_` : la préférence suit le compte via /api/sync.
 */
export const CHRISTMAS_THEME_STORAGE_KEY = 'settings_christmas_theme';
export const CHRISTMAS_THEME_CLASS = 'christmas-theme';
const CHRISTMAS_THEME_EVENT = 'movix:christmas-theme-changed';

/**
 * Aperçu hors saison : `localStorage.christmas_theme_preview = '1'` ouvre la
 * saison sur ce navigateur (boule de l'en-tête, réglage, rangée) et allume
 * le thème tant qu'on ne l'a pas éteint, pour le voir ou le retoucher en
 * dehors de décembre. Non synchronisé.
 */
const CHRISTMAS_PREVIEW_STORAGE_KEY = 'christmas_theme_preview';
const isChristmasPreview = (): boolean => readLocalStorage(CHRISTMAS_PREVIEW_STORAGE_KEY) === '1';

/** Décembre, en heure locale : boule de l'en-tête et rangée « Spécial Noël ». */
export const isChristmasSeason = (date = new Date()): boolean =>
  date.getMonth() === 11 || isChristmasPreview();

/** Du 18 au 31 décembre, en heure locale : le thème s'allume tout seul. */
export const isChristmasWeek = (date = new Date()): boolean =>
  date.getMonth() === 11 && date.getDate() >= 18;

/**
 * Le 24 et le 25 décembre, en heure locale : bandeau « Joyeux Noël » de
 * l'en-tête. L'aperçu hors saison le montre aussi, pour pouvoir le voir.
 */
export const isChristmasDay = (date = new Date()): boolean =>
  (date.getMonth() === 11 && (date.getDate() === 24 || date.getDate() === 25)) || isChristmasPreview();

// Stockage bloqué : le choix reste actif jusqu'au rechargement.
let memoryValue: boolean | null = null;

export const readChristmasTheme = (): boolean => {
  // Hors décembre, le thème est éteint pour tout le monde : un « 1 » gardé
  // depuis décembre (et suivi par /api/sync) ne le rallume pas. Le choix
  // reste stocké et revient l'année suivante.
  if (!isChristmasSeason()) return false;
  const stored = readLocalStorage(CHRISTMAS_THEME_STORAGE_KEY);
  if (stored !== null) return stored === '1';
  return memoryValue ?? (isChristmasWeek() || isChristmasPreview());
};

export const setChristmasTheme = (enabled: boolean): void => {
  memoryValue = enabled;
  writeLocalStorage(CHRISTMAS_THEME_STORAGE_KEY, enabled ? '1' : '0');
  window.dispatchEvent(new Event(CHRISTMAS_THEME_EVENT));
};

const subscribe = (sync: () => void) => {
  window.addEventListener('storage', sync);
  window.addEventListener('sync_storage_updated', sync);
  window.addEventListener(CHRISTMAS_THEME_EVENT, sync);
  return () => {
    window.removeEventListener('storage', sync);
    window.removeEventListener('sync_storage_updated', sync);
    window.removeEventListener(CHRISTMAS_THEME_EVENT, sync);
  };
};

export const useChristmasTheme = () => useSyncExternalStore(subscribe, readChristmasTheme, () => false);
