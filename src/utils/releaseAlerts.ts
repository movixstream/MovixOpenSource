import type { MovieAlert, ReleaseAlert } from '../types/alerts';

/** Règle des dates d'alerte, commune au site et à LG. Android TV et Apple TV jouent les mêmes cas : tests/fixtures/alertes-films.json. */
export type ReleaseDates = Record<string, string | null | { cinema?: string | null; home?: string | null } | undefined>;

export const isMovieAlert = (alert: ReleaseAlert): alert is MovieAlert => 'movieId' in alert;

// Le serveur accepte 50 titres par appel.
const RELEASES_BATCH = 50;

const releaseKey = (alert: ReleaseAlert): string => (
  isMovieAlert(alert) ? `movie:${alert.movieId}` : `tv:${alert.showId}:${alert.season}:${alert.episode}`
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
 */
export function withReleaseDate<T extends ReleaseAlert>(alert: T, dates: ReleaseDates): T {
  const found = dates[releaseKey(alert)];
  let airDate: string | null | undefined;
  if (isMovieAlert(alert)) airDate = found && typeof found === 'object' ? found[alert.release] ?? null : undefined;
  else airDate = typeof found === 'string' ? found : undefined;
  if (airDate === undefined || airDate === (alert.airDate?.slice(0, 10) ?? null)) return alert;
  return { ...alert, airDate, dismissed: false, lastNotified: undefined };
}
