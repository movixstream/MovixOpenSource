import assert from 'node:assert/strict';
import test from 'node:test';
import { migrateLegacyEpisodes, unmarkEpisode } from '../src/components/profile/watchMarks.ts';
import { missingSettings } from '../src/utils/profileStorage.ts';

const storageOf = (values: Record<string, string>) => {
  const keys = Object.keys(values);
  return { length: keys.length, key: (i: number) => keys[i] ?? null, getItem: (k: string) => values[k] ?? null } as unknown as Storage;
};

test('première connexion : les réglages que le compte n’a pas sont gardés, rien d’autre', () => {
  const local = storageOf({
    subtitleStyle: '{"version":3}',
    screensaver_enabled: 'true',
    settings_disable_history: 'true',
    progress_550: '{"position":60}',
    watched_movie: '[]',
    access_code: 'CLE',
    auth_token: 'jeton',
  });
  assert.deepEqual(missingSettings({ screensaver_enabled: 'false' }, local), { subtitleStyle: '{"version":3}' });
});

test('anciennes marques d’épisodes : recopiées dans la clé de la série, puis retirées', () => {
  const values: Record<string, string> = {
    watched_tv_episodes: JSON.stringify([
      { id: 10, episodeInfo: { season: 1, episode: 2 } },
      { id: 10, episodeInfo: { season: 1, episode: 3 } },
      { id: 20 },
    ]),
    watched_episodes_tv_10: '{"s1e1":true}',
  };
  const read = (key: string) => values[key] ?? null;
  const writes = migrateLegacyEpisodes(read);
  assert.deepEqual(JSON.parse(writes.watched_episodes_tv_10!), { S1E1: true, S1E2: true, S1E3: true });
  assert.equal(writes.watched_tv_episodes, '[{"id":20}]');
  Object.assign(values, writes);
  assert.deepEqual(migrateLegacyEpisodes(read), {});
  Object.assign(values, unmarkEpisode(read, 10, { season: 1, episode: 2 }));
  assert.deepEqual(JSON.parse(values.watched_episodes_tv_10), { S1E1: true, S1E3: true });
});

test('aucune ancienne marque : rien n’est réécrit', () => {
  assert.deepEqual(migrateLegacyEpisodes(() => null), {});
});
