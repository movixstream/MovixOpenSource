import assert from 'node:assert/strict';
import test from 'node:test';
import { channelNear, favoritesFirstRecent, genresByCount } from '../src/utils/liveTvPrefs.ts';

test('genres du plus fourni au moins fourni, comme sur les télés', () => {
  assert.deepEqual(genresByCount(['News', 'Sports', null, 'Sports', undefined, '']), ['Sports', 'News']);
});

test('à égalité, ordre alphabétique', () => {
  assert.deepEqual(genresByCount(['Music', 'Kids']), ['Kids', 'Music']);
});

test('chaîne suivante et précédente, en boucle', () => {
  const list = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
  assert.equal(channelNear(list, 'a', 1)?.id, 'b');
  assert.equal(channelNear(list, 'a', -1)?.id, 'c');
  assert.equal(channelNear(list, 'c', 1)?.id, 'a');
  assert.equal(channelNear([{ id: 'a' }], 'a', 1), undefined);
});

test('favoris : le dernier ajouté d’abord, une seule fois par chaîne, même disparue', () => {
  const all = [{ id: 'a', keys: ['vavoo:a', 'vavoo:a2'] }, { id: 'b', keys: ['vavoo:b'] }];
  const found = favoritesFirstRecent(
    [{ key: 'vavoo:a' }, { key: 'vavoo:perdue' }, { key: 'vavoo:b' }, { key: 'vavoo:a2' }],
    all,
    (channel) => channel.keys,
    (favorite) => (favorite.key === 'vavoo:perdue' ? { id: 'perdue', keys: [favorite.key] } : null),
  );
  assert.deepEqual(found.map((channel) => channel.id), ['a', 'b', 'perdue']);
});
