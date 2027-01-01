import { toDateKey } from '../../../../src/utils/calendarEntries';
import { MediaType } from '../../shared/types';
import { CALENDAR_DAYS, Event, followedShows, sagaOrder } from './explore';
import { api } from './service';
import * as shelves from './shelves';
import { allowed, Item, keyOf, tmdb, toItem } from './tmdb';

/** Données d'« Explorer », lues sur TMDB et la Main API ; un titre refusé par la limite d'âge n'en sort jamais. */
export interface Saga {
  id: number;
  name: string;
  overview: string;
  poster: string | null;
  backdrop: string | null;
  /** Dans l'ordre de sortie. */
  films: Item[];
}
/** Sagas toujours proposées, celles du site. */
const SAGAS = [
  10, 1241, 531241, 748, 2344, 8091, 9485, 86311, 131295, 131296, 131292, 119, 121938, 1570, 528, 328, 295, 87359, 2150, 645, 230, 1575, 84, 2806, 10194, 86066, 8354, 33514, 131635, 404609, 556, 263, 448150, 173710,
];
export async function saga(id: number): Promise<Saga> {
  const c = await tmdb(`/collection/${id}`);
  const films = sagaOrder((c.parts || []) as any[]).map((x) => toItem(x, 'movie')).filter(Boolean) as Item[];
  return { id, name: c.name || '', overview: c.overview || '', poster: c.poster_path || null, backdrop: c.backdrop_path || null, films: await allowed(films) };
}
/** [work] sur chaque élément, [size] à la fois ; `null` à la place d'un échec. */
async function each<A, B>(all: A[], size: number, work: (a: A) => Promise<B>): Promise<Array<B | null>> {
  let out: Array<B | null> = [];
  for (let i = 0; i < all.length; i += size) out = out.concat(await Promise.all(all.slice(i, i + size).map((a) => work(a).catch(() => null))));
  return out;
}
/** Durée de tous les films, en minutes ; un film injoignable ou sans durée ne compte pas. */
export const sagaRuntime = async (films: Item[]): Promise<number> =>
  (await each(films, 5, (f) => tmdb(`/movie/${f.id}`))).reduce((sum: number, d: any) => sum + ((d && d.runtime) || 0), 0);
export async function sagas(): Promise<Saga[]> {
  const found = (await each(SAGAS, 8, saga)).filter(Boolean) as Saga[];
  if (!found.length) throw new Error('sagas');
  return found.filter((s) => s.films.length);
}

export interface Provider {
  id: number;
  name: string;
  logo: string;
}
/** Plateformes proposées en France, les plus connues d'abord. */
export async function providers(type: MediaType = 'movie'): Promise<Provider[]> {
  const r = await tmdb(`/watch/providers/${type}`, { watch_region: 'FR' });
  const rank = (x: any) => (typeof x.display_priority === 'number' ? x.display_priority : 999);
  return ((r.results || []) as any[]).slice().sort((a, b) => rank(a) - rank(b)).slice(0, 24).map((x) => ({ id: x.provider_id, name: x.provider_name, logo: x.logo_path }));
}

export const TOP_KINDS = ['movies', 'tv', 'anime'];
export const TOP_PERIODS = ['day', 'week', 'month', 'year', 'all'];
/** Ce que regardent les membres de Movix. */
export async function topTen(kind: string, period: string): Promise<Item[]> {
  const r = await api(`api/top10/${kind}?period=${period}&algo=viewers`);
  const raw = ((r && r.top10) || []) as any[];
  const items = raw.map((x) =>
    toItem({ id: Number(x.contentId), title: x.title, overview: x.overview, poster_path: x.posterPath, backdrop_path: x.backdropPath, vote_average: x.voteAverage, release_date: x.releaseDate }, kind === 'movies' ? 'movie' : 'tv'),
  );
  return allowed(items.filter(Boolean) as Item[]);
}

export type Release = Event & { item: Item };
async function permitted(list: Release[]): Promise<Release[]> {
  const ok = new Set((await allowed(list.map((e) => e.item))).map(keyOf));
  return list.filter((e) => ok.has(keyOf(e.item)));
}
/** Prochains épisodes des séries suivies ; une série illisible est ignorée. */
async function upcoming(from: string, to: string): Promise<Release[]> {
  const found = await each(followedShows(), 6, async (id) => {
    const d = await tmdb(`/tv/${id}`);
    const item = toItem(d, 'tv');
    const last = Math.max(0, ...((d.seasons || []) as any[]).filter((s) => s.episode_count > 0).map((s) => s.season_number));
    if (!item || !last || d.status === 'Ended' || d.status === 'Canceled') return [];
    // La prochaine saison existe souvent sans épisode daté : l'avant-dernière peut être en cours.
    const seasons = await Promise.all([last, last - 1].filter((n) => n > 0).map((n) => tmdb(`/tv/${id}/season/${n}`).catch(() => null)));
    const out: Release[] = [];
    seasons.forEach((s) =>
      ((s && s.episodes) || []).forEach((e: any) => {
        if (e.air_date >= from && e.air_date <= to) out.push({ day: e.air_date, type: 'tv', id, item, kind: 'episode', season: e.season_number || s.season_number, episode: e.episode_number, mine: true });
      }),
    );
    return out;
  });
  return permitted(found.reduce<Release[]>((all, l) => all.concat(l || []), []));
}
async function released(path: string, params: { [k: string]: string }, kind: Event['kind'], pages: number): Promise<Release[]> {
  const out: Release[] = [];
  for (let page = 1; page <= pages; page++) {
    const r = await tmdb(path, { ...params, sort_by: 'popularity.desc', page: String(page) });
    ((r.results || []) as any[]).forEach((x) => {
      const item = toItem(x, path === '/discover/tv' ? 'tv' : 'movie');
      const day = x.release_date || x.first_air_date;
      if (item && item.poster && day) out.push({ day, type: item.type, id: item.id, item, kind, mine: false });
    });
    if (page >= (r.total_pages || 0)) break;
  }
  return permitted(out);
}
/** Trente prochains jours : épisodes suivis, cinéma, plateformes, nouvelles séries. Listes à fondre avec `calendar`. */
export async function releases(now = new Date()): Promise<{ from: string; to: string; lists: Release[][] }> {
  const from = toDateKey(now);
  const to = toDateKey(new Date(now.getTime() + CALENDAR_DAYS * 86400000));
  const movies = { region: 'FR', 'release_date.gte': from, 'release_date.lte': to };
  const [mine, all] = await Promise.all([
    upcoming(from, to),
    Promise.all([
      released('/discover/movie', { ...movies, with_release_type: '3|2' }, 'cinema', 3),
      released('/discover/movie', { ...movies, with_release_type: '4|5' }, 'digital', 2),
      // Sans les journaux, talk-shows et feuilletons quotidiens.
      released('/discover/tv', { 'first_air_date.gte': from, 'first_air_date.lte': to, without_genres: '10763,10766,10767' }, 'series', 2),
    ]).catch(() => null),
  ]);
  if (!all && !mine.length) throw new Error('calendrier');
  const followed = new Set(shelves.entries('watchlist').concat(shelves.entries('favorites')).map(keyOf));
  return { from, to, lists: [mine].concat((all || []).map((l) => l.map((e) => ({ ...e, mine: followed.has(keyOf(e)) })))) };
}
