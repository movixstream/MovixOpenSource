/// <reference lib="webworker" />

import { PlaybackState, ScheduledPlaybackEvent, SyncProbeResult, SyncMode } from '../utils/watchparty';
import {
  clampPlaybackRate,
  LocalPlayerSnapshot,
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

const postStatus = (status: SyncStatusMessage['status']) => {
  if (status === lastStatus) return;
  lastStatus = status;
  self.postMessage({ type: 'status', status } satisfies SyncStatusMessage);
};

const postCommand = (message: SyncCommandMessage) => {
  self.postMessage(message);
};

const forwardWorkerOutputs = (rawOutputs: unknown) => {
  if (!Array.isArray(rawOutputs)) return;

  rawOutputs.forEach((entry) => {
    if (!entry || typeof entry !== 'object') return;

    const typedEntry = entry as WatchPartySyncWorkerOutput;
    if (typedEntry.type === 'status') {
      postStatus(typedEntry.status);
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
};

const tryLoadWasmBundle = async () => {
  try {
    const wasmEntryUrl = `${self.location.origin}/wasm/watchparty-sync/watchparty_sync.js`;
    const wasmModule = await import(/* @vite-ignore */ wasmEntryUrl) as WasmEngineModule;
    await wasmModule.default();
    wasmEngine = new wasmModule.WatchPartySyncEngine();
    forwardWorkerOutputs(wasmEngine.set_mode(mode));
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

const resetEngine = () => {
  clearScheduledAction();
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

  if (wasmEngine) {
    forwardWorkerOutputs(wasmEngine.set_mode(nextMode));
    return;
  }

  if (mode === 'classic') {
    lastRateSent = 1;
    postCommand({ type: 'command', action: 'resetPlaybackRate' });
    postStatus('classic');
    return;
  }

  postStatus(offsetSamples.length >= 3 ? 'adjusting' : 'calibrating');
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

const handleSchedule = (event: ScheduledPlaybackEvent) => {
  if (mode !== 'pro') return;

  masterState = {
    isPlaying: event.action === 'seek'
      ? masterState?.isPlaying ?? false
      : event.action !== 'pause',
    position: event.position,
    updatedAt: event.scheduledAt,
    updatedBy: event.updatedBy
  };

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
    case 'master-state':
      // Action de ce participant, datée par son horloge : ramenée à celle du serveur.
      // Elle remplace aussi un ordre planifié reçu avant elle et pas encore exécuté.
      if (message.local) clearScheduledAction();
      masterState = message.local
        ? { ...message.state, updatedAt: message.state.updatedAt + clockOffsetMs }
        : message.state;
      if (wasmEngine) forwardWorkerOutputs(wasmEngine.ingest_master_state(masterState));
      break;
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
