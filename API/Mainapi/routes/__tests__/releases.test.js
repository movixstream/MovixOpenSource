const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');

const tmdb = require('../../utils/tmdbCache');
const limits = require('../../utils/redisRateLimitStore');

test('GET /releases : films et épisodes, une lecture par saison, titre sans réponse absent', async (t) => {
  t.mock.method(console, 'warn', () => {});
  t.mock.method(limits, 'createRedisRateLimitStore', () => undefined);
  const seasons = [];
  t.mock.method(tmdb, 'fetchTmdbMovieReleases', async (_url, _key, id) => (id === '1' ? { release_date: '2027-12-17' } : null));
  t.mock.method(tmdb, 'fetchTmdbSeason', async (_url, _key, id, season) => {
    seasons.push(`${id}:${season}`);
    if (id === '8') throw new Error('TMDB en panne');
    return { episodes: [{ episode_number: 1, air_date: '2027-01-10' }, { episode_number: 2, air_date: null }] };
  });
  const show = (next) => ({ id: 1, next_episode_to_air: next });
  t.mock.method(tmdb, 'fetchTmdbDetails', async (_url, _key, id) => ({
    9: show({ season_number: 2, episode_number: 1, air_date: '2027-03-01' }), 7: show(null), 6: show({ season_number: 3, episode_number: 1, air_date: null }),
  })[id] ?? null);
  const app = express().use('/api', require('../releases'));
  const server = app.listen(0);
  t.after(() => server.close());
  const get = async (items) => {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/api/releases?items=${items}`);
    return { status: res.status, body: await res.json() };
  };

  const { body } = await get('movie:1,movie:2,tv:9:1:1,tv:9:1:2,tv:9:1:3,tv:8:1:1');
  assert.deepEqual(body.dates, { 'movie:1': { cinema: '2027-12-17', home: null }, 'tv:9:1:1': '2027-01-10', 'tv:9:1:2': null });
  assert.deepEqual(seasons.sort(), ['8:1', '9:1']);

  assert.deepEqual((await get('tv:9,tv:7,tv:6,tv:5')).body.dates, { 'tv:9': { season: 2, episode: 1, airDate: '2027-03-01' }, 'tv:7': null, 'tv:6': null });

  for (const bad of ['', 'movie:abc', 'tv:9:1', 'person:1', Array.from({ length: 51 }, (_, i) => `movie:${i + 1}`).join()]) {
    assert.equal((await get(bad)).status, 400, bad);
  }
});
