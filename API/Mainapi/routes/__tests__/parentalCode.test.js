const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const express = require('express');
const { createFakeRedis } = require('../../utils/__tests__/helpers/fakeRedis');

// Le code parental protège les profils du compte : lever une limite, ajouter ou
// supprimer un profil, par le site comme par une appli tierce.

const ADULT = '11111111-2222-4333-8444-555555555555';
const CHILD = '99999999-2222-4333-8444-555555555555';
const PHRASE = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const PHRASE_USER = require('node:crypto').createHash('sha256').update(PHRASE).digest('hex').slice(0, 16);

const redis = createFakeRedis();
let auth;
let users;

const routesDir = path.resolve(__dirname, '..');
const mainDir = path.resolve(routesDir, '..');
const stubs = {
  [path.join(mainDir, 'middleware/auth.js')]: { getAuthIfValid: async () => auth, issueJwt: () => 'jeton' },
  [path.join(mainDir, 'mysqlPool.js')]: {
    getPool: () => ({ execute: async () => [{ affectedRows: 0 }, []], query: async () => [[], []] }),
    withMysqlAdvisoryLock: async (_pool, _name, task) => task(),
  },
  [path.join(mainDir, 'config/redis.js')]: { redis },
  [path.join(mainDir, 'utils/redisRateLimitStore.js')]: { createRedisRateLimitStore: () => ({}) },
  [require.resolve('express-rate-limit')]: Object.assign(() => (_req, _res, next) => next(), { ipKeyGenerator: (ip) => ip }),
  [path.join(mainDir, 'utils/oauthClientsDb.js')]: { recordEvent: async () => {}, grantVip: async () => {}, getCachedClients: () => [] },
  [path.join(mainDir, 'utils/oauthProviderTokens.js')]: {
    verifyDiscordAccessToken: async (token) => {
      if (!token.startsWith('discord-')) throw new Error('jeton refusé');
      return { id: token.slice(8), username: 'Test' };
    },
    verifyGoogleAccessToken: async () => { throw new Error('jeton refusé'); },
  },
  [path.join(mainDir, 'checkVip.js')]: { verifyAccessKey: async () => ({ vip: false }) },
  [path.join(mainDir, 'utils/vipDonations.js')]: {},
  [path.join(routesDir, 'sync.js')]: {
    USERS_DIR: path.join(mainDir, '__no_such_dir__'),
    readUserData: async (type, id) => structuredClone(users[`${type}:${id}`] || {}),
    writeUserData: async (type, id, data) => { users[`${type}:${id}`] = structuredClone(data); return true; },
    deleteProfileHistory: async () => {},
  },
};
for (const [resolved, exports] of Object.entries(stubs)) {
  require.cache[resolved] = { id: resolved, filename: resolved, loaded: true, exports };
}
const storagePath = path.join(mainDir, 'utils/oauthStorage.js');
const realStorage = require(storagePath);
require.cache[storagePath].exports = {
  ...realStorage,
  getAccessTokenRecord: async () => ({ clientId: 'test', userType: 'oauth', userId: '42', scopes: ['profile.list', 'profile.manage'] }),
};

let server;
let baseUrl;
test.before(async () => {
  const app = express();
  app.use(express.json());
  app.use('/api/profiles', require('../profiles'));
  app.use('/api/auth', require('../authRoutes'));
  app.use('/api/oauth', require('../oauth'));
  await new Promise((resolve) => { server = app.listen(0, '127.0.0.1', resolve); });
  baseUrl = `http://127.0.0.1:${server.address().port}/api`;
});
test.after(() => new Promise((resolve) => server.close(resolve)));

const profiles = () => [
  { id: ADULT, name: 'Camille', avatar: '/avatars/a.png', ageRestriction: 0, isDefault: true },
  { id: CHILD, name: 'Noé', avatar: '/avatars/b.png', ageRestriction: 7 },
];
test.beforeEach(() => {
  redis.reset();
  auth = { userType: 'oauth', userId: '42', authMethod: 'discord' };
  users = { 'oauth:42': { profiles: profiles() } };
});

async function call(method, url, body) {
  const response = await fetch(baseUrl + url, {
    method,
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer jeton' },
    body: body && JSON.stringify(body),
  });
  const data = await response.json();
  return { status: response.status, code: data.code, data };
}
const createCode = () => call('PUT', '/profiles/parental', { code: '0420' });
const stored = () => users['oauth:42'];
const child = () => stored().profiles.find((p) => p.id === CHILD);

test('la liste des profils dit si un code existe, sans son empreinte', async () => {
  assert.equal((await call('GET', '/profiles')).data.parentalCode, false);
  assert.equal((await createCode()).status, 200);
  const { data } = await call('GET', '/profiles');
  assert.equal(data.parentalCode, true);
  assert.ok(!JSON.stringify(data).includes(stored().parentalCode.hash));
});

test('sans connexion, le code ne peut être ni créé, ni essayé, ni retiré', async () => {
  auth = null;
  assert.equal((await createCode()).status, 401);
  assert.equal((await call('POST', '/profiles/parental/check', { parentalCode: '0420' })).status, 401);
  assert.equal((await call('DELETE', '/profiles/parental', { parentalCode: '0420' })).status, 401);
});

test('un code qui n’a pas quatre chiffres est refusé', async () => {
  assert.equal((await call('PUT', '/profiles/parental', { code: '12a4' })).status, 400);
  assert.equal(stored().parentalCode, undefined);
});

test('changer ou retirer le code demande le code actuel', async () => {
  await createCode();
  assert.deepEqual((await call('PUT', '/profiles/parental', { code: '2468' })).code, 'PARENTAL_CODE_REQUIRED');
  assert.deepEqual((await call('DELETE', '/profiles/parental', { parentalCode: '1111' })).code, 'PARENTAL_CODE_WRONG');
  assert.equal((await call('PUT', '/profiles/parental', { code: '2468', parentalCode: '0420' })).status, 200);
  assert.equal((await call('DELETE', '/profiles/parental', { parentalCode: '2468' })).status, 200);
  assert.equal(stored().parentalCode, undefined);
});

test('essayer le code : bon, faux, puis pause', async () => {
  await createCode();
  const check = (parentalCode) => call('POST', '/profiles/parental/check', { parentalCode });
  assert.equal((await check('0420')).status, 200);
  for (let i = 0; i < 4; i++) assert.deepEqual([(await check('1111')).code], ['PARENTAL_CODE_WRONG']);
  const wait = await check('1111');
  assert.deepEqual([wait.status, wait.code], [429, 'PARENTAL_CODE_WAIT']);
  assert.equal((await check('0420')).code, 'PARENTAL_CODE_WAIT');
});

// Mêmes règles par les deux chemins qui modifient les profils.
for (const base of ['/profiles', '/oauth/profiles']) {
  const added = { name: 'Zoé', avatar: '/avatars/c.png', ageRestriction: 7 };

  test(`${base} : sans code parental, rien ne change`, async () => {
    assert.ok((await call('POST', base, added)).status < 300);
    assert.equal((await call('PUT', `${base}/${CHILD}`, { ageRestriction: 0 })).status, 200);
    assert.equal((await call('DELETE', `${base}/${ADULT}`)).status, 200);
  });

  test(`${base} : lever une limite demande le code`, async () => {
    await createCode();
    for (const ageRestriction of [0, 12, 'inconnue']) {
      const refused = await call('PUT', `${base}/${CHILD}`, { ageRestriction });
      assert.deepEqual([refused.status, refused.code], [403, 'PARENTAL_CODE_REQUIRED']);
    }
    assert.equal(child().ageRestriction, 7);
    assert.equal((await call('PUT', `${base}/${CHILD}`, { ageRestriction: 12, parentalCode: '0420' })).status, 200);
    assert.equal(child().ageRestriction, 12);
  });

  test(`${base} : renommer ou resserrer la limite ne demande pas le code`, async () => {
    await createCode();
    assert.equal((await call('PUT', `${base}/${CHILD}`, { name: 'Noah', ageRestriction: 7 })).status, 200);
    assert.equal((await call('PUT', `${base}/${ADULT}`, { ageRestriction: 16 })).status, 200);
  });

  test(`${base} : ajouter un profil demande le code`, async () => {
    await createCode();
    assert.equal((await call('POST', base, added)).code, 'PARENTAL_CODE_REQUIRED');
    assert.equal(stored().profiles.length, 2);
    assert.ok((await call('POST', base, { ...added, parentalCode: '0420' })).status < 300);
    assert.equal(stored().profiles.length, 3);
  });

  test(`${base} : supprimer un profil demande le code`, async () => {
    await createCode();
    assert.equal((await call('DELETE', `${base}/${CHILD}`)).code, 'PARENTAL_CODE_REQUIRED');
    assert.equal(stored().profiles.length, 2);
    assert.equal((await call('DELETE', `${base}/${CHILD}`, { parentalCode: '0420' })).status, 200);
    assert.equal(stored().profiles.length, 1);
  });
}

const reset = (body) => call('POST', '/auth/parental/reset', { code: '2468', ...body });
const check = async (parentalCode) => (await call('POST', '/profiles/parental/check', { parentalCode })).status;

test('code oublié : se reconnecter au même compte permet d’en choisir un autre', async () => {
  await createCode();
  assert.equal((await reset({ provider: 'discord', access_token: 'discord-42' })).status, 200);
  assert.equal(await check('2468'), 200);
});

test('code oublié : un autre compte, un jeton refusé ou un code invalide ne changent rien', async () => {
  await createCode();
  assert.equal((await reset({ provider: 'discord', access_token: 'discord-43' })).status, 403);
  assert.equal((await reset({ provider: 'google', access_token: 'faux' })).status, 401);
  assert.equal((await reset({ provider: 'autre' })).status, 400);
  assert.equal((await reset({ provider: 'discord', access_token: 'discord-42', code: '12' })).status, 400);
  assert.equal(await check('0420'), 200);
});

test('code oublié : la session ouverte ne suffit pas, et une télé ne peut pas le faire', async () => {
  await createCode();
  assert.equal((await reset({ provider: 'discord' })).status, 400);
  auth = { ...auth, authMethod: 'tv' };
  assert.equal((await reset({ provider: 'discord', access_token: 'discord-42' })).status, 403);
});

test('code oublié : la phrase secrète du compte, sans créer de compte pour une autre phrase', async () => {
  auth = { userType: 'bip39', userId: PHRASE_USER, authMethod: 'bip39' };
  users = { [`bip39:${PHRASE_USER}`]: { profiles: profiles() } };
  await createCode();
  assert.equal((await reset({ provider: 'bip39', mnemonic: 'zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo wrong' })).status, 403);
  assert.equal((await reset({ provider: 'bip39', mnemonic: 'pas une phrase' })).status, 403);
  assert.deepEqual(Object.keys(users), [`bip39:${PHRASE_USER}`]);
  assert.equal((await reset({ provider: 'bip39', mnemonic: `  ${PHRASE.toUpperCase()} ` })).status, 200);
  assert.equal(await check('2468'), 200);
});
