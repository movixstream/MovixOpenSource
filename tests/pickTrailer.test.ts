import assert from 'node:assert/strict';
import test from 'node:test';
import { pickTrailer } from '../src/components/details/videos.ts';

const video = (key: string, type: string, official = false) => ({ id: key, key, name: key, type, official });
const choice = (localized: ReturnType<typeof video>[], english: ReturnType<typeof video>[] = []) => pickTrailer(localized, english)?.key;

test('bande-annonce : langue du site, puis anglais, puis teaser, jamais un extrait', () => {
  const fr = [video('extrait', 'Clip', true), video('teaser', 'Teaser', true), video('ba', 'Trailer'), video('ba-officielle', 'Trailer', true)];
  assert.equal(choice(fr), 'ba-officielle');
  assert.equal(choice([fr[0], fr[1]], [video('en', 'Trailer')]), 'en');
  assert.equal(choice([fr[0], fr[1]], [video('en-teaser', 'Teaser')]), 'teaser');
  assert.equal(choice([], [video('en-teaser', 'Teaser')]), 'en-teaser');
  assert.equal(choice([fr[0]], [video('en-extrait', 'Clip')]), undefined);
});
