/// <reference lib="webworker" />

import { PlaybackState, ScheduledPlaybackEvent, SyncProbeResult, SyncMode } from '../utils/watchparty';
import {
  CLOCK_SAMPLE_WINDOW,
  DRIFT_REPORT_INTERVAL_MS,
  DriftReportMessage,
  FluidGapMessage,
  LocalPlayerSnapshot,
  LOSSLESS_COUNTDOWN_MIN_SECONDS,
  LosslessHoldMessage,
  MAX_SEEK_LOAD_SECONDS,
  LosslessReportMessage,
  PLACEMENT_SECONDS,
  SYNCHRO_WAIT_SECONDS,
  SyncCommandMessage,
  SyncDriftVerdict,
  SyncEngineMessage,
  SyncPlacedMessage,
  SyncStatusMessage,
  WatchPartySyncWorkerInput
} from '../utils/watchpartySync';
import { JsSyncEngine, SyncEngine, SyncEngineOutput } from '../utils/watchpartySyncEngine';

declare const self: DedicatedWorkerGlobalScope;

/*
 * Le moteur (Rust/WASM, ou sa copie JavaScript) dit quelle règle s'applique à
 * l'écart du moment ; ce worker l'exécute : ordres planifiés, placement,
 * attentes et vitesse de lecture.
 */

interface WasmEngineModule {
  default: () => Promise<unknown>;
  WatchPartySyncEngine: new () => SyncEngine;
}

/** Fluide : un lecteur qui charge mal n'est pas replacé indéfiniment, il rejoindra à la demande. */
const FLUID_PLACEMENT_ATTEMPTS = 3;
/** Fluide : à la pause, qui est en avance recule jusqu'à l'image de la pause (rien n'est perdu). */
const FLUID_PAUSE_REWIND_MIN_SECONDS = 0.05;
const FLUID_PAUSE_REWIND_MAX_SECONDS = 2;
/** Un état du salon reçu si peu après un geste local répond à ce geste. */
const REFUSED_GESTURE_WINDOW_MS = 2000;

let mode: SyncMode = 'classic';
let masterState: PlaybackState | null = null;
let engine: SyncEngine = new JsSyncEngine();
let lastStatus: SyncStatusMessage['status'] = 'classic';
// Ordres planifiés pas encore exécutés. Deux ordres rapprochés (lecture puis
// saut) s'exécutent tous les deux, dans l'ordre.
const scheduledActionTimers = new Set<number>();
// Vitesse du lecteur : la dernière envoyée, puis celle de son dernier instantané
// (une nouvelle source le remet à 1×).
let playerRate = 1;
// Nouvelle vitesse du salon annoncée, à appliquer à son heure.
let rateChangeTimer: number | null = null;
let lastHardSyncAt = 0;
let lastPlayPauseAt = 0;
// Mesures d'horloge, rejouées sur le moteur WASM quand il finit de se charger.
const probeResults: SyncProbeResult[] = [];

// `placed` : le lecteur a rejoint le salon une première fois (avant, il saute).
let placed = false;
let placementSeeks = 0;
// Position à retrouver au lieu de celle du salon : lecteur relancé, retour après une coupure.
let resumeAt: number | null = null;
// Le prochain état du salon, reçu au retour, n'est pas un saut à suivre.
let returning = false;
// Saut du salon annoncé mais pas encore exécuté : d'ici là, la position du
// lecteur n'est pas un écart.
let pendingSeeks = 0;
let seekExpectedUntil = 0;
// Le salon a sauté (état reçu) sans que l'ordre de saut soit encore arrivé.
let jumpUnconfirmed = false;
let lastSnapshot: LocalPlayerSnapshot | null = null;
let lastLocalStateAt = 0;

// Synchro.
let waiting = false;
let lastReport: LosslessReportMessage | null = null;
let holdTimer: number | null = null;
let lastWaitingReportAt = 0;
let lastDriftReportAt = 0;

// La personne a quitté le fil du salon (pause ou saut pour elle seule).
let detached = false;
let lastGapKey = 'none';

const clockOffsetMs = () => engine.clock_offset_ms();

const postStatus = (status: SyncStatusMessage['status'], { force = false } = {}) => {
  if (status === lastStatus && !force) return;
  lastStatus = status;
  self.postMessage({ type: 'status', status } satisfies SyncStatusMessage);
};

const postCommand = (message: SyncCommandMessage) => {
  self.postMessage(message);
};

/** Sorties du moteur : son statut et, s'il y en a un, son verdict sur l'écart. */
const readEngineOutputs = (rawOutputs: unknown) => {
  let status: SyncStatusMessage['status'] | null = null;
  let verdict: SyncDriftVerdict | null = null;
  if (!Array.isArray(rawOutputs)) return { status, verdict };
  for (const entry of rawOutputs as SyncEngineOutput[]) {
    if (entry?.type === 'status') status = entry.status;
    if (entry?.type === 'drift') verdict = entry;
  }
  return { status, verdict };
};

const roomRate = () => masterState?.playbackRate ?? 1;

const clearRateChange = () => {
  if (rateChangeTimer !== null) clearTimeout(rateChangeTimer);
  rateChangeTimer = null;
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
    const wasmEngine = new wasmModule.WatchPartySyncEngine();
    // Rattrape ce que la copie JavaScript a reçu pendant le chargement.
    wasmEngine.set_mode(mode);
    if (masterState) wasmEngine.ingest_master_state(masterState);
    for (const result of probeResults) wasmEngine.update_clock_offset(result);
    engine = wasmEngine;
    self.postMessage({ type: 'engine', implementation: 'wasm' } satisfies SyncEngineMessage);
  } catch {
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

const postGap = (seconds: number | null) => {
  const key = seconds === null ? 'none' : `${Math.round(seconds)}`;
  if (key === lastGapKey) return;
  lastGapKey = key;
  self.postMessage({
    type: 'gap',
    seconds: seconds === null ? null : Math.round(seconds * 10) / 10
  } satisfies FluidGapMessage);
};

const report = (position: number | null, ready: boolean) => {
  lastReport = { type: 'lossless-report', waiting, position, ready };
  self.postMessage(lastReport);
};

/** À l'arrêt : position et vidéo prête ou non, redites seulement quand elles changent. */
const reportStop = (position: number | null, ready: boolean) => {
  const moved = position === null || lastReport?.position == null
    ? position !== lastReport?.position
    : Math.abs(position - lastReport.position) >= 0.05;
  if (lastReport?.ready !== ready || moved) report(position, ready);
};

/** En retard : le salon s'arrête pour lui. Redit de temps en temps : un signalement perdu (reconnexion) le laisserait en retard sans que le salon le sache. */
const reportLate = (position: number, ready: boolean, now: number) => {
  if (waiting && now - lastWaitingReportAt <= 2000) return;
  waiting = true;
  lastWaitingReportAt = now;
  report(position, ready);
};

const markPlaced = () => {
  placed = true;
  resumeAt = null;
  self.postMessage({ type: 'placed' } satisfies SyncPlacedMessage);
};

/** Le prochain instantané replace le lecteur : sur le salon, ou à `position`. */
const placeAgain = (position: number | null = null) => {
  resumeAt = position;
  placed = false;
  placementSeeks = 0;
  lastHardSyncAt = 0;
};

/** Oublie tout ce qui suit le salon : nouveau mode, ou plus de mode. */
const resetFollow = () => {
  clearHold();
  placed = false;
  placementSeeks = 0;
  resumeAt = null;
  returning = false;
  waiting = false;
  lastReport = null;
  lastDriftReportAt = 0;
  detached = false;
  jumpUnconfirmed = false;
  postGap(null);
};

const resetEngine = () => {
  clearScheduledAction();
  clearRateChange();
  resetFollow();
  lastSnapshot = null;
  masterState = null;
  probeResults.length = 0;
  playerRate = 1;
  lastHardSyncAt = 0;
  lastPlayPauseAt = 0;
  engine.reset();
};

const applyRate = (rate: number) => {
  if (rate === playerRate || (rate !== roomRate() && Math.abs(rate - playerRate) < 0.005)) return;
  playerRate = rate;
  postCommand(rate === 1
    ? { type: 'command', action: 'resetPlaybackRate' }
    : { type: 'command', action: 'setPlaybackRate', value: rate });
};

/** Plus de correction : le lecteur revient à la vitesse du salon. */
const resetRate = () => applyRate(roomRate());

const setMode = (nextMode: SyncMode) => {
  mode = nextMode;
  clearScheduledAction();
  resetFollow();
  // Toujours envoyé : la page attend un statut pour savoir que le worker répond.
  const { status } = readEngineOutputs(engine.set_mode(nextMode));
  if (status) postStatus(status, { force: true });
  if (nextMode === 'classic') {
    playerRate = 1;
    postCommand({ type: 'command', action: 'resetPlaybackRate' });
    return;
  }
  resetRate();
};

const updateClockOffset = (result: SyncProbeResult) => {
  if (typeof result.clientReceivedAt !== 'number') return;
  probeResults.push(result);
  if (probeResults.length > CLOCK_SAMPLE_WINDOW) probeResults.shift();
  engine.update_clock_offset(result);
};

/** Temps (horloge locale) avant que la lecture du salon atteigne `position`. */
const msUntilRoomReaches = (position: number, nowMs: number) => {
  if (!masterState) return 0;
  return masterState.updatedAt - clockOffsetMs() + ((position - masterState.position) * 1000) / roomRate() - nowMs;
};

/** L'état du salon vaut déjà : un ordre planifié reçu d'avance n'est pas encore à suivre. */
const roomStateReached = () => !!masterState && Date.now() + clockOffsetMs() >= masterState.updatedAt;

/**
 * La fin chez l'hôte n'arrête pas les autres, qui vont au bout de leur vidéo :
 * la lecture du salon s'arrête d'elle-même à cette fin. Sinon elle avancerait
 * toujours, et un lecteur fini passerait pour de plus en plus en retard.
 */
const stopRoomAtEnd = ({ now, duration = Infinity }: LocalPlayerSnapshot) => {
  const serverNow = now + clockOffsetMs();
  if (!masterState?.isPlaying || !(masterState.position + ((serverNow - masterState.updatedAt) / 1000) * roomRate() > duration)) return;
  masterState = { ...masterState, position: duration, updatedAt: serverNow };
  engine.ingest_master_state(masterState);
};

/** Dernier état connu du lecteur, avancé jusqu'à maintenant s'il joue. */
const currentSnapshot = (): LocalPlayerSnapshot | null => {
  if (!lastSnapshot) return null;
  const now = Date.now();
  const elapsed = lastSnapshot.isPlaying ? ((now - lastSnapshot.now) / 1000) * lastSnapshot.playbackRate : 0;
  return { ...lastSnapshot, now, currentTime: lastSnapshot.currentTime + elapsed };
};

/**
 * Le saut de placement précédent charge encore : le relancer couperait ce
 * chargement, et la page n'aurait pas mesuré le temps de reprise qui lui sert à
 * viser plus loin.
 */
const placementLoading = (state: LocalPlayerSnapshot) =>
  placementSeeks > 0 && state.ready === false && state.now - lastHardSyncAt < MAX_SEEK_LOAD_SECONDS * 1000;

/** Lecteur à placer (arrivée, autre vidéo, « Rejoindre », retour) : il saute, une fois. */
const place = (state: LocalPlayerSnapshot, target: number) => {
  if (!masterState) return;
  clearHold();
  resetRate();
  if (state.now - lastHardSyncAt > 1200 && !placementLoading(state)) {
    lastHardSyncAt = state.now;
    placementSeeks += 1;
    postCommand({ type: 'command', action: 'seek', value: target });
  }
  if (masterState.isPlaying !== state.isPlaying && !state.ended && state.now - lastPlayPauseAt > 600) {
    lastPlayPauseAt = state.now;
    postCommand({ type: 'command', action: masterState.isPlaying ? 'play' : 'pause' });
  }
  postStatus('unstable');
};

// Synchro. Le salon joue et ce lecteur, arrêté, est à `state.currentTime` : il
// repart quand la lecture du salon y arrive. Le plus en retard repart donc à
// l'heure prévue, chacun des autres après exactement son avance, et tous se
// retrouvent ensemble. Le compte à rebours n'est affiché que s'il y a vraiment
// une avance à attendre.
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
  const roomStartsInMs = Math.max(0, masterState.updatedAt - clockOffsetMs() - now);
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

const scheduleAt = (event: ScheduledPlaybackEvent, run: () => void) => {
  const targetDelayMs = Math.max(0, event.scheduledAt - (Date.now() + clockOffsetMs()));
  const timer = self.setTimeout(() => {
    scheduledActionTimers.delete(timer);
    run();
  }, targetDelayMs);
  scheduledActionTimers.add(timer);
};

/** Saut voulu par un participant : tout le salon le suit. Son auteur y est déjà. */
const runScheduledSeek = (position: number) => {
  pendingSeeks = Math.max(0, pendingSeeks - 1);
  clearHold();
  const snapshot = currentSnapshot();
  if (snapshot && Math.abs(snapshot.currentTime - position) < PLACEMENT_SECONDS) return;
  postCommand({ type: 'command', action: 'seek', value: position, force: true });
};

const handleSynchroSchedule = (event: ScheduledPlaybackEvent) => {
  clearHold();
  lastReport = null;
  seekExpectedUntil = 0;
  // En pause pour lui seul : il reviendra au salon à la prochaine lecture.
  if (detached) return;

  if (event.action === 'play') {
    // Un saut encore à exécuter : le départ se calcule une fois le lecteur arrivé.
    const snapshot = currentSnapshot();
    if (placed && pendingSeeks === 0 && snapshot && !snapshot.isPlaying && !snapshot.ended) startOrHold(snapshot);
    return;
  }

  if (event.action === 'seek') pendingSeeks += 1;
  scheduleAt(event, () => {
    if (event.action === 'seek') {
      runScheduledSeek(event.position);
      return;
    }
    // Pause : chacun s'arrête là où il en est, sans saut. La reprise rattrapera les écarts.
    clearHold();
    postCommand({ type: 'command', action: 'pause' });
  });
};

const handleFluidSchedule = (event: ScheduledPlaybackEvent) => {
  seekExpectedUntil = 0;
  // Détaché : la personne regarde à son rythme, les gestes du salon ne la touchent pas.
  if (detached) return;
  if (event.action === 'seek') pendingSeeks += 1;
  scheduleAt(event, () => {
    if (event.action === 'seek') {
      runScheduledSeek(event.position);
      return;
    }
    const snapshot = currentSnapshot();
    lastPlayPauseAt = Date.now();
    // Lecture : chacun repart à l'heure prévue, d'où il est. Une vidéo finie
    // repartirait de 0 : elle reste finie.
    if (event.action === 'play') {
      if (!snapshot?.ended) postCommand({ type: 'command', action: 'play' });
      return;
    }
    // Pause : chacun s'arrête là où il est. En avance, il recule jusqu'à l'image
    // de la pause : il reverra une fraction de seconde, sans rien perdre.
    postCommand({ type: 'command', action: 'pause' });
    const ahead = snapshot ? snapshot.currentTime - event.position : 0;
    if (ahead > FLUID_PAUSE_REWIND_MIN_SECONDS && ahead < FLUID_PAUSE_REWIND_MAX_SECONDS) {
      postCommand({ type: 'command', action: 'seek', value: event.position, force: true });
    }
  });
};

const handleSynchroState = (state: LocalPlayerSnapshot, verdict: SyncDriftVerdict, status: SyncStatusMessage['status']) => {
  if (!masterState) return;
  const driftSeconds = verdict.seconds;

  if (detached) {
    postStatus(status);
    return;
  }

  // Écart donné au salon pour le tableau de l'hôte.
  if (state.now - lastDriftReportAt >= DRIFT_REPORT_INTERVAL_MS) {
    lastDriftReportAt = state.now;
    self.postMessage({ type: 'drift-report', seconds: Math.round(driftSeconds * 100) / 100 } satisfies DriftReportMessage);
  }

  // Lecteur à placer : il saute une fois. Ce n'est pas un passage manqué.
  if (!placed) {
    const target = resumeAt ?? verdict.expected;
    if (Math.abs(target - state.currentTime) >= PLACEMENT_SECONDS) {
      // Relancé : le salon l'attend sans tarder, là où il en était.
      if (resumeAt !== null && masterState.isPlaying && verdict.expected - target >= SYNCHRO_WAIT_SECONDS * roomRate()) {
        reportLate(target, false, state.now);
      }
      place(state, target);
      return;
    }
    markPlaced();
  }

  const ready = state.ready !== false;
  // Le salon l'attend jusqu'à ce que la suite soit chargée. Tant qu'il joue sans
  // l'avoir rejoint, le retard tient toujours : le salon va s'arrêter pour lui.
  if (waiting && ready && (!masterState.isPlaying || verdict.zone !== 'behind')) {
    waiting = false;
    report(state.currentTime, ready);
  }
  // À l'arrêt, sa position sert au salon pour caler la reprise, et le salon ne
  // repart pas tant que sa vidéo n'est pas prête.
  if (!state.isPlaying) reportStop(state.currentTime, ready);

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

  // Nettement en avance : il s'arrête et laisse le salon le rejoindre.
  if (verdict.zone === 'ahead') {
    resetRate();
    postCommand({ type: 'command', action: 'pause' });
    startOrHold({ ...state, isPlaying: false });
    return;
  }

  // Il joue au rythme du salon : une attente en cours n'a plus lieu d'être.
  clearHold();

  // En retard : pas de saut, le salon s'arrête pour lui.
  if (verdict.zone === 'behind') {
    resetRate();
    reportLate(state.currentTime, ready, state.now);
    postStatus('unstable');
    return;
  }

  applyRate(verdict.rate);
  postStatus(status);
};

const handleFluidState = (state: LocalPlayerSnapshot, verdict: SyncDriftVerdict, status: SyncStatusMessage['status']) => {
  if (!masterState) return;

  if (detached) {
    resetRate();
    postGap(verdict.seconds);
    postStatus(status);
    return;
  }

  if (!placed) {
    const givenUp = placementSeeks >= FLUID_PLACEMENT_ATTEMPTS && !placementLoading(state);
    const target = resumeAt ?? verdict.expected;
    if (Math.abs(target - state.currentTime) >= PLACEMENT_SECONDS && !givenUp) {
      place(state, target);
      return;
    }
    markPlaced();
  }

  // Filet de sécurité si un ordre s'est perdu : suivre la lecture ou la pause du
  // salon, une fois son heure venue.
  if (roomStateReached() && !state.ended && state.now - lastPlayPauseAt > 600 && masterState.isPlaying !== state.isPlaying) {
    lastPlayPauseAt = state.now;
    postCommand({ type: 'command', action: masterState.isPlaying ? 'play' : 'pause' });
  }

  // Loin du salon : la vitesse corrige, et la personne peut choisir de rejoindre.
  postGap(verdict.zone === 'away' ? verdict.seconds : null);
  applyRate(verdict.rate);
  postStatus(status);
};

const handleLocalState = (state: LocalPlayerSnapshot) => {
  if (state.ownSeek) {
    // Synchro, à l'arrêt : le salon ne repart pas tant que ce saut charge. Sa
    // position n'est un écart qu'une fois le saut fini (son `seeked` part au salon).
    if (mode === 'lossless' && !state.isPlaying && !detached) reportStop(placed ? state.currentTime : null, false);
    return;
  }
  lastSnapshot = state;
  playerRate = state.playbackRate;
  if (mode === 'classic') {
    const { status } = readEngineOutputs(engine.tick(state));
    if (status) postStatus(status);
    return;
  }
  if (pendingSeeks > 0 || Date.now() < seekExpectedUntil) return;
  if (jumpUnconfirmed) {
    // L'ordre de saut n'est pas venu : la page l'a jeté pendant un geste de ce
    // participant (lecture refusée, croisée avec le saut). Le lecteur se replace.
    jumpUnconfirmed = false;
    placeAgain();
  }

  stopRoomAtEnd(state);
  const { status, verdict } = readEngineOutputs(engine.tick(state));
  if (!verdict || !status) {
    if (status) postStatus(status);
    return;
  }
  if (mode === 'lossless') handleSynchroState(state, verdict, status);
  else handleFluidState(state, verdict, status);
};

const handleSchedule = (event: ScheduledPlaybackEvent) => {
  if (mode === 'classic') return;

  // Un saut ne lance ni n'arrête la lecture du salon.
  masterState = {
    isPlaying: event.action === 'seek'
      ? masterState?.isPlaying ?? false
      : event.action !== 'pause',
    position: event.position,
    updatedAt: event.scheduledAt,
    updatedBy: event.updatedBy,
    playbackRate: masterState?.playbackRate
  };
  engine.ingest_master_state(masterState);
  if (event.action === 'seek') {
    jumpUnconfirmed = false;
    resumeAt = null;
  }

  if (mode === 'lossless') handleSynchroSchedule(event);
  else handleFluidSchedule(event);
};

const handleMasterState = (state: PlaybackState, local = false) => {
  // Action de ce participant, datée par son horloge : ramenée à celle du serveur.
  // Elle remplace aussi un ordre planifié reçu avant elle et pas encore exécuté.
  if (local) clearScheduledAction();
  const previous = masterState;
  masterState = local
    ? { ...state, updatedAt: state.updatedAt + clockOffsetMs() }
    : state;
  if (local) lastLocalStateAt = Date.now();
  const followsJumps = !returning;
  if (!local) returning = false;
  if (mode !== 'classic' && !local && previous && followsJumps) {
    const previousAt = previous.isPlaying
      ? previous.position + (Math.max(0, masterState.updatedAt - previous.updatedAt) / 1000) * (previous.playbackRate ?? 1)
      : previous.position;
    if (Math.abs(masterState.position - previousAt) > PLACEMENT_SECONDS) {
      if (Date.now() - lastLocalStateAt < REFUSED_GESTURE_WINDOW_MS) {
        // Juste après un geste de ce participant, un état ailleurs est un refus
        // (geste croisé avec celui d'un autre) : le lecteur revient au salon, au
        // lieu de passer pour un retard que le salon attendrait.
        placeAgain();
      } else {
        // Le salon a sauté ailleurs : l'ordre de saut suit de près cet état.
        seekExpectedUntil = Date.now() + 1000;
        // Un saut ne lance ni n'arrête la lecture. Une lecture ou une pause
        // arrive avec l'image du clic, datée de l'heure prévue : elle semble
        // reculer du délai des ordres, sans qu'aucun saut soit à suivre.
        jumpUnconfirmed = masterState.isPlaying === previous.isPlaying;
      }
    }
  }
  engine.ingest_master_state(masterState);
  if (mode === 'lossless') {
    // Nouvel état du salon : l'attente calculée sur l'ancien ne vaut plus, et
    // la position à l'arrêt est à redonner (le serveur ne garde que les récentes).
    clearHold();
    lastReport = null;
  }
};

self.addEventListener('message', (event: MessageEvent<WatchPartySyncWorkerInput>) => {
  const message = event.data;

  switch (message.type) {
    case 'init':
      resetEngine();
      masterState = message.state || null;
      if (masterState) engine.ingest_master_state(masterState);
      void tryLoadWasmBundle();
      setMode(message.mode);
      break;
    case 'set-mode':
      setMode(message.mode);
      break;
    case 'master-state': {
      clearRateChange();
      const { state, local } = message;
      const delayMs = state.updatedAt - clockOffsetMs() - Date.now();
      // Nouvelle vitesse en pleine lecture : l'état vaut à partir de son heure.
      if (!local && mode !== 'classic' && delayMs > 0 && masterState?.isPlaying && state.isPlaying
        && (state.playbackRate ?? 1) !== roomRate()) {
        rateChangeTimer = self.setTimeout(() => {
          rateChangeTimer = null;
          handleMasterState(state);
        }, delayMs);
        break;
      }
      handleMasterState(state, local);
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
    case 'detach':
      // Pause ou saut pour soi : plus aucun ordre ni correction jusqu'au retour.
      if (mode === 'classic') break;
      detached = true;
      if (mode === 'lossless') {
        waiting = false;
        lastReport = null;
        self.postMessage({ type: 'lossless-report', waiting, position: null, ready: true, apart: true } satisfies LosslessReportMessage);
      }
      clearScheduledAction();
      clearHold();
      resetRate();
      break;
    case 'attach':
      detached = false;
      break;
    case 'resume':
      placeAgain(message.position);
      returning = true;
      break;
    case 'rejoin':
      // Synchro : de nouveau attendu par le salon, dès qu'il sera replacé.
      if (detached && mode === 'lossless') report(null, false);
      detached = false;
      placeAgain();
      seekExpectedUntil = 0;
      postGap(null);
      break;
    case 'source-changed':
      if (message.sameMedia) placeAgain(placed ? currentSnapshot()?.currentTime ?? null : resumeAt);
      else placeAgain();
      break;
    case 'reset':
      resetEngine();
      setMode('classic');
      break;
    default:
      break;
  }
});
