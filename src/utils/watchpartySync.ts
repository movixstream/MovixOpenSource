import { ParticipantSyncStatus, PlaybackState, ScheduledPlaybackEvent, SyncMode, SyncProbeResult } from './watchparty';

export const SYNC_PRO_HOST_INTERVAL_MS = 250;
export const CLASSIC_HOST_INTERVAL_MS = 1000;
export const SYNC_PRO_SOFT_THRESHOLD_SECONDS = 0.15;
export const SYNC_PRO_HARD_THRESHOLD_SECONDS = 1;
export const SYNC_PRO_MAX_RATE_DELTA = 0.05;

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
    const seconds = (performance.now() - startedAt) / 1000 - replayed;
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
}

export interface SyncStatusMessage {
  type: 'status';
  status: ParticipantSyncStatus | 'classic' | 'calibrating';
}

export interface SyncCommandMessage {
  type: 'command';
  action: 'play' | 'pause' | 'seek' | 'setPlaybackRate' | 'resetPlaybackRate';
  value?: number;
  /** Saut décidé par l'hôte (ordre planifié), à suivre même pendant un chargement. */
  force?: boolean;
}

export interface SyncEngineMessage {
  type: 'engine';
  implementation: 'js' | 'wasm';
}

export type WatchPartySyncWorkerOutput =
  | SyncStatusMessage
  | SyncCommandMessage
  | SyncEngineMessage;

export type WatchPartySyncWorkerInput =
  | { type: 'init'; mode: SyncMode; state?: PlaybackState | null }
  | { type: 'set-mode'; mode: SyncMode }
  | { type: 'master-state'; state: PlaybackState }
  | { type: 'local-state'; state: LocalPlayerSnapshot }
  | { type: 'probe-result'; result: SyncProbeResult }
  | { type: 'schedule'; event: ScheduledPlaybackEvent }
  | { type: 'reset' };

export const clampPlaybackRate = (rate: number) => {
  return Math.max(1 - SYNC_PRO_MAX_RATE_DELTA, Math.min(1 + SYNC_PRO_MAX_RATE_DELTA, rate));
};
