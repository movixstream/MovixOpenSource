import assert from 'node:assert/strict';
import test from 'node:test';
import { chainEpisode, resetChainedEpisodes } from '../src/utils/stillWatching.ts';

test('trois épisodes s’enchaînent sans action, le quatrième demande', () => {
  assert.deepEqual([chainEpisode(), chainEpisode(), chainEpisode(), chainEpisode()], [true, true, true, false]);
});

test('une action remet le compte à zéro', () => {
  resetChainedEpisodes();
  assert.equal(chainEpisode(), true);
});
