/**
 * Tests isolés du budget mémoire HLS (`src/utils/hlsBufferBudget.ts`).
 *
 * Modes de défaillance identifiés qui échappent aux E2E navigateur (faute de
 * vrai iPhone/TV/Android faible RAM, de flux 4K 75 Mbit/s VBR et de quotas MSE
 * déclenchables de façon déterministe en CI) :
 * 1. Montée de qualité ABR/manuelle (1080p -> 4K) : `LEVEL_SWITCHING` arrive
 *    avant le téléchargement, `LEVEL_SWITCHED` seulement quand la lecture entre
 *    dans le fragment 4K — un filtre qui attend `LEVEL_SWITCHED` charge 30 à
 *    90 s de 4K avec le budget 1080p.
 * 2. Flux sans `BANDWIDTH` fiable ou pic VBR 4K : `FRAG_LOADED` doit mesurer le
 *    débit réel et les octets résidents en `SourceBuffer` pour serrer avant le
 *    refus navigateur.
 * 3. Saut en arrière sur 4K : sans `frontBufferFlushThreshold` ni nettoyage des
 *    plages disjointes au `seeked`, l'ancien tampon avant (50-180 Mo) reste
 *    orphelin et provoque un faux `BUFFER_FULL_ERROR`.
 * 4. Plancher figé à 6 s lors d'un `shrink()` sur 4K : réduire `scale` ne
 *    libérait 0 octet tout en dégradant `localStorage` pour 3 jours, et le
 *    plafond abaissé par HLS.js était écrasé par le `apply()` suivant.
 * 5. Retard de purge arrière de HLS.js (`Math.floor(t/target)*target - target`)
 *    et absence de purge immédiate sur `BUFFER_FULL_ERROR` / onglet mobile en
 *    arrière-plan : 1 à 2 segments 4K périmés restent derrière la tête de
 *    lecture. La purge ciblée `video` doit aussi respecter `bufferedToEnd`.
 * 6. Effacement Safari : `bufferedchange` sur `ManagedSourceBuffer` (sans faux
 *    positif sur nos propres `BUFFER_FLUSHING`) et effacement total autour de
 *    `currentTime` (`bufferedEndAt === -1`) ignoré par la sonde 1 s.
 * 7. Détection TV alignée sur `tvPlatform.ts` (`isTv`, GoogleTV, VIDAA, etc.)
 *    et distinction iPhone / iPad, plus nettoyage automatique sur `DESTROYING`.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import {
  EMERGENCY_MIN_AHEAD_SECONDS,
  MIN_AHEAD_SECONDS,
  SCALE_STORAGE_KEY,
  attachBufferBudget,
  bufferedEndAt,
  detectBufferBudget,
  hlsBufferConfig,
  levelBitrate,
  planBuffer,
  readLearnedScale,
  rememberLearnedScale,
  scaleBudget,
  updateMeasuredBitrate,
  type BufferBudget,
} from '../src/utils/hlsBufferBudget.ts';

const MiB = 1024 * 1024;

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0 Mobile/15E148 Safari/604.1';
const IPAD = 'Mozilla/5.0 (iPad; CPU OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';
const ANDROID = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36';
const CHROME_PC = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
const FIREFOX_PC = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0';
const SAFARI_MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15';
const TIZEN = 'Mozilla/5.0 (SMART-TV; LINUX; Tizen 7.0) AppleWebKit/537.36 (KHTML, like Gecko) 94.0 TV Safari/537.36';
const GOOGLE_TV = 'Mozilla/5.0 (Linux; Android 12; Chromecast GoogleTV) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36';
const VIDAA_TV = 'Mozilla/5.0 (X11; Linux armv7l) AppleWebKit/537.36 (KHTML, like Gecko) VIDAA/6.0 Safari/537.36';

/** Octets gardés au pire : cible devant, un segment en cours d'ajout, et derrière au moins un segment plus le segment entamé. */
const worstCaseBytes = (plan: { aheadSeconds: number; behindSeconds: number }, bitrate: number, segment: number) =>
  ((plan.aheadSeconds + segment + Math.max(plan.behindSeconds, segment) + segment) * bitrate) / 8;

test('iPhone et iPad sont distingués, y compris Chrome iOS et iPad en mode ordinateur', () => {
  const iphone = detectBufferBudget({ userAgent: IPHONE });
  assert.equal(iphone.kind, 'iphone');
  assert.equal(iphone.videoBytes, 80 * MiB);

  const ipad = detectBufferBudget({ userAgent: IPAD });
  assert.equal(ipad.kind, 'ipad');
  assert.equal(ipad.videoBytes, 120 * MiB);

  const ipadDesktopMode = detectBufferBudget({ userAgent: SAFARI_MAC, platform: 'MacIntel', maxTouchPoints: 5 });
  assert.equal(ipadDesktopMode.kind, 'ipad');
  assert.equal(ipadDesktopMode.videoBytes, 120 * MiB);
});

test('les paliers Android suivent ceux de Chromium', () => {
  assert.equal(detectBufferBudget({ userAgent: ANDROID, deviceMemory: 0.5 }).videoBytes, 15 * MiB);
  assert.equal(detectBufferBudget({ userAgent: ANDROID, deviceMemory: 1 }).videoBytes, 30 * MiB);
  assert.equal(detectBufferBudget({ userAgent: ANDROID, deviceMemory: 2 }).videoBytes, 80 * MiB);
  assert.equal(detectBufferBudget({ userAgent: ANDROID, deviceMemory: 8 }).videoBytes, 150 * MiB);
  // Firefox Android n'annonce pas sa mémoire.
  assert.equal(detectBufferBudget({ userAgent: ANDROID }).videoBytes, 80 * MiB);
});

test('PC, Mac et téléviseurs (y compris marqueur tvPlatform et GoogleTV/VIDAA)', () => {
  assert.equal(detectBufferBudget({ userAgent: CHROME_PC, deviceMemory: 8 }).videoBytes, 150 * MiB);
  assert.equal(detectBufferBudget({ userAgent: FIREFOX_PC }).videoBytes, 150 * MiB);
  assert.equal(detectBufferBudget({ userAgent: SAFARI_MAC, platform: 'MacIntel', maxTouchPoints: 0 }).kind, 'safari-desktop');
  assert.equal(detectBufferBudget({ userAgent: TIZEN }).kind, 'tv');
  assert.equal(detectBufferBudget({ userAgent: GOOGLE_TV }).kind, 'tv');
  assert.equal(detectBufferBudget({ userAgent: VIDAA_TV }).kind, 'tv');
  // Marqueur explicite de `tvPlatform.ts` (?platform=tv) même avec un UA générique.
  assert.equal(detectBufferBudget({ userAgent: CHROME_PC, isTv: true }).kind, 'tv');
  assert.equal(detectBufferBudget({ userAgent: CHROME_PC, isTv: true }).videoBytes, 60 * MiB);
});

test('une 4K Vodix sur iPhone garde le minimum devant et rien de plus derrière, et descend encore après shrink', () => {
  const iphone = detectBufferBudget({ userAgent: IPHONE });
  const plan = planBuffer(iphone, { bitrate: 75e6, segmentSeconds: 6 });
  assert.deepEqual(plan, { aheadSeconds: MIN_AHEAD_SECONDS, behindSeconds: 0 });
  // Après refus/effacement navigateur (scale < 1), le plancher s'abaisse vraiment.
  const shrunk = planBuffer(scaleBudget(iphone, 0.7), { bitrate: 75e6, segmentSeconds: 6, scale: 0.7 });
  assert.ok(shrunk.aheadSeconds < plan.aheadSeconds && shrunk.aheadSeconds >= EMERGENCY_MIN_AHEAD_SECONDS);
  const minShrunk = planBuffer(scaleBudget(iphone, 0.3), { bitrate: 75e6, segmentSeconds: 6, scale: 0.3 });
  assert.equal(minShrunk.aheadSeconds, EMERGENCY_MIN_AHEAD_SECONDS);
});

test('les petits segments (2-4 s) ne forcent pas 6 s devant quand le budget est serré', () => {
  const iphone = detectBufferBudget({ userAgent: IPHONE });
  const plan4s = planBuffer(iphone, { bitrate: 75e6, segmentSeconds: 4 });
  assert.equal(plan4s.aheadSeconds, 4);
  assert.equal(plan4s.behindSeconds, 0);
});

test('un 1080p léger profite du plafond devant et reverse le surplus au tampon arrière', () => {
  const pc = detectBufferBudget({ userAgent: CHROME_PC, deviceMemory: 8 });
  assert.deepEqual(planBuffer(pc, { bitrate: 5e6, segmentSeconds: 6 }), { aheadSeconds: 90, behindSeconds: 60 });
  const iphone = detectBufferBudget({ userAgent: IPHONE });
  assert.deepEqual(planBuffer(iphone, { bitrate: 3e6, segmentSeconds: 10 }), { aheadSeconds: 30, behindSeconds: 15 });
});

test('hlsBufferConfig règle aussi frontBufferFlushThreshold', () => {
  const cfg = hlsBufferConfig({ aheadSeconds: 12, behindSeconds: 3 });
  assert.equal(cfg.maxBufferLength, 12);
  assert.equal(cfg.maxMaxBufferLength, 12);
  assert.equal(cfg.maxBufferSize, 0);
  assert.equal(cfg.backBufferLength, 3);
  assert.equal(cfg.frontBufferFlushThreshold, 12);
});

test('quand le minimum devant n’est pas atteint, tout le tampon tient dans l’enveloppe', () => {
  const budgets: BufferBudget[] = [
    detectBufferBudget({ userAgent: IPHONE }),
    detectBufferBudget({ userAgent: IPAD }),
    detectBufferBudget({ userAgent: ANDROID, deviceMemory: 1 }),
    detectBufferBudget({ userAgent: ANDROID }),
    detectBufferBudget({ userAgent: CHROME_PC }),
    detectBufferBudget({ userAgent: SAFARI_MAC }),
    detectBufferBudget({ userAgent: TIZEN }),
  ];
  for (const budget of budgets) {
    for (const bitrate of [1e6, 3e6, 8e6, 15e6, 25e6, 40e6, 60e6, 80e6]) {
      for (const segment of [2, 4, 6, 10]) {
        const plan = planBuffer(budget, { bitrate, segmentSeconds: segment });
        const floor = Math.min(MIN_AHEAD_SECONDS, Math.max(4, segment));
        assert.ok(plan.aheadSeconds >= floor && plan.aheadSeconds <= budget.maxAheadSeconds);
        assert.ok(plan.behindSeconds >= 0 && plan.behindSeconds <= budget.maxBehindSeconds);
        if (plan.aheadSeconds > floor) {
          const used = worstCaseBytes(plan, bitrate, segment);
          assert.ok(used <= budget.videoBytes * 0.86, `${budget.kind} ${bitrate} ${segment} : ${used} > ${budget.videoBytes}`);
        }
      }
    }
  }
});

test('débit retenu : la moyenne, ou les trois quarts de la pointe', () => {
  assert.equal(levelBitrate({ averageBitrate: 60e6, maxBitrate: 100e6 }), 75e6);
  assert.equal(levelBitrate({ averageBitrate: 8e6, maxBitrate: 9e6 }), 8e6);
  assert.equal(levelBitrate({ bitrate: 4e6 }), 4e6);
  assert.equal(levelBitrate({}), undefined);
  assert.equal(levelBitrate(undefined), undefined);
});

test('la mesure EWMA monte vite sur un pic VBR et redescend doucement', () => {
  const initial = updateMeasuredBitrate(undefined, 40e6);
  assert.equal(initial, 40e6);
  const spiked = updateMeasuredBitrate(initial, 100e6);
  assert.ok(spiked >= 65e6, `attaque rapide attendue, reçu ${spiked}`);
  const cooled = updateMeasuredBitrate(spiked, 20e6);
  assert.ok(cooled > 55e6 && cooled < spiked, `descente lente attendue, reçu ${cooled}`);
});

const memoryStorage = () => {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); },
  };
};

test('la réduction apprise est relue, bornée, puis oubliée après trois jours', () => {
  const storage = memoryStorage();
  assert.equal(readLearnedScale(storage, 0), 1);
  rememberLearnedScale(0.49, storage, 1000);
  assert.equal(readLearnedScale(storage, 2000), 0.49);
  assert.equal(readLearnedScale(storage, 1000 + 4 * 24 * 3600 * 1000), 1);
  storage.setItem(SCALE_STORAGE_KEY, '{"scale":0.01,"at":0}');
  assert.equal(readLearnedScale(storage, 0), 0.3);
  storage.setItem(SCALE_STORAGE_KEY, 'pas du json');
  assert.equal(readLearnedScale(storage, 0), 1);
  assert.equal(readLearnedScale(null, 0), 1);
});

test('une enveloppe réduite ne descend pas sous 15 Mio', () => {
  const lowEnd = detectBufferBudget({ userAgent: ANDROID, deviceMemory: 0.5 });
  assert.equal(scaleBudget(lowEnd, 0.3).videoBytes, 15 * MiB);
  assert.equal(scaleBudget(detectBufferBudget({ userAgent: IPHONE }), 0.5).videoBytes, 40 * MiB);
});

const ranges = (...list: Array<[number, number]>) => ({
  length: list.length,
  start: (i: number) => list[i][0],
  end: (i: number) => list[i][1],
}) as TimeRanges;

test('fin de la plage tamponnée qui contient la lecture', () => {
  assert.equal(bufferedEndAt(ranges([0, 10], [20, 40]), 25), 40);
  assert.equal(bufferedEndAt(ranges([0, 10], [20, 40]), 15), -1);
  assert.equal(bufferedEndAt(ranges(), 0), -1);
});

const EVENTS = {
  LEVEL_LOADED: 'hlsLevelLoaded',
  LEVEL_SWITCHING: 'hlsLevelSwitching',
  LEVEL_SWITCHED: 'hlsLevelSwitched',
  AUDIO_TRACK_SWITCHING: 'hlsAudioTrackSwitching',
  MEDIA_ATTACHING: 'hlsMediaAttaching',
  BUFFER_CREATED: 'hlsBufferCreated',
  BUFFER_RESET: 'hlsBufferReset',
  BUFFER_APPENDED: 'hlsBufferAppended',
  BUFFER_FLUSHING: 'hlsBufferFlushing',
  FRAG_LOADED: 'hlsFragLoaded',
  FRAG_CHANGED: 'hlsFragChanged',
  DESTROYING: 'hlsDestroying',
  ERROR: 'hlsError',
};
const HLS_STATICS = { Events: EVENTS, ErrorDetails: { BUFFER_FULL_ERROR: 'bufferFullError' } };

const fakeHls = (levels: Array<Record<string, unknown>>) => {
  const listeners = new Map<string, Set<(event: string, data: unknown) => void>>();
  const triggered: Array<{ event: string; data: unknown }> = [];
  return {
    config: {
      maxBufferLength: 30,
      maxMaxBufferLength: 600,
      maxBufferSize: 60_000_000,
      backBufferLength: 90,
      frontBufferFlushThreshold: Number.POSITIVE_INFINITY,
    },
    levels,
    bufferedToEnd: false,
    triggered,
    on(event: string, listener: (event: string, data: unknown) => void) {
      if (!listeners.has(event)) listeners.set(event, new Set());
      listeners.get(event)!.add(listener);
    },
    off(event: string, listener: (event: string, data: unknown) => void) {
      listeners.get(event)?.delete(listener);
    },
    trigger(event: string, data: unknown) {
      triggered.push({ event, data });
      listeners.get(event)?.forEach((listener) => listener(event, data));
    },
    emit(event: string, data: unknown) {
      listeners.get(event)?.forEach((listener) => listener(event, data));
    },
    count: () => [...listeners.values()].reduce((sum, set) => sum + set.size, 0),
  };
};

const fakeVideo = () => {
  const handlers = new Map<string, Set<() => void>>();
  return {
    currentTime: 50,
    seeking: false,
    paused: false,
    buffered: ranges([40, 100]),
    addEventListener(name: string, handler: () => void) {
      if (!handlers.has(name)) handlers.set(name, new Set());
      handlers.get(name)!.add(handler);
    },
    removeEventListener(name: string, handler: () => void) {
      handlers.get(name)?.delete(handler);
    },
    fire(name: string) {
      handlers.get(name)?.forEach((fn) => fn());
    },
  };
};

const fakeSourceBuffer = () => {
  const handlers = new Map<string, Set<(event: unknown) => void>>();
  return {
    buffered: ranges([40, 100]),
    addEventListener(name: string, handler: (event: unknown) => void) {
      if (!handlers.has(name)) handlers.set(name, new Set());
      handlers.get(name)!.add(handler);
    },
    removeEventListener(name: string, handler: (event: unknown) => void) {
      handlers.get(name)?.delete(handler);
    },
    fire(name: string, event: unknown) {
      handlers.get(name)?.forEach((fn) => fn(event));
    },
    listenerCount: () => [...handlers.values()].reduce((sum, set) => sum + set.size, 0),
  };
};

const withStorage = (t: { after: (fn: () => void) => void }) => {
  const storage = memoryStorage();
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { value: storage, configurable: true, writable: true });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'localStorage', previous);
    else delete (globalThis as { localStorage?: unknown }).localStorage;
  });
  return storage;
};

const withNavigator = (t: { after: (fn: () => void) => void }, nav: Record<string, unknown>) => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', { value: nav, configurable: true, writable: true });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'navigator', previous);
    else delete (globalThis as { navigator?: unknown }).navigator;
  });
};

test('le débit du niveau chargé règle HLS.js, un refus réduit le tampon et purge aussitôt l’arrière', (t) => {
  const storage = withStorage(t);
  t.mock.method(console, 'info', () => {});
  t.mock.method(console, 'warn', () => {});
  const hls = fakeHls([{ averageBitrate: 8e6, maxBitrate: 10e6 }]);
  const video = fakeVideo();
  video.currentTime = 60;
  video.buffered = ranges([0, 90]);
  const videoSb = fakeSourceBuffer();
  videoSb.buffered = video.buffered;
  const stop = attachBufferBudget(hls as never, HLS_STATICS as never, video as never);
  t.after(stop);

  hls.emit(EVENTS.BUFFER_CREATED, { tracks: { video: { buffer: videoSb }, audio: { buffer: fakeSourceBuffer() } } });
  hls.emit(EVENTS.LEVEL_LOADED, { level: 0, details: { targetduration: 6, averagetargetduration: 6 } });
  assert.equal(hls.config.maxBufferSize, 0);
  assert.equal(hls.config.maxBufferLength, hls.config.maxMaxBufferLength);
  assert.equal(hls.config.frontBufferFlushThreshold, hls.config.maxBufferLength);
  const before = hls.config.maxBufferLength;
  assert.ok(before > MIN_AHEAD_SECONDS);

  // Simule HLS.js qui abaisse lui-même maxMaxBufferLength juste avant notre écouteur.
  hls.config.maxMaxBufferLength = 14;
  hls.emit(EVENTS.ERROR, { details: 'bufferFullError' });
  assert.ok(hls.config.maxBufferLength < before);
  assert.ok(hls.config.maxMaxBufferLength <= 14, 'le plafond réduit par HLS.js est préservé');
  assert.equal(readLearnedScale(storage), 0.7);
  // Une purge arrière immédiate est déclenchée sur la piste vidéo uniquement.
  const flushes = hls.triggered.filter((entry) => entry.event === EVENTS.BUFFER_FLUSHING);
  assert.ok(flushes.length >= 1, 'BUFFER_FLUSHING attendu sur BUFFER_FULL_ERROR');
  assert.equal((flushes[0]!.data as { type: string }).type, 'video');

  // Un apply() ultérieur ne remonte pas le plafond abaissé par HLS.js.
  hls.emit(EVENTS.LEVEL_LOADED, { level: 0, details: { targetduration: 6, averagetargetduration: 6 } });
  assert.ok(hls.config.maxMaxBufferLength <= 14);

  // Les refus suivants de la même vague ne réduisent pas encore.
  hls.emit(EVENTS.ERROR, { details: 'bufferFullError' });
  assert.equal(readLearnedScale(storage), 0.7);

  stop();
  assert.equal(hls.count(), 0);
});

test('passage 1080p -> 4K serre dès LEVEL_SWITCHING avant de charger la 4K, et 4K -> 1080p attend LEVEL_SWITCHED', (t) => {
  withStorage(t);
  t.mock.method(console, 'info', () => {});
  const levels = [
    { averageBitrate: 4e6, details: { targetduration: 6, averagetargetduration: 6 } },
    { averageBitrate: 70e6, details: { targetduration: 6, averagetargetduration: 6 } },
  ];
  const hls = fakeHls(levels);
  const video = fakeVideo();
  const stop = attachBufferBudget(hls as never, HLS_STATICS as never, video as never);
  t.after(stop);

  hls.emit(EVENTS.LEVEL_LOADED, { level: 0, details: levels[0]!.details });
  const len1080 = hls.config.maxBufferLength;
  assert.ok(len1080 >= 60, `1080p attendu >= 60 s, reçu ${len1080}`);

  // ABR décide de passer en 4K : LEVEL_SWITCHING + LEVEL_LOADED(1) arrivent avant LEVEL_SWITCHED.
  hls.emit(EVENTS.LEVEL_SWITCHING, { level: 1 });
  hls.emit(EVENTS.LEVEL_LOADED, { level: 1, details: levels[1]!.details });
  assert.equal(hls.config.maxBufferLength, MIN_AHEAD_SECONDS, 'le tampon doit serrer dès LEVEL_SWITCHING vers 4K');

  // La tête de lecture entre dans la 4K.
  hls.emit(EVENTS.LEVEL_SWITCHED, { level: 1 });
  assert.equal(hls.config.maxBufferLength, MIN_AHEAD_SECONDS);

  // Descente 4K -> 1080p : tant que la lecture est encore dans la 4K, on ne relâche pas le tampon.
  hls.emit(EVENTS.LEVEL_SWITCHING, { level: 0 });
  assert.equal(hls.config.maxBufferLength, MIN_AHEAD_SECONDS);
  hls.emit(EVENTS.LEVEL_SWITCHED, { level: 0 });
  assert.equal(hls.config.maxBufferLength, len1080);

  stop();
});

test('playlist sans BANDWIDTH ni moyenne : FRAG_LOADED détecte la 4K dès le premier segment et réagit aux pics VBR', (t) => {
  withStorage(t);
  t.mock.method(console, 'info', () => {});
  const hls = fakeHls([{ bitrate: 0 }]);
  const video = fakeVideo();
  const stop = attachBufferBudget(hls as never, HLS_STATICS as never, video as never);
  t.after(stop);

  hls.emit(EVENTS.LEVEL_LOADED, { level: 0, details: { targetduration: 6, averagetargetduration: 6 } });
  const initialLen = hls.config.maxBufferLength;
  assert.ok(initialLen > 20, 'sans débit connu, le départ suppose 10 Mbit/s');

  // Segment 0 de 6 s pesant 56 Mo (~74.7 Mbit/s) — forme réelle hls.js (`frag.stats.loaded`).
  hls.emit(EVENTS.FRAG_LOADED, {
    frag: { type: 'main', sn: 0, level: 0, start: 0, duration: 6, stats: { loaded: 56_000_000 } },
    part: null,
  });
  assert.equal(hls.config.maxBufferLength, MIN_AHEAD_SECONDS);
  assert.equal(hls.config.backBufferLength, 0);

  stop();
});

test('sur 4K déjà au plancher 6 s sur iPhone, BUFFER_FULL_ERROR descend réellement sous 6 s', (t) => {
  const storage = withStorage(t);
  withNavigator(t, { userAgent: IPHONE, platform: 'iPhone', maxTouchPoints: 5 });
  t.mock.timers.enable({ apis: ['setInterval', 'Date'], now: 1_000_000 });
  t.mock.method(console, 'info', () => {});
  t.mock.method(console, 'warn', () => {});

  const hls = fakeHls([{ averageBitrate: 75e6 }]);
  const video = fakeVideo();
  const stop = attachBufferBudget(hls as never, HLS_STATICS as never, video as never);
  t.after(stop);

  hls.emit(EVENTS.LEVEL_LOADED, { level: 0, details: { targetduration: 6, averagetargetduration: 6 } });
  assert.equal(hls.config.maxBufferLength, 6);

  hls.emit(EVENTS.ERROR, { details: 'bufferFullError' });
  assert.ok(hls.config.maxBufferLength < 6, `devait descendre sous 6 s, reçu ${hls.config.maxBufferLength}`);
  assert.equal(readLearnedScale(storage), 0.7);

  // Vague suivante : descend encore jusqu'au plancher d'urgence.
  t.mock.timers.tick(10_000);
  hls.emit(EVENTS.ERROR, { details: 'bufferFullError' });
  assert.ok(hls.config.maxBufferLength < 4, `devait continuer à baisser, reçu ${hls.config.maxBufferLength}`);

  stop();
});

test('FRAG_CHANGED en 4K purge le tampon vidéo périmé sans retard Math.floor, serre à +1.5 s et respecte bufferedToEnd', (t) => {
  withStorage(t);
  withNavigator(t, { userAgent: IPHONE, platform: 'iPhone', maxTouchPoints: 5 });
  t.mock.timers.enable({ apis: ['setInterval', 'Date'], now: 1_000_000 });
  t.mock.method(console, 'info', () => {});
  const hls = fakeHls([{ averageBitrate: 75e6 }]);
  const video = fakeVideo();
  const sb = fakeSourceBuffer();
  video.buffered = ranges([0, 24]);
  sb.buffered = ranges([0, 24]);
  const stop = attachBufferBudget(hls as never, HLS_STATICS as never, video as never);
  t.after(stop);

  hls.emit(EVENTS.BUFFER_CREATED, { tracks: { video: { buffer: sb }, audio: { buffer: fakeSourceBuffer() } } });
  hls.emit(EVENTS.LEVEL_LOADED, { level: 0, details: { targetduration: 6, averagetargetduration: 6 } });

  video.currentTime = 6.2;
  hls.emit(EVENTS.FRAG_CHANGED, { frag: { type: 'main', sn: 1, start: 6, duration: 6 } });
  video.currentTime = 12.2;
  hls.emit(EVENTS.FRAG_CHANGED, { frag: { type: 'main', sn: 2, start: 12, duration: 6 } });

  const backFlushes = hls.triggered.filter((entry) => entry.event === EVENTS.BUFFER_FLUSHING);
  assert.equal(backFlushes.length, 1, 'une purge arrière vidéo doit être déclenchée à FRAG_CHANGED');
  const first = backFlushes[0]!.data as { startOffset: number; endOffset: number; type: string };
  assert.equal(first.type, 'video');
  assert.equal(first.startOffset, 0);
  assert.ok(first.endOffset >= 5.5 && first.endOffset <= 6.1, `fin de purge inattendue : ${first.endOffset}`);

  // Une fois 1,5 s dans le segment courant sur iPhone 4K, le segment précédent [6, 12] est purgé aussi (vidéo seule).
  video.currentTime = 13.8;
  video.buffered = ranges([6, 24]);
  sb.buffered = ranges([6, 24]);
  t.mock.timers.tick(1000);
  const tightFlushes = hls.triggered.filter((entry) => entry.event === EVENTS.BUFFER_FLUSHING);
  assert.equal(tightFlushes.length, 2);
  const second = tightFlushes[1]!.data as { startOffset: number; endOffset: number; type: string };
  assert.equal(second.type, 'video');
  assert.ok(second.endOffset >= 11.5 && second.endOffset <= 11.8, `purge serrée attendue ~11.75 s, reçu ${second.endOffset}`);

  // Aucune purge en double au tick suivant tant que la suppression n'a pas fini.
  t.mock.timers.tick(1000);
  assert.equal(hls.triggered.filter((entry) => entry.event === EVENTS.BUFFER_FLUSHING).length, 2);

  // Une fois bufferedToEnd vrai (fin de film), aucune purge n'est envoyée.
  const countBeforeEnd = hls.triggered.length;
  hls.bufferedToEnd = true;
  video.currentTime = 18.2;
  hls.emit(EVENTS.FRAG_CHANGED, { frag: { type: 'main', sn: 3, start: 18, duration: 6 } });
  assert.equal(hls.triggered.length, countBeforeEnd);

  stop();
  assert.equal(sb.listenerCount(), 0);
});

test('ManagedSourceBuffer bufferedchange détecte aussitôt un effacement Safari mais ignore nos propres purges', (t) => {
  const storage = withStorage(t);
  t.mock.timers.enable({ apis: ['setInterval', 'Date'], now: 1_000_000 });
  t.mock.method(console, 'info', () => {});
  t.mock.method(console, 'warn', () => {});

  const hls = fakeHls([{ averageBitrate: 12e6 }]);
  const video = fakeVideo();
  video.currentTime = 50;
  video.buffered = ranges([30, 90]);
  const sb = fakeSourceBuffer();
  const stop = attachBufferBudget(hls as never, HLS_STATICS as never, video as never);
  t.after(stop);

  hls.emit(EVENTS.BUFFER_CREATED, { tracks: { video: { buffer: sb } } });
  hls.emit(EVENTS.LEVEL_LOADED, { level: 0, details: { targetduration: 6, averagetargetduration: 6 } });

  // Notre propre purge arrière ne doit pas passer pour un effacement Safari.
  hls.emit(EVENTS.BUFFER_FLUSHING, { startOffset: 0, endOffset: 30, type: 'video' });
  sb.fire('bufferedchange', { removedRanges: ranges([0, 30]) });
  assert.equal(readLearnedScale(storage), 1);

  // Effacement spontané par Safari devant la lecture : réaction immédiate sans attendre la sonde 1 s.
  sb.fire('bufferedchange', { removedRanges: ranges([55, 90]) });
  assert.equal(readLearnedScale(storage), 0.7);

  stop();
  assert.equal(sb.listenerCount(), 0);
});

test('de la vidéo effacée devant ou autour de la lecture réduit le tampon, pas un saut', (t) => {
  const storage = withStorage(t);
  t.mock.timers.enable({ apis: ['setInterval', 'Date'], now: 1_000_000 });
  t.mock.method(console, 'info', () => {});
  t.mock.method(console, 'warn', () => {});
  const hls = fakeHls([{ averageBitrate: 8e6 }]);
  const video = fakeVideo();
  const stop = attachBufferBudget(hls as never, HLS_STATICS as never, video as never);
  t.after(stop);

  t.mock.timers.tick(1000);
  // Saut de l'utilisateur : la fin du tampon change sans que ce soit un effacement.
  video.fire('seeking');
  video.buffered = ranges([40, 60]);
  t.mock.timers.tick(1000);
  video.fire('seeked');
  t.mock.timers.tick(1000);
  assert.equal(readLearnedScale(storage), 1);

  // Effacement partiel devant la lecture.
  t.mock.timers.tick(10_000);
  video.buffered = ranges([40, 100]);
  t.mock.timers.tick(1000);
  video.buffered = ranges([40, 70]);
  t.mock.timers.tick(1000);
  assert.equal(readLearnedScale(storage), 0.7);

  // Effacement total autour de currentTime (bufferedEndAt === -1) sans saut : détecté aussi.
  t.mock.timers.tick(10_000);
  video.currentTime = 50;
  video.buffered = ranges([40, 80]);
  t.mock.timers.tick(1000);
  video.currentTime = 51;
  video.buffered = ranges();
  t.mock.timers.tick(1000);
  assert.equal(readLearnedScale(storage), 0.49);

  stop();
});

test('un saut en arrière nettoie les plages 4K disjointes laissées loin devant', (t) => {
  withStorage(t);
  t.mock.method(console, 'info', () => {});
  const hls = fakeHls([{ averageBitrate: 70e6 }]);
  const video = fakeVideo();
  const sb = fakeSourceBuffer();
  const stop = attachBufferBudget(hls as never, HLS_STATICS as never, video as never);
  t.after(stop);

  hls.emit(EVENTS.BUFFER_CREATED, { tracks: { video: { buffer: sb }, audio: { buffer: fakeSourceBuffer() } } });
  hls.emit(EVENTS.LEVEL_LOADED, { level: 0, details: { targetduration: 6, averagetargetduration: 6 } });

  video.currentTime = 20;
  video.buffered = ranges([18, 28], [140, 170]);
  sb.buffered = video.buffered;
  video.fire('seeked');

  const frontFlush = hls.triggered.find(
    (entry) => entry.event === EVENTS.BUFFER_FLUSHING && (entry.data as { startOffset: number }).startOffset >= 140,
  );
  assert.ok(frontFlush, 'la plage orpheline [140, 170] devait être purgée au seeked');

  stop();
});

test('les octets réellement chargés bornent le tampon avant QuotaExceededError et DESTROYING nettoie tout', (t) => {
  withStorage(t);
  withNavigator(t, { userAgent: IPHONE, platform: 'iPhone', maxTouchPoints: 5 });
  t.mock.method(console, 'info', () => {});
  const hls = fakeHls([{ averageBitrate: 20e6 }]);
  const video = fakeVideo();
  const sb = fakeSourceBuffer();
  video.currentTime = 10;
  video.buffered = ranges([0, 30]);
  sb.buffered = ranges([0, 30]);
  const stop = attachBufferBudget(hls as never, HLS_STATICS as never, video as never);
  t.after(stop);

  hls.emit(EVENTS.BUFFER_CREATED, { tracks: { video: { buffer: sb }, audio: { buffer: fakeSourceBuffer() } } });
  hls.emit(EVENTS.LEVEL_LOADED, { level: 0, details: { targetduration: 6, averagetargetduration: 6 } });
  const beforeMax = hls.config.maxMaxBufferLength;

  // Pic VBR : 5 segments de 6 s qui pèsent chacun 18 Mo (90 Mo résidents > 85 % de 80 Mio).
  for (let i = 0; i < 5; i += 1) {
    hls.emit(EVENTS.FRAG_LOADED, {
      frag: { type: 'main', sn: i, level: 0, start: i * 6, duration: 6, stats: { loaded: 18_000_000 } },
      part: null,
    });
  }
  hls.emit(EVENTS.BUFFER_APPENDED, { type: 'video' });
  assert.ok(hls.config.maxMaxBufferLength < beforeMax, 'le dépassement en octets réels doit serrer maxMaxBufferLength');

  // DESTROYING nettoie les écouteurs même sans appeler stop().
  hls.emit(EVENTS.DESTROYING, undefined);
  assert.equal(hls.count(), 0);
  assert.equal(sb.listenerCount(), 0);
  // Appeler stop() ensuite reste sans effet (idempotent).
  stop();
});
