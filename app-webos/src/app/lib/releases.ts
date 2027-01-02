import { toDateKey } from '../../../../src/utils/calendarEntries';
import { MediaType } from '../../shared/types';
import { sagaOrder } from '../../../../src/utils/sagaInfo';
import { AIRING_GENRES_EXCLUDED, airingShows, hasLatinTitle, NEW_SHOW_GENRES_EXCLUDED, releaseRegion } from '../../../../src/utils/calendarRules';
import { readReleaseDates, withReleaseDate } from '../../../../src/utils/releaseAlerts';
import * as store from './store';
import { ALERTS, alertEvents, alerts, animeEvents, CALENDAR_DAYS, Event, followedShows, MOVIE_ALERTS, movieAlerts, SHOW_ALERTS, showAlerts } from './explore';
import { api } from './service';
import { PROVIDERS, SAGAS } from './rows';
import * as shelves from './shelves';
import { tmdbLang } from './i18n';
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
/** TMDB ne marque que les films, pas la saga : un seul film pour adultes suffit à l'écarter, quel que soit le profil. */
export const sagaAdult = (films: Array<{ adult?: boolean }>) => films.some((f) => f.adult === true);
export async function saga(id: number): Promise<Saga> {
  const c = await tmdb(`/collection/${id}`);
  if (sagaAdult(c.parts || [])) throw new Error('saga');
  const films = sagaOrder((c.parts || []) as any[]).map((x) => toItem(x, 'movie')).filter(Boolean) as Item[];
  return { id, name: c.name || '', overview: c.overview || '', poster: c.poster_path || null, backdrop: c.backdrop_path || null, films: await allowed(films) };
}
/** [work] sur chaque élément, [size] à la fois ; `null` à la place d'un échec. */
async function each<A, B>(all: A[], size: number, work: (a: A) => Promise<B>): Promise<Array<B | null>> {
  let out: Array<B | null> = [];
  for (let i = 0; i < all.length; i += size) out = out.concat(await Promise.all(all.slice(i, i + size).map((a) => work(a).catch(() => null))));
  return out;
}
/** Durée de chaque film, en minutes ; un film injoignable ou sans durée n'y est pas. */
export const sagaRuntimes = async (films: Item[]): Promise<{ [id: number]: number }> =>
  (await each(films, 5, (f) => tmdb(`/movie/${f.id}`))).reduce((all: { [id: number]: number }, d: any) => (d && d.runtime ? { ...all, [d.id]: d.runtime } : all), {});
export async function sagas(count = SAGAS.length): Promise<Saga[]> {
  const found = (await each(SAGAS.slice(0, count), 8, saga)).filter(Boolean) as Saga[];
  if (!found.length) throw new Error('sagas');
  return found.filter((s) => s.films.length);
}

export interface Provider {
  id: number;
  name: string;
  logo: string;
}
/** Plateformes proposées en France, les plus connues d'abord. */
async function allProviders(type: MediaType): Promise<Provider[]> {
  const r = await tmdb(`/watch/providers/${type}`, { watch_region: 'FR' });
  const rank = (x: any) => (typeof x.display_priority === 'number' ? x.display_priority : 999);
  return ((r.results || []) as any[]).slice().sort((a, b) => rank(a) - rank(b)).map((x) => ({ id: x.provider_id, name: x.provider_name, logo: x.logo_path }));
}
export const providers = async (type: MediaType = 'movie') => (await allProviders(type)).slice(0, 24);
/** Plateformes de l'accueil, dans l'ordre de la liste commune. */
export async function homeProviders(): Promise<Provider[]> {
  const all = await allProviders('movie');
  return PROVIDERS.map((id) => all.filter((p) => p.id === id)[0]).filter(Boolean);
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
/** Épisodes retenus par série et par saison : une quotidienne remplirait la page. */
const MAX_EPISODES = 12;
/** Prochains épisodes de [shows] ; une série illisible est ignorée. */
async function episodes(shows: number[], from: string, to: string, mine: boolean): Promise<Release[]> {
  const found = await each(shows, 6, async (id) => {
    const d = await tmdb(`/tv/${id}`);
    const item = toItem(d, 'tv');
    const last = Math.max(0, ...((d.seasons || []) as any[]).filter((s) => s.episode_count > 0).map((s) => s.season_number));
    if (!item || (!mine && !hasLatinTitle(item.title)) || !last || d.status === 'Ended' || d.status === 'Canceled') return [];
    // La prochaine saison existe souvent sans épisode daté : l'avant-dernière peut être en cours.
    const seasons = await Promise.all([last, last - 1].filter((n) => n > 0).map((n) => tmdb(`/tv/${id}/season/${n}`).catch(() => null)));
    const out: Release[] = [];
    seasons.forEach((s) =>
      (((s && s.episodes) || []) as any[])
        .filter((e) => e.air_date >= from && e.air_date <= to)
        .slice(0, MAX_EPISODES)
        .forEach((e) => out.push({ day: e.air_date, type: 'tv', id, item, kind: 'episode', season: e.season_number || s.season_number, episode: e.episode_number, mine })),
    );
    return out;
  });
  return found.reduce<Release[]>((all, l) => all.concat(l || []), []);
}
/** Prochains épisodes des séries suivies, et les sorties qui ont une alerte. */
async function upcoming(from: string, to: string): Promise<Release[]> {
  const found = await episodes(followedShows(), from, to, true);
  const alerted = await each(alertEvents().filter((e) => e.day >= from && e.day <= to), 6, async (e) => {
    const item = toItem(await tmdb(`/${e.type}/${e.id}`), e.type);
    return item ? [{ ...e, item }] : [];
  });
  return permitted(alerted.reduce<Release[]>((all, l) => all.concat(l || []), found));
}
/** Épisodes des séries du moment, même non suivies : TMDB ne cherche que les séries, pas leurs épisodes. */
async function airing(from: string, to: string): Promise<Release[]> {
  const list = (path: string, pages: number, params: { [k: string]: string }) =>
    Promise.all(Array.from({ length: pages }, (_x, n) => tmdb(path, { ...params, page: String(n + 1) }))).then((all) => all.reduce<any[]>((l, r) => l.concat(r.results || []), []));
  const dates = { 'air_date.gte': from, 'air_date.lte': to, without_genres: AIRING_GENRES_EXCLUDED };
  const [today, week, popular, known] = await Promise.all([
    list('/tv/airing_today', 1, { region: releaseRegion(tmdbLang()) }),
    list('/tv/on_the_air', 1, { region: releaseRegion(tmdbLang()) }),
    list('/discover/tv', 2, { ...dates, sort_by: 'popularity.desc' }),
    list('/discover/tv', 2, { ...dates, sort_by: 'vote_count.desc' }),
  ]);
  return permitted(await episodes(airingShows(today, week, popular, known), from, to, false));
}
/** Sorties d'animés, avec l'heure ; le planning range chaque sortie au jour de la France, d'où un jour de marge. */
async function animes(from: string, to: string, now: Date): Promise<Release[]> {
  const near = (days: number) => toDateKey(new Date(now.getTime() + days * 86400000));
  const r = await api(`anime/planning?from=${near(-1)}&to=${near(CALENDAR_DAYS + 1)}`);
  return permitted(animeEvents(r.entries || [], from, to).map(({ title, poster, ...e }) => ({ ...e, item: { id: e.id, type: e.type, title, poster, backdrop: null, overview: '', year: '', rating: 0 } })));
}
async function released(path: string, params: { [k: string]: string }, kind: Event['kind'], pages: number): Promise<Release[]> {
  const out: Release[] = [];
  for (let page = 1; page <= pages; page++) {
    const r = await tmdb(path, { ...params, sort_by: 'popularity.desc', page: String(page) });
    ((r.results || []) as any[]).forEach((x) => {
      const item = toItem(x, path === '/discover/tv' ? 'tv' : 'movie');
      const day = x.release_date || x.first_air_date;
      if (item && item.poster && day && hasLatinTitle(item.title)) out.push({ day, type: item.type, id: item.id, item, kind, mine: false });
    });
    if (page >= (r.total_pages || 0)) break;
  }
  return permitted(out);
}
/** Trente prochains jours : épisodes suivis, cinéma, plateformes, nouvelles séries, épisodes du moment, animés. Listes à fondre avec `calendar`. */
export async function releases(now = new Date()): Promise<{ from: string; to: string; lists: Release[][]; partial: boolean }> {
  const from = toDateKey(now);
  const to = toDateKey(new Date(now.getTime() + CALENDAR_DAYS * 86400000));
  const movies = { region: releaseRegion(tmdbLang()), 'release_date.gte': from, 'release_date.lte': to };
  // Une source en panne ne retire que ses lignes ; la page le dit.
  let partial = false;
  const extra = (work: Promise<Release[]>) => work.catch(() => ((partial = true), [] as Release[]));
  const [mine, all, more] = await Promise.all([
    upcoming(from, to),
    Promise.all([
      released('/discover/movie', { ...movies, with_release_type: '3|2' }, 'cinema', 3),
      released('/discover/movie', { ...movies, with_release_type: '4|5' }, 'digital', 2),
      released('/discover/tv', { 'first_air_date.gte': from, 'first_air_date.lte': to, without_genres: NEW_SHOW_GENRES_EXCLUDED }, 'series', 2),
    ]).catch(() => ((partial = true), null)),
    Promise.all([extra(airing(from, to)), extra(animes(from, to, now))]),
  ]);
  if (!all && !mine.length) throw new Error('calendrier');
  const followed = new Set(shelves.entries('watchlist').map(keyOf));
  return { from, to, partial, lists: [mine].concat((all || ([] as Release[][])).concat(more).map((l) => l.map((e) => ({ ...e, mine: followed.has(keyOf(e)) })))) };
}

let datesReadAt = 0;
/**
 * Relit les dates des alertes, au plus une fois par heure : une sortie peut être repoussée après la pose de l'alerte.
 * Faux sans réponse : une alerte passée est alors gardée, sa date a pu changer.
 */
export async function refreshAlertDates(): Promise<boolean> {
  const both = [...Object.values(alerts()), ...Object.values(movieAlerts()), ...Object.values(showAlerts())].filter((a) => a && a.id) as Array<Parameters<typeof withReleaseDate>[0]>;
  if (!both.length || Date.now() - datesReadAt < 3600000) return true;
  try {
    const dates = await readReleaseDates(both, (path) => api(path));
    datesReadAt = Date.now();
    // Relues après la réponse : elles ont pu changer pendant l'appel.
    const update = (key: string, all: { [id: string]: any }) => {
      const next = Object.fromEntries(Object.entries(all).map(([id, a]) => [id, a && a.id ? withReleaseDate(a, dates) : a]));
      if (Object.keys(all).some((id) => next[id] !== all[id])) store.setJson(key, next);
    };
    update(ALERTS, alerts());
    update(MOVIE_ALERTS, movieAlerts());
    update(SHOW_ALERTS, showAlerts());
    return true;
  } catch (e) {
    return false;
  }
}
