/// <reference lib="webworker" />

import { PlaybackState, ScheduledPlaybackEvent, SyncProbeResult, SyncMode } from '../utils/watchparty';
import {
  clampPlaybackRate,
  LocalPlayerSnapshot,
  LOSSLESS_COUNTDOWN_MIN_SECONDS,
  LOSSLESS_HOLD_SECONDS,
  LOSSLESS_JUMP_SECONDS,
  LOSSLESS_WAIT_SECONDS,
  LosslessHoldMessage,
  LosslessPlacedMessage,
  LosslessReportMessage,
  PAUSED_SYNC_THRESHOLD_SECONDS,
  SYNC_PRO_HARD_THRESHOLD_SECONDS,
  SYNC_PRO_SOFT_THRESHOLD_SECONDS,
  SyncCommandMessage,
  SyncEngineMessage,
  SyncStatusMessage,
  WatchPartySyncWorkerInput,
  WatchPartySyncWorkerOutput
} from '../utils/watchpartySync';

declare const self: DedicatedWorkerGlobalScope;

interface WasmEngineModule {
  default: () => Promise<unknown>;
  WatchPartySyncEngine: new () => WasmEngine;
}

interface WasmEngine {
  reset(): void;
  set_mode(mode: string): unknown;
  ingest_master_state(state: unknown): unknown;
  ingest_schedule(event: unknown): unknown;
  update_clock_offset(result: unknown): unknown;
  tick(state: unknown): unknown;
  get_status(): string;
}

let mode: SyncMode = 'classic';
let masterState: PlaybackState | null = null;
let clockOffsetMs = 0;
let lastStatus: SyncStatusMessage['status'] = 'classic';
// Ordres planifiés pas encore exécutés. Deux ordres rapprochés (lecture puis
// saut) s'exécutent tous les deux, dans l'ordre : l'hôte n'a pas d'autre moyen
// de suivre les gestes des autres.
const scheduledActionTimers = new Set<number>();
let lastRateSent = 1;
let lastHardSyncAt = 0;
let lastPlayPauseAt = 0;
const offsetSamples: number[] = [];
const probeResults: SyncProbeResult[] = [];
let wasmEngine: WasmEngine | null = null;

// Mode Sans perte, décidé ici seul : le moteur WASM ne connaît que classique et Pro.
// `placed` : le lecteur a rejoint le salon une première fois (avant, il saute).
let placed = false;
let waiting = false;
let lastReportedPosition: number | null = null;
let lastReportedReady: boolean | null = null;
let holdTimer: number | null = null;
let lastWaitingReportAt = 0;
// Saut du salon annoncé mais pas encore exécuté : d'ici là, la position du
// lecteur n'est pas un écart (ni retard à signaler, ni avance à attendre).
let pendingSeeks = 0;
let seekExpectedUntil = 0;
let lastSnapshot: LocalPlayerSnapshot | null = null;

const wasmModeFor = (value: SyncMode) => (value === 'lossless' ? 'classic' : value);

const postStatus = (status: SyncStatusMessage['status'], { force = false } = {}) => {
  if (status === lastStatus && !force) return;
  lastStatus = status;
  self.postMessage({ type: 'status', status } satisfies SyncStatusMessage);
};

const postCommand = (message: SyncCommandMessage) => {
  self.postMessage(message);
};

const forwardWorkerOutputs = (rawOutputs: unknown, { forceStatus = false } = {}) => {
  if (!Array.isArray(rawOutputs)) return;

  rawOutputs.forEach((entry) => {
    if (!entry || typeof entry !== 'object') return;

    const typedEntry = entry as WatchPartySyncWorkerOutput;
    if (typedEntry.type === 'status') {
      postStatus(typedEntry.status, { force: forceStatus });
      return;
    }

    if (typedEntry.type === 'command') {
      postCommand(typedEntry);
    }
  });
};

const clearScheduledAction = () => {
  scheduledActionTimers.forEach((timer) => clearTimeout(timer));
  scheduledActionTimers.clear();
  pendingSeeks = 0;
};

const tryLoadWasmBundle = async () => {
  try {
    const wasmEntryUrl = `${self.location.origin}/wasm/watchparty-sync/watchparty_sync.js`;
    const wasmModule = await import(/* @vite-ignore */ wasmEntryUrl) as WasmEngineModule;
    await wasmModule.default();
    wasmEngine = new wasmModule.WatchPartySyncEngine();
    const modeOutputs = wasmEngine.set_mode(wasmModeFor(mode));
    if (mode !== 'lossless') forwardWorkerOutputs(modeOutputs);
    if (masterState) {
      forwardWorkerOutputs(wasmEngine.ingest_master_state(masterState));
    }
    // Mesures d'horloge arrivées pendant le chargement : sans elles, le moteur
    // WASM et ce worker ne convertiraient pas les heures avec le même décalage.
    for (const result of probeResults) {
      forwardWorkerOutputs(wasmEngine.update_clock_offset(result));
    }
    self.postMessage({ type: 'engine', implementation: 'wasm' } satisfies SyncEngineMessage);
  } catch {
    wasmEngine = null;
    self.postMessage({ type: 'engine', implementation: 'js' } satisfies SyncEngineMessage);
  }
};

const postHold = (until: number | null) => {
  self.postMessage({ type: 'hold', until } satisfies LosslessHoldMessage);
};

const clearHold = () => {
  if (holdTimer === null) return;
  clearTimeout(holdTimer);
  holdTimer = null;
  postHold(null);
};

const report = (position: number, ready: boolean) => {
  lastReportedPosition = position;
  lastReportedReady = ready;
  self.postMessage({ type: 'lossless-report', waiting, position, ready } satisfies LosslessReportMessage);
};

const resetLossless = () => {
  clearHold();
  placed = false;
  waiting = false;
  lastReportedPosition = null;
  lastReportedReady = null;
};

const resetEngine = () => {
  clearScheduledAction();
  resetLossless();
  lastSnapshot = null;
  masterState = null;
  clockOffsetMs = 0;
  offsetSamples.length = 0;
  probeResults.length = 0;
  lastRateSent = 1;
  lastHardSyncAt = 0;
  lastPlayPauseAt = 0;
  wasmEngine?.reset();
};

const setMode = (nextMode: SyncMode) => {
  mode = nextMode;
  clearScheduledAction();
  resetLossless();

  if (wasmEngine) {
    const outputs = wasmEngine.set_mode(wasmModeFor(nextMode));
    if (nextMode !== 'lossless') {
      // Toujours envoyé : la page attend un statut pour savoir que le worker répond.
      forwardWorkerOutputs(outputs, { forceStatus: true });
      return;
    }
  }

  if (mode === 'classic') {
    lastRateSent = 1;
    postCommand({ type: 'command', action: 'resetPlaybackRate' });
    postStatus('classic');
    return;
  }

  postStatus(offsetSamples.length >= 3 ? 'adjusting' : 'calibrating', { force: true });
};

const updateClockOffset = (result: SyncProbeResult) => {
  // Calculé ici même avec le moteur WASM : les ordres planifiés et les actions
  // locales sont convertis à l'heure du serveur par ce worker.
  if (typeof result.clientReceivedAt === 'number') {
    const roundTripMs = result.clientReceivedAt - result.clientSentAt;
    const estimatedOffsetMs = result.serverSentAt - (result.clientSentAt + roundTripMs / 2);

    offsetSamples.push(estimatedOffsetMs);
    probeResults.push(result);
    if (offsetSamples.length > 5) {
      offsetSamples.shift();
      probeResults.shift();
    }

    clockOffsetMs = offsetSamples.reduce((sum, sample) => sum + sample, 0) / offsetSamples.length;
  }

  if (wasmEngine) {
    forwardWorkerOutputs(wasmEngine.update_clock_offset(result));
    return;
  }

  if (typeof result.clientReceivedAt !== 'number') return;
  postStatus(offsetSamples.length >= 3 ? 'perfect' : 'calibrating');
};

const getExpectedPosition = (nowMs: number) => {
  if (!masterState) return null;

  const adjustedNow = nowMs + clockOffsetMs;
  if (!masterState.isPlaying) {
    return masterState.position;
  }

  return masterState.position + Math.max(0, adjustedNow - masterState.updatedAt) / 1000;
};

/** Temps (horloge locale) avant que la lecture du salon atteigne `position`. */
const msUntilRoomReaches = (position: number, nowMs: number) => {
  if (!masterState) return 0;
  return masterState.updatedAt - clockOffsetMs + (position - masterState.position) * 1000 - nowMs;
};

/** Dernier état connu du lecteur, avancé jusqu'à maintenant s'il joue. */
const currentSnapshot = (): LocalPlayerSnapshot | null => {
  if (!lastSnapshot) return null;
  const now = Date.now();
  const elapsed = lastSnapshot.isPlaying ? ((now - lastSnapshot.now) / 1000) * lastSnapshot.playbackRate : 0;
  return { ...lastSnapshot, now, currentTime: lastSnapshot.currentTime + elapsed };
};

const resetRate = () => {
  if (lastRateSent === 1) return;
  lastRateSent = 1;
  postCommand({ type: 'command', action: 'resetPlaybackRate' });
};

// Le salon joue et ce lecteur, arrêté, est à `state.currentTime` : il repart quand
// la lecture du salon y arrive. Le plus en retard repart donc à l'heure prévue,
// chacun des autres après exactement son avance, et tous se retrouvent ensemble.
// Le compte à rebours n'est affiché que s'il y a vraiment une avance à attendre.
const startOrHold = (state: LocalPlayerSnapshot) => {
  if (!masterState) return;
  const now = Date.now();
  const waitMs = msUntilRoomReaches(state.currentTime, now);
  clearHold();
  if (waitMs <= 20) {
    lastPlayPauseAt = state.now;
    postCommand({ type: 'command', action: 'play' });
    return;
  }
  const roomStartsInMs = Math.max(0, masterState.updatedAt - clockOffsetMs - now);
  const showCountdown = waitMs - roomStartsInMs >= LOSSLESS_COUNTDOWN_MIN_SECONDS * 1000;
  holdTimer = self.setTimeout(() => {
    holdTimer = null;
    postHold(null);
    lastPlayPauseAt = Date.now();
    postCommand({ type: 'command', action: 'play' });
  }, waitMs);
  postHold(showCountdown ? now + waitMs : null);
  postStatus('adjusting');
};

const handleLosslessSchedule = (event: ScheduledPlaybackEvent) => {
  clearHold();
  lastReportedPosition = null;
  seekExpectedUntil = 0;

  if (event.action === 'play') {
    // Un saut encore à exécuter : le départ se calcule une fois le lecteur arrivé.
    const snapshot = currentSnapshot();
    if (placed && pendingSeeks === 0 && snapshot && !snapshot.isPlaying && !snapshot.ended) startOrHold(snapshot);
    return;
  }

  if (event.action === 'seek') pendingSeeks += 1;
  const targetDelayMs = Math.max(0, event.scheduledAt - (Date.now() + clockOffsetMs));
  const timer = self.setTimeout(() => {
    scheduledActionTimers.delete(timer);
    if (event.action === 'seek') {
      pendingSeeks = Math.max(0, pendingSeeks - 1);
      clearHold();
      // Saut voulu par un participant : tout le salon le suit. Son auteur y est
      // déjà (un peu en avance) : il attendra le salon sur place.
      const snapshot = currentSnapshot();
      if (snapshot && Math.abs(snapshot.currentTime - event.position) < SYNC_PRO_HARD_THRESHOLD_SECONDS) return;
      postCommand({ type: 'command', action: 'seek', value: event.position, force: true });
      return;
    }
    // Pause : chacun s'arrête là où il en est, sans saut. La reprise rattrapera les écarts.
    clearHold();
    postCommand({ type: 'command', action: 'pause' });
  }, targetDelayMs);
  scheduledActionTimers.add(timer);
};

const handleLosslessState = (state: LocalPlayerSnapshot) => {
  lastSnapshot = state;
  if (pendingSeeks > 0 || Date.now() < seekExpectedUntil) return;

  if (!masterState) {
    postStatus(offsetSamples.length >= 3 ? 'adjusting' : 'calibrating');
    return;
  }

  const expectedPosition = getExpectedPosition(state.now);
  if (expectedPosition === null) return;
  const driftSeconds = expectedPosition - state.currentTime;

  // Lecteur à placer (arrivée, autre vidéo, retour après une longue absence) :
  // il saute une fois, comme en Sync Pro. Ce n'est pas un passage manqué.
  if (Math.abs(driftSeconds) >= LOSSLESS_JUMP_SECONDS) placed = false;
  if (!placed) {
    if (Math.abs(driftSeconds) < SYNC_PRO_HARD_THRESHOLD_SECONDS) {
      placed = true;
      self.postMessage({ type: 'placed' } satisfies LosslessPlacedMessage);
    } else {
      clearHold();
      resetRate();
      if (state.now - lastHardSyncAt > 1200) {
        lastHardSyncAt = state.now;
        postCommand({ type: 'command', action: 'seek', value: expectedPosition });
      }
      if (masterState.isPlaying !== state.isPlaying && !state.ended && state.now - lastPlayPauseAt > 600) {
        lastPlayPauseAt = state.now;
        postCommand({ type: 'command', action: masterState.isPlaying ? 'play' : 'pause' });
      }
      postStatus('unstable');
      return;
    }
  }

  const ready = state.ready !== false;
  // Le salon l'attend jusqu'à ce que la suite soit chargée. Tant qu'il joue sans
  // l'avoir rejoint, le retard tient toujours : le salon va s'arrêter pour lui.
  if (waiting && ready && (!masterState.isPlaying || driftSeconds < LOSSLESS_WAIT_SECONDS)) {
    waiting = false;
    report(state.currentTime, ready);
  }
  // À l'arrêt, sa position sert au salon pour caler la reprise, et le salon ne
  // repart pas tant que sa vidéo n'est pas prête.
  if (!state.isPlaying && (
    lastReportedPosition === null || lastReportedReady !== ready
    || Math.abs(state.currentTime - lastReportedPosition) >= 0.05
  )) {
    report(state.currentTime, ready);
  }

  if (!masterState.isPlaying) {
    clearHold();
    resetRate();
    if (state.isPlaying && state.now - lastPlayPauseAt > 600) {
      lastPlayPauseAt = state.now;
      postCommand({ type: 'command', action: 'pause' });
    }
    postStatus(waiting ? 'unstable' : 'perfect');
    return;
  }

  if (state.ended) {
    clearHold();
    return;
  }

  if (!state.isPlaying) {
    if (holdTimer === null && (msUntilRoomReaches(state.currentTime, state.now) > 20 || state.now - lastPlayPauseAt > 600)) {
      startOrHold(state);
    }
    return;
  }

  // Nettement en avance : il s'arrête et laisse le salon le rejoindre. Un écart
  // plus petit se rattrape en ralentissant, plus bas.
  if (driftSeconds <= -LOSSLESS_HOLD_SECONDS) {
    resetRate();
    postCommand({ type: 'command', action: 'pause' });
    startOrHold({ ...state, isPlaying: false });
    return;
  }

  // Il joue au rythme du salon : une attente en cours n'a plus lieu d'être.
  clearHold();

  // En retard : pas de saut, le salon s'arrête pour lui.
  if (driftSeconds >= LOSSLESS_WAIT_SECONDS) {
    resetRate();
    // Redit de temps en temps : un signalement perdu (reconnexion) laisserait
    // ce participant en retard sans que le salon le sache.
    if (!waiting || state.now - lastWaitingReportAt > 2000) {
      waiting = true;
      lastWaitingReportAt = state.now;
      report(state.currentTime, ready);
    }
    postStatus('unstable');
    return;
  }

  if (Math.abs(driftSeconds) < 0.08) {
    resetRate();
    postStatus('perfect');
    return;
  }

  const targetRate = clampPlaybackRate(1 + driftSeconds * 0.08);
  if (Math.abs(targetRate - lastRateSent) >= 0.005) {
    lastRateSent = targetRate;
    postCommand({ type: 'command', action: 'setPlaybackRate', value: targetRate });
  }
  postStatus('adjusting');
};

const handleSchedule = (event: ScheduledPlaybackEvent) => {
  if (mode === 'classic') return;

  masterState = {
    isPlaying: event.action === 'seek'
      ? masterState?.isPlaying ?? false
      : event.action !== 'pause',
    position: event.position,
    updatedAt: event.scheduledAt,
    updatedBy: event.updatedBy
  };

  if (mode === 'lossless') {
    handleLosslessSchedule(event);
    return;
  }

  if (wasmEngine) {
    forwardWorkerOutputs(wasmEngine.ingest_schedule(event));
  }

  const targetDelayMs = Math.max(0, event.scheduledAt - (Date.now() + clockOffsetMs));
  const timer = self.setTimeout(() => {
    scheduledActionTimers.delete(timer);
    if (event.action === 'seek') {
      // Saut de l'hôte, pas une dérive : le salon le suit même pendant un chargement.
      postCommand({ type: 'command', action: 'seek', value: event.position, force: true });
      return;
    }

    // Avec la position du salon à cet instant : l'hôte, qui n'a pas de recalage,
    // s'y place. Sinon il repartirait de la sienne et la donnerait au salon.
    if (event.action === 'play') {
      postCommand({ type: 'command', action: 'play', value: event.position, force: true });
      return;
    }

    postCommand({ type: 'command', action: 'pause', value: event.position, force: true });
  }, targetDelayMs);
  scheduledActionTimers.add(timer);
};

const handleLocalState = (state: LocalPlayerSnapshot) => {
  if (mode === 'lossless') {
    handleLosslessState(state);
    return;
  }

  if (wasmEngine) {
    forwardWorkerOutputs(wasmEngine.tick(state));
    return;
  }

  if (mode !== 'pro') {
    postStatus('classic');
    return;
  }

  if (!masterState) {
    postStatus(offsetSamples.length >= 3 ? 'adjusting' : 'calibrating');
    return;
  }

  const expectedPosition = getExpectedPosition(state.now);
  if (expectedPosition === null) return;

  if (masterState.isPlaying && !state.isPlaying && state.now - lastPlayPauseAt > 600) {
    lastPlayPauseAt = state.now;
    postCommand({ type: 'command', action: 'play' });
  } else if (!masterState.isPlaying && state.isPlaying && state.now - lastPlayPauseAt > 600) {
    lastPlayPauseAt = state.now;
    postCommand({ type: 'command', action: 'pause' });
  }

  const driftSeconds = expectedPosition - state.currentTime;
  const absDrift = Math.abs(driftSeconds);

  const hardThreshold = masterState.isPlaying ? SYNC_PRO_HARD_THRESHOLD_SECONDS : PAUSED_SYNC_THRESHOLD_SECONDS;
  if (absDrift >= hardThreshold && state.now - lastHardSyncAt > 1200) {
    lastHardSyncAt = state.now;
    lastRateSent = 1;
    postStatus('unstable');
    postCommand({ type: 'command', action: 'seek', value: expectedPosition });
    postCommand({ type: 'command', action: 'resetPlaybackRate' });
    return;
  }

  if (!masterState.isPlaying || !state.isPlaying) {
    if (lastRateSent !== 1) {
      lastRateSent = 1;
      postCommand({ type: 'command', action: 'resetPlaybackRate' });
    }
    postStatus(absDrift < SYNC_PRO_SOFT_THRESHOLD_SECONDS ? 'perfect' : 'adjusting');
    return;
  }

  if (absDrift < 0.08) {
    if (lastRateSent !== 1) {
      lastRateSent = 1;
      postCommand({ type: 'command', action: 'resetPlaybackRate' });
    }
    postStatus('perfect');
    return;
  }

  const targetRate = clampPlaybackRate(1 + driftSeconds * 0.08);
  if (Math.abs(targetRate - lastRateSent) >= 0.005) {
    lastRateSent = targetRate;
    postCommand({ type: 'command', action: 'setPlaybackRate', value: targetRate });
  }

  postStatus(absDrift < 0.6 ? 'adjusting' : 'unstable');
};

self.addEventListener('message', (event: MessageEvent<WatchPartySyncWorkerInput>) => {
  const message = event.data;

  switch (message.type) {
    case 'init':
      resetEngine();
      masterState = message.state || null;
      void tryLoadWasmBundle();
      setMode(message.mode);
      break;
    case 'set-mode':
      setMode(message.mode);
      break;
    case 'master-state': {
      // Action de ce participant, datée par son horloge : ramenée à celle du serveur.
      // Elle remplace aussi un ordre planifié reçu avant elle et pas encore exécuté.
      if (message.local) clearScheduledAction();
      const previous = masterState;
      masterState = message.local
        ? { ...message.state, updatedAt: message.state.updatedAt + clockOffsetMs }
        : message.state;
      // Le salon a sauté ailleurs : l'ordre de saut suit de près cet état.
      if (mode === 'lossless' && !message.local && previous) {
        const previousAt = previous.isPlaying
          ? previous.position + Math.max(0, masterState.updatedAt - previous.updatedAt) / 1000
          : previous.position;
        if (Math.abs(masterState.position - previousAt) > SYNC_PRO_HARD_THRESHOLD_SECONDS) seekExpectedUntil = Date.now() + 1000;
      }
      if (wasmEngine) forwardWorkerOutputs(wasmEngine.ingest_master_state(masterState));
      if (mode === 'lossless') {
        // Nouvel état du salon : l'attente calculée sur l'ancien ne vaut plus, et
        // la position à l'arrêt est à redonner (le serveur ne garde que les récentes).
        clearHold();
        lastReportedPosition = null;
      }
      break;
    }
    case 'local-state':
      handleLocalState(message.state);
      break;
    case 'probe-result':
      updateClockOffset(message.result);
      break;
    case 'schedule':
      handleSchedule(message.event);
      break;
    case 'reset':
      resetEngine();
      setMode('classic');
      break;
    default:
      break;
  }
});
