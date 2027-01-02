import axios, { AxiosRequestConfig } from 'axios';
import { filterContentByAge } from './contentAgeFilter';
import { kidQueries, mixLists } from './kidCatalog';

const TMDB = 'https://api.themoviedb.org/3';

/** Suffixe des caches de listes : celles d'un profil limité ne servent pas aux autres. */
export const ageCacheSuffix = (ageLimit: number): string => (ageLimit > 0 ? `_age${ageLimit}` : '');

/**
 * Liste TMDB (`axios.get`), remplacée sous une limite d'âge par des listes
 * triées par classification, pour que les rangées restent pleines.
 */
export async function getTmdbList(url: string, config: AxiosRequestConfig, ageLimit: number) {
  const path = url.slice(TMDB.length);
  const queries = kidQueries({ path, params: config.params }, ageLimit);
  if (queries.length === 1 && queries[0].path === path) return { data: (await axios.get(url, config)).data, lists: 1 };

  const responses = await Promise.all(queries.map((q) => axios.get(TMDB + q.path, { ...config, params: q.params })));
  const lists = responses.map((response, n) => {
    // TMDB ne dit pas toujours le type : c'est alors celui de la liste (« /discover/tv », « /trending/movie/day »).
    const type = queries[n].path.split('/')[2];
    return response.data.results.map((item: { media_type?: string }) => ({ media_type: type, ...item }));
  });
  let results = mixLists<{ id: number; media_type?: string }>(lists, (item) => `${item.media_type}:${item.id}`);
  // Les tendances ne sont pas triées par âge : les pages n'en gardent que les premières, il faut donc trier avant.
  if (path.startsWith('/trending/')) results = await filterContentByAge(results, ageLimit);
  const pages = Math.max(...responses.map((response) => response.data.total_pages || 0));
  return { data: { results, total_pages: pages }, lists: queries.length };
}

/** Affiches candidates d'une tuile de genre : elles s'affichent sans autre filtre, leur âge est donc vérifié ici. */
export async function getGenrePosterCandidates(type: 'movie' | 'tv', params: AxiosRequestConfig['params'], ageLimit: number) {
  const { data } = await getTmdbList(`${TMDB}/discover/${type}`, { params }, ageLimit);
  const results = Array.isArray(data?.results) ? data.results : [];
  if (ageLimit <= 0) return results;
  return filterContentByAge(results.slice(0, 10).map((item: { id: number }) => ({ ...item, media_type: type })), ageLimit);
}
