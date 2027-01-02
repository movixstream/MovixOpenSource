import assert from 'node:assert/strict';
import test from 'node:test';
import { withTitleFirst } from '../src/utils/continueWatching.ts';

const now = new Date('2026-05-01T12:00:00.000Z');
const lastAccessed = now.toISOString();
const put = (value: unknown, ...rest: [number, { season: number; episode: number }?]) => {
  const next = withTitleFirst(value === null ? null : JSON.stringify(value), rest[0], rest[1], now);
  return next && JSON.parse(next);
};

test('un film passe en tête, une seule fois, ancien format compris', () => {
  assert.deepEqual(put(null, 7), { movies: [{ id: 7, lastAccessed }], tv: [] });
  assert.deepEqual(put({ movies: [1, 7, { id: 7 }], tv: [{ id: 7 }] }, 7), { movies: [{ id: 7, lastAccessed }, 1], tv: [{ id: 7 }] });
});

test('une série garde ses autres champs et prend l’épisode lancé', () => {
  assert.deepEqual(put({ movies: [], tv: [{ id: 1 }, { id: 9, autre: true }] }, 9, { season: 2, episode: 4 }), {
    movies: [], tv: [{ id: 9, autre: true, currentEpisode: { season: 2, episode: 4 }, lastAccessed }, { id: 1 }],
  });
});

test('un historique illisible n’est pas réécrit', () => {
  assert.equal(withTitleFirst('{abîmé', 7), null);
  assert.equal(put([], 7), null);
  assert.equal(put({ movies: {}, tv: [] }, 7), null);
  assert.equal(put(null, NaN), null);
  assert.equal(put(null, 9, { season: NaN, episode: 1 }), null);
});
