import type { NextEpisode } from '../../../../src/types/alerts';
import { nextEpisodeOf } from '../../../../src/utils/releaseAlerts';
import { movieReleaseDays, parseMovieReleases } from '../../../../src/utils/movieRelease';
import { pickTrailer, sortDetailsVideos } from '../../../../src/components/details/videos';
import { airedEpisodeCount, localDay, SeasonSummary, seasonStarted, shownSeasons } from '../../../../src/utils/tvSeasons';
import { MediaType } from '../../shared/types';
import { mixLists } from '../../../../src/utils/kidCatalog';
import * as age from './age';
import { fold, words } from './found';
import { known, t, tmdbLang } from './i18n';
import { api, getJson, HttpError } from './service';
import { prefs } from './store';

export interface Item {
  id: number;
  type: MediaType;
  title: string;
  overview: string;
  poster: string | null;
  backdrop: string | null;
  year: string;
  rating: number;
  adult?: boolean;
  /** Sortie, `AAAA-MM-JJ`. */
  date?: string;
}
export interface RowSpec {
  /** Laisse de côté les titres sans résumé, comme la recherche du site. */
  described?: boolean;
  id: string;
  fr: string;
  en: string;
  path: string;
  type: MediaType;
  params: { [k: string]: string };
  rank?: boolean;
  /** Catalogue d'anime-sama, par la Main API. */
  anime?: boolean;
  /** Rangée remplie autrement que par une liste TMDB ; les trois dernières sont les recommandations du profil. */
  kind?: 'providers' | 'sagas' | 'because' | 'genres' | 'also';
  /** La rangée n'existe que ce mois-là. */
  month?: number;
  /** Titre de chaque groupe ; `{{name}}` est remplacé. */
  each?: { fr: string; en: string };
}
export interface Page {
  items: Item[];
  more: boolean;
}

export const image = (path: string | null | undefined, size: string) => (path ? `https://image.tmdb.org/t/p/${size}${path}` : '');

const cache = new Map<string, { at: number; value: Promise<any> }>();
export function tmdb(path: string, params: { [k: string]: string } = {}): Promise<any> {
  const query = Object.keys(params).map((k) => `&${encodeURIComponent(k)}=${encodeURIComponent(params[k])}`).join('');
  const url = `https://api.themoviedb.org/3${path}?api_key=${encodeURIComponent(prefs().tmdbKey || __TMDB_KEY__)}&language=${tmdbLang()}${query}`;
  const hit = cache.get(url);
  if (hit && Date.now() - hit.at < 20 * 60000) return hit.value;
  const value = getJson(url);
  cache.set(url, { at: Date.now(), value });
  value.catch(() => cache.delete(url));
  if (cache.size > 160) cache.delete(cache.keys().next().value as string);
  return value;
}

export function toItem(r: any, fallback?: MediaType): Item | null {
  const type = (r.media_type || fallback) as MediaType;
  if ((type !== 'movie' && type !== 'tv') || !r.id) return null;
  const date = r.release_date || r.first_air_date || '';
  return {
    id: r.id, type, title: r.title || r.name || r.original_title || r.original_name || '', overview: r.overview || '',
    poster: r.poster_path || null, backdrop: r.backdrop_path || null, year: date.slice(0, 4), rating: r.vote_average || 0, adult: r.adult === true, date,
  };
}
export const keyOf = (i: { type: string; id: number }) => `${i.type}:${i.id}`;
const unique = (list: Item[]) => {
  const seen = new Set<string>();
  return list.filter((i) => !seen.has(keyOf(i)) && seen.add(keyOf(i)));
};

/** « -120 » : date d'il y a 120 jours. */
const dated = (params: { [k: string]: string }) =>
  Object.keys(params).reduce((o: any, k) => {
    o[k] = /^-\d+$/.test(params[k]) ? new Date(Date.now() + Number(params[k]) * 86400000).toISOString().slice(0, 10) : params[k];
    return o;
  }, {});

let running = 0;
const waiting: Array<() => void> = [];
/** Âge d'un titre, par sa fiche ; six demandes à la fois. */
async function fetchAge(i: Item): Promise<number | null> {
  if (i.adult) return 18;
  const k = age.known(i.type, i.id);
  if (k !== undefined) return k;
  if (running >= 6) await new Promise<void>((r) => waiting.push(r));
  running++;
  try {
    const path = i.type === 'movie' ? `/movie/${i.id}/release_dates` : `/tv/${i.id}/content_ratings`;
    const d = await tmdb(path);
    const a = age.ageOf(i.type, i.type === 'movie' ? { release_dates: d } : { content_ratings: d });
    age.learn(i.type, i.id, a);
    return a;
  } catch (e) {
    return null;
  } finally {
    running--;
    const next = waiting.shift();
    if (next) next();
  }
}
/** Titres permis par la limite d'âge ; un titre sans classification est masqué. */
export async function allowed(items: Item[]): Promise<Item[]> {
  const max = age.limit();
  if (!max) return items;
  const ages = await Promise.all(items.map(fetchAge));
  return items.filter((_i, n) => age.allows(max, ages[n]));
}

async function animePage(spec: RowSpec, page: number): Promise<Page> {
  const query = Object.keys(spec.params).map((k) => `${k}=${spec.params[k]}&`).join('');
  const r = await api(`anime/catalogue?${query}linked=1&page=${page}&limit=40`);
  const items = (r.items || [])
    .filter((a: any) => a.tmdb && a.tmdb.id && (a.tmdb.type === 'movie' || a.tmdb.type === 'tv'))
    .map((a: any) => ({ id: a.tmdb.id, type: a.tmdb.type, title: a.name, overview: '', poster: a.posterPath, backdrop: null, year: String(a.year || ''), rating: 0 }));
  return { items: unique(items), more: page < (r.totalPages || 0) };
}

/** TMDB met dans ses tendances des films annoncés pour plus tard. */
const announced = (path: string, i: Item) => path.indexOf('/trending/') === 0 && i.type === 'movie' && !!i.date && i.date > localDay();
/** Les listes où chercher les titres de [spec] ; un profil limité en a plusieurs, triées par classification. */
const sources = (spec: RowSpec): Array<(page: number) => Promise<Page>> =>
  spec.anime
    ? [(page) => animePage(spec, page)]
    : age.kidQueries({ path: spec.path, params: dated(spec.params) }, age.limit()).map((q) => {
        const type = q.path === '/discover/movie' ? 'movie' : q.path === '/discover/tv' ? 'tv' : undefined;
        return (page: number) =>
          tmdb(q.path, { ...q.params, page: String(page) }).then((r) => ({
            items: (r.results || r.parts || []).map((x: any) => toItem(x, type || spec.type)).filter((i: Item | null) => i && i.poster && (!spec.described || i.overview.trim()) && !announced(q.path, i)) as Item[],
            more: page < Math.min(500, r.total_pages || 0),
          }));
      });

/** Une page de la liste [spec], filtrée par âge. */
export async function list(spec: RowSpec, page = 1): Promise<Page> {
  const found = await Promise.all(sources(spec).map((load) => load(page)));
  const items = await allowed(mixLists(found.map((f) => f.items), keyOf));
  return { items: spec.rank ? items.slice(0, 10) : items, more: found.some((f) => f.more) };
}

const ROW_ENOUGH = 18;
/** Une rangée. Profil limité : les pages suivantes la remplissent, comme `KidCatalog.fill` sur Android TV. */
export async function row(spec: RowSpec): Promise<Page> {
  if (!age.limit()) return list(spec);
  let open = sources(spec);
  const most = spec.anime ? 3 : 4;
  const seen = new Set<string>();
  let kept: Item[] = [];
  for (let page = 1, asked = 0; open.length && kept.length < ROW_ENOUGH && asked < most; page++) {
    const batch = open.slice(0, most - asked);
    asked += batch.length;
    let found: Page[];
    try {
      found = await Promise.all(batch.map((load) => load(page)));
    } catch (e) {
      if (!kept.length) throw e;
      break;
    }
    const fresh = mixLists(found.map((f) => f.items), keyOf).filter((i) => !seen.has(keyOf(i)) && seen.add(keyOf(i)));
    kept = kept.concat(await allowed(fresh));
    // Rien de permis dans deux listes : la rangée n'a rien pour ce profil.
    if (!spec.anime && !kept.length && asked >= 2) break;
    open = open.filter((_load, n) => n >= batch.length || found[n].more);
  }
  return { items: spec.rank ? kept.slice(0, 10) : kept, more: false };
}

export interface Episode {
  number: number;
  title: string;
  overview: string;
  still: string | null;
  runtime: number;
  /** `AAAA-MM-JJ` ; absent : inconnu. */
  airDate?: string;
}
export interface Details extends Item {
  runtime: number;
  genres: string[];
  animation: boolean;
  imdb: string | null;
  /** `upcoming` : premier épisode pas sorti ; montrée, pas comptée. */
  seasons: Array<{ number: number; name: string; count: number; upcoming: boolean }>;
  /** Épisodes sortis d'une série, hors épisodes spéciaux. */
  aired: number;
  /** Statut TMDB d'une série (« Ended »…). */
  status: string;
  /** Dernier épisode diffusé, hors épisodes spéciaux ; `null` : inconnu. */
  lastAired: { season: number; episode: number } | null;
  /** Saga d'un film. */
  saga: { id: number; name: string } | null;
  /** Réalisateurs d'un film, créateurs d'une série. */
  makers: string[];
  /** Les mêmes d'abord, puis les acteurs dans l'ordre de TMDB ; chaque personne une fois. */
  cast: Array<{ id: number; name: string; role: string; photo: string | null }>;
  videos: Array<{ key: string; name: string; type: string }>;
  /** Vidéo du bouton « Bande-annonce » et du bandeau. */
  trailer: { key: string; name: string } | null;
  similar: Item[];
  age: number | null;
  studio: string;
  /** Jours de sortie d'un film, pour son alerte ; absent d'une série. */
  releases?: ReturnType<typeof movieReleaseDays>;
  /** Prochain épisode daté d'une série, pour son alerte. */
  next: NextEpisode | null;
  /** Classification française telle quelle (« 12 », « TP »). */
  rated: string;
}
/** Genres de TMDB, avec le nom que Movix leur donne partout ; un genre inconnu garde celui de TMDB. */
export const namedGenres = (genres: { id: number; name: string }[] = []) => genres.map((g) => ({ id: g.id, name: known(`genre_${g.id}`, g.name) }));
/** Distribution d'une fiche : qui l'a fait, puis vingt acteurs au plus. */
export function people(type: MediaType, d: any): Pick<Details, 'makers' | 'cast'> {
  const film = type === 'movie';
  const made = (film ? ((d.credits && d.credits.crew) || []).filter((c: any) => c.job === 'Director') : d.created_by || []) as any[];
  const acted = ((d.credits && d.credits.cast) || []) as any[];
  const seen = new Set<number>();
  const once = (c: any) => c.name && !seen.has(c.id) && !!seen.add(c.id);
  const card = (c: any, role: string) => ({ id: c.id, name: c.name, role, photo: c.profile_path || null });
  const makers = made.filter(once);
  const job = t(film ? 'search_job_directing' : 'cast_created');
  return {
    makers: makers.map((c) => c.name),
    cast: makers
      .map((c) => card(c, [job].concat(acted.filter((a) => a.id === c.id && a.character).map((a) => a.character).slice(0, 1)).join(' · ')))
      .concat(acted.filter(once).slice(0, 20).map((c) => card(c, c.character || ''))),
  };
}
/** `related` à faux : sans les titres similaires, ni leur vérification d'âge (bandeau). */
export async function details(type: MediaType, id: number, related = true): Promise<Details> {
  const extra = type === 'movie' ? 'release_dates' : 'content_ratings';
  const d = await tmdb(`/${type}/${id}`, { append_to_response: `videos,external_ids,credits,recommendations,similar,${extra}`, include_video_language: 'fr,en,null' });
  const item = toItem(d, type)!;
  const a = age.ageOf(type, d);
  age.learn(type, id, a);
  const results = (l: any) => (l && l.results) || [];
  const videos = results(d.videos).filter((v: any) => v.site === 'YouTube' && v.key);
  const spoken = (lang: string) => videos.filter((v: any) => v.iso_639_1 === lang);
  const close = !related ? [] : results(d.recommendations).length ? results(d.recommendations) : results(d.similar);
  const french = results(d[extra]).filter((r: any) => r.iso_3166_1 === 'FR')[0] || {};
  const last = d.last_episode_to_air;
  const { makers, cast } = people(type, d);
  return {
    ...item,
    runtime: d.runtime || (d.episode_run_time && d.episode_run_time[0]) || 0,
    genres: namedGenres(d.genres).map((g) => g.name),
    animation: (d.genres || []).some((g: any) => g.id === 16),
    imdb: d.imdb_id || (d.external_ids && d.external_ids.imdb_id) || null,
    seasons: shownSeasons<SeasonSummary & { name?: string }>(d.seasons).map((s) => ({ number: s.season_number, name: s.name || '', count: s.episode_count || 0, upcoming: !seasonStarted(s, d) })),
    aired: type === 'tv' ? airedEpisodeCount(d) : 0,
    status: (type === 'tv' && d.status) || '',
    lastAired: last && last.season_number > 0 ? { season: last.season_number, episode: last.episode_number } : null,
    saga: d.belongs_to_collection ? { id: d.belongs_to_collection.id, name: d.belongs_to_collection.name || '' } : null,
    makers,
    cast,
    trailer: pickTrailer<any>(spoken(tmdbLang().slice(0, 2)), spoken('en')) || null,
    videos: sortDetailsVideos<any>(videos),
    similar: await allowed(unique(close.map((x: any) => toItem(x, type)).filter((i: Item | null) => i && i.poster && i.id !== id) as Item[]).slice(0, 20)),
    age: a,
    releases: type === 'movie' ? movieReleaseDays(parseMovieReleases(d.release_dates, d.release_date)) : undefined,
    next: nextEpisodeOf(d),
    studio: ((d.networks && d.networks[0]) || (d.production_companies && d.production_companies[0]) || {}).name || '',
    rated: type === 'movie' ? ((french.release_dates || []).filter((r: any) => (r.certification || '').trim())[0] || {}).certification || '' : french.rating || '',
  };
}
export async function episodes(id: number, season: number): Promise<Episode[]> {
  const s = await tmdb(`/tv/${id}/season/${season}`);
  return (s.episodes || []).map((e: any) => ({ number: e.episode_number, title: e.name || '', overview: e.overview || '', still: e.still_path, runtime: e.runtime || 0, airDate: e.air_date || undefined }));
}

/** Essai d'une clé TMDB ; `false` si elle est refusée. */
export async function checkKey(key: string): Promise<boolean> {
  try {
    await getJson(`https://api.themoviedb.org/3/configuration?api_key=${encodeURIComponent(key)}`);
    return true;
  } catch (e) {
    if (e instanceof HttpError && (e.status === 401 || e.status === 403)) return false;
    throw e;
  }
}

/** Résultats d'une recherche ; `known` : titres assez connus pour être proposés pendant la frappe. */
export interface Found {
  items: Item[];
  known: string[];
  hidden: number;
}
/** Délai d'IMDb, conversions en titres TMDB comprises ; puis dix minutes sans lui après deux échecs de suite. */
const IMDB_MS = 3000;
const IMDB_PAUSE_MS = 10 * 60000;
let imdbMisses = 0;
let imdbBack = 0;
export async function popular(ask: () => Promise<any[]>, wait = IMDB_MS): Promise<any[]> {
  if (Date.now() < imdbBack) return [];
  try {
    const found = await Promise.race([ask(), new Promise<never>((_ok, late) => setTimeout(() => late(new Error('imdb')), wait))]);
    imdbMisses = 0;
    return found;
  } catch (e) {
    if (++imdbMisses >= 2) {
      imdbMisses = 0;
      imdbBack = Date.now() + IMDB_PAUSE_MS;
    }
    return [];
  }
}
/** Recherche TMDB, complétée par les suggestions d'IMDb (début de mot, popularité). */
export async function search(query: string): Promise<Found> {
  const slug = query.trim().replace(/\s+/g, ' ').toLowerCase().slice(0, 60);
  const imdb = async () => {
    if (slug.length < 2) return [];
    const r = await getJson(`https://v3.sg.media-imdb.com/suggestion/x/${encodeURIComponent(slug)}.json?includeVideos=0`, { timeoutMs: IMDB_MS });
    const ids = (r.d || []).filter((e: any) => /^tt/.test(e.id) && ['movie', 'tvMovie', 'tvSeries', 'tvMiniSeries', 'tvSpecial'].indexOf(e.qid) >= 0).slice(0, 8);
    const found = await Promise.all(ids.map((e: any) => tmdb(`/find/${e.id}`, { external_source: 'imdb_id' }).catch(() => ({}))));
    return found.map((f: any) => (f.movie_results || []).map((x: any) => ({ ...x, media_type: 'movie' })).concat((f.tv_results || []).map((x: any) => ({ ...x, media_type: 'tv' })))[0]).filter(Boolean);
  };
  const [first, multi] = await Promise.all([popular(imdb), tmdb('/search/multi', { query, include_adult: 'false' }).catch(() => null)]);
  if (!multi && !first.length) throw new Error('recherche');
  const raw = (multi && multi.results) || [];
  const { items: all, known: voted } = mergeSearch(query, first, raw);
  const items = await allowed(all);
  return { items, known: items.filter((i) => voted.has(keyOf(i))).map((i) => i.title), hidden: all.length - items.length };
}
/** Le titre exact s'il est connu, puis les connus (IMDb dans son ordre, puis TMDB), puis le reste (port de `CatalogRepository.merge`). */
export function mergeSearch(query: string, popular: any[], found: any[]): { items: Item[]; known: Set<string> } {
  const known = new Set<string>();
  const rated = (list: any[], votes: number) =>
    list.map((x) => {
      const i = toItem(x);
      return i && i.poster && !i.adult ? { i, known: (x.vote_count || 0) >= votes } : null;
    }).filter(Boolean) as Array<{ i: Item; known: boolean }>;
  const seen = new Set<string>();
  // IMDb a déjà trié les siens : il en faut moins.
  const all = rated(popular, 10).concat(rated(found, 50)).filter(({ i }) => !seen.has(keyOf(i)) && seen.add(keyOf(i)));
  all.forEach((x) => x.known && known.add(keyOf(x.i)));
  const plain = (s: string) => words(fold(s)).join(' ');
  const first = all.filter((x) => x.known).map((x) => x.i);
  return { items: unique(first.filter((i) => plain(i.title) === plain(query)).concat(first, all.map((x) => x.i))), known };
}

export interface Credit extends Item {
  role: string;
}
export interface Person {
  name: string;
  photo: string | null;
  bio: string;
  born: string;
  died: string;
  place: string;
  movies: Credit[];
  series: Credit[];
  /** Titres réalisés, écrits ou créés. */
  made: Credit[];
  /** Plus connue derrière la caméra : [made] passe devant. */
  madeFirst: boolean;
  age: number | null;
}
const NON_FICTION = [10767, 10763, 10764, 99];
const SELF = 'self|himself|herself|themselves|themself|myself|yourself|host|co-host|guest|guest host|presenter|interviewee|contestant|lui-même|elle-même|eux-mêmes|elles-mêmes|soi-même|présentateur|présentatrice|invité|invitée'.split('|');
const NARRATOR = ['narrator', 'narration', 'narrateur', 'narratrice'];
/** La personne joue son propre rôle, présente, raconte, ou n'apparaît qu'en archives. */
function notARole(character: string, name: string, order?: number): boolean {
  if (!character.trim()) return false;
  if (/uncredited|non crédité|archive footage|archival footage|archive sound|\(archive\)|images d'archives?|\bcameo\b/i.test(character)) return true;
  const parts = character.toLowerCase().replace(/\([^)]*\)/g, ' ').split(/\s+[-–—]\s+|\s*[/:]\s*/).map((s) => s.trim()).filter(Boolean);
  return parts.some((s) => SELF.indexOf(s) >= 0 || s === name.trim().toLowerCase() || (NARRATOR.indexOf(s) >= 0 && (/\b(voice|voix)\b/i.test(character) || !(order! <= 2))));
}
type Titles = Map<string, { item: Credit; votes: number; popularity: number; episodes: number }>;
/** Titres d'une liste de crédits, une fois chacun, les plus connus d'abord. */
function credited(name: string, list: any[], crew: boolean): Credit[] {
  const titles: Titles = new Map();
  for (const c of list) {
    const item = toItem(c);
    const genres: number[] | undefined = c.genre_ids;
    if (!item || c.adult || !item.poster || !item.title) continue;
    // Un documentaire se réalise ; on n'y joue pas.
    if (genres && (genres.some((g) => NON_FICTION.indexOf(g) >= 0 && !(crew && g === 99)) || (item.type === 'tv' && !genres.length))) continue;
    if ((!item.year && !c.vote_count) || notARole(c.character || '', name, c.order)) continue;
    const role = (c.character || '').replace(/\s*\((voice|voix)\)/gi, '').trim();
    const old = titles.get(keyOf(item));
    if (old) {
      old.item.role = old.item.role || role;
      old.episodes = Math.max(old.episodes, c.episode_count || 0);
    } else titles.set(keyOf(item), { item: { ...item, role }, votes: c.vote_count || 0, popularity: c.popularity || 0, episodes: c.episode_count || 0 });
  }
  // Un passage d'un seul épisode vient après les vrais rôles.
  const guest = (r: { item: Item; episodes: number }) => (r.item.type === 'tv' && r.episodes === 1 ? 1 : 0);
  return Array.from(titles.values()).sort((a, b) => guest(a) - guest(b) || b.votes - a.votes || b.popularity - a.popularity).map((r) => r.item);
}
/** Rôles joués, et titres réalisés, écrits ou créés (port de `PersonModels.kt`, cas partagés : `tests/fixtures/filmographie.json`). */
export function filmography(p: any): { played: Credit[]; made: Credit[]; madeFirst: boolean } {
  const all = p.combined_credits || {};
  // `Directing` compte aussi les assistants et les scriptes.
  const makes = (c: any) => c.job === 'Director' || c.job === 'Creator' || c.department === 'Writing';
  return {
    played: credited(p.name || '', all.cast || [], false),
    made: credited(p.name || '', (all.crew || []).filter(makes), true),
    madeFirst: ['Directing', 'Writing', 'Creator'].indexOf(p.known_for_department) >= 0,
  };
}
/** Âge d'une personne en vie. */
function ageOf(birthday: string | null, deathday: string | null): number | null {
  const born = /^(\d{4})-(\d{2}-\d{2})$/.exec(birthday || '');
  if (!born || deathday) return null;
  const now = new Date();
  return now.getFullYear() - Number(born[1]) - (`0${now.getMonth() + 1}`.slice(-2) + '-' + `0${now.getDate()}`.slice(-2) < born[2] ? 1 : 0);
}
/** Une personne et sa filmographie. */
export async function person(id: number): Promise<Person> {
  const p = await tmdb(`/person/${id}`, { append_to_response: 'combined_credits,translations' });
  const { played, made, madeFirst } = filmography(p);
  // Profil limité : les plus connus seulement, un âge à vérifier pour chacun.
  const some = (list: Credit[]) => (age.limit() ? list.slice(0, 40) : list);
  const films = (await allowed(some(played.filter((i) => i.type === 'movie')))) as Credit[];
  const shows = (await allowed(some(played.filter((i) => i.type === 'tv')))) as Credit[];
  const english = ((p.translations && p.translations.translations) || []).filter((x: any) => x.iso_639_1 === 'en')[0];
  return {
    name: p.name || '', photo: p.profile_path, bio: (p.biography || (english && english.data && english.data.biography) || '').trim(),
    born: (p.birthday || '').slice(0, 4), died: (p.deathday || '').slice(0, 4), place: (p.place_of_birth || '').trim(), age: ageOf(p.birthday, p.deathday),
    movies: films, series: shows, made: (await allowed(some(made))) as Credit[], madeFirst,
  };
}
