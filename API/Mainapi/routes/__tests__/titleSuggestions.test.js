const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const vm = require('node:vm');

async function fixture(answer) {
  const filename = path.resolve(__dirname, '../titleSuggestions.js');
  const module = { exports: {} };
  const cache = new Map();
  const urls = [];
  let handler;
  const stubs = {
    express: { Router: () => ({ get: (_path, _limit, fn) => { handler = fn; } }) },
    'express-rate-limit': Object.assign(() => null, { ipKeyGenerator: (ip) => ip }),
    axios: { get: async (url) => { urls.push(url); return { data: answer() }; } },
    '../config/redis': { memoryCache: { get: async (key) => cache.get(key), set: async (key, value) => { cache.set(key, value); } } },
    '../utils/redisRateLimitStore': { createRedisRateLimitStore: () => undefined },
  };
  vm.runInNewContext(await fs.readFile(filename, 'utf8'), {
    module, exports: module.exports, require: (request) => stubs[request], console: { warn() {} },
  }, { filename });
  const get = async (q) => {
    const res = { statusCode: 200, set() { return this; }, status(code) { this.statusCode = code; return this; }, json(data) { this.body = JSON.parse(JSON.stringify(data)); return this; } };
    await handler({ query: { q } }, res);
    return res;
  };
  return { get, urls, cache };
}

const PAGE = { d: [
  { id: 'tt0816692', qid: 'movie' }, { id: 'nm0634240' }, { id: 'tt1', qid: 'videoGame' },
  { id: '../x', qid: 'movie' }, { id: 'tt0903747', qid: 'tvSeries' },
] };

test('title-suggestions : films et séries seulement, puis servis par le cache', async () => {
  const f = await fixture(() => PAGE);
  assert.deepEqual((await f.get('  Inter ')).body, { ids: ['tt0816692', 'tt0903747'] });
  await f.get('inter');
  assert.deepEqual(f.urls, ['https://v3.sg.media-imdb.com/suggestion/x/inter.json']);
});

test('title-suggestions : la saisie reste un seul morceau de chemin', async () => {
  const f = await fixture(() => ({}));
  assert.deepEqual((await f.get('../a?b#c')).body, { ids: [] });
  assert.deepEqual(f.urls, ['https://v3.sg.media-imdb.com/suggestion/x/..%2Fa%3Fb%23c.json']);
});

test('title-suggestions : saisie trop courte ou double refusée', async () => {
  const f = await fixture(() => PAGE);
  for (const q of [undefined, ' a ', ['aa', 'bb']]) assert.equal((await f.get(q)).statusCode, 400);
  assert.deepEqual(f.urls, []);
});

test('title-suggestions : IMDb en panne = liste vide, pas gardée', async () => {
  const f = await fixture(() => { throw new Error('coupé'); });
  assert.deepEqual((await f.get('inter')).body, { ids: [] });
  assert.equal(f.cache.size, 0);
});
