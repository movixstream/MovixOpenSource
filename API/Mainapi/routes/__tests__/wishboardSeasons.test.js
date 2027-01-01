const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs').promises;
const path = require('node:path');

process.env.JWT_SECRET = 'secret-de-test';
const express = require('express');
const jwt = require('jsonwebtoken');

// POST /api/wishboard : chaque saison cochée devient une demande, un envoi compte
// pour une seule demande dans la limite, et « toute la série » n'a qu'une écriture.

const mainDir = path.resolve(__dirname, '../..');
const stubs = {
  'checkVip.js': { verifyAccessKey: async () => ({ vip: false }) },
  'utils/tmdbCache.js': { searchTmdb: async () => null },
  'utils/turnstile.js': { verifyTurnstileFromRequest: async () => ({ valid: true }) },
  'utils/adminIdentity.js': { resolveAdminIdentity: async () => null },
};
const snapshots = Object.entries(stubs).map(([file, exports]) => {
  const resolved = path.join(mainDir, file);
  const previous = require.cache[resolved];
  require.cache[resolved] = { id: resolved, filename: resolved, loaded: true, exports };
  return [resolved, previous];
});
const { createWishboardRouter } = require('../../wishboardRoutes');

let rows = [];
let history = [];
let sends = 0;
// Table en mémoire : elle répond aux seules requêtes de la création.
const pool = {
  async execute(sql, params) {
    if (sql.includes('FROM user_sessions')) return [[{ id: 's' }]];
    if (sql.includes('COUNT(')) {
      const mine = rows.filter((r) => r.profile_id === params[0]);
      const count = sql.includes('DISTINCT') ? new Set(mine.map((r) => `${r.tmdb_id}-${r.media_type}-${r.created_at}`)).size : mine.length;
      return [[{ count }]];
    }
    if (sql.startsWith('INSERT INTO wishboard_requests')) {
      const first = rows.length + 1;
      const created_at = ++sends;
      for (let i = 0; i < params.length; i += 7) {
        const [user_id, profile_id, tmdb_id, media_type, season_number] = params.slice(i, i + 5);
        rows.push({ id: rows.length + 1, user_id, profile_id, tmdb_id, media_type, season_number, created_at });
      }
      return [{ insertId: first }];
    }
    if (sql.startsWith('INSERT INTO wishboard_status_history')) {
      history.push(params[0]);
      return [{ insertId: history.length }];
    }
    if (sql.includes('FROM wishboard_requests')) return [rows.filter((r) => r.tmdb_id === params[0] && r.media_type === params[1])];
    throw new Error(`requête inattendue : ${sql}`);
  },
};

let server;
let url;
const readFile = fs.readFile;
test.before(async () => {
  fs.readFile = async (file, ...rest) =>
    String(file).endsWith(path.join('users', 'camille.json')) ? JSON.stringify({ profiles: [{ id: 'p1' }, { id: 'p2' }] }) : readFile(file, ...rest);
  const app = express();
  app.use(express.json());
  app.use('/api/wishboard', createWishboardRouter(pool, null));
  await new Promise((resolve) => { server = app.listen(0, '127.0.0.1', resolve); });
  url = `http://127.0.0.1:${server.address().port}/api/wishboard`;
});
test.after(async () => {
  fs.readFile = readFile;
  await new Promise((resolve) => server.close(resolve));
  for (const [resolved, previous] of snapshots) {
    if (previous) require.cache[resolved] = previous;
    else delete require.cache[resolved];
  }
});
test.beforeEach(() => { rows = []; history = []; });

const token = jwt.sign({ sub: 'camille', userType: 'oauth', sessionId: 's' }, 'secret-de-test');
const ask = (body, profile = 'p1') =>
  fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, 'X-Profile-ID': profile },
    body: JSON.stringify({ tmdb_id: 1399, media_type: 'tv', ...body }),
  });
const seasons = () => rows.map((r) => r.season_number);

test('garde toutes les saisons cochées, chacune avec son historique', async () => {
  assert.equal((await ask({ season_numbers: [3, 1, 2, 3] })).status, 201);
  assert.deepEqual(seasons(), [1, 2, 3]);
  assert.deepEqual(history, [1, 2, 3]);
});

test('un envoi de plusieurs saisons compte pour une seule demande', async () => {
  await ask({ season_numbers: [1, 2] });
  const second = await ask({ tmdb_id: 1396 });
  assert.equal(second.status, 429);
  assert.match((await second.json()).error, /1 demande/);
});

test('n’ajoute que les saisons pas encore demandées', async () => {
  await ask({ season_numbers: [1] });
  assert.equal((await ask({ season_numbers: [1, 2] }, 'p2')).status, 201);
  assert.deepEqual(seasons(), [1, 2]);
});

test('refuse quand toutes les saisons sont déjà demandées', async () => {
  await ask({ season_numbers: [1, 2] });
  const again = await ask({ season_numbers: [2] }, 'p2');
  assert.equal(again.status, 409);
  assert.equal((await again.json()).existing_id, 2);
});

test('« Série » et « Toutes les saisons » sont la même demande', async () => {
  await ask({ season_numbers: [0] });
  assert.deepEqual(seasons(), [null]);
  assert.equal((await ask({ season_numbers: null }, 'p2')).status, 409);
});

test('reconnaît une ancienne demande enregistrée avec la saison 0', async () => {
  rows.push({ id: 1, profile_id: 'ancien', tmdb_id: 1399, media_type: 'tv', season_number: 0, created_at: 0 });
  assert.equal((await ask({})).status, 409);
});

test('accepte encore un seul numéro et refuse une saison invalide', async () => {
  assert.equal((await ask({ season_number: 4 })).status, 201);
  assert.deepEqual(seasons(), [4]);
  assert.equal((await ask({ season_numbers: ['x'] }, 'p2')).status, 400);
});
