const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');
const policy = require('../../utils/syncPolicy');
const historyImport = require('../../utils/historyImport');
const { createAccountDataCache } = require('../../utils/accountDataCache');

// Les objets créés dans le contexte `vm` n'ont pas le même prototype.
const plain = value => JSON.parse(JSON.stringify(value));

function progress(position, duration, timestamp) {
  return JSON.stringify({ position, duration, timestamp });
}

// Même chargement `vm` que syncPerformance.test.js, avec un faux magasin
// d'historique injecté à la place de la base.
async function fixture(t, profile, { historyStore, ensureImported } = {}) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'movix-sync-history-'));
  const usersDir = path.join(dir, 'data', 'users');
  const accountPath = policy.getUserDataFilePath({ usersDir }, 'oauth', 'user');
  const profilePath = policy.getProfileFilePath(usersDir, 'oauth', 'user', 'profile-one');
  await fs.mkdir(path.dirname(profilePath), { recursive: true });
  await fs.writeFile(accountPath, JSON.stringify({ profiles: [{ id: 'profile-one', avatar: '/avatars/test.png' }] }));
  await fs.writeFile(profilePath, JSON.stringify(profile));
  const locks = new Map();
  const warnings = [];
  const imports = [];
  let writes = 0;
  const accountCache = createAccountDataCache();
  const filename = path.resolve(__dirname, '../sync.js');
  const localRequire = createRequire(filename);
  const module = { exports: {} };
  const stubs = {
    '../middleware/auth': { getAuthIfValid: async req => req.auth },
    '../mysqlPool': {
      getPool: () => ({}),
      // Un verrou par nom, comme GET_LOCK.
      withMysqlAdvisoryLock: async (_pool, name, task) => {
        const previous = locks.get(name) || Promise.resolve();
        const current = previous.then(task);
        locks.set(name, current.catch(() => {}));
        return current;
      },
    },
    '../utils/accountDataCache': { readAccountData: accountCache.read },
    '../utils/safeFile': {
      async safeWriteFile(target, data) { writes++; await fs.writeFile(target, data); return true; },
      async safeWriteJsonFile(target, data) { await fs.writeFile(target, JSON.stringify(data)); return true; },
    },
    // Écritures faites sous le verrou du profil (sans verrou Redis).
    'write-file-atomic': async (target, data) => { writes++; await fs.writeFile(target, data); },
    '../utils/discord': { logSyncErrorToDiscord: async () => {} },
    '../utils/redisRateLimitStore': { createRedisRateLimitStore: () => ({}) },
    '../utils/historyStore': { createHistoryStore: () => ({ isFinishedConverted: async () => true, airedEpisodes: async () => new Map(), listAdvanced: async () => [], saveWatchlistOnce: async () => {}, ...historyStore }) },
    '../utils/mediaStore': { createDefaultMediaStore: () => ({}) },
    '../utils/historyImport': {
      ...historyImport,
      ensureImported: ensureImported || (async (...args) => { imports.push(args); return 'already'; }),
    },
    'express-rate-limit': Object.assign(() => (_req, _res, next) => next(), { ipKeyGenerator: value => value }),
  };
  vm.runInNewContext(await fs.readFile(filename, 'utf8'), {
    module, exports: module.exports, __dirname: path.join(dir, 'routes'),
    require: request => request in stubs ? stubs[request] : localRequire(request),
    Buffer, structuredClone, setInterval, clearInterval, setTimeout, clearTimeout,
    process: { on() {} },
    console: { log() {}, warn(...args) { warnings.push(args.join(' ')); }, error() {} },
  }, { filename });
  const router = module.exports;
  async function request(ops) {
    const req = { headers: {}, auth: { userType: 'oauth', userId: 'user' }, body: { userType: 'oauth', userId: 'user', profileId: 'profile-one', ops } };
    const res = { statusCode: 200, status(code) { this.statusCode = code; return this; }, json(data) { this.body = JSON.parse(JSON.stringify(data)); return this; } };
    const route = router.stack.find(layer => layer.route?.path === '/sync');
    for (const layer of route.route.stack) {
      let next = false;
      await layer.handle(req, res, () => { next = true; });
      if (!next) break;
    }
    return res;
  }
  async function get() {
    const req = {
      headers: {}, auth: { userType: 'oauth', userId: 'user' },
      params: { userType: 'oauth', userId: 'user', profileId: 'profile-one' },
    };
    const res = { statusCode: 200, status(code) { this.statusCode = code; return this; }, json(data) { this.body = JSON.parse(JSON.stringify(data)); return this; } };
    const route = router.stack.find(layer => layer.route?.path === '/sync/:userType/:userId/:profileId?');
    await route.route.stack[0].handle(req, res, () => {});
    return res;
  }
  async function settle() {
    // Le travail lancé en arrière-plan lit le disque : un délai, pas seulement
    // quelques tours de boucle.
    for (let i = 0; i < 5; i++) await new Promise(resolve => setTimeout(resolve, 10));
    await Promise.all(locks.values());
  }
  t.after(async () => {
    await settle();
    await fs.rm(dir, { recursive: true, force: true });
  });
  return { router, request, get, settle, warnings, imports, writes: () => writes, read: async () => JSON.parse(await fs.readFile(profilePath, 'utf8')) };
}

function recordingStore({ failWith = null } = {}) {
  const calls = { recordProgress: [], touch: [], hideAll: [], addMarks: [], removeMarks: [] };
  return {
    calls,
    async addMarks(owner, marks) {
      if (failWith) throw failWith;
      calls.addMarks.push(...marks.map(mark => `${mark.mediaType}:${mark.tmdbId}:${mark.season}:${mark.episode}`));
      return marks.length;
    },
    async removeMarks(owner, marks) {
      if (failWith) throw failWith;
      calls.removeMarks.push(...marks.map(mark => `${mark.mediaType}:${mark.tmdbId}:${mark.season}:${mark.episode}`));
      return marks.length;
    },
    async hideAll(owner) {
      if (failWith) throw failWith;
      calls.hideAll.push(owner);
      return 0;
    },
    async recordProgress(owner, entry, options) {
      if (failWith) throw failWith;
      calls.recordProgress.push({ owner, entry, options });
    },
    async touch(owner, entry) {
      if (failWith) throw failWith;
      calls.touch.push({ owner, entry });
    },
  };
}

test('un set sur progress_550 est recopié une fois dans l’historique', async t => {
  t.mock.method(console, 'warn', () => {});
  const store = recordingStore();
  const f = await fixture(t, { user_language: 'fr' }, { historyStore: store });
  const value = progress(42, 100, '2026-10-16T10:00:00.000Z');

  const response = await f.request([{ op: 'set', key: 'progress_550', value }]);
  await f.settle();

  assert.equal(response.statusCode, 200);
  assert.equal(store.calls.recordProgress.length, 1);
  assert.deepEqual(plain(store.calls.recordProgress[0].owner), { userType: 'oauth', userId: 'user', profileId: 'profile-one' });
  assert.deepEqual(store.calls.recordProgress[0].entry, {
    mediaType: 'movie', tmdbId: 550, season: 0, episode: 0,
    position: 42, duration: 100, updatedAt: new Date('2026-10-16T10:00:00.000Z'),
  });
  // L'import reçoit les données d'avant les ops, sous son propre verrou.
  assert.equal(f.imports.length, 1);
  const [, , owner, readProfileData] = f.imports[0];
  assert.deepEqual(plain(owner), { userType: 'oauth', userId: 'user', profileId: 'profile-one' });
  assert.deepEqual(plain(await readProfileData('oauth', 'user', 'profile-one')), { user_language: 'fr' });
});

test('lecture en cours : la position est recopiée, la ligne « Reprendre » seulement quand elle peut changer', async t => {
  t.mock.method(console, 'warn', () => {});
  const store = recordingStore();
  const f = await fixture(t, {
    progress_550: progress(600, 3600, '2026-10-19T10:00:00.000Z'),
    progress_tv_1399_s1_e1: progress(100, 3600, '2026-10-19T09:00:00.000Z'),
  }, { historyStore: store });

  // Même film, 30 s plus tard : la ligne pointe déjà ce film.
  await f.request([{ op: 'set', key: 'progress_550', value: progress(630, 3600, '2026-10-19T10:00:30.000Z') }]);
  // Nouvel épisode : la ligne de la série doit bouger.
  await f.request([{ op: 'set', key: 'progress_tv_1399_s1_e2', value: progress(40, 3600, '2026-10-19T10:01:00.000Z') }]);
  // Envoi qui touche aussi continueWatching : aucune ligne laissée de côté.
  await f.request([
    { op: 'set', key: 'progress_550', value: progress(660, 3600, '2026-10-19T10:01:00.000Z') },
    { op: 'set', key: 'continueWatching', value: JSON.stringify({ movies: [{ id: 550 }], tv: [] }) },
  ]);
  // Même position 10 s plus tard (pause) : rien à recopier.
  await f.request([{ op: 'set', key: 'progress_550', value: progress(660, 3600, '2026-10-19T10:01:10.000Z') }]);
  await f.settle();

  const calls = store.calls.recordProgress.map(({ entry, options }) => [`${entry.mediaType}:${entry.tmdbId}:${entry.season}:${entry.episode}`, entry.position, options?.refreshHistory]);
  assert.deepEqual(calls, [
    ['movie:550:0:0', 630, false],
    ['tv:1399:1:2', 40, undefined],
    ['movie:550:0:0', 660, undefined],
  ]);
});

test('une marque « Déjà vu » synchronisée passe par le magasin (ops réelles du site : arrayAdd / arrayRemove / objPatch)', async t => {
  t.mock.method(console, 'warn', () => {});
  const store = recordingStore();
  const f = await fixture(t, {
    watched_movie: JSON.stringify([{ id: 13, type: 'movie' }]),
    watched_episodes_tv_1399: JSON.stringify({ S1E1: true }),
  }, { historyStore: store });

  // Mêmes ops que computeArrayDiffOps / computeObjectPatch de src/App.tsx.
  const response = await f.request([
    { op: 'arrayRemove', key: 'watched_movie', value: { id: 13, type: 'movie' } },
    { op: 'arrayAdd', key: 'watched_movie', value: { id: 550, type: 'movie', title: 'Fight Club', poster_path: '', addedAt: '2026-10-16T08:00:00.000Z' } },
    { op: 'objPatch', key: 'watched_episodes_tv_1399', delta: { set: { S1E2: true }, remove: ['S1E1'] } },
  ]);
  await f.settle();

  assert.equal(response.statusCode, 200);
  assert.deepEqual(store.calls.addMarks.sort(), ['movie:550:0:0', 'tv:1399:1:2']);
  assert.deepEqual(store.calls.removeMarks.sort(), ['movie:13:0:0', 'tv:1399:1:1']);
  assert.equal(store.calls.recordProgress.length + store.calls.touch.length, 0);
});

test('fin de lecture : le serveur pose « Vu » dans le fichier, en base et dans la réponse, une seule fois', async t => {
  t.mock.method(console, 'warn', () => {});
  const store = recordingStore();
  const f = await fixture(t, { progress_550: progress(3000, 6000, '2026-10-19T10:00:00.000Z') }, { historyStore: store });

  const response = await f.request([{ op: 'set', key: 'progress_550', value: progress(5760, 6000, '2026-10-19T11:00:00.000Z') }]);
  await f.settle();
  assert.equal(response.statusCode, 200);
  assert.deepEqual(response.body.marked, [{ mediaType: 'movie', tmdbId: 550, addedAt: '2026-10-19T11:00:00.000Z' }]);
  assert.deepEqual(JSON.parse((await f.read()).watched_movie).map(entry => entry.id), [550]);
  assert.deepEqual(store.calls.addMarks, ['movie:550:0:0']);

  // Retiré à la main, puis progression renvoyée à 99 % : le « Vu » ne revient pas.
  await f.request([{ op: 'arrayRemove', key: 'watched_movie', value: { id: 550, type: 'movie' } }]);
  const again = await f.request([{ op: 'set', key: 'progress_550', value: progress(5940, 6000, '2026-10-19T11:01:00.000Z') }]);
  await f.settle();
  assert.equal(again.body.marked, undefined);
  assert.deepEqual(JSON.parse((await f.read()).watched_movie), []);
});

test('fin de lecture : une marque qui dépasserait la taille d’une valeur n’est pas posée, la synchro répond 200', async t => {
  t.mock.method(console, 'warn', () => {});
  const store = recordingStore();
  // Liste juste sous 256 Kio : une entrée de plus la ferait retirer du fichier.
  const watched = JSON.stringify([{ id: 13, type: 'movie', title: 'x'.repeat(policy.SYNC_LIMITS.maxStringValueBytes - 100) }]);
  const f = await fixture(t, { watched_movie: watched }, { historyStore: store });

  const response = await f.request([{ op: 'set', key: 'progress_550', value: progress(6000, 6000, '2026-10-19T11:00:00.000Z') }]);
  await f.settle();
  assert.equal(response.statusCode, 200);
  assert.equal(response.body.marked, undefined);
  const saved = await f.read();
  assert.equal(saved.watched_movie, watched);
  assert.ok(saved.progress_550);
  assert.deepEqual(store.calls.addMarks, []);
});

// Magasin à état pour les marques : ajout lent (le miroir hors verrou
// arrivait après le retrait suivant), retrait et remplacement immédiats.
function markStateStore() {
  const marks = new Set();
  const key = mark => `${mark.mediaType}:${mark.tmdbId}:${mark.season}:${mark.episode}`;
  return {
    marks,
    async addMarks(owner, list) {
      await new Promise(resolve => setTimeout(resolve, 30));
      for (const mark of list) marks.add(key(mark));
      return list.length;
    },
    async removeMarks(owner, list) {
      for (const mark of list) marks.delete(key(mark));
      return list.length;
    },
    async replaceMarks(owner, list) {
      marks.clear();
      for (const mark of list) marks.add(key(mark));
      return list.length;
    },
    async recordProgress() {},
    async touch() {},
    async hide() {},
    async hideAll() { return 0; },
  };
}

test('deux POST, marquer puis démarquer : la base finit démarquée, quel que soit le délai d’écriture', async t => {
  t.mock.method(console, 'warn', () => {});
  const store = markStateStore();
  const f = await fixture(t, { watched_movie: '[]' }, { historyStore: store });

  const marked = await f.request([{ op: 'arrayAdd', key: 'watched_movie', value: { id: 550, type: 'movie' } }]);
  const unmarked = await f.request([{ op: 'arrayRemove', key: 'watched_movie', value: { id: 550, type: 'movie' } }]);
  await f.settle();
  await new Promise(resolve => setTimeout(resolve, 60));

  assert.equal(marked.statusCode, 200);
  assert.equal(unmarked.statusCode, 200);
  assert.deepEqual([...store.marks], []);
});

test('marques écrites sous le verrou de synchro : une erreur du magasin ne fait pas échouer la synchro', async t => {
  const warnings = [];
  t.mock.method(console, 'warn', (...args) => { warnings.push(args.join(' ')); });
  const f = await fixture(t, { watched_movie: '[]' }, { historyStore: recordingStore({ failWith: new Error('SQL en panne') }) });
  const response = await f.request([{ op: 'arrayAdd', key: 'watched_movie', value: { id: 550, type: 'movie' } }]);
  // Échec logué avant la réponse : l'écriture a bien été attendue sous le verrou.
  assert.equal(response.statusCode, 200);
  assert.ok(warnings.some(line => line.includes('[HISTORY]') && line.includes('watched_movie')));
});

test('ensureProfileMarks : marques recalées une fois par profil et par worker, retentées après un échec', async t => {
  t.mock.method(console, 'warn', () => {});
  const store = markStateStore();
  let replaces = 0;
  let failNext = true;
  const replace = store.replaceMarks;
  store.replaceMarks = async (...args) => {
    replaces++;
    if (failNext) { failNext = false; throw new Error('SQL en panne'); }
    return replace(...args);
  };
  const f = await fixture(t, { watched_movie: JSON.stringify([{ id: 13, type: 'movie' }]) }, { historyStore: store });
  const owner = { userType: 'oauth', userId: 'user', profileId: 'profile-one' };

  // Échec : faux, logué, rien de retenu.
  assert.equal(await f.router.ensureProfileMarks(owner), false);
  assert.ok(f.warnings.some(line => line.includes('[HISTORY]')));
  // Appel suivant : nouvel essai, réussi.
  assert.equal(await f.router.ensureProfileMarks(owner), true);
  assert.deepEqual([...store.marks], ['movie:13:0:0']);
  // Ensuite : déjà vérifié, plus de relecture.
  assert.equal(await f.router.ensureProfileMarks(owner), true);
  assert.equal(replaces, 2);
});

test('ancienne clé watched_tv_episodes : recalée avec les autres, retrait ignoré si l’épisode reste marqué ailleurs', async t => {
  t.mock.method(console, 'warn', () => {});
  const store = markStateStore();
  const legacy = (id, season, episode) => ({ id, type: 'tv', title: 'S', poster_path: '', episodeInfo: { season, episode }, addedAt: '2026-01-10T20:00:00.000Z' });
  const f = await fixture(t, {
    watched_tv_episodes: JSON.stringify([legacy(1399, 1, 1), legacy(94605, 2, 3)]),
    watched_episodes_tv_1399: JSON.stringify({ S1E1: true, S1E2: true }),
  }, { historyStore: store });
  const owner = { userType: 'oauth', userId: 'user', profileId: 'profile-one' };

  await f.router.resyncProfileMarks(owner);
  assert.deepEqual([...store.marks].sort(), ['tv:1399:1:1', 'tv:1399:1:2', 'tv:94605:2:3']);

  // Retrait de l'ancienne clé (comme le site, arrayRemove) : S1E1 reste
  // marqué par watched_episodes_tv_1399, 94605 S2E3 part.
  await f.request([
    { op: 'arrayRemove', key: 'watched_tv_episodes', value: legacy(1399, 1, 1) },
    { op: 'arrayRemove', key: 'watched_tv_episodes', value: legacy(94605, 2, 3) },
  ]);
  await f.settle();
  assert.deepEqual([...store.marks].sort(), ['tv:1399:1:1', 'tv:1399:1:2']);
});

test('deleteTitleFromProfile : fichier nettoyé et base effacée sous le verrou ; un recalage ne fait pas revenir le titre', async t => {
  t.mock.method(console, 'warn', () => {});
  const store = markStateStore();
  const deleted = [];
  store.deleteTitle = async (owner, mediaType, tmdbId) => { deleted.push(`${mediaType}:${tmdbId}`); };
  const f = await fixture(t, {
    user_language: 'fr',
    progress_tv_1399_s1_e1: progress(10, 100, '2026-10-10T10:00:00.000Z'),
    progress_550: progress(10, 100, '2026-10-10T10:00:00.000Z'),
    continueWatching: JSON.stringify({ movies: [{ id: 550 }], tv: [{ id: 1399, currentEpisode: { season: 1, episode: 1 } }] }),
    watched_tv: JSON.stringify([{ id: 1399, type: 'tv' }]),
    watched_episodes_tv_1399: JSON.stringify({ S1E1: true }),
    watched_tv_episodes: JSON.stringify([{ id: 1399, type: 'tv', episodeInfo: { season: 1, episode: 2 } }]),
    watched_movie: JSON.stringify([{ id: 550, type: 'movie' }]),
  }, { historyStore: store });
  const owner = { userType: 'oauth', userId: 'user', profileId: 'profile-one' };

  await f.router.deleteTitleFromProfile(owner, 'tv', 1399);

  const saved = await f.read();
  assert.deepEqual(Object.keys(saved).sort(), ['continueWatching', 'progress_550', 'user_language', 'watched_movie', 'watched_tv', 'watched_tv_episodes']);
  assert.deepEqual(JSON.parse(saved.continueWatching), { movies: [{ id: 550 }], tv: [] });
  assert.deepEqual(JSON.parse(saved.watched_tv), []);
  assert.deepEqual(JSON.parse(saved.watched_tv_episodes), []);
  assert.deepEqual(deleted, ['tv:1399']);

  // Recalage des marques depuis le fichier : rien ne revient pour 1399.
  await f.router.resyncProfileMarks(owner);
  assert.deepEqual([...store.marks], ['movie:550:0:0']);

  // Titre absent du fichier : pas d'écriture, la base est quand même nettoyée.
  const writesBefore = f.writes();
  await f.router.deleteTitleFromProfile(owner, 'tv', 1399);
  assert.equal(f.writes(), writesBefore);
  assert.deepEqual(deleted, ['tv:1399', 'tv:1399']);
});

test('unmarkProfileSeries : « Vu » de la série retiré du fichier et de la base, épisodes gardés', async t => {
  const store = markStateStore();
  const f = await fixture(t, {
    user_language: 'fr',
    watched_tv: JSON.stringify([{ id: 1399, type: 'tv' }, { id: 42, type: 'tv' }]),
    watched_episodes_tv_1399: JSON.stringify({ S1E1: true }),
  }, { historyStore: store });
  const owner = { userType: 'oauth', userId: 'user', profileId: 'profile-one' };
  await f.router.resyncProfileMarks(owner);

  await f.router.unmarkProfileSeries(owner, new Map([[1399, '2026-10-16']]));

  assert.deepEqual(JSON.parse((await f.read()).watched_tv), [{ id: 42, type: 'tv' }]);
  assert.deepEqual([...store.marks].sort(), ['tv:1399:1:1', 'tv:42:0:0']);
  // Déjà retirée : pas de réécriture.
  const writesBefore = f.writes();
  await f.router.unmarkProfileSeries(owner, new Map([[1399, '2026-10-16']]));
  assert.equal(f.writes(), writesBefore);
});

// Magasin à état pour la suppression : titres présents en base, écritures
// de progression retenues par une barrière.
function titleStateStore() {
  const titles = new Set();
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const store = {
    titles,
    release: () => release(),
    gated: true,
    async recordProgress(owner, entry) {
      if (store.gated) await gate;
      titles.add(`${entry.mediaType}:${entry.tmdbId}`);
    },
    async touch(owner, entry) { titles.add(`${entry.mediaType}:${entry.tmdbId}`); },
    async hide() {},
    async hideAll() { return 0; },
    async addMarks() { return 0; },
    async removeMarks() { return 0; },
    async replaceMarks() { return { added: 0, removed: 0 }; },
    async deleteTitle(owner, mediaType, tmdbId) { titles.delete(`${mediaType}:${tmdbId}`); },
  };
  return store;
}

test('suppression pendant un miroir de synchro en cours : le titre ne revient pas', async t => {
  t.mock.method(console, 'warn', () => {});
  const store = titleStateStore();
  const f = await fixture(t, { user_language: 'fr' }, { historyStore: store });
  const owner = { userType: 'oauth', userId: 'user', profileId: 'profile-one' };

  // POST : le miroir (lancé sans attente) reste bloqué dans recordProgress.
  await f.request([{ op: 'set', key: 'progress_tv_1399_s1_e1', value: progress(10, 100, '2026-10-16T10:00:00.000Z') }]);
  // Le miroir finit 50 ms après le début de la suppression (bien après son
  // DELETE sans attente).
  setTimeout(() => store.release(), 50);
  await f.router.deleteTitleFromProfile(owner, 'tv', 1399);
  await new Promise(resolve => setTimeout(resolve, 80));
  await f.settle();

  assert.equal(store.titles.has('tv:1399'), false);
});

test('suppression pendant un import en tâche de fond : le titre ne revient pas', async t => {
  t.mock.method(console, 'warn', () => {});
  const store = titleStateStore();
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const f = await fixture(t, { progress_tv_1399_s1_e1: progress(10, 100, '2026-10-10T10:00:00.000Z') }, {
    historyStore: store,
    // Import lent qui réécrit la progression (données d'avant la suppression).
    ensureImported: async (_pool, historyStore, who) => {
      await gate;
      store.gated = false;
      await historyStore.recordProgress(who, { mediaType: 'tv', tmdbId: 1399, season: 1, episode: 1, position: 10, duration: 100, updatedAt: new Date() });
      return 'imported';
    },
  });
  const owner = { userType: 'oauth', userId: 'user', profileId: 'profile-one' };

  await f.request([{ op: 'set', key: 'user_language', value: 'fr' }]);
  setTimeout(release, 50);
  await f.router.deleteTitleFromProfile(owner, 'tv', 1399);
  await new Promise(resolve => setTimeout(resolve, 80));
  await f.settle();

  assert.equal(store.titles.has('tv:1399'), false);
  assert.equal('progress_tv_1399_s1_e1' in await f.read(), false);
});

test('suppression sur un profil de plus de 600 clés : élagage si l’import est fait, sinon 413 et fichier intact', async t => {
  t.mock.method(console, 'warn', () => {});
  const owner = { userType: 'oauth', userId: 'user', profileId: 'profile-one' };
  const big = () => {
    const profile = { watched_movie: JSON.stringify([{ id: 550, type: 'movie' }]), progress_550: progress(10, 100, 1_600_000_000_000) };
    for (let i = 1; i <= 620; i++) profile[`progress_${100000 + i}`] = progress(10, 100, 1_700_000_000_000 + i * 1000);
    return profile;
  };

  const done = await fixture(t, big(), { historyStore: titleStateStore(), ensureImported: async () => 'already' });
  await done.router.deleteTitleFromProfile(owner, 'movie', 550);
  const saved = await done.read();
  assert.ok(Object.keys(saved).length <= 550);
  assert.equal('progress_550' in saved, false);
  assert.deepEqual(JSON.parse(saved.watched_movie), []);

  for (const status of ['failed', 'deferred']) {
    const blocked = await fixture(t, big(), { historyStore: titleStateStore(), ensureImported: async () => status });
    await assert.rejects(blocked.router.deleteTitleFromProfile(owner, 'movie', 550), (error) => error.status === 413);
    const untouched = await blocked.read();
    assert.equal(Object.keys(untouched).length, 622, status);
    assert.ok('progress_550' in untouched);
  }
});

test('import : les marques viennent du fichier relu sous le verrou de synchro (resyncProfileMarks)', async t => {
  t.mock.method(console, 'warn', () => {});
  const store = markStateStore();
  store.marks.add('movie:550:0:0'); // marque périmée en base
  const f = await fixture(t, {
    watched_movie: JSON.stringify([{ id: 13, type: 'movie' }]),
    watched_episodes_tv_1399: JSON.stringify({ S1E1: true }),
  }, { historyStore: store });
  const owner = { userType: 'oauth', userId: 'user', profileId: 'profile-one' };

  // Import lancé par une synchro : la resynchronisation des marques est
  // passée à ensureImported (lancée seulement après un import réussi).
  await f.request([{ op: 'set', key: 'user_language', value: 'fr' }]);
  await f.settle();
  assert.equal(typeof f.imports[0][4].afterImport, 'function');

  // Resynchro et retrait concurrent : les deux passent par le verrou, la
  // base suit le fichier final.
  await Promise.all([
    f.router.resyncProfileMarks(owner),
    f.request([{ op: 'arrayRemove', key: 'watched_movie', value: { id: 13, type: 'movie' } }]),
  ]);
  await f.settle();
  assert.deepEqual([...store.marks].sort(), ['tv:1399:1:1']);

  // Dans l'autre ordre aussi.
  await Promise.all([
    f.request([{ op: 'objPatch', key: 'watched_episodes_tv_1399', delta: { set: { S1E2: true } } }]),
    f.router.resyncProfileMarks(owner),
  ]);
  await f.settle();
  assert.deepEqual([...store.marks].sort(), ['tv:1399:1:1', 'tv:1399:1:2']);
});

test('désactiver l’historique (remove continueWatching + réglage à true) vide la rangée du serveur', async t => {
  t.mock.method(console, 'warn', () => {});
  const store = recordingStore();
  const f = await fixture(t, {
    settings_disable_history: 'false',
    continueWatching: JSON.stringify({ movies: [{ id: 550 }] }),
  }, { historyStore: store });

  const response = await f.request([
    { op: 'set', key: 'settings_disable_history', value: 'true' },
    { op: 'remove', key: 'continueWatching' },
  ]);
  await f.settle();

  assert.equal(response.statusCode, 200);
  assert.equal(store.calls.hideAll.length, 1);
  assert.deepEqual(plain(store.calls.hideAll[0]), { userType: 'oauth', userId: 'user', profileId: 'profile-one' });
});

test('deleteProfileHistory efface l’historique du profil et n’échoue jamais', async t => {
  const deleted = [];
  const f = await fixture(t, {}, {
    historyStore: { async deleteProfile(owner) { deleted.push(plain(owner)); } },
  });
  await f.router.deleteProfileHistory('oauth', 'user', 'profile-one');
  assert.deepEqual(deleted, [{ userType: 'oauth', userId: 'user', profileId: 'profile-one' }]);

  const failing = await fixture(t, {}, {
    historyStore: { async deleteProfile() { throw new Error('SQL en panne'); } },
  });
  await assert.doesNotReject(failing.router.deleteProfileHistory('oauth', 'user', 'profile-one'));
});

test('un magasin d’historique qui lève ne change pas la réponse 200', async t => {
  t.mock.method(console, 'warn', () => {});
  const store = recordingStore({ failWith: new Error('SQL en panne') });
  const f = await fixture(t, { user_language: 'fr' }, {
    historyStore: store,
    ensureImported: async () => { throw new Error('import en panne'); },
  });

  const response = await f.request([{ op: 'set', key: 'progress_550', value: progress(42, 100, '2026-10-16T10:00:00.000Z') }]);
  await f.settle();

  assert.equal(response.statusCode, 200);
  assert.equal(response.body.success, true);
  assert.deepEqual(await f.read(), { user_language: 'fr', progress_550: progress(42, 100, '2026-10-16T10:00:00.000Z') });
  assert.ok(f.warnings.some(line => line.includes('[HISTORY]')), 'l’échec de l’import est logué');
});

test('un profil de 600 clés accepte une nouvelle clé : les plus vieilles progress_* sont élaguées', async t => {
  t.mock.method(console, 'warn', () => {});
  const store = recordingStore();
  const profile = {};
  for (let i = 1; i <= 600; i++) profile[`progress_${i}`] = progress(10, 100, 1_700_000_000_000 + i * 1000);
  const f = await fixture(t, profile, { historyStore: store });

  const response = await f.request([{ op: 'set', key: 'user_language', value: 'en' }]);
  await f.settle();

  assert.equal(response.statusCode, 200);
  assert.equal(response.body.stats.profileKeyCount, 550);
  const saved = await f.read();
  assert.equal(Object.keys(saved).length, 550);
  assert.equal(saved.user_language, 'en');
  assert.equal(saved.progress_51, undefined);
  assert.ok(saved.progress_52);
  assert.ok(saved.progress_600);
});

test('un fichier déjà au-delà de 600 clés est élagué à la lecture au lieu de répondre 413', async t => {
  t.mock.method(console, 'warn', () => {});
  const store = recordingStore();
  const profile = {};
  for (let i = 1; i <= 620; i++) profile[`progress_${i}`] = progress(10, 100, 1_700_000_000_000 + i * 1000);
  const f = await fixture(t, profile, { historyStore: store });

  const response = await f.request([]);
  await f.settle();

  assert.equal(response.statusCode, 200);
  assert.equal(Object.keys(await f.read()).length, 550);
  // L'import reçoit le profil complet, d'avant l'élagage.
  const [, , , readProfileData] = f.imports[0];
  assert.equal(Object.keys(await readProfileData()).length, 620);
});

test('un GET sur un fichier de 620 clés répond 200 sans jamais réécrire le fichier élagué', async t => {
  t.mock.method(console, 'warn', () => {});
  const profile = {};
  for (let i = 1; i <= 620; i++) profile[`progress_${i}`] = progress(10, 100, 1_700_000_000_000 + i * 1000);
  const f = await fixture(t, profile, { historyStore: recordingStore() });

  const response = await f.get();
  await f.settle();

  assert.equal(response.statusCode, 200);
  assert.equal(Object.keys(response.body.data).filter(key => key.startsWith('progress_')).length, 550);
  assert.equal(f.writes(), 0);
  assert.equal(Object.keys(await f.read()).length, 620);
});

test('import en échec : pas d’élagage, la limite répond 413 comme avant et le fichier reste entier', async t => {
  t.mock.method(console, 'warn', () => {});
  const profile = {};
  for (let i = 1; i <= 600; i++) profile[`progress_${i}`] = progress(10, 100, 1_700_000_000_000 + i * 1000);
  const f = await fixture(t, profile, {
    historyStore: recordingStore(),
    ensureImported: async () => 'failed',
  });

  const response = await f.request([{ op: 'set', key: 'user_language', value: 'en' }]);
  await f.settle();

  assert.equal(response.statusCode, 413);
  assert.equal(response.body.code, 'TOO_MANY_KEYS');
  assert.equal(f.writes(), 0);
  assert.equal(Object.keys(await f.read()).length, 600);
});

test('import remis à plus tard (aucune place) : pas d’élagage non plus', async t => {
  t.mock.method(console, 'warn', () => {});
  const profile = {};
  for (let i = 1; i <= 620; i++) profile[`progress_${i}`] = progress(10, 100, 1_700_000_000_000 + i * 1000);
  const f = await fixture(t, profile, {
    historyStore: recordingStore(),
    ensureImported: async () => 'deferred',
  });

  const response = await f.request([]);
  await f.settle();

  assert.equal(response.statusCode, 413);
  assert.equal(f.writes(), 0);
  assert.equal(Object.keys(await f.read()).length, 620);
});

// Magasin d'un profil jamais converti : film 550 et épisode S1E2 finis autrefois.
function convertibleStore() {
  const state = { converted: false, marks: [] };
  return {
    state,
    ...recordingStore(),
    async isFinishedConverted() { return state.converted; },
    async setFinishedConverted() { state.converted = true; },
    async listFinishedWithoutMark() {
      return [
        { mediaType: 'movie', tmdbId: 550, season: 0, episode: 0, markedAt: new Date('2026-10-01T10:00:00.000Z') },
        { mediaType: 'tv', tmdbId: 1399, season: 1, episode: 2, markedAt: null },
      ];
    },
    async replaceMarks(_owner, marks) { state.marks = marks.map(mark => `${mark.mediaType}:${mark.tmdbId}:${mark.season}:${mark.episode}`).sort(); },
  };
}

const markOwner = { userType: 'oauth', userId: 'user', profileId: 'profile-one' };

test('anciens titres finis : convertis en « Vu » une seule fois, un « Vu » retiré ensuite ne revient pas', async t => {
  t.mock.method(console, 'warn', () => {});
  const store = convertibleStore();
  const f = await fixture(t, { user_language: 'fr' }, { historyStore: store });

  assert.equal(await f.router.ensureProfileMarks(markOwner), true);
  let file = await f.read();
  assert.deepEqual(JSON.parse(file.watched_movie).map(entry => [entry.id, entry.addedAt]), [[550, '2026-10-01T10:00:00.000Z']]);
  assert.deepEqual(JSON.parse(file.watched_episodes_tv_1399), { S1E2: true });
  assert.deepEqual(store.state.marks, ['movie:550:0:0', 'tv:1399:1:2']);

  await f.request([{ op: 'arrayRemove', key: 'watched_movie', value: { id: 550, type: 'movie' } }]);
  await f.router.resyncProfileMarks(markOwner);
  file = await f.read();
  assert.deepEqual(JSON.parse(file.watched_movie), []);
});

test('conversion au-delà des limites du profil : fichier intact, retentée plus tard', async t => {
  t.mock.method(console, 'warn', () => {});
  const store = convertibleStore();
  const watched = JSON.stringify([{ id: 13, type: 'movie', title: 'x'.repeat(policy.SYNC_LIMITS.maxStringValueBytes - 100) }]);
  const f = await fixture(t, { watched_movie: watched }, { historyStore: store });

  assert.equal(await f.router.ensureProfileMarks(markOwner), false);
  assert.equal(store.state.converted, false);
  assert.equal(f.writes(), 0);
  assert.deepEqual(store.state.marks, ['movie:13:0:0']);
});

test('conversion d’un profil plein de clés : les plus vieilles progress_* laissent la place', async t => {
  t.mock.method(console, 'warn', () => {});
  const store = convertibleStore();
  const profile = Object.fromEntries(Array.from({ length: 600 }, (_, i) => [`progress_${i + 1}`, progress(1, 100, new Date(1e12 + i).toISOString())]));
  const f = await fixture(t, profile, { historyStore: store });

  assert.equal(await f.router.ensureProfileMarks(markOwner), true);
  const file = await f.read();
  assert.ok(file.watched_movie && file.watched_episodes_tv_1399);
  assert.equal(file.progress_1, undefined);
  assert.ok(file.progress_600);
});

test('lecteur web : « Vu » posé dans le fichier et en base au passage de 95 %, jamais si l’historique est désactivé', async t => {
  t.mock.method(console, 'warn', () => {});
  const viewing = { contentType: 'anime', contentId: '1399', seasonNumber: 1, episodeNumber: 2 };
  const store = { ...recordingStore(), viewingStep: async () => 'finished' };
  const f = await fixture(t, { user_language: 'fr' }, { historyStore: store });
  await f.router.markFinishedViewing(markOwner, viewing, 30);
  assert.deepEqual(JSON.parse((await f.read()).watched_episodes_tv_1399), { S1E2: true });
  assert.deepEqual(store.calls.addMarks, ['tv:1399:1:2']);

  const before = await fixture(t, { user_language: 'fr' }, { historyStore: { ...recordingStore(), viewingStep: async () => null } });
  await before.router.markFinishedViewing(markOwner, viewing, 30);
  assert.equal(before.writes(), 0);

  const off = await fixture(t, { settings_disable_history: 'true' }, { historyStore: { ...recordingStore(), viewingStep: async () => 'finished' } });
  await off.router.markFinishedViewing(markOwner, viewing, 30);
  assert.equal(off.writes(), 0);
});

const ep = (episode, airedOn) => ({ season: 1, episode, airedOn });

test('série cochée puis décochée : ses épisodes suivent, dans le fichier, en base et dans la réponse', async t => {
  t.mock.method(console, 'warn', () => {});
  const store = { ...recordingStore(), airedEpisodes: async (_owner, ids) => new Map(ids.map(id => [id, [ep(1, '2026-10-01'), ep(2, '2026-10-08')]])) };
  const f = await fixture(t, { user_language: 'fr' }, { historyStore: store });
  const entry = { id: 1399, type: 'tv', title: 'GoT', poster_path: '', addedAt: '2026-10-16T08:00:00.000Z' };

  const ticked = await f.request([{ op: 'arrayAdd', key: 'watched_tv', value: entry }]);
  assert.deepEqual(ticked.body.marked, [1, 2].map(episode => ({ mediaType: 'tv', tmdbId: 1399, season: 1, episode })));
  assert.deepEqual(JSON.parse((await f.read()).watched_episodes_tv_1399), { S1E1: true, S1E2: true });
  assert.deepEqual(store.calls.addMarks, ['tv:1399:0:0', 'tv:1399:1:1', 'tv:1399:1:2']);

  const unticked = await f.request([{ op: 'arrayRemove', key: 'watched_tv', value: entry }]);
  assert.deepEqual(unticked.body.unmarked, [1, 2].map(episode => ({ mediaType: 'tv', tmdbId: 1399, season: 1, episode })));
  assert.equal((await f.read()).watched_episodes_tv_1399, undefined);
  assert.deepEqual(store.calls.removeMarks.sort(), ['tv:1399:0:0', 'tv:1399:1:1', 'tv:1399:1:2']);
});

test('dernier épisode regardé : la série devient « Vu » ; TMDB en panne : la synchro répond quand même', async t => {
  t.mock.method(console, 'warn', () => {});
  let down = true;
  const store = { ...recordingStore(), async airedEpisodes(_owner, ids) {
    if (down) throw new Error('TMDB en panne');
    return new Map(ids.map(id => [id, [ep(1, '2026-10-01'), ep(2, '2026-10-08')]]));
  } };
  const f = await fixture(t, { user_language: 'fr' }, { historyStore: store });
  const first = await f.request([{ op: 'set', key: 'progress_tv_1399_s1_e1', value: progress(2900, 3000, '2026-10-19T10:00:00.000Z') }]);
  assert.equal(first.statusCode, 200);
  assert.equal(first.body.marked.length, 1);
  down = false;
  const last = await f.request([{ op: 'set', key: 'progress_tv_1399_s1_e2', value: progress(2900, 3000, '2026-10-19T11:00:00.000Z') }]);
  assert.deepEqual(last.body.marked.map(mark => [mark.tmdbId, mark.episode ?? 'série']), [[1399, 2], [1399, 'série']]);
  assert.deepEqual(JSON.parse((await f.read()).watched_tv).map(entry => entry.id), [1399]);
});

test('nouvel épisode sorti : la lecture de l’historique retire le « Vu » de la série, une vérification par heure', async t => {
  t.mock.method(console, 'warn', () => {});
  const asked = [];
  const store = { ...markStateStore(), async airedEpisodes(_owner, ids) {
    asked.push([...ids]);
    return new Map(ids.map(id => [id, [ep(1, '2026-10-01'), ep(2, '2026-12-01')]]));
  } };
  const f = await fixture(t, {
    watched_tv: JSON.stringify([{ id: 1399, type: 'tv', addedAt: '2026-10-16T08:00:00.000Z' }]),
    watched_episodes_tv_1399: '{"S1E1":true}', watched_episodes_tv_10: '{"S1E1":true}',
  }, { historyStore: store });
  await f.router.ensureProfileMarks(markOwner);
  await f.router.ensureProfileMarks(markOwner);
  await f.settle();
  assert.deepEqual(asked, [[1399, 10]]);
  const file = await f.read();
  assert.deepEqual(JSON.parse(file.watched_tv), []);
  assert.equal(file.watched_episodes_tv_1399, '{"S1E1":true}');
});

test('alerte ajoutée par le site alors que l’API avait laissé sa liste sous la même clé : les deux restent', async t => {
  const f = await fixture(t, { episodeReleaseAlerts: '[{"id":1,"type":"movie"}]' }, { historyStore: recordingStore() });
  const alert = { id: '7_s2_e3', showId: '7' };
  const res = await f.request([{ op: 'objPatch', key: 'episodeReleaseAlerts', delta: { set: { '7_s2_e3': alert }, remove: ['0'] } }]);
  assert.equal(res.statusCode, 200);
  const saved = await f.read();
  assert.deepEqual(JSON.parse(saved.episodeReleaseAlerts), { '7_s2_e3': alert });
  assert.deepEqual(JSON.parse(saved.title_release_alerts), [{ id: 1, type: 'movie' }]);
});

const watchItem = (id, type) => ({ id, type, title: '', poster_path: '', addedAt: '2026-10-16T08:00:00.000Z' });
const idsOf = raw => JSON.parse(raw).map(item => item.id);

test('« À voir » : un titre quitte la liste à 5 % ou quand il est coché, dans le fichier et la réponse', async t => {
  t.mock.method(console, 'warn', () => {});
  const f = await fixture(t, {
    watchlist_movie: JSON.stringify([watchItem(550, 'movie'), watchItem(13, 'movie')]),
    watchlist_tv: JSON.stringify([watchItem(1399, 'tv')]),
    watchlist_episodes_tv_1399: JSON.stringify({ s1e1: true }),
    favorite_movie: JSON.stringify([watchItem(550, 'movie')]),
  }, { historyStore: recordingStore() });

  // 4 % : rien ne change.
  const early = await f.request([{ op: 'set', key: 'progress_550', value: progress(240, 6000, '2026-10-19T10:00:00.000Z') }]);
  assert.equal(early.body.leftWatchlist, undefined);
  assert.deepEqual(idsOf((await f.read()).watchlist_movie), [550, 13]);

  const started = await f.request([{ op: 'set', key: 'progress_550', value: progress(300, 6000, '2026-10-19T10:01:00.000Z') }]);
  assert.deepEqual(started.body.leftWatchlist, [{ mediaType: 'movie', tmdbId: 550 }]);
  const marked = await f.request([{ op: 'objPatch', key: 'watched_episodes_tv_1399', delta: { set: { S1E1: true }, remove: [] } }]);
  assert.deepEqual(marked.body.leftWatchlist, [{ mediaType: 'tv', tmdbId: 1399 }]);

  const saved = await f.read();
  assert.deepEqual(idsOf(saved.watchlist_movie), [13]);
  assert.deepEqual(idsOf(saved.watchlist_tv), []);
  assert.equal(saved.watchlist_episodes_tv_1399, undefined);
  assert.deepEqual(idsOf(saved.favorite_movie), [550]);

  // Remis « À voir » après « Retirer » : il y reste tant qu'il n'avance pas.
  const again = await f.request([{ op: 'arrayAdd', key: 'watchlist_movie', value: watchItem(550, 'movie') }]);
  assert.equal(again.body.leftWatchlist, undefined);
  assert.deepEqual(idsOf((await f.read()).watchlist_movie).sort(), [13, 550]);
});

test('« À voir », historique désactivé : une lecture n’y change rien, une marque posée à la main si', async t => {
  t.mock.method(console, 'warn', () => {});
  const f = await fixture(t, {
    settings_disable_history: 'true', watchlist_movie: JSON.stringify([watchItem(550, 'movie'), watchItem(13, 'movie')]),
  }, { historyStore: recordingStore() });
  await f.request([{ op: 'set', key: 'progress_550', value: progress(3000, 6000, '2026-10-19T10:00:00.000Z') }]);
  assert.deepEqual(idsOf((await f.read()).watchlist_movie), [550, 13]);
  await f.request([{ op: 'arrayAdd', key: 'watched_movie', value: watchItem(13, 'movie') }]);
  assert.deepEqual(idsOf((await f.read()).watchlist_movie), [550]);
});

test('ancien profil : ses listes « À voir » sont gardées, puis rangées à la lecture, sans toucher au reste', async t => {
  t.mock.method(console, 'warn', () => {});
  const saved = [];
  const profile = {
    watchlist_movie: JSON.stringify([watchItem(550, 'movie'), watchItem(13, 'movie'), watchItem(27, 'movie')]),
    watched_movie: JSON.stringify([watchItem(13, 'movie')]),
    progress_550: progress(3000, 6000, '2026-10-19T10:00:00.000Z'),
  };
  const store = {
    ...markStateStore(),
    listAdvanced: async () => [{ mediaType: 'movie', tmdbId: 550, status: 'in_progress' }, { mediaType: 'movie', tmdbId: 13, status: 'finished' }],
    saveWatchlistOnce: async (_owner, watchlist) => { saved.push(plain(watchlist)); },
  };
  const f = await fixture(t, profile, { historyStore: store });
  const first = await f.get();
  // La lecture n'attend pas le rangement.
  assert.equal(first.body.data.watchlist_movie, profile.watchlist_movie);
  await f.settle();
  assert.deepEqual(saved, [{ watchlist_movie: profile.watchlist_movie }]);
  assert.deepEqual(await f.read(), { ...profile, watchlist_movie: JSON.stringify([watchItem(27, 'movie')]) });

  const off = await fixture(t, { ...profile, settings_disable_history: 'true' }, { historyStore: store });
  await off.get();
  await off.settle();
  assert.deepEqual(idsOf((await off.read()).watchlist_movie), [550, 27]);
});

test('lecteur web : 5 % du temps passé, le titre quitte « À voir » sans être « Vu »', async t => {
  t.mock.method(console, 'warn', () => {});
  const f = await fixture(t, { watchlist_movie: JSON.stringify([watchItem(550, 'movie')]) }, { historyStore: { ...recordingStore(), viewingStep: async () => 'started' } });
  await f.router.markFinishedViewing(markOwner, { contentType: 'movie', contentId: '550', seasonNumber: null, episodeNumber: null }, 30);
  assert.deepEqual(await f.read(), { watchlist_movie: '[]' });
});
