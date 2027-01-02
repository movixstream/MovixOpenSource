import { toDateKey } from '../../../../src/utils/calendarEntries';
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
  korean: { with_origin_country: 'KR' }, japanese: { with_origin_country: 'JP' }, chinese: { with_origin_country: 'CN' },
  thai: { with_origin_country: 'TH' }, turkish: { with_origin_country: 'TR' }, indian: { with_origin_country: 'IN' },
  spanish: { with_original_language: 'es' }, nordic: { with_origin_country: 'SE|DK|NO|FI|IS' },
};
export const GENRES: { [type in MediaType]: number[] } = {
  movie: [28, 12, 16, 35, 80, 99, 18, 10751, 14, 36, 27, 10402, 9648, 10749, 878, 53, 10752, 37],
  tv: [10759, 16, 35, 80, 99, 18, 10751, 10762, 9648, 10764, 10765, 10766, 10768, 37],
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
}
export function discover(f: Filter, now = new Date()): RowSpec {
  const date = f.type === 'movie' ? 'primary_release_date' : 'first_air_date';
  const sort = f.sort || 'popular';
  const by = { popular: 'popularity.desc', rating: 'vote_average.desc', newest: `${date}.desc`, oldest: `${date}.asc`, votes: 'vote_count.desc' };
  const p: { [k: string]: string } = { sort_by: by[sort], include_adult: 'false' };
  if (f.genres && f.genres.length) p.with_genres = f.genres.slice().sort((a, b) => a - b).join();
  if (f.years) {
    p[`${date}.gte`] = `${f.years[0]}-01-01`;
    p[`${date}.lte`] = `${f.years[1]}-12-31`;
  } else if (sort === 'newest') p[`${date}.lte`] = toDateKey(now);
  if (f.minRating) p['vote_average.gte'] = String(f.minRating);
  // Peu de votes : la moyenne ne veut rien dire, et le tri par date commence par des fiches vides.
  if (f.minRating || sort === 'rating') p['vote_count.gte'] = '100';
  else if (sort === 'newest' || sort === 'oldest') p['vote_count.gte'] = '5';
  if (f.origin) Object.assign(p, ORIGINS[f.origin]);
  if (f.provider) Object.assign(p, { with_watch_providers: String(f.provider), watch_region: 'FR' });
  return { id: `discover-${JSON.stringify(p)}-${f.type}`, fr: '', en: '', path: `/discover/${f.type}`, type: f.type, params: p };
}
/** Même filtre pour l'autre type ; un genre sans équivalent est retiré. */
export function withType(f: Filter, type: MediaType): Filter {
  const genres = (f.genres || []).map((g) => (GENRES[type].indexOf(g) >= 0 ? g : SAME_GENRE[type][g])).filter((g, n, all) => g && all.indexOf(g) === n);
  return { ...f, type, genres };
}

/** Films d'une saga dans l'ordre de sortie ; sans date, à la fin. */
export function sagaOrder<T extends { release_date?: string | null }>(parts: T[]): T[] {
  const at = (x: T) => x.release_date || '9999';
  return parts.slice().sort((a, b) => (at(a) < at(b) ? -1 : at(a) > at(b) ? 1 : 0));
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
  kind: 'cinema' | 'digital' | 'series' | 'episode';
  season?: number;
  episode?: number;
  /** Titre suivi : « Ma liste », favoris, alertes ou « Reprendre ». */
  mine: boolean;
}
export const CALENDAR_DAYS = 30;
/** Un titre une seule fois (la première liste l'emporte), par jour, titres suivis d'abord. */
export function calendar<T extends Event>(lists: T[][], from: string, to: string): Array<{ day: string; events: T[] }> {
  const seen = new Set<string>();
  const days: { [day: string]: T[] } = {};
  lists.forEach((l) =>
    l.forEach((e) => {
      const key = [e.type, e.id].concat(e.kind === 'episode' ? [e.season!, e.episode!] : []).join(':');
      if (e.day < from || e.day > to || seen.has(key)) return;
      seen.add(key);
      (days[e.day] = days[e.day] || []).push(e);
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
/** Une liste, laissée par une ancienne API, vaut « aucune alerte ». */
export function alerts(): Alerts {
  const raw = store.json<any>(ALERTS, {});
  return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
}
/** Séries dont les prochains épisodes intéressent : reprise, listes et alertes. */
export function followedShows(): number[] {
  const all = alerts();
  const ids = library.continueWatching().concat(shelves.entries('watchlist') as any, shelves.entries('favorites') as any).filter((x) => x.type === 'tv').map((x) => x.id);
  return Array.from(new Set(ids.concat(Object.keys(all).map((k) => Number(all[k] && all[k].showId)).filter(Boolean)))).slice(0, 60);
}
export const alertId = (show: number, season: number, episode: number) => `${show}_s${season}_e${episode}`;
export function toggleAlert(all: Alerts, show: { id: number; title: string }, season: number, episode: { number: number; title: string }, airDate: string, now = new Date()): Alerts {
  const id = alertId(show.id, season, episode.number);
  const next = { ...all };
  if (next[id]) delete next[id];
  else {
    next[id] = { id, showId: String(show.id), showName: show.title, season, episode: episode.number, airDate, notifyBeforeDays: 0, createdAt: now.toISOString(), dismissed: false };
    if (episode.title) next[id].episodeName = episode.title;
  }
  return next;
}
/** Alertes à montrer, et celles à garder : un épisode déjà sorti part, une alerte montrée attend 12 h. */
export function dueAlerts(all: Alerts, now = new Date()): { due: Alert[]; next: Alerts } {
  const next: Alerts = {};
  const due: Alert[] = [];
  const recent = new Date(now.getTime() - 12 * 3600000).toISOString();
  const ready = (a: Alert) => toDateKey(new Date(now.getTime() + (a.notifyBeforeDays || 0) * 86400000)) >= a.airDate.slice(0, 10);
  Object.keys(all).sort().forEach((id) => {
    const a = all[id];
    if (!a || typeof a.airDate !== 'string') return void (next[id] = a);
    if (a.airDate.slice(0, 10) < toDateKey(now)) return;
    const show = !a.dismissed && ready(a) && !(a.lastNotified && a.lastNotified > recent);
    next[id] = show ? { ...a, lastNotified: now.toISOString() } : a;
    if (show) due.push(a);
  });
  return { due, next };
}

/** Page ouverte à ce profil : ces pages n'ont pas de restriction d'âge côté serveur, et le bilan demande un compte. */
export const shows = (page: string, age: number, linked: boolean) =>
  ['cinegraph', 'shared', 'requests'].indexOf(page) >= 0 ? !age : page === 'year' ? !age && linked : true;
