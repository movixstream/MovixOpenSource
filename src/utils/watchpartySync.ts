import { ParticipantSyncStatus, PlaybackState, ScheduledPlaybackEvent, SyncMode, SyncProbeResult } from './watchparty';

export const CLASSIC_HOST_INTERVAL_MS = 1000;

/** Modes qui passent par le worker : horloge calibrée et ordres planifiés. */
export const usesSyncEngine = (mode: SyncMode) => mode !== 'classic';

/*
 * Règles des deux modes, appliquées par le moteur (Rust/WASM, et sa copie
 * JavaScript `watchpartySyncEngine.ts`) selon l'écart avec le salon.
 *
 * Fluide (`pro`) : la lecture n'est jamais coupée ni sautée à cause des autres.
 * Sous `FLUID_DEAD_ZONE_SECONDS`, rien ; au-delà, la vitesse corrige en douceur
 * jusqu'à revenir sous `FLUID_SETTLE_SECONDS`. Au-delà de `FLUID_AWAY_SECONDS`,
 * la personne peut aussi choisir de rejoindre le salon.
 *
 * Synchro (`lossless`) : même image pour tous, rien de raté. Sous
 * `SYNCHRO_DEAD_ZONE_SECONDS`, rien ; jusqu'à une seconde, la vitesse corrige ;
 * plus en retard (`SYNCHRO_WAIT_SECONDS`), le salon l'attend ; plus en avance
 * (`SYNCHRO_HOLD_SECONDS`), il attend le salon sur place, sans limite.
 *
 * Un écart ne fait donc jamais sauter la vidéo tout seul. Un lecteur n'est placé
 * qu'à l'arrivée, au changement de vidéo, à « Rejoindre » et aux sauts du salon.
 *
 * Quand le salon a une autre vitesse que 1×, ces seuils comptent en temps réel
 * (écart divisé par la vitesse) et la correction s'applique autour d'elle.
 */
export const FLUID_DEAD_ZONE_SECONDS = 0.5;
export const FLUID_SETTLE_SECONDS = 0.1;
export const FLUID_GAIN = 0.06;
export const FLUID_MAX_RATE_DELTA = 0.03;
export const FLUID_AWAY_SECONDS = 5;
export const SYNCHRO_DEAD_ZONE_SECONDS = 0.05;
export const SYNCHRO_GAIN = 0.2;
export const SYNCHRO_MAX_RATE_DELTA = 0.05;
export const SYNCHRO_WAIT_SECONDS = 1;
export const SYNCHRO_HOLD_SECONDS = 1;
/** Écart sous lequel un lecteur qui arrive est considéré comme placé. */
export const PLACEMENT_SECONDS = 1;
/** Une attente plus courte ne mérite pas de compte à rebours. */
export const LOSSLESS_COUNTDOWN_MIN_SECONDS = 0.5;
/**
 * Avance chargée qu'il faut à un participant attendu pour repartir sans rebloquer.
 * Le serveur la relève pour qui bloque souvent le salon, jusqu'à 24 s.
 */
export const LOSSLESS_READY_BUFFER_SECONDS = 3;

/** Mesures d'horloge gardées ; la plus rapide (aller-retour le plus court) sert. */
export const CLOCK_SAMPLE_WINDOW = 8;
/** Mesures d'horloge à partir desquelles le moteur est calibré. */
export const CALIBRATED_SAMPLES = 3;
/** Horloge remesurée en continu : un réseau chargé à l'arrivée fausse les premières mesures. */
export const SYNC_RECALIBRATE_INTERVAL_MS = 30000;
/** Synchro : fréquence à laquelle chacun donne son écart au salon (tableau de l'hôte). */
export const DRIFT_REPORT_INTERVAL_MS = 2000;

/**
 * Aller-retour typique de ce participant, transmis au serveur pour régler le
 * délai des ordres planifiés. La médiane ignore un aller-retour isolé très lent.
 */
export const medianRttMs = (samples: number[]) => {
  if (samples.length === 0) return null;
  const sorted = [...samples].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return Math.round(sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2);
};

const HAVE_FUTURE_DATA = 3;
const HAVE_ENOUGH_DATA = 4;

/** Secondes déjà chargées à partir de `time`, sans trou. */
const bufferedAhead = (video: HTMLMediaElement, time: number) => {
  const { buffered } = video;
  for (let i = 0; i < buffered.length; i++) {
    if (time >= buffered.start(i) - 0.1 && time < buffered.end(i)) return buffered.end(i) - time;
  }
  return 0;
};

/**
 * Assez chargé pour repartir : le navigateur le dit, ou `requiredSeconds` d'avance
 * (ou la fin) le sont. Une exigence relevée par le serveur se compte sans l'avis
 * du navigateur, qui s'est déjà montré trop optimiste pour ce participant.
 */
export const isReadyToResume = (video: HTMLMediaElement, requiredSeconds = LOSSLESS_READY_BUFFER_SECONDS) => {
  // Vidéo finie : plus rien à charger, le salon n'a pas à l'attendre.
  if (video.ended) return true;
  if (video.readyState < HAVE_FUTURE_DATA) return false;
  if (video.readyState >= HAVE_ENOUGH_DATA && requiredSeconds <= LOSSLESS_READY_BUFFER_SECONDS) return true;
  const remaining = Number.isFinite(video.duration) ? video.duration - video.currentTime : Infinity;
  return bufferedAhead(video, video.currentTime) >= Math.min(requiredSeconds, remaining - 0.1);
};

/**
 * À la pause, l'hôte est arrêté sur une image précise : un écart gardé jusque-là
 * se retrouverait tel quel à la reprise. Au-delà, l'invité du mode classique s'y aligne.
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
  const elapsed = previous.isPlaying ? ((next.updatedAt - previous.updatedAt) / 1000) * (previous.playbackRate ?? 1) : 0;
  return Math.abs(next.position - (previous.position + elapsed)) > 1;
};

/**
 * Saut que le salon n'a pas ordonné, en cours : la vidéo cherche ailleurs que la
 * cible du dernier recalage du salon (`syncTarget`, `null` une fois arrivé).
 * Geste de la personne le plus souvent, parfois saut du lecteur lui-même.
 */
export const isOwnSeekInProgress = (video: HTMLMediaElement | null | undefined, syncTarget: number | null) =>
  !!video?.seeking && (syncTarget === null || Math.abs(video.currentTime - syncTarget) >= 1);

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
) => {
  const startedAt = performance.now();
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
    const seconds = (performance.now() - startedAt) / 1000 - replayed / (video.playbackRate || 1);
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
  /** Modes Fluide et Synchro : assez chargé pour repartir (voir `isReadyToResume`). */
  ready?: boolean;
  ended?: boolean;
  /** Durée de la vidéo : le salon ne va pas plus loin (voir `stopRoomAtEnd`). */
  duration?: number;
  /** Saut que le salon n'a pas ordonné, en cours (`isOwnSeekInProgress`) : sa position n'est pas un écart. */
  ownSeek?: boolean;
}

export interface SyncStatusMessage {
  type: 'status';
  status: ParticipantSyncStatus | 'classic' | 'calibrating';
}

export interface SyncCommandMessage {
  type: 'command';
  action: 'play' | 'pause' | 'seek' | 'setPlaybackRate' | 'resetPlaybackRate';
  /** Position d'un saut, ou vitesse de lecture. */
  value?: number;
  /**
   * Saut planifié (geste d'un participant) ou recul à l'image de la pause. En
   * Synchro, il vise l'image exacte, sans compenser le chargement.
   */
  force?: boolean;
}

export type SyncZone = 'sync' | 'rate' | 'behind' | 'ahead' | 'away';
/**
 * Verdict du moteur pour un instant : écart avec le salon (positif : en retard),
 * position du salon, zone de la règle qui s'applique et vitesse à viser.
 */
export interface SyncDriftVerdict {
  type: 'drift';
  seconds: number;
  expected: number;
  zone: SyncZone;
  rate: number;
}

/**
 * Fluide : écart avec le salon à afficher (positif : en retard), avec le bouton
 * « Rejoindre ». `null` : rien à afficher.
 */
export interface FluidGapMessage {
  type: 'gap';
  seconds: number | null;
}

/** Synchro : écart de ce lecteur à transmettre au serveur (tableau de l'hôte). */
export interface DriftReportMessage {
  type: 'drift-report';
  seconds: number;
}

export interface SyncEngineMessage {
  type: 'engine';
  implementation: 'js' | 'wasm';
}

/**
 * Synchro : à transmettre au salon. `waiting` dit que ce participant a
 * pris du retard et n'est pas encore prêt ; `position`, où il en est (à l'arrêt,
 * elle sert à caler la reprise ; `null` tant qu'il n'est pas placé) ; `ready`,
 * s'il peut partir sans bloquer ; `apart`, qu'il s'est mis en pause pour lui seul.
 */
export interface LosslessReportMessage {
  type: 'lossless-report';
  waiting: boolean;
  position: number | null;
  ready: boolean;
  apart?: boolean;
}

/**
 * Synchro : ce lecteur attend que le salon le rejoigne et repartira à
 * `until` (horloge de cet appareil). `null` : pas d'attente à afficher.
 */
export interface LosslessHoldMessage {
  type: 'hold';
  until: number | null;
}

/**
 * Modes Fluide et Synchro : ce lecteur a rejoint le salon. Calculé par le
 * worker, qui connaît le décalage d'horloge avec le serveur.
 */
export interface SyncPlacedMessage {
  type: 'placed';
}

export type WatchPartySyncWorkerOutput =
  | SyncStatusMessage
  | SyncCommandMessage
  | SyncEngineMessage
  | LosslessReportMessage
  | LosslessHoldMessage
  | SyncPlacedMessage
  | FluidGapMessage
  | DriftReportMessage;

export type WatchPartySyncWorkerInput =
  | { type: 'init'; mode: SyncMode; state?: PlaybackState | null }
  | { type: 'set-mode'; mode: SyncMode }
  | { type: 'master-state'; state: PlaybackState; local?: boolean }
  | { type: 'local-state'; state: LocalPlayerSnapshot }
  | { type: 'probe-result'; result: SyncProbeResult }
  | { type: 'schedule'; event: ScheduledPlaybackEvent }
  /** Ce lecteur quitte le fil du salon (pause ou saut pour soi) ; plus aucune correction. */
  | { type: 'detach' }
  /** Fluide : fin de la pause pour soi, la lecture suit de nouveau le salon d'où elle est. */
  | { type: 'attach' }
  /** Retour après une coupure ou un redémarrage : la lecture reprend à `position`, sans rejoindre le salon. */
  | { type: 'resume'; position: number }
  /** Revenir au salon : le lecteur s'y replace (bouton « Rejoindre », geste annulé en Synchro). */
  | { type: 'rejoin' }
  /** Autre source : le nouveau lecteur reprend là où était l'ancien ; autre titre, il est à placer sur le salon. */
  | { type: 'source-changed'; sameMedia: boolean }
  | { type: 'reset' };
