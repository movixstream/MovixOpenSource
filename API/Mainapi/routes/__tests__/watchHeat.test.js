const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');

const BUCKETS = 100;
const columnOf = (index) => `b${String(index).padStart(2, '0')}`;

// Ligne de watch_heat : 600 lectures partout, une scène revue en 70-71.
function rowWithPeak() {
  const row = {};
  for (let index = 0; index < BUCKETS; index += 1) row[columnOf(index)] = 600;
  row.b70 = 1100;
  row.b71 = 1100;
  return row;
}

async function fixture({ row = null, pool = true, poolFails = false } = {}) {
  const filename = path.resolve(__dirname, '../watchHeat.js');
  const localRequire = createRequire(filename);
  const module = { exports: {} };
  const cache = new Map();
  const selects = [];
  const fakePool = {
    async execute(sql, params) {
      if (poolFails) throw new Error('base coupée');
      selects.push([...params]);
      return [row ? [row] : []];
    },
  };
  const passThrough = () => (req, res, next) => next();
  const stubs = {
    'express-rate-limit': Object.assign(passThrough, { ipKeyGenerator: (ip) => ip }),
    '../config/redis': {
      memoryCache: {
        async get(key) { return cache.get(key); },
        async set(key, value) { cache.set(key, JSON.parse(JSON.stringify(value))); },
      },
    },
    '../mysqlPool': { getPool: () => (pool ? fakePool : null) },
    '../utils/redisRateLimitStore': { createRedisRateLimitStore: () => undefined },
  };
  vm.runInNewContext(await fs.readFile(filename, 'utf8'), {
    module, exports: module.exports, __dirname: path.dirname(filename),
    require: request => request in stubs ? stubs[request] : localRequire(request),
    console: { log() {}, warn() {}, error() {} },
  }, { filename });
  const route = module.exports.stack.find(layer => layer.route?.path === '/watch-heat/:type/:tmdbId');

  async function get(type, tmdbId, query = {}) {
    const req = { params: { type, tmdbId }, query, headers: {}, ip: '127.0.0.1' };
    const res = {
      statusCode: 200,
      headers: {},
      set(name, value) { this.headers[name] = value; return this; },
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
  return { get, cache, selects };
}

test('watch-heat : la courbe d’un épisode, lue une fois puis servie par le cache', async () => {
  const f = await fixture({ row: rowWithPeak() });

  const first = await f.get('tv', '1399', { season: '1', episode: '2' });
  assert.equal(first.statusCode, 200);
  assert.equal(first.body.curve.length, BUCKETS);
  assert.equal(Math.max(...first.body.curve), 1);
  // Hors de la scène revue : la ligne « comme autour » (BASELINE_HEIGHT).
  assert.equal(first.body.curve[20], 0.25);
  assert.equal(first.headers['Cache-Control'], 'private, max-age=300');

  const second = await f.get('tv', '1399', { season: '1', episode: '2' });
  assert.deepEqual(second.body, first.body);
  assert.deepEqual(f.selects, [['tv', 1399, 1, 2]]);
});

test('watch-heat : pas de ligne = pas de courbe, gardé en cache aussi ; un film se lit en 0/0', async () => {
  const f = await fixture();

  assert.deepEqual((await f.get('movie', '603')).body, { curve: null });
  assert.deepEqual((await f.get('movie', '603')).body, { curve: null });
  assert.deepEqual(f.selects, [['movie', 603, 0, 0]]);
  assert.deepEqual([...f.cache.keys()], ['watch-heat:v1:movie:603:0:0']);
});

test('watch-heat : paramètres invalides refusés sans toucher la base', async () => {
  const f = await fixture({ row: rowWithPeak() });

  for (const [type, id, query] of [
    ['live-tv', 'tf1.fr', {}],
    ['movie', 'abc', {}],
    ['movie', '0', {}],
    ['tv', '1399', {}],
    ['tv', '1399', { season: '1' }],
    ['anime', '37854', { season: '1', episode: '-3' }],
  ]) {
    const res = await f.get(type, id, query);
    assert.equal(res.statusCode, 400, `${type}/${id}`);
    assert.equal(res.body.curve, null);
  }
  assert.deepEqual(f.selects, []);
});

test('watch-heat : base absente ou en panne = pas de courbe, sans erreur ni mise en cache', async () => {
  for (const options of [{ pool: false }, { poolFails: true }]) {
    const f = await fixture(options);
    const res = await f.get('movie', '603');
    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.body, { curve: null });
    assert.equal(res.headers['Cache-Control'], 'no-store');
    assert.equal(f.cache.size, 0);
  }
});
