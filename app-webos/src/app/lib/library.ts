import { nextPointer, returningEpisode } from '../../../../API/Mainapi/utils/historyRules';
import { isTitleInProgress, markTitle, seenEpisodes, settleWatchlist } from '../../../../src/components/profile/watchMarks';
import { toDateKey } from '../../../../src/utils/calendarEntries';
import type { TitleHistory } from '../../../../src/services/historyService';
import { seriesResume } from '../../../../src/utils/titleHistoryMerge';
import { positionToSave } from '../../../../src/utils/watchProgress';
import { MediaType } from '../../shared/types';
import * as shelves from './shelves';
import * as store from './store';
import type { Item } from './tmdb';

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
  /** Fiche donnée par le serveur : rien à demander à TMDB. */
  item?: Item;
  episodeOverview?: string;
  /** Mode anime donné par le serveur ; absent : choisi par le lecteur. */
  animeMode?: boolean;
  /** Série vue, puis une nouvelle saison est sortie. */
  newSeason?: boolean;
}
const FINISHED = 0.95;
/** Fin d'un épisode : rien n'est enregistré dans les 30 dernières secondes (comme le site). */
const END = 35;
const CONTINUE = 'continueWatching';
const META = 'tv_watch_meta';

export const progressKey = (type: MediaType, id: number, s?: number, e?: number) => (type === 'tv' ? `progress_tv_${id}_s${s}_e${e}` : `progress_${id}`);
export const progress = (key: string) => store.json<Progress | null>(key, null);
export const finished = (p: Progress | null) => !!p && p.duration > 0 && p.position / p.duration >= FINISHED;
export const ratio = (p: Progress | null) => (p && p.duration > 0 ? Math.min(1, p.position / p.duration) : 0);

/** Réglage « désactiver l'historique » du site. */
const historyDisabled = () => store.get('settings_disable_history') === 'true';

export function saveProgress(type: MediaType, id: number, s: number | undefined, e: number | undefined, position: number, duration: number, ended = false, creditsStart: number | null = null, title = ''): void {
  const at = positionToSave(position, duration, ended, creditsStart);
  if (at === null) return;
  const key = progressKey(type, id, s, e);
  const p = { position: at, duration, timestamp: new Date().toISOString() };
  // Au passage du seuil seulement : un « Vu » retiré pendant le générique ne revient pas.
  const crossed = finished(p) && !finished(progress(key));
  store.setJson(key, p);
  if (!crossed || historyDisabled()) return;
  if (type === 'movie') {
    const change = markTitle(store.get, 'movie', { id, title, posterPath: null }, p.timestamp);
    if (change) Object.keys(change.after).forEach((k) => store.set(k, change.after[k]));
  } else store.setJson(`watched_episodes_tv_${id}`, { ...store.json(`watched_episodes_tv_${id}`, {}), [`S${s}E${e}`]: true });
}
/** Sans tenir compte de la casse : d'anciennes versions du site écrivaient « s1e3 ». */
export function watched(id: number, s: number, e: number): boolean {
  const marks = store.json<any>(`watched_episodes_tv_${id}`, {});
  return Object.keys(marks).some((k) => k.toUpperCase() === `S${s}E${e}` && !!marks[k]);
}

export function touch(type: MediaType, id: number, season: number | undefined, episode: number | undefined, meta: Meta): void {
  if (!historyDisabled()) {
    const root = store.json<any>(CONTINUE, {});
    const field = type === 'tv' ? 'tv' : 'movies';
    const idOf = (x: any) => Number(x && typeof x === 'object' ? x.id : x);
    const entry: any = { id, lastAccessed: new Date().toISOString() };
    if (type === 'tv') entry.currentEpisode = { season, episode };
    const list = Array.isArray(root[field]) ? root[field] : [];
    store.setJson(CONTINUE, { movies: [], tv: [], ...root, [field]: [entry].concat(list.filter((x: any) => idOf(x) !== id)) });
  }
  const all = store.json<{ [k: string]: Meta }>(META, {});
  const key = progressKey(type, id, season, episode);
  delete all[key];
  all[key] = meta;
  // Au-delà de 400 fiches, la plus ancienne hors de « Reprendre » part d'abord, comme sur Android TV.
  if (Object.keys(all).length > 400) {
    const shown = new Set(continueWatching().map((c) => c.key));
    while (Object.keys(all).length > 400) {
      const others = Object.keys(all).filter((k) => k !== key);
      delete all[others.filter((k) => !shown.has(k))[0] || others[0]];
    }
  }
  store.setJson(META, all);
}

interface Last {
  type: MediaType;
  id: number;
  s?: number;
  e?: number;
  p: Progress | null;
  at: string;
}
/** Dernière activité de chaque film ou série, de la plus récente à la plus ancienne. */
function latest(): Last[] {
  const best = new Map<string, Last>();
  const offer = (type: MediaType, id: number, s: number | undefined, e: number | undefined, p: Progress | null, at: string) => {
    const cur = best.get(`${type}:${id}`);
    if (!cur || at > cur.at) best.set(`${type}:${id}`, { type, id, s, e, p, at });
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
  return Array.from(best.values()).sort((a, b) => (a.at < b.at ? 1 : -1));
}
/** Titres retirés de « Reprendre » sur cette télé, par profil : `movie:7` → date du retrait. */
const hiddenKey = () => {
  const a = store.json<any>('tv_account', null);
  return a ? `tv_continue_hidden_${a.profileId}` : 'tv_continue_hidden';
};
/** Au-delà, les plus anciens retraits sont oubliés. */
const MAX_HIDDEN = 200;
export function hideLocally(type: MediaType, id: number, at = new Date().toISOString()): void {
  const all = Object.entries({ ...store.json<{ [title: string]: string }>(hiddenKey(), {}), [`${type}:${id}`]: at });
  store.setJson(hiddenKey(), Object.fromEntries(all.sort((a, b) => (a[1] < b[1] ? 1 : -1)).slice(0, MAX_HIDDEN)));
}
/** Retiré, et pas relu depuis : une lecture plus récente fait revenir le titre. */
export function isHidden(type: MediaType, id: number, watchedAt: string): boolean {
  const at = store.json<{ [title: string]: string }>(hiddenKey(), {})[`${type}:${id}`];
  return !!at && !(Date.parse(watchedAt) > Date.parse(at));
}
/** Titres commencés, un par film ou série, du plus récent au plus ancien. Historique désactivé : rien, comme sur le site. */
export function continueWatching(): Continue[] {
  if (historyDisabled()) return [];
  const metas = store.json<{ [k: string]: Meta }>(META, {});
  return latest()
    .filter((x) => !isHidden(x.type, x.id, x.at))
    .filter((x) => x.type === 'tv' || !finished(x.p))
    .map(({ type, id, s, e, p, at }) => {
      if (finished(p)) p = progress(progressKey(type, id, s, ++e!));
      const key = progressKey(type, id, s, e);
      return { key, id, type, season: s, episode: e, progress: p || { position: 0, duration: 0, timestamp: at }, meta: metas[key] || null };
    });
}
/**
 * « En cours » sans compte, ou sans réponse du serveur : 5 % vus ou un épisode vu, et pas « Vu ».
 * shortcut: une série dont des épisodes sont marqués sans lecture sur cette télé n'y est pas ; le serveur, lui, la donne.
 */
export const started = (): Continue[] =>
  continueWatching().filter(
    (c) => !shelves.has('watched', c) && (isTitleInProgress(null, Object.keys(store.all()), store.get, c.type, c.id) || (c.type === 'tv' && seenEpisodes(store.get, c.id).size > 0)),
  );
/** Sans compte, c'est la télé qui retire d'« À voir » les titres commencés ou vus ; sinon le serveur le dit. */
export function tidyWatchlist(): void {
  if (historyDisabled() || store.get('tv_account')) return;
  const left = settleWatchlist(Object.keys(store.all()), store.get);
  Object.keys(left).forEach((k) => store.set(k, left[k]));
}
const time = (p: Progress) => Date.parse(p.timestamp) || 0;
/**
 * Rangée « Reprendre » du serveur, avec seulement ce que la télé a changé après [knownAt] : le reste, le serveur le connaît
 * déjà, et un titre qu'il ne donne pas a été retiré. Même règle qu'Android TV et Apple TV.
 */
export function continueSince(server: Continue[], knownAt: string): Continue[] {
  const local = continueWatching();
  const same = (a: Continue) => (b: Continue) => a.type === b.type && a.id === b.id;
  const newer = local.filter((l) => time(l.progress) > (Date.parse(knownAt) || 0));
  const row = newer.slice();
  server.forEach((s) => {
    if (newer.some(same(s))) return;
    const known = progress(s.key);
    const mine = known && time(known) > time(s.progress) ? known : null;
    if (isHidden(s.type, s.id, (mine || s.progress).timestamp)) return;
    if (!mine) row.push(s);
    // Fini depuis : l'épisode suivant, ou rien pour un film.
    else if (finished(mine)) row.push(...local.filter(same(s)));
    else row.push({ ...s, progress: mine });
  });
  return row;
}
/** Épisode terminé : sa position décide ; sans position (lecteur web du site), sa marque « Vu ». */
export const over = (p: Progress | null, marked: boolean) => (p ? finished(p) || (p.duration > 0 && p.duration - p.position <= END) : marked);

export interface Aired {
  seasons: Array<{ number: number; count: number }>;
  /** Dernier épisode diffusé ; `null` : inconnu. */
  lastAired: { season: number; episode: number } | null;
}
/** Épisode après S[s]E[e], saison suivante comprise ; `null` s'il n'y en a pas ou s'il n'est pas encore diffusé. */
export function nextEpisode({ seasons, lastAired }: Aired, s: number, e: number): { season: number; episode: number } | null {
  const known = seasons.map((x) => ({ season: x.number, episodes: x.count }));
  if (lastAired) return returningEpisode({ season: s, episode: e, seasons: known, lastAired });
  const next = nextPointer({ mediaType: 'tv', season: s, episode: e, finished: true, seasons: known });
  return next.finished ? null : { season: next.season, episode: next.episode };
}
/** Épisode suivant quand la fiche n'a pas pu être lue : dans la même saison, et déjà sorti. */
export const nextUnread = (list: Array<{ number: number; airDate?: string | null }>, episode: number, today = toDateKey(new Date())): boolean =>
  list.some((e) => e.number === episode + 1 && !!e.airDate && e.airDate <= today);
/** Épisodes sortis, dans l'ordre. */
const airedList = ({ seasons, lastAired }: Aired) =>
  seasons
    .filter((s) => s.number > 0)
    .reduce((all, s) => all.concat(Array.from({ length: s.count }, (_x, n) => ({ sa: s.number, epi: n + 1 }))), [] as Array<{ sa: number; epi: number }>)
    .filter(({ sa, epi }) => !lastAired || sa < lastAired.season || (sa === lastAired.season && epi <= lastAired.episode));
/**
 * Dernier épisode regardé d'une série, ou le suivant s'il est fini. Sans [show] (fiche pas encore lue, mode anime) : le numéro suivant.
 * [server] : ce que le compte sait de la série ; son épisode gagne s'il est plus récent, même règle que la fiche du site.
 */
export function resume(id: number, show?: Aired | null, server: TitleHistory | null = null): { season: number; episode: number } | null {
  const last = latest().filter((x) => x.type === 'tv' && x.id === id)[0];
  if (server) {
    const local = { seasonNumber: last ? last.s! : 1, episodeNumber: last ? last.e! : 1, position: 0, duration: 0, hasProgress: !!last, updatedAt: (last && Date.parse(last.at)) || 0 };
    const at = seriesResume(local, server, { pageAnimeMode: !show, availableEpisodes: show ? airedList(show) : [], defaultStartSeason: 1 });
    if (at.fromServer) return { season: at.seasonNumber, episode: at.episodeNumber };
  }
  if (!last) return null;
  const at = { season: last.s!, episode: last.e! };
  if (!over(last.p, watched(id, at.season, at.episode))) return at;
  return show ? nextEpisode(show, at.season, at.episode) || at : { ...at, episode: at.episode + 1 };
}
