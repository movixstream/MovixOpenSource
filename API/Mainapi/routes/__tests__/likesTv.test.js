const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const SECRET = 'secret-de-test-de-plus-de-32-caracteres';
process.env.JWT_SECRET = SECRET;
process.env.TURNSTILE_INVISIBLE_SECRETKEY = 'cle-de-test';
const express = require('express');
const jwt = require('jsonwebtoken');

// POST /api/likes : une télé reliée par code vote sans Turnstile. Le jeton signé,
// le contrôle Turnstile et la route sont les vrais ; base et Redis sont en mémoire.

let sessions = new Map();
let likes = [];
const sameVote = (params) => (l) => ['content_type', 'content_id', 'user_id', 'user_type'].every((key, i) => l[key] === params[i]);
const pool = {
  async execute(sql, params) {
    if (sql.includes('FROM user_sessions')) {
      const row = sessions.get(params[0]);
      return [row && row.user_id === params[1] && row.user_type === params[2] ? [row] : []];
    }
    if (sql.includes('FROM admins') || sql.startsWith('UPDATE user_sessions')) return [[]];
    if (sql.includes('COUNT(*)')) {
      const voteType = sql.includes("'dislike'") ? 'dislike' : 'like';
      return [[{ count: likes.filter((l) => l.content_type === params[0] && l.content_id === params[1] && l.vote_type === voteType).length }]];
    }
    if (sql.startsWith('SELECT')) return [likes.filter(sameVote(params))];
    if (sql.startsWith('DELETE FROM likes')) {
      likes = likes.filter((l) => !sameVote(params)(l));
      return [{}];
    }
    if (sql.startsWith('UPDATE likes')) {
      likes.filter(sameVote(params.slice(2))).forEach((l) => { l.vote_type = params[0]; });
      return [{}];
    }
    if (sql.startsWith('INSERT INTO likes')) {
      const [content_type, content_id, user_id, user_type, profile_id, vote_type] = params;
      likes.push({ content_type, content_id, user_id, user_type, profile_id, vote_type });
      return [{}];
    }
    throw new Error(`requête inattendue : ${sql}`);
  },
};

const mainDir = path.resolve(__dirname, '../..');
const stubs = {
  'mysqlPool.js': { getPool: () => pool },
  'config/redis.js': { redis: { set: async () => 'OK', del: async () => 1, get: async () => null } },
  'utils/accountDataCache.js': { readAccountData: async () => ({ profiles: [] }) },
};
const touched = [...Object.keys(stubs), 'middleware/auth.js', 'utils/turnstile.js', 'likesRoutes.js'].map((file) => path.join(mainDir, file));
const snapshots = touched.map((file) => [file, require.cache[file]]);
touched.forEach((file) => delete require.cache[file]);
for (const [file, exports] of Object.entries(stubs)) {
  const resolved = path.join(mainDir, file);
  require.cache[resolved] = { id: resolved, filename: resolved, loaded: true, exports };
}
const { issueJwt } = require('../../middleware/auth');
const likesRoutes = require('../../likesRoutes');

let server;
let url;
test.before(async () => {
  const app = express();
  app.use(express.json());
  app.use('/api/likes', likesRoutes);
  await new Promise((resolve) => { server = app.listen(0, '127.0.0.1', resolve); });
  url = `http://127.0.0.1:${server.address().port}/api/likes`;
});
test.after(async () => {
  await new Promise((resolve) => server.close(resolve));
  for (const [file, previous] of snapshots) {
    if (previous) require.cache[file] = previous;
    else delete require.cache[file];
  }
});
test.beforeEach(() => {
  likes = [];
  sessions = new Map([['s', { id: 's', user_id: 'camille', user_type: 'oauth', user_agent: 'Mozilla/5.0' }]]);
});

const tv = () => issueJwt('oauth', 'camille', 's', 'tv');
const browser = () => issueJwt('oauth', 'camille', 's', 'discord');
const vote = async (token, body = {}, headers = {}) => {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, ...headers },
    body: JSON.stringify({ contentType: 'movie', contentId: '603', voteType: 'like', profileId: 'p1', ...body }),
  });
  return { status: res.status, body: await res.json() };
};

test('télé reliée par code : vote accepté sans Turnstile', async () => {
  assert.deepEqual(await vote(tv()), { status: 200, body: { success: true, likes: 1, dislikes: 0, userVote: 'like' } });
  assert.equal((await vote(tv(), { contentType: 'tv', contentId: '1399', voteType: 'dislike' })).body.dislikes, 1);
});

test('navigateur sans jeton Turnstile : refusé', async () => {
  assert.equal((await vote(browser())).status, 400);
  assert.equal(likes.length, 0);
});

test('navigateur qui se dit télé : refusé', async () => {
  // Une connexion ordinaire avec ces en-têtes laisse une session marquée « tv ».
  Object.assign(sessions.get('s'), { user_agent: 'Movix TV', device: JSON.stringify({ version: 1, deviceType: 'tv' }) });
  const claims = { authMethod: 'tv', deviceType: 'tv', linkedTv: true };
  assert.equal((await vote(browser(), claims, { 'User-Agent': 'Movix TV AppleTV' })).status, 400);

  const payload = { sub: 'camille', userType: 'oauth', sessionId: 's', authMethod: 'tv' };
  assert.equal((await vote(jwt.sign(payload, 'une-autre-cle'))).status, 401);
  assert.equal(likes.length, 0);
});

test('télé dont la session est supprimée : refusée', async () => {
  sessions.clear();
  assert.equal((await vote(tv())).status, 401);
  assert.equal(likes.length, 0);
});

test('second vote identique : retiré, un seul vote par compte', async () => {
  await vote(tv());
  assert.deepEqual((await vote(tv(), { profileId: 'p2' })).body, { success: true, likes: 0, dislikes: 0, userVote: null });
  await vote(tv());
  assert.deepEqual((await vote(tv(), { voteType: 'dislike', profileId: 'p2' })).body, { success: true, likes: 0, dislikes: 1, userVote: 'dislike' });
  assert.equal(likes.length, 1);
});

test('télé : la dispense ne vaut que pour les films et les séries', async () => {
  for (const contentType of ['comment', 'reply', 'shared-list', 'live-tv', 'anime']) {
    assert.equal((await vote(tv(), { contentType })).status, 400, contentType);
  }
  assert.equal(likes.length, 0);
});
