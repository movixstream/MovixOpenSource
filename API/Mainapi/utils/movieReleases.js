// Dates de sortie d'un film d'après TMDB : même lecture que la fiche du site
// (`parseMovieReleases` de src/utils/movieRelease.ts), mêmes cas de test
// (tests/fixtures/dates-de-sortie.json).
const CINEMA_TYPES = [2, 3];
const HOME_TYPES = [4, 5, 6];

function dayOf(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}(T|$)/.test(value)) return null;
  const day = value.slice(0, 10);
  const date = new Date(`${day}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === day ? day : null;
}

/**
 * Première sortie au cinéma et à la maison (en ligne, disque ou télévision),
 * tous pays confondus ; null : pas encore de date. Film sans aucune sortie
 * détaillée : sa date principale vaut pour le cinéma.
 * @param {{ release_date?: string, release_dates?: { results?: object[] } }} movie - fiche TMDB
 * @returns {{ cinema: string|null, home: string|null }}
 */
function movieReleaseDays(movie) {
  const regions = Array.isArray(movie?.release_dates?.results) ? movie.release_dates.results : [];
  const releases = regions.flatMap((region) => (Array.isArray(region?.release_dates) ? region.release_dates : []));
  const first = (types) => releases.filter((release) => types.includes(release?.type))
    .map((release) => dayOf(release.release_date)).filter(Boolean).sort()[0] ?? null;
  const home = first(HOME_TYPES);
  return { cinema: first(CINEMA_TYPES) ?? (home ? null : dayOf(movie?.release_date)), home };
}

module.exports = { movieReleaseDays };
