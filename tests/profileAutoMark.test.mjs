import assert from 'node:assert/strict';
import test from 'node:test';
import { sourceFunction } from './helpers/sourceFunction.mjs';

// Passe « Vu » automatique du Profil : à 95 %, et pour les films et épisodes,
// invités seulement (pour un compte, le serveur pose « Vu »).
function run(userType, entries) {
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
    fetchTmdb: async (path) => (path.startsWith('/tv/') ? { name: 'Série', number_of_episodes: 2 } : { title: 'Film' }),
    readJson,
    readStoredArray: (key) => readJson(key, []),
    readStoredRecord: (key) => readJson(key, {}),
  });
  return autoMarkWatched({ movie: '?', series: '?' }).then(() => ({
    movies: readJson('watched_movie', []).map((item) => item.id),
    episodes: readJson('watched_episodes_tv_7', {}),
    shows: readJson('watched_tv', []).map((item) => item.id),
  }));
}

const progress = (position) => JSON.stringify({ position, duration: 1000 });
const storage = {
  continueWatching: JSON.stringify({ movies: [1, 2] }),
  progress_1: progress(950), // 95 % → vu
  progress_2: progress(949),
  progress_tv_7_s1_e1: progress(950), // 95 % → vu
  progress_tv_7_s1_e2: progress(949),
  watched_episodes_tv_8: JSON.stringify({ S1E1: true, S1E2: true }), // série 8 : tout vu
};

test('invité : film et épisode « Vu » à 95 %, pas en dessous ; série entière vue', async () => {
  assert.deepEqual(await run(null, storage), { movies: [1], episodes: { S1E1: true }, shows: [8] });
});

test('compte : films et épisodes laissés au serveur, la série entière reste marquée comme avant', async () => {
  for (const userType of ['oauth', 'bip39']) {
    assert.deepEqual(await run(userType, storage), { movies: [], episodes: {}, shows: [8] }, userType);
  }
});
