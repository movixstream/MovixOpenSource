const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const vm = require('node:vm');
const jwt = require('jsonwebtoken');
const { createRequire } = require('node:module');

const SECRET = 'secret-de-test';
const YEAR = new Date().getFullYear();

// Faux pool : nombre de lignes par table et par compte ; un DELETE … LIMIT n
// en retire au plus n, comme MySQL.
function fakePool(counts) {
  const rows = new Map(Object.entries(counts));
  const statements = [];
  const params = [];
  return {
    rows,
    statements,
    params,
    async execute(sql, values) {
      const text = sql.replace(/\s+/g, ' ').trim();
      statements.push(text);
      // Copie : les paramètres viennent du contexte vm.
      params.push([...values]);
      const match = /^DELETE FROM (wrapped_\w+) WHERE user_id = \? LIMIT (\d+)$/.exec(text);
      if (!match) throw new Error(`requête inattendue : ${text}`);
      const key = `${match[1]}:${values[0]}`;
      const removed = Math.min(rows.get(key) || 0, Number(match[2]));
      rows.set(key, (rows.get(key) || 0) - removed);
      return [{ affectedRows: removed }];
    },
  };
}

function fakeRedis(keys = []) {
  const store = new Map(keys.map(key => [key, '{}']));
  const counters = new Map();
  return {
    status: 'ready',
    store,
    // Limite de débit : le script Lua compte les demandes de la fenêtre.
    async eval(script, count, key) {
      const value = (counters.get(key) || 0) + 1;
      counters.set(key, value);
      return value;
    },
    async ttl() { return 60; },
    async del(key) { return store.delete(key) ? 1 : 0; },
    async get(key) { return store.get(key) ?? null; },
    async set(key, value) { store.set(key, value); return 'OK'; },
  };
}

async function fixture({ counts = {}, redis = null, profiles = [{ id: 'profile-one' }, { id: 'profile-two' }], profilesFail = false, sessionRevoked = false } = {}) {
  const filename = path.resolve(__dirname, '../../wrappedRoutes.js');
  const localRequire = createRequire(filename);
  const module = { exports: {} };
  const stubs = {
    './middleware/auth': { getAuthIfValid: async () => (sessionRevoked ? null : { userId: 'user', userType: 'oauth' }) },
    './utils/wrappedTimeBudget': { takeWrappedTime: async ({ requestedSeconds }) => requestedSeconds },
    './utils/referralProgress': { creditRefereeWatch: async () => 'ignored' },
    './utils/tmdbCache': { fetchTmdbDetails: async () => null },
    './utils/wrappedCommunity': { fetchWrappedCommunity: async () => null },
    './utils/wrappedStory': { buildRace: () => null, buildFormatWinners: () => null, buildEras: () => null },
    './utils/wrappedEnrichment': { runBudgetedBatches: async () => [] },
    './routes/sync': {
      async readAccountProfiles() {
        if (profilesFail) throw new Error('profils indisponibles');
        return profiles;
      },
    },
  };
  vm.runInNewContext(await fs.readFile(filename, 'utf8'), {
    module, exports: module.exports, __dirname: path.dirname(filename),
    require: request => request in stubs ? stubs[request] : localRequire(request),
    Buffer, setTimeout, clearTimeout, setInterval, clearInterval, AbortController,
    process: { env: { JWT_SECRET: SECRET } },
    console: { log() {}, warn() {}, error() {} },
  }, { filename });
  const pool = fakePool(counts);
  module.exports.initWrappedRoutes(pool, redis);
  const route = module.exports.router.stack.find(layer => layer.route?.path === '/data' && layer.route.methods.delete);
  const token = jwt.sign({ sub: 'user', userType: 'oauth', sessionId: 's' }, SECRET, { algorithm: 'HS256' });

  async function remove({ authorization = `Bearer ${token}` } = {}) {
    const req = { headers: authorization ? { authorization } : {}, body: {}, query: {} };
    const res = {
      statusCode: 200,
      set() { return this; },
      status(code) { this.statusCode = code; return this; },
      json(data) { this.body = JSON.parse(JSON.stringify(data)); return this; },
    };
    for (const layer of route.route.stack) {
      let next = false;
      await layer.handle(req, res, () => { next = true; });
      if (!next) break;
    }
    return res;
  }
  return { pool, remove };
}

test('wrapped/data : efface toutes les lignes du compte du jeton, dans les deux tables', async () => {
  const f = await fixture({ counts: {
    'wrapped_viewing_data:user': 12, 'wrapped_pages_data:user': 3,
    'wrapped_viewing_data:other': 7, 'wrapped_pages_data:other': 2,
  } });
  const res = await f.remove();

  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body, { success: true, deleted: { viewing: 12, pages: 3 } });
  assert.equal(f.pool.rows.get('wrapped_viewing_data:user'), 0);
  assert.equal(f.pool.rows.get('wrapped_pages_data:user'), 0);
  // Les autres comptes restent intacts ; l'identifiant passe toujours en paramètre.
  assert.equal(f.pool.rows.get('wrapped_viewing_data:other'), 7);
  assert.equal(f.pool.rows.get('wrapped_pages_data:other'), 2);
  assert.ok(f.pool.params.every(values => values.length === 1 && values[0] === 'user'));
});

test('wrapped/data : un gros compte est effacé par paquets de 5 000 lignes', async () => {
  const f = await fixture({ counts: { 'wrapped_viewing_data:user': 12001 } });
  const res = await f.remove();

  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body.deleted, { viewing: 12001, pages: 0 });
  assert.equal(f.pool.statements.filter(sql => sql.includes('wrapped_viewing_data')).length, 3);
});

test('wrapped/data : au-delà du nombre de paquets permis, la réponse dit que c\'est incomplet', async () => {
  const f = await fixture({ counts: { 'wrapped_viewing_data:user': 2_000_001 } });
  const res = await f.remove();

  assert.equal(res.statusCode, 202);
  assert.equal(res.body.success, false);
  assert.equal(res.body.deleted.viewing, 2_000_000);
  assert.equal(f.pool.rows.get('wrapped_viewing_data:user'), 1);
});

test('wrapped/data : vide le cache des récaps du compte, tous ses profils et toutes les années', async () => {
  const keys = [];
  for (let year = 2024; year <= YEAR; year += 1) {
    for (const profile of ['all', 'profile-one', 'profile-two']) keys.push(`wrapped:gen:v4:oauth:user-${profile}-${year}`);
  }
  const foreign = `wrapped:gen:v4:oauth:other-all-${YEAR}`;
  const redis = fakeRedis([...keys, foreign]);
  const f = await fixture({ redis });

  assert.equal((await f.remove()).statusCode, 200);
  assert.deepEqual([...redis.store.keys()].filter(key => key.startsWith('wrapped:gen:')), [foreign]);
});

test('wrapped/data : profils illisibles, les lignes et le cache « all » sont quand même effacés', async () => {
  const redis = fakeRedis([`wrapped:gen:v4:oauth:user-all-${YEAR}`]);
  const f = await fixture({ redis, profilesFail: true, counts: { 'wrapped_viewing_data:user': 1 } });
  const res = await f.remove();

  assert.equal(res.statusCode, 200);
  assert.equal(f.pool.rows.get('wrapped_viewing_data:user'), 0);
  assert.equal(redis.store.has(`wrapped:gen:v4:oauth:user-all-${YEAR}`), false);
});

test('wrapped/data : sans jeton ou avec une session révoquée, rien n\'est effacé', async () => {
  const anonymous = await fixture({ counts: { 'wrapped_viewing_data:user': 4 } });
  assert.equal((await anonymous.remove({ authorization: null })).statusCode, 401);
  assert.equal(anonymous.pool.statements.length, 0);

  const revoked = await fixture({ counts: { 'wrapped_viewing_data:user': 4 }, sessionRevoked: true });
  assert.equal((await revoked.remove()).statusCode, 401);
  assert.equal(revoked.pool.statements.length, 0);
});

test('wrapped/data : au plus 5 demandes par minute et par compte', async () => {
  const f = await fixture({ redis: fakeRedis() });
  for (let i = 0; i < 5; i += 1) assert.equal((await f.remove()).statusCode, 200);
  assert.equal((await f.remove()).statusCode, 429);
});
