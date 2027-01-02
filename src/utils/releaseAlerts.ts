import type { MovieAlert, NextEpisode, ReleaseAlert, ShowAlert } from '../types/alerts';

/** Règle des dates d'alerte, commune au site et à LG. Android TV et Apple TV jouent les mêmes cas : tests/fixtures/alertes-films.json et alertes-series.json. */
export type ReleaseDates = Record<string, string | null | { cinema?: string | null; home?: string | null } | NextEpisode | undefined>;

export const isMovieAlert = (alert: ReleaseAlert): alert is MovieAlert => 'movieId' in alert;
export const showAlertId = (showId: string | number) => `show_${showId}` as const;
export const isShowAlert = (alert: { id: string }): alert is ShowAlert => String(alert.id).startsWith('show_');

/** Prochain épisode d'une fiche TMDB, comme `GET /api/releases` ; null tant qu'aucun n'est daté. */
export function nextEpisodeOf(show: { next_episode_to_air?: { season_number: number; episode_number: number; air_date?: string | null } | null }): NextEpisode | null {
  const next = show.next_episode_to_air;
  return next?.air_date ? { season: next.season_number, episode: next.episode_number, airDate: next.air_date } : null;
}

export const newShowAlert = (showId: string | number, showName: string, next: NextEpisode | null, notifyBeforeDays: ShowAlert['notifyBeforeDays'], now = new Date()): ShowAlert => ({
  id: showAlertId(showId), showId: String(showId), showName, season: next?.season ?? null, episode: next?.episode ?? null, airDate: next?.airDate ?? null,
  notifyBeforeDays, createdAt: now.toISOString(), dismissed: false,
});

/** L'épisode attendu a déjà sa propre cloche : elle seule prévient. */
export const hasOwnAlert = (alert: ShowAlert, all: Record<string, unknown>) => `${alert.showId}_s${alert.season}_e${alert.episode}` in all;

// Le serveur accepte 50 titres par appel.
const RELEASES_BATCH = 50;

const releaseKey = (alert: ReleaseAlert): string => (
  isMovieAlert(alert) ? `movie:${alert.movieId}` : isShowAlert(alert) ? `tv:${alert.showId}` : `tv:${alert.showId}:${alert.season}:${alert.episode}`
);

/** Dates du serveur pour ces alertes ; `get` lit un chemin de la Main API et jette en cas d'échec. */
export async function readReleaseDates(alerts: ReleaseAlert[], get: (path: string) => Promise<{ dates?: ReleaseDates } | null>): Promise<ReleaseDates> {
  const keys = Array.from(new Set(alerts.map(releaseKey)));
  const dates: ReleaseDates = {};
  for (let index = 0; index < keys.length; index += RELEASES_BATCH) {
    Object.assign(dates, (await get(`api/releases?items=${encodeURIComponent(keys.slice(index, index + RELEASES_BATCH).join(','))}`))?.dates);
  }
  return dates;
}

/**
 * L'alerte avec la date du serveur. Date changée : elle redevient active.
 * Titre absent de la réponse, ou épisode sans date : la date connue reste.
 * Une série passe à son prochain épisode.
 */
export function withReleaseDate<T extends ReleaseAlert>(alert: T, dates: ReleaseDates): T {
  const found = dates[releaseKey(alert)];
  if (isShowAlert(alert)) {
    if (found === undefined) return alert;
    const next = found as NextEpisode | null;
    const { season = null, episode = null, airDate = null } = next ?? {};
    if (season === alert.season && episode === alert.episode && airDate === alert.airDate) return alert;
    return { ...alert, season, episode, airDate, dismissed: false, lastNotified: undefined };
  }
  let airDate: string | null | undefined;
  if (isMovieAlert(alert)) airDate = found && typeof found === 'object' && !('airDate' in found) ? found[alert.release] ?? null : undefined;
  else airDate = typeof found === 'string' ? found : undefined;
  if (airDate === undefined || airDate === (alert.airDate?.slice(0, 10) ?? null)) return alert;
  return { ...alert, airDate, dismissed: false, lastNotified: undefined };
}
