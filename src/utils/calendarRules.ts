/** Règles du calendrier communes au site et aux télés (cas : tests/fixtures/explorer.json). Sans import de React ni d'axios. */
import { toDateKey } from './calendarEntries';

/** Journaux (10763), talk-shows (10767), téléréalité (10764), feuilletons (10766) : diffusés chaque jour, ils noieraient le reste. */
export const AIRING_GENRES_EXCLUDED = '10763,10767,10764,10766';

/** Une nouvelle série sort une fois : seuls les journaux et les talk-shows sont écartés. */
export const NEW_SHOW_GENRES_EXCLUDED = '10763,10767';

/** Pays des dates de sortie, selon la langue (`fr-FR` → `FR`) : un film ne sort pas partout le même jour. */
export const releaseRegion = (language: string): string => language.split('-')[1] || 'FR';

/** Chaque série coûte deux requêtes : au-delà, le calendrier met trop longtemps à s'afficher. */
const MAX_AIRING_SHOWS = 40;

export interface AiringShow {
  id: number;
  popularity?: number;
  genre_ids?: number[];
}

/**
 * Séries dont on cherche les épisodes : les plus populaires, puis [known], les plus votées.
 * La popularité de TMDB grimpe après une sortie, pas avant : une série connue passe donc en plus du plafond.
 */
export function airingShows(today: AiringShow[], week: AiringShow[], airing: AiringShow[], known: AiringShow[]): number[] {
  const excluded = AIRING_GENRES_EXCLUDED.split(',').map(Number);
  // `/tv/airing_today` et `/tv/on_the_air` ne savent pas écarter un genre.
  const daily = today.concat(week).filter((show) => !(show.genre_ids || []).some((genre) => excluded.indexOf(genre) >= 0));
  const best = new Map<number, number>();
  daily.concat(airing).forEach((show) => best.set(show.id, Math.max(best.get(show.id) || 0, show.popularity || 0)));
  const popular = Array.from(best.entries()).sort((a, b) => b[1] - a[1]).slice(0, MAX_AIRING_SHOWS).map((entry) => entry[0]);
  return popular.concat(known.map((show) => show.id)).filter((id, n, all) => all.indexOf(id) === n);
}

/** Titre surtout en lettres latines : sans traduction, TMDB rend le titre d'origine. Les plages remplacent `\p{…}`, inconnu des vieilles télés. */
export function hasLatinTitle(title: string): boolean {
  const latin = (title.match(/[A-Za-z\u00aa\u00ba\u00c0-\u00d6\u00d8-\u00f6\u00f8-\u024f\u1e00-\u1eff]/g) || []).length;
  const other = (title.match(/[\u0370-\u1dff\u1f00-\u1fff\u2c00-\u2dff\u3040-\ud7ff\uf900-\ufdff\ufe70-\ufeff]/g) || []).length;
  return latin >= other;
}

/** Jour et heure d'ici d'une sortie d'animé ; `null` hors de la période. */
export function animeReleaseAt(entry: { day: string; releaseAt?: number | null }, from: string, to: string): { day: string; time: string | null } | null {
  const at = entry.releaseAt ? new Date(entry.releaseAt * 1000) : null;
  const day = at ? toDateKey(at) : entry.day;
  if (day < from || day > to) return null;
  const two = (n: number) => `0${n}`.slice(-2);
  return { day, time: at ? `${two(at.getHours())}:${two(at.getMinutes())}` : null };
}
