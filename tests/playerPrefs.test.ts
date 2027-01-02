import assert from 'node:assert/strict';
import test from 'node:test';
import { getPlaybackLanguages, PLAYBACK_LANGUAGES_KEY, setPlaybackLanguages, wantedSubtitle } from '../src/utils/playbackLanguages.ts';
import { numberedEpisode, formatSpeed } from '../src/utils/playerText.ts';

const data = new Map<string, string>();
Object.assign(globalThis, {
  localStorage: { getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => data.set(key, value) },
});

test('langues du lecteur : français au départ, un choix par version, valeurs inconnues ignorées', () => {
  assert.deepEqual(getPlaybackLanguages(), { audio: 'fr', subtitles: {} });
  setPlaybackLanguages({ audio: 'en', subtitles: { VF: 'off', VO: 'en' } });
  assert.equal(wantedSubtitle('fr', false), 'off');
  assert.equal(wantedSubtitle(null, false), 'off');
  assert.equal(wantedSubtitle('ja', false), 'en');
  assert.equal(wantedSubtitle('ja', true), null);
  for (const raw of ['null', '{', '{"audio":"xx","subtitles":{"VF":3}}']) {
    data.set(PLAYBACK_LANGUAGES_KEY, raw);
    assert.deepEqual(getPlaybackLanguages(), { audio: 'fr', subtitles: {} });
  }
});

test('vitesse selon la langue ; un épisode sans titre garde son numéro', () => {
  assert.equal(formatSpeed(0.25, 'fr'), '×0,25');
  assert.equal(formatSpeed(0.25, 'en'), '×0.25');
  const t = ((_key: string, { n }: { n: number }) => `Épisode ${n}`) as never;
  assert.equal(numberedEpisode(3, 'Le titre', t), '3. Le titre');
  assert.equal(numberedEpisode(3, '', t), 'Épisode 3');
});
