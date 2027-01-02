import './setup';
import { deepStrictEqual as same, strictEqual } from 'node:assert';
import { test } from 'node:test';
import cases from '../../tests/fixtures/recherche.json';
import * as found from '../src/app/lib/found';
import * as store from '../src/app/lib/store';

const checks: { [rule: string]: (c: any) => void } = {
  people: (c) => same(found.people(c.query, c.found).map((p) => p.id), c.ids),
  job: (c) => strictEqual(found.job(c.person), c.job),
  sagaIds: (c) => same(found.sagaIds(c.found), c.ids),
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
