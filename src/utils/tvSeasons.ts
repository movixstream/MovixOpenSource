// Saisons montrées et comptées. Module commun au site et à l'appli LG
// (`app-webos`) : sans import ni DOM. Android TV a la même règle dans
// `Seasons.kt`. Cas communs : `tests/fixtures/saisons.json`.
// Le nombre d'épisodes sortis n'est affiché que par le site.

export interface SeasonSummary {
  season_number: number;
  episode_count?: number;
  air_date?: string | null;
}

export interface SeasonShow {
  status?: string;
  last_episode_to_air?: { season_number: number; episode_number: number; air_date?: string | null } | null;
  next_episode_to_air?: { season_number: number; episode_number: number; air_date?: string | null } | null;
}

/** Jour de l'appareil, au format de TMDB. */
export const localDay = (now = Date.now()): string => {
  const d = new Date(now);
  const two = (n: number) => (n < 10 ? `0${n}` : `${n}`);
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
};

/** TMDB annonce des saisons à venir encore vides : elles n'apparaissent pas. */
export const hasEpisodes = (season: SeasonSummary): boolean => (season.episode_count ?? 0) > 0;

/** Saisons à montrer, sans les épisodes spéciaux (saison 0). */
export const shownSeasons = <T extends SeasonSummary>(seasons: readonly T[] | null | undefined): T[] =>
  (seasons ?? []).filter((season) => season.season_number > 0 && hasEpisodes(season));

/**
 * Premier épisode sorti ? La date de la saison peut précéder celle de cet
 * épisode, et manque sur de vieilles séries : le prochain épisode, le dernier
 * diffusé, puis une série terminée, le disent aussi.
 */
export const seasonStarted = (season: SeasonSummary, show: SeasonShow, today = localDay()): boolean => {
  const next = show.next_episode_to_air;
  if (next?.season_number === season.season_number && next.episode_number === 1 && next.air_date && next.air_date > today) return false;
  if (season.air_date && season.air_date <= today) return true;
  if (show.last_episode_to_air && season.season_number <= show.last_episode_to_air.season_number) return true;
  return !season.air_date && (show.status === 'Ended' || show.status === 'Canceled');
};

/** Saisons à compter : celles dont le premier épisode est sorti. */
export const countedSeasons = <T extends SeasonSummary>(
  show: SeasonShow & { seasons?: readonly T[] | null },
  today = localDay(),
): T[] => shownSeasons(show.seasons).filter((season) => seasonStarted(season, show, today));

/**
 * Nombre d'épisodes sortis, hors épisodes spéciaux. Une saison finie compte en
 * entier ; celle en cours s'arrête au dernier épisode diffusé, ou au prochain
 * dès le jour de sa sortie. Cas : `tests/fixtures/episodes-sortis.json`.
 */
export const airedEpisodeCount = (show: SeasonShow & { seasons?: readonly SeasonSummary[] | null }, today = localDay()): number => {
  const { last_episode_to_air: last, next_episode_to_air: next } = show;
  const shown = shownSeasons(show.seasons);
  return countedSeasons(show, today).reduce((total, season) => {
    const size = season.episode_count ?? 0;
    // Certaines séries numérotent sans repartir à 1 : One Piece, saison 23, épisode 1180.
    const before = shown.reduce((sum, other) => sum + (other.season_number < season.season_number ? other.episode_count ?? 0 : 0), 0);
    const rank = (episode: number) => (episode > size ? episode - before : episode);
    const known: number[] = [];
    if (last?.season_number === season.season_number) known.push(rank(last.episode_number));
    if (next?.season_number === season.season_number) {
      known.push(rank(next.episode_number) - (next.air_date && next.air_date <= today ? 0 : 1));
    }
    const aired = Math.max(...known);
    // Rien de connu sur cette saison, ou un numéro qui ne va pas avec elle : la saison entière.
    return total + (aired > 0 && aired < size ? aired : size);
  }, 0);
};
