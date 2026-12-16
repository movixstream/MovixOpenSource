import { ParticipantSyncStatus, PlaybackState, ScheduledPlaybackEvent, SyncMode, SyncProbeResult } from './watchparty';

export const SYNC_PRO_HOST_INTERVAL_MS = 250;
export const CLASSIC_HOST_INTERVAL_MS = 1000;
export const SYNC_PRO_SOFT_THRESHOLD_SECONDS = 0.15;
export const SYNC_PRO_HARD_THRESHOLD_SECONDS = 1;
export const SYNC_PRO_MAX_RATE_DELTA = 0.05;

/** Modes qui passent par le worker : horloge calibrée et ordres planifiés. */
export const usesSyncEngine = (mode: SyncMode) => mode !== 'classic';

/**
 * Mode Sans perte. Un écart plus petit se rattrape en accélérant ou ralentissant
 * la vidéo, comme en Sync Pro. Un retard plus grand que `LOSSLESS_WAIT_SECONDS`
 * met le salon en pause pour ce participant ; une avance plus grande que
 * `LOSSLESS_HOLD_SECONDS` le fait attendre sur place. Au-delà de
 * `LOSSLESS_JUMP_SECONDS`, ce n'est plus un retard mais un lecteur à placer
 * (arrivée, autre vidéo) : il saute, une fois.
 */
export const LOSSLESS_WAIT_SECONDS = 1;
export const LOSSLESS_HOLD_SECONDS = 1;
export const LOSSLESS_JUMP_SECONDS = 10;
/** Une attente plus courte ne mérite pas de compte à rebours. */
export const LOSSLESS_COUNTDOWN_MIN_SECONDS = 0.5;
/** Avance chargée qu'il faut à un participant attendu pour repartir sans rebloquer. */
export const LOSSLESS_READY_BUFFER_SECONDS = 3;

const HAVE_FUTURE_DATA = 3;
const HAVE_ENOUGH_DATA = 4;

/** Secondes déjà chargées à partir de `time`, sans trou. */
export const bufferedAhead = (video: HTMLMediaElement, time: number) => {
  const { buffered } = video;
  for (let i = 0; i < buffered.length; i++) {
    if (time >= buffered.start(i) - 0.1 && time < buffered.end(i)) return buffered.end(i) - time;
  }
  return 0;
};

/** Assez chargé pour repartir : le navigateur le dit, ou quelques secondes d'avance (ou la fin) le sont. */
export const isReadyToResume = (video: HTMLMediaElement) => {
  if (video.readyState < HAVE_FUTURE_DATA) return false;
  if (video.readyState >= HAVE_ENOUGH_DATA) return true;
  const remaining = Number.isFinite(video.duration) ? video.duration - video.currentTime : Infinity;
  return bufferedAhead(video, video.currentTime) >= Math.min(LOSSLESS_READY_BUFFER_SECONDS, remaining - 0.1);
};

/**
 * À la pause, l'hôte est arrêté sur une image précise : un écart gardé jusque-là
 * se retrouverait tel quel à la reprise. Au-delà, l'invité s'y aligne (les deux modes).
 */
export const PAUSED_SYNC_THRESHOLD_SECONDS = 0.5;

/**
 * Écart toléré par le mode classique avant de recaler un invité. En lecture, la
 * position reçue a déjà l'âge du trajet réseau : un seuil serré ferait sauter
 * l'invité sans cesse.
 */
export const classicSyncThreshold = (hostIsPlaying: boolean) => (hostIsPlaying ? 1.5 : PAUSED_SYNC_THRESHOLD_SECONDS);

/**
 * Vrai saut dans la lecture de l'hôte, et non sa simple progression : les deux
 * états sont datés par le serveur. Un tel saut se suit même si l'invité charge encore.
 */
export const isTimelineJump = (previous: PlaybackState | null, next: PlaybackState) => {
  if (!previous) return true;
  const elapsed = previous.isPlaying ? (next.updatedAt - previous.updatedAt) / 1000 : 0;
  return Math.abs(next.position - (previous.position + elapsed)) > 1;
};

/**
 * Début de la plage déjà chargée qui contient `time` (avec une marge), sinon
 * `null`. Y sauter est alors immédiat, sans temps de reprise à compenser ni à mesurer.
 */
export const bufferedRangeStart = (video: HTMLMediaElement, time: number) => {
  const { buffered } = video;
  for (let i = 0; i < buffered.length; i++) {
    if (time >= buffered.start(i) && time < buffered.end(i) - 0.5) return buffered.start(i);
  }
  return null;
};

/** Au-delà, une reprise si lente n'est plus une mesure utile pour viser. */
export const MAX_SEEK_LOAD_SECONDS = 10;

/**
 * Temps qu'une vidéo en lecture met à repartir après un saut vers `target` :
 * temps écoulé, moins ce qu'elle a déjà rejoué au premier `timeupdate` après la
 * cible. Rend la fonction qui abandonne la mesure (pause, saut suivant). Un saut
 * ailleurs (placement du lecteur, geste) l'abandonne aussi : ce n'est plus ce
 * chargement-là qu'on chronomètre.
 */
export const measureSeekLoad = (
  video: HTMLMediaElement,
  target: number,
  onMeasured: (seconds: number) => void,
  now: () => number = () => performance.now(),
) => {
  const startedAt = now();
  const stop = () => {
    video.removeEventListener('timeupdate', onTimeUpdate);
    video.removeEventListener('pause', stop);
    video.removeEventListener('seeking', onSeeking);
  };
  const onSeeking = () => {
    if (Math.abs(video.currentTime - target) > 0.5) stop();
  };
  const onTimeUpdate = () => {
    const replayed = video.currentTime - target;
    if (video.seeking || replayed <= 0) return;
    stop();
    const seconds = (now() - startedAt) / 1000 - replayed;
    onMeasured(Math.min(MAX_SEEK_LOAD_SECONDS, Math.max(0, seconds)));
  };
  video.addEventListener('timeupdate', onTimeUpdate);
  video.addEventListener('pause', stop);
  video.addEventListener('seeking', onSeeking);
  return stop;
};

export interface LocalPlayerSnapshot {
  now: number;
  currentTime: number;
  isPlaying: boolean;
  playbackRate: number;
  /** Mode Sans perte : assez chargé pour repartir (voir `isReadyToResume`). */
  ready?: boolean;
  ended?: boolean;
}

export interface SyncStatusMessage {
  type: 'status';
  status: ParticipantSyncStatus | 'classic' | 'calibrating';
}

export interface SyncCommandMessage {
  type: 'command';
  action: 'play' | 'pause' | 'seek' | 'setPlaybackRate' | 'resetPlaybackRate';
  /** Position visée (saut, pause planifiée) ou vitesse de lecture. */
  value?: number;
  /**
   * Ordre planifié (action d'un participant, pause du serveur) : un saut se suit
   * même pendant un chargement, et l'hôte, référence de la lecture, l'applique.
   */
  force?: boolean;
}

export interface SyncEngineMessage {
  type: 'engine';
  implementation: 'js' | 'wasm';
}

/**
 * Mode Sans perte : à transmettre au salon. `waiting` dit que ce participant a
 * pris du retard et n'est pas encore prêt ; `position`, où il en est (à l'arrêt,
 * elle sert à caler la reprise) ; `ready`, s'il peut partir sans bloquer.
 */
export interface LosslessReportMessage {
  type: 'lossless-report';
  waiting: boolean;
  position: number;
  ready: boolean;
}

/**
 * Mode Sans perte : ce lecteur attend que le salon le rejoigne et repartira à
 * `until` (horloge de cet appareil). `null` : pas d'attente à afficher.
 */
export interface LosslessHoldMessage {
  type: 'hold';
  until: number | null;
}

/**
 * Mode Sans perte : ce lecteur a rejoint le salon. Calculé par le worker, qui
 * connaît le décalage d'horloge avec le serveur.
 */
export interface LosslessPlacedMessage {
  type: 'placed';
}

export type WatchPartySyncWorkerOutput =
  | SyncStatusMessage
  | SyncCommandMessage
  | SyncEngineMessage
  | LosslessReportMessage
  | LosslessHoldMessage
  | LosslessPlacedMessage;

export type WatchPartySyncWorkerInput =
  | { type: 'init'; mode: SyncMode; state?: PlaybackState | null }
  | { type: 'set-mode'; mode: SyncMode }
  | { type: 'master-state'; state: PlaybackState; local?: boolean }
  | { type: 'local-state'; state: LocalPlayerSnapshot }
  | { type: 'probe-result'; result: SyncProbeResult }
  | { type: 'schedule'; event: ScheduledPlaybackEvent }
  | { type: 'reset' };

export const clampPlaybackRate = (rate: number) => {
  return Math.max(1 - SYNC_PRO_MAX_RATE_DELTA, Math.min(1 + SYNC_PRO_MAX_RATE_DELTA, rate));
};
