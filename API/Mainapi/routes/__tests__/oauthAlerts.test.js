const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const express = require('express');
const { sanitizeProfileData } = require('../../utils/syncPolicy');

// Le site range ses alertes d'épisode dans un objet, l'API ses alertes de titre
// dans une liste : aucune des deux ne doit effacer l'autre.

const PROFILE_ID = '11111111-2222-4333-8444-555555555555';
const EPISODE = { id: '7_s2_e3', showId: '7', showName: 'Le Clan Kerlan', season: 2, episode: 3, airDate: '2030-05-01', notifyBeforeDays: 0, dismissed: false };
const FILM = { id: 1, type: 'movie', title: 'Sombreval', addedAt: '2026-01-01T00:00:00.000Z' };

let profile = {};
let lock = Promise.resolve();
const routesDir = path.resolve(__dirname, '..');
const mainDir = path.resolve(routesDir, '..');
const stubs = {
  [path.join(mainDir, 'middleware/auth.js')]: { getAuthIfValid: async () => null },
  [path.join(mainDir, 'mysqlPool.js')]: { getPool: () => ({}), withMysqlAdvisoryLock: async (_pool, _name, task) => task() },
  [path.join(mainDir, 'config/redis.js')]: { redis: { status: 'end' } },
  [path.join(mainDir, 'utils/redisRateLimitStore.js')]: { createRedisRateLimitStore: () => ({}) },
  [require.resolve('express-rate-limit')]: Object.assign(() => (_req, _res, next) => next(), { ipKeyGenerator: (ip) => ip }),
  [path.join(mainDir, 'utils/oauthClientsDb.js')]: { recordEvent: async () => {}, grantVip: async () => {}, getCachedClients: () => [] },
  [path.join(mainDir, 'checkVip.js')]: { verifyAccessKey: async () => ({ vip: false }) },
  [path.join(mainDir, 'utils/vipDonations.js')]: {},
  [path.join(routesDir, 'sync.js')]: {
    USERS_DIR: path.join(mainDir, '__no_such_dir__'),
    readUserData: async () => ({ profiles: [{ id: PROFILE_ID, name: 'Alice', isDefault: true }] }),
    readProfileData: async () => ({ ...profile }),
    readProfileImportData: async () => ({ ...profile }),
    // Comme la vraie écriture : une clé inconnue de la synchronisation est retirée.
    writeProfileData: async (_type, _id, _profileId, data) => { profile = sanitizeProfileData(data).data; return true; },
    withProfileSyncLock: (_type, _id, _profileId, task) => {
      const run = lock.then(task);
      lock = run.catch(() => {});
      return run;
    },
  },
};

const snapshots = [];
for (const [resolved, exports] of Object.entries(stubs)) {
  snapshots.push([resolved, require.cache[resolved]]);
  require.cache[resolved] = { id: resolved, filename: resolved, loaded: true, exports };
}
const storagePath = path.join(mainDir, 'utils/oauthStorage.js');
delete require.cache[storagePath];
const realStorage = require(storagePath);
require.cache[storagePath].exports = {
  ...realStorage,
  getAccessTokenRecord: async () => ({ clientId: 'client-test', userType: 'oauth', userId: 'user-alice', scopes: ['alerts.read', 'alerts.manage', 'ratings.read', 'ratings.manage'] }),
};
const routePath = path.join(routesDir, 'oauth.js');
delete require.cache[routePath];
const router = require(routePath);

let server;
test.before(async () => {
  const app = express();
  app.use(express.json());
  app.use('/api/oauth', router);
  await new Promise((resolve) => { server = app.listen(0, '127.0.0.1', resolve); });
});
test.after(async () => {
  await new Promise((resolve) => server.close(resolve));
  for (const [resolved, previous] of snapshots) {
    if (previous) require.cache[resolved] = previous;
    else delete require.cache[resolved];
  }
  delete require.cache[routePath];
  delete require.cache[storagePath];
});

async function call(method, route = '', body, resource = 'alerts') {
  const response = await fetch(`http://127.0.0.1:${server.address().port}/api/oauth/${resource}${route}`, {
    method,
    headers: { authorization: 'Bearer jeton-oauth', 'content-type': 'application/json' },
    body: body && JSON.stringify(body),
  });
  assert.equal(response.status, 200);
  return response.json();
}
const targets = async () => (await call('GET')).alerts.map((a) => `${a.target}:${a.id}`);

test('alertes du site : lues par l’API, jamais effacées par un ajout ou un retrait', async () => {
  const site = JSON.stringify({ [EPISODE.id]: EPISODE });
  profile = { episodeReleaseAlerts: site };
  assert.deepEqual((await call('GET')).alerts, [{ ...EPISODE, target: 'episode' }]);

  await call('POST', '', { tmdb_id: 1, media_type: 'movie', title: 'Sombreval' });
  assert.equal(profile.episodeReleaseAlerts, site);
  assert.deepEqual(await targets(), ['episode:7_s2_e3', 'title:1']);

  assert.equal((await call('DELETE', '/movie/1')).removed, true);
  assert.equal(profile.episodeReleaseAlerts, site);
  assert.deepEqual(await targets(), ['episode:7_s2_e3']);
});

test('ancienne liste de l’API : lue, puis déplacée une seule fois, même avec deux appels ensemble', async () => {
  profile = { episodeReleaseAlerts: JSON.stringify([FILM]) };
  assert.deepEqual(await targets(), ['title:1']);

  await Promise.all([2, 3].map((id) => call('POST', '', { tmdb_id: id, media_type: 'tv' })));
  assert.equal(profile.episodeReleaseAlerts, undefined);
  assert.deepEqual((await targets()).sort(), ['title:1', 'title:2', 'title:3']);
});

test('note posée par l’API : encore là à la lecture suivante', async () => {
  profile = {};
  await call('POST', '', { tmdb_id: 1, media_type: 'movie', rating: 8 }, 'ratings');
  assert.deepEqual((await call('GET', '', undefined, 'ratings')).ratings.map((r) => [r.id, r.rating]), [[1, 8]]);
});
