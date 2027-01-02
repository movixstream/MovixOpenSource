import assert from 'node:assert/strict';
import test from 'node:test';
import { kidQueries, mixLists } from '../src/utils/kidCatalog.ts';

const comedy = { path: '/discover/movie', params: { with_genres: '35' } };

test('sans limite ou en 18+, la liste demandée ne change pas', () => {
  for (const limit of [0, 18]) assert.deepEqual(kidQueries(comedy, limit), [comedy]);
});

test('sous une limite, TMDB trie par classification : France, puis États-Unis', () => {
  assert.deepEqual(kidQueries(comedy, 12).map((q) => q.params), [
    { with_genres: '35', certification_country: 'FR', 'certification.gte': 'TP', 'certification.lte': '12' },
    { with_genres: '35', certification_country: 'US', 'certification.gte': 'G', 'certification.lte': 'PG' },
  ]);
  assert.equal(kidQueries(comedy, 7)[0].params['certification.lte'], 'TP');
  assert.equal(kidQueries(comedy, 16)[1].params['certification.lte'], 'PG-13');
});

test('une liste fixe de TMDB est remplacée par son équivalent filtrable', () => {
  const [first] = kidQueries({ path: '/tv/top_rated', params: { language: 'fr-FR' } }, 12);
  assert.equal(first.path, '/discover/tv');
  assert.equal(first.params.sort_by, 'vote_average.desc');
  assert.equal(first.params.language, 'fr-FR');
});

test('les tendances gardent leur ordre, complétées par des titres classés', () => {
  const trending = { path: '/trending/all/day', params: { language: 'fr-FR' } };
  const found = kidQueries(trending, 12);
  assert.deepEqual(found[0], trending);
  assert.deepEqual(found.slice(1).map((q) => q.path), ['/discover/movie', '/discover/tv']);
  // Les titres ajoutés gardent la langue demandée.
  assert.ok(found.every((q) => q.params.language === 'fr-FR'));
});

test('une liste sans équivalent reste telle quelle', () => {
  const upcoming = { path: '/movie/upcoming', params: {} };
  assert.deepEqual(kidQueries(upcoming, 12), [upcoming]);
});

test('les listes se mélangent un titre à la fois, sans doublon ; un film et une série de même numéro restent deux titres', () => {
  const movie = (id: number) => ({ id, media_type: 'movie' });
  const tv = (id: number) => ({ id, media_type: 'tv' });
  const lists = [[movie(1), movie(3)], [movie(2), tv(1), movie(3)]];
  assert.deepEqual(mixLists(lists, (i) => `${i.media_type}:${i.id}`), [movie(1), movie(2), movie(3), tv(1)]);
});
