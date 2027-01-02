// Série vue = tous ses épisodes diffusés vus : lecture des épisodes chez TMDB
// et écriture des marques. Les règles sont dans watchMarks (module pur). Pour
// un compte, le serveur les applique aussi ; ici, l'écran suit tout de suite
// et un invité a les mêmes.

import { applyValues, readAiredEpisodes, settleSeries, type AiredEpisode, type MarkedTitle } from './watchMarks';
import { fetchTmdb } from './storage';

/** Épisodes déjà diffusés d'une série ; null si TMDB ne les donne pas tous. */
export const fetchAiredEpisodes = (showId: number): Promise<AiredEpisode[] | null> => readAiredEpisodes(showId, fetchTmdb);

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
