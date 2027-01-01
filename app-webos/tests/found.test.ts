import './setup';
import { deepStrictEqual as same, strictEqual } from 'node:assert';
import { test } from 'node:test';
import cases from '../../tests/fixtures/recherche.json';
import * as found from '../src/app/lib/found';
import { sagaAdult } from '../src/app/lib/releases';
import * as store from '../src/app/lib/store';
import { mergeSearch } from '../src/app/lib/tmdb';

const checks: { [rule: string]: (c: any) => void } = {
  people: (c) => same(found.people(c.query, c.found).map((p) => p.id), c.ids),
  job: (c) => strictEqual(found.job(c.person), c.job),
  sagaIds: (c) => same(found.sagaIds(c.found), c.ids),
  sagaAdult: (c) => strictEqual(sagaAdult(c.films), c.adult),
  sagaShown: (c) => strictEqual(found.sagaShown(c.posters.map((poster: string | null) => ({ poster }))), c.shown),
};
for (const rule of Object.keys(checks)) for (const c of (cases as any)[rule]) test(c.name, () => checks[rule](c));

test('recherches récentes : une liste par profil', () => {
  const profile = (profileId: string | null) => store.set('tv_account', profileId && JSON.stringify({ userId: 'u', profileId }), true);
  profile(null);
  store.setRecent(['Alien']);
  profile('p1');
  same(store.recent(), []);
  store.setRecent(['Dune']);
  profile('enfant');
  same(store.recent(), []);
  profile('p1');
  same(store.recent(), ['Dune']);
  store.setRecent([]);
  same(store.recent(), []);
  profile(null);
  same(store.recent(), ['Alien']);
});

/** Mêmes cas qu'Android TV (`CatalogRepositoryTest`). */
const hit = (id: number, title: string, vote_count: number, media_type = 'movie', poster = true) => ({ id, title, media_type, vote_count, poster_path: poster ? `/${id}.jpg` : null });
const ranked = (query: string, popular: any[], found: any[]) => {
  const r = mergeSearch(query, popular, found);
  return { ids: r.items.map((i) => i.id), known: r.items.filter((i) => r.known.has(`${i.type}:${i.id}`)).map((i) => i.id) };
};
test('recherche : le titre exact connu, puis les connus, puis le reste', () => {
  same(
    ranked('spider man', [hit(10, 'Spider-Man : No Way Home', 19000), hit(11, 'Spider-Man : Across the Spider-Verse', 7000)], [hit(557, 'Spider-Man', 20000), hit(12, 'Spider Man Fan Film', 3)]),
    { ids: [557, 10, 11, 12], known: [557, 10, 11] },
  );
});
test('recherche : 10 votes suffisent pour IMDb, 50 pour TMDB', () => {
  same(ranked('kaam', [hit(1, 'Kaam Chalu Hai', 3), hit(2, 'Kaam Jwala', 0)], [hit(3, 'Kaam 25', 60)]), { ids: [3, 1, 2], known: [3] });
  same(ranked('plus belle', [hit(10, 'Plus belle la vie', 38, 'tv')], [hit(11, 'Plus belle', 40)]), { ids: [10, 11], known: [10] });
});
test('recherche : un exact inconnu reste derrière, sans affiche rien', () => {
  same(ranked('Inter', [hit(157336, 'Interstellar', 41581), hit(9, 'Inter Alia', 7)], [hit(2, 'Inter', 0), hit(157336, 'Interstellar', 41581), hit(3, 'Sans affiche', 900, 'movie', false)]), { ids: [157336, 9, 2], known: [157336] });
});
