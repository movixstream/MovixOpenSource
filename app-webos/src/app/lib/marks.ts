import { AiredEpisode, EpisodeRef, markEpisodes, markSeries, markTitle, readAiredEpisodes, serverMarkWrites, settleSeries, unmarkTitle } from '../../../../src/components/profile/watchMarks';
import * as store from './store';
import { Item, tmdb } from './tmdb';

/** « Vu » à la main : les règles sont celles du site (`watchMarks.ts`), seul le stockage change. */
const write = (values: { [key: string]: string | null } | null | undefined) => Object.keys(values || {}).forEach((k) => store.set(k, values![k]));
const series = (i: Item) => ({ id: i.id, title: i.title, posterPath: i.poster });
const now = () => new Date().toISOString();

export const isMarked = (i: { type: string; id: number }) => store.json<any[]>(`watched_${i.type}`, []).some((x) => Number(x && x.id) === i.id);

/** Film ou série entière. [aired] : épisodes diffusés de la série. */
export function setMarked(i: Item, seen: boolean, aired: AiredEpisode[] = [], at = now()): void {
  const change = !seen ? unmarkTitle(store.get, i.type, i.id) : i.type === 'tv' ? markSeries(store.get, series(i), aired, at) : markTitle(store.get, 'movie', series(i), at);
  write(change && change.after);
}
/** Épisodes d'une série ; ceux qui ne sont pas encore diffusés ne sont pas marqués. */
export function setEpisodes(i: Item, episodes: EpisodeRef[], seen: boolean, aired: AiredEpisode[], at = now()): void {
  if (!seen) return write(serverMarkWrites(store.get, { unmarked: episodes.map((e) => ({ mediaType: 'tv', tmdbId: i.id, season: e.season, episode: e.episode })) }));
  const out = episodes.filter((e) => aired.some((a) => a.season === e.season && a.episode === e.episode));
  const { change } = markEpisodes(store.get, i.id, out);
  write(change && change.after);
  if (change) write(settleSeries(store.get, series(i), aired, at));
}
/** Épisodes déjà diffusés ; `null` : TMDB ne répond pas, rien n'est marqué. */
export const aired = (id: number) => readAiredEpisodes(id, (path) => tmdb(path)).catch(() => null);
