import { AnimeTarget, MediaType } from '../../shared/types';
import { api } from './service';
import { Episode } from './tmdb';

/** Correspondance entre TMDB et anime-sama (ports de `AnimeMatch.kt` et `AnimeMode.kt`). */
interface AnimeEpisode {
  name: string;
  index: number;
  streaming_links: Array<{ language: string; players: string[] }>;
}
interface AnimeSeason {
  name: string;
  path: string;
  episodes: AnimeEpisode[];
}
export interface AnimeWork {
  name: string;
  slug: string;
  seasons: AnimeSeason[];
}
// Dessins animés que TMDB classe avec les animes : pas de mode anime, ou pas d'office.
const HIDDEN = [132123, 94954, 114478, 456, 2190, 45950, 45854, 79141, 2085, 78173, 110316, 105248];
const NOT_DEFAULT = [94605, 92885, 291904, 271607, 132005];
export const onByDefault = (id: number) => HIDDEN.indexOf(id) < 0 && NOT_DEFAULT.indexOf(id) < 0;

const cache = new Map<string, Promise<AnimeWork[]>>();
export function works(type: MediaType, id: number): Promise<AnimeWork[]> {
  const key = `${type}:${id}`;
  let hit = cache.get(key);
  if (!hit) {
    hit = api(`anime/tmdb/${type}/${id}`, { timeoutMs: 35000 }).then((l) => (Array.isArray(l) ? l : []).filter((w: any) => w && w.slug));
    cache.set(key, hit);
    hit.catch(() => cache.delete(key));
  }
  return hit.catch(() => []);
}
/** Œuvre d'une série, saisons vides retirées ; `null` si anime-sama ne l'a pas. */
export async function series(id: number): Promise<AnimeWork | null> {
  if (HIDDEN.indexOf(id) >= 0) return null;
  for (const w of await works('tv', id)) {
    const seasons = (w.seasons || []).filter((s) => s.episodes && s.episodes.length);
    if (seasons.length) return { ...w, seasons };
  }
  return null;
}
const target = (w: AnimeWork, s: AnimeSeason, e: AnimeEpisode): AnimeTarget => ({ slug: w.slug, season: s.path, index: e.index, links: e.streaming_links || [] });

/** Épisode en numérotation anime-sama ([rank] : rang de la saison). */
export function modeEpisode(w: AnimeWork, rank: number, index: number): AnimeTarget | null {
  const s = w.seasons[rank - 1];
  const e = s && (s.episodes.filter((x) => x.index === index)[0] || s.episodes[index - 1]);
  return e ? target(w, s, e) : null;
}
export const modeEpisodes = (s: AnimeSeason): Episode[] =>
  s.episodes.map((e, i) => ({
    number: e.index > 0 ? e.index : i + 1,
    title: e.name || String(e.index),
    overview: (e.streaming_links || []).map((l) => (l.language || '').toUpperCase()).filter((l, n, a) => l && a.indexOf(l) === n).join(', '),
    still: null,
    runtime: 0,
  }));

/** Épisode anime-sama qui répond au numéro TMDB, `null` si les saisons ne se recoupent pas. */
export function match(w: AnimeWork, counts: { [season: number]: number }, season: number, episode: number): AnimeTarget | null {
  const usable = (re: RegExp) => (w.seasons || []).filter((s) => re.test((s.path || '').toLowerCase()) && s.episodes.length);
  const main = usable(/^saison\d+(-\d+)?$/);
  if (!main.length || season < 1 || episode < 1) return null;
  const special = usable(/^saison\d+(-\d+)?(hs)?$/);
  const total = Object.keys(counts).length;
  const same = !total || total === main.length ? main : total === special.length ? special : null;
  if (same) {
    const s = same[season - 1];
    return s && s.episodes[episode - 1] ? target(w, s, s.episodes[episode - 1]) : null;
  }
  let left = episode;
  for (const k of Object.keys(counts)) if (Number(k) < season) left += counts[Number(k)];
  for (const s of main) {
    if (left <= s.episodes.length) return target(w, s, s.episodes[left - 1]);
    left -= s.episodes.length;
  }
  return null;
}
export function movie(w: AnimeWork): AnimeTarget | null {
  const all: AnimeTarget[] = [];
  (w.seasons || []).forEach((s) => (s.episodes || []).forEach((e) => all.push(target(w, s, e))));
  return all.length === 1 ? all[0] : null;
}
