import assert from 'node:assert/strict';
import test from 'node:test';
import { sourceEffect } from './helpers/sourceFunction.mjs';

// Le serveur pose « Vu » après l'ouverture de la fiche : elle relit les marques
// au signal de fin de synchro, et ne l'écoute plus une fois quittée.
const film = [{ id: 550 }];
for (const [file, includes, bindings] of [
  ['src/components/details/movie/useMovieWatchState.ts', "has('watched_movie')", stored => ({ readStoredMediaList: () => stored.film, setLocalResume() {}, readLocalResume: () => null })],
  ['src/pages/legacy/MovieDetailsLegacy.tsx', 'loadWatchStatus', stored => ({ readStoredMediaList: () => stored.film })],
  ['src/components/details/tv/useTvWatchStatus.ts', 'readTvWatchStatus', stored => ({ readTvWatchStatus: () => ({ watched: stored.film.length > 0 }), settle() {} })],
  ['src/pages/legacy/TVDetailsLegacy.tsx', 'readWatchedEpisodes', stored => ({ readStoredArray: () => [], readStoredRecord: () => (stored.film.length > 0 ? { S1E2: true } : {}) })],
]) {
  test(`${file} : « Vu » du serveur affiché sans rouvrir la fiche`, () => {
    const stored = { film: [] };
    const window = new EventTarget();
    let status = {};
    const setWatchStatus = next => { status = typeof next === 'function' ? next(status) : next; };
    const cleanup = sourceEffect(file, includes, { id: '550', window, setWatchStatus, ...bindings(stored) })();
    const seen = () => Boolean(status.watched || status.episodeWatched?.s1e2);
    assert.equal(seen(), false);
    stored.film = film;
    window.dispatchEvent(new Event('sync_storage_updated'));
    assert.equal(seen(), true);
    cleanup();
    stored.film = [];
    window.dispatchEvent(new Event('sync_storage_updated'));
    assert.equal(seen(), true);
  });
}
