import { readLocalStorage, removeLocalStorage, writeLocalStorage } from './browserStorage';

const MAX_RECENT = 8;

/** Une liste par profil, gardée sur l'appareil : la clé n'est pas envoyée au compte. */
const storageKey = () => {
  const profile = readLocalStorage('selected_profile_id');
  return profile ? `recent_searches_${profile}` : 'recent_searches';
};

export function readRecentSearches(): string[] {
  try {
    const stored: unknown = JSON.parse(readLocalStorage(storageKey()) || '[]');
    return Array.isArray(stored) ? stored.filter((text): text is string => typeof text === 'string').slice(0, MAX_RECENT) : [];
  } catch {
    return [];
  }
}

const same = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: 'base' }) === 0;

/** Appelé quand un résultat est ouvert : une recherche qui n'a servi à rien n'est pas gardée. */
export function rememberSearch(query: string): void {
  const text = query.trim().replace(/\s+/g, ' ');
  if (!text) return;
  const others = readRecentSearches().filter((other) => !same(other, text));
  writeLocalStorage(storageKey(), JSON.stringify([text, ...others].slice(0, MAX_RECENT)));
}

export const clearRecentSearches = () => removeLocalStorage(storageKey());
