/** Dernière liste ouverte dans le direct, sur cet appareil. */
export const LIVE_TV_LAST_CATALOG_KEY = 'movix_live_tv_last_catalog';

/** Favoris sans la chaîne retirée : une chaîne peut avoir plusieurs serveurs, tous partent. */
export const withoutFavorites = <T extends { key: string }>(favorites: readonly T[], removed: readonly string[]): T[] =>
  favorites.filter((favorite) => !removed.includes(favorite.key));

/** Liste montrée à l'ouverture : la dernière regardée, sinon la première gratuite, sinon la première. */
export function startCatalog<T extends { id: string }>(
  catalogs: readonly T[],
  last: string | null,
  isAccessible: (id: string) => boolean,
  isFree: (id: string) => boolean,
): T | undefined {
  return catalogs.find((catalog) => catalog.id === last && isAccessible(catalog.id))
    ?? catalogs.find((catalog) => isFree(catalog.id))
    ?? catalogs[0];
}

/** Genres présents, le plus fourni d'abord, comme sur les télés. */
export function genresByCount(genres: ReadonlyArray<string | null | undefined>): string[] {
  const count = new Map<string, number>();
  for (const genre of genres) if (genre) count.set(genre, (count.get(genre) ?? 0) + 1);
  return [...count.keys()].sort((a, b) => count.get(b)! - count.get(a)! || (a < b ? -1 : 1));
}

/** Onglet des favoris de toutes les listes ; vaut comme source et comme liste. */
export const LIVE_TV_FAVORITES_TAB = 'favorites';

/** Chaîne suivante (1) ou précédente (-1), en boucle comme sur les télés. */
export function channelNear<T extends { id: string }>(channels: readonly T[], id: string, step: 1 | -1): T | undefined {
  if (channels.length < 2) return undefined;
  const at = channels.findIndex((channel) => channel.id === id);
  return channels[(Math.max(at, step === 1 ? -1 : 0) + step + channels.length) % channels.length];
}

/** Favoris, le dernier ajouté d'abord ; `fallback` : ce qu'on montre d'une chaîne disparue des listes. */
export function favoritesFirstRecent<F extends { key: string }, C extends { id: string }>(
  favorites: readonly F[],
  all: readonly C[],
  keysOf: (channel: C) => string[],
  fallback: (favorite: F) => C | null,
): C[] {
  const byKey = new Map(all.flatMap((channel) => keysOf(channel).map((key): [string, C] => [key, channel])));
  const found = new Map<string, C>();
  for (const favorite of [...favorites].reverse()) {
    const channel = byKey.get(favorite.key) ?? fallback(favorite);
    if (channel && !found.has(channel.id)) found.set(channel.id, channel);
  }
  return [...found.values()];
}
