import axios from 'axios';
import { getTmdbLanguage } from '@/i18n';
import { ROWS, SAGA_IDS, datedParams, type RowSpec } from '@/utils/catalogRows';
import { filterContentByAge } from '@/utils/contentAgeFilter';
import { hasAdultFilm, isSagaShown } from '@/utils/searchExtras';
import { getTmdbList } from '@/utils/tmdbList';
import { localDay } from '@/utils/tvSeasons';
import { fetchAnimeCatalogue } from './animeSamaService';

const TMDB = 'https://api.themoviedb.org/3';
const TMDB_API_KEY = import.meta.env.VITE_TMDB_API_KEY || '';
const CACHE_TTL_MS = 15 * 60 * 1000;
const ANIME_LIMIT = 40;
const RANK_SIZE = 10;
const SAGAS_SHOWN = 20;
/** Profil limité, mêmes valeurs que `KidCatalog` des télés : titres voulus, listes TMDB demandées au plus. */
const KID_ROW_ENOUGH = 18;
const KID_MAX_LISTS = 4;
const KID_ANIME_PAGES = 3;
/** TMDB refuse les pages au-delà. */
const TMDB_MAX_PAGE = 500;

export interface CatalogItem {
  id: number;
  media_type: 'movie' | 'tv' | 'collection';
  title: string;
  name?: string;
  poster_path: string;
  backdrop_path: string;
  overview: string;
  vote_average: number;
  release_date?: string;
  first_air_date?: string;
  genre_ids?: number[];
}

/** Film ou série ; une saga n'en est pas un. */
export type CatalogTitle = CatalogItem & { media_type: 'movie' | 'tv' };

interface TmdbTitle extends Partial<Omit<CatalogItem, 'media_type'>> {
  id: number;
  media_type?: string;
}

interface TmdbCollection extends TmdbTitle {
  parts?: Array<{ id: number; adult?: boolean; poster_path?: string | null; vote_average?: number }>;
}

const cache = new Map<string, { at: number; items: Promise<unknown> }>();

/** Garde une liste 15 minutes ; un échec n'est pas gardé. */
function cached<T>(key: string, load: () => Promise<T[]>): Promise<T[]> {
  const known = cache.get(key);
  if (known && Date.now() - known.at < CACHE_TTL_MS) return known.items as Promise<T[]>;
  const items = load();
  cache.set(key, { at: Date.now(), items });
  items.catch(() => cache.delete(key));
  return items;
}

const toItem = <T extends CatalogItem['media_type']>(item: TmdbTitle, mediaType: T): CatalogItem & { media_type: T } => ({
  ...item,
  media_type: mediaType,
  title: item.title || item.name || '',
  poster_path: item.poster_path || '',
  backdrop_path: item.backdrop_path || '',
  overview: item.overview || '',
  vote_average: item.vote_average ?? 0,
});

const uniqueTitles = (titles: CatalogTitle[]): CatalogTitle[] =>
  [...new Map(titles.map((title) => [`${title.media_type}:${title.id}`, title])).values()];

async function animePage({ params }: RowSpec, page: number): Promise<{ titles: CatalogTitle[]; hasMore: boolean }> {
  const { items, limit, totalPages } = await fetchAnimeCatalogue({ ...params, linked: true, limit: ANIME_LIMIT, page });
  const titles = items.flatMap(({ tmdb, name, posterPath }) =>
    (tmdb ? [toItem({ id: tmdb.id, name, poster_path: posterPath ?? '' }, tmdb.type)] : []));
  // Le service rend `limit: 0` quand l'appel échoue.
  if (limit === 0) throw new Error('anime catalogue unavailable');
  return { titles, hasMore: page < totalPages };
}

async function animeTitles(spec: RowSpec, ageLimit: number): Promise<CatalogTitle[]> {
  const kept: CatalogTitle[] = [];
  for (let page = 1; page <= (ageLimit > 0 ? KID_ANIME_PAGES : 1); page++) {
    const found = await animePage(spec, page).catch((error) => { if (page === 1) throw error; return null; });
    if (!found) break;
    kept.push(...await filterContentByAge(found.titles, ageLimit));
    if (!found.hasMore || kept.length >= KID_ROW_ENOUGH) break;
  }
  return uniqueTitles(kept);
}

async function sagas(ageLimit: number): Promise<CatalogItem[]> {
  const params = { api_key: TMDB_API_KEY, language: getTmdbLanguage() };
  const found = await Promise.all(SAGA_IDS.slice(0, SAGAS_SHOWN).map(async (id) => {
    const saga = await axios.get<TmdbCollection>(`${TMDB}/collection/${id}`, { params }).then((r) => r.data, () => null);
    if (!saga?.poster_path || !saga.parts || hasAdultFilm(saga.parts)) return [];
    const films = saga.parts.map((film) => ({ ...film, media_type: 'movie' as const }));
    if (!isSagaShown(await filterContentByAge(films, ageLimit))) return [];
    const average = films.reduce((sum, film) => sum + (film.vote_average || 0), 0) / films.length;
    return [toItem({ ...saga, vote_average: Number(average.toFixed(1)) }, 'collection')];
  }));
  return found.flat();
}

export type TitlesRequest = Pick<RowSpec, 'type' | 'params'> & { path: string };

/** Une page d'une demande TMDB, permise par la limite d'âge. */
async function tmdbPage(spec: TitlesRequest, page: number, ageLimit: number) {
  const today = localDay();
  const params = { api_key: TMDB_API_KEY, language: getTmdbLanguage(), page, ...datedParams(spec.params) };
  const { data, lists } = await getTmdbList(`${TMDB}${spec.path}`, { params }, ageLimit);
  const titles = (data.results as TmdbTitle[]).flatMap((item) => {
    const type = item.media_type ?? spec.type;
    // TMDB met dans ses tendances des films annoncés pour plus tard.
    const upcoming = spec.path.startsWith('/trending/') && type === 'movie' && (item.release_date ?? '') > today;
    return item.poster_path && !upcoming && (type === 'movie' || type === 'tv') ? [toItem(item, type)] : [];
  });
  return { titles: await filterContentByAge(titles, ageLimit), lists, hasMore: page < Math.min(data.total_pages ?? 0, TMDB_MAX_PAGE) };
}

/** « Voir tout » : une page d'une rangée. */
export async function loadRowPage(spec: RowSpec, page: number, ageLimit: number): Promise<{ titles: CatalogTitle[]; hasMore: boolean }> {
  if (!spec.anime) return spec.path ? tmdbPage({ ...spec, path: spec.path }, page, ageLimit) : { titles: [], hasMore: false };
  const { titles, hasMore } = await animePage(spec, page);
  return { titles: await filterContentByAge(titles, ageLimit), hasMore };
}

/** Titres d'une demande TMDB, permis par la limite d'âge. */
export function loadTitles(spec: TitlesRequest, ageLimit: number): Promise<CatalogTitle[]> {
  return cached(JSON.stringify([spec.path, spec.params, getTmdbLanguage(), ageLimit]), async () => {
    const load = (page: number) => tmdbPage(spec, page, ageLimit);
    const first = await load(1);
    if (ageLimit <= 0) return first.titles;
    let kept = first.titles;
    let { lists, hasMore } = first;
    // Le filtre d'âge peut vider une page : la rangée se complète avec les suivantes.
    for (let page = 2; hasMore && kept.length > 0 && kept.length < KID_ROW_ENOUGH && lists < KID_MAX_LISTS; page++) {
      const next = await load(page).catch(() => null);
      if (!next) break;
      kept = uniqueTitles([...kept, ...next.titles]);
      lists += next.lists;
      hasMore = next.hasMore;
    }
    return kept;
  });
}

/** Titres d'une rangée de `src/data/rows.json`. */
export async function loadRow(id: string, ageLimit: number): Promise<CatalogItem[]> {
  const spec = ROWS[id];
  if (!spec) return [];
  if (spec.kind === 'sagas') return cached(`sagas:${getTmdbLanguage()}:${ageLimit}`, () => sagas(ageLimit));
  if (spec.anime) return cached(`${id}:${ageLimit}`, () => animeTitles(spec, ageLimit));
  if (!spec.path) return [];
  const titles = await loadTitles({ ...spec, path: spec.path }, ageLimit);
  return spec.rank ? titles.slice(0, RANK_SIZE) : titles;
}
