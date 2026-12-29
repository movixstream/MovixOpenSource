import { MediaType } from '../../shared/types';
import * as store from './store';

/** Classification d'âge et filtre enfant (ports de `AgeRules.kt`, `ContentAges.kt` et `KidCatalog.kt`). */
const ALL_AGES = 'TP|TP+|G|PG|TV-Y|TV-G|TV-PG|U|0|T|ALL|L|AA|A|ATP'.split('|');
const AGES: { [age: number]: string } = {
  6: '6|6+', 7: '7|TV-Y7', 10: '10', 12: '12|12A|PG12|IIB', 13: 'PG-13|R13|R-13|+13', 14: '14|14A|14+|TV-14', 15: '15|MA 15+|M|R15+|K15|B|B-15',
  16: '16|+16|NC16|K-16|N-16|16+', 17: 'R|TV-MA|NC-17', 18: '18|18+|18A|R18+|M18|III|R-18|18SG|N-18|C|D', 19: '19', 21: '21+',
};
export function certificationAge(raw: any): number | null {
  const c = String(raw || '').trim().toUpperCase();
  if (!c) return null;
  if (ALL_AGES.indexOf(c) >= 0) return 0;
  const age = Object.keys(AGES).filter((a) => AGES[Number(a)].split('|').indexOf(c) >= 0)[0];
  return age ? Number(age) : null;
}
const ordered = (list: any[], first: string[]) =>
  first.map((c) => list.filter((x) => x.iso_3166_1 === c)[0]).filter(Boolean).concat(list.filter((x) => first.indexOf(x.iso_3166_1) < 0));

/** Âge conseillé d'un titre d'après sa fiche TMDB, France d'abord ; `null` si inconnu. */
export function ageOf(type: MediaType, d: any): number | null {
  if (d.adult) return 18;
  if (type === 'movie') {
    for (const c of ordered((d.release_dates && d.release_dates.results) || [], ['FR', 'US', 'GB', 'CA'])) {
      const rated = (c.release_dates || []).filter((x: any) => (x.certification || '').trim());
      const pick = rated.filter((x: any) => x.type === 3 || x.type === 2)[0] || rated[0];
      const age = pick ? certificationAge(pick.certification) : null;
      if (age !== null) return age;
    }
    return null;
  }
  for (const c of ordered((d.content_ratings && d.content_ratings.results) || [], ['FR', 'US', 'GB', 'CA', 'JP'])) {
    const age = certificationAge(c.rating);
    if (age !== null) return age;
  }
  return null;
}
export function allows(limit: number, age: number | null): boolean {
  if (limit <= 0) return true;
  return age === null ? limit >= 18 : age <= limit;
}

/** Limite en vigueur : la plus stricte entre le profil et le mode enfant de la télé. `0` : aucune. */
export function limit(): number {
  const account = store.json<any>('tv_account', null);
  const both = [account ? Number(account.age) || 0 : 0, store.prefs().kids].filter((n) => n > 0);
  return both.length ? Math.min(...both) : 0;
}

const KEY = 'tv_ages';
const DAY = 86400000;
let ages: { [key: string]: [number | null, number] } | null = null;
let saving: any = null;
function cache() {
  if (!ages) ages = store.json(KEY, {});
  return ages!;
}
export function learn(type: MediaType, id: number, age: number | null): void {
  cache()[`${type}:${id}`] = [age, Date.now()];
  if (saving) return;
  saving = setTimeout(() => {
    saving = null;
    const recent = Object.keys(cache()).sort((a, b) => cache()[b][1] - cache()[a][1]).slice(0, 3000);
    ages = recent.reduce((o: any, k) => ((o[k] = cache()[k]), o), {});
    localStorage.setItem(`mx:${KEY}`, JSON.stringify(ages));
  }, 3000);
}
export function known(type: MediaType, id: number): number | null | undefined {
  const e = cache()[`${type}:${id}`];
  return e && Date.now() - e[1] < (e[0] === null ? DAY : 30 * DAY) ? e[0] : undefined;
}

type Query = { path: string; params: { [k: string]: string } };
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
/** Listes TMDB à demander à la place de [q] sous une limite d'âge. */
export function kidQueries(q: Query, max: number): Query[] {
  if (max <= 0 || max >= 18) return [q];
  const popular = { sort_by: 'popularity.desc' };
  if (q.path.startsWith('/trending/movie/')) return [q].concat(classified({ path: MOVIES, params: popular }, max));
  if (q.path.startsWith('/trending/tv/')) return [q].concat(classified({ path: SERIES, params: popular }, max));
  if (q.path.startsWith('/trending/all/'))
    return [q].concat(classified({ path: MOVIES, params: popular }, max).slice(0, 1), classified({ path: SERIES, params: popular }, max).slice(0, 1));
  const same = SAME[q.path];
  const out = classified(same ? { path: same.path, params: { ...same.params, ...q.params } } : q, max);
  return out.length ? out : [q];
}
