// Date d'un épisode pas encore sorti. Module commun au site et à l'appli LG
// (`app-webos`) : sans import ni DOM. Android TV a la même règle dans
// `EpisodeDates.kt`. Cas communs : `tests/fixtures/episodes-a-venir.json`
// et `tests/fixtures/heure-de-sortie.json`.

/** Jour de TMDB (`AAAA-MM-JJ`) ; `null` s'il manque ou n'existe pas. */
export const validDay = (value: string | null | undefined): string | null => {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const timestamp = Date.parse(`${value}T00:00:00Z`);
  return Number.isFinite(timestamp) && new Date(timestamp).toISOString().slice(0, 10) === value ? value : null;
};

/** Jour annoncé d'un épisode pas encore sorti. Sans heure connue, il compte comme sorti dès le jour même. */
export const upcomingDay = (airDate: string | null | undefined, today: string): string | null => {
  const day = validDay(airDate);
  return day && day > today ? day : null;
};

/** « 13 janv. 2027 », « Jan 13, 2027 ». */
export const formatDay = (day: string, language: string): string =>
  new Intl.DateTimeFormat(language, { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' }).format(Date.parse(`${day}T00:00:00Z`));

/** Instant exact d'un épisode de TVmaze ; `null` sans heure : TVmaze invente un `airstamp` quand `airtime` est vide. */
export const exactAirTime = (episode: { airtime?: unknown; airstamp?: unknown }): number | null => {
  const { airtime, airstamp } = episode;
  if (typeof airtime !== 'string' || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(airtime)) return null;
  if (typeof airstamp !== 'string' || !/T\d{2}:\d{2}.*(?:Z|[+-]\d{2}:\d{2})$/.test(airstamp)) return null;
  const instant = Date.parse(airstamp);
  return Number.isFinite(instant) ? instant : null;
};

/** Télés : l'heure exacte ne change la réponse que la veille, le jour même ou le lendemain. */
export const needsAirTime = (airDate: string | null | undefined, today: string): boolean => {
  const day = validDay(airDate);
  return !!day && Math.abs(Date.parse(day) - Date.parse(today)) <= 86_400_000;
};
