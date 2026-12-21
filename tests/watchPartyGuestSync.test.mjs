import assert from 'node:assert/strict';
import test from 'node:test';
import { sourceEffect, sourceFunction, sourceSocketHandler } from './helpers/sourceFunction.mjs';

const SYNC = 'src/utils/watchpartySync.ts';
const ROOM = 'src/pages/WatchPartyRoom.tsx';
const isTimelineJump = sourceFunction(SYNC, 'isTimelineJump');
const classicSyncThreshold = sourceFunction(SYNC, 'classicSyncThreshold', {
  PAUSED_SYNC_THRESHOLD_SECONDS: sourceFunction(SYNC, 'PAUSED_SYNC_THRESHOLD_SECONDS'),
});
// Mesure du temps de reprise, sur une horloge du test.
const clock = { now: 0 };
const measureSeekLoad = sourceFunction(SYNC, 'measureSeekLoad', {
  MAX_SEEK_LOAD_SECONDS: sourceFunction(SYNC, 'MAX_SEEK_LOAD_SECONDS'),
  performance: { now: () => clock.now },
});
const bufferedRangeStart = sourceFunction(SYNC, 'bufferedRangeStart');
const isOwnSeekInProgress = sourceFunction(SYNC, 'isOwnSeekInProgress');

const identity = (value) => value;

// Élément vidéo réduit à ce que lisent le lecteur et le salon.
function fakeVideo({ currentTime = 0, readyState = 1, paused = true } = {}) {
  const video = new EventTarget();
  Object.assign(video, { currentTime, readyState, paused, seeking: false, duration: 120, buffered: timeRanges([]) });
  return video;
}

// `TimeRanges` à partir de paires [début, fin].
function timeRanges(pairs) {
  return { length: pairs.length, start: (i) => pairs[i][0], end: (i) => pairs[i][1] };
}

// Positions où le vrai `loadProgress` ramène la vidéo au premier chargement,
// alors que le salon l'a déjà recalée sur l'hôte (réseau lent).
function firstLoadSeeks(isWatchPartyGuest) {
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
    isWatchPartyGuest,
  });

  loadProgress();
  video.currentTime = 8.6;
  video.readyState = 3;
  video.dispatchEvent(new Event('canplay'));
  return seeks;
}

test('premier chargement : l\'invité reste où le salon l\'a placé, hors watch party on reprend à la position demandée', () => {
  assert.deepEqual(firstLoadSeeks(true), []);
  assert.deepEqual(firstLoadSeeks(undefined), [5]);
});

// Vrai `syncSeek` du salon, branché sur un faux lecteur.
function realSyncSeek(playerRef, syncSeekTargetRef) {
  return sourceFunction(ROOM, 'syncSeek', {
    useCallback: identity,
    playerRef,
    syncSeekTargetRef,
    syncSeekLoadSecondsRef: { current: 0 },
    stopSyncSeekMeasureRef: { current: null },
    measureSeekLoad,
    bufferedRangeStart,
    isOwnSeekInProgress,
    HTMLMediaElement: { HAVE_FUTURE_DATA: 3 },
  });
}

// Vrai `gestureScope` du salon : portée d'un événement du lecteur.
function realGestureScope({ canControlPlayback, playerPlacedRef = { current: true }, mode = 'classic' }) {
  return sourceFunction(ROOM, 'gestureScope', {
    useCallback: identity,
    syncModeRef: { current: mode },
    playerPlacedRef,
    canControlPlayback,
    isCurrentUserHost: false,
  });
}

// Recalage du salon et réaction de l'invité à la fin d'un déplacement de la vidéo.
function guestRoom({ video, master, controlMode = 'host', playerPlacedRef = { current: true } }) {
  const seeks = [];
  const emitted = [];
  const playerRef = {
    current: {
      getVideoElement: () => video,
      getCurrentTime: () => video.currentTime,
      isPaused: () => video.paused,
      seek: (time) => { video.currentTime = time; seeks.push(time); },
    },
  };
  const syncSeekTargetRef = { current: null };
  const syncSeek = realSyncSeek(playerRef, syncSeekTargetRef);
  const handlePlayerSeeked = sourceFunction(ROOM, 'handlePlayerSeeked', {
    useCallback: identity,
    isSyncingRef: { current: false },
    syncSeekTargetRef,
    lastPlaybackEventTimeRef: { current: 0 },
    lastPlaybackEventTypeRef: { current: null },
    lastSeekSourceTimeRef: { current: 0 },
    playerRef,
    syncSeek,
    isCurrentUserHost: false,
    coHosts: [],
    userId: 'invite',
    controlMode,
    masterPlaybackState: master,
    socketRef: { current: {} },
    emitPlaybackAction: (data) => emitted.push(['playback:update', data]),
    setLocalPlayerVisualState: () => {},
    commitLocalMasterPlaybackState: () => {},
    gestureScope: realGestureScope({ canControlPlayback: controlMode === 'democratic', playerPlacedRef }),
    // Horloge figée : les appels d'un test sont « rapprochés », même sur une machine chargée.
    Date: { now: () => 1_000 },
  });
  return { seeks, emitted, syncSeek, handlePlayerSeeked };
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

test('un recalage resté sans fin n\'empêche pas de diffuser le déplacement suivant', () => {
  const video = fakeVideo({ currentTime: 8, paused: false, readyState: 4 });
  const master = { isPlaying: true, position: 10, updatedAt: 0, updatedBy: 'autre' };
  const { emitted, syncSeek, handlePlayerSeeked } = guestRoom({ video, master, controlMode: 'democratic' });

  syncSeek(10); // la source change pendant ce saut : son `seeked` n'arrivera jamais
  video.currentTime = 40; // puis le participant se déplace lui-même
  handlePlayerSeeked();

  assert.deepEqual(emitted, [['playback:update', { isPlaying: true, position: 40, reason: 'seek' }]]);
});

test('déplacement de l\'utilisateur en cours : le salon ne le ramène pas avant sa fin', () => {
  const video = fakeVideo({ currentTime: 100, paused: true, readyState: 1 });
  const { seeks, emitted, syncSeek, handlePlayerSeeked } = guestRoom({ video, master: null, controlMode: 'democratic' });

  // En pause, il suit le salon même si le recalage précédent charge encore.
  syncSeek(90);
  video.seeking = true;
  syncSeek(95);
  // Puis il vise lui-même 500 s, pas encore chargé : un recalage vers 100 s arrive.
  video.currentTime = 500;
  syncSeek(100);
  syncSeek(100, { force: true });
  assert.deepEqual(seeks, [90, 95]);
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

test('événement du lecteur : ignoré seulement chez qui a le contrôle, avant d\'être placé par le salon', () => {
  for (const [canControlPlayback, placed, mode, scope] of [
    [false, false, 'classic', 'room'], // sans contrôle : toujours remis à l'état du salon
    [true, false, 'classic', 'ignore'], // il vient du chargement
    [true, false, 'pro', 'room'], // en Sync Pro, rien ne place ce lecteur
    [true, true, 'classic', 'room'],
  ]) {
    const gestureScope = realGestureScope({ canControlPlayback, playerPlacedRef: { current: placed }, mode });
    assert.equal(gestureScope(), scope, `contrôle ${canControlPlayback}, placé ${placed}, ${mode}`);
  }
});

test('discontinuité : un saut de l\'hôte se distingue de sa lecture normale', () => {
  const playing = { isPlaying: true, position: 10, updatedAt: 100_000, updatedBy: 'hote' };
  const paused = { ...playing, isPlaying: false };

  assert.equal(isTimelineJump(playing, { ...playing, position: 13, updatedAt: 103_000 }), false, 'lecture continue');
  assert.equal(isTimelineJump(playing, { ...playing, position: 60, updatedAt: 101_000 }), true, 'saut en avant');
  assert.equal(isTimelineJump(playing, { ...playing, position: 5, updatedAt: 101_000 }), true, 'saut en arrière');
  assert.equal(isTimelineJump(paused, { ...paused, updatedAt: 105_000 }), false, 'pause qui dure');
  assert.equal(isTimelineJump(paused, { ...paused, position: 40, updatedAt: 105_000 }), true, 'saut pendant la pause');
  assert.equal(isTimelineJump(null, playing), true, 'premier état reçu');
});

// Salon d'un invité en mode classique : vrai `syncSeek` et vrai gestionnaire d'état.
function classicGuest(video, { previous = null, local = null, pending = 0, playerPlacedRef = { current: true } } = {}) {
  const actions = [];
  const playerRef = {
    current: {
      getVideoElement: () => video,
      getCurrentTime: () => video.currentTime,
      isPaused: () => video.paused,
      seek: (time) => { video.currentTime = time; actions.push(['seek', +time.toFixed(2)]); },
      pause: () => { video.paused = true; actions.push(['pause']); },
      play: async () => { video.paused = false; actions.push(['play']); },
    },
  };
  const syncSeek = realSyncSeek(playerRef, { current: null });
  const onState = sourceSocketHandler(ROOM, 'playback:state', {
    mounted: true,
    pendingPlaybackActionsRef: { current: pending },
    playerRef,
    masterPlaybackStateRef: { current: local ?? previous },
    lastServerPlaybackStateRef: { current: previous },
    playerPlacedRef,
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
    syncSeek,
  });
  const quiet = (state) => {
    const { log, warn } = console;
    console.log = () => {};
    console.warn = () => {};
    try { onState(state); } finally { console.log = log; console.warn = warn; }
  };
  return { actions, onState: quiet };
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
  // Près de la fin, 118 + 3 s sortirait des 120 s de la vidéo.
  video.paused = false;
  syncSeek(118);

  assert.deepEqual(seeks, [10, 23, 30, 118]);
});

test('recalage en lecture : une cible déjà chargée se rejoint sans compensation ni nouvelle mesure', () => {
  clock.now = 0;
  const video = fakeVideo({ currentTime: 8, paused: false, readyState: 4 });
  const { seeks, syncSeek } = guestRoom({ video, master: null });

  // Premier recalage hors tampon : reprise mesurée à 3 s.
  syncSeek(10);
  clock.now = 3250;
  video.currentTime = 10.25;
  video.dispatchEvent(new Event('timeupdate'));
  video.buffered = timeRanges([[50, 75]]);
  syncSeek(60); // déjà chargé : sans compensation
  syncSeek(48); // 48 + 3 s est chargé : départ au début de la zone, 50 s
  clock.now = 3400;
  video.currentTime = 50.1;
  video.dispatchEvent(new Event('timeupdate'));
  // Ces sauts immédiats n'ont pas remplacé la mesure : le suivant, hors tampon, reste compensé.
  syncSeek(90);

  assert.deepEqual(seeks, [10, 60, 50, 93]);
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

test('Sync Pro : un ordre de saut planifié est suivi même pendant un chargement', () => {
  const video = fakeVideo({ currentTime: 100, paused: false, readyState: 2 });
  const { seeks, syncSeek } = guestRoom({ video, master: null });
  const applySyncCommand = sourceFunction(ROOM, 'applySyncCommand', {
    useCallback: identity,
    playerRef: { current: { getVideoElement: () => video } },
    canControlPlayback: false,
    isSyncingRef: { current: false },
    syncSeek,
    setTimeout: () => 0,
  });

  applySyncCommand({ type: 'command', action: 'seek', value: 102 }); // dérive : reportée
  applySyncCommand({ type: 'command', action: 'seek', value: 1800, force: true }); // saut de l'hôte

  assert.deepEqual(seeks, [1800]);
});

test('le lecteur du salon se redessine quand les droits du participant changent', () => {
  const same = sourceFunction(ROOM, 'MemoizedHLSPlayer', {
    memo: (_component, compare) => compare,
    HLSPlayer: null,
  });
  const props = { src: 'a.m3u8', isPlaying: false, controls: true, initialTime: 12, isWatchPartyGuest: true };
  assert.equal(same(props, { ...props }), true);
  // Passage en mode démocratique pendant une pause : rien d'autre ne bouge.
  assert.equal(same(props, { ...props, isWatchPartyGuest: false }), false);
});

test('mode démocratique : le lecteur d\'un arrivant qui se place seul ne ramène pas le salon en arrière', () => {
  // Le salon joue à 40 s. Le lecteur de l'arrivant restaure seul une vieille position.
  const video = fakeVideo({ currentTime: 0, paused: false, readyState: 4 });
  const playerPlacedRef = { current: false };
  const { onState } = classicGuest(video, { playerPlacedRef });
  const { emitted, handlePlayerSeeked } = guestRoom({ video, master: null, controlMode: 'democratic', playerPlacedRef });
  video.currentTime = 3;
  handlePlayerSeeked();
  assert.deepEqual(emitted, [], 'placement automatique : rien à diffuser');

  // Le salon le place sur 40 s ; la fin de ce recalage n'est pas un geste non plus.
  onState(state(40, true, 1000));
  handlePlayerSeeked();
  // Battement suivant : il est au bon endroit, donc placé.
  onState(state(41, true, 2000));

  // Placé, ses vrais gestes sont diffusés.
  video.currentTime = 90;
  handlePlayerSeeked();
  assert.deepEqual(emitted.map(([, data]) => data.position), [90]);
});

test('un geste envoyé bloque les états jusqu\'à la réponse du serveur, ou son délai', () => {
  const acks = [];
  const timers = [];
  const pendingPlaybackActionsRef = { current: 0 };
  const emitPlaybackAction = sourceFunction(ROOM, 'emitPlaybackAction', {
    useCallback: identity,
    // `emit` simple : hors ligne, socket.io garde le geste et l'envoie à la reconnexion.
    socketRef: { current: { emit: (event, data, ack) => acks.push(ack) } },
    pendingPlaybackActionsRef,
    PLAYBACK_ACTION_ACK_TIMEOUT_MS: 3000,
    setTimeout: (fn) => timers.push(fn),
    clearTimeout: () => {},
  });
  emitPlaybackAction({ isPlaying: false, position: 30, reason: 'pause' });
  emitPlaybackAction({ isPlaying: false, position: 40, reason: 'seek' });
  assert.equal(pendingPlaybackActionsRef.current, 2);
  acks[0]();
  assert.equal(pendingPlaybackActionsRef.current, 1);
  // Le second dépasse le délai ; sa réponse tardive ne compte pas deux fois.
  timers[1]();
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
    isSyncingRef: { current: false },
    gestureScope: realGestureScope({ canControlPlayback: false }),
    isCurrentUserHost: false,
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
  });
  const { log } = console;
  console.log = () => {};
  try { handlePlayerPause(); } finally { console.log = log; }
  assert.deepEqual(played, []);
});

test('battement de l\'hôte : en mode démocratique aussi, jamais mis en tampon pendant une coupure', () => {
  for (const controlMode of ['host-only', 'democratic']) {
    const volatile = [];
    const ticks = [];
    const heartbeat = sourceEffect(ROOM, "reason: 'heartbeat'", {
      isCurrentUserHost: true,
      socketRef: { current: { volatile: { emit: (event, data) => volatile.push([event, data.reason]) }, emit: () => { throw new Error('emit simple'); } } },
      socketState: 'connected',
      SocketState: { CONNECTED: 'connected' },
      continuousSyncIntervalRef: { current: null },
      playerRef: { current: { getCurrentTime: () => 12, isPaused: () => false } },
      setInterval: (fn) => { ticks.push(fn); return 1; },
      clearInterval: () => {},
      getHostPositionUpdateInterval: () => 1000,
      syncMode: 'classic',
      controlMode,
    });
    const { log } = console;
    console.log = () => {};
    try { heartbeat(); ticks.forEach((tick) => tick()); } finally { console.log = log; }
    assert.deepEqual(volatile, [['playback:update', 'heartbeat']], controlMode);
  }
});

// Lecture lancée chez un participant, salon en pause (par défaut : un invité du
// mode démocratique). Rend les gestes envoyés et les retours en pause.
function playInPausedRoom({ isHost = false, automatic = false, controlMode = 'democratic' }) {
  const results = [];
  const handlePlayerPlay = sourceFunction(ROOM, 'handlePlayerPlay', {
    useCallback: identity,
    isSyncingRef: { current: false },
    gestureScope: () => 'room',
    canControlPlayback: isHost || controlMode === 'democratic',
    isCurrentUserHost: isHost,
    coHosts: [],
    userId: isHost ? 'hote' : 'invite',
    controlMode,
    lastPlaybackEventTimeRef: { current: 0 },
    lastPlaybackEventTypeRef: { current: null },
    masterPlaybackState: { isPlaying: false, position: 10, updatedAt: 0, updatedBy: null },
    playerRef: { current: { getCurrentTime: () => 10.4, pause: () => results.push('pause') } },
    socketRef: { current: {} },
    emitPlaybackAction: (update) => results.push(update),
    commitLocalMasterPlaybackState: () => {},
    setLocalPlayerVisualState: () => {},
    setTimeout: () => 0,
  });
  const { log } = console;
  console.log = () => {};
  try { handlePlayerPlay(automatic); } finally { console.log = log; }
  return results;
}

test('le lecteur d\'un invité qui se lance seul, sa vidéo chargée, ne relance pas le salon', () => {
  assert.deepEqual(playInPausedRoom({ automatic: true }), [], 'pas un geste');
  // Le même départ, voulu par l'invité, part au salon.
  assert.deepEqual(playInPausedRoom({}), [{ isPlaying: true, position: 10.4, reason: 'play' }]);
  // Chez l'hôte, la lecture automatique lance le salon à son arrivée.
  assert.equal(playInPausedRoom({ isHost: true, automatic: true }).length, 1);
  // Chez un invité sans contrôle (mode hôte), elle est annulée.
  assert.deepEqual(playInPausedRoom({ automatic: true, controlMode: 'host-only' }), ['pause']);
});
