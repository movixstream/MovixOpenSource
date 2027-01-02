const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');
const policy = require('../../utils/syncPolicy');
const { createAccountDataCache } = require('../../utils/accountDataCache');

// Compte à trois profils : la clé VIP posée sur l'un doit valoir pour tous.
async function fixture(t, profiles) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'movix-sync-vip-'));
  const usersDir = path.join(dir, 'data', 'users');
  const accountPath = policy.getUserDataFilePath({ usersDir }, 'oauth', 'user');
  const pathOf = id => policy.getProfileFilePath(usersDir, 'oauth', 'user', id);
  await fs.mkdir(path.dirname(pathOf('a')), { recursive: true });
  await fs.writeFile(accountPath, JSON.stringify({ profiles: Object.keys(profiles).map(id => ({ id, avatar: '/avatars/test.png' })) }));
  for (const [id, data] of Object.entries(profiles)) await fs.writeFile(pathOf(id), JSON.stringify(data));

  let serial = Promise.resolve();
  const filename = path.resolve(__dirname, '../sync.js');
  const localRequire = createRequire(filename);
  const module = { exports: {} };
  const failing = new Set();
  const failOr = read => async (file, ...args) => {
    if (failing.has(file)) throw Object.assign(new Error('EIO: i/o error'), { code: 'EIO' });
    return read(file, ...args);
  };
  const stubs = {
    fs: { ...require('node:fs'), promises: { ...fs, readFile: failOr(fs.readFile) } },
    '../middleware/auth': { getAuthIfValid: async req => req.auth },
    '../mysqlPool': {
      getPool: () => ({}),
      withMysqlAdvisoryLock: async (_pool, _name, task) => {
        const current = serial.then(task);
        serial = current.catch(() => {});
        return current;
      },
    },
    '../utils/accountDataCache': { readAccountData: failOr(createAccountDataCache().read) },
    '../utils/safeFile': {
      async safeWriteFile(target, data) { await fs.writeFile(target, data); return true; },
      async safeWriteJsonFile(target, data) { await fs.writeFile(target, JSON.stringify(data)); return true; },
    },
    'write-file-atomic': async (target, data) => { await fs.writeFile(target, data); },
    '../utils/discord': { logSyncErrorToDiscord: async () => {} },
    '../utils/redisRateLimitStore': { createRedisRateLimitStore: () => ({}) },
    'express-rate-limit': Object.assign(() => (_req, _res, next) => next(), { ipKeyGenerator: value => value }),
  };
  vm.runInNewContext(await fs.readFile(filename, 'utf8'), {
    module, exports: module.exports, __dirname: path.join(dir, 'routes'),
    require: request => request in stubs ? stubs[request] : localRequire(request),
    Buffer, structuredClone, setInterval, clearInterval, setTimeout, clearTimeout, setImmediate,
    process: { on() {} }, console: { log() {}, warn() {}, error() {} },
  }, { filename });
  const router = module.exports;

  async function request(profileId, ops) {
    const req = { headers: {}, auth: { userType: 'oauth', userId: 'user' }, body: { userType: 'oauth', userId: 'user', profileId, ops } };
    const res = { statusCode: 200, status(code) { this.statusCode = code; return this; }, json(data) { this.body = data; return this; } };
    const route = router.stack.find(layer => layer.route?.path === '/sync');
    for (const layer of route.route.stack) {
      let next = false;
      await layer.handle(req, res, () => { next = true; });
      if (!next) break;
    }
    // La recopie part en tâche de fond : lui laisser lire le disque entre deux verrous.
    for (let i = 0; i < 20; i++) { await new Promise(resolve => setTimeout(resolve, 5)); await serial; }
    return res;
  }

  t.after(async () => {
    await serial;
    await fs.rm(dir, { recursive: true, force: true });
  });
  return { request, router, failing, accountPath, pathOf, read: async id => JSON.parse(await fs.readFile(pathOf(id), 'utf8')) };
}

const VIP_OPS = [
  { op: 'set', key: 'access_code', value: 'KEY-1' },
  { op: 'set', key: 'access_code_expires', value: 'never' },
  { op: 'set', key: 'is_vip', value: 'true' },
];

test('une clé VIP posée sur un profil arrive dans tous les profils du compte', async t => {
  const f = await fixture(t, { a: {}, b: { user_language: 'fr' }, c: {} });
  const response = await f.request('a', VIP_OPS);
  assert.equal(response.statusCode, 200);
  for (const id of ['a', 'b', 'c']) {
    const data = await f.read(id);
    assert.equal(data.access_code, 'KEY-1');
    assert.equal(data.access_code_expires, 'never');
    assert.equal(data.is_vip, 'true');
  }
  assert.equal((await f.read('b')).user_language, 'fr');
});

test('retirer la clé ne retire ailleurs que la même clé', async t => {
  const vip = { access_code: 'KEY-1', access_code_expires: 'never', is_vip: 'true' };
  const other = { access_code: 'KEY-2', access_code_expires: 'never', is_vip: 'true' };
  const f = await fixture(t, { a: { ...vip }, b: { ...vip }, c: { ...other } });
  await f.request('a', [
    { op: 'remove', key: 'access_code' },
    { op: 'remove', key: 'access_code_expires' },
    { op: 'remove', key: 'is_vip' },
  ]);
  assert.equal((await f.read('b')).access_code, undefined);
  assert.equal((await f.read('c')).access_code, 'KEY-2');
});

test('une synchro sans clé VIP ne touche pas aux autres profils', async t => {
  const f = await fixture(t, { a: {}, b: { user_language: 'fr' } });
  await f.request('a', [{ op: 'set', key: 'user_language', value: 'en' }]);
  assert.deepEqual(await f.read('b'), { user_language: 'fr' });
});

test('une lecture ratée répond 503 et n’efface ni le profil ni le compte', async t => {
  const f = await fixture(t, { a: { user_language: 'fr' } });
  const set = [{ op: 'set', key: 'access_code_expires', value: 'never' }];
  for (const file of [f.pathOf('a'), f.accountPath]) {
    f.failing.add(file);
    assert.equal((await f.request('a', set)).statusCode, 503);
    f.failing.delete(file);
  }
  assert.deepEqual(await f.read('a'), { user_language: 'fr' });

  // La connexion relit puis réécrit le compte : elle ne doit pas recevoir `{}`.
  f.failing.add(f.accountPath);
  await assert.rejects(f.router.readUserData('oauth', 'user'), { statusCode: 503 });
});
