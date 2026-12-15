import assert from 'node:assert/strict';
import test from 'node:test';
import { sourceFunction } from './helpers/sourceFunction.mjs';

const identity = (value) => value;

// Élément vidéo réduit à ce que lisent le lecteur et le salon.
function fakeVideo({ currentTime = 0, readyState = 1, paused = true, seeking = false } = {}) {
  const video = new EventTarget();
  Object.assign(video, { currentTime, readyState, paused, seeking, duration: 120 });
  return video;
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
function guestRoom({ video, master, controlMode = 'host' }) {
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
  const syncSeek = sourceFunction('src/pages/WatchPartyRoom.tsx', 'syncSeek', {
    useCallback: identity,
    playerRef,
    syncSeekTargetRef,
    HTMLMediaElement: { HAVE_FUTURE_DATA: 3 },
  });
  const handlePlayerSeeked = sourceFunction('src/pages/WatchPartyRoom.tsx', 'handlePlayerSeeked', {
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
    socketRef: { current: { emit: (event, data) => emitted.push([event, data]) } },
    setLocalPlayerVisualState: () => {},
    commitLocalMasterPlaybackState: () => {},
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
  const video = fakeVideo({ currentTime: 10, paused: true, seeking: true, readyState: 1 });
  const { seeks, syncSeek } = guestRoom({ video, master: null });

  syncSeek(12);

  assert.deepEqual(seeks, [12]);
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
