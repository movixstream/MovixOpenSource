import { AiredEpisode, EpisodeRef, isTitleInProgress, leaveWatchlist, markEpisodes, markSeries, markTitle, readAiredEpisodes, serverMarkWrites, settleSeries, unmarkTitle } from '../../../../src/components/profile/watchMarks';
import type { TitleHistory } from '../../../../src/services/historyService';
import * as shelves from './shelves';
import * as store from './store';
import { Item, tmdb } from './tmdb';

/** « Vu » à la main : les règles sont celles du site (`watchMarks.ts`), seul le stockage change. */
const write = (values: { [key: string]: string | null } | null | undefined) => Object.keys(values || {}).forEach((k) => store.set(k, values![k]));
const series = (i: Item) => ({ id: i.id, title: i.title, posterPath: i.poster });
const now = () => new Date().toISOString();

export const isMarked = (i: { type: string; id: number }) => store.json<any[]>(`watched_${i.type}`, []).some((x) => Number(x && x.id) === i.id);

/** Un titre en cours ou vu ne s'ajoute pas à « À voir » : un seul état à la fois. [server] : ce que le compte sait du titre. */
export const canWatchlist = (i: shelves.Entry, server: TitleHistory | null = null): boolean =>
  i.type === 'collection' || shelves.has('watchlist', i) || !(isMarked(i) || isTitleInProgress(server, Object.keys(store.all()), store.get, i.type, i.id));
/** Vu : le titre quitte « À voir » tout de suite, sans attendre le serveur. */
const leave = (i: Item) => write(leaveWatchlist(store.get, i.type, i.id));

/** Film ou série entière. [aired] : épisodes diffusés de la série. */
export function setMarked(i: Item, seen: boolean, aired: AiredEpisode[] = [], at = now()): void {
  const change = !seen ? unmarkTitle(store.get, i.type, i.id) : i.type === 'tv' ? markSeries(store.get, series(i), aired, at) : markTitle(store.get, 'movie', series(i), at);
  write(change && change.after);
  if (seen) leave(i);
}
/** Épisodes d'une série ; ceux qui ne sont pas encore diffusés ne sont pas marqués. */
export function setEpisodes(i: Item, episodes: EpisodeRef[], seen: boolean, aired: AiredEpisode[], at = now()): void {
  if (!seen) return write(serverMarkWrites(store.get, { unmarked: episodes.map((e) => ({ mediaType: 'tv', tmdbId: i.id, season: e.season, episode: e.episode })) }));
  const out = episodes.filter((e) => aired.some((a) => a.season === e.season && a.episode === e.episode));
  const { change } = markEpisodes(store.get, i.id, out);
  write(change && change.after);
  if (change) write(settleSeries(store.get, series(i), aired, at));
  if (change) leave(i);
}
/** Épisodes déjà diffusés ; `null` : TMDB ne répond pas. */
const aired = (id: number) => readAiredEpisodes(id, (path) => tmdb(path)).catch(() => null);

/** Remet d'accord une série et ses épisodes diffusés ; sans réponse de TMDB, la prochaine ouverture de la fiche le fera. */
export async function settle(i: Item): Promise<void> {
  const all = await aired(i.id);
  if (all) write(settleSeries(store.get, series(i), all, now()));
}
/** « Vu » d'un film ou d'une série : écrit tout de suite, la série corrigée ensuite. */
export async function toggleMarked(i: Item, seen: boolean): Promise<void> {
  setMarked(i, seen);
  if (seen && i.type === 'tv') await settle(i);
}
/** « Vu » d'épisodes : ceux dont la date est passée tout de suite, ceux sans date si TMDB les dit diffusés. */
export async function toggleEpisodes(i: Item, season: number, list: Array<{ number: number; airDate?: string }>, seen: boolean): Promise<void> {
  const refs = (all: typeof list) => all.map((e) => ({ season, episode: e.number, airedOn: e.airDate || null }));
  if (!seen) return setEpisodes(i, refs(list), false, []);
  const { change } = markEpisodes(store.get, i.id, refs(list.filter((e) => e.airDate && e.airDate <= now().slice(0, 10))));
  write(change && change.after);
  if (change) leave(i);
  const all = await aired(i.id);
  if (!all) return;
  setEpisodes(i, refs(list.filter((e) => !e.airDate)), true, all);
  write(settleSeries(store.get, series(i), all, now()));
}
