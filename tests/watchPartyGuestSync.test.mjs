import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { sourceEffect, sourceFunction, sourceJsxHandler } from './helpers/sourceFunction.mjs';

// La personne vient d'agir (clic, toucher, touche) : sans cela, un événement du
// lecteur n'est pas un geste perso. Vrai par défaut ; un test le coupe.
let userActed = true;

const SYNC = 'src/utils/watchpartySync.ts';
const ROOM = 'src/pages/WatchPartyRoom.tsx';
const isTimelineJump = sourceFunction(SYNC, 'isTimelineJump');
const classicSyncThreshold = sourceFunction(SYNC, 'classicSyncThreshold', {
  PAUSED_SYNC_THRESHOLD_SECONDS: sourceFunction(SYNC, 'PAUSED_SYNC_THRESHOLD_SECONDS'),
});
// Mesure du temps de reprise, sur une horloge du test.
const clock = { now: 0 };
const realMeasureSeekLoad = sourceFunction(SYNC, 'measureSeekLoad', {
  MAX_SEEK_LOAD_SECONDS: sourceFunction(SYNC, 'MAX_SEEK_LOAD_SECONDS'),
});
const measureSeekLoad = (video, target, onMeasured) => realMeasureSeekLoad(video, target, onMeasured, () => clock.now);
const bufferedRangeStart = sourceFunction(SYNC, 'bufferedRangeStart');
const usesSyncEngine = sourceFunction(SYNC, 'usesSyncEngine');

const identity = (value) => value;

// Élément vidéo réduit à ce que lisent le lecteur et le salon.
function fakeVideo({ currentTime = 0, readyState = 1, paused = true, seeking = false, buffered = [] } = {}) {
  const video = new EventTarget();
  Object.assign(video, { currentTime, readyState, paused, seeking, duration: 120, buffered: timeRanges(buffered) });
  return video;
}

// `TimeRanges` à partir de paires [début, fin].
function timeRanges(pairs) {
  return { length: pairs.length, start: (i) => pairs[i][0], end: (i) => pairs[i][1] };
}

test('invité : le premier chargement ne ramène pas la vidéo à la position d\'arrivée dans le salon', () => {
  const video = fakeVideo();
  const seeks = [];
  const loadProgress = sourceFunction('src/components/HLSPlayer.tsx', 'loadProgress', {
    useCallback: identity,
    videoRef: { current: video },
    getProgressKey: () => 'progress_1001',
    setHasLoadedProgress: () => {},
    readLocalStorage: () => JSON.stringify({ position: 40 }),
    seekVideoSafely: (target, time) => { target.currentTime = time; seeks.push(time); },
    initialTime: 5,
    isWatchPartyGuest: true,
  });

  loadProgress();
  // Réseau lent : le salon a déjà recalé l'invité sur l'hôte avant que la vidéo puisse jouer.
  video.currentTime = 8.6;
  video.readyState = 3;
  video.dispatchEvent(new Event('canplay'));

  assert.deepEqual(seeks, []);
  assert.equal(video.currentTime, 8.6);
});

test('hors watch party, le premier chargement reprend toujours à la position demandée', () => {
  const video = fakeVideo();
  const seeks = [];
  const loadProgress = sourceFunction('src/components/HLSPlayer.tsx', 'loadProgress', {
    useCallback: identity,
    videoRef: { current: video },
    getProgressKey: () => 'progress_1001',
    setHasLoadedProgress: () => {},
    readLocalStorage: () => null,
    seekVideoSafely: (target, time) => { target.currentTime = time; seeks.push(time); },
    initialTime: 5,
    isWatchPartyGuest: undefined,
  });

  loadProgress();
  video.readyState = 3;
  video.dispatchEvent(new Event('canplay'));

  assert.deepEqual(seeks, [5]);
});

// Recalage du salon et réaction de l'invité à la fin d'un déplacement de la vidéo.
// `worker` note les retours au salon et les détachements demandés par la page.
function guestRoom({ video, master, controlMode = 'host', placed = true, mode = 'classic', waited = false, detached = false }) {
  const syncModeRef = { current: mode };
  const seeks = [];
  const emitted = [];
  const worker = [];
  const playerRef = {
    current: {
      getVideoElement: () => video,
      getCurrentTime: () => video.currentTime,
      isPaused: () => video.paused,
      seek: (time) => { video.currentTime = time; seeks.push(time); },
    },
  };
  const syncSeekTargetRef = { current: null };
  const syncSeek = sourceFunction('src/pages/WatchPartyRoom.tsx', 'syncSeek', {
    useCallback: identity,
    playerRef,
    syncSeekTargetRef,
    syncSeekLoadSecondsRef: { current: 0 },
    stopSyncSeekMeasureRef: { current: null },
    measureSeekLoad,
    bufferedRangeStart,
    syncModeRef,
    losslessExcludedRef: { current: false },
    HTMLMediaElement: { HAVE_FUTURE_DATA: 3 },
    usesSyncEngine,
  });
  const handlePlayerSeeked = sourceFunction('src/pages/WatchPartyRoom.tsx', 'handlePlayerSeeked', {
    useCallback: identity,
    syncModeRef,
    losslessExcludedRef: { current: false },
    masterPlaybackStateRef: { current: master },
    isSyncingRef: { current: false },
    syncSeekTargetRef,
    lastPlaybackEventTimeRef: { current: 0 },
    lastPlaybackEventTypeRef: { current: null },
    lastSeekSourceTimeRef: { current: 0 },
    playerRef,
    syncSeek,
    isCurrentUserHost: false,
    playerPlacedRef: { current: placed },
    coHosts: [],
    userId: 'invite',
    controlMode,
    masterPlaybackState: master,
    socketRef: { current: {} },
    emitPlaybackAction: (data) => emitted.push(['playback:update', data]),
    setLocalPlayerVisualState: () => {},
    commitLocalMasterPlaybackState: () => {},
    usesSyncEngine,
    fluidDetachedRef: { current: detached },
    losslessWaitedRef: { current: waited },
    detachFromRoom: () => worker.push('detach'),
    userActedRecently: () => userActed,
    rejoinRoom: () => worker.push('rejoin'),
  });
  return { seeks, emitted, worker, syncSeek, handlePlayerSeeked };
}

test('invité : la fin tardive d\'un recalage n\'est pas prise pour un déplacement de l\'invité', () => {
  const video = fakeVideo({ currentTime: 8, paused: false, readyState: 4 });
  const master = { isPlaying: true, position: 10.6, updatedAt: 0, updatedBy: 'hote' };
  const { seeks, syncSeek, handlePlayerSeeked } = guestRoom({ video, master });

  syncSeek(10.6);
  // Réseau lent : le saut se termine 1,8 s plus tard, l'hôte a mis en pause à 12 s entre-temps.
  master.isPlaying = false;
  master.position = 12;
  handlePlayerSeeked();

  assert.deepEqual(seeks, [10.6]);
});

test('invité : pas de nouveau recalage tant que la vidéo charge encore le précédent', () => {
  const video = fakeVideo({ currentTime: 10, paused: false, readyState: 4 });
  const { seeks, syncSeek } = guestRoom({ video, master: null });

  syncSeek(10);
  video.seeking = true;
  syncSeek(12);
  video.seeking = false;
  video.readyState = 2; // lecture bloquée en attente de données
  syncSeek(14);
  video.readyState = 4;
  syncSeek(16);

  assert.deepEqual(seeks, [10, 16]);
});

test('invité : un vrai déplacement de l\'invité est toujours annulé', () => {
  const video = fakeVideo({ currentTime: 40, paused: false, readyState: 4 });
  const master = { isPlaying: true, position: 12, updatedAt: 0, updatedBy: 'hote' };
  const { seeks, handlePlayerSeeked } = guestRoom({ video, master });

  handlePlayerSeeked();

  assert.deepEqual(seeks, [12]);
});

test('Synchro : le lecteur d\'un invité que le salon attend n\'est pas renvoyé en avant par la page', () => {
  // Le salon s'est arrêté à 40 s pour attendre cet invité, encore à 37 s ; son
  // lecteur se recale de lui-même (reprise après blocage). Le renvoyer à 40 s
  // lui ferait rater 3 s : c'est le worker qui décide, sans jamais sauter en avant.
  const video = fakeVideo({ currentTime: 37, paused: true, readyState: 4 });
  const master = { isPlaying: false, position: 40, updatedAt: 0, updatedBy: 'hote' };
  const { seeks, emitted, worker, handlePlayerSeeked } = guestRoom({ video, master, mode: 'lossless', waited: true });

  handlePlayerSeeked();

  assert.deepEqual(seeks, []);
  assert.deepEqual(emitted, []);
  assert.deepEqual(worker, [], 'pas un geste : rien à annuler');
});

test('Synchro, hôte seul : le saut d\'un invité sans contrôle est annulé, le worker le replace', () => {
  // Il recule de 10 s : au lieu que le salon l'attende, il revient avec les autres.
  const video = fakeVideo({ currentTime: 30, paused: false, readyState: 4 });
  const master = { isPlaying: true, position: 40, updatedAt: 0, updatedBy: 'hote' };
  const { seeks, emitted, worker, handlePlayerSeeked } = guestRoom({ video, master, mode: 'lossless' });

  handlePlayerSeeked();

  assert.deepEqual(worker, ['rejoin']);
  assert.deepEqual(seeks, [], 'la page ne vise pas elle-même une position périmée');
  assert.deepEqual(emitted, []);
});

test('Fluide, hôte seul : le saut d\'un invité sans contrôle est pour lui seul', () => {
  const video = fakeVideo({ currentTime: 90, paused: false, readyState: 4 });
  const master = { isPlaying: true, position: 40, updatedAt: 0, updatedBy: 'hote' };
  const { seeks, emitted, worker, handlePlayerSeeked } = guestRoom({ video, master, mode: 'pro' });

  handlePlayerSeeked();

  assert.deepEqual(worker, ['detach']);
  assert.deepEqual(seeks, [], 'pas de réversion');
  assert.deepEqual(emitted, [], 'pas de geste pour le salon');
});

test('Fluide et Synchro : un saut du lecteur lui-même (sans action de la personne) n\'est pas un geste', () => {
  // Saut interrompu pendant le placement, petit saut du lecteur pendant un chargement…
  userActed = false;
  try {
    for (const mode of ['pro', 'lossless']) {
      const video = fakeVideo({ currentTime: 90, paused: false, readyState: 4 });
      const master = { isPlaying: true, position: 40, updatedAt: 0, updatedBy: 'hote' };
      const { seeks, emitted, worker, handlePlayerSeeked } = guestRoom({ video, master, mode });
      handlePlayerSeeked();
      assert.deepEqual(worker, [], `${mode} : ni détachement ni replacement`);
      assert.deepEqual(seeks, [], `${mode} : pas de réversion`);
      assert.deepEqual(emitted, [], `${mode} : pas de geste pour le salon`);
    }
  } finally {
    userActed = true;
  }
});

test('Synchro : un saut pendant qu\'on attend sur place garde le salon en lecture', () => {
  // Ce lecteur, en avance, est arrêté le temps que les autres le rejoignent.
  const video = fakeVideo({ currentTime: 80, paused: true, readyState: 4 });
  const master = { isPlaying: true, position: 20, updatedAt: Date.now(), updatedBy: 'hote' };
  const { emitted, handlePlayerSeeked } = guestRoom({ video, master, controlMode: 'democratic', mode: 'lossless' });

  handlePlayerSeeked();

  assert.deepEqual(emitted, [['playback:update', { isPlaying: true, position: 80, reason: 'seek' }]]);
});

test('mode classique : à la pause, l\'invité est aligné sur l\'image de l\'hôte', () => {
  const file = 'src/utils/watchpartySync.ts';
  const classicSyncThreshold = sourceFunction(file, 'classicSyncThreshold', {
    PAUSED_SYNC_THRESHOLD_SECONDS: sourceFunction(file, 'PAUSED_SYNC_THRESHOLD_SECONDS'),
  });
  const gap = 0.9; // retard gardé après un blocage de chargement

  assert.equal(gap > classicSyncThreshold(true), false, 'en lecture, la position reçue a l\'âge du trajet : pas de saut');
  assert.equal(gap > classicSyncThreshold(false), true, 'à la pause, l\'écart doit être corrigé avant la reprise');
});

test('un recalage resté sans fin n\'empêche pas de diffuser le déplacement suivant', () => {
  const video = fakeVideo({ currentTime: 8, paused: false, readyState: 4 });
  const master = { isPlaying: true, position: 10, updatedAt: 0, updatedBy: 'autre' };
  const { emitted, syncSeek, handlePlayerSeeked } = guestRoom({ video, master, controlMode: 'democratic' });

  syncSeek(10); // la source change pendant ce saut : son `seeked` n'arrivera jamais
  video.currentTime = 40; // puis le participant se déplace lui-même
  handlePlayerSeeked();

  assert.deepEqual(emitted, [['playback:update', { isPlaying: true, position: 40, reason: 'seek' }]]);
});

test('un vrai saut dans la lecture de l\'hôte est suivi même pendant un chargement', () => {
  const video = fakeVideo({ currentTime: 10, paused: false, readyState: 2 });
  const { seeks, syncSeek } = guestRoom({ video, master: null });

  syncSeek(11.5); // simple dérive pendant le chargement : reportée
  syncSeek(60, { force: true }); // l'hôte a sauté à 60 s : on le suit tout de suite

  assert.deepEqual(seeks, [60]);
});

test('en pause, l\'invité est recalé même si son chargement n\'est pas fini', () => {
  const video = fakeVideo({ currentTime: 10, paused: true, readyState: 1 });
  const { seeks, syncSeek } = guestRoom({ video, master: null });

  syncSeek(11);
  // Ce recalage charge encore quand l'hôte, en pause, se déplace à 12 s.
  video.seeking = true;
  syncSeek(12);

  assert.deepEqual(seeks, [11, 12]);
});

test('déplacement de l\'utilisateur en cours : le salon ne le ramène pas avant sa fin', () => {
  const video = fakeVideo({ currentTime: 100, paused: true, readyState: 1 });
  const { seeks, emitted, syncSeek, handlePlayerSeeked } = guestRoom({ video, master: null, controlMode: 'democratic' });

  // En pause, il vise 500 s, pas encore chargé : un recalage vers 100 s arrive.
  video.currentTime = 500;
  video.seeking = true;
  syncSeek(100);
  syncSeek(100, { force: true });
  assert.deepEqual(seeks, []);
  // Son déplacement se termine : il est diffusé.
  video.seeking = false;
  handlePlayerSeeked();
  assert.deepEqual(emitted.map(([event, data]) => [event, data.position]), [['playback:update', 500]]);
});

test('deux sauts rapides sont diffusés tous les deux, un même saut signalé deux fois une seule', () => {
  const video = fakeVideo({ currentTime: 100, paused: false, readyState: 4 });
  const { emitted, handlePlayerSeeked } = guestRoom({ video, master: null, controlMode: 'democratic' });
  // « +10 s » cliqué deux fois sur une zone déjà chargée.
  video.currentTime = 110;
  handlePlayerSeeked();
  video.currentTime = 120;
  handlePlayerSeeked();
  handlePlayerSeeked();
  assert.deepEqual(emitted.map(([, data]) => data.position), [110, 120]);
});

test('host-only : un invité sans contrôle est remis à l\'état du salon même avant d\'être placé', () => {
  const video = fakeVideo({ currentTime: 10, paused: true, readyState: 4 });
  const master = { isPlaying: false, position: 10, updatedAt: 0, updatedBy: 'hote' };
  const { seeks, emitted, handlePlayerSeeked } = guestRoom({ video, master, placed: false });
  video.currentTime = 50;
  handlePlayerSeeked();
  assert.deepEqual(seeks, [10]);
  assert.deepEqual(emitted, []);
});

test('discontinuité : un saut de l\'hôte se distingue de sa lecture normale', () => {
  const isTimelineJump = sourceFunction('src/utils/watchpartySync.ts', 'isTimelineJump');
  const playing = { isPlaying: true, position: 10, updatedAt: 100_000, updatedBy: 'hote' };
  const paused = { ...playing, isPlaying: false };

  assert.equal(isTimelineJump(playing, { ...playing, position: 13, updatedAt: 103_000 }), false, 'lecture continue');
  assert.equal(isTimelineJump(playing, { ...playing, position: 60, updatedAt: 101_000 }), true, 'saut en avant');
  assert.equal(isTimelineJump(playing, { ...playing, position: 5, updatedAt: 101_000 }), true, 'saut en arrière');
  assert.equal(isTimelineJump(paused, { ...paused, updatedAt: 105_000 }), false, 'pause qui dure');
  assert.equal(isTimelineJump(paused, { ...paused, position: 40, updatedAt: 105_000 }), true, 'saut pendant la pause');
  assert.equal(isTimelineJump(null, playing), true, 'premier état reçu');
});

// Vrai gestionnaire `socket.on('playback:state')` du salon, branché sur un faux lecteur.
function playbackStateHandler(file, bindings) {
  const source = ts.createSourceFile(file, readFileSync(new URL(`../${file}`, import.meta.url), 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  let handler;
  const visit = (node) => {
    if (ts.isCallExpression(node) && node.expression.getText(source) === 'socket.on' && node.arguments[0]?.getText(source) === "'playback:state'") {
      handler = node.arguments[1].getText(source);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  const js = ts.transpile(`const handler = ${handler};`, { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None });
  return new Function(...Object.keys(bindings), `${js}\nreturn handler;`)(...Object.values(bindings));
}

// Salon d'un invité en mode classique : vrai `syncSeek` et vrai gestionnaire d'état.
function classicGuest(video, { previous = null, local = null, onSeek = () => {}, pending = 0 } = {}) {
  const actions = [];
  const playerRef = {
    current: {
      getVideoElement: () => video,
      getCurrentTime: () => video.currentTime,
      isPaused: () => video.paused,
      seek: (time) => { video.currentTime = time; actions.push(['seek', +time.toFixed(2)]); onSeek(time); },
      pause: () => { video.paused = true; actions.push(['pause']); },
      play: async () => { video.paused = false; actions.push(['play']); },
    },
  };
  const syncSeekTargetRef = { current: null };
  const syncSeek = sourceFunction(ROOM, 'syncSeek', {
    useCallback: identity,
    playerRef,
    syncSeekTargetRef,
    syncSeekLoadSecondsRef: { current: 0 },
    stopSyncSeekMeasureRef: { current: null },
    measureSeekLoad,
    bufferedRangeStart,
    syncModeRef: { current: 'classic' },
    losslessExcludedRef: { current: false },
    HTMLMediaElement: { HAVE_FUTURE_DATA: 3 },
    usesSyncEngine,
  });
  const onState = playbackStateHandler(ROOM, {
    mounted: true,
    pendingPlaybackActionsRef: { current: pending },
    playerRef,
    masterPlaybackStateRef: { current: local ?? previous },
    lastServerPlaybackStateRef: { current: previous },
    playerPlacedRef: { current: true },
    HTMLMediaElement: { HAVE_METADATA: 1 },
    setMasterPlaybackState: () => {},
    setLocalPlayerVisualState: () => {},
    syncModeRef: { current: 'classic' },
    postSyncWorkerMessage: () => false,
    isCurrentUserHost: false,
    lastSeekSourceTimeRef: { current: 0 },
    userId: 'invite',
    isSyncingRef: { current: false },
    setTimeout: () => 0,
    isTimelineJump,
    classicSyncThreshold,
    usesSyncEngine,
    syncSeek,
  });
  const quiet = (state) => {
    const { log, warn } = console;
    console.log = () => {};
    console.warn = () => {};
    try { onState(state); } finally { console.log = log; console.warn = warn; }
  };
  return { actions, onState: quiet, syncSeek };
}

const state = (position, isPlaying, updatedAt) => ({ isPlaying, position, updatedAt, updatedBy: 'hote' });

test('salon classique : seuil serré à la pause, large en lecture', () => {
  const playing = fakeVideo({ currentTime: 10, paused: false, readyState: 4 });
  const guest = classicGuest(playing, { previous: state(9, true, 0) });
  guest.onState(state(10.8, true, 1000)); // 0,8 s d'écart en lecture : l'âge du trajet, pas de saut
  assert.deepEqual(guest.actions, []);

  const paused = fakeVideo({ currentTime: 10, paused: true, readyState: 4 });
  const atPause = classicGuest(paused, { previous: state(10.8, false, 1000) });
  atPause.onState(state(10.8, false, 2000)); // même écart, hôte arrêté : on s'aligne
  assert.deepEqual(atPause.actions, [['seek', 10.8]]);
});

test('salon classique : un saut de l\'hôte est suivi même si l\'invité charge', () => {
  const video = fakeVideo({ currentTime: 100, paused: false, readyState: 2 });
  const guest = classicGuest(video, { previous: state(100, true, 0) });
  guest.onState(state(102, true, 1000)); // dérive pendant le chargement : reportée
  guest.onState(state(1800, true, 2000)); // l'hôte saute à 30 min
  assert.deepEqual(guest.actions, [['seek', 1800]]);
});

test('salon classique : à une pause reçue en plein chargement, l\'invité s\'arrête puis s\'aligne', () => {
  // Mode démocratique : aucune position ne suivra pour relancer un recalage reporté.
  const video = fakeVideo({ currentTime: 97, paused: false, readyState: 2 });
  const guest = classicGuest(video, { previous: state(99, true, 0) });
  guest.onState(state(100, false, 1000));
  assert.deepEqual(guest.actions, [['pause'], ['seek', 100]]);
});

test('recalage en lecture : on vise là où sera l\'hôte, d\'après la reprise précédente', () => {
  clock.now = 0;
  const video = fakeVideo({ currentTime: 8, paused: false, readyState: 4 });
  const { seeks, syncSeek } = guestRoom({ video, master: null });

  syncSeek(10);
  // La vidéo repart 3 s plus tard ; au premier `timeupdate`, elle a rejoué 0,25 s.
  clock.now = 3250;
  video.currentTime = 10.25;
  video.dispatchEvent(new Event('timeupdate'));
  syncSeek(20);
  // En pause, l'hôte ne bouge pas : pas de compensation.
  video.paused = true;
  syncSeek(30);

  assert.deepEqual(seeks, [10, 23, 30]);
});

test('recalage en lecture : un saut venu d\'ailleurs pendant la mesure ne fausse pas la compensation', () => {
  clock.now = 0;
  const video = fakeVideo({ currentTime: 8, paused: false, readyState: 4 });
  const { seeks, syncSeek } = guestRoom({ video, master: null });

  syncSeek(10);
  // Le saut du salon lui-même ne coupe pas la mesure.
  video.currentTime = 10;
  video.dispatchEvent(new Event('seeking'));
  // Puis le lecteur se place seul plus loin (restauration au chargement).
  clock.now = 1000;
  video.currentTime = 12;
  video.dispatchEvent(new Event('seeking'));
  clock.now = 6000;
  video.currentTime = 12.2;
  video.dispatchEvent(new Event('timeupdate'));
  syncSeek(20);

  assert.deepEqual(seeks, [10, 20]);
});

test('recalage en lecture : une position déjà chargée se rejoint sans compensation ni nouvelle mesure', () => {
  clock.now = 0;
  const video = fakeVideo({ currentTime: 8, paused: false, readyState: 4 });
  const { seeks, syncSeek } = guestRoom({ video, master: null });

  // Premier recalage hors tampon : reprise mesurée à 3 s.
  syncSeek(10);
  clock.now = 3250;
  video.currentTime = 10.25;
  video.dispatchEvent(new Event('timeupdate'));
  // L'hôte, bloqué, est revenu derrière l'invité : 60 s est déjà chargé.
  video.buffered = timeRanges([[50, 75]]);
  syncSeek(60);
  clock.now = 3400;
  video.currentTime = 60.1;
  video.dispatchEvent(new Event('timeupdate'));
  // Ce saut immédiat n'a pas remplacé la mesure : le suivant, hors tampon, reste compensé.
  syncSeek(90);

  assert.deepEqual(seeks, [10, 60, 93]);
});

test('recalage en lecture : une cible compensée déjà chargée se rejoint au début de la zone chargée', () => {
  clock.now = 0;
  const video = fakeVideo({ currentTime: 8, paused: false, readyState: 4 });
  const { seeks, syncSeek } = guestRoom({ video, master: null });

  syncSeek(10);
  clock.now = 3250;
  video.currentTime = 10.25;
  video.dispatchEvent(new Event('timeupdate'));
  // 60 s n'est pas chargé, mais 63 s (60 + 3) l'est, depuis 61 s.
  video.buffered = timeRanges([[61, 80]]);
  syncSeek(60);
  clock.now = 3300;
  video.currentTime = 61.05;
  video.dispatchEvent(new Event('timeupdate'));
  // Ce départ immédiat n'a pas remplacé les 3 s mesurées.
  syncSeek(100);

  assert.deepEqual(seeks, [10, 61, 103]);
});

test('nouvelle source : le temps de reprise mesuré repart de zéro', () => {
  const syncSeekLoadSecondsRef = { current: 3 };
  let stopped = 0;
  const stopSyncSeekMeasureRef = { current: () => { stopped++; } };
  const reset = sourceEffect(ROOM, 'syncSeekLoadSecondsRef.current = 0', { syncSeekLoadSecondsRef, stopSyncSeekMeasureRef });

  reset();

  assert.equal(syncSeekLoadSecondsRef.current, 0);
  assert.equal(stopped, 1);
  assert.equal(stopSyncSeekMeasureRef.current, null);
});

test('recalage en lecture près de la fin : la cible reste dans la vidéo', () => {
  clock.now = 0;
  const video = fakeVideo({ currentTime: 100, paused: false, readyState: 4 });
  const { seeks, syncSeek } = guestRoom({ video, master: null });

  syncSeek(105);
  clock.now = 3100;
  video.currentTime = 105.1;
  video.dispatchEvent(new Event('timeupdate'));
  // 118 + 3 s dépasserait les 120 s de la vidéo.
  syncSeek(118);

  assert.deepEqual(seeks, [105, 118]);
});

test('geste local pas encore confirmé : un état relayé avant lui ne le défait pas', () => {
  // Ce participant vient de mettre en pause ; le battement de l'hôte relayé
  // juste avant que le serveur traite cette pause lui arrive ensuite.
  const video = fakeVideo({ currentTime: 30, paused: true, readyState: 4 });
  const guest = classicGuest(video, { previous: state(25, true, 0), pending: 1 });
  guest.onState(state(31, true, 1000));
  assert.deepEqual(guest.actions, []);
});

test('saut d\'un autre participant : jugé sur le dernier état du serveur, pas sur l\'action locale', () => {
  // Ce participant (mode démocratique) vient de sauter à 50 s ; son action
  // locale est datée par son horloge, en avance de 4 s sur celle du serveur.
  const video = fakeVideo({ currentTime: 50, paused: false, readyState: 2 });
  const guest = classicGuest(video, { previous: state(10, true, 0), local: state(50, true, 5000) });
  // Un autre participant ramène tout le monde à 46,5 s pendant que la vidéo charge.
  guest.onState(state(46.5, true, 1000));
  assert.deepEqual(guest.actions, [['seek', 46.5]]);
});

test('mauvais réseau : chaque recalage coûte 3 s de chargement, l\'invité finit calé sans boucle', () => {
  // Simulation pas à pas : l'hôte joue depuis 0 et envoie sa position chaque
  // seconde (trajet 0,4 s). Chez l'invité, un creux réseau fige la vidéo de 10 à
  // 13 s, puis chaque saut la bloque 3 s, le temps de charger la nouvelle position.
  const LOAD = 3;
  const LATENCY = 0.4;
  const STEP = 0.05;
  clock.now = 0;
  const video = fakeVideo({ currentTime: 0, paused: false, readyState: 4 });
  let readyAt = 0;
  let seeks = 0;
  const guest = classicGuest(video, {
    previous: state(0, true, 0),
    onSeek: () => { seeks++; video.seeking = true; video.readyState = 1; readyAt = clock.now + LOAD * 1000; },
  });
  const inbox = [];
  for (let i = 1; i <= 120 / STEP; i++) {
    clock.now = Math.round(i * STEP * 1000);
    if (clock.now === 10_000) { video.readyState = 2; readyAt = 13_000; }
    if (clock.now >= readyAt && video.readyState < 4) { video.seeking = false; video.readyState = 4; }
    if (video.readyState === 4) {
      video.currentTime += STEP;
      video.dispatchEvent(new Event('timeupdate'));
    }
    if (clock.now % 1000 === 0) inbox.push({ at: clock.now + LATENCY * 1000, state: state(clock.now / 1000, true, clock.now) });
    while (inbox.length && inbox[0].at <= clock.now) guest.onState(inbox.shift().state);
  }
  const gap = 120 - video.currentTime;
  assert.ok(seeks <= 3, `au plus 3 recalages attendus, ${seeks} faits`);
  assert.ok(Math.abs(gap) < 1.5, `écart final ${gap.toFixed(2)} s`);
});

test('Fluide : un ordre de saut planifié est suivi même pendant un chargement', () => {
  const video = fakeVideo({ currentTime: 100, paused: false, readyState: 2 });
  const { seeks, syncSeek } = guestRoom({ video, master: null });
  const applySyncCommand = sourceFunction(ROOM, 'applySyncCommand', {
    useCallback: identity,
    playerRef: { current: { getVideoElement: () => video } },
    isSyncingRef: { current: false },
    syncSeek,
    setTimeout: () => 0,
  });

  applySyncCommand({ type: 'command', action: 'seek', value: 102 }); // dérive : reportée
  applySyncCommand({ type: 'command', action: 'seek', value: 1800, force: true }); // saut de l'hôte

  assert.deepEqual(seeks, [1800]);
});

test('Fluide et Synchro : un saut de placement du worker n\'est pas reporté pendant un chargement', () => {
  for (const mode of ['pro', 'lossless']) {
    const video = fakeVideo({ currentTime: 100, paused: false, readyState: 2 });
    const { seeks, syncSeek } = guestRoom({ video, master: null, mode });
    // Le worker espace ses sauts de placement : reporté ici, celui-ci serait perdu.
    syncSeek(300);
    assert.deepEqual(seeks, [300], mode);
  }
});

test('saisie : taper ou cliquer dans un champ (chat) n\'est pas un geste sur le lecteur', () => {
  const TEXT_ENTRY_SELECTOR = sourceFunction(ROOM, 'TEXT_ENTRY_SELECTOR');
  class FakeElement {
    constructor(field) { this.field = field; }
    closest(selector) { return this.field && selector === TEXT_ENTRY_SELECTOR ? this : null; }
  }
  const listeners = {};
  const lastUserInputAtRef = { current: 0 };
  const listen = sourceEffect(ROOM, 'noteUserInput', {
    window: { addEventListener: (name, listener) => { listeners[name] = listener; }, removeEventListener: () => {} },
    lastUserInputAtRef,
    Element: FakeElement,
    TEXT_ENTRY_SELECTOR,
  });
  listen();
  listeners.keydown({ target: new FakeElement(true) });
  listeners.pointerdown({ target: new FakeElement(true) });
  assert.equal(lastUserInputAtRef.current, 0);
  listeners.keydown({ target: new FakeElement(false) });
  assert.ok(lastUserInputAtRef.current > 0);
});

test('repli sans worker dans un salon Fluide ou Synchro : l\'état du salon est redemandé toutes les 2 s', () => {
  const run = (roomMode, localMode) => {
    const intervals = [];
    const emitted = [];
    const poll = sourceEffect(ROOM, 'FALLBACK_STATE_POLL_MS', {
      roomInfo: { syncMode: roomMode },
      syncMode: localMode,
      socketState: 'connected',
      SocketState: { CONNECTED: 'connected' },
      usesSyncEngine,
      socketRef: { current: { emit: (event) => emitted.push(event) } },
      setInterval: (fn, ms) => { intervals.push(ms); fn(); return 1; },
      clearInterval: () => {},
      FALLBACK_STATE_POLL_MS: sourceFunction(ROOM, 'FALLBACK_STATE_POLL_MS'),
    });
    poll();
    return { intervals, emitted };
  };
  for (const roomMode of ['pro', 'lossless']) {
    assert.deepEqual(run(roomMode, 'classic'), { intervals: [2000], emitted: ['playback:getState'] }, roomMode);
    assert.deepEqual(run(roomMode, roomMode), { intervals: [], emitted: [] }, `${roomMode} avec worker`);
  }
  assert.deepEqual(run('classic', 'classic'), { intervals: [], emitted: [] }, 'classique : l\'hôte donne ses battements');
});

test('participant sans contrôle : pas de saut d\'intro, ni automatique ni proposé', () => {
  const disabled = (canControlPlayback) => sourceJsxHandler(ROOM, 'disableSegmentSkips', 'canControlPlayback', { canControlPlayback });
  assert.equal(disabled(false), true);
  assert.equal(disabled(true), false);
});

// Effet « position de départ » du lecteur, sur une vidéo qui garde ses écouteurs.
function sourceRestore(src, initialTime, appliedRef, seeks) {
  const listeners = {};
  const video = {
    addEventListener: (type, listener) => { listeners[type] = listener; },
    removeEventListener: (type) => { delete listeners[type]; },
  };
  const cleanup = sourceEffect('src/components/HLSPlayer.tsx', 'handleSourceLoaded', {
    videoRef: { current: video },
    initialTime,
    src,
    initialTimeAppliedSrcRef: appliedRef,
    seekVideoSafely: (_video, time) => seeks.push(time),
  })();
  return { loadedMetadata: () => listeners.loadedmetadata?.(), cleanup };
}

test('le média rattaché par hls.js ne renvoie pas le lecteur à sa position de départ', () => {
  const applied = { current: null };
  const seeks = [];
  const first = sourceRestore('a.m3u8', 12, applied, seeks);
  first.loadedMetadata();
  // recoverMediaError (nouveau décodeur) : même source, `loadedmetadata` de nouveau.
  first.loadedMetadata();
  first.cleanup();
  // Dans un salon, la position de départ suit le salon ; la source reste la même.
  const sameSource = sourceRestore('a.m3u8', 50, applied, seeks);
  sameSource.loadedMetadata();
  sameSource.cleanup();
  assert.deepEqual(seeks, [12]);
  // Une autre source repart bien de sa position de départ.
  sourceRestore('b.m3u8', 30, applied, seeks).loadedMetadata();
  assert.deepEqual(seeks, [12, 30]);
});

// ——— Mode démocratique et co-hôtes ———

test('le lecteur du salon se redessine quand les droits du participant changent', () => {
  const same = sourceFunction(ROOM, 'MemoizedHLSPlayer', {
    memo: (_component, compare) => compare,
    HLSPlayer: null,
  });
  const props = { src: 'a.m3u8', isPlaying: false, controls: true, initialTime: 12, isWatchPartyGuest: true };
  assert.equal(same(props, { ...props }), true);
  // Passage en mode démocratique pendant une pause : rien d'autre ne bouge.
  assert.equal(same(props, { ...props, isWatchPartyGuest: false }), false);
  assert.equal(same(props, { ...props, disableSegmentSkips: true }), false);
});

// `applySyncCommand` du salon, avec un lecteur qui note ce qu'on lui demande.
function syncProRoom({ isCurrentUserHost, currentTime = 30, mode = 'pro', loadSeconds = 0 }) {
  const video = fakeVideo({ currentTime, paused: false, readyState: 4 });
  const actions = [];
  const playerRef = {
    current: {
      getVideoElement: () => video,
      getCurrentTime: () => video.currentTime,
      seek: (time) => { video.currentTime = time; actions.push(['seek', time]); },
      play: async () => { actions.push(['play']); },
      pause: () => { video.paused = true; actions.push(['pause']); },
      setPlaybackRate: (rate) => { actions.push(['rate', rate]); },
    },
  };
  const syncSeek = sourceFunction(ROOM, 'syncSeek', {
    useCallback: identity,
    playerRef,
    syncSeekTargetRef: { current: null },
    syncSeekLoadSecondsRef: { current: loadSeconds },
    stopSyncSeekMeasureRef: { current: null },
    measureSeekLoad,
    bufferedRangeStart,
    syncModeRef: { current: mode },
    losslessExcludedRef: { current: false },
    HTMLMediaElement: { HAVE_FUTURE_DATA: 3 },
    usesSyncEngine,
  });
  const apply = sourceFunction(ROOM, 'applySyncCommand', {
    useCallback: identity,
    playerRef,
    isCurrentUserHost,
    syncModeRef: { current: mode },
    isSyncingRef: { current: false },
    syncSeek,
    classicSyncThreshold,
    setTimeout: () => 0,
  });
  return { actions, apply, video };
}

test('Fluide : l\'hôte n\'est plus une référence, il suit les corrections du salon comme les autres', () => {
  const { actions, apply } = syncProRoom({ isCurrentUserHost: true });
  apply({ type: 'command', action: 'setPlaybackRate', value: 1.03 });
  apply({ type: 'command', action: 'seek', value: 35 }); // dérive : corrigée pour lui aussi
  apply({ type: 'command', action: 'pause', force: true });
  assert.deepEqual(actions, [['rate', 1.03], ['seek', 35], ['pause']]);
});

test('Fluide : lecture et pause sans position repartent ou s\'arrêtent là où l\'on est', () => {
  const { actions, apply, video } = syncProRoom({ isCurrentUserHost: false, currentTime: 100 });
  apply({ type: 'command', action: 'pause', force: true });
  video.paused = true;
  apply({ type: 'command', action: 'play', force: true });
  assert.deepEqual(actions, [['pause'], ['play']]);
});

test('ordre de pause avec une position : on s\'arrête sur cette image', () => {
  // Un participant a mis en pause à 115,8 s ; ce lecteur a continué jusqu'à l'heure prévue.
  const { actions, apply } = syncProRoom({ isCurrentUserHost: true, currentTime: 116.7 });
  apply({ type: 'command', action: 'pause', value: 115.8, force: true });
  assert.deepEqual(actions, [['pause'], ['seek', 115.8]]);
});

test('ordre de lecture avec une position : on repart de là', () => {
  // Lecteur en pause à 100 s, le salon joue à 103,1 s.
  const { actions, apply, video } = syncProRoom({ isCurrentUserHost: true, currentTime: 100 });
  video.paused = true;
  apply({ type: 'command', action: 'play', value: 103.1, force: true });
  assert.deepEqual(actions, [['seek', 103.1], ['play']]);
});

test('Fluide : une vidéo finie avant celle des autres n\'est pas relancée', () => {
  const { actions, apply, video } = syncProRoom({ isCurrentUserHost: false, currentTime: 120 });
  video.paused = true;
  video.ended = true;
  apply({ type: 'command', action: 'play' });
  assert.deepEqual(actions, []);
});

test('Fluide : un participant qui contrôle la lecture suit quand même le salon', () => {
  // Co-hôte ou mode démocratique : avant, aucun ordre n'était appliqué.
  const { actions, apply } = syncProRoom({ isCurrentUserHost: false });
  apply({ type: 'command', action: 'setPlaybackRate', value: 1.05 });
  apply({ type: 'command', action: 'seek', value: 35 });
  apply({ type: 'command', action: 'pause', force: true });
  assert.deepEqual(actions, [['rate', 1.05], ['seek', 35], ['pause']]);
});

// Participant du mode démocratique qui vient d'arriver : vrai gestionnaire d'état
// et vrai gestionnaire `seeked`, qui partagent le placement par le salon.
function arrivingParticipant(video) {
  const emitted = [];
  const playerRef = {
    current: {
      getVideoElement: () => video,
      getCurrentTime: () => video.currentTime,
      isPaused: () => video.paused,
      seek: (time) => { video.currentTime = time; },
      pause: () => { video.paused = true; },
      play: async () => { video.paused = false; },
    },
  };
  const playerPlacedRef = { current: false };
  const syncSeekTargetRef = { current: null };
  const syncSeek = sourceFunction(ROOM, 'syncSeek', {
    useCallback: identity,
    playerRef,
    syncSeekTargetRef,
    syncSeekLoadSecondsRef: { current: 0 },
    stopSyncSeekMeasureRef: { current: null },
    measureSeekLoad,
    bufferedRangeStart,
    syncModeRef: { current: 'classic' },
    losslessExcludedRef: { current: false },
    HTMLMediaElement: { HAVE_FUTURE_DATA: 3 },
    usesSyncEngine,
  });
  const onState = playbackStateHandler(ROOM, {
    mounted: true,
    pendingPlaybackActionsRef: { current: 0 },
    playerRef,
    masterPlaybackStateRef: { current: null },
    lastServerPlaybackStateRef: { current: null },
    playerPlacedRef,
    HTMLMediaElement: { HAVE_METADATA: 1 },
    setMasterPlaybackState: () => {},
    setLocalPlayerVisualState: () => {},
    syncModeRef: { current: 'classic' },
    postSyncWorkerMessage: () => false,
    isCurrentUserHost: false,
    lastSeekSourceTimeRef: { current: 0 },
    userId: 'participant',
    isSyncingRef: { current: false },
    setTimeout: () => 0,
    isTimelineJump,
    classicSyncThreshold,
    usesSyncEngine,
    syncSeek,
  });
  const onSeeked = sourceFunction(ROOM, 'handlePlayerSeeked', {
    useCallback: identity,
    syncModeRef: { current: 'classic' },
    losslessExcludedRef: { current: false },
    masterPlaybackStateRef: { current: null },
    isSyncingRef: { current: false },
    syncSeekTargetRef,
    playerPlacedRef,
    lastPlaybackEventTimeRef: { current: 0 },
    lastPlaybackEventTypeRef: { current: null },
    lastSeekSourceTimeRef: { current: 0 },
    playerRef,
    syncSeek,
    isCurrentUserHost: false,
    coHosts: [],
    userId: 'participant',
    controlMode: 'democratic',
    masterPlaybackState: null,
    socketRef: { current: {} },
    emitPlaybackAction: (data) => emitted.push(['playback:update', data.position]),
    setLocalPlayerVisualState: () => {},
    commitLocalMasterPlaybackState: () => {},
    usesSyncEngine,
    fluidDetachedRef: { current: false },
    losslessWaitedRef: { current: false },
    detachFromRoom: () => {},
    userActedRecently: () => userActed,
    rejoinRoom: () => {},
  });
  const quiet = (fn) => (...args) => {
    const { log, warn } = console;
    console.log = () => {};
    console.warn = () => {};
    try { return fn(...args); } finally { console.log = log; console.warn = warn; }
  };
  return { emitted, onState: quiet(onState), onSeeked: quiet(onSeeked) };
}

test('mode démocratique : le lecteur d\'un arrivant qui se place seul ne ramène pas le salon en arrière', () => {
  // Le salon joue à 40 s. Le lecteur de l'arrivant restaure seul une vieille position.
  const video = fakeVideo({ currentTime: 0, paused: false, readyState: 4 });
  const { emitted, onState, onSeeked } = arrivingParticipant(video);
  video.currentTime = 3;
  onSeeked();
  assert.deepEqual(emitted, [], 'placement automatique : rien à diffuser');

  // Le salon le place sur 40 s ; la fin de ce recalage n'est pas un geste non plus.
  onState(state(40, true, 1000));
  onSeeked();
  // Battement suivant : il est au bon endroit, donc placé.
  onState(state(41, true, 2000));

  // Désormais, ses vrais gestes sont diffusés.
  clock.now = 0;
  video.currentTime = 90;
  onSeeked();
  assert.deepEqual(emitted, [['playback:update', 90]]);
});

test('un geste envoyé bloque les états jusqu\'à la réponse du serveur, ou son délai', () => {
  const acks = [];
  const sent = [];
  const timers = [];
  const pendingPlaybackActionsRef = { current: 0 };
  const emitPlaybackAction = sourceFunction(ROOM, 'emitPlaybackAction', {
    useCallback: identity,
    // `emit` simple : hors ligne, socket.io garde le geste et l'envoie à la reconnexion.
    socketRef: { current: { emit: (event, data, ack) => { sent.push([event, data.reason]); acks.push(ack); } } },
    pendingPlaybackActionsRef,
    PLAYBACK_ACTION_ACK_TIMEOUT_MS: 3000,
    setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length; },
    clearTimeout: (id) => { timers[id - 1].fn = null; },
  });
  emitPlaybackAction({ isPlaying: false, position: 30, reason: 'pause' });
  emitPlaybackAction({ isPlaying: false, position: 40, reason: 'seek' });
  assert.deepEqual(sent, [['playback:update', 'pause'], ['playback:update', 'seek']]);
  assert.deepEqual(timers.map(({ ms }) => ms), [3000, 3000]);
  assert.equal(pendingPlaybackActionsRef.current, 2);
  // Réponse au premier : son délai est annulé.
  acks[0]();
  assert.equal(pendingPlaybackActionsRef.current, 1);
  assert.equal(timers[0].fn, null);
  // Le second dépasse le délai ; sa réponse tardive ne compte pas deux fois.
  timers[1].fn();
  acks[1]();
  assert.equal(pendingPlaybackActionsRef.current, 0);
});

test('fin de vidéo : un invité en avance sur l\'hôte n\'est pas relancé depuis le début', () => {
  // Salon classique : l'hôte joue encore à 119,5 s, la vidéo de l'invité est finie.
  const video = fakeVideo({ currentTime: 120, paused: true, readyState: 4 });
  video.ended = true;
  const guest = classicGuest(video, { previous: state(118.5, true, 0) });
  guest.onState(state(119.5, true, 1000));
  assert.deepEqual(guest.actions, []);

  // Sa pause de fin n'est pas non plus un geste à annuler.
  const played = [];
  const handlePlayerPause = sourceFunction(ROOM, 'handlePlayerPause', {
    useCallback: identity,
    syncModeRef: { current: 'classic' },
    isSyncingRef: { current: false },
    isCurrentUserHost: false,
    playerPlacedRef: { current: true },
    coHosts: [],
    userId: 'invite',
    controlMode: 'host',
    lastPlaybackEventTimeRef: { current: 0 },
    lastPlaybackEventTypeRef: { current: null },
    masterPlaybackState: state(119.5, true, 1000),
    playerRef: { current: { getVideoElement: () => video, getCurrentTime: () => video.currentTime, play: async () => { played.push('play'); } } },
    socketRef: { current: {} },
    emitPlaybackAction: () => {},
    commitLocalMasterPlaybackState: () => {},
    setLocalPlayerVisualState: () => {},
    setTimeout: () => 0,
    usesSyncEngine,
    fluidDetachedRef: { current: false },
    detachFromRoom: () => {},
    userActedRecently: () => userActed,
  });
  const { log } = console;
  console.log = () => {};
  try { handlePlayerPause(); } finally { console.log = log; }
  assert.deepEqual(played, []);
});

test('battement de l\'hôte : jamais mis en tampon pendant une coupure', () => {
  const volatile = [];
  let tick;
  const heartbeat = sourceEffect(ROOM, "reason: 'heartbeat'", {
    isCurrentUserHost: true,
    socketRef: { current: { volatile: { emit: (event, data) => volatile.push([event, data.reason]) }, emit: () => { throw new Error('emit simple'); } } },
    socketState: 'connected',
    SocketState: { CONNECTED: 'connected' },
    continuousSyncIntervalRef: { current: null },
    playerRef: { current: { getCurrentTime: () => 12, isPaused: () => false } },
    setInterval: (fn) => { tick = fn; return 1; },
    clearInterval: () => {},
    CLASSIC_HOST_INTERVAL_MS: 1000,
    usesSyncEngine,
    syncMode: 'classic',
  });
  const { log } = console;
  console.log = () => {};
  try { heartbeat(); tick(); } finally { console.log = log; }
  assert.deepEqual(volatile, [['playback:update', 'heartbeat']]);
});

test('modes à moteur : la référence est le serveur, l\'hôte n\'envoie aucun battement', () => {
  for (const syncMode of ['pro', 'lossless']) {
    const intervals = [];
    const heartbeat = sourceEffect(ROOM, "reason: 'heartbeat'", {
      isCurrentUserHost: true,
      socketRef: { current: { volatile: { emit: () => {} }, emit: () => {} } },
      socketState: 'connected',
      SocketState: { CONNECTED: 'connected' },
      continuousSyncIntervalRef: { current: null },
      playerRef: { current: { getCurrentTime: () => 12, isPaused: () => false } },
      setInterval: (fn, ms) => { intervals.push(ms); return 1; },
      clearInterval: () => {},
      CLASSIC_HOST_INTERVAL_MS: 1000,
      usesSyncEngine,
      syncMode,
    });
    const { log } = console;
    console.log = () => {};
    try { heartbeat(); } finally { console.log = log; }
    assert.deepEqual(intervals, [], syncMode);
  }
});

// ——— Mode Synchro, côté salon ———

test('Synchro : l\'hôte n\'est pas une référence, il suit le salon comme les autres', () => {
  const { actions, apply } = syncProRoom({ isCurrentUserHost: true, mode: 'lossless' });
  apply({ type: 'command', action: 'setPlaybackRate', value: 1.03 });
  apply({ type: 'command', action: 'pause' }); // attente sur place : il est en avance
  assert.deepEqual(actions, [['rate', 1.03], ['pause']]);
});

// Geste de lecture dans un mode à moteur (par défaut : l'hôte, en Synchro).
function losslessPlay({ roomPlaying, excluded = false, mode = 'lossless', isHost = true, detached = false }) {
  const actions = [];
  const emitted = [];
  const worker = [];
  const handlePlayerPlay = sourceFunction(ROOM, 'handlePlayerPlay', {
    useCallback: identity,
    isSyncingRef: { current: false },
    isCurrentUserHost: isHost,
    coHosts: [],
    userId: isHost ? 'hote' : 'invite',
    controlMode: 'host-only',
    playerPlacedRef: { current: true },
    lastPlaybackEventTimeRef: { current: 0 },
    lastPlaybackEventTypeRef: { current: null },
    syncModeRef: { current: mode },
    losslessExcludedRef: { current: excluded },
    fluidDetachedRef: { current: detached },
    syncWorkerRef: { current: {} },
    masterPlaybackStateRef: { current: { isPlaying: roomPlaying, position: 10, updatedAt: 0, updatedBy: null } },
    masterPlaybackState: { isPlaying: roomPlaying, position: 10, updatedAt: 0, updatedBy: null },
    playerRef: { current: { pause: () => actions.push('pause'), getCurrentTime: () => 10.4 } },
    socketRef: { current: {} },
    emitPlaybackAction: (update) => emitted.push(update),
    commitLocalMasterPlaybackState: () => actions.push('commit'),
    setLocalPlayerVisualState: () => {},
    setTimeout: () => 0,
    usesSyncEngine,
    detachFromRoom: () => worker.push('detach'),
    userActedRecently: () => userActed,
  });
  const { log } = console;
  console.log = () => {};
  try { handlePlayerPlay(); } finally { console.log = log; }
  return { actions, emitted, worker };
}

test('Fluide : salon en pause, l\'auteur de la lecture attend l\'ordre planifié comme les autres', () => {
  const { actions, emitted } = losslessPlay({ roomPlaying: false, mode: 'pro' });
  assert.deepEqual(actions, ['pause'], 'pas de départ local avant les autres');
  assert.deepEqual(emitted, [{ isPlaying: true, position: 10.4, reason: 'play' }]);
});

test('Fluide, hôte seul : la lecture d\'un invité sans contrôle est pour lui seul', () => {
  const { actions, emitted, worker } = losslessPlay({ roomPlaying: false, mode: 'pro', isHost: false });
  assert.deepEqual(worker, ['detach']);
  assert.deepEqual(actions, [], 'pas de réversion : il regarde de son côté');
  assert.deepEqual(emitted, []);
});

test('Fluide : détaché, l\'hôte relance son lecteur pour lui seul', () => {
  const { actions, emitted, worker } = losslessPlay({ roomPlaying: false, mode: 'pro', detached: true });
  assert.deepEqual(worker, ['detach']);
  assert.deepEqual(actions, []);
  assert.deepEqual(emitted, []);
});

test('Synchro : salon en pause, lancer la lecture est une demande, le lecteur attend l\'heure prévue', () => {
  const { actions, emitted } = losslessPlay({ roomPlaying: false });
  assert.deepEqual(actions, ['pause'], 'pas de départ local avant les autres');
  assert.deepEqual(emitted, [{ isPlaying: true, position: 10.4, reason: 'play' }]);
});

test('Synchro : salon en lecture, le worker décide du départ, rien n\'est diffusé', () => {
  const { actions, emitted } = losslessPlay({ roomPlaying: true });
  assert.deepEqual(actions, []);
  assert.deepEqual(emitted, []);
});

test('Synchro : un participant que le salon n\'attend plus agit tout de suite', () => {
  const { actions, emitted } = losslessPlay({ roomPlaying: false, excluded: true });
  assert.deepEqual(actions, ['commit']);
  assert.deepEqual(emitted.map((update) => update.reason), ['play']);
});

test('Synchro : un saut voulu se suit à l\'image près, sans viser plus loin pour le chargement', () => {
  // Sync Pro compense le temps de chargement mesuré ; Sans perte ferait sauter ces secondes.
  const pro = syncProRoom({ isCurrentUserHost: false, mode: 'pro', loadSeconds: 3 });
  pro.apply({ type: 'command', action: 'seek', value: 60, force: true });
  assert.deepEqual(pro.actions, [['seek', 63]]);

  const lossless = syncProRoom({ isCurrentUserHost: false, mode: 'lossless', loadSeconds: 3 });
  lossless.apply({ type: 'command', action: 'seek', value: 60, force: true });
  assert.deepEqual(lossless.actions, [['seek', 60]]);
});

test('Synchro : la pause de fin de vidéo d\'un participant qui a le contrôle n\'arrête pas le salon', () => {
  const video = fakeVideo({ currentTime: 120, paused: true, readyState: 4 });
  video.ended = true;
  const emitted = [];
  const handlePlayerPause = sourceFunction(ROOM, 'handlePlayerPause', {
    useCallback: identity,
    syncModeRef: { current: 'lossless' },
    isSyncingRef: { current: false },
    isCurrentUserHost: true,
    playerPlacedRef: { current: true },
    coHosts: [],
    userId: 'hote',
    controlMode: 'host',
    lastPlaybackEventTimeRef: { current: 0 },
    lastPlaybackEventTypeRef: { current: null },
    masterPlaybackState: { isPlaying: true, position: 118, updatedAt: 0, updatedBy: 'hote' },
    playerRef: { current: { getVideoElement: () => video, getCurrentTime: () => video.currentTime } },
    socketRef: { current: {} },
    emitPlaybackAction: (data) => emitted.push(data),
    commitLocalMasterPlaybackState: (data) => emitted.push(data),
    setLocalPlayerVisualState: () => {},
    setTimeout: () => 0,
    usesSyncEngine,
    fluidDetachedRef: { current: false },
    detachFromRoom: () => {},
    userActedRecently: () => userActed,
  });

  handlePlayerPause();

  assert.deepEqual(emitted, [], 'seule la fin de vidéo est signalée, sans arrêter les autres');
});

// ——— Fluide : pause perso et retour au salon ———

// Vraie pause du lecteur en Fluide, avec les vrais `detachFromRoom`, `rejoinRoom`
// et « Pause pour moi » : `worker` note ce que la page envoie au worker.
function fluidRoom({ isHost = false, controlMode = 'host-only', roomPlaying = true } = {}) {
  const video = fakeVideo({ currentTime: 50, paused: false, readyState: 4 });
  const worker = [];
  const emitted = [];
  const played = [];
  const fluidDetachedRef = { current: false };
  const syncModeRef = { current: 'pro' };
  const master = { isPlaying: roomPlaying, position: 50, updatedAt: 0, updatedBy: 'hote' };
  const postSyncWorkerMessage = (message) => { worker.push(message.type); return true; };
  const detachFromRoom = sourceFunction(ROOM, 'detachFromRoom', {
    useCallback: identity,
    fluidDetachedRef,
    setFluidDetached: () => {},
    postSyncWorkerMessage,
  });
  const rejoinRoom = sourceFunction(ROOM, 'rejoinRoom', {
    useCallback: identity,
    fluidDetachedRef,
    setFluidDetached: () => {},
    postSyncWorkerMessage,
    postLocalPlayerSnapshot: () => worker.push('local-state'),
  });
  let handlePlayerPause;
  const playerRef = {
    current: {
      getVideoElement: () => video,
      getCurrentTime: () => video.currentTime,
      isPaused: () => video.paused,
      // Comme le vrai lecteur : la pause déclenche l'événement que la page reçoit.
      pause: () => { video.paused = true; handlePlayerPause(); },
      play: async () => { video.paused = false; played.push('play'); },
    },
  };
  const handlePauseForMe = sourceFunction(ROOM, 'handlePauseForMe', { syncModeRef, playerRef, detachFromRoom });
  handlePlayerPause = sourceFunction(ROOM, 'handlePlayerPause', {
    useCallback: identity,
    syncModeRef,
    isSyncingRef: { current: false },
    isCurrentUserHost: isHost,
    playerPlacedRef: { current: true },
    coHosts: [],
    userId: isHost ? 'hote' : 'invite',
    controlMode,
    lastPlaybackEventTimeRef: { current: 0 },
    lastPlaybackEventTypeRef: { current: null },
    masterPlaybackState: master,
    playerRef,
    socketRef: { current: {} },
    emitPlaybackAction: (data) => emitted.push(data.reason),
    commitLocalMasterPlaybackState: () => {},
    setLocalPlayerVisualState: () => {},
    setTimeout: () => 0,
    usesSyncEngine,
    fluidDetachedRef,
    detachFromRoom,
    userActedRecently: () => userActed,
  });
  const quiet = (fn) => (...args) => {
    const { log } = console;
    console.log = () => {};
    try { return fn(...args); } finally { console.log = log; }
  };
  return {
    video, worker, emitted, played, fluidDetachedRef,
    handlePlayerPause: quiet(handlePlayerPause), handlePauseForMe: quiet(handlePauseForMe), rejoinRoom,
  };
}

test('Fluide, hôte seul : la pause d\'un invité sans contrôle est perso, ni réversion ni geste', () => {
  const room = fluidRoom();
  room.video.paused = true; // bouton pause du lecteur
  room.handlePlayerPause();

  assert.deepEqual(room.worker, ['detach']);
  assert.deepEqual(room.played, [], 'le lecteur n\'est pas relancé');
  assert.deepEqual(room.emitted, []);
  assert.equal(room.fluidDetachedRef.current, true);
});

test('« Pause pour moi » : l\'hôte s\'arrête seul, sans geste pour le salon', () => {
  const room = fluidRoom({ isHost: true });
  room.handlePauseForMe();

  assert.equal(room.video.paused, true);
  assert.deepEqual(room.worker, ['detach', 'detach'], 'détaché avant la pause, que le worker ne corrige pas');
  assert.deepEqual(room.emitted, []);
});

test('Fluide : une fois détaché, les boutons du lecteur sont perso même pour l\'hôte', () => {
  const room = fluidRoom({ isHost: true, controlMode: 'democratic' });
  room.handlePauseForMe();
  room.video.paused = false;
  room.handlePlayerPause(); // nouvelle pause, toujours pour lui seul
  assert.deepEqual(room.emitted, []);
});

test('« Rejoindre » : le worker replace le lecteur d\'après un instantané frais, puis les gestes repartent au salon', () => {
  const room = fluidRoom({ isHost: true });
  room.handlePauseForMe();
  room.worker.length = 0;

  room.rejoinRoom();
  assert.deepEqual(room.worker, ['rejoin', 'local-state']);
  assert.equal(room.fluidDetachedRef.current, false);

  room.video.paused = false;
  room.handlePlayerPause();
  assert.deepEqual(room.emitted, ['pause'], 'l\'hôte commande de nouveau le salon');
});

test('Fluide, pause perso : la fin de sa propre vidéo ne concerne pas le salon', () => {
  const emitted = [];
  const handlePlayerEnded = sourceFunction(ROOM, 'handlePlayerEnded', {
    useCallback: identity,
    playerRef: { current: { getDuration: () => 120 } },
    setLocalPlayerVisualState: () => {},
    syncModeRef: { current: 'pro' },
    fluidDetachedRef: { current: true },
    isCurrentUserHost: true,
    socketRef: { current: {} },
    commitLocalMasterPlaybackState: () => emitted.push('commit'),
    emitPlaybackAction: (data) => emitted.push(data.reason),
    userId: 'hote',
  });
  const { log } = console;
  console.log = () => {};
  try { handlePlayerEnded(); } finally { console.log = log; }
  assert.deepEqual(emitted, []);
});

// ——— Échanges avec le worker et le serveur ———

function workerOutputs() {
  const emitted = [];
  const gaps = [];
  const fluidDetachedRef = { current: false };
  const handle = sourceFunction(ROOM, 'handleSyncWorkerMessage', {
    useCallback: identity,
    setSyncStatus: () => {},
    socketRef: { current: { emit: () => { throw new Error('emit simple'); }, volatile: { emit: (event, data) => emitted.push([event, data]) } } },
    playerPlacedRef: { current: false },
    setLosslessHoldUntil: () => {},
    setFluidGap: (seconds) => gaps.push(seconds),
    fluidDetachedRef,
    setFluidDetached: () => {},
    applySyncCommand: () => {},
  });
  return { handle, emitted, gaps, fluidDetachedRef };
}

test('Synchro : l\'écart mesuré par le worker part au serveur pour le tableau de l\'hôte', () => {
  const { handle, emitted } = workerOutputs();
  handle({ type: 'drift-report', seconds: 0.4 });
  handle({ type: 'drift-report', seconds: null });
  assert.deepEqual(emitted, [['sync:drift', { seconds: 0.4 }], ['sync:drift', { seconds: null }]]);
});

test('Fluide : l\'écart avec le salon alimente le bandeau ; un détachement constaté par le worker est gardé', () => {
  const { handle, gaps, fluidDetachedRef } = workerOutputs();
  handle({ type: 'gap', seconds: 80, detached: false });
  assert.equal(fluidDetachedRef.current, false);
  handle({ type: 'gap', seconds: -12.3, detached: true });
  // Un message parti avant le détachement ne le lève pas : seul « Rejoindre » le fait.
  handle({ type: 'gap', seconds: -12.3, detached: false });
  assert.deepEqual(gaps, [80, -12.3, -12.3]);
  assert.equal(fluidDetachedRef.current, true);
});

// Instantané du lecteur envoyé au worker, avec le vrai `isReadyToResume`.
function snapshotOf({ mode = 'pro', isCurrentUserHost = false, readyBuffer = 3, buffered = [[50, 55]] }) {
  const posted = [];
  const video = fakeVideo({ currentTime: 50, paused: false, readyState: 4, buffered });
  const postLocalPlayerSnapshot = sourceFunction(ROOM, 'postLocalPlayerSnapshot', {
    useCallback: identity,
    syncWorkerRef: { current: {} },
    playerRef: { current: { getVideoElement: () => video, getCurrentTime: () => 50, isPaused: () => false, getPlaybackRate: () => 1 } },
    syncModeRef: { current: mode },
    isCurrentUserHost,
    usesSyncEngine,
    isReadyToResume: sourceFunction(SYNC, 'isReadyToResume', {
      LOSSLESS_READY_BUFFER_SECONDS: 3,
      HAVE_FUTURE_DATA: 3,
      HAVE_ENOUGH_DATA: 4,
      bufferedAhead: sourceFunction(SYNC, 'bufferedAhead'),
    }),
    losslessReadyBufferRef: { current: readyBuffer },
    postSyncWorkerMessage: (message) => posted.push(message),
  });
  postLocalPlayerSnapshot();
  return posted;
}

test('Fluide : l\'hôte donne l\'état de son lecteur au worker comme tout le monde', () => {
  const posted = snapshotOf({ isCurrentUserHost: true });
  assert.deepEqual(posted.map((message) => message.type), ['local-state']);
});

test('Synchro : un participant qui bloque souvent le salon doit avoir chargé plus d\'avance pour repartir', () => {
  // 5 s chargées : assez par défaut, pas quand le serveur en exige 12.
  assert.equal(snapshotOf({ mode: 'lossless' })[0].state.ready, true);
  assert.equal(snapshotOf({ mode: 'lossless', readyBuffer: 12 })[0].state.ready, false);
});

test('sondes d\'horloge : chacune donne la médiane des derniers allers-retours', () => {
  const sent = [];
  const timers = [];
  const syncRttSamplesRef = { current: [] };
  const sendSyncProbes = sourceFunction(ROOM, 'sendSyncProbes', {
    useCallback: identity,
    window: { setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length; } },
    syncProbeTimersRef: { current: [] },
    socketRef: { current: { emit: (event, data) => sent.push([event, data]) } },
    usesSyncEngine,
    syncModeRef: { current: 'lossless' },
    medianRttMs: sourceFunction(ROOM, 'medianRttMs'),
    syncRttSamplesRef,
    roomId: 'salon',
    syncProbeSequenceRef: { current: 0 },
    SYNC_PROBE_SPACING_MS: 250,
  });

  sendSyncProbes(1);
  timers[0].fn();
  // Un aller-retour isolé très lent ne fausse pas la valeur donnée au serveur.
  syncRttSamplesRef.current = [80, 4000, 120, 100];
  sendSyncProbes(2);
  timers.slice(1).forEach(({ fn }) => fn());

  assert.deepEqual(timers.map(({ ms }) => ms), [0, 0, 250]);
  assert.equal('rttMs' in sent[0][1], false, 'rien de mesuré encore');
  assert.deepEqual(sent.slice(1).map(([event, data]) => [event, data.rttMs]), [['sync:probe', 110], ['sync:probe', 110]]);
});

test('modes à moteur : deux sondes d\'horloge toutes les 30 s, en plus de la calibration du départ', () => {
  const intervals = [];
  const probes = [];
  let calibrations = 0;
  const effect = sourceEffect(ROOM, 'sendSyncProbes(SYNC_RECALIBRATE_PROBES)', {
    usesSyncEngine,
    syncMode: 'pro',
    socketState: 'connected',
    SocketState: { CONNECTED: 'connected' },
    clearSyncProbeTimers: () => {},
    startSyncCalibration: () => { calibrations++; },
    sendSyncProbes: (count) => probes.push(count),
    window: { setInterval: (fn, ms) => { intervals.push({ fn, ms }); return 1; }, clearInterval: () => {} },
    SYNC_RECALIBRATE_PROBES: 2,
    SYNC_RECALIBRATE_INTERVAL_MS: 30000,
  });
  effect();
  intervals[0].fn();
  assert.equal(calibrations, 1);
  assert.deepEqual(intervals.map(({ ms }) => ms), [30000]);
  assert.deepEqual(probes, [2]);
});
