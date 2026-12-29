import { MediaType } from '../../shared/types';
import * as store from './store';
import { Item } from './tmdb';

/** Reprise, liste et épisodes vus (port de `Library.kt`, mêmes clés que le site). */
export interface Progress {
  position: number;
  duration: number;
  timestamp: string;
}
export interface Meta {
  title: string;
  backdrop: string | null;
  episodeName?: string | null;
}
export interface Continue {
  key: string;
  id: number;
  type: MediaType;
  season?: number;
  episode?: number;
  progress: Progress;
  meta: Meta | null;
}
const FINISHED = 0.95;
const CONTINUE = 'continueWatching';
const META = 'tv_watch_meta';

export const progressKey = (type: MediaType, id: number, s?: number, e?: number) => (type === 'tv' ? `progress_tv_${id}_s${s}_e${e}` : `progress_${id}`);
export const progress = (key: string) => store.json<Progress | null>(key, null);
export const finished = (p: Progress | null) => !!p && p.duration > 0 && p.position / p.duration >= FINISHED;
export const ratio = (p: Progress | null) => (p && p.duration > 0 ? Math.min(1, p.position / p.duration) : 0);

export function saveProgress(type: MediaType, id: number, s: number | undefined, e: number | undefined, position: number, duration: number): void {
  if (!(duration > 0)) return;
  const done = position / duration >= FINISHED;
  if (!done && (position < 30 || duration - position < 30)) return;
  store.setJson(progressKey(type, id, s, e), { position: done ? duration : position, duration, timestamp: new Date().toISOString() });
  if (done && type === 'tv') store.setJson(`watched_episodes_tv_${id}`, { ...store.json(`watched_episodes_tv_${id}`, {}), [`S${s}E${e}`]: true });
}
export const watched = (id: number, s: number, e: number) => store.json<any>(`watched_episodes_tv_${id}`, {})[`S${s}E${e}`] === true;

export function touch(type: MediaType, id: number, season: number | undefined, episode: number | undefined, meta: Meta): void {
  const root = store.json<any>(CONTINUE, {});
  const field = type === 'tv' ? 'tv' : 'movies';
  const idOf = (x: any) => Number(x && typeof x === 'object' ? x.id : x);
  const entry: any = { id, lastAccessed: new Date().toISOString() };
  if (type === 'tv') entry.currentEpisode = { season, episode };
  const list = Array.isArray(root[field]) ? root[field] : [];
  store.setJson(CONTINUE, { movies: [], tv: [], ...root, [field]: [entry].concat(list.filter((x: any) => idOf(x) !== id)) });
  const all = store.json<{ [k: string]: Meta }>(META, {});
  const key = progressKey(type, id, season, episode);
  delete all[key];
  all[key] = meta;
  Object.keys(all).slice(0, -300).forEach((k) => delete all[k]);
  store.setJson(META, all);
}

/** Titres commencés, un par film ou série, du plus récent au plus ancien. */
export function continueWatching(): Continue[] {
  const metas = store.json<{ [k: string]: Meta }>(META, {});
  const best = new Map<string, { e: Continue; at: string }>();
  const offer = (type: MediaType, id: number, s: number | undefined, e: number | undefined, p: Progress | null, at: string) => {
    if (finished(p)) {
      if (type === 'movie') return;
      e = e! + 1;
      p = progress(progressKey(type, id, s, e));
    }
    const key = progressKey(type, id, s, e);
    const cur = best.get(`${type}:${id}`);
    if (!cur || at > cur.at) best.set(`${type}:${id}`, { at, e: { key, id, type, season: s, episode: e, progress: p || { position: 0, duration: 0, timestamp: at }, meta: metas[key] || null } });
  };
  for (const key of Object.keys(store.all())) {
    const m = /^progress_(?:tv_(\d+)_s(\d+)_e(\d+)|(\d+))$/.exec(key);
    const p = m && progress(key);
    if (!m || !p) continue;
    if (m[4]) offer('movie', Number(m[4]), undefined, undefined, p, p.timestamp);
    else offer('tv', Number(m[1]), Number(m[2]), Number(m[3]), p, p.timestamp);
  }
  const site = store.json<any>(CONTINUE, {});
  const later = (a: string, b: string) => (a > b ? a : b);
  for (const x of Array.isArray(site.movies) ? site.movies : []) {
    const id = Number(x && typeof x === 'object' ? x.id : x);
    if (!id) continue;
    const p = progress(progressKey('movie', id));
    offer('movie', id, undefined, undefined, p, later((x && x.lastAccessed) || '', p ? p.timestamp : ''));
  }
  for (const x of Array.isArray(site.tv) ? site.tv : []) {
    if (!x || !x.id) continue;
    const s = Number(x.currentEpisode && x.currentEpisode.season) || 1;
    const e = Number(x.currentEpisode && x.currentEpisode.episode) || 1;
    const p = progress(progressKey('tv', Number(x.id), s, e));
    offer('tv', Number(x.id), s, e, p, later(x.lastAccessed || '', p ? p.timestamp : ''));
  }
  return Array.from(best.values()).sort((a, b) => (a.at < b.at ? 1 : -1)).map((x) => x.e);
}
/** Dernier épisode regardé d'une série, ou le suivant s'il est fini. */
export function resume(id: number): { season: number; episode: number } | null {
  const c = continueWatching().filter((x) => x.type === 'tv' && x.id === id)[0];
  return c ? { season: c.season!, episode: c.episode! } : null;
}

export const watchlist = (type: MediaType): any[] => {
  const l = store.json<any[]>(`watchlist_${type}`, []);
  return Array.isArray(l) ? l : [];
};
export const inWatchlist = (i: { type: MediaType; id: number }) => watchlist(i.type).some((w) => Number(w.id) === i.id);
export function toggleWatchlist(i: Item): void {
  const rest = watchlist(i.type).filter((w) => Number(w.id) !== i.id);
  store.setJson(`watchlist_${i.type}`, inWatchlist(i) ? rest : [{ id: i.id, type: i.type, title: i.title, poster_path: i.poster, addedAt: new Date().toISOString() }].concat(rest));
}
