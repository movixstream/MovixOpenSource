import type { MovieAlert, MovieAlertRelease, NextEpisode, ShowAlert } from '../../../../src/types/alerts';
import { toDateKey } from '../../../../src/utils/calendarEntries';
import { animeReleaseAt } from '../../../../src/utils/calendarRules';
import { hasOwnAlert, isShowAlert, newShowAlert, showAlertId } from '../../../../src/utils/releaseAlerts';
import { MediaType } from '../../shared/types';
import * as library from './library';
import * as shelves from './shelves';
import * as store from './store';
import { RowSpec } from './tmdb';

/** Règles d'« Explorer » (cas communs : `tests/fixtures/explorer.json`). Aucun accès au réseau ici. */
export type Sort = 'popular' | 'rating' | 'newest' | 'oldest' | 'votes';
export const SORTS: Sort[] = ['popular', 'rating', 'newest', 'oldest', 'votes'];
export const ORIGINS: { [origin: string]: { [param: string]: string } } = {
  french: { with_original_language: 'fr' }, american: { with_origin_country: 'US' }, british: { with_origin_country: 'GB' },
  korean: { with_origin_country: 'KR', with_original_language: 'ko' }, japanese: { with_origin_country: 'JP' }, chinese: { with_origin_country: 'CN' },
  thai: { with_origin_country: 'TH' }, turkish: { with_origin_country: 'TR' }, indian: { with_origin_country: 'IN' },
  spanish: { with_original_language: 'es' }, nordic: { with_origin_country: 'SE|DK|NO|FI|IS' },
};
/** Genre ajouté par l'origine : « K-Drama » donne les mêmes titres que le raccourci du site. */
const ORIGIN_GENRES: { [origin: string]: number } = { korean: 18 };
/** Mot-clé TMDB « anime » : le genre Animation seul prend aussi les productions occidentales. */
export const ANIME_KEYWORD = 210024;
export const GENRES: { [type in MediaType]: number[] } = {
  movie: [28, 12, 16, 35, 80, 99, 18, 10751, 14, 36, 27, 10402, 9648, 10749, 878, 10770, 53, 10752, 37],
  tv: [10759, 16, 35, 80, 99, 18, 10751, 10762, 9648, 10763, 10764, 10765, 10766, 10767, 10768, 37],
};
const SAME_GENRE: { [type in MediaType]: { [genre: number]: number } } = {
  tv: { 28: 10759, 12: 10759, 878: 10765, 14: 10765, 10752: 10768 },
  movie: { 10759: 28, 10765: 878, 10768: 10752, 10762: 10751 },
};
export interface Filter {
  type: MediaType;
  genres?: number[];
  sort?: Sort;
  /** Première et dernière année, comprises. */
  years?: [number, number];
  minRating?: number;
  origin?: string;
  /** Plateforme TMDB, en France. */
  provider?: number;
  /** Mot-clé TMDB. */
  keyword?: number;
}
export function discover(f: Filter, now = new Date()): RowSpec {
  const date = f.type === 'movie' ? 'primary_release_date' : 'first_air_date';
  const sort = f.sort || 'popular';
  const by = { popular: 'popularity.desc', rating: 'vote_average.desc', newest: `${date}.desc`, oldest: `${date}.asc`, votes: 'vote_count.desc' };
  const p: { [k: string]: string } = { sort_by: by[sort], include_adult: 'false' };
  const genres = new Set((f.genres || []).concat(ORIGIN_GENRES[f.origin || ''] || []));
  if (genres.size) p.with_genres = Array.from(genres).sort((a, b) => a - b).join();
  if (f.keyword) p.with_keywords = String(f.keyword);
  // Rien qui ne soit pas encore sorti, comme sur le site.
  const today = toDateKey(now);
  p[`${date}.lte`] = today;
  if (f.years) {
    p[`${date}.gte`] = `${f.years[0]}-01-01`;
    if (`${f.years[1]}-12-31` < today) p[`${date}.lte`] = `${f.years[1]}-12-31`;
  }
  if (f.minRating) p['vote_average.gte'] = String(f.minRating);
  // Peu de votes : la moyenne ne veut rien dire, et le tri par date commence par des fiches vides.
  if (f.minRating || sort === 'rating') p['vote_count.gte'] = '100';
  else if (sort === 'newest' || sort === 'oldest') p['vote_count.gte'] = '5';
  if (f.origin) Object.assign(p, ORIGINS[f.origin]);
  if (f.provider) Object.assign(p, { with_watch_providers: String(f.provider), watch_region: 'FR' });
  return { id: `discover-${JSON.stringify(p)}-${f.type}`, fr: '', en: '', path: `/discover/${f.type}`, type: f.type, params: p, described: true };
}
/** Même filtre pour l'autre type ; un genre sans équivalent est retiré. */
export function withType(f: Filter, type: MediaType): Filter {
  const genres = (f.genres || []).map((g) => (GENRES[type].indexOf(g) >= 0 ? g : SAME_GENRE[type][g])).filter((g, n, all) => g && all.indexOf(g) === n);
  return { ...f, type, genres };
}

/** Titres à tirer « Au hasard » ; une page en panne vaut `null`. Un résumé et une image, affiche ou grande image. Sans titre : la panne d'abord, sinon rien n'est permis à ce profil. */
export function lucky<T extends { type: string; id: number; overview: string; poster: string | null; backdrop: string | null }>(pages: Array<T[] | null>): { pool: T[]; error: 'down' | 'none' | null } {
  const seen = new Set<string>();
  const all = pages.reduce<T[]>((l, p) => l.concat(p || []), []);
  const pool = all.filter((i) => i.overview.trim() && (i.poster || i.backdrop) && !seen.has(`${i.type}:${i.id}`) && seen.add(`${i.type}:${i.id}`));
  return { pool, error: pool.length ? null : pages.some((p) => !p) ? 'down' : 'none' };
}

/** Films marqués « Vu », et le prochain à voir parmi ceux qui sont sortis. */
export function sagaProgress(films: Array<{ id: number; date?: string }>, now = new Date()): { watched: number[]; next: number | null } {
  const watched = films.map((f) => f.id).filter((id) => shelves.has('watched', { type: 'movie', id }));
  const next = films.filter((f) => f.date && f.date <= toDateKey(now) && watched.indexOf(f.id) < 0)[0];
  return { watched, next: next ? next.id : null };
}

export interface Event {
  /** `AAAA-MM-JJ`. */
  day: string;
  type: MediaType;
  id: number;
  kind: 'cinema' | 'digital' | 'series' | 'episode' | 'anime';
  season?: number;
  episode?: number;
  /** Dernier épisode, quand plusieurs d'une même saison sortent le même jour. */
  last?: number;
  /** Sortie d'un animé : heure d'ici, épisode et langue. */
  time?: string | null;
  label?: string;
  lang?: string;
  delayed?: boolean;
  estimated?: boolean;
  /** Titre suivi : « À voir », alertes ou « Reprendre ». */
  mine: boolean;
}
export const CALENDAR_DAYS = 30;
/** Planning d'anime-sama, lu par la Main API ; sans fiche TMDB, une sortie ne mène nulle part. */
export function animeEvents(entries: any[], from: string, to: string): Array<Event & { title: string; poster: string | null }> {
  const out: Array<Event & { title: string; poster: string | null }> = [];
  entries.forEach((e) => {
    const at = e && e.tmdb && animeReleaseAt(e, from, to);
    if (!at) return;
    out.push({
      day: at.day, time: at.time, type: e.tmdb.type, id: e.tmdb.id, kind: 'anime', label: e.label || '', lang: (e.lang || '').toUpperCase(),
      delayed: e.state === 'delayed', estimated: e.estimated === true, mine: false, title: e.name || '', poster: e.posterPath || null,
    });
  });
  return out;
}
/** Un titre une seule fois (la première liste l'emporte), une carte par saison et par jour, titres suivis d'abord. Une sortie s'efface devant l'épisode du même jour, qui dit plus. */
export function calendar<T extends Event>(lists: T[][], from: string, to: string): Array<{ day: string; events: T[] }> {
  const seen = new Set<string>();
  const days: { [day: string]: T[] } = {};
  const told = new Set<string>();
  lists.forEach((l) => l.forEach((e) => (e.kind === 'episode' || e.kind === 'anime') && told.add(`${e.day}:${e.type}:${e.id}`)));
  lists.forEach((l) =>
    l.forEach((e) => {
      const key = [e.type, e.id].concat(e.kind === 'episode' ? [e.season!, e.episode!] : e.kind === 'anime' ? ['anime', e.day, e.label!, e.lang!] : ([] as any[])).join(':');
      if (e.kind !== 'episode' && e.kind !== 'anime' && told.has(`${e.day}:${e.type}:${e.id}`)) return;
      if (e.day < from || e.day > to || seen.has(key)) return;
      seen.add(key);
      const day = (days[e.day] = days[e.day] || []);
      const n = e.kind === 'episode' ? day.findIndex((x) => x.kind === 'episode' && x.id === e.id && x.season === e.season) : -1;
      if (n < 0) return void day.push(e);
      const all = [day[n].episode!, day[n].last || day[n].episode!, e.episode!];
      day[n] = { ...day[n], episode: Math.min(...all), last: Math.max(...all) };
    }),
  );
  return Object.keys(days).sort().map((day) => ({ day, events: days[day].filter((e) => e.mine).concat(days[day].filter((e) => !e.mine)) }));
}

/** Alertes de sortie, au format du site (`alertService.ts`). */
export const ALERTS = 'episodeReleaseAlerts';
export interface Alert {
  id: string;
  showId: string | number;
  showName: string;
  season: number;
  episode: number;
  episodeName?: string;
  airDate: string;
  notifyBeforeDays: number;
  createdAt: string;
  dismissed: boolean;
  lastNotified?: string;
}
export type Alerts = { [id: string]: Alert };
/** Films et séries : clés à part, les anciennes versions ne lisent que des épisodes dans la première. */
export const MOVIE_ALERTS = 'movieReleaseAlerts';
export const SHOW_ALERTS = 'showReleaseAlerts';
export type MovieAlerts = { [id: string]: MovieAlert };
/** Une liste, laissée par une ancienne API, vaut « aucune alerte ». */
const readAlerts = (key: string) => {
  const raw = store.json<any>(key, {});
  return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
};
export const alerts = (): Alerts => readAlerts(ALERTS);
export const movieAlerts = (): MovieAlerts => readAlerts(MOVIE_ALERTS);
export const movieAlertId = (film: number) => `movie_${film}`;
/** Pose l'alerte d'un film, une par film ; sans date connue, elle attend. */
export function addMovieAlert(film: { id: number; title: string }, release: MovieAlertRelease, airDate: string | null, days: 0 | 1 | 7, now = new Date()): void {
  const id = movieAlertId(film.id);
  store.setJson(MOVIE_ALERTS, { ...movieAlerts(), [id]: { id, movieId: film.id, title: film.title, release, airDate, notifyBeforeDays: days, createdAt: now.toISOString(), dismissed: false } });
}
export function removeMovieAlert(film: number): void {
  const all = movieAlerts();
  delete all[movieAlertId(film)];
  store.setJson(MOVIE_ALERTS, all);
}
export const showAlerts = (): { [id: string]: ShowAlert } => readAlerts(SHOW_ALERTS);
/** Pose l'alerte de toute une série ; sans date connue, elle attend. */
export function addShowAlert(show: { id: number; title: string; next: NextEpisode | null }, days: 0 | 1 | 7, now = new Date()): void {
  const alert = newShowAlert(show.id, show.title, show.next, days, now);
  store.setJson(SHOW_ALERTS, { ...showAlerts(), [alert.id]: alert });
}
export function removeShowAlert(show: number): void {
  const all = showAlerts();
  delete all[showAlertId(show)];
  store.setJson(SHOW_ALERTS, all);
}
/** Séries dont les prochains épisodes intéressent, comme sur le site : « À voir » et « Reprendre », cent au plus de chaque. */
export function followedShows(): number[] {
  const tv = (list: Array<{ type: string; id: number }>) => list.filter((x) => x.type === 'tv').slice(0, 100).map((x) => x.id);
  return Array.from(new Set(tv(library.continueWatching()).concat(tv(shelves.entries('watchlist')))));
}
/** L'alerte d'un épisode vaut pour lui seul ; celle d'une série, pour son prochain épisode ; celle d'un film, pour la sortie choisie. */
export function alertEvents(): Event[] {
  const films = Object.values(movieAlerts())
    .filter((a) => a && Number(a.movieId) && typeof a.airDate === 'string')
    .map((a): Event => ({ day: a.airDate!.slice(0, 10), type: 'movie', id: Number(a.movieId), kind: a.release === 'cinema' ? 'cinema' : 'digital', mine: true }));
  return (Object.values(alerts()) as Array<Alert | ShowAlert>)
    .concat(Object.values(showAlerts()))
    .filter((a) => a && Number(a.showId) && a.season && a.episode && typeof a.airDate === 'string')
    .map((a): Event => ({ day: a.airDate!.slice(0, 10), type: 'tv', id: Number(a.showId), kind: 'episode', season: a.season!, episode: a.episode!, mine: true }))
    .concat(films);
}
export const alertId = (show: number, season: number, episode: number) => `${show}_s${season}_e${episode}`;
export function toggleAlert(all: Alerts, show: { id: number; title: string }, season: number, episode: { number: number; title: string }, airDate: string, now = new Date()): Alerts {
  const id = alertId(show.id, season, episode.number);
  const next = { ...all };
  if (next[id]) delete next[id];
  else {
    next[id] = { id, showId: String(show.id), showName: show.title, season, episode: episode.number, airDate, notifyBeforeDays: 1, createdAt: now.toISOString(), dismissed: false };
    if (episode.title) next[id].episodeName = episode.title;
  }
  return next;
}
/** Alertes à montrer, et celles à garder : un titre déjà sorti part, sauf si sa date n'a pas pu être relue ([fresh]) ; celle d'une série reste, et se tait si l'épisode a sa cloche ; une alerte montrée attend 12 h. */
export function dueAlerts<T extends Alert | MovieAlert | ShowAlert>(all: { [id: string]: T }, now = new Date(), fresh = true): { due: T[]; next: { [id: string]: T } } {
  const next: { [id: string]: T } = {};
  const due: T[] = [];
  const recent = new Date(now.getTime() - 12 * 3600000).toISOString();
  const day = (a: T) => a.airDate!.slice(0, 10);
  const ready = (a: T) => toDateKey(new Date(now.getTime() + (a.notifyBeforeDays || 0) * 86400000)) >= day(a);
  Object.keys(all).sort().forEach((id) => {
    const a = all[id];
    if (!a || typeof a.airDate !== 'string') return void (next[id] = a);
    if (day(a) < toDateKey(now)) return void ((fresh && !isShowAlert(a)) || (next[id] = a));
    const show = !a.dismissed && ready(a) && !(isShowAlert(a) && hasOwnAlert(a, all)) && !(a.lastNotified && a.lastNotified > recent);
    next[id] = show ? { ...a, lastNotified: now.toISOString() } : a;
    if (show) due.push(a);
  });
  // La première sortie est la seule nommée ; le même jour, l'ordre des numéros.
  const rank = (a: T) => day(a) + a.id;
  due.sort((a, b) => (rank(a) < rank(b) ? -1 : 1));
  return { due, next };
}

/** Page ouverte à ce profil : ces pages n'ont pas de restriction d'âge côté serveur. */
export const shows = (page: string, age: number) => !age || ['cinegraph', 'shared', 'year', 'requests'].indexOf(page) < 0;
