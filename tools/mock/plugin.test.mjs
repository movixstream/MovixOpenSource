import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MOCK_ENV, mockMiddleware, rewriteTmdbUrls, shouldRewrite } from './plugin.mjs';
import { handleMainApi } from './mainApi.mjs';

test('les variables fictives pointent vers le serveur local', () => {
  assert.deepEqual(MOCK_ENV, {
    VITE_SITE_URL: 'http://localhost:3000',
    VITE_TMDB_API_KEY: 'donnees-fictives',
    VITE_MAIN_API: '/__mock/main',
    VITE_PROXIES_EMBED_API: '/__mock/proxies',
    VITE_ANALYTICS_PROVIDER: 'none',
  });
});

test('les deux hôtes TMDB sont réécrits vers le serveur local', () => {
  assert.equal(rewriteTmdbUrls("fetch('https://api.themoviedb.org/3/movie/1')"), "fetch('/__mock/tmdb/3/movie/1')");
  assert.equal(rewriteTmdbUrls('const IMG = "https://image.tmdb.org/t/p/w500";'), 'const IMG = "/__mock/img/t/p/w500";');
  assert.equal(
    rewriteTmdbUrls('`https://image.tmdb.org/t/p/w500${path}`'),
    '`/__mock/img/t/p/w500${path}`',
  );
});

test('le reste du code est laissé tel quel', () => {
  const site = "'https://www.themoviedb.org/movie/1'";
  const regex = String.raw`/^https:\/\/api\.themoviedb\.org\//`;
  assert.equal(rewriteTmdbUrls(site), site);
  assert.equal(rewriteTmdbUrls(regex), regex);
});

test('seuls les modules de src sont réécrits, chemins Windows compris', () => {
  assert.equal(shouldRewrite('C:/r/src/a.tsx?v=1', 'C:/r/src'), true);
  assert.equal(shouldRewrite('C:\\r\\src\\a.tsx', 'C:/r/src'), true);
  assert.equal(shouldRewrite('C:/r/src/a.tsx', 'C:\\r\\src'), true);
  assert.equal(shouldRewrite('C:/r/node_modules/x/src/a.js', 'C:/r/src'), false);
  assert.equal(shouldRewrite('C:/r/src2/a.ts', 'C:/r/src'), false);
});

test('une route de l’API principale non simulée répond 404', () => {
  const { status, body } = handleMainApi('GET', '/api/inconnu');
  assert.equal(status, 404);
  assert.equal(typeof body.error, 'string');
});

function call(url) {
  const res = {
    statusCode: 200,
    headers: {},
    setHeader(name, value) { this.headers[name.toLowerCase()] = value; },
    end(body) { this.body = body; },
  };
  let nextCalled = false;
  mockMiddleware({ method: 'GET', url }, res, () => { nextCalled = true; });
  return { res, nextCalled };
}

test('le middleware sert TMDB en JSON', () => {
  const { res, nextCalled } = call('/__mock/tmdb/3/configuration');
  assert.equal(nextCalled, false);
  assert.equal(res.statusCode, 200);
  assert.match(res.headers['content-type'], /^application\/json/);
  assert.ok(JSON.parse(res.body).images);
});

test('le middleware sert les images quelle que soit la taille demandée', () => {
  for (const size of ['w500', 'original']) {
    const { res } = call(`/__mock/img/t/p/${size}/poster-m1001.svg`);
    assert.equal(res.headers['content-type'], 'image/svg+xml');
    assert.match(res.body, /width="500" height="750"/);
  }
});

test('le middleware répond pour l’API principale et le proxy', () => {
  assert.equal(call('/__mock/main/api/inconnu').res.statusCode, 404);
  assert.equal(call('/__mock/proxies/api/inconnu').res.statusCode, 404);
});

test('le middleware laisse passer le reste', () => {
  assert.equal(call('/src/main.tsx').nextCalled, true);
});

test('le middleware marque les routes TMDB non simulées, pas les identifiants absents', () => {
  assert.equal(call('/__mock/tmdb/3/inconnu').res.headers['x-mock-unknown-route'], '1');
  assert.equal(call('/__mock/tmdb/3/movie/550').res.headers['x-mock-unknown-route'], undefined);
  assert.equal(call('/__mock/main/api/inconnu').res.headers['x-mock-unknown-route'], '1');
});
