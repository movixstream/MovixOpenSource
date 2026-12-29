// Série vue = tous ses épisodes diffusés vus : lecture des épisodes chez TMDB
// et écriture des marques. Les règles sont dans watchMarks (module pur). Pour
// un compte, le serveur les applique aussi ; ici, l'écran suit tout de suite
// et un invité a les mêmes.

import { airedEpisodes, applyValues, settleSeries, type AiredEpisode, type MarkedTitle } from './watchMarks';
import { fetchTmdb } from './storage';

/** Épisodes déjà diffusés d'une série ; null si TMDB ne les donne pas tous. */
export async function fetchAiredEpisodes(showId: number): Promise<AiredEpisode[] | null> {
  const show = await fetchTmdb<{ status?: string; seasons?: Array<{ season_number: number; episode_count?: number }> }>(`/tv/${showId}`);
  if (!Array.isArray(show?.seasons)) return null;
  const numbers = show.seasons.filter((season) => season.season_number > 0 && season.episode_count !== 0).map((season) => season.season_number);
  const seasons = await Promise.all(numbers.map((number) => fetchTmdb(`/tv/${showId}/season/${number}`)));
  if (seasons.some((season) => season === null)) return null;
  return airedEpisodes(seasons, show.status === 'Ended' || show.status === 'Canceled', new Date().toISOString());
}

/** Remet d'accord une série et ses épisodes dans le stockage. @returns vrai si une marque a changé */
export async function settleStoredSeries(item: MarkedTitle): Promise<boolean> {
  const aired = await fetchAiredEpisodes(item.id);
  // Lu après l'attente : la série a pu être décochée entre-temps.
  const writes = aired ? settleSeries((key) => localStorage.getItem(key), item, aired, new Date().toISOString()) : {};
  try {
    applyValues(localStorage, writes);
  } catch {
    return false;
  }
  return Object.keys(writes).length > 0;
}
