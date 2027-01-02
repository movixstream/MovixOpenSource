import assert from 'node:assert/strict';
import test from 'node:test';
import { airedEpisodeCount } from '../src/utils/tvSeasons.ts';
import { applyValues, settleWatchlist } from '../src/components/profile/watchMarks.ts';
import { sourceFunction } from './helpers/sourceFunction.mjs';

// Passe « Vu » automatique du Profil, invités seulement (pour un compte, le
// serveur pose « Vu »).
// Série en cours : deux épisodes sortis, une saison 2 annoncée.
const show = {
  name: 'Série', number_of_episodes: 12, status: 'Returning Series',
  seasons: [{ season_number: 1, episode_count: 2, air_date: '2026-10-03' }, { season_number: 2, episode_count: 10, air_date: '2099-01-01' }],
  last_episode_to_air: { season_number: 1, episode_number: 2, air_date: '2026-10-10' },
};
function run(userType, entries) {
  const settled = [];
  const data = new Map(Object.entries(entries));
  const localStorage = {
    get length() { return data.size; },
    key: (i) => [...data.keys()][i] ?? null,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => { data.set(key, String(value)); },
  };
  const readJson = (key, fallback) => (data.has(key) ? JSON.parse(data.get(key)) : fallback);
  const file = 'src/components/profile/autoMarkWatched.ts';
  const autoMarkWatched = sourceFunction(file, 'autoMarkWatched', {
    DONE_FLAG: sourceFunction(file, 'DONE_FLAG'),
    WATCHED_THRESHOLD: sourceFunction(file, 'WATCHED_THRESHOLD'),
    percentOf: sourceFunction(file, 'percentOf', { readJson }),
    sessionStorage: { getItem: () => null, setItem() {} },
    localStorage,
    getResolvedAccountContext: () => ({ userType }),
    fetchTmdb: async (path) => (path.startsWith('/tv/')
      ? show
      : { title: 'Film' }),
    airedEpisodeCount,
    applyValues,
    settleWatchlist,
    settleStoredSeries: async ({ id }) => { settled.push(id); return true; },
    readJson,
    readStoredArray: (key) => readJson(key, []),
    readStoredRecord: (key) => readJson(key, {}),
  });
  return autoMarkWatched({ movie: '?', series: '?' }).then(() => ({
    movies: readJson('watched_movie', []).map((item) => item.id),
    episodes: readJson('watched_episodes_tv_7', {}),
    settled: settled.sort((a, b) => a - b),
  }));
}

const progress = (position) => JSON.stringify({ position, duration: 1000 });
const storage = {
  continueWatching: JSON.stringify({ movies: [1, 2] }),
  progress_1: progress(950), // 95 % → vu
  progress_2: progress(949),
  progress_tv_7_s1_e1: progress(950), // 95 % → vu
  progress_tv_7_s1_e2: progress(949),
  watched_episodes_tv_8: JSON.stringify({ S1E1: true, S1E2: true }), // série 8 : tout ce qui est sorti est vu
  watched_tv: JSON.stringify([
    { id: 9, addedAt: '2026-10-12T00:00:00.000Z' }, // cochée, sans ses épisodes
    { id: 10, addedAt: '2026-10-12T00:00:00.000Z' }, // à jour
    { id: 11, addedAt: '2026-10-01T00:00:00.000Z' }, // épisode sorti depuis
  ]),
  watched_episodes_tv_10: JSON.stringify({ S1E1: true }),
  watched_episodes_tv_11: JSON.stringify({ S1E1: true }),
};

test('invité : film et épisode « Vu » à 95 %, pas en dessous ; séries à remettre d’accord', async () => {
  assert.deepEqual(await run(null, storage), { movies: [1], episodes: { S1E1: true }, settled: [8, 9, 11] });
});

test('compte : tout est laissé au serveur', async () => {
  for (const userType of ['oauth', 'bip39']) {
    assert.deepEqual(await run(userType, storage), { movies: [], episodes: {}, settled: [] }, userType);
  }
});
