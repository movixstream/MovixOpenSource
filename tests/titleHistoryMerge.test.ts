import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import ts from 'typescript';

type Merge = typeof import('../src/utils/titleHistoryMerge.ts');

// Module pur (imports de types seulement) : transpilé et évalué sans Vite.
function loadMerge(): Merge {
  const source = readFileSync(new URL('../src/utils/titleHistoryMerge.ts', import.meta.url), 'utf8');
  const js = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const exports = {};
  new Function('exports', 'require', js)(exports, (name: string) => {
    throw new Error(`module inattendu : ${name}`);
  });
  return exports as Merge;
}

const merge = loadMerge();

function server(overrides: Record<string, unknown> = {}) {
  return {
    mediaType: 'movie' as 'movie' | 'tv', tmdbId: 550, status: 'in_progress' as 'in_progress' | 'finished' | 'not_started',
    markedWatched: false, animeMode: false, estimated: false,
    position: null as number | null, duration: null as number | null,
    season: null as number | null, episode: null as number | null,
    episodesWatched: null as number | null, episodesTotal: null as number | null,
    lastWatchedAt: null as string | null,
    episodes: [] as Array<{ season: number; episode: number; position: number | null; duration: number | null; estimated: boolean; watched: boolean; marked: boolean }>,
    ...overrides,
  };
}

// --- Film : « Vu » ---------------------------------------------------------------------

test('movieWatchedState : le bouton ne suit que la marque locale ; le serveur seul donne une indication à part', () => {
  assert.deepEqual(merge.movieWatchedState(true, false, null), { toggleOn: true, serverWatched: null });
  assert.deepEqual(merge.movieWatchedState(true, false, server({ status: 'finished', estimated: true })), { toggleOn: true, serverWatched: null });
  assert.deepEqual(merge.movieWatchedState(false, false, server({ status: 'finished', estimated: true })), { toggleOn: false, serverWatched: 'estimated' });
  assert.deepEqual(merge.movieWatchedState(false, false, server({ status: 'finished', markedWatched: true, estimated: true })), { toggleOn: false, serverWatched: 'otherDevice' });
  assert.deepEqual(merge.movieWatchedState(false, false, server({ status: 'finished' })), { toggleOn: false, serverWatched: 'otherDevice' });
  // Fini ici d'après la position locale : rien à signaler en plus.
  assert.deepEqual(merge.movieWatchedState(false, true, server({ status: 'finished' })), { toggleOn: false, serverWatched: null });
  assert.deepEqual(merge.movieWatchedState(false, false, server({ status: 'in_progress' })), { toggleOn: false, serverWatched: null });
  assert.deepEqual(merge.movieWatchedState(false, false, null), { toggleOn: false, serverWatched: null });
});

test('localProgressFinished : progress_ local à 95 % ou plus', () => {
  assert.equal(merge.localProgressFinished(JSON.stringify({ position: 5800, duration: 6000 })), true);
  assert.equal(merge.localProgressFinished(JSON.stringify({ position: 1200, duration: 6000 })), false);
  assert.equal(merge.localProgressFinished(JSON.stringify({ position: 10, duration: 0 })), false);
  assert.equal(merge.localProgressFinished('{abîmé'), false);
  assert.equal(merge.localProgressFinished(null), false);
});

// --- Film : reprise ----------------------------------------------------------------------

test('movieResume : position locale d’abord (mêmes seuils : > 30 s et < 95 %)', () => {
  const remote = server({ position: 4000, duration: 6000 });
  assert.deepEqual(merge.movieResume({ position: 1200, duration: 6000 }, remote), { position: 1200, duration: 6000, estimated: false, fromServer: false });
  // Locale finie : elle gagne, pas de reprise même si le serveur en a une.
  assert.equal(merge.movieResume({ position: 5900, duration: 6000 }, remote), null);
  assert.equal(merge.movieResume({ position: 10, duration: 6000 }, remote), null);
});

test('movieResume : sans position locale, celle du serveur (exacte ou estimée)', () => {
  assert.deepEqual(merge.movieResume(null, server({ position: 1556, duration: 6000 })), { position: 1556, duration: 6000, estimated: false, fromServer: true });
  assert.deepEqual(merge.movieResume(null, server({ position: 1556, duration: 6000, estimated: true })), { position: 1556, duration: 6000, estimated: true, fromServer: true });
  assert.equal(merge.movieResume(null, server({ position: 5800, duration: 6000 })), null);
  assert.equal(merge.movieResume(null, server({ position: 20, duration: 6000 })), null);
  assert.equal(merge.movieResume(null, server()), null);
  assert.equal(merge.movieResume(null, null), null);
});

// --- Série : épisodes ----------------------------------------------------------------------

const episode = (season: number, number: number, overrides: Record<string, unknown> = {}) => ({
  season, episode: number, position: null, duration: null, estimated: false, watched: false, marked: false, ...overrides,
});

test('serverEpisodeMap : épisodes du serveur par « saison:épisode », rien en mode animé', () => {
  const remote = server({ mediaType: 'tv', episodes: [episode(7, 5, { position: 1556, duration: 2873 }), episode(7, 6, { watched: true })] });
  const map = merge.serverEpisodeMap(remote);
  assert.equal(map.size, 2);
  assert.equal(map.get('7:6')?.watched, true);
  assert.equal(merge.serverEpisodeMap({ ...remote, animeMode: true }).size, 0);
  assert.equal(merge.serverEpisodeMap(null).size, 0);
});

test('mergeEpisode : progression locale d’abord, sinon serveur ; coche = marque locale seule', () => {
  assert.deepEqual(merge.mergeEpisode({ percent: 40, hasProgress: true, watched: false }, episode(1, 1, { position: 900, duration: 1000, watched: true })),
    { percent: 40, hasProgress: true, watched: false, serverWatched: 'otherDevice', estimated: false });
  assert.deepEqual(merge.mergeEpisode({ percent: 0, hasProgress: false, watched: false }, episode(1, 1, { position: 540, duration: 1000 })),
    { percent: 54, hasProgress: true, watched: false, serverWatched: null, estimated: false });
  assert.deepEqual(merge.mergeEpisode({ percent: 0, hasProgress: false, watched: false }, episode(1, 1, { position: 900, duration: 1000, estimated: true, watched: true })),
    { percent: 90, hasProgress: true, watched: false, serverWatched: 'estimated', estimated: true });
  assert.deepEqual(merge.mergeEpisode({ percent: 0, hasProgress: false, watched: true }, episode(1, 1, { watched: true })),
    { percent: 0, hasProgress: false, watched: true, serverWatched: null, estimated: false });
  // Vu ici d'après la progression locale : pas d'indication « autre appareil ».
  assert.deepEqual(merge.mergeEpisode({ percent: 92, hasProgress: true, watched: false }, episode(1, 1, { watched: true })),
    { percent: 92, hasProgress: true, watched: false, serverWatched: null, estimated: false });
  // Marque d'épisode sur le serveur (même avec un estimé) : autre appareil.
  assert.deepEqual(merge.mergeEpisode({ percent: 0, hasProgress: false, watched: false }, episode(1, 1, { watched: true, marked: true, estimated: true })).serverWatched, 'otherDevice');
});

test('série marquée « Déjà vu » en entier : chaque épisode affiché compte comme vu (hors animé)', () => {
  assert.equal(merge.seriesFullyMarked(server({ mediaType: 'tv', markedWatched: true })), true);
  assert.equal(merge.seriesFullyMarked(server({ mediaType: 'tv', markedWatched: true, animeMode: true })), false);
  assert.equal(merge.seriesFullyMarked(server({ mediaType: 'tv' })), false);
  assert.equal(merge.seriesFullyMarked(null), false);
  // Indication à part, la coche reste celle du stockage local.
  assert.deepEqual(merge.mergeEpisode({ percent: 20, hasProgress: true, watched: false }, undefined, true),
    { percent: 20, hasProgress: true, watched: false, serverWatched: 'otherDevice', estimated: false });
});

test('durée nulle ou négative = inconnue (cas 0/0 du serveur)', () => {
  assert.equal(merge.movieResume(null, server({ position: 1556, duration: 0 })), null);
  assert.deepEqual(merge.mergeEpisode({ percent: 0, hasProgress: false, watched: false }, episode(1, 1, { position: 0, duration: 0 })),
    { percent: 0, hasProgress: false, watched: false, serverWatched: null, estimated: false });
  const result = merge.seriesResume(noLocalResume(), server({ mediaType: 'tv', season: 1, episode: 2, position: 0, duration: 0 }), { pageAnimeMode: false, availableEpisodes: [], defaultStartSeason: 1 });
  assert.equal(result.hasProgress, false);
  assert.equal(result.episodeNumber, 2);
});

function noLocalResume() {
  return { seasonNumber: 1, episodeNumber: 1, position: 0, duration: 0, hasProgress: false, updatedAt: 0 };
}

// --- Série : reprise -------------------------------------------------------------------------

const noLocal = { seasonNumber: 1, episodeNumber: 1, position: 0, duration: 0, hasProgress: false, updatedAt: 0 };
// Liste affichée : saisons 1 (10 épisodes), 2 (8) et 7 (33).
const listed = (season: number, count: number) => Array.from({ length: count }, (_, index) => ({ sa: season, epi: index + 1 }));
const context = {
  pageAnimeMode: false, availableEpisodes: [...listed(1, 10), ...listed(2, 8), ...listed(7, 33)], defaultStartSeason: 1,
};
const at = (minutes: number) => new Date(Date.UTC(2026, 9, 16, 10, minutes)).toISOString();

test('seriesResume : serveur plus ancien, de même date ou sans date (API plus ancienne) → reprise locale', () => {
  const local = { seasonNumber: 2, episodeNumber: 3, position: 100, duration: 2000, hasProgress: true, updatedAt: Date.parse(at(60)) };
  for (const lastWatchedAt of [at(0), at(60), null]) {
    const result = merge.seriesResume(local, server({ mediaType: 'tv', season: 7, episode: 5, position: 1556, duration: 2873, lastWatchedAt }), context);
    assert.deepEqual(result, { ...local, estimated: false, fromServer: false, next: false });
  }
});

test('seriesResume : le serveur plus récent gagne (épisodes vus sur un autre appareil)', () => {
  // Cet appareil s'est arrêté à S1E2 ; un autre a continué jusqu'à S1E5 depuis.
  const local = { seasonNumber: 1, episodeNumber: 2, position: 600, duration: 2400, hasProgress: true, updatedAt: Date.parse(at(0)) };
  const result = merge.seriesResume(local, server({ mediaType: 'tv', season: 1, episode: 5, position: 300, duration: 2400, lastWatchedAt: at(60) }), context);
  assert.deepEqual(result, {
    seasonNumber: 1, episodeNumber: 5, position: 300, duration: 2400, hasProgress: true, updatedAt: Date.parse(at(60)),
    estimated: false, fromServer: true, next: false,
  });
});

test('seriesResume : même épisode, la position exacte la plus récente ; un serveur sans position exacte garde celle du local', () => {
  const local = { seasonNumber: 1, episodeNumber: 3, position: 300, duration: 2400, hasProgress: true, updatedAt: Date.parse(at(0)) };
  assert.equal(merge.seriesResume(local, server({ mediaType: 'tv', season: 1, episode: 3, position: 1800, duration: 2400, lastWatchedAt: at(60) }), context).position, 1800);
  // Marque, ou estimé d'un lecteur web : le lecteur reprendra à la position locale.
  for (const overrides of [{}, { position: 1000, duration: 2400, estimated: true }]) {
    assert.deepEqual(merge.seriesResume(local, server({ mediaType: 'tv', season: 1, episode: 3, lastWatchedAt: at(60), ...overrides }), context),
      { ...local, estimated: false, fromServer: false, next: false });
  }
});

test('seriesResume : sans reprise locale, l’épisode courant du serveur', () => {
  const result = merge.seriesResume(noLocal, server({ mediaType: 'tv', season: 7, episode: 5, position: 1556, duration: 2873, estimated: true }), context);
  assert.deepEqual(result, { seasonNumber: 7, episodeNumber: 5, position: 1556, duration: 2873, hasProgress: true, updatedAt: 0, estimated: true, fromServer: true, next: false });
  // Épisode connu sans position (marque) : « Continuer S7E6 » sans temps.
  const marked = merge.seriesResume(noLocal, server({ mediaType: 'tv', season: 7, episode: 6 }), context);
  assert.deepEqual(marked, { seasonNumber: 7, episodeNumber: 6, position: 0, duration: 0, hasProgress: false, updatedAt: 0, estimated: false, fromServer: true, next: false });
});

test('seriesResume : saison ou épisode absent de la fiche, ou numérotation animé différente → local inchangé', () => {
  const remote = server({ mediaType: 'tv', season: 9, episode: 1, position: 100, duration: 2000 });
  assert.deepEqual(merge.seriesResume(noLocal, remote, context), { ...noLocal, estimated: false, fromServer: false, next: false });
  // Saison 1 affichée jusqu'à l'épisode 10 : le 11 n'est pas encore diffusé.
  const notAired = server({ mediaType: 'tv', season: 1, episode: 11, position: 100, duration: 2000, lastWatchedAt: at(60) });
  assert.deepEqual(merge.seriesResume(noLocal, notAired, context), { ...noLocal, estimated: false, fromServer: false, next: false });
  const anime = server({ mediaType: 'tv', animeMode: true, season: 2, episode: 12, position: 100, duration: 1400 });
  assert.deepEqual(merge.seriesResume(noLocal, anime, context), { ...noLocal, estimated: false, fromServer: false, next: false });
  // Fiche en mode animé et serveur en mode animé : la reprise animé est gardée (saisons TMDB non vérifiées).
  assert.deepEqual(merge.seriesResume(noLocal, anime, { ...context, pageAnimeMode: true }),
    { seasonNumber: 2, episodeNumber: 12, position: 100, duration: 1400, hasProgress: true, updatedAt: 0, estimated: false, fromServer: true, next: false });
});

test('seriesResume : épisode fini → le suivant de la liste affichée, ou l’épisode 1 de la saison affichée suivante ; dernier épisode : on y reste', () => {
  const finished = (seasonNumber: number, episodeNumber: number) => ({ seasonNumber, episodeNumber, position: 2300, duration: 2400, hasProgress: true, updatedAt: 1 });
  const next = (seasonNumber: number, episodeNumber: number) => (
    { seasonNumber, episodeNumber, position: 0, duration: 0, hasProgress: false, updatedAt: 1, estimated: false, fromServer: false, next: true }
  );
  assert.deepEqual(merge.seriesResume(finished(1, 4), null, context), next(1, 5));
  assert.deepEqual(merge.seriesResume(finished(1, 10), null, context), next(2, 1));
  // Saisons 3 à 6 absentes de la liste.
  assert.deepEqual(merge.seriesResume(finished(2, 8), null, context), next(7, 1));
  assert.deepEqual(merge.seriesResume(finished(7, 33), null, context), { ...finished(7, 33), estimated: false, fromServer: false, next: false });
  // Mode animé : la liste affichée (TMDB) n'a pas la numérotation de la reprise.
  assert.equal(merge.seriesResume(finished(1, 4), null, { ...context, pageAnimeMode: true }).episodeNumber, 4);
});

test('seriesResume : fini = 95 % ou fin d’un épisode court ; côté serveur aussi estimé vu ou marque', () => {
  const local = (position: number, duration: number) => ({ seasonNumber: 1, episodeNumber: 4, position, duration, hasProgress: true, updatedAt: 1 });
  // 8 min : le lecteur n'enregistre rien dans les 30 dernières secondes ; fini à 35 s de la fin.
  assert.equal(merge.seriesResume(local(445, 480), null, context).episodeNumber, 5);
  assert.equal(merge.seriesResume(local(444, 480), null, context).episodeNumber, 4);
  assert.equal(merge.seriesResume(local(2280, 2400), null, context).episodeNumber, 5);
  assert.equal(merge.seriesResume(local(2160, 2400), null, context).episodeNumber, 4);
  const remote = (overrides: Record<string, unknown>) => server({ mediaType: 'tv', season: 1, episode: 4, ...overrides });
  // Lecteur web : le serveur garde son épisode courant même vu.
  const estimated = remote({ position: 2100, duration: 2400, estimated: true, episodes: [episode(1, 4, { position: 2100, duration: 2400, estimated: true, watched: true })] });
  assert.equal(merge.seriesResume(noLocal, estimated, context).episodeNumber, 5);
  assert.equal(merge.seriesResume(noLocal, remote({ episodes: [episode(1, 4, { watched: true, marked: true })] }), context).episodeNumber, 5);
  // Marqué « Vu » puis revu à 20 % sur un autre appareil : à reprendre là, pas l'épisode suivant.
  const rewatched = remote({ position: 480, duration: 2400, episodes: [episode(1, 4, { position: 480, duration: 2400, watched: true, marked: true })] });
  assert.deepEqual([merge.seriesResume(noLocal, rewatched, context).episodeNumber, merge.seriesResume(noLocal, rewatched, context).position], [4, 480]);
  // Exact à 90 % : vu pour l'onglet, mais encore à reprendre.
  const exact = remote({ position: 2160, duration: 2400, episodes: [episode(1, 4, { position: 2160, duration: 2400, watched: true })] });
  assert.equal(merge.seriesResume(noLocal, exact, context).episodeNumber, 4);
});

// --- Dernier épisode du stockage local -------------------------------------------------------

function storage(values: Record<string, string>) {
  const keys = Object.keys(values);
  return { length: keys.length, key: (index: number) => keys[index] ?? null, getItem: (key: string) => values[key] ?? null };
}

test('latestLocalEpisode : l’entrée continueWatching est datée de sa dernière ouverture ou lecture, la plus récente', () => {
  // S1E3 lu, puis S1E2 rouvert : sa progression est plus ancienne que S1E3.
  const values = {
    continueWatching: JSON.stringify({ tv: [{ id: 1399, currentEpisode: { season: 1, episode: 2 }, lastAccessed: at(60) }] }),
    progress_tv_1399_s1_e2: JSON.stringify({ position: 600, duration: 2400, timestamp: at(0) }),
    progress_tv_1399_s1_e3: JSON.stringify({ position: 900, duration: 2400, timestamp: at(30) }),
  };
  assert.deepEqual(merge.latestLocalEpisode('1399', storage(values)), { season: 1, episode: 2, timestamp: Date.parse(at(60)), position: 600, duration: 2400 });
  // Une progression plus récente que l'entrée continueWatching l'emporte.
  const later = { ...values, progress_tv_1399_s1_e4: JSON.stringify({ position: 1200, duration: 2400, timestamp: at(90) }) };
  assert.deepEqual(merge.latestLocalEpisode('1399', storage(later)), { season: 1, episode: 4, timestamp: Date.parse(at(90)), position: 1200, duration: 2400 });
});

// --- Écriture de la reprise du serveur dans le stockage local (le lecteur lit progress_*) -----

test('seedProgress : seulement une position exacte venue du serveur, au format du lecteur', () => {
  const now = '2026-10-16T12:00:00.000Z';
  assert.deepEqual(JSON.parse(merge.seedProgress({ position: 1556, duration: 2873, estimated: false, fromServer: true }, now)!),
    { position: 1556, timestamp: now, duration: 2873 });
  assert.equal(merge.seedProgress({ position: 1556, duration: 2873, estimated: true, fromServer: true }, now), null);
  assert.equal(merge.seedProgress({ position: 1556, duration: 2873, estimated: false, fromServer: false }, now), null);
  assert.equal(merge.seedProgress({ position: 0, duration: 2873, estimated: false, fromServer: true }, now), null);
});

test('seedEpisodeProgress : position du serveur datée du serveur, à la place d’une valeur locale absente ou plus ancienne', () => {
  const resume = { position: 1556, duration: 2873, estimated: false, fromServer: true, updatedAt: Date.parse(at(60)) };
  const now = at(120);
  const stored = (timestamp: string) => JSON.stringify({ position: 300, timestamp, duration: 2873 });
  const seeded = { position: 1556, timestamp: at(60), duration: 2873 };
  assert.deepEqual(JSON.parse(merge.seedEpisodeProgress(resume, null, now)!), seeded);
  assert.deepEqual(JSON.parse(merge.seedEpisodeProgress(resume, stored(at(0)), now)!), seeded);
  assert.equal(merge.seedEpisodeProgress(resume, stored(at(60)), now), null);
  // Sans date du serveur (API plus ancienne) : une clé absente seulement, datée de maintenant.
  assert.deepEqual(JSON.parse(merge.seedEpisodeProgress({ ...resume, updatedAt: 0 }, null, now)!), { ...seeded, timestamp: now });
  assert.equal(merge.seedEpisodeProgress({ ...resume, updatedAt: 0 }, stored(at(0)), now), null);
});
