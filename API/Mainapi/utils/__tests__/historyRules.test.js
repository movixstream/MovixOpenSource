const test = require('node:test');
const assert = require('node:assert/strict');

const {
  parseProgressKey,
  parseProgressValue,
  isProgressHeartbeat,
  isHistoryRowFresh,
  parseContinueWatching,
  isFinished,
  markFinishedProgress,
  nextPointer,
  returningEpisode,
  unmarkSeries,
  reconcileSeries,
  settleSeriesMarks,
  leaveWatchlist,
  restoreWatchlist,
  watchlistOf,
} = require('../historyRules');
const vu = require('../../../../tests/fixtures/vu.json');

// Valeur `progress_*` du lecteur, horodatée `seconds` après 10 h 00.
function progressAt(position, seconds, duration = 3600, extra = {}) {
  return JSON.stringify({ position, timestamp: new Date(Date.parse('2026-10-19T10:00:00.000Z') + seconds * 1000).toISOString(), duration, ...extra });
}

const SEASONS = [{ season: 1, episodes: 10 }, { season: 2, episodes: 8 }];

test('parseProgressKey lit les clés de film et d’épisode', () => {
  assert.deepEqual(parseProgressKey('progress_550'), { mediaType: 'movie', tmdbId: 550, season: 0, episode: 0 });
  assert.deepEqual(parseProgressKey('progress_tv_94997_s2_e3'), { mediaType: 'tv', tmdbId: 94997, season: 2, episode: 3 });
});

test('parseProgressKey refuse les autres clés', () => {
  assert.equal(parseProgressKey('progress_abc'), null);
  assert.equal(parseProgressKey('progress_0'), null);
  assert.equal(parseProgressKey('progress_tv_94997'), null);
  assert.equal(parseProgressKey('progress_tv_94997_s2_e3_x'), null);
  assert.equal(parseProgressKey('continueWatching'), null);
  assert.equal(parseProgressKey(null), null);
  assert.equal(parseProgressKey(550), null);
});

test('parseProgressValue lit position, durée et date', () => {
  assert.deepEqual(
    parseProgressValue('{"position":600,"duration":3600,"timestamp":"2026-10-15T10:00:00.000Z"}'),
    { position: 600, duration: 3600, updatedAt: new Date('2026-10-15T10:00:00.000Z') },
  );
});

test('parseProgressValue refuse les valeurs invalides', () => {
  assert.equal(parseProgressValue('oups'), null);
  assert.equal(parseProgressValue('null'), null);
  assert.equal(parseProgressValue('{"position":-1,"duration":3600,"timestamp":"2026-10-15T10:00:00.000Z"}'), null);
  assert.equal(parseProgressValue('{"position":"abc","duration":3600,"timestamp":"2026-10-15T10:00:00.000Z"}'), null);
  assert.equal(parseProgressValue('{"position":600,"duration":-5,"timestamp":"2026-10-15T10:00:00.000Z"}'), null);
  assert.equal(parseProgressValue('{"position":600,"duration":3600}'), null);
  assert.equal(parseProgressValue('{"position":600,"duration":3600,"timestamp":"pas une date"}'), null);
});

test('isProgressHeartbeat : même position, horodatage neuf de moins de 2 min → simple renvoi', () => {
  assert.equal(isProgressHeartbeat(progressAt(600, 0), progressAt(600, 10)), true);
  // Pause : la position ne bouge pas d'un pouce, ou presque.
  assert.equal(isProgressHeartbeat(progressAt(600, 0), progressAt(604.9, 30)), true);
  assert.equal(isProgressHeartbeat(progressAt(600, 0), progressAt(600, 119)), true);
  // Ordre des champs différent : même valeur.
  assert.equal(isProgressHeartbeat('{"position":600,"duration":3600,"timestamp":"2026-10-19T10:00:00.000Z"}', progressAt(600, 10)), true);
});

test('isProgressHeartbeat : toute vraie nouveauté passe', () => {
  // Lecture : la position avance de 5 s ou plus (ou recule).
  assert.equal(isProgressHeartbeat(progressAt(600, 0), progressAt(605, 10)), false);
  assert.equal(isProgressHeartbeat(progressAt(600, 0), progressAt(590, 10)), false);
  // Pause de plus de 2 min : un renvoi passe, pour l'ordre de « Reprendre ».
  assert.equal(isProgressHeartbeat(progressAt(600, 0), progressAt(600, 120)), false);
  // Horodatage plus ancien (autre appareil) : laissé aux règles habituelles.
  assert.equal(isProgressHeartbeat(progressAt(600, 10), progressAt(600, 0)), false);
  // Durée changée (autre source), état « fini » franchi, autre champ changé.
  assert.equal(isProgressHeartbeat(progressAt(600, 0), progressAt(600, 10, 3700)), false);
  assert.equal(isProgressHeartbeat(progressAt(3418, 0), progressAt(3421, 10)), false);
  assert.equal(isProgressHeartbeat(progressAt(600, 0, 3600, { source: 'a' }), progressAt(600, 10, 3600, { source: 'b' })), false);
  assert.equal(isProgressHeartbeat(progressAt(600, 0), progressAt(600, 10, 3600, { source: 'a' })), false);
  // Valeurs absentes, identiques ou illisibles.
  assert.equal(isProgressHeartbeat(undefined, progressAt(600, 10)), false);
  assert.equal(isProgressHeartbeat(progressAt(600, 0), undefined), false);
  assert.equal(isProgressHeartbeat(progressAt(600, 0), progressAt(600, 0)), false);
  assert.equal(isProgressHeartbeat('oups', progressAt(600, 10)), false);
  assert.equal(isProgressHeartbeat('{"position":600,"duration":3600}', progressAt(600, 10)), false);
});

test('isHistoryRowFresh : même épisode en cours, même tranche de 2 min → ligne déjà à jour', () => {
  const before = { progress_550: progressAt(600, 0), progress_tv_1399_s1_e2: progressAt(100, -600) };
  assert.equal(isHistoryRowFresh('progress_550', before.progress_550, progressAt(630, 30), before), true);
  assert.equal(isHistoryRowFresh('progress_tv_1399_s1_e2', before.progress_tv_1399_s1_e2, progressAt(130, -570), before), true);
});

test('isHistoryRowFresh : une lecture continue réécrit la ligne une fois par tranche de 2 min', () => {
  // Envois toutes les 30 s pendant 10 min : la ligne n'est jamais plus
  // vieille de 2 min, même si chaque envoi suit le précédent de 30 s.
  const refreshed = [];
  for (let seconds = 30; seconds <= 600; seconds += 30) {
    const previous = progressAt(seconds - 30, seconds - 30);
    if (!isHistoryRowFresh('progress_550', previous, progressAt(seconds, seconds), { progress_550: previous })) refreshed.push(seconds);
  }
  assert.deepEqual(refreshed, [120, 240, 360, 480, 600]);
});

test('isHistoryRowFresh : la ligne est réécrite dès que le pointeur ou l’état peut changer', () => {
  const before = {
    progress_tv_1399_s1_e1: progressAt(100, 0),
    progress_tv_1399_s1_e2: progressAt(100, 30),
    progress_tv_13990_s1_e1: progressAt(100, 60),
  };
  // Un autre épisode de la série est plus récent : la ligne pointe peut-être ailleurs.
  assert.equal(isHistoryRowFresh('progress_tv_1399_s1_e1', before.progress_tv_1399_s1_e1, progressAt(130, 40), before), false);
  // Épisode le plus récent de la série (13990 est une autre série).
  assert.equal(isHistoryRowFresh('progress_tv_1399_s1_e2', before.progress_tv_1399_s1_e2, progressAt(130, 60), before), true);
  // Première progression de l'épisode, 2 min écoulées, horodatage plus ancien.
  assert.equal(isHistoryRowFresh('progress_tv_1399_s1_e3', undefined, progressAt(10, 60), before), false);
  assert.equal(isHistoryRowFresh('progress_tv_1399_s1_e2', before.progress_tv_1399_s1_e2, progressAt(200, 150), before), false);
  assert.equal(isHistoryRowFresh('progress_tv_1399_s1_e2', before.progress_tv_1399_s1_e2, progressAt(200, 20), before), false);
  // Épisode qui devient « fini » : le pointeur passe à l'épisode suivant.
  assert.equal(isHistoryRowFresh('progress_tv_1399_s1_e2', progressAt(3400, 30), progressAt(3430, 60), before), false);
  // Clé ou valeurs illisibles.
  assert.equal(isHistoryRowFresh('user_language', 'fr', 'en', before), false);
  assert.equal(isHistoryRowFresh('progress_550', 'oups', progressAt(10, 60), before), false);
});

test('parseContinueWatching lit le format {movies,tv} avec nombres seuls', () => {
  const entries = parseContinueWatching('{"movies":[{"id":550,"lastAccessed":"2026-10-16T09:00:00.000Z"},27205],"tv":[{"id":125988,"currentEpisode":{"season":1,"episode":4}}]}');
  assert.equal(entries.length, 3);
  assert.deepEqual(entries[0], { mediaType: 'movie', tmdbId: 550, season: null, episode: null, lastAccessed: new Date('2026-10-16T09:00:00.000Z') });
  assert.deepEqual(entries[1], { mediaType: 'movie', tmdbId: 27205, season: null, episode: null, lastAccessed: null });
  assert.deepEqual(entries[2], { mediaType: 'tv', tmdbId: 125988, season: 1, episode: 4, lastAccessed: null });
});

test('parseContinueWatching refuse le JSON invalide', () => {
  assert.deepEqual(parseContinueWatching('oups'), []);
  assert.deepEqual(parseContinueWatching('null'), []);
  assert.deepEqual(parseContinueWatching('42'), []);
});

test('parseContinueWatching lit l’ancien tableau plat', () => {
  const entries = parseContinueWatching(JSON.stringify([
    { id: 550, media_type: 'movie' },
    { id: '1399', type: 'tv', currentEpisode: { season: '2', episode: 5 }, lastAccessed: '2026-10-01T00:00:00.000Z' },
    { id: 12, media_type: 'person' },
    { id: -3, media_type: 'movie' },
    { id: '12abc', media_type: 'movie' },
  ]));
  assert.deepEqual(entries, [
    { mediaType: 'movie', tmdbId: 550, season: null, episode: null, lastAccessed: null },
    { mediaType: 'tv', tmdbId: 1399, season: 2, episode: 5, lastAccessed: new Date('2026-10-01T00:00:00.000Z') },
  ]);
});

test('parseContinueWatching ignore les entrées cassées sans planter', () => {
  const entries = parseContinueWatching('{"movies":[null,"abc",{"id":"27205","lastAccessed":"n’importe quoi"}],"tv":[{"id":1},{"id":2,"currentEpisode":{"season":0,"episode":-1}},7]}');
  assert.deepEqual(entries, [
    { mediaType: 'movie', tmdbId: 27205, season: null, episode: null, lastAccessed: null },
    { mediaType: 'tv', tmdbId: 1, season: null, episode: null, lastAccessed: null },
    { mediaType: 'tv', tmdbId: 2, season: null, episode: null, lastAccessed: null },
    { mediaType: 'tv', tmdbId: 7, season: null, episode: null, lastAccessed: null },
  ]);
});

test('isFinished applique le seuil de 95 %', () => {
  assert.equal(isFinished(95, 100), true);
  assert.equal(isFinished(94.9, 100), false);
  assert.equal(isFinished(10, 0), false);
});

test('nextPointer : film tel quel', () => {
  assert.deepEqual(nextPointer({ mediaType: 'movie', season: 0, episode: 0, finished: true, seasons: null }), { season: 0, episode: 0, finished: true });
  assert.deepEqual(nextPointer({ mediaType: 'movie', season: 0, episode: 0, finished: false, seasons: null }), { season: 0, episode: 0, finished: false });
});

test('nextPointer : épisode non fini garde le pointeur', () => {
  assert.deepEqual(nextPointer({ mediaType: 'tv', season: 1, episode: 3, finished: false, seasons: SEASONS }), { season: 1, episode: 3, finished: false });
});

test('nextPointer : épisode suivant dans la saison', () => {
  assert.deepEqual(nextPointer({ mediaType: 'tv', season: 1, episode: 3, finished: true, seasons: SEASONS }), { season: 1, episode: 4, finished: false });
});

test('nextPointer : fin de saison → épisode 1 de la saison suivante', () => {
  assert.deepEqual(
    nextPointer({ mediaType: 'tv', season: 1, episode: 10, finished: true, seasons: SEASONS }),
    { season: 2, episode: 1, finished: false },
  );
});

test('nextPointer : saute une saison absente', () => {
  assert.deepEqual(
    nextPointer({ mediaType: 'tv', season: 1, episode: 10, finished: true, seasons: [{ season: 3, episodes: 6 }, { season: 1, episodes: 10 }] }),
    { season: 3, episode: 1, finished: false },
  );
});

test('returningEpisode : épisode suivant le dernier vu s\'il est déjà diffusé, sinon null', () => {
  const seasons = [...SEASONS, { season: 3, episodes: 6 }];
  // Nouvelle saison commencée → épisode 1.
  assert.deepEqual(returningEpisode({ season: 2, episode: 8, seasons, lastAired: { season: 3, episode: 2 } }), { season: 3, episode: 1 });
  // Plusieurs saisons diffusées depuis → épisode 1 de la première.
  assert.deepEqual(
    returningEpisode({ season: 2, episode: 8, seasons: [...seasons, { season: 4, episodes: 8 }], lastAired: { season: 4, episode: 1 } }),
    { season: 3, episode: 1 },
  );
  // Saison prolongée → épisode suivant de la même saison.
  assert.deepEqual(
    returningEpisode({ season: 2, episode: 8, seasons: [{ season: 1, episodes: 10 }, { season: 2, episodes: 10 }], lastAired: { season: 2, episode: 9 } }),
    { season: 2, episode: 9 },
  );
  // Épisode suivant annoncé dans la même saison, pas encore diffusé.
  assert.equal(
    returningEpisode({ season: 2, episode: 8, seasons: [{ season: 1, episodes: 10 }, { season: 2, episodes: 10 }], lastAired: { season: 2, episode: 8 } }),
    null,
  );
  // Saison annoncée mais pas encore diffusée.
  assert.equal(returningEpisode({ season: 2, episode: 8, seasons, lastAired: { season: 2, episode: 8 } }), null);
  // Pas de suite connue, ou TMDB sans saisons / sans dernier épisode diffusé.
  assert.equal(returningEpisode({ season: 2, episode: 8, seasons: SEASONS, lastAired: { season: 2, episode: 8 } }), null);
  assert.equal(returningEpisode({ season: 2, episode: 8, seasons: null, lastAired: { season: 3, episode: 2 } }), null);
  assert.equal(returningEpisode({ season: 2, episode: 8, seasons, lastAired: null }), null);
});

test('unmarkSeries : retire le « Vu » des séries données posé avant la diffusion, garde les autres et les épisodes', () => {
  const data = {
    watched_tv: JSON.stringify([{ id: 1399, type: 'tv' }, { id: 42, type: 'tv' }, 7]),
    watched_episodes_tv_1399: JSON.stringify({ S1E1: true }),
  };
  assert.equal(unmarkSeries(data, new Map([[1399, '2026-10-16'], [7, '2026-10-16']])), true);
  assert.deepEqual(JSON.parse(data.watched_tv), [{ id: 42, type: 'tv' }]);
  assert.equal(data.watched_episodes_tv_1399, JSON.stringify({ S1E1: true }));
  // Rien à retirer, clé absente ou illisible : false, données intactes.
  for (const other of [{ watched_tv: data.watched_tv }, {}, { watched_tv: '{' }]) {
    const before = { ...other };
    assert.equal(unmarkSeries(other, new Map([[1399, '2026-10-16']])), false);
    assert.deepEqual(other, before);
  }
  // Date de la marque, jour de diffusion → retirée ?
  for (const [addedAt, day, removed] of [
    ['2026-10-15T23:59:59.000Z', '2026-10-16', true],
    ['2026-10-16T00:00:00.000Z', '2026-10-16', false], // posée le jour même ou après : l'épisode est couvert
    ['2026-11-01T10:00:00.000Z', '2026-10-16', false],
    ['2026-01-01T10:00:00.000Z', null, false], // jour inconnu
    [undefined, '2026-10-16', true], // ancienne marque sans date
  ]) {
    const marked = { watched_tv: JSON.stringify([{ id: 1399, type: 'tv', addedAt }]) };
    assert.equal(unmarkSeries(marked, new Map([[1399, day]])), removed, `${addedAt} ${day}`);
  }
});

test('nextPointer : dernier épisode de la dernière saison → fini', () => {
  assert.deepEqual(
    nextPointer({ mediaType: 'tv', season: 2, episode: 8, finished: true, seasons: SEASONS }),
    { season: 2, episode: 8, finished: true },
  );
});

test('nextPointer : sans infos TMDB, la carte reste sur l’épisode fini', () => {
  assert.deepEqual(
    nextPointer({ mediaType: 'tv', season: 1, episode: 3, finished: true, seasons: null }),
    { season: 1, episode: 3, finished: false },
  );
});

// « Vu » posé par le serveur à la fin d'une lecture : au passage du seuil
// seulement, sans jamais revenir sur une valeur du client.
test('markFinishedProgress : film marqué « Vu » quand sa progression passe 95 %', () => {
  const at = '2026-10-19T10:00:00.000Z';
  const value = (position, duration = 1000) => JSON.stringify({ position, duration, timestamp: at });
  const run = (before, after, profile = {}) => {
    const data = { ...profile };
    if (after !== undefined) data.progress_550 = after;
    const result = markFinishedProgress(data, new Map([['progress_550', before]]));
    return { data, ...result };
  };

  // Table de décision : progression avant → après.
  for (const [before, after, marked] of [
    [value(949), value(950), true], // 94,9 % → 95 % pile
    [undefined, value(1000), true], // absente → fin réelle
    [value(950), value(990), false], // déjà finie : un « Vu » retiré à la main ne revient pas
    [value(100), value(949), false], // pas encore
    [value(100), value(0, 0), false], // durée inconnue
    [undefined, value(59, 59), false], // vidéo « fichier supprimé »
    [undefined, value(60, 60), true], // une minute : vrai contenu court
    [value(990), undefined, false], // progression retirée
  ]) {
    assert.equal(run(before, after).data.watched_movie !== undefined, marked, `${before} → ${after}`);
  }

  // En tête de la liste, au format de la fiche film, à l'heure de la lecture.
  const seven = { id: 13, type: 'movie', title: 'Seven', poster_path: '/p.jpg', addedAt: at };
  const { data, previous, added } = run(value(100), value(960), { watched_movie: JSON.stringify([seven]) });
  assert.deepEqual(JSON.parse(data.watched_movie), [{ id: 550, type: 'movie', title: '', poster_path: '', addedAt: at }, seven]);
  assert.deepEqual([...previous], [['watched_movie', JSON.stringify([seven])]]);
  assert.deepEqual(added, [{ mediaType: 'movie', tmdbId: 550, addedAt: at }]);

  // Rien : déjà marqué, liste illisible, historique désactivé.
  for (const profile of [
    { watched_movie: JSON.stringify([{ id: 550, type: 'movie', title: 'Fight Club' }]) },
    { watched_movie: '{abîmé' },
    { settings_disable_history: 'true' },
  ]) {
    const result = run(value(100), value(960), profile);
    assert.deepEqual(result.added, [], JSON.stringify(profile));
    assert.equal(result.data.watched_movie, profile.watched_movie);
  }
});

test('markFinishedProgress : épisode ajouté à ses marques, sauf si l’envoi les touche déjà', () => {
  const at = '2026-10-19T10:00:00.000Z';
  const finished = JSON.stringify({ position: 2400, duration: 2400, timestamp: at });
  const data = {
    watched_episodes_tv_1399: JSON.stringify({ S1E1: true }),
    progress_tv_1399_s1_e2: finished,
    progress_tv_1399_s1_e3: finished,
  };
  const { previous, added } = markFinishedProgress(data, new Map([
    ['progress_tv_1399_s1_e2', undefined],
    ['progress_tv_1399_s1_e3', undefined],
  ]));
  assert.deepEqual(JSON.parse(data.watched_episodes_tv_1399), { S1E1: true, S1E2: true, S1E3: true });
  assert.deepEqual([...previous], [['watched_episodes_tv_1399', JSON.stringify({ S1E1: true })]]);
  assert.deepEqual(added, [
    { mediaType: 'tv', tmdbId: 1399, season: 1, episode: 2 },
    { mediaType: 'tv', tmdbId: 1399, season: 1, episode: 3 },
  ]);

  // Clé de marques dans le même envoi (appli TV : progression et marque
  // ensemble) : la valeur du client gagne.
  const sent = { watched_episodes_tv_1399: JSON.stringify({}), progress_tv_1399_s2_e1: finished };
  const fromClient = markFinishedProgress(sent, new Map([['progress_tv_1399_s2_e1', undefined], ['watched_episodes_tv_1399', undefined]]));
  assert.deepEqual(fromClient.added, []);
  assert.equal(sent.watched_episodes_tv_1399, '{}');

  // Déjà marqué en minuscules (anciennes versions du site) : pas de doublon.
  const lower = { watched_episodes_tv_1399: JSON.stringify({ s2e1: true }), progress_tv_1399_s2_e1: finished };
  assert.deepEqual(markFinishedProgress(lower, new Map([['progress_tv_1399_s2_e1', undefined]])).added, []);
});


// --- « Vu » d'une série = tous ses épisodes diffusés ---

const seriesMark = (id, addedAt) => ({ id, type: 'tv', title: 'Série', poster_path: '/s.jpg', ...(addedAt ? { addedAt } : {}) });
const aired = (...dates) => new Map([[9, dates.map((airedOn, index) => ({ season: 1, episode: index + 1, airedOn }))]]);
const NOW = new Date('2026-12-28T10:00:00.000Z');
const settled = (before, after) => { const data = { ...after }; return { data, ...settleSeriesMarks(before, data) }; };

test('série décochée : ses épisodes ne sont plus vus, sauf si l\'envoi les a changés lui-même', () => {
  const before = { watched_tv: JSON.stringify([seriesMark(9), seriesMark(10)]), watched_episodes_tv_9: '{"S1E1":true,"S1E2":true}' };
  const after = { ...before, watched_tv: JSON.stringify([seriesMark(10)]) };
  const result = settled(before, after);
  assert.equal(result.data.watched_episodes_tv_9, undefined);
  assert.deepEqual([...result.previous.keys()], ['watched_episodes_tv_9']);
  assert.deepEqual(result.unmarked, [
    { mediaType: 'tv', tmdbId: 9, season: 1, episode: 1 }, { mediaType: 'tv', tmdbId: 9, season: 1, episode: 2 },
  ]);
  assert.deepEqual(result.toCheck, []);

  const undone = settled(before, { ...after, watched_episodes_tv_9: '{"S1E1":true}' });
  assert.equal(undone.data.watched_episodes_tv_9, '{"S1E1":true}');
});

test('épisode décoché : la série n\'est plus vue, ses autres épisodes le restent', () => {
  const before = { watched_tv: JSON.stringify([seriesMark(9)]), watched_episodes_tv_9: '{"S1E1":true,"S1E2":true}' };
  const result = settled(before, { ...before, watched_episodes_tv_9: '{"S1E1":true}' });
  assert.deepEqual(JSON.parse(result.data.watched_tv), []);
  assert.equal(result.data.watched_episodes_tv_9, '{"S1E1":true}');
  assert.deepEqual(result.unmarked, [{ mediaType: 'tv', tmdbId: 9 }]);
});

test('beaucoup de séries décochées ou vérifiées : l\'ancienne liste d\'épisodes n\'est lue qu\'une fois', () => {
  const ids = Array.from({ length: 1000 }, (_, index) => index + 1);
  const legacy = JSON.stringify(ids.map((id) => ({ id, type: 'tv', episodeInfo: { season: 1, episode: 1 } })));
  const parse = JSON.parse;
  let reads = 0;
  JSON.parse = (raw, ...rest) => { if (raw === legacy) reads++; return parse(raw, ...rest); };
  try {
    const before = { watched_tv: JSON.stringify(ids.map((id) => seriesMark(id))), watched_tv_episodes: legacy };
    const result = settled(before, { ...before, watched_tv: '[]' });
    assert.equal(result.unmarked.length, 1000);
    assert.equal(result.data.watched_tv_episodes, '[]');
    assert.ok(reads <= 5, `${reads} lectures en décochant`);
    reads = 0;
    reconcileSeries({ ...before }, new Map(ids.map((id) => [id, [{ season: 1, episode: 1, airedOn: null }]])), NOW);
    assert.ok(reads <= 5, `${reads} lectures en vérifiant`);
  } finally {
    JSON.parse = parse;
  }
});

test('settleSeriesMarks : séries à compléter = série cochée ou épisode ajouté', () => {
  assert.deepEqual(settled({}, { watched_tv: JSON.stringify([seriesMark(9)]) }).toCheck, [9]);
  assert.deepEqual(settled({}, { watched_episodes_tv_10: '{"S1E1":true}' }).toCheck, [10]);
  assert.deepEqual(settled({}, { watched_movie: '[{"id":1}]', progress_550: '{}' }).toCheck, []);
});

test('reconcileSeries : série cochée → épisodes diffusés à cette date vus ; épisode plus récent → série plus vue', () => {
  const data = { watched_tv: JSON.stringify([seriesMark(9, '2026-12-10T20:00:00.000Z')]), watched_episodes_tv_9: '{"s1e1":true}' };
  const first = reconcileSeries(data, aired('2026-12-01', '2026-12-10', null), NOW);
  assert.deepEqual(first.marked, [{ mediaType: 'tv', tmdbId: 9, season: 1, episode: 2 }, { mediaType: 'tv', tmdbId: 9, season: 1, episode: 3 }]);
  assert.deepEqual(first.unmarked, []);
  assert.deepEqual(JSON.parse(data.watched_episodes_tv_9), { s1e1: true, S1E2: true, S1E3: true });
  assert.equal(JSON.parse(data.watched_tv).length, 1);
  // Rien à refaire.
  assert.equal(reconcileSeries(data, aired('2026-12-01', '2026-12-10', null), NOW).previous.size, 0);

  const next = reconcileSeries(data, aired('2026-12-01', '2026-12-10', null, '2026-12-17'), NOW);
  assert.deepEqual([next.marked, next.unmarked], [[], [{ mediaType: 'tv', tmdbId: 9 }]]);
  assert.deepEqual(JSON.parse(data.watched_tv), []);
  assert.deepEqual(Object.keys(JSON.parse(data.watched_episodes_tv_9)).length, 3);
});

test('reconcileSeries : dernier épisode vu → série vue ; ancienne clé comptée ; rien de connu ou valeur illisible → rien', () => {
  const data = {
    watched_episodes_tv_9: '{"S1E1":true}',
    watched_tv_episodes: JSON.stringify([{ id: 9, episodeInfo: { season: 1, episode: 2 } }]),
  };
  const result = reconcileSeries(data, aired('2026-12-01', '2026-12-10'), NOW);
  assert.deepEqual(result.marked, [{ mediaType: 'tv', tmdbId: 9, addedAt: NOW.toISOString() }]);
  assert.deepEqual(JSON.parse(data.watched_tv).map((entry) => [entry.id, entry.type]), [[9, 'tv']]);

  assert.equal(reconcileSeries({ watched_episodes_tv_9: '{"S1E1":true}' }, aired('2026-12-01', '2026-12-10'), NOW).previous.size, 0);
  assert.equal(reconcileSeries({}, new Map([[9, []]]), NOW).previous.size, 0);
  assert.equal(reconcileSeries({ watched_tv: 'abîmé', watched_episodes_tv_9: '{"S1E1":true}' }, aired('2026-12-01'), NOW).previous.size, 0);
  assert.equal(reconcileSeries({ watched_episodes_tv_9: 'abîmé' }, aired('2026-12-01'), NOW).previous.size, 0);
});

// Règles communes au site, au serveur et aux applis télé (tests/fixtures/vu.json).
test('cas communs : marquage « Vu » au passage du seuil', () => {
  for (const { name, before, after, duration, historyDisabled, marks } of vu.mark) {
    const key = 'progress_tv_1399_s1_e1';
    const data = { [key]: progressAt(after, 60, duration), settings_disable_history: String(historyDisabled) };
    const previous = before === null ? undefined : progressAt(before, 0, duration);
    assert.equal(markFinishedProgress(data, new Map([[key, previous]])).added.length, marks ? 1 : 0, name);
  }
});

test('cas communs : épisode suivant', () => {
  for (const { name, seasons, lastAired, season, episode, next } of vu.next) {
    assert.deepEqual(returningEpisode({ season, episode, seasons, lastAired }), next, name);
  }
});

test('restoreWatchlist : remet les titres sortis, garde les ajouts faits depuis', () => {
  const before = { watchlist_movie: JSON.stringify([{ id: 1 }, { id: 2 }]), watchlist_episodes_tv_9: JSON.stringify({ s1e1: true }) };
  const data = { ...before, watchlist_movie: JSON.stringify([{ id: 2 }]), watched_movie: '[]' };
  const saved = watchlistOf(before);
  leaveWatchlist(data, [{ mediaType: 'tv', tmdbId: 9 }]);
  data.watchlist_movie = JSON.stringify([{ id: 3 }, { id: 2 }]);
  assert.equal(restoreWatchlist(data, saved), true);
  assert.deepEqual(JSON.parse(data.watchlist_movie).map((item) => item.id), [3, 2, 1]);
  assert.deepEqual(JSON.parse(data.watchlist_episodes_tv_9), { s1e1: true });
  assert.equal(restoreWatchlist(data, saved), false);
});
