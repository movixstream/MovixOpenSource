// Épisode suivant d'une série : même règle que le serveur (`nextPointer` et
// `returningEpisode`, API/Mainapi/utils/historyRules.js) et que les télés. Le
// serveur est en CommonJS, que Vite ne sait pas reprendre hors de node_modules :
// les deux jouent donc les mêmes cas (tests/fixtures/vu.json, « next »).
export interface EpisodePointer {
  season: number;
  episode: number;
}

/** L'épisode suivant de la saison, sinon le premier de la prochaine saison qui a des épisodes. */
export function followingEpisode(seasons: Array<{ season: number; episodes: number }>, at: EpisodePointer): EpisodePointer | null {
  const current = seasons.find((entry) => entry.season === at.season);
  if (current && at.episode < current.episodes) return { season: at.season, episode: at.episode + 1 };
  const later = seasons.filter((entry) => entry.season > at.season && entry.episodes > 0).map((entry) => entry.season);
  return later.length ? { season: Math.min(...later), episode: 1 } : null;
}

/** Rien n'est proposé après le dernier épisode diffusé. */
export const isAired = (at: EpisodePointer, lastAired: EpisodePointer): boolean =>
  at.season < lastAired.season || (at.season === lastAired.season && at.episode <= lastAired.episode);
