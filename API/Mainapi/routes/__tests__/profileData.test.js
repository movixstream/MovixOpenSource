const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');

// Lecture d'un profil : le code dit aux télés si un envoi est refusé pour de bon ou à refaire.
async function read(profileId, readUserData) {
  const filename = path.resolve(__dirname, '../profiles.js');
  const localRequire = createRequire(filename);
  const module = { exports: {} };
  const stubs = {
    '../middleware/auth': { getAuthIfValid: async () => ({ userType: 'oauth', userId: 'user' }) },
    '../mysqlPool': { getPool: () => ({}) },
    './sync': { startOperation() {}, endOperation() {}, readUserData, readProfileData: async () => ({ watched_tv: '[]' }) },
  };
  vm.runInNewContext(fs.readFileSync(filename, 'utf8'), {
    module, exports: module.exports, __dirname: path.dirname(filename), process, Buffer, setTimeout, clearTimeout,
    require: (request) => (request in stubs ? stubs[request] : localRequire(request)),
    console: { log() {}, warn() {}, error() {} },
  }, { filename });
  const res = { statusCode: 200, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } };
  const route = module.exports.stack.find((layer) => layer.route?.path === '/:profileId/data');
  await route.route.stack[0].handle({ params: { profileId }, query: {}, headers: {} }, res, () => {});
  return res;
}
const account = async () => ({ profiles: [{ id: 'a' }] });

test('profil présent : ses données', async () => {
  const res = await read('a', account);
  assert.equal(res.statusCode, 200);
  assert.deepEqual({ ...res.body.data }, { watched_tv: '[]' });
});

test('profil supprimé : 404, pas une panne', async () => {
  assert.equal((await read('b', account)).statusCode, 404);
});

test('panne de lecture : 500, la télé réessaiera', async () => {
  assert.equal((await read('a', async () => { throw new Error('EIO'); })).statusCode, 500);
});
