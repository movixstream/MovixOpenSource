// Fusion de l'historique serveur d'un titre (GET /api/history/title) avec le
// stockage local, pour les fiches film et série. Règle du contrat : le local
// gagne ; le serveur comble seulement ce qui manque (positions exactes d'un
// autre appareil, estimés des lecteurs web, marques « Déjà vu »). Exception :
// l'épisode à reprendre d'une série, le plus récent des deux. En mode animé,
// les numéros du serveur (anime-sama) ne s'appliquent pas aux épisodes TMDB
// de la fiche.
// Module pur (imports de types seulement), testé par node --test.

import type { TitleHistory, TitleHistoryEpisode } from '../services/historyService';

/** Seuils de reprise de la fiche film (inchangés) : plus de 30 s vues, moins de 95 %. */
const RESUME_MIN_SECONDS = 30;
const RESUME_MAX_PERCENT = 95;

const positive = (value: number | null | undefined): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0;

// --- Film -------------------------------------------------------------------------

/**
 * « Vu » connu seulement du serveur, montré À CÔTÉ du bouton ou de la coche
 * (qui ne posent et ne retirent que la marque locale) : `estimated` = un
 * lecteur web le dit, `otherDevice` = marque ou lecture d'un autre appareil.
 */
export type ServerWatched = 'estimated' | 'otherDevice' | null;

/** progress_ local fini (95 % ou plus), comme le seuil de reprise de la fiche. */
export function localProgressFinished(raw: string | null): boolean {
  try {
    const value = raw ? JSON.parse(raw) : null;
    return positive(value?.position) && positive(value?.duration) && (value.position / value.duration) * 100 >= RESUME_MAX_PERCENT;
  } catch {
    return false;
  }
}

/**
 * Bouton « Vu » d'un film : allumé par la marque locale seule. Si seul le
 * serveur dit le film vu (et pas une position finie de cet appareil), une
 * indication à part : « Vu (estimé) » ou « Vu sur un autre appareil ».
 */
export function movieWatchedState(
  localWatched: boolean,
  localFinished: boolean,
  server: TitleHistory | null,
): { toggleOn: boolean; serverWatched: ServerWatched } {
  if (localWatched) return { toggleOn: true, serverWatched: null };
  if (localFinished || server?.status !== 'finished') return { toggleOn: false, serverWatched: null };
  return { toggleOn: false, serverWatched: !server.markedWatched && server.estimated ? 'estimated' : 'otherDevice' };
}

export interface ResumePoint {
  position: number;
  duration: number;
  estimated: boolean;
  fromServer: boolean;
}

const resumable = (position: number, duration: number) =>
  position > RESUME_MIN_SECONDS && (position / duration) * 100 < RESUME_MAX_PERCENT;

/**
 * Reprise d'un film : la position locale si elle existe (même finie : elle
 * gagne, et une position finie ne propose pas de reprise), sinon celle du
 * serveur, exacte ou estimée, avec les mêmes seuils.
 */
export function movieResume(
  local: { position: number; duration: number } | null,
  server: TitleHistory | null,
): ResumePoint | null {
  if (local && positive(local.position) && positive(local.duration)) {
    return resumable(local.position, local.duration)
      ? { position: local.position, duration: local.duration, estimated: false, fromServer: false }
      : null;
  }
  if (!server || !positive(server.position) || !positive(server.duration)) return null;
  return resumable(server.position, server.duration)
    ? { position: server.position, duration: server.duration, estimated: server.estimated, fromServer: true }
    : null;
}

// --- Série : épisodes ------------------------------------------------------------------

/** Épisodes du serveur par « saison:épisode » ; vide en mode animé (numérotation différente). */
export function serverEpisodeMap(server: TitleHistory | null): Map<string, TitleHistoryEpisode> {
  const map = new Map<string, TitleHistoryEpisode>();
  if (!server || server.animeMode) return map;
  for (const entry of server.episodes) map.set(`${entry.season}:${entry.episode}`, entry);
  return map;
}

/**
 * Série marquée « Déjà vu » en entier : le serveur ne détaille pas ses
 * épisodes, chacun compte comme vu. Hors mode animé (numérotation différente).
 */
export function seriesFullyMarked(server: TitleHistory | null): boolean {
  return Boolean(server && server.mediaType === 'tv' && server.markedWatched && !server.animeMode);
}

/** Seuil « épisode vu » de l'onglet pour une progression exacte. */
const EPISODE_WATCHED_PERCENT = 85;

/**
 * Barre et coche d'un épisode. Barre : progression locale d'abord, sinon
 * serveur. Coche (`watched`) : la marque locale seule. `serverWatched` :
 * indication à part quand seul le serveur dit l'épisode vu (estimé, marque
 * ou lecture d'un autre appareil, série entière marquée), sauf si la
 * progression locale le montre déjà. Durée ≤ 0 = inconnue.
 */
export function mergeEpisode(
  local: { percent: number; hasProgress: boolean; watched: boolean },
  server: TitleHistoryEpisode | undefined,
  seriesMarked = false,
): { percent: number; hasProgress: boolean; watched: boolean; serverWatched: ServerWatched; estimated: boolean } {
  const localSeen = local.watched || (local.hasProgress && local.percent >= EPISODE_WATCHED_PERCENT);
  let serverWatched: ServerWatched = null;
  if (!localSeen) {
    if (seriesMarked) serverWatched = 'otherDevice';
    else if (server?.watched) serverWatched = server.estimated && !server.marked ? 'estimated' : 'otherDevice';
  }
  if (local.hasProgress || !server || !positive(server.position) || !positive(server.duration)) {
    return { percent: local.percent, hasProgress: local.hasProgress, watched: local.watched, serverWatched, estimated: false };
  }
  const percent = Math.min(100, Math.round((server.position / server.duration) * 100));
  return { percent, hasProgress: percent > 0, watched: local.watched, serverWatched, estimated: server.estimated };
}

// --- Série : reprise ---------------------------------------------------------------------

export interface SeriesResume {
  seasonNumber: number;
  episodeNumber: number;
  position: number;
  duration: number;
  hasProgress: boolean;
  /** Dernière activité (ms) ; 0 si inconnue. */
  updatedAt: number;
}

interface SeriesResumeContext {
  pageAnimeMode: boolean;
  /** Épisodes affichés et déjà diffusés, triés par saison (`sa`) puis numéro (`epi`). */
  availableEpisodes: ReadonlyArray<{ sa: number; epi: number }>;
  defaultStartSeason: number;
}

type SourcedResume = SeriesResume & { estimated: boolean; fromServer: boolean };

/**
 * Fin d'un épisode : le lecteur n'enregistre rien dans les 30 dernières
 * secondes, la dernière position d'un épisode vu jusqu'au bout en est donc à
 * peine plus loin ; sous 10 min, elle n'atteint jamais 95 %.
 */
const END_SECONDS = 35;

/**
 * Épisode à reprendre déjà fini. Une position exacte décide seule : un épisode
 * marqué « Vu » puis revu en partie se reprend. Sinon, épisode du serveur
 * marqué ou estimé vu.
 */
function episodeFinished(resume: SourcedResume, server: TitleHistory | null): boolean {
  if (!resume.estimated && positive(resume.position) && positive(resume.duration)) {
    return (resume.position / resume.duration) * 100 >= RESUME_MAX_PERCENT || resume.duration - resume.position <= END_SECONDS;
  }
  const entry = resume.fromServer
    ? server?.episodes.find((item) => item.season === resume.seasonNumber && item.episode === resume.episodeNumber)
    : undefined;
  return Boolean(entry?.watched);
}

/** Le plus récent du stockage local et de l'épisode courant du serveur (voir seriesResume). */
function latestResume(local: SeriesResume, server: TitleHistory | null, context: SeriesResumeContext): SourcedResume {
  const keepLocal = { ...local, estimated: false, fromServer: false };
  if (!server) return keepLocal;
  const { season, episode } = server;
  if (season === null || episode === null || season < 0 || episode < 1) return keepLocal;
  if (server.animeMode !== context.pageAnimeMode) return keepLocal;
  if (!context.pageAnimeMode && context.availableEpisodes.length > 0
    && !context.availableEpisodes.some(({ sa, epi }) => sa === season && epi === episode)) return keepLocal;
  const hasPosition = positive(server.position) && positive(server.duration);
  const updatedAt = Date.parse(server.lastWatchedAt ?? '') || 0;
  if (local.hasProgress) {
    if (!(updatedAt > local.updatedAt)) return keepLocal;
    // Même épisode : seule une position exacte du serveur remplace la position locale.
    if ((!hasPosition || server.estimated) && season === local.seasonNumber && episode === local.episodeNumber) return keepLocal;
  }
  return {
    seasonNumber: season,
    episodeNumber: episode,
    position: hasPosition ? (server.position as number) : 0,
    duration: hasPosition ? (server.duration as number) : 0,
    hasProgress: hasPosition,
    updatedAt,
    estimated: hasPosition && server.estimated,
    fromServer: true,
  };
}

/**
 * Épisode à reprendre : le plus récent du stockage local et de l'épisode
 * courant du serveur, celui-ci seulement si sa numérotation est celle de la
 * fiche (même mode animé) et, hors animé, s'il est affiché et diffusé. À
 * égalité ou sans date du serveur, le local. Épisode fini (hors animé) : le
 * suivant de la liste affichée (`next`) ; au dernier, on y reste.
 */
export function seriesResume(
  local: SeriesResume,
  server: TitleHistory | null,
  context: SeriesResumeContext,
): SourcedResume & { next: boolean } {
  const resume = latestResume(local, server, context);
  const next = context.pageAnimeMode || !episodeFinished(resume, server)
    ? undefined
    : context.availableEpisodes.find(({ sa, epi }) => sa > resume.seasonNumber || (sa === resume.seasonNumber && epi > resume.episodeNumber));
  if (!next) return { ...resume, next: false };
  return { ...resume, seasonNumber: next.sa, episodeNumber: next.epi, position: 0, duration: 0, hasProgress: false, estimated: false, next: true };
}

// --- Série : stockage local ---------------------------------------------------------------

type ContinueWatchingTvEntry = {
  id: number;
  currentEpisode?: { season: number; episode: number };
  lastAccessed?: string;
};

interface LocalEpisode {
  season: number;
  episode: number;
  timestamp: number;
  position: number;
  duration: number;
}

const readProgress = (value: string | null): { position: number; duration: number; timestamp: number } | null => {
  if (!value) return null;
  try {
    const data = JSON.parse(value);
    return {
      position: Number(data.position) || 0,
      duration: Number(data.duration) || 0,
      timestamp: data.timestamp ? Date.parse(data.timestamp) : NaN,
    };
  } catch {
    return null;
  }
};

/**
 * Dernier épisode regardé d'après le stockage local : l'entrée
 * `continueWatching` (datée de sa dernière ouverture ou lecture, la plus
 * récente) et toutes les clés `progress_tv_<id>_s<S>_e<E>`, la plus récente
 * l'emporte.
 */
export function latestLocalEpisode(id: string, storage: Pick<Storage, 'getItem' | 'key' | 'length'>): LocalEpisode | null {
  let latest: LocalEpisode | null = null;
  const consider = (candidate: LocalEpisode) => {
    if (!Number.isFinite(candidate.season) || !Number.isFinite(candidate.episode)) return;
    if (candidate.season <= 0 || candidate.episode <= 0) return;
    if (!Number.isFinite(candidate.timestamp)) return;
    if (!latest || candidate.timestamp > latest.timestamp) latest = candidate;
  };

  const continueWatching = JSON.parse(storage.getItem('continueWatching') || '{"movies": [], "tv": []}') as {
    tv?: ContinueWatchingTvEntry[];
  };
  const entry = Array.isArray(continueWatching.tv)
    ? continueWatching.tv.find((show) => show.id === parseInt(id))
    : undefined;
  if (entry?.currentEpisode) {
    const season = Number(entry.currentEpisode.season);
    const episode = Number(entry.currentEpisode.episode);
    const progress = Number.isFinite(season) && Number.isFinite(episode)
      ? readProgress(storage.getItem(`progress_tv_${id}_s${season}_e${episode}`))
      : null;
    const accessed = entry.lastAccessed ? Date.parse(entry.lastAccessed) : NaN;
    consider({
      season,
      episode,
      // Aucune date lisible : -Infinity, écarté.
      timestamp: Math.max(...[accessed, progress?.timestamp ?? NaN].filter(Number.isFinite)),
      position: progress?.position ?? 0,
      duration: progress?.duration ?? 0,
    });
  }

  const prefix = `progress_tv_${id}_s`;
  for (let i = 0; i < storage.length; i++) {
    const key = storage.key(i);
    if (!key || !key.startsWith(prefix)) continue;
    const match = key.match(/^progress_tv_\d+_s(\d+)_e(\d+)$/);
    if (!match) continue;
    const progress = readProgress(storage.getItem(key));
    if (!progress || !Number.isFinite(progress.timestamp)) continue;
    consider({ season: Number(match[1]), episode: Number(match[2]), ...progress });
  }
  return latest;
}

/**
 * Valeur `progress_*` à écrire avant d'ouvrir le lecteur, qui ne lit que le
 * stockage local : seulement une position exacte venue du serveur (le temps
 * d'un lecteur web n'est pas une position).
 */
export function seedProgress(resume: ResumePoint, timestamp: string): string | null {
  if (!resume.fromServer || resume.estimated || !positive(resume.position) || !positive(resume.duration)) return null;
  return JSON.stringify({ position: resume.position, timestamp, duration: resume.duration });
}

/**
 * Série : la reprise du serveur, datée du serveur, remplace aussi une valeur
 * locale (`current`) plus ancienne. Sans date du serveur (API plus
 * ancienne) : seulement une clé absente, datée de `now`.
 */
export function seedEpisodeProgress(resume: ResumePoint & { updatedAt: number }, current: string | null, now: string): string | null {
  if (current && !(resume.updatedAt > (readProgress(current)?.timestamp ?? NaN))) return null;
  return seedProgress(resume, resume.updatedAt > 0 ? new Date(resume.updatedAt).toISOString() : now);
}
