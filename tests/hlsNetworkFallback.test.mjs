import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';
import { ErrorDetails, ErrorTypes } from 'hls.js';
import { sourceEffect, sourceFunction } from './helpers/sourceFunction.mjs';
import { getLocalPlaybackInitPolicy } from '../src/utils/castLocalPlaybackRecovery.ts';
import { createHlsAutoFallbackGuard } from '../src/utils/hlsAutoFallbackGuard.ts';
import { isVideoLevelFailure } from '../src/utils/hlsQuality.ts';
import { isDnsLikeError } from '../src/utils/dnsErrorDetection.ts';

const noop = () => {};
const silentConsole = { log: noop, warn: noop, error: noop };
const src = 'https://media.test/master.m3u8';
const nextSrc = 'https://alternative.test/master.m3u8';
// Même forme que le segment signalé, sans recopier son URL signée.
const initUrl = 'https://cdn.test/v4/video/init-f1-v1-a1.woff';

function networkFailure(overrides = {}) {
  return {
    type: ErrorTypes.NETWORK_ERROR, details: ErrorDetails.FRAG_LOAD_ERROR,
    fatal: false, response: { code: 0 }, networkDetails: { status: 0 },
    error: new Error('HTTP Error 0'),
    frag: { type: 'main', sn: 'initSegment', level: 0, url: initUrl },
    ...overrides,
  };
}

function stalled(overrides = {}) {
  return {
    type: ErrorTypes.MEDIA_ERROR, details: ErrorDetails.BUFFER_STALLED_ERROR,
    fatal: false, buffer: 0, error: new Error('Playback stalling due to low buffer'),
    ...overrides,
  };
}

function playerFixture({ setTimeout = noop } = {}) {
  const video = Object.assign(new EventTarget(), {
    currentTime: 120, textTracks: [], paused: true, setAttribute: noop,
  });
  // Intervalles pilotés à la main : un appel de tick() vaut une seconde.
  const intervals = new Set();
  const tick = (seconds = 1) => {
    for (let i = 0; i < seconds; i++) [...intervals].forEach(interval => interval.callback());
  };
  const hlsRef = { current: null };
  const internalSeekAtRef = { current: null };
  const seekPendingRef = { current: false };
  const changes = [];
  const owner = {};
  const guard = createHlsAutoFallbackGuard(2);
  guard.syncActiveSource(src, owner);
  const window = { dispatchEvent: event => changes.push(event.detail) };
  const handleHlsError = sourceFunction('src/components/HLSPlayer.tsx', 'handleHlsError', {
    src, videoRef: { current: video }, resolvedAutoFallbackGuard: guard,
    fallbackSources: [{ type: 'nexus_hls', url: src }, { type: 'nexus_hls', url: nextSrc }],
    nextFallbackSource: (sources, hasFailed) => sources.find(({ url }) => !hasFailed(url)) ?? null,
    onError: noop, playerNotice: noop, t: key => key,
    window, CustomEvent, setTimeout: noop, seekVideoSafely: noop,
  });
  const requestHlsFallback = sourceFunction('src/components/HLSPlayer.tsx', 'requestHlsFallback', {
    useCallback: callback => callback, src, resolvedAutoFallbackGuard: guard,
    playerAutoFallbackOwnerRef: { current: owner }, handleHlsErrorRef: { current: handleHlsError },
    openSourcesMenu: noop,
  });
  class Hls extends EventEmitter {
    static Events = new Proxy({}, { get: (_, name) => name });
    static DefaultConfig = {};
    static ErrorTypes = ErrorTypes;
    static ErrorDetails = ErrorDetails;
    static isSupported = () => true;
    levels = [{ height: 720 }];
    currentLevel = 0;
    starts = 0;
    stops = 0;
    recoveries = 0;
    subtitleTrack = 0;
    loadSource() {}
    attachMedia() {}
    startPositions = [];
    startLoad(position) { this.starts++; this.startPositions.push(position); }
    stopLoad() { this.stops++; }
    recoverMediaError() { this.recoveries++; }
    destroy() { this.removeAllListeners(); }
  }
  const cleanup = sourceEffect('src/components/HLSPlayer.tsx', 'const clearSourceTimeout', {
    isCasting: false, Hls, hlsRef, videoRef: { current: video },
    nativeAirPlay: false, playbackRestoreRef: { current: null }, autoPlay: false,
    postCastPlaybackSuppressedRef: { current: false }, getLocalPlaybackInitPolicy,
    bufferingTimeoutRef: { current: null }, sourceTimeoutRef: { current: null },
    internalSeekAtRef, seekPendingRef,
    setTimeout, clearTimeout: noop, setIsLoading: noop, setIsBuffering: noop,
    setInterval: callback => { const interval = { callback }; intervals.add(interval); return interval; },
    clearInterval: interval => intervals.delete(interval),
    setHasFatalPlaybackError: noop,
    requestHlsFallback, src, normalizeUqloadEmbedUrl: url => url,
    seekVideoSafely: (target, time) => { target.currentTime = time; },
    kisskhSources: [], isMP4Source: () => false, contentTypeMp4Urls: new Set(),
    createHlsConfig: () => ({}), attachBufferBudget: () => () => {}, createEditListFragmentLoader: loader => loader, noteHlsCreation: noop,
    subtitleUrl: undefined, playbackRevision: 0, restoreLocalPlayback: noop,
    watchFrameDrops: () => noop,
    purstreamSources: [], console: silentConsole, window,
    failed429Segments: new Set(), isVideoLevelFailure, isDnsLikeError,
    decideHlsAudioFailure: fatal => fatal ? 'switch-source' : 'keep-source',
    isSubtitleLoadError: sourceFunction('src/components/HLSPlayer.tsx', 'isSubtitleLoadError'),
  })();
  const hls = hlsRef.current;
  return {
    hls, cleanup, changes, guard, video, tick, intervals, internalSeekAtRef, seekPendingRef,
    fail: data => hls.emit(Hls.Events.ERROR, null, data),
    loaded: type => hls.emit(Hls.Events.FRAG_LOADED, null, { frag: { type, sn: 'initSegment' } }),
  };
}

test('un init .woff sans réponse change de serveur après trois erreurs non fatales', () => {
  const fixture = playerFixture();
  try {
    fixture.fail(networkFailure());
    fixture.fail(networkFailure());
    assert.equal(fixture.changes.length, 0, 'deux tentatives restent disponibles');
    fixture.fail(networkFailure());
    assert.deepEqual(fixture.changes, [{
      type: 'nexus_hls', id: 'nexus_hls_auto', url: nextSrc,
      origin: 'auto-fallback', fromSrc: src,
    }]);
    assert.equal(fixture.hls.starts, 0, 'le lecteur laisse HLS gérer les retries');
    assert.equal(fixture.hls.stops, 1, 'le chargement défaillant est arrêté');
    fixture.fail(networkFailure());
    assert.equal(fixture.changes.length, 1, 'un seul changement est accepté par source');
  } finally { fixture.cleanup(); }
});

test('un incident isolé laisse HLS réessayer sans relancer tout le chargement', () => {
  const fixture = playerFixture();
  try {
    fixture.fail(networkFailure());
    assert.equal(fixture.hls.starts, 0);
    fixture.loaded('main');
    fixture.fail(networkFailure());
    fixture.fail(networkFailure());
    assert.equal(fixture.changes.length, 0);
  } finally { fixture.cleanup(); }
});

test('des fragments audio reçus ne masquent pas une panne des segments vidéo', () => {
  const fixture = playerFixture();
  try {
    for (let i = 0; i < 3; i++) {
      fixture.fail(networkFailure());
      fixture.loaded('audio');
    }
    assert.equal(fixture.changes.length, 1);
  } finally { fixture.cleanup(); }
});

test('un init audio sans réponse déclenche aussi le repli sans attendre fatal', () => {
  const fixture = playerFixture();
  try {
    for (let i = 0; i < 3; i++) {
      fixture.fail(networkFailure({ frag: { type: 'audio', sn: 'initSegment', url: initUrl } }));
      fixture.loaded('main');
    }
    assert.equal(fixture.changes.length, 1);
  } finally { fixture.cleanup(); }
});

test('un sous-titre inaccessible ne change jamais de serveur', () => {
  const fixture = playerFixture();
  try {
    for (let i = 0; i < 4; i++) {
      fixture.fail(networkFailure({ frag: { type: 'subtitle', url: 'https://cdn.test/track.ts' } }));
    }
    assert.equal(fixture.changes.length, 0);
    assert.equal(fixture.hls.subtitleTrack, -1);
  } finally { fixture.cleanup(); }
});

test('une réponse HTTP reste traitée par la politique HTTP existante', () => {
  const fixture = playerFixture();
  try {
    for (let i = 0; i < 4; i++) {
      fixture.fail(networkFailure({ response: { code: 503 } }));
    }
    assert.equal(fixture.changes.length, 0);
  } finally { fixture.cleanup(); }
});

test('une ancienne source ne consomme pas le budget de repli de la nouvelle', () => {
  const fixture = playerFixture();
  try {
    fixture.guard.syncActiveSource(nextSrc, {});
    for (let i = 0; i < 3; i++) fixture.fail(networkFailure());
    assert.equal(fixture.changes.length, 0);
    assert.equal(fixture.guard.getAutomaticSwitchCount(), 0);
  } finally { fixture.cleanup(); }
});

test('une erreur réseau déjà fatale demande immédiatement le serveur suivant', () => {
  const fixture = playerFixture();
  try {
    fixture.fail(networkFailure({ fatal: true }));
    assert.equal(fixture.changes.length, 1);
    assert.equal(fixture.hls.starts, 0);
  } finally { fixture.cleanup(); }
});

test('les timeouts sans objet response restent bornés', () => {
  const fixture = playerFixture();
  try {
    for (let i = 0; i < 3; i++) {
      fixture.fail(networkFailure({ details: ErrorDetails.FRAG_LOAD_TIMEOUT, response: undefined, networkDetails: undefined }));
    }
    assert.equal(fixture.changes.length, 1);
  } finally { fixture.cleanup(); }
});

test('une réponse HTTP interrompt une série d’erreurs sans réponse', () => {
  const fixture = playerFixture();
  try {
    fixture.fail(networkFailure());
    fixture.fail(networkFailure());
    fixture.fail(networkFailure({ response: { code: 503 } }));
    fixture.fail(networkFailure());
    assert.equal(fixture.changes.length, 0);
  } finally { fixture.cleanup(); }
});

test('changer de source repart avec un compteur réseau neuf', () => {
  const previous = playerFixture();
  previous.fail(networkFailure());
  previous.fail(networkFailure());
  previous.cleanup();
  const next = playerFixture();
  try {
    next.fail(networkFailure());
    assert.equal(next.changes.length, 0);
  } finally { next.cleanup(); }
});

test('un blocage juste après un saut laisse HLS finir le fragment visé', () => {
  const fixture = playerFixture();
  try {
    fixture.video.paused = false;
    fixture.fail(stalled());
    fixture.tick(5);
    assert.equal(fixture.hls.stops, 0, 'le fragment en cours de chargement n’est pas annulé');
    assert.equal(fixture.hls.starts, 0);
    assert.equal(fixture.changes.length, 0);
  } finally { fixture.cleanup(); }
});

test('les poussées de HLS et leurs événements playing ne font plus tourner la reprise en boucle', () => {
  const fixture = playerFixture();
  try {
    fixture.video.paused = false;
    for (let second = 0; second < 16; second++) {
      // Toutes les deux secondes, HLS avance la tête de lecture d’un dixième,
      // le navigateur émet playing, puis HLS signale un nouveau blocage.
      if (second % 2 === 0) {
        fixture.video.currentTime += 0.1;
        fixture.video.dispatchEvent(new Event('playing'));
        fixture.fail(stalled());
      }
      fixture.tick();
      if (second === 7) assert.equal(fixture.hls.starts, 1, 'une seule relance après 8 s figées');
    }
    assert.equal(fixture.hls.stops, 0);
    assert.equal(fixture.hls.starts, 1);
    assert.deepEqual(fixture.changes, [{
      type: 'nexus_hls', id: 'nexus_hls_auto', url: nextSrc,
      origin: 'auto-fallback', fromSrc: src,
    }]);
    assert.equal(fixture.intervals.size, 0, 'la surveillance s’arrête avec le repli');
  } finally { fixture.cleanup(); }
});

test('une vraie reprise ou une pause arrête la surveillance sans relance tardive', () => {
  const resumed = playerFixture();
  try {
    resumed.video.paused = false;
    resumed.fail(stalled());
    resumed.tick(7);
    // La lecture repart juste avant le seuil de relance des 8 s.
    resumed.video.readyState = 4;
    for (let second = 0; second < 3; second++) {
      resumed.video.currentTime += 1;
      resumed.tick();
    }
    assert.equal(resumed.hls.starts, 0, 'aucune relance pendant la reprise');
    assert.equal(resumed.intervals.size, 0);
    assert.equal(resumed.changes.length, 0);
  } finally { resumed.cleanup(); }

  const paused = playerFixture();
  try {
    paused.video.paused = false;
    paused.fail(stalled());
    paused.tick(3);
    paused.video.paused = true;
    paused.tick(20);
    assert.equal(paused.hls.starts, 0);
    assert.equal(paused.changes.length, 0);
  } finally { paused.cleanup(); }
});

test('un blocage fatal passe par la récupération média de HLS', () => {
  const fixture = playerFixture();
  try {
    fixture.fail(stalled({ fatal: true }));
    assert.equal(fixture.hls.recoveries, 1);
    assert.equal(fixture.hls.stops, 0);
    assert.equal(fixture.intervals.size, 0);
  } finally { fixture.cleanup(); }
});

test('hls.js qui rattache le média, pousse la lecture ou franchit un trou note où il la remet', () => {
  const fixture = playerFixture();
  const mark = fixture.internalSeekAtRef;
  fixture.video.paused = false;
  // Premier attachement, blocage ordinaire : rien à remettre.
  fixture.hls.startPosition = -1;
  fixture.hls.emit('MEDIA_ATTACHED');
  fixture.fail(stalled());
  assert.equal(mark.current, null);

  fixture.hls.startPosition = 42;
  fixture.hls.emit('MEDIA_ATTACHED');
  assert.equal(mark.current, 42);
  for (const [details, position] of [[ErrorDetails.BUFFER_NUDGE_ON_STALL, 60.3], [ErrorDetails.BUFFER_SEEK_OVER_HOLE, 75]]) {
    fixture.video.currentTime = position;
    fixture.fail(stalled({ details }));
    assert.equal(mark.current, position, details);
  }

  // Saut de la personne annulé par le rattachement : hls.js le termine, c'est son geste.
  mark.current = null;
  fixture.seekPendingRef.current = true;
  fixture.hls.emit('MEDIA_ATTACHED');
  assert.equal(mark.current, null);

  mark.current = 42;
  fixture.cleanup();
  assert.equal(mark.current, null, 'la marque ne passe pas à la source suivante');
});

test('le recul du lecteur après une erreur 429 est noté comme son propre déplacement', () => {
  const seeks = [];
  const internalSeekAtRef = { current: null };
  const video = { currentTime: 100, readyState: 4 };
  const handle429Error = sourceFunction('src/components/HLSPlayer.tsx', 'handle429Error', {
    window: {}, console: silentConsole, failed429Segments: new Set(), retryTimeout: null,
    setTimeout: (callback) => { callback(); return 0; }, clearTimeout: noop,
    seekVideoSafely: (_video, time) => seeks.push([time, internalSeekAtRef.current]),
  });
  handle429Error({ stopLoad: noop, startLoad: noop }, { current: video }, { frag: { sn: 7 } }, src, noop, internalSeekAtRef);
  assert.deepEqual(seeks, [[95, 95]], 'marqué avant le saut : son `seeked` ne part pas au salon');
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

test('la position remise par hls.js (média rattaché, blocage) n’est pas un saut pour le salon', () => {
  const video = Object.assign(new EventTarget(), { currentTime: 40 });
  const internalSeekAtRef = { current: null };
  const seekPendingRef = { current: false };
  let reported = 0;
  sourceEffect('src/components/HLSPlayer.tsx', 'Seeked event - calling onPlayerSeeked', {
    videoRef: { current: video },
    internalSeekAtRef,
    seekPendingRef,
    onPlayerSeeked: () => { reported += 1; },
    console: silentConsole,
  })();
  const seeked = (currentTime) => { video.currentTime = currentTime; video.dispatchEvent(new Event('seeked')); };

  video.dispatchEvent(new Event('seeking'));
  assert.equal(seekPendingRef.current, true, 'saut en cours : un rattachement ne le prendra pas pour le sien');
  internalSeekAtRef.current = 40;
  seeked(40.2);
  assert.equal(seekPendingRef.current, false);
  assert.equal(reported, 0, 'la position remise par hls.js reste locale');
  seeked(40.2);
  assert.equal(reported, 1, 'revenir ensuite au même endroit est un geste');

  // Un saut pendant la réparation remplace celui de hls.js : rien ne reste en attente.
  internalSeekAtRef.current = 40;
  seeked(90);
  seeked(40.2);
  assert.equal(reported, 3, 'le saut, puis un retour au même endroit, partent au salon');
});

test('pause pendant que hls.js replace le média rattaché : la position 0 de Chrome est corrigée', () => {
  const video = Object.assign(new EventTarget(), { currentTime: 40, paused: true });
  const internalSeekAtRef = { current: 40 };
  let reported = 0;
  sourceEffect('src/components/HLSPlayer.tsx', 'Seeked event - calling onPlayerSeeked', {
    videoRef: { current: video },
    internalSeekAtRef,
    seekPendingRef: { current: false },
    seekVideoSafely: (target, time) => { target.currentTime = time; },
    onPlayerSeeked: () => { reported += 1; },
    console: silentConsole,
  })();
  const land = (target, landed) => {
    video.currentTime = target;
    video.dispatchEvent(new Event('seeking'));
    video.currentTime = landed;
    video.dispatchEvent(new Event('seeked'));
  };

  land(40, 0);
  assert.equal(video.currentTime, 40);
  land(40, 40);
  assert.equal(reported, 0, 'la correction n’est pas un saut pour le salon');

  internalSeekAtRef.current = 40;
  land(0, 0);
  assert.equal(video.currentTime, 0, 'un vrai retour au début reste au début');
});

test('pendant que hls.js rattache le média, le lecteur donne la position où il reprend', () => {
  const playheadPosition = sourceFunction('src/utils/playheadPosition.ts', 'playheadPosition', {
    HTMLMediaElement: { HAVE_CURRENT_DATA: 2 },
  });
  assert.equal(playheadPosition({ currentTime: 0, readyState: 0 }, 40), 40, 'média vide : pas de retour à 0 pour le salon');
  assert.equal(playheadPosition({ currentTime: 40.1, readyState: 1 }, 40), 40.1);
  assert.equal(playheadPosition({ currentTime: 0, readyState: 4 }, 40), 0, 'vrai retour au début');
  assert.equal(playheadPosition({ currentTime: 0, readyState: 0 }, null), 0);
});

test('quitter la source arrête la surveillance d’un blocage en cours', () => {
  const fixture = playerFixture();
  fixture.video.paused = false;
  fixture.fail(stalled());
  assert.equal(fixture.intervals.size, 1);
  fixture.cleanup();
  assert.equal(fixture.intervals.size, 0);
});

test('un morceau illisible en plein film ne renvoie pas au début pendant un rattachement', () => {
  const fixture = playerFixture({ setTimeout: callback => callback() });
  try {
    fixture.video.currentTime = 0; // média en cours de rattachement
    fixture.fail({
      type: ErrorTypes.MEDIA_ERROR, details: ErrorDetails.FRAG_PARSING_ERROR, fatal: false,
      frag: { type: 'main', sn: 612, start: 6134.6, duration: 11.7 },
    });
    assert.deepEqual(fixture.hls.startPositions, [6132.6]);
  } finally { fixture.cleanup(); }
});

test('un morceau illisible trois fois de suite est sauté depuis sa position, pas depuis 0', () => {
  const fixture = playerFixture({ setTimeout: callback => callback() });
  try {
    Object.assign(fixture.video, { currentTime: 0, duration: 7200, buffered: { length: 0 } }); // média en cours de rattachement
    for (let i = 0; i < 3; i++) {
      fixture.fail({
        type: ErrorTypes.MEDIA_ERROR, details: ErrorDetails.FRAG_PARSING_ERROR, fatal: false,
        frag: { type: 'main', sn: 613, start: 6134.5, duration: 11.5 },
      });
    }
    assert.equal(fixture.video.currentTime, 6146);
  } finally { fixture.cleanup(); }
});

test('un morceau illisible est sauté quand il ne reste rien à lire avant lui, pas avant', () => {
  for (const [currentTime, attendu] of [[6131.88, 6136], [6120, 6120]]) {
    const fixture = playerFixture({ setTimeout: callback => callback() });
    try {
      Object.assign(fixture.video, { currentTime, duration: 7200, buffered: { length: 1, start: () => 6100, end: () => 6132 } });
      for (let i = 0; i < 3; i++) {
        fixture.fail({
          type: ErrorTypes.MEDIA_ERROR, details: ErrorDetails.FRAG_PARSING_ERROR, fatal: false,
          frag: { type: 'main', sn: 1533, start: 6132, duration: 4 },
        });
      }
      assert.equal(fixture.video.currentTime, attendu);
    } finally { fixture.cleanup(); }
  }
});

test('une source illisible jusqu’au bout change de serveur au lieu de faire défiler le film', () => {
  const fixture = playerFixture({ setTimeout: callback => callback() });
  try {
    Object.assign(fixture.video, { currentTime: 6132, duration: 7200, buffered: { length: 0 } });
    for (let i = 0; i < 33; i++) {
      const sn = 1533 + Math.floor(i / 3);
      fixture.fail({
        type: ErrorTypes.MEDIA_ERROR, details: ErrorDetails.FRAG_PARSING_ERROR, fatal: false,
        frag: { type: 'main', sn, start: sn * 4, duration: 4 },
      });
    }
    assert.equal(fixture.video.currentTime, 6172, 'dix sauts au plus');
    assert.equal(fixture.changes.length, 1);
  } finally { fixture.cleanup(); }
});

test('plus aucune source : le menu des sources s’ouvre quand la page ne gère pas l’erreur', () => {
  const opened = [];
  const run = onError => sourceFunction('src/components/HLSPlayer.tsx', 'handleHlsError', {
    fallbackSources: [], nextFallbackSource: () => null, resolvedAutoFallbackGuard: {},
    onError, openSourcesMenu: () => opened.push('menu'),
  })();
  assert.equal(run(undefined), false);
  assert.equal(run(() => opened.push('page')), false);
  assert.deepEqual(opened, ['menu', 'page']);
});
