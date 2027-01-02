interface Entry { id: number; [key: string]: unknown }

/**
 * `continueWatching` avec ce titre en tête. `null` si la valeur est illisible :
 * on ne réécrit pas par-dessus. Pas de limite de taille : couper la liste
 * retirerait d'autres titres de « Reprendre », et les masquerait côté serveur.
 */
export function withTitleFirst(
  raw: string | null,
  id: number,
  episode?: { season: number; episode: number },
  now = new Date(),
): string | null {
  if (!Number.isFinite(id) || (episode && !(Number.isFinite(episode.season) && Number.isFinite(episode.episode)))) return null;
  let store: { movies?: unknown; tv?: unknown };
  try { store = JSON.parse(raw ?? '{}'); } catch { return null; }
  if (!store || typeof store !== 'object' || Array.isArray(store)) return null;
  const { movies = [], tv = [] } = store;
  if (!Array.isArray(movies) || !Array.isArray(tv)) return null;
  // Ancien format : un film n'est parfois que son numéro.
  const idOf = (item: unknown) => (typeof item === 'number' ? item : (item as Entry | null)?.id);
  const others = (list: unknown[]) => list.filter((item) => idOf(item) !== id);
  const lastAccessed = now.toISOString();
  return JSON.stringify(episode
    ? { ...store, movies, tv: [{ ...(tv.find((item) => idOf(item) === id) as Entry), id, currentEpisode: episode, lastAccessed }, ...others(tv)] }
    : { ...store, tv, movies: [{ id, lastAccessed }, ...others(movies)] });
}
