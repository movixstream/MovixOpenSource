// Règles d'une saga communes au site et à l'appli LG ; Android TV suit les mêmes cas (`tests/fixtures/explorer.json`).

// Suffixe que TMDB ajoute au nom : « Harry Potter - Saga », « Alien – Saga »,
// « Harry Potter Collection », « Star Wars - Collection ».
const SAGA_NAME_SUFFIX = /\s*(?:[-–—:]\s*(?:saga|collection)|\s+collection)\s*$/i;

/**
 * Nom à afficher, sans le suffixe TMDB. Le nom complet reste celui du `alt`,
 * de la recherche et des listes enregistrées.
 */
export function stripSagaSuffix(name: string): string {
  const stripped = name.replace(SAGA_NAME_SUFFIX, '').trim();
  return stripped || name;
}

/** « 2001 – 2011 », « 2001 » pour une seule année, null sans date connue. */
export function getSagaYears(parts: ReadonlyArray<{ release_date?: string | null }>): string | null {
  const years = parts
    .map((part) => Number.parseInt((part.release_date || '').slice(0, 4), 10))
    .filter((year) => Number.isFinite(year) && year > 0);
  if (years.length === 0) return null;
  const first = Math.min(...years);
  const last = Math.max(...years);
  return first === last ? String(first) : `${first} – ${last}`;
}

/** Note moyenne ; un film sans note (pas encore sorti) ne la tire pas vers le bas. */
export function getSagaRating(parts: ReadonlyArray<{ vote_average?: number }>): number | null {
  const rated = parts.map((part) => part.vote_average || 0).filter((note) => note > 0);
  return rated.length ? rated.reduce((sum, note) => sum + note, 0) / rated.length : null;
}

/** Films d'une saga dans l'ordre de sortie ; sans date, à la fin. */
export function sagaOrder<T extends { release_date?: string | null }>(parts: readonly T[]): T[] {
  const at = (part: T) => part.release_date || '9999';
  return [...parts].sort((a, b) => (at(a) < at(b) ? -1 : at(a) > at(b) ? 1 : 0));
}

/** Sagas toujours proposées, dans cet ordre. Même liste sur Android TV (`ExploreRepository.kt`) et Apple TV (`Sagas.swift`). */
export const SAGA_IDS: readonly number[] = [
  10, 1241, 531241, 748, 2344, 8091, 9485, 86311, 131295, 131296, 131292, 119, 121938, 1570, 528, 328, 295,
  87359, 2150, 645, 230, 1575, 84, 2806, 10194, 86066, 8354, 33514, 131635, 404609, 556, 263, 448150, 173710,
];
