import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { followingEpisode, isAired } from '../src/utils/nextEpisode.ts';

const { next: cases } = JSON.parse(readFileSync(new URL('./fixtures/vu.json', import.meta.url), 'utf8'));

for (const { name, seasons, lastAired, season, episode, next } of cases) {
  test(`épisode suivant : ${name}`, () => {
    const found = followingEpisode(seasons, { season, episode });
    assert.deepEqual(found && isAired(found, lastAired) ? found : null, next);
  });
}
