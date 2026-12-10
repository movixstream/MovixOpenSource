const test = require('node:test');
const assert = require('node:assert/strict');

const {
  HEAT_BUCKET_COUNT,
  MIN_TYPICAL_VIEWS,
  BASELINE_HEIGHT,
  normalizeHeatTarget,
  normalizeHeatBuckets,
  recordWatchHeat,
  readWatchHeatCounts,
  buildHeatCurve,
} = require('../watchHeat');
const { getTable, getTablesByGroup, renderCreateTable } = require('../../db/schema');

const flat = (value) => new Array(HEAT_BUCKET_COUNT).fill(value);

test('watch_heat : une ligne par titre ou épisode, 100 compteurs', () => {
  assert.deepEqual(getTablesByGroup('watchHeat').map((table) => table.name), ['watch_heat']);
  const table = getTable('watch_heat');
  assert.deepEqual(table.primaryKey, ['content_type', 'tmdb_id', 'season', 'episode']);
  assert.equal(table.columns.length, 4 + HEAT_BUCKET_COUNT);
  const sql = renderCreateTable(table);
  assert.ok(sql.includes("`content_type` ENUM('movie','tv','anime') NOT NULL"), sql);
  assert.ok(sql.includes('`b00` INT NOT NULL DEFAULT 0'), sql);
  assert.ok(sql.includes('`b99` INT NOT NULL DEFAULT 0'), sql);
  assert.ok(!sql.includes('`b100`'), sql);
});

test('cible : film en 0/0, épisode avec ses numéros, le reste refusé', () => {
  assert.deepEqual(
    normalizeHeatTarget({ contentType: 'movie', contentId: '603', seasonNumber: 4, episodeNumber: 2 }),
    { contentType: 'movie', tmdbId: 603, season: 0, episode: 0 },
  );
  assert.deepEqual(
    normalizeHeatTarget({ contentType: 'tv', contentId: '1399', seasonNumber: 1, episodeNumber: '2' }),
    { contentType: 'tv', tmdbId: 1399, season: 1, episode: 2 },
  );
  assert.deepEqual(
    normalizeHeatTarget({ contentType: 'anime', contentId: 37854, seasonNumber: 1, episodeNumber: 1100 }),
    { contentType: 'anime', tmdbId: 37854, season: 1, episode: 1100 },
  );
  // TV en direct, épisode sans numéro, identifiants hors des colonnes.
  assert.equal(normalizeHeatTarget({ contentType: 'live-tv', contentId: 'tf1.fr' }), null);
  assert.equal(normalizeHeatTarget({ contentType: 'tv', contentId: '1399', seasonNumber: null, episodeNumber: 2 }), null);
  assert.equal(normalizeHeatTarget({ contentType: 'tv', contentId: '1399', seasonNumber: 1, episodeNumber: 40000 }), null);
  assert.equal(normalizeHeatTarget({ contentType: 'movie', contentId: '9999999999' }), null);
  assert.equal(normalizeHeatTarget({ contentType: 'movie', contentId: '0' }), null);
  assert.equal(normalizeHeatTarget({ contentType: 'movie', contentId: '12 OR 1=1' }), null);
  assert.equal(normalizeHeatTarget(), null);
});

test('tranches : entiers 0-99 triés sans doublon, un envoi mal formé ne compte pas', () => {
  assert.deepEqual(normalizeHeatBuckets([12, 11, 12, 99, 0]), [0, 11, 12, 99]);
  assert.deepEqual(normalizeHeatBuckets([4, 5, 6, 7, 8], 3), [4, 5, 6]);
  assert.deepEqual(normalizeHeatBuckets([4, 5], 0), []);
  for (const bad of [undefined, null, 'x', {}, [], [1.5], ['3'], [-1], [100], [3, null], new Array(101).fill(1)]) {
    assert.deepEqual(normalizeHeatBuckets(bad), [], JSON.stringify(bad));
  }
});

test('écriture : une seule requête au texte fixe, +1 par tranche lue', async () => {
  const calls = [];
  const pool = { async execute(sql, params) { calls.push({ sql, params }); return [{ affectedRows: 1 }]; } };
  const target = { contentType: 'tv', tmdbId: 1399, season: 1, episode: 2 };

  assert.equal(await recordWatchHeat(pool, target, [3, 4]), true);
  assert.equal(await recordWatchHeat(pool, target, [98]), true);
  assert.equal(await recordWatchHeat(pool, target, []), false);
  assert.equal(await recordWatchHeat(pool, null, [1]), false);

  assert.equal(calls.length, 2);
  // Même texte quelles que soient les tranches : une seule requête préparée.
  assert.equal(calls[0].sql, calls[1].sql);
  assert.match(calls[0].sql, /^INSERT INTO watch_heat \(content_type, tmdb_id, season, episode, b00, /);
  assert.match(calls[0].sql, /ON DUPLICATE KEY UPDATE b00 = b00 \+ VALUES\(b00\), .*b99 = b99 \+ VALUES\(b99\)$/s);
  assert.deepEqual(calls[0].params.slice(0, 4), ['tv', 1399, 1, 2]);
  const flags = calls[0].params.slice(4);
  assert.equal(flags.length, HEAT_BUCKET_COUNT);
  assert.deepEqual(flags.flatMap((flag, index) => (flag ? [index] : [])), [3, 4]);
});

test('lecture : les 100 compteurs dans l’ordre, null sans ligne', async () => {
  const row = {};
  for (let index = 0; index < HEAT_BUCKET_COUNT; index += 1) row[`b${String(index).padStart(2, '0')}`] = index;
  const target = { contentType: 'movie', tmdbId: 603, season: 0, episode: 0 };

  const found = await readWatchHeatCounts({ async execute() { return [[row]]; } }, target);
  assert.deepEqual(found, Array.from({ length: HEAT_BUCKET_COUNT }, (_, index) => index));
  assert.equal(await readWatchHeatCounts({ async execute() { return [[]]; } }, target), null);
});

test('courbe : rien sans assez de lectures, ni sur un titre sans moment fort', () => {
  assert.equal(buildHeatCurve(null), null);
  assert.equal(buildHeatCurve([1, 2, 3]), null);
  assert.equal(buildHeatCurve(flat(-1)), null);
  // Une scène très revue, mais trop peu de lectures pour s'y fier.
  const few = flat(MIN_TYPICAL_VIEWS - 1);
  few[50] = 500;
  assert.equal(buildHeatCurve(few), null);
  // Lu d'un bout à l'autre par tout le monde : pas de courbe.
  assert.equal(buildHeatCurve(flat(400)), null);
});

test('courbe : les abandons en route et les essais de sources ne dessinent rien', () => {
  // De 1000 lectures au début à 400 à la fin, en pente régulière.
  const slope = Array.from({ length: HEAT_BUCKET_COUNT }, (_, index) => 1000 - index * 6);
  assert.equal(buildHeatCurve(slope), null);
  // Plus un gros pic sur la première tranche (on essaie plusieurs sources).
  const withStartSpike = [...slope];
  withStartSpike[0] = 9000;
  assert.equal(buildHeatCurve(withStartSpike), null);
  // Une marche : la moitié des gens s'arrête au milieu.
  const step = Array.from({ length: HEAT_BUCKET_COUNT }, (_, index) => (index < 50 ? 800 : 400));
  assert.equal(buildHeatCurve(step), null);
});

test('courbe : une scène revue ressort, à sa place, sur une pente', () => {
  const counts = Array.from({ length: HEAT_BUCKET_COUNT }, (_, index) => 1000 - index * 6);
  for (const index of [60, 61, 62]) counts[index] += 500;
  const curve = buildHeatCurve(counts);

  assert.equal(curve.length, HEAT_BUCKET_COUNT);
  assert.ok(curve.every((value) => value >= 0 && value <= 1));
  assert.equal(Math.max(...curve), 1);
  assert.equal(curve.indexOf(1), 61);
  // Loin de la scène, la courbe reste sur la ligne « comme autour ».
  for (const index of [0, 1, 20, 40, 80, 99]) assert.equal(curve[index], BASELINE_HEIGHT, `tranche ${index}`);
});

test('courbe : un passage sauté (générique) ne fait pas monter ses voisins', () => {
  const counts = flat(600);
  for (let index = 4; index <= 9; index += 1) counts[index] = 150;
  for (const index of [70, 71]) counts[index] = 1100;
  const curve = buildHeatCurve(counts);

  assert.equal(curve.indexOf(Math.max(...curve)) >= 70 && curve.indexOf(Math.max(...curve)) <= 71, true);
  // Le creux se voit, sans bosse à ses bords : rien ne dépasse la ligne avant la scène.
  for (let index = 5; index <= 8; index += 1) assert.equal(curve[index], 0, `tranche ${index}`);
  for (let index = 0; index <= 60; index += 1) assert.ok(curve[index] <= BASELINE_HEIGHT, `tranche ${index}`);
  for (const index of [0, 20, 40, 99]) assert.equal(curve[index], BASELINE_HEIGHT, `tranche ${index}`);
});

test('courbe : la vague monte et descend autour de la ligne, à la mesure de l’écart', () => {
  const counts = flat(1000);
  counts[30] = 1400; // petite bosse
  counts[70] = 2600; // moment le plus fort
  counts[50] = 880; // léger creux
  const curve = buildHeatCurve(counts);

  assert.equal(curve[70], 1);
  assert.ok(curve[30] > BASELINE_HEIGHT && curve[30] < 0.6, `petite bosse : ${curve[30]}`);
  assert.ok(curve[50] > 0 && curve[50] < BASELINE_HEIGHT, `léger creux : ${curve[50]}`);
  assert.equal(curve[10], BASELINE_HEIGHT);
});
