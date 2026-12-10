/**
 * Taille du tampon des lecteurs HLS, réglée selon l'appareil, le débit réel du
 * flux et les octets effectivement présents en mémoire, devant et derrière la
 * lecture.
 *
 * Un navigateur ne garde qu'une quantité limitée de vidéo par lecteur (code
 * source des moteurs, relu le 2026-12-08) :
 * - Chrome, Edge et WebView Android : 150 Mio ; 80, 30 puis 15 Mio sur les
 *   Android à peu de mémoire (media/base/demuxer_memory_limit.h) ;
 * - Firefox : 150 Mio (media.mediasource.eviction_threshold.video) ;
 * - Safari : environ 290 Mo, mais sur iPhone (et plus tard iPad) la mémoire de
 *   l'appareil cède avant. Safari efface alors lui-même de la vidéo par
 *   tranches de 30 s et notifie `bufferedchange` sur `ManagedSourceBuffer`.
 * Au-delà, le navigateur refuse l'ajout (QuotaExceededError) ou efface : HLS.js
 * retélécharge, la lecture se fige, saute ou passe au noir.
 *
 * HLS.js compte en secondes, or une seconde de 4K Vodix (vidéo copiée, 50 à
 * 80 Mbit/s, souvent fortement VBR) pèse trente fois une seconde de 1080p à
 * 2-3 Mbit/s. Une enveloppe en octets par appareil est convertie en secondes
 * d'après le débit du niveau (dès `LEVEL_SWITCHING` puis affiné au fil des
 * `FRAG_LOADED`), et complétée par :
 * - `frontBufferFlushThreshold` + nettoyage au `seeked` des plages disjointes ;
 * - purge arrière ciblée sur la piste `video` sans attendre le retard
 *   `Math.floor` de HLS.js ni toucher à l'audio ;
 * - suivi des octets résidents en `SourceBuffer` pour serrer avant le refus ;
 * - écoute native `bufferedchange` (Safari ManagedMediaSource) + sonde 1 s
 *   détectant aussi un effacement total autour de `currentTime`.
 */

import type HlsType from 'hls.js';
import type {
  BufferAppendedData,
  BufferCreatedData,
  BufferFlushingData,
  ErrorData,
  FragChangedData,
  FragLoadedData,
  LevelDetails,
  LevelLoadedData,
  LevelSwitchedData,
  LevelSwitchingData,
  SourceBufferName,
} from 'hls.js';
import { isTvPlatform } from './tvPlatform.ts';

const MiB = 1024 * 1024;

export type BufferDeviceKind = 'iphone' | 'ipad' | 'android' | 'tv' | 'safari-desktop' | 'desktop';

export type BufferBudget = {
  kind: BufferDeviceKind;
  /** Octets de vidéo gardés au plus, derrière et devant la lecture. */
  videoBytes: number;
  /** Secondes au plus devant la lecture. */
  maxAheadSeconds: number;
  /** Secondes au plus derrière la lecture. */
  maxBehindSeconds: number;
};

export type BufferEnvironment = {
  userAgent: string;
  platform?: string;
  maxTouchPoints?: number;
  /** `navigator.deviceMemory` : Go de mémoire vive arrondis (Chrome et Edge seulement). */
  deviceMemory?: number;
  /** Marqueur TV de `src/utils/tvPlatform.ts` (`?platform=tv` ou UA TV). */
  isTv?: boolean;
};

export type BufferPlan = {
  /** Secondes visées devant la lecture. */
  aheadSeconds: number;
  /** Secondes gardées derrière la lecture. */
  behindSeconds: number;
};

export type PlanStreamInfo = {
  bitrate?: number;
  /** Durée moyenne d'un segment (`averagetargetduration` ou `targetduration`). */
  segmentSeconds?: number;
  /** Facteur appris (entre `MIN_SCALE` et 1) : abaisse aussi le plancher d'urgence. */
  scale?: number;
};

/** Part de l'enveloppe remplie : le reste absorbe les pics de débit. */
const FILL_SHARE = 0.85;
/** Part de la place libre gardée derrière, pour revenir un peu en arrière sans recharger. */
const BEHIND_SHARE = 0.25;
/** Plancher normal devant la lecture (adapté vers le bas pour les segments courts <= 4 s). */
export const MIN_AHEAD_SECONDS = 6;
/** Plancher d'urgence après refus ou effacement réel du navigateur. */
export const EMERGENCY_MIN_AHEAD_SECONDS = 2.5;
/** Le débit de pointe compte pour 75 % : il ne dure que quelques scènes. */
const PEAK_WEIGHT = 0.75;
/** Débit et durée de segment supposés tant que le flux n'est pas connu. */
const ASSUMED_BITRATE = 10_000_000;
const ASSUMED_SEGMENT_SECONDS = 10;
/** Après un refus ou un effacement du navigateur, l'enveloppe rétrécit d'autant. */
export const SHRINK_FACTOR = 0.7;
export const MIN_SCALE = 0.3;
const MIN_VIDEO_BYTES = 15 * MiB;
/** Réduction apprise sur l'appareil, oubliée au bout de trois jours. */
export const SCALE_STORAGE_KEY = 'movix_hls_buffer_scale';
const SCALE_TTL_MS = 3 * 24 * 60 * 60 * 1000;
/** Fin du tampon reculée d'au moins autant, sans saut ni changement de piste : le navigateur a effacé. */
const EVICTION_MIN_SECONDS = 2;
/** Après un saut, un changement de qualité ou de piste, le tampon bouge normalement. */
const EVICTION_QUIET_MS = 8000;
/** Fenêtre de tolérance pendant laquelle nos propres `BUFFER_FLUSHING` expliquent un `bufferedchange`. */
const OWN_FLUSH_GRACE_MS = 4000;
/** EWMA asymétrique du débit mesuré sur les fragments : attaque rapide sur pic VBR, descente douce. */
const BITRATE_ATTACK_ALPHA = 0.5;
const BITRATE_DECAY_ALPHA = 0.15;
/** Écart minimal de débit mesuré avant de recalculer le plan. */
const BITRATE_REPLAN_RATIO = 0.15;
/** Marge minimale avant `currentTime` lors d'une purge arrière ciblée vidéo. */
const VIDEO_BACK_GUARD_SECONDS = 1.5;

const TV_PATTERN =
  /SMART-TV|Smart-TV|SmartTV|Tizen|Web0S|webOS|NetCast|NetTV|GoogleTV|AndroidTV|BRAVIA|HbbTV|VIDAA|AppleTV|Roku|FireTV|PhilipsTV|Hisense|Aquos|CrKey|AFT[A-Z]|PlayStation|Xbox/i;

/** Paliers de Chromium d'après la mémoire annoncée ; `unknown` sans `deviceMemory`. */
const chromiumVideoLimit = (deviceMemory: number | undefined, unknown: number): number => {
  if (deviceMemory === undefined || !(deviceMemory > 0)) return unknown;
  if (deviceMemory <= 0.5) return 15 * MiB;
  if (deviceMemory <= 1) return 30 * MiB;
  if (deviceMemory <= 2) return 80 * MiB;
  return 150 * MiB;
};

/** Enveloppe de l'appareil, avant toute réduction apprise. */
export function detectBufferBudget(env: BufferEnvironment): BufferBudget {
  const ua = env.userAgent || '';
  if (/iPhone|iPod/i.test(ua)) {
    // Sur iPhone, Jetsam tue ou Safari efface bien avant le plafond théorique de ~290 Mo.
    // 30 s devant : au-delà, ManagedMediaSource demande d'arrêter de charger.
    return { kind: 'iphone', videoBytes: 80 * MiB, maxAheadSeconds: 30, maxBehindSeconds: 15 };
  }
  const ipad = /iPad/i.test(ua) || (env.platform === 'MacIntel' && (env.maxTouchPoints ?? 0) > 1);
  if (ipad) {
    return { kind: 'ipad', videoBytes: 120 * MiB, maxAheadSeconds: 30, maxBehindSeconds: 20 };
  }
  if (env.isTv || TV_PATTERN.test(ua)) {
    return { kind: 'tv', videoBytes: 60 * MiB, maxAheadSeconds: 45, maxBehindSeconds: 15 };
  }
  if (/Android/i.test(ua)) {
    return { kind: 'android', videoBytes: chromiumVideoLimit(env.deviceMemory, 80 * MiB), maxAheadSeconds: 60, maxBehindSeconds: 30 };
  }
  if (/Macintosh/.test(ua) && /Safari\//.test(ua) && !/Chrome|Chromium|CriOS|Edg|Firefox|OPR/.test(ua)) {
    return { kind: 'safari-desktop', videoBytes: 230 * MiB, maxAheadSeconds: 90, maxBehindSeconds: 60 };
  }
  return { kind: 'desktop', videoBytes: chromiumVideoLimit(env.deviceMemory, 150 * MiB), maxAheadSeconds: 90, maxBehindSeconds: 60 };
}

/** Enveloppe réduite d'un facteur appris (entre `MIN_SCALE` et 1). */
export function scaleBudget(budget: BufferBudget, scale: number): BufferBudget {
  const safeScale = Number.isFinite(scale) ? Math.min(1, Math.max(MIN_SCALE, scale)) : 1;
  return { ...budget, videoBytes: Math.max(MIN_VIDEO_BYTES, Math.round(budget.videoBytes * safeScale)) };
}

const roundTenth = (value: number) => Math.round(value * 10) / 10;

/**
 * Secondes devant et derrière qui tiennent dans l'enveloppe pour ce débit.
 *
 * HLS.js charge un segment de plus que la cible devant la lecture, et garde
 * derrière au moins un segment entier, plus le morceau déjà lu du segment en
 * cours : deux segments de marge, plus un segment derrière au minimum.
 *
 * Quand `scale < 1` (le navigateur vient réellement de refuser ou d'effacer),
 * le plancher devant descend jusqu'à `EMERGENCY_MIN_AHEAD_SECONDS` afin que
 * la réduction libère effectivement de la mémoire même sur de la 4K lourde.
 */
export function planBuffer(budget: BufferBudget, stream: PlanStreamInfo = {}): BufferPlan {
  const bitrate = stream.bitrate && stream.bitrate > 0 ? stream.bitrate : ASSUMED_BITRATE;
  const segment = stream.segmentSeconds && stream.segmentSeconds > 0 ? stream.segmentSeconds : ASSUMED_SEGMENT_SECONDS;
  const safeScale = stream.scale !== undefined && Number.isFinite(stream.scale)
    ? Math.min(1, Math.max(MIN_SCALE, stream.scale))
    : 1;
  const normalFloor = Math.min(MIN_AHEAD_SECONDS, Math.max(4, segment));
  const minAhead = safeScale < 1
    ? Math.max(EMERGENCY_MIN_AHEAD_SECONDS, roundTenth(normalFloor * safeScale))
    : normalFloor;

  const fitSeconds = (budget.videoBytes * FILL_SHARE * 8) / bitrate;
  const free = Math.max(0, fitSeconds - 2 * segment);
  // Sous pression (même pas de quoi dépasser le plancher devant), ne rien réserver derrière.
  const rawBehind = free > minAhead + segment ? Math.min(budget.maxBehindSeconds, free * BEHIND_SHARE) : 0;
  const aheadBudget = free - Math.max(rawBehind, segment);
  const ahead = Math.min(budget.maxAheadSeconds, Math.max(minAhead, aheadBudget));
  // Si le plafond devant est atteint, reverser le surplus au tampon arrière.
  const behind = aheadBudget >= budget.maxAheadSeconds
    ? Math.min(budget.maxBehindSeconds, Math.max(rawBehind, free - ahead))
    : rawBehind;
  return { aheadSeconds: roundTenth(ahead), behindSeconds: roundTenth(behind) };
}

export type BufferHlsConfig = {
  maxBufferLength: number;
  maxMaxBufferLength: number;
  maxBufferSize: number;
  backBufferLength: number;
  frontBufferFlushThreshold: number;
};

/**
 * Réglages HLS.js d'un plan :
 * - `maxBufferSize` à 0 : HLS.js s'en sert seulement pour allonger le tampon
 *   des flux légers, ce que le plan fait déjà ;
 * - `frontBufferFlushThreshold` aligné sur `aheadSeconds` : évite qu'un saut en
 *   arrière laisse une ancienne plage 4K orpheline en mémoire.
 */
export function hlsBufferConfig(plan: BufferPlan): BufferHlsConfig {
  return {
    maxBufferLength: plan.aheadSeconds,
    maxMaxBufferLength: plan.aheadSeconds,
    maxBufferSize: 0,
    backBufferLength: plan.behindSeconds,
    frontBufferFlushThreshold: plan.aheadSeconds,
  };
}

/** Débit retenu pour un niveau : la moyenne, ou les trois quarts de la pointe si c'est plus. */
export function levelBitrate(level: { averageBitrate?: number; maxBitrate?: number; bitrate?: number } | undefined): number | undefined {
  if (!level) return undefined;
  const average = level.averageBitrate || level.bitrate || 0;
  const rate = Math.max(average, (level.maxBitrate || 0) * PEAK_WEIGHT);
  return rate > 0 ? rate : undefined;
}

/** Moyenne mobile asymétrique du débit réel mesuré sur les fragments vidéo. */
export function updateMeasuredBitrate(previous: number | undefined, sampleBps: number): number | undefined {
  if (!(sampleBps > 0) || !Number.isFinite(sampleBps)) return previous;
  if (!previous || !(previous > 0)) return sampleBps;
  const alpha = sampleBps > previous ? BITRATE_ATTACK_ALPHA : BITRATE_DECAY_ALPHA;
  return previous + alpha * (sampleBps - previous);
}

type ScaleStorage = Pick<Storage, 'getItem' | 'setItem'>;

const defaultStorage = (): ScaleStorage | null => {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
};

/** Réduction apprise sur cet appareil, 1 si aucune ou trop ancienne. */
export function readLearnedScale(storage: ScaleStorage | null = defaultStorage(), now = Date.now()): number {
  try {
    const saved = JSON.parse(storage?.getItem(SCALE_STORAGE_KEY) || 'null') as { scale?: unknown; at?: unknown } | null;
    if (!saved || typeof saved.scale !== 'number' || typeof saved.at !== 'number') return 1;
    if (now - saved.at > SCALE_TTL_MS || !Number.isFinite(saved.scale)) return 1;
    return Math.min(1, Math.max(MIN_SCALE, saved.scale));
  } catch {
    return 1;
  }
}

export function rememberLearnedScale(scale: number, storage: ScaleStorage | null = defaultStorage(), now = Date.now()): void {
  try {
    storage?.setItem(SCALE_STORAGE_KEY, JSON.stringify({ scale, at: now }));
  } catch {
    /* stockage plein ou bloqué : la réduction vaut pour cette lecture seulement */
  }
}

const navigatorEnvironment = (): BufferEnvironment => {
  if (typeof navigator === 'undefined') return { userAgent: '' };
  return {
    userAgent: navigator.userAgent,
    platform: navigator.platform,
    maxTouchPoints: navigator.maxTouchPoints,
    deviceMemory: (navigator as Navigator & { deviceMemory?: number }).deviceMemory,
    isTv: isTvPlatform(),
  };
};

/** Enveloppe de cet appareil, réduction apprise comprise. */
export function currentBufferBudget(): BufferBudget {
  return scaleBudget(detectBufferBudget(navigatorEnvironment()), readLearnedScale());
}

/** Réglages de départ pour `new Hls()`, avant que le débit du flux soit connu. */
export function initialHlsBufferConfig(): BufferHlsConfig {
  const scale = readLearnedScale();
  const budget = scaleBudget(detectBufferBudget(navigatorEnvironment()), scale);
  return hlsBufferConfig(planBuffer(budget, { scale }));
}

/** Fin de la plage tamponnée qui contient `time`, -1 hors tampon. */
export function bufferedEndAt(ranges: TimeRanges, time: number): number {
  for (let i = 0; i < ranges.length; i += 1) {
    if (ranges.start(i) <= time + 0.1 && time <= ranges.end(i)) return ranges.end(i);
  }
  return -1;
}

const bufferedStartOf = (ranges: TimeRanges | null | undefined): number => {
  if (!ranges || ranges.length === 0) return -1;
  return ranges.start(0);
};

const segmentDurationOf = (details: LevelDetails | null | undefined): number | undefined => {
  if (!details) return undefined;
  const avg = details.averagetargetduration;
  if (typeof avg === 'number' && avg > 0) return avg;
  const levelTarget = details.levelTargetDuration;
  if (typeof levelTarget === 'number' && levelTarget > 0) return levelTarget;
  return details.targetduration > 0 ? details.targetduration : undefined;
};

type TrackedFrag = { start: number; end: number; bytes: number };
type ExpectedFlush = { start: number; end: number; until: number };
type BufferedChangeEvent = Event & { removedRanges?: TimeRanges };
type ManagedSbLike = Pick<SourceBuffer, 'buffered' | 'addEventListener' | 'removeEventListener'>;

type HlsStatics = Pick<typeof HlsType, 'Events' | 'ErrorDetails'>;

/**
 * Règle le tampon de `hls` d'après le débit (manifeste + mesure réelle des
 * fragments) et les octets résidents, purge proactivement l'arrière vidéo et
 * les plages disjointes, et rétrécit si le navigateur refuse ou efface.
 * Rend une fonction idempotente qui arrête le suivi (aussi appelée sur `DESTROYING`).
 */
export function attachBufferBudget(hls: HlsType, Hls: HlsStatics, video: HTMLMediaElement): () => void {
  const baseBudget = detectBufferBudget(navigatorEnvironment());
  let scale = readLearnedScale();
  let budget = scaleBudget(baseBudget, scale);
  let playingLevel = -1;
  let loadingLevel = -1;
  let details: LevelDetails | null = null;
  let measuredBitrate: number | undefined;
  let lastAppliedBitrate: number | undefined;
  let lastPlan: BufferPlan = planBuffer(budget, { scale });
  let hlsCap = Number.POSITIVE_INFINITY;
  let byteCap = Number.POSITIVE_INFINITY;
  let lastLog = '';
  let quietUntil = 0;
  let lastShrinkAt = Number.NEGATIVE_INFINITY;
  let watchedEnd = -1;
  let watchedTime = -1;
  let stopped = false;

  let videoFlushType: SourceBufferName | null = null;
  let videoSb: ManagedSbLike | null = null;
  let prevFrag: { start: number; end: number } | null = null;
  let currentFrag: { start: number; end: number } | null = null;
  let lastBackFlushEnd = -1;
  let lastBackFlushAt = 0;
  const loadedFrags = new Map<number, TrackedFrag>();
  const expectedFlushes: ExpectedFlush[] = [];

  const activeRanges = (): TimeRanges | null => {
    try {
      if (videoSb?.buffered && videoSb.buffered.length > 0) return videoSb.buffered;
    } catch {
      /* SourceBuffer détaché */
    }
    return video.buffered ?? null;
  };

  const currentSegmentSeconds = () => segmentDurationOf(details) ?? ASSUMED_SEGMENT_SECONDS;

  const effectiveBitrate = (): number | undefined => {
    const playingRate = levelBitrate(hls.levels?.[playingLevel]);
    const loadingRate = levelBitrate(hls.levels?.[loadingLevel]);
    const manifestRate = playingRate && loadingRate
      ? Math.max(playingRate, loadingRate)
      : (loadingRate ?? playingRate);
    if (manifestRate && measuredBitrate) return Math.max(manifestRate, measuredBitrate);
    return manifestRate ?? measuredBitrate;
  };

  const apply = () => {
    const bitrate = effectiveBitrate();
    const segment = segmentDurationOf(details);
    const plan = planBuffer(budget, { bitrate, segmentSeconds: segment, scale });
    lastPlan = plan;
    lastAppliedBitrate = bitrate;

    const cfg = hlsBufferConfig(plan);
    const cappedMax = Math.min(cfg.maxMaxBufferLength, hlsCap, byteCap);
    Object.assign(hls.config, cfg, { maxMaxBufferLength: roundTenth(Math.max(EMERGENCY_MIN_AHEAD_SECONDS, cappedMax)) });

    const summary = `${plan.aheadSeconds}s/${plan.behindSeconds}s/${hls.config.maxMaxBufferLength}s`;
    if (summary !== lastLog) {
      lastLog = summary;
      console.info(`📦 Tampon ${budget.kind} ${Math.round(budget.videoBytes / MiB)} Mio, `
        + `${bitrate ? (bitrate / 1e6).toFixed(1) : '?'} Mbit/s : ${plan.aheadSeconds} s devant`
        + `${hls.config.maxMaxBufferLength < plan.aheadSeconds ? ` (borné à ${hls.config.maxMaxBufferLength} s)` : ''}, `
        + `${plan.behindSeconds} s derrière`);
    }
  };

  const requestFlush = (startOffset: number, endOffset: number, type: SourceBufferName | null = videoFlushType) => {
    if (stopped || endOffset <= startOffset) return;
    if ((hls as { bufferedToEnd?: boolean }).bufferedToEnd) return;
    if (typeof (hls as { trigger?: unknown }).trigger !== 'function') return;
    const flushEvent = Hls.Events.BUFFER_FLUSHING;
    if (!flushEvent) return;
    expectedFlushes.push({ start: startOffset, end: endOffset, until: Date.now() + OWN_FLUSH_GRACE_MS });
    (hls as unknown as { trigger: (event: string, data: BufferFlushingData) => void }).trigger(flushEvent, {
      startOffset,
      endOffset,
      type,
    });
  };

  /** Purge arrière vidéo sans attendre le pas `Math.floor` de HLS.js. */
  const trimVideoBackBuffer = (tight: boolean) => {
    const ranges = activeRanges();
    const start = bufferedStartOf(ranges);
    if (start < 0) return;
    const time = video.currentTime;
    const keepBehind = lastPlan.behindSeconds;

    let safeEnd = -1;
    if (tight && videoFlushType === 'video' && currentFrag && currentFrag.start > 0.5 && time >= currentFrag.start + VIDEO_BACK_GUARD_SECONDS) {
      // Piste vidéo seule (fMP4 séparé) : garde la GOP courante intacte sans toucher l'audio ni son edit list.
      safeEnd = Math.min(currentFrag.start - 0.25, time - VIDEO_BACK_GUARD_SECONDS);
    } else if (prevFrag && prevFrag.start > 0.5 && (!currentFrag || time >= currentFrag.start)) {
      const target = Math.min(prevFrag.start - 0.1, time - Math.max(keepBehind, VIDEO_BACK_GUARD_SECONDS));
      if (target > 0) safeEnd = target;
    } else if (tight) {
      const target = time - Math.max(keepBehind, currentSegmentSeconds());
      if (target > 0) safeEnd = target;
    }

    if (safeEnd > start + 1) {
      const now = Date.now();
      if (now - lastBackFlushAt < OWN_FLUSH_GRACE_MS && safeEnd <= lastBackFlushEnd + 0.5) return;
      lastBackFlushEnd = safeEnd;
      lastBackFlushAt = now;
      requestFlush(0, safeEnd, videoFlushType);
    }
  };

  /** Purge toute plage disjointe loin devant ou derrière (après un saut). */
  const flushDisjointRanges = () => {
    const ranges = activeRanges();
    if (!ranges || ranges.length < 2) return;
    const time = video.currentTime;
    const seg = currentSegmentSeconds();
    const frontKeep = time + Math.max(lastPlan.aheadSeconds, seg);
    const backKeep = time - Math.max(lastPlan.behindSeconds, seg);
    for (let i = ranges.length - 1; i >= 0; i -= 1) {
      const rStart = ranges.start(i);
      const rEnd = ranges.end(i);
      if (time >= rStart - 0.5 && time <= rEnd + 0.5) continue;
      if (rStart > frontKeep) {
        requestFlush(rStart, Number.POSITIVE_INFINITY, videoFlushType);
      } else if (rEnd < backKeep) {
        requestFlush(0, rEnd, videoFlushType);
      }
    }
  };

  /** Estime les octets vidéo encore en `SourceBuffer` d'après les fragments reçus. */
  const residentVideoBytes = (ranges: TimeRanges | null): number => {
    if (!ranges || ranges.length === 0 || loadedFrags.size === 0) return 0;
    let total = 0;
    for (const [sn, frag] of loadedFrags) {
      const dur = frag.end - frag.start;
      if (dur <= 0) {
        loadedFrags.delete(sn);
        continue;
      }
      let overlap = 0;
      for (let i = 0; i < ranges.length; i += 1) {
        const s = Math.max(frag.start, ranges.start(i));
        const e = Math.min(frag.end, ranges.end(i));
        if (e > s) overlap += e - s;
      }
      if (overlap <= 0.05) {
        loadedFrags.delete(sn);
      } else {
        total += frag.bytes * Math.min(1, overlap / dur);
      }
    }
    return total;
  };

  const enforceResidentByteCap = () => {
    const ranges = activeRanges();
    const resident = residentVideoBytes(ranges);
    const limit = budget.videoBytes * FILL_SHARE;
    if (resident > limit) {
      trimVideoBackBuffer(true);
      flushDisjointRanges();
      const end = ranges ? bufferedEndAt(ranges, video.currentTime) : -1;
      const aheadNow = end > video.currentTime ? end - video.currentTime : EMERGENCY_MIN_AHEAD_SECONDS;
      const nextCap = Math.max(EMERGENCY_MIN_AHEAD_SECONDS, Math.min(lastPlan.aheadSeconds, aheadNow));
      if (nextCap < byteCap - 0.5) {
        byteCap = nextCap;
        apply();
      }
    } else if (byteCap < Number.POSITIVE_INFINITY && resident < limit * 0.85) {
      byteCap = Number.POSITIVE_INFINITY;
      apply();
    }
  };

  const shrink = (reason: string, fromBufferFull = false) => {
    const now = Date.now();
    if (fromBufferFull && Number.isFinite(hls.config.maxMaxBufferLength)) {
      hlsCap = Math.min(hlsCap, hls.config.maxMaxBufferLength);
    }
    // Une seule réduction par vague : un refus en entraîne souvent d'autres.
    if (now - lastShrinkAt < EVICTION_QUIET_MS) {
      if (fromBufferFull) {
        trimVideoBackBuffer(true);
        flushDisjointRanges();
      }
      return;
    }
    const nextScale = Math.max(MIN_SCALE, Math.round(scale * SHRINK_FACTOR * 1000) / 1000);
    const prevPlan = lastPlan;
    const nextBudget = scaleBudget(baseBudget, nextScale);
    const nextPlan = planBuffer(nextBudget, {
      bitrate: effectiveBitrate(),
      segmentSeconds: segmentDurationOf(details),
      scale: nextScale,
    });

    lastShrinkAt = now;

    const changedPlan = nextPlan.aheadSeconds < prevPlan.aheadSeconds || nextPlan.behindSeconds < prevPlan.behindSeconds;
    const alreadyAtHardFloor = prevPlan.aheadSeconds <= EMERGENCY_MIN_AHEAD_SECONDS && prevPlan.behindSeconds === 0;
    if (nextScale < scale && (changedPlan || !alreadyAtHardFloor)) {
      scale = nextScale;
      budget = nextBudget;
      rememberLearnedScale(scale);
      console.warn(`📦 ${reason} : tampon réduit à ${Math.round(scale * 100)} %`);
    }
    apply();
    // Libérer immédiatement la mémoire avec le nouveau plan, sans attendre le prochain FRAG_CHANGED.
    trimVideoBackBuffer(true);
    flushDisjointRanges();
  };

  const quiet = () => {
    quietUntil = Date.now() + EVICTION_QUIET_MS;
    watchedEnd = -1;
    watchedTime = -1;
    prevFrag = null;
    currentFrag = null;
    lastBackFlushEnd = -1;
  };

  const isOwnFlush = (rStart: number, rEnd: number, now: number): boolean => {
    let matched = false;
    for (let i = expectedFlushes.length - 1; i >= 0; i -= 1) {
      const entry = expectedFlushes[i]!;
      if (entry.until < now) {
        expectedFlushes.splice(i, 1);
        continue;
      }
      if (rStart >= entry.start - 1 && rEnd <= entry.end + 1) matched = true;
    }
    return matched;
  };

  const onBufferedChange = (rawEvent: Event) => {
    const event = rawEvent as BufferedChangeEvent;
    const removed = event.removedRanges;
    if (!removed || removed.length === 0) return;
    const visible = typeof document === 'undefined' || document.visibilityState === 'visible';
    const now = Date.now();
    if (!visible || video.seeking || now <= quietUntil) return;

    const time = video.currentTime;
    const keepStart = time - Math.max(lastPlan.behindSeconds, currentSegmentSeconds());
    for (let i = 0; i < removed.length; i += 1) {
      const rStart = removed.start(i);
      const rEnd = removed.end(i);
      if (rEnd - rStart < EVICTION_MIN_SECONDS) continue;
      if (isOwnFlush(rStart, rEnd, now)) continue;
      if (rEnd > time - 1 || rStart > keepStart) {
        shrink('Vidéo effacée par le navigateur (bufferedchange)');
        return;
      }
    }
  };

  const detachVideoSb = () => {
    if (videoSb) {
      try {
        videoSb.removeEventListener('bufferedchange', onBufferedChange);
      } catch {
        /* SourceBuffer déjà retiré */
      }
      videoSb = null;
    }
  };

  const onBufferCreated = (_event: string, data: BufferCreatedData) => {
    detachVideoSb();
    const tracks = data?.tracks;
    if (tracks?.video) {
      videoFlushType = 'video';
      videoSb = tracks.video.buffer ?? null;
    } else if (tracks?.audiovideo) {
      videoFlushType = 'audiovideo';
      videoSb = tracks.audiovideo.buffer ?? null;
    } else {
      videoFlushType = null;
      videoSb = null;
    }
    if (videoSb && typeof videoSb.addEventListener === 'function') {
      videoSb.addEventListener('bufferedchange', onBufferedChange);
    }
  };

  const onLevelLoaded = (_event: string, data: LevelLoadedData) => {
    if (loadingLevel < 0) loadingLevel = data.level;
    if (playingLevel < 0) playingLevel = data.level;
    if (data.level !== loadingLevel && data.level !== playingLevel) return;
    details = data.details;
    apply();
  };

  const onLevelSwitching = (_event: string, data: LevelSwitchingData) => {
    quiet();
    if (typeof data?.level === 'number' && data.level >= 0) {
      if (data.level !== loadingLevel) {
        loadingLevel = data.level;
        measuredBitrate = undefined;
      }
      details = data.details ?? hls.levels?.[loadingLevel]?.details ?? details;
      apply();
    }
  };

  const onLevelSwitched = (_event: string, data: LevelSwitchedData) => {
    playingLevel = data.level;
    if (loadingLevel < 0) loadingLevel = data.level;
    details = hls.levels?.[loadingLevel]?.details ?? hls.levels?.[playingLevel]?.details ?? details;
    apply();
  };

  const onFragLoaded = (_event: string, data: FragLoadedData) => {
    const frag = data?.frag;
    if (!frag || frag.type !== 'main' || typeof frag.sn !== 'number') return;
    const part = data.part;
    const duration = part?.duration || frag.duration;
    const bytes = part?.stats?.loaded
      || frag.stats?.loaded
      || data.payload?.byteLength
      || (data as unknown as { stats?: { loaded?: number } }).stats?.loaded
      || 0;
    if (!(duration > 0) || !(bytes > 0)) return;

    if (!frag.bitrateTest && !part) {
      loadedFrags.set(frag.sn, { start: frag.start, end: frag.start + duration, bytes });
    }
    if (duration >= 0.5) {
      const sampleBps = (bytes * 8) / duration;
      const prevMeasured = measuredBitrate;
      measuredBitrate = updateMeasuredBitrate(measuredBitrate, sampleBps);
      const nextRate = effectiveBitrate();
      const changed = prevMeasured === undefined
        || !lastAppliedBitrate
        || (nextRate !== undefined && Math.abs(nextRate - lastAppliedBitrate) / lastAppliedBitrate >= BITRATE_REPLAN_RATIO);
      if (changed) apply();
    }
  };

  const onFragChanged = (_event: string, data: FragChangedData) => {
    const frag = data?.frag;
    if (!frag || frag.type !== 'main' || typeof frag.sn !== 'number') return;
    if (!currentFrag || currentFrag.start !== frag.start) {
      prevFrag = currentFrag && currentFrag.start < frag.start ? currentFrag : null;
      currentFrag = { start: frag.start, end: frag.start + frag.duration };
    }
    const tightBack = lastPlan.behindSeconds === 0
      && (scale < 1 || budget.kind === 'iphone' || budget.kind === 'tv');
    if (lastPlan.behindSeconds < currentSegmentSeconds()) {
      trimVideoBackBuffer(tightBack);
    }
  };

  const onBufferAppended = (_event: string, data: BufferAppendedData) => {
    if (data?.type === 'audio') return;
    enforceResidentByteCap();
  };

  const onBufferFlushing = (_event: string, data: BufferFlushingData) => {
    expectedFlushes.push({ start: data.startOffset, end: data.endOffset, until: Date.now() + OWN_FLUSH_GRACE_MS });
    // Vidage demandé devant la lecture (qualité, piste, plage orpheline) : pas un effacement.
    if (data.endOffset > video.currentTime + 0.5) quiet();
  };

  const onError = (_event: string, data: ErrorData) => {
    if (data.details === Hls.ErrorDetails.BUFFER_FULL_ERROR) {
      shrink('Tampon refusé par le navigateur', true);
    }
  };

  const onSeeked = () => {
    quiet();
    flushDisjointRanges();
  };

  const onVisibilityChange = () => {
    if (typeof document === 'undefined' || document.visibilityState !== 'hidden') return;
    if (budget.kind === 'iphone' || budget.kind === 'ipad' || budget.kind === 'android') {
      trimVideoBackBuffer(false);
      flushDisjointRanges();
    }
  };

  const on = <T,>(event: string | undefined, listener: (e: string, d: T) => void) => {
    if (event) hls.on(event as never, listener as never);
  };
  const off = <T,>(event: string | undefined, listener: (e: string, d: T) => void) => {
    if (event) hls.off(event as never, listener as never);
  };

  const stop = () => {
    if (stopped) return;
    stopped = true;
    clearInterval(evictionWatch);
    detachVideoSb();
    video.removeEventListener('seeking', quiet);
    video.removeEventListener('seeked', onSeeked);
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', onVisibilityChange);
    }
    try {
      off(Hls.Events.LEVEL_LOADED, onLevelLoaded);
      off(Hls.Events.LEVEL_SWITCHING, onLevelSwitching);
      off(Hls.Events.LEVEL_SWITCHED, onLevelSwitched);
      off(Hls.Events.AUDIO_TRACK_SWITCHING, quiet);
      off(Hls.Events.MEDIA_ATTACHING, quiet);
      off(Hls.Events.BUFFER_RESET, quiet);
      off(Hls.Events.BUFFER_CREATED, onBufferCreated);
      off(Hls.Events.BUFFER_APPENDED, onBufferAppended);
      off(Hls.Events.BUFFER_FLUSHING, onBufferFlushing);
      off(Hls.Events.FRAG_LOADED, onFragLoaded);
      off(Hls.Events.FRAG_CHANGED, onFragChanged);
      off(Hls.Events.ERROR, onError);
      off(Hls.Events.DESTROYING, stop);
    } catch {
      /* HLS.js déjà détruit */
    }
  };

  on(Hls.Events.LEVEL_LOADED, onLevelLoaded);
  on(Hls.Events.LEVEL_SWITCHING, onLevelSwitching);
  on(Hls.Events.LEVEL_SWITCHED, onLevelSwitched);
  on(Hls.Events.AUDIO_TRACK_SWITCHING, quiet);
  on(Hls.Events.MEDIA_ATTACHING, quiet);
  on(Hls.Events.BUFFER_RESET, quiet);
  on(Hls.Events.BUFFER_CREATED, onBufferCreated);
  on(Hls.Events.BUFFER_APPENDED, onBufferAppended);
  on(Hls.Events.BUFFER_FLUSHING, onBufferFlushing);
  on(Hls.Events.FRAG_LOADED, onFragLoaded);
  on(Hls.Events.FRAG_CHANGED, onFragChanged);
  on(Hls.Events.ERROR, onError);
  on(Hls.Events.DESTROYING, stop);
  video.addEventListener('seeking', quiet);
  video.addEventListener('seeked', onSeeked);
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', onVisibilityChange);
  }

  // Filet de secours (navigateurs sans `bufferedchange`) : la fin du tampon
  // recule ou disparaît autour de la lecture sans saut ni changement de piste.
  const evictionWatch = setInterval(() => {
    const visible = typeof document === 'undefined' || document.visibilityState === 'visible';
    if (!visible || video.seeking || video.paused) {
      watchedEnd = -1;
      watchedTime = -1;
      return;
    }
    const time = video.currentTime;
    const end = bufferedEndAt(video.buffered, time);
    const continuous = watchedTime >= 0 && Math.abs(time - watchedTime) < 3;
    if (end < 0) {
      if (watchedEnd > 0 && continuous && Date.now() > quietUntil && time < watchedEnd - EVICTION_MIN_SECONDS) {
        shrink('Vidéo effacée par le navigateur autour de la lecture');
      }
      watchedEnd = -1;
      watchedTime = -1;
      return;
    }
    if (watchedEnd > 0 && continuous && Date.now() > quietUntil && end < watchedEnd - EVICTION_MIN_SECONDS) {
      shrink('Vidéo effacée par le navigateur devant la lecture');
    }
    watchedEnd = end;
    watchedTime = time;
    // En 4K sous pression (iPhone, TV ou après shrink), une fois bien entré
    // dans le segment courant, purger aussi le segment vidéo précédent.
    if (lastPlan.behindSeconds === 0
      && (scale < 1 || budget.kind === 'iphone' || budget.kind === 'tv')
      && currentFrag && time >= currentFrag.start + VIDEO_BACK_GUARD_SECONDS) {
      trimVideoBackBuffer(true);
    }
  }, 1000);

  return stop;
}
