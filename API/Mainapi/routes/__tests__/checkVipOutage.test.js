'use strict';

// Base en panne : une clé VIP n'est pas refusée pour autant. Le site et les
// télés l'effacent sur un refus, et la synchro la retire alors des profils.

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const express = require('express');

const mainDir = path.join(__dirname, '..', '..');
const KEY = 'VIP-ESSAI';
const row = { key_value: KEY, active: 1, expires_at: null, duree_validite: null };
const down = async () => { throw new Error('connect ECONNREFUSED'); };
const up = async (sql, [value]) => [sql.includes('LIKE') || value === KEY ? [row] : []];
let pool;

const stubs = {
  'mysqlPool.js': { getPool: () => pool },
  'middleware/auth.js': { isAdmin: (_req, _res, next) => next(), isUploaderOrAdmin: (_req, _res, next) => next() },
  'utils/embedExtraction.js': {},
  'utils/cacheManager.js': {},
  'utils/redisRateLimitStore.js': { createRedisRateLimitStore: () => undefined },
  'utils/downloadLinksHistory.js': {},
  'utils/adminIdentity.js': {},
  'utils/accountLinks.js': {},
  'routes/sync.js': {},
};
for (const [file, exports] of Object.entries(stubs)) {
  const resolved = path.join(mainDir, file);
  require.cache[resolved] = { id: resolved, filename: resolved, loaded: true, exports };
}
const limiter = require.resolve('express-rate-limit');
require.cache[limiter] = {
  id: limiter, filename: limiter, loaded: true,
  exports: Object.assign(() => (_req, _res, next) => next(), { ipKeyGenerator: (ip) => ip }),
};
const { verifyAccessKey, requireVip, invalidateAllVipCache } = require('../../checkVip');

let server;
let base;
test.before(async () => {
  const app = express();
  app.use(express.json());
  app.use('/api', require('../admin'));
  app.get('/reserve', requireVip, (_req, res) => res.json({ ok: true }));
  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});
test.after(() => server.close());
test.beforeEach((t) => {
  invalidateAllVipCache();
  t.mock.method(console, 'error', () => {});
  t.mock.method(console, 'warn', () => {});
});

const check = (key) => fetch(`${base}/api/check-vip`, { headers: { 'x-access-key': key } });
const enter = (code) => fetch(`${base}/api/verify-access-code`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code }),
});
const outages = { 'base en panne': { execute: down }, 'pool absent': null };

for (const [name, broken] of Object.entries(outages)) {
  test(`${name} : la vérification de clé répond 503, jamais « pas VIP »`, async () => {
    pool = broken;
    const checked = await check(KEY);
    assert.equal(checked.status, 503);
    assert.equal('vip' in await checked.json(), false);
    assert.equal((await enter(KEY)).status, 503);
  });

  test(`${name} : le VIP n'est ouvert à personne`, async () => {
    pool = broken;
    assert.equal((await verifyAccessKey(KEY)).vip, false);
    assert.equal((await fetch(`${base}/reserve`, { headers: { 'x-access-key': KEY } })).status, 403);
  });
}

test('panne pendant la recherche d’une clé mal tapée : 503, pas « code invalide »', async () => {
  pool = { execute: (sql, params) => (sql.includes('LIKE') ? down() : up(sql, params)) };
  assert.equal((await enter('VIP-ESSAl')).status, 503);
});

test('la panne n’est pas retenue : la clé remarche dès le retour de la base', async () => {
  pool = { execute: down };
  await check(KEY);
  pool = { execute: up };
  const checked = await check(KEY);
  assert.equal(checked.status, 200);
  assert.equal((await checked.json()).vip, true);
});

test('base en marche : un vrai refus reste un refus', async () => {
  pool = { execute: up };
  const unknown = await check('VIP-FAUX');
  assert.equal(unknown.status, 200);
  assert.equal((await unknown.json()).vip, false);
  assert.equal((await enter('VIP-FAUX')).status, 404);
  pool = { execute: async () => [[{ ...row, active: 0 }]] };
  assert.equal((await (await check('VIP-COUPEE')).json()).reason, 'key_inactive');
});
