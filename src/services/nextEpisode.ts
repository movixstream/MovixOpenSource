import { fetchTmdb } from '../components/profile/storage';
import { followingEpisode, isAired } from '../utils/nextEpisode';
import { resolveEpisodeAiring } from '../utils/tvAiring';
import { getTvmazeSeasonsOverride } from './tvmazeEpisodeList';

interface EpisodeDetails {
  season_number: number;
  episode_number: number;
  name: string;
  overview: string;
  air_date?: string;
  vote_average: number;
  still_path?: string | null;
}

/** L'épisode suivant, saison suivante comprise, et s'il est déjà diffusé : seul un épisode diffusé se propose ou se lance. */
export const findNextEpisode = async (showId: string, season: number, episode: number) => {
  const listed = await getTvmazeSeasonsOverride(showId);
  if (listed) {
    // Autre découpage que TMDB (une partie peut aller de 11 à 21) : seules ses propres dates valent.
    const later = Object.keys(listed).map(Number).filter((n) => n > season && listed[n].length > 0);
    const details = listed[season]?.find((item) => item.episode_number === episode + 1)
      ?? (later.length ? listed[Math.min(...later)][0] : null);
    return details && {
      season: details.season_number, episode: details.episode_number, details,
      aired: resolveEpisodeAiring(details, null).kind === 'aired',
    };
  }
  const show = await fetchTmdb<{
    seasons?: Array<{ season_number: number; episode_count: number }>;
    last_episode_to_air?: { season_number: number; episode_number: number } | null;
  }>(`/tv/${showId}`);
  const target = show?.seasons
    ? followingEpisode(show.seasons.map((s) => ({ season: s.season_number, episodes: s.episode_count })), { season, episode })
    : { season, episode: episode + 1 };
  const details = target && await fetchTmdb<EpisodeDetails>(`/tv/${showId}/season/${target.season}/episode/${target.episode}`);
  if (!target || !details) return null;
  const last = show?.last_episode_to_air;
  return {
    ...target, details,
    aired: last
      ? isAired(target, { season: last.season_number, episode: last.episode_number })
      : resolveEpisodeAiring(details, null).kind === 'aired',
  };
};
