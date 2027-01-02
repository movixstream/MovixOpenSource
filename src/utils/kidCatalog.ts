// Listes TMDB d'un profil limité, communes au site et à l'appli LG
// (`app-webos`) : sans import ni DOM. Android TV et Apple TV suivent la même
// règle dans `KidCatalog`.
export type Query = { path: string; params: { [k: string]: string } };
const MOVIES = '/discover/movie';
const SERIES = '/discover/tv';
const SAME: { [path: string]: Query } = {
  '/movie/popular': { path: MOVIES, params: { sort_by: 'popularity.desc' } },
  '/movie/top_rated': { path: MOVIES, params: { sort_by: 'vote_average.desc', 'vote_count.gte': '200', without_genres: '99,10755' } },
  '/tv/popular': { path: SERIES, params: { sort_by: 'popularity.desc' } },
  '/tv/top_rated': { path: SERIES, params: { sort_by: 'vote_average.desc', 'vote_count.gte': '200' } },
};
function classified(q: Query, max: number): Query[] {
  const i = max >= 16 ? 2 : max >= 12 ? 1 : 0;
  const rules = q.path === MOVIES ? [['FR', 'TP', 'TP', '12', '16'], ['US', 'G', 'PG', 'PG', 'PG-13']] : q.path === SERIES ? [['FR', 'TP', 'TP', '12', '16'], ['US', 'TV-Y', 'TV-PG', 'TV-PG', 'TV-14']] : [];
  return rules.map((r) => ({ path: q.path, params: { ...q.params, certification_country: r[0], 'certification.gte': r[1], 'certification.lte': r[2 + i] } }));
}
/**
 * Listes TMDB à demander à la place de `q` sous une limite d'âge, sinon le
 * filtre d'âge viderait presque la rangée. Il reste seul juge de ce qui est
 * montré. La première est `q` elle-même quand TMDB ne sait pas la trier par âge.
 */
export function kidQueries(q: Query, max: number): Query[] {
  if (max <= 0 || max >= 18) return [q];
  const popular = { ...q.params, sort_by: 'popularity.desc' };
  if (q.path.startsWith('/trending/movie/')) return [q].concat(classified({ path: MOVIES, params: popular }, max));
  if (q.path.startsWith('/trending/tv/')) return [q].concat(classified({ path: SERIES, params: popular }, max));
  if (q.path.startsWith('/trending/all/'))
    return [q].concat(classified({ path: MOVIES, params: popular }, max).slice(0, 1), classified({ path: SERIES, params: popular }, max).slice(0, 1));
  const same = SAME[q.path];
  const out = classified(same ? { path: same.path, params: { ...same.params, ...q.params } } : q, max);
  return out.length ? out : [q];
}

/** Plusieurs listes en une, un titre de chacune à tour de rôle, sans doublon. */
export function mixLists<T>(lists: T[][], key: (item: T) => string): T[] {
  const seen: { [key: string]: boolean } = {};
  const out: T[] = [];
  const longest = Math.max(0, ...lists.map((l) => l.length));
  for (let i = 0; i < longest; i++)
    lists.forEach((list) => {
      if (i >= list.length || seen[key(list[i])]) return;
      seen[key(list[i])] = true;
      out.push(list[i]);
    });
  return out;
}
