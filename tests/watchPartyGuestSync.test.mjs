import assert from 'node:assert/strict';
import test from 'node:test';
import { sourceEffect, sourceFunction, sourceJsxHandler, sourceSocketHandler } from './helpers/sourceFunction.mjs';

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
const usesSyncEngine = sourceFunction(SYNC, 'usesSyncEngine');
const workerModeFor = sourceFunction(ROOM, 'workerModeFor');

const identity = (value) => value;

// Élément vidéo réduit à ce que lisent le lecteur et le salon.
function fakeVideo({ currentTime = 0, readyState = 1, paused = true, buffered = [] } = {}) {
  const video = new EventTarget();
  Object.assign(video, { currentTime, readyState, paused, seeking: false, duration: 120, buffered: timeRanges(buffered) });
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
function realSyncSeek(playerRef, syncSeekTargetRef, { mode = 'classic', loadSeconds = 0, roomRate } = {}) {
  return sourceFunction(ROOM, 'syncSeek', {
    useCallback: identity,
    playerRef,
    syncSeekTargetRef,
    syncSeekLoadSecondsRef: { current: loadSeconds },
    stopSyncSeekMeasureRef: { current: null },
    measureSeekLoad,
    bufferedRangeStart,
    isOwnSeekInProgress,
    masterPlaybackStateRef: { current: { playbackRate: roomRate } },
    syncModeRef: { current: mode },
    losslessExcludedRef: { current: false },
    HTMLMediaElement: { HAVE_FUTURE_DATA: 3 },
    usesSyncEngine,
  });
}

// Vrai `gestureScope` du salon : portée d'un événement du lecteur. `acted` : la
// personne vient d'agir (clic, toucher, touche) ; sans cela, pas de geste perso.
function realGestureScope({ mode, canControlPlayback, isCurrentUserHost = false, detachedRef = { current: false }, playerPlacedRef = { current: true }, acted = true, attachToRoom = () => {} }) {
  return sourceFunction(ROOM, 'gestureScope', {
    usesSyncEngine,
    attachToRoom,
    useCallback: identity,
    syncModeRef: { current: mode },
    detachedRef,
    playerPlacedRef,
    canControlPlayback,
    isCurrentUserHost,
    userActedRecently: () => acted,
  });
}

// Recalage du salon et réaction de l'invité à la fin d'un déplacement de la vidéo.
// `worker` note les retours au salon et les détachements demandés par la page.
function guestRoom({ video, master, controlMode = 'host', playerPlacedRef = { current: true }, mode = 'classic', waited = false, detached = false, acted = true }) {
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
  const syncSeek = realSyncSeek(playerRef, syncSeekTargetRef, { mode });
  const handlePlayerSeeked = sourceFunction(ROOM, 'handlePlayerSeeked', {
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
    playerPlacedRef,
    coHosts: [],
    userId: 'invite',
    controlMode,
    masterPlaybackState: master,
    socketRef: { current: {} },
    emitPlaybackAction: (data) => emitted.push(['playback:update', data]),
    setLocalPlayerVisualState: () => {},
    commitLocalMasterPlaybackState: () => {},
    usesSyncEngine,
    gestureScope: realGestureScope({ mode, canControlPlayback: controlMode === 'democratic', playerPlacedRef, acted }),
    workerModeFor,
    detachedRef: { current: detached },
    losslessWaitedRef: { current: waited },
    detachFromRoom: () => worker.push('detach'),
    rejoinRoom: () => worker.push('rejoin'),
    // Le saut annulé est dit à l'écran.
    t: (key) => key,
    toast: (message) => worker.push(message),
    // Horloge figée : les appels d'un test sont « rapprochés », même sur une machine chargée.
    Date: { now: () => 1_000 },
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

test('hôte seul : le saut d\'un invité sans contrôle passe par le worker, jamais par la page ni le salon', () => {
  for (const [mode, options, worker, why] of [
    ['lossless', {}, ['rejoin', 'watchParty.guided'], 'Synchro : il recule, le worker le replace au lieu que le salon l\'attende'],
    // Le salon s'est arrêté pour l'attendre : son lecteur se recale de lui-même
    // (reprise après blocage), le renvoyer en avant lui ferait rater des secondes.
    ['lossless', { waited: true }, [], 'Synchro : le salon l\'attend, pas un geste'],
    ['lossless', { detached: true }, [], 'Synchro, en pause pour lui seul : il y reste'],
    ['pro', {}, ['detach'], 'Fluide : pour lui seul'],
    // Saut interrompu pendant le placement, petit saut du lecteur pendant un chargement…
    ['pro', { acted: false }, [], 'Fluide : saut du lecteur lui-même, pas un geste'],
    ['lossless', { acted: false }, [], 'Synchro : saut du lecteur lui-même, pas un geste'],
  ]) {
    const video = fakeVideo({ currentTime: 30, paused: false, readyState: 4 });
    const master = { isPlaying: true, position: 40, updatedAt: 0, updatedBy: 'hote' };
    const { seeks, emitted, worker: posted, handlePlayerSeeked } = guestRoom({ video, master, mode, ...options });
    handlePlayerSeeked();
    assert.deepEqual([posted, seeks, emitted], [worker, [], []], why);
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
      setPlaybackRate: (rate) => { actions.push(['rate', rate]); },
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
    usesSyncEngine,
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

test('repli sans worker dans un salon Fluide ou Synchro : l\'état du salon est redemandé régulièrement', () => {
  const run = (roomMode, localMode) => {
    let intervals = 0;
    const emitted = [];
    const poll = sourceEffect(ROOM, 'FALLBACK_STATE_POLL_MS', {
      roomInfo: { syncMode: roomMode },
      syncMode: localMode,
      socketState: 'connected',
      SocketState: { CONNECTED: 'connected' },
      usesSyncEngine,
      socketRef: { current: { emit: (event) => emitted.push(event) } },
      setInterval: (fn) => { intervals++; fn(); return 1; },
      clearInterval: () => {},
      FALLBACK_STATE_POLL_MS: sourceFunction(ROOM, 'FALLBACK_STATE_POLL_MS'),
    });
    poll();
    return { intervals, emitted };
  };
  for (const roomMode of ['pro', 'lossless']) {
    assert.deepEqual(run(roomMode, 'classic'), { intervals: 1, emitted: ['playback:getState'] }, roomMode);
    assert.deepEqual(run(roomMode, roomMode), { intervals: 0, emitted: [] }, `${roomMode} avec worker`);
  }
  assert.deepEqual(run('classic', 'classic'), { intervals: 0, emitted: [] }, 'classique : l\'hôte donne ses battements');
});

test('participant sans contrôle : pas de saut d\'intro, ni automatique ni proposé', () => {
  const disabled = (canControlPlayback) => sourceJsxHandler(ROOM, 'disableSegmentSkips', 'canControlPlayback', { canControlPlayback });
  assert.equal(disabled(false), true);
  assert.equal(disabled(true), false);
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
  assert.equal(same(props, { ...props, roomPlaybackRate: 1.5 }), false);
  assert.equal(same(props, { ...props, onRoomPlaybackRateChange: () => {} }), false);
});

// `applySyncCommand` du salon, avec un lecteur qui note ce qu'on lui demande.
function engineRoom({ currentTime = 30, mode = 'pro', loadSeconds = 0, roomRate } = {}) {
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
  const isSyncingRef = { current: false };
  const syncSeekTargetRef = { current: null };
  const apply = sourceFunction(ROOM, 'applySyncCommand', {
    useCallback: identity,
    playerRef,
    isSyncingRef,
    syncSeekTargetRef,
    isOwnSeekInProgress,
    syncSeek: realSyncSeek(playerRef, syncSeekTargetRef, { mode, loadSeconds, roomRate }),
    setTimeout: () => 0,
  });
  return { actions, apply, video, isSyncingRef };
}

test('un ordre de lecture reçu pendant le saut de la personne attend la fin du saut', () => {
  // `play()` attendrait le saut, et son `seeked` passerait pour un recalage du salon.
  const { actions, apply, video, isSyncingRef } = engineRoom();
  video.paused = true;
  video.seeking = true;
  apply({ type: 'command', action: 'play' });
  assert.deepEqual(actions, []);
  assert.equal(isSyncingRef.current, false);

  video.seeking = false;
  apply({ type: 'command', action: 'play' });
  assert.deepEqual(actions, [['play']]);
});

test('Fluide et Synchro : tout participant, hôte compris, applique les ordres du worker', () => {
  // La référence est le salon tenu par le serveur : ni le rôle ni le mode n'y changent rien.
  const { actions, apply } = engineRoom();
  apply({ type: 'command', action: 'setPlaybackRate', value: 1.03 });
  apply({ type: 'command', action: 'seek', value: 35 });
  apply({ type: 'command', action: 'pause' });
  apply({ type: 'command', action: 'play' });
  assert.deepEqual(actions, [['rate', 1.03], ['seek', 35], ['pause'], ['play']]);
});

test('Fluide : une vidéo finie avant celle des autres n\'est pas relancée', () => {
  const { actions, apply, video } = engineRoom({ currentTime: 120 });
  video.paused = true;
  video.ended = true;
  apply({ type: 'command', action: 'play' });
  assert.deepEqual(actions, []);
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
    syncModeRef: { current: 'classic' },
    isSyncingRef: { current: false },
    gestureScope: realGestureScope({ mode: 'classic', canControlPlayback: false }),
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
    usesSyncEngine,
    detachFromRoom: () => {},
  });
  const { log } = console;
  console.log = () => {};
  try { handlePlayerPause(); } finally { console.log = log; }
  assert.deepEqual(played, []);
});

test('battement de l\'hôte : en classique seulement, mode démocratique compris, jamais mis en tampon pendant une coupure', () => {
  // Modes à moteur : la référence est le serveur, l'hôte n'envoie aucun battement.
  for (const [syncMode, controlMode] of [['classic', 'host-only'], ['classic', 'democratic'], ['pro', 'democratic'], ['lossless', 'democratic']]) {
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
      CLASSIC_HOST_INTERVAL_MS: 1000,
      usesSyncEngine,
      syncMode,
      controlMode,
    });
    const { log } = console;
    console.log = () => {};
    try { heartbeat(); ticks.forEach((tick) => tick()); } finally { console.log = log; }
    assert.deepEqual(volatile, syncMode === 'classic' ? [['playback:update', 'heartbeat']] : [], `${syncMode}, ${controlMode}`);
  }
});

// ——— Fluide et Synchro, côté salon ———

// Lecture lancée chez un participant (par défaut : l'hôte, en Synchro). Rend ce
// que la page fait sur place (pause, état local), les gestes envoyés et les
// détachements demandés.
function playInRoom({ roomPlaying, excluded = false, mode = 'lossless', isHost = true, detached = false, awaiting = false, controlMode = 'host-only', automatic = false }) {
  const actions = [];
  const emitted = [];
  const worker = [];
  const handlePlayerPlay = sourceFunction(ROOM, 'handlePlayerPlay', {
    useCallback: identity,
    isSyncingRef: { current: false },
    gestureScope: realGestureScope({ mode, canControlPlayback: isHost || controlMode === 'democratic', isCurrentUserHost: isHost, detachedRef: { current: detached }, attachToRoom: () => worker.push('attach') }),
    detachedRef: { current: detached },
    awaitingRoomRef: { current: awaiting },
    attachToRoom: () => worker.push('attach'),
    awaitRoom: (value) => worker.push(value ? 'awaiting' : 'not awaiting'),
    canControlPlayback: isHost || controlMode === 'democratic',
    isCurrentUserHost: isHost,
    coHosts: [],
    userId: isHost ? 'hote' : 'invite',
    controlMode,
    lastPlaybackEventTimeRef: { current: 0 },
    lastPlaybackEventTypeRef: { current: null },
    syncModeRef: { current: mode },
    losslessExcludedRef: { current: excluded },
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
  });
  const { log } = console;
  console.log = () => {};
  try { handlePlayerPlay(automatic); } finally { console.log = log; }
  return { actions, emitted, worker };
}

test('le lecteur d\'un invité qui se lance seul, sa vidéo chargée, ne relance pas le salon', () => {
  for (const mode of ['classic', 'pro', 'lossless']) {
    const guest = playInRoom({ roomPlaying: false, mode, isHost: false, controlMode: 'democratic', automatic: true });
    assert.deepEqual(guest.emitted, [], `${mode} : pas un geste`);
    // Le même départ, voulu par l'invité, part au salon (demande de reprise dans les modes à moteur).
    const wanted = playInRoom({ roomPlaying: false, mode, isHost: false, controlMode: 'democratic' });
    assert.deepEqual(wanted.emitted, [{ isPlaying: true, position: 10.4, reason: 'play' }], mode);
    // Chez l'hôte, la lecture automatique lance le salon à son arrivée.
    assert.equal(playInRoom({ roomPlaying: false, mode, automatic: true }).emitted.length, 1, mode);
    // Chez un invité sans contrôle (mode hôte), elle est annulée en classique ;
    // dans les modes à moteur, le worker règle ce lecteur. En Fluide, ce n'est pas une lecture perso.
    const hostOnly = playInRoom({ roomPlaying: false, mode, isHost: false, automatic: true });
    assert.deepEqual(hostOnly, { actions: mode === 'classic' ? ['pause'] : [], emitted: [], worker: [] }, mode);
  }
});

test('Fluide et Synchro : salon en pause, lancer la lecture est une demande, le lecteur attend l\'ordre planifié', () => {
  for (const mode of ['pro', 'lossless']) {
    const { actions, emitted } = playInRoom({ roomPlaying: false, mode });
    assert.deepEqual(actions, ['pause'], `${mode} : pas de départ local avant les autres`);
    assert.deepEqual(emitted, [{ isPlaying: true, position: 10.4, reason: 'play' }], mode);
  }
});

test('invité sans contrôle : sa lecture suit le salon, ou l\'attend s\'il est en pause', () => {
  for (const mode of ['pro', 'lossless']) {
    for (const [why, options, actions, worker] of [
      ['le salon joue : il revient à lui', { roomPlaying: true, detached: true }, [], ['attach']],
      ['il est déjà avec le salon', { roomPlaying: true }, [], []],
      ['salon en pause : il attend', { roomPlaying: false }, ['pause'], ['awaiting']],
      ['salon en pause, après sa pause à lui', { roomPlaying: false, detached: true }, ['pause'], ['attach', 'awaiting']],
      ['second appui : il reste en pause seul', { roomPlaying: false, awaiting: true }, ['pause'], ['detach', 'not awaiting']],
    ]) {
      assert.deepEqual(playInRoom({ mode, isHost: false, ...options }), { actions, emitted: [], worker }, `${mode} : ${why}`);
    }
  }
});

test('contrôle reçu pendant une pause pour soi : la lecture commande de nouveau le salon', () => {
  const { emitted, worker } = playInRoom({ roomPlaying: false, mode: 'pro', detached: true });
  assert.deepEqual(worker, ['attach']);
  assert.deepEqual(emitted.map((update) => update.reason), ['play']);
});

test('Synchro : salon en lecture, le worker décide du départ, rien n\'est diffusé', () => {
  const { actions, emitted } = playInRoom({ roomPlaying: true });
  assert.deepEqual(actions, []);
  assert.deepEqual(emitted, []);
});

test('Synchro : un participant que le salon n\'attend plus agit tout de suite', () => {
  const { actions, emitted } = playInRoom({ roomPlaying: false, excluded: true });
  assert.deepEqual(actions, ['commit']);
  assert.deepEqual(emitted.map((update) => update.reason), ['play']);
});

test('Synchro : un saut voulu se suit à l\'image près, sans viser plus loin pour le chargement', () => {
  // Fluide compense le temps de chargement mesuré ; en Synchro, ces secondes seraient sautées.
  const pro = engineRoom({ mode: 'pro', loadSeconds: 3 });
  pro.apply({ type: 'command', action: 'seek', value: 60, force: true });
  assert.deepEqual(pro.actions, [['seek', 63]]);

  const lossless = engineRoom({ mode: 'lossless', loadSeconds: 3 });
  lossless.apply({ type: 'command', action: 'seek', value: 60, force: true });
  assert.deepEqual(lossless.actions, [['seek', 60]]);
});

test('Synchro : la pause de fin de vidéo d\'un participant qui a le contrôle n\'arrête pas le salon', () => {
  const room = fluidRoom({ isHost: true, mode: 'lossless' });
  room.video.paused = true;
  room.video.ended = true;
  room.handlePlayerPause();
  assert.deepEqual(room.emitted, [], 'seule la fin de vidéo est signalée, sans arrêter les autres');
});

// ——— Pause pour soi et retour au salon ———

// Vraie pause du lecteur, avec les vrais `detachFromRoom`, `rejoinRoom` et
// `attachToRoom` : `worker` note ce que la page envoie au worker.
function fluidRoom({ isHost = false, controlMode = 'host-only', roomPlaying = true, mode = 'pro' } = {}) {
  const video = fakeVideo({ currentTime: 50, paused: false, readyState: 4 });
  const worker = [];
  const emitted = [];
  const played = [];
  const detachedRef = { current: false };
  const syncModeRef = { current: mode };
  const master = { isPlaying: roomPlaying, position: 50, updatedAt: 0, updatedBy: 'hote' };
  const postSyncWorkerMessage = (message) => { worker.push(message.type); return true; };
  const detachFromRoom = sourceFunction(ROOM, 'detachFromRoom', {
    useCallback: identity,
    detachedRef,
    setDetached: () => {},
    postSyncWorkerMessage,
  });
  const rejoinRoom = sourceFunction(ROOM, 'rejoinRoom', {
    useCallback: identity,
    detachedRef,
    setDetached: () => {},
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
  const attachToRoom = sourceFunction(ROOM, 'attachToRoom', {
    useCallback: identity,
    workerModeFor,
    syncModeRef,
    losslessExcludedRef: { current: false },
    rejoinRoom,
    detachedRef,
    setDetached: () => {},
    postSyncWorkerMessage,
  });
  handlePlayerPause = sourceFunction(ROOM, 'handlePlayerPause', {
    useCallback: identity,
    syncModeRef,
    isSyncingRef: { current: false },
    gestureScope: realGestureScope({ mode, canControlPlayback: isHost || controlMode === 'democratic', isCurrentUserHost: isHost, detachedRef, attachToRoom }),
    isCurrentUserHost: isHost,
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
    detachFromRoom,
  });
  const quiet = (fn) => (...args) => {
    const { log } = console;
    console.log = () => {};
    try { return fn(...args); } finally { console.log = log; }
  };
  return {
    video, worker, emitted, played, detachedRef, syncModeRef,
    handlePlayerPause: quiet(handlePlayerPause), rejoinRoom, attachToRoom,
  };
}

test('hôte seul : la pause d\'un invité sans contrôle n\'arrête que lui, et son retour dépend du mode', () => {
  for (const [mode, back] of [['pro', ['attach']], ['lossless', ['rejoin', 'local-state']]]) {
    const room = fluidRoom({ mode });
    room.video.paused = true; // bouton pause du lecteur
    room.handlePlayerPause();

    assert.deepEqual(room.worker, ['detach'], mode);
    assert.deepEqual([room.played, room.emitted], [[], []], `${mode} : ni relance, ni geste pour le salon`);
    assert.equal(room.detachedRef.current, true, mode);

    room.worker.length = 0;
    room.attachToRoom();
    assert.deepEqual(room.worker, back, mode);
    assert.equal(room.detachedRef.current, false, mode);
  }
});

test('« Rejoindre » : le worker replace le lecteur d\'après un instantané frais', () => {
  const room = fluidRoom();
  room.video.paused = true;
  room.handlePlayerPause();
  room.worker.length = 0;

  room.rejoinRoom();
  assert.deepEqual(room.worker, ['rejoin', 'local-state']);
  assert.equal(room.detachedRef.current, false);
});

test('de son côté : la fin de sa propre vidéo ne concerne pas le salon', () => {
  const emitted = [];
  const handlePlayerEnded = sourceFunction(ROOM, 'handlePlayerEnded', {
    useCallback: identity,
    playerRef: { current: { getDuration: () => 120 } },
    setLocalPlayerVisualState: () => {},
    syncModeRef: { current: 'pro' },
    detachedRef: { current: true },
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

test('écart mesuré par le worker : envoyé pour le tableau de l\'hôte (Synchro), affiché dans le bandeau (Fluide)', () => {
  const emitted = [];
  const gaps = [];
  const handle = sourceFunction(ROOM, 'handleSyncWorkerMessage', {
    useCallback: identity,
    setSyncStatus: () => {},
    // Jamais mis en tampon pendant une coupure : seul `volatile` est permis.
    socketRef: { current: { emit: () => { throw new Error('emit simple'); }, volatile: { emit: (event, data) => emitted.push([event, data]) } } },
    playerPlacedRef: { current: false },
    setLosslessHoldUntil: () => {},
    setFluidGap: (seconds) => gaps.push(seconds),
    applySyncCommand: () => {},
  });
  handle({ type: 'drift-report', seconds: 0.4 });
  handle({ type: 'gap', seconds: -12.3 });
  assert.deepEqual(emitted, [['sync:drift', { seconds: 0.4 }]]);
  assert.deepEqual(gaps, [-12.3]);
});

// Instantané du lecteur envoyé au worker, avec le vrai `isReadyToResume`.
function snapshotOf({ mode = 'pro', isCurrentUserHost = false, readyBuffer = 3, bufferTarget = 30, buffered = [[50, 55]], seeking = false, syncTarget = null, ended = false, roomRate }) {
  const posted = [];
  const video = fakeVideo({ currentTime: 50, paused: false, readyState: 4, buffered });
  Object.assign(video, { seeking, ended, readyState: ended ? 2 : 4 });
  const postLocalPlayerSnapshot = sourceFunction(ROOM, 'postLocalPlayerSnapshot', {
    useCallback: identity,
    syncWorkerRef: { current: {} },
    playerRef: { current: { getVideoElement: () => video, getCurrentTime: () => 50, isPaused: () => false, getPlaybackRate: () => 1, getBufferTarget: () => bufferTarget } },
    syncModeRef: { current: mode },
    syncSeekTargetRef: { current: syncTarget },
    isOwnSeekInProgress,
    isCurrentUserHost,
    usesSyncEngine,
    isReadyToResume: sourceFunction(SYNC, 'isReadyToResume', {
      LOSSLESS_READY_BUFFER_SECONDS: 3,
      HAVE_FUTURE_DATA: 3,
      HAVE_ENOUGH_DATA: 4,
      bufferedAhead: sourceFunction(SYNC, 'bufferedAhead'),
    }),
    losslessReadyBufferRef: { current: readyBuffer },
    masterPlaybackStateRef: { current: { playbackRate: roomRate } },
    LOSSLESS_READY_BUFFER_SECONDS: 3,
    postSyncWorkerMessage: (message) => posted.push(message),
  });
  postLocalPlayerSnapshot();
  return posted;
}

test('Fluide : l\'hôte donne l\'état de son lecteur au worker comme tout le monde', () => {
  const posted = snapshotOf({ isCurrentUserHost: true });
  assert.deepEqual(posted.map((message) => message.type), ['local-state']);
});

test('pendant un saut de la personne, le worker sait que sa position n’est pas un écart', () => {
  const ownSeek = (options) => snapshotOf(options)[0].state.ownSeek;
  assert.equal(ownSeek({ seeking: true }), true);
  assert.equal(ownSeek({ seeking: false }), false);
  // Recalage demandé par le salon : le worker suit son chargement comme un écart.
  assert.equal(ownSeek({ seeking: true, syncTarget: 50.2 }), false);
  // Recalage resté sans fin, puis saut de la personne ailleurs : c'est le sien.
  assert.equal(ownSeek({ seeking: true, syncTarget: 10 }), true);
});

test('Synchro : un participant qui bloque souvent le salon doit avoir chargé plus d\'avance pour repartir', () => {
  // 5 s chargées : assez par défaut, pas quand le serveur en exige 12.
  assert.equal(snapshotOf({ mode: 'lossless' })[0].state.ready, true);
  assert.equal(snapshotOf({ mode: 'lossless', readyBuffer: 12 })[0].state.ready, false);
  // Un lecteur qui ne charge jamais plus de 5 s ne bloque pas le salon pour toujours.
  assert.equal(snapshotOf({ mode: 'lossless', readyBuffer: 24, bufferTarget: 5 })[0].state.ready, true);
  // Sans hls.js (MP4, Safari), personne ne sait combien le navigateur charge : son avis suffit.
  assert.equal(snapshotOf({ mode: 'lossless', readyBuffer: 24, bufferTarget: null })[0].state.ready, true);
  // Vidéo finie : plus rien à charger.
  assert.equal(snapshotOf({ mode: 'lossless', buffered: [], ended: true })[0].state.ready, true);
});

test('Synchro à 2× : l\'avance chargée exigée double, elle se consomme deux fois plus vite', () => {
  assert.equal(snapshotOf({ mode: 'lossless', roomRate: 2 })[0].state.ready, false);
  assert.equal(snapshotOf({ mode: 'lossless', roomRate: 2, buffered: [[50, 57]] })[0].state.ready, true);
  assert.equal(snapshotOf({ mode: 'lossless', roomRate: 0.5 })[0].state.ready, true);
});

test('sondes d\'horloge : chacune donne la médiane des derniers allers-retours', () => {
  const sent = [];
  const timers = [];
  const syncRttSamplesRef = { current: [] };
  const sendSyncProbes = sourceFunction(ROOM, 'sendSyncProbes', {
    useCallback: identity,
    window: { setTimeout: (fn) => timers.push(fn) },
    syncProbeTimersRef: { current: [] },
    socketRef: { current: { emit: (event, data) => sent.push([event, data]) } },
    usesSyncEngine,
    syncModeRef: { current: 'lossless' },
    medianRttMs: sourceFunction('src/utils/watchpartySync.ts', 'medianRttMs'),
    syncRttSamplesRef,
    roomId: 'salon',
    syncProbeSequenceRef: { current: 0 },
    SYNC_PROBE_SPACING_MS: 0,
  });

  sendSyncProbes(1);
  timers[0]();
  // Un aller-retour isolé très lent ne fausse pas la valeur donnée au serveur.
  syncRttSamplesRef.current = [80, 4000, 120, 100];
  sendSyncProbes(2);
  timers.slice(1).forEach((fn) => fn());

  assert.equal('rttMs' in sent[0][1], false, 'rien de mesuré encore');
  assert.deepEqual(sent.slice(1).map(([event, data]) => [event, data.rttMs]), [['sync:probe', 110], ['sync:probe', 110]]);
});

test('modes à moteur : deux sondes d\'horloge à intervalle régulier, en plus de la calibration du départ', () => {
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
    SYNC_RECALIBRATE_PROBES: sourceFunction(ROOM, 'SYNC_RECALIBRATE_PROBES'),
    SYNC_RECALIBRATE_INTERVAL_MS: sourceFunction(SYNC, 'SYNC_RECALIBRATE_INTERVAL_MS'),
  });
  effect();
  assert.equal(intervals[0].ms, 30_000, 'horloge remesurée toutes les 30 s');
  intervals[0].fn();
  assert.equal(calibrations, 1);
  assert.deepEqual(probes, [2]);
});

// ——— Vitesse commune du salon ———

const PLAYER = 'src/components/HLSPlayer.tsx';

test('salon à 2× : un saut non chargé vise deux fois plus loin pour le même temps de reprise', () => {
  const { actions, apply } = engineRoom({ mode: 'pro', loadSeconds: 3, roomRate: 2 });
  apply({ type: 'command', action: 'seek', value: 60 });
  assert.deepEqual(actions, [['seek', 66]]);
});

test('vitesse : dans un salon, elle part au salon et ne touche ni le lecteur ni le réglage mémorisé', () => {
  const change = (bindings) => {
    const calls = [];
    const video = { playbackRate: 1 };
    sourceFunction(PLAYER, 'handlePlaybackSpeedChange', {
      videoRef: { current: video },
      setPlaybackSpeed: (speed) => calls.push(['perso', speed]),
      writeLocalStorage: (key, value) => calls.push([key, value]),
      roomPlaybackRate: undefined,
      onRoomPlaybackRateChange: undefined,
      ...bindings(calls),
    })(1.5);
    return [video.playbackRate, calls];
  };
  assert.deepEqual(change((calls) => ({ roomPlaybackRate: 1, onRoomPlaybackRateChange: (rate) => calls.push(['salon', rate]) })), [1, [['salon', 1.5]]]);
  assert.deepEqual(change(() => ({ roomPlaybackRate: 1 })), [1, []], 'sans contrôle : rien');
  assert.deepEqual(change(() => ({})), [1.5, [['perso', 1.5], ['playerPlaybackSpeed', '1.5']]], 'hors salon');
});

test('vitesse mémorisée : appliquée hors salon, jamais dans un salon qui a la sienne', () => {
  const rateAfter = (inRoom) => {
    const video = { playbackRate: 1 };
    sourceEffect(PLAYER, "writeLocalStorage('playerPlaybackSpeed'", {
      videoRef: { current: video }, ownPlaybackSpeed: 1.75, hasRoomPlaybackRate: inRoom, writeLocalStorage: () => {},
    })();
    return video.playbackRate;
  };
  assert.deepEqual([rateAfter(false), rateAfter(true)], [1.75, 1]);
});

test('geste local : la vitesse du salon est gardée, chez l\'auteur et son worker', () => {
  const posted = [];
  const masterPlaybackStateRef = { current: { isPlaying: true, position: 1, updatedAt: 0, updatedBy: null, playbackRate: 1.5 } };
  sourceFunction(ROOM, 'commitLocalMasterPlaybackState', {
    useCallback: identity,
    setMasterPlaybackState: () => {},
    masterPlaybackStateRef,
    postSyncWorkerMessage: (message) => posted.push(message),
  })({ isPlaying: false, position: 9, updatedAt: 1, updatedBy: 'moi' });
  assert.equal(masterPlaybackStateRef.current.playbackRate, 1.5);
  assert.equal(posted[0].state.playbackRate, 1.5);
});

test('repli sans worker dans un salon à 1,5× : le lecteur prend la vitesse du salon', () => {
  const video = fakeVideo({ currentTime: 11.5, paused: false, readyState: 4 });
  const guest = classicGuest(video, { previous: { ...state(10, true, 0), playbackRate: 1.5 } });
  guest.onState({ ...state(11.5, true, 1000), playbackRate: 1.5 });
  assert.deepEqual(guest.actions, [['rate', 1.5]]);
  // Salon classique : aucune vitesse commune, le lecteur garde la sienne.
  const classic = classicGuest(video, { previous: state(10.5, true, 0) });
  classic.onState(state(11.5, true, 1000));
  assert.deepEqual(classic.actions, []);
});

test('coupure réseau : le salon reste affiché pendant la reconnexion, l\'erreur ne vaut qu\'à l\'arrivée', () => {
  const screens = (joined) => {
    const shown = [];
    sourceSocketHandler(ROOM, 'connect_error', {
      mounted: true,
      joined,
      console: { error: () => {} },
      setError: () => {},
      t: identity,
      SocketState: { ERROR: 'error' },
      setSocketState: (state) => shown.push(state),
    })(new Error('timeout'));
    return shown;
  };
  assert.deepEqual(screens(true), []);
  assert.deepEqual(screens(false), ['error']);
});

test('retour dans un salon : la lecture reprend où elle en était, sauf sur un autre titre ou de son côté', () => {
  const seat = { roomId: 'salon', token: 'jeton', media: 'movie-1001', position: 60 };
  for (const [why, options, expected] of [
    ['appli relancée', {}, [{ type: 'resume', position: 60 }]],
    ['coupure, page restée ouverte', { placed: true }, [{ type: 'resume', position: 75 }]],
    ['autre titre', { media: 'movie-1002' }, []],
    ['première arrivée', { stored: null }, []],
    ['en pause pour soi', { placed: true, detached: true }, []],
  ]) {
    const posted = [];
    sourceFunction(ROOM, 'resumeOwnPosition', {
      useCallback: identity,
      roomId: 'salon',
      detachedRef: { current: options.detached ?? false },
      getRoomSeat: () => (options.stored === undefined ? seat : options.stored),
      playerPlacedRef: { current: options.placed ?? false },
      playerRef: { current: { getCurrentTime: () => 75 } },
      lastKnownMainMediaIdentity: { current: options.media ?? 'movie-1001' },
      resumePositionRef: { current: null },
      postSyncWorkerMessage: (message) => posted.push(message),
    })();
    assert.deepEqual(posted, expected, why);
  }
});
