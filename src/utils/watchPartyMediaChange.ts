import axios from 'axios';
import type { NavigateFunction } from 'react-router-dom';
import { TMDB_API_KEY, TMDB_API_URL } from '../config/config';
import { getTmdbLanguage } from '../i18n';
import { getTvmazeSeasonsOverride } from '../services/tvmazeEpisodeList';
import { encodeId } from './idEncoder';

/**
 * Changement de contenu d'une watch party.
 *
 * Les sources d'un film ou d'un épisode ne se résolvent que sur sa page de
 * lecture. L'hôte y passe donc ; dès que la source se lit, le lecteur le ramène
 * dans le salon avec les sources trouvées, que le salon envoie à tous.
 */
const STORAGE_KEY = 'watchPartyMediaChange';
// Même délai que la place gardée par défaut par le serveur
// (WATCHPARTY_HOST_AWAY_GRACE_MS) : au-delà, un changement abandonné ne
// détourne plus le lecteur vers le salon.
const MAX_AGE_MS = 5 * 60 * 1000;

export interface MediaChangeTarget {
  mediaType: 'movie' | 'tv';
  mediaId: string;
  seasonNumber?: number;
  episodeNumber?: number;
}

interface PendingMediaChange {
  roomId: string;
  target: MediaChangeTarget;
  startedAt: number;
  media?: unknown;
}

const read = (): PendingMediaChange | null => {
  try {
    const pending = JSON.parse(sessionStorage.getItem(STORAGE_KEY) || 'null') as PendingMediaChange | null;
    return pending && Date.now() - pending.startedAt < MAX_AGE_MS ? pending : null;
  } catch {
    return null;
  }
};

const write = (pending: PendingMediaChange | null): void => {
  try {
    if (pending) sessionStorage.setItem(STORAGE_KEY, JSON.stringify(pending));
    else sessionStorage.removeItem(STORAGE_KEY);
  } catch {
    // sessionStorage indisponible : le changement ne peut pas aboutir.
  }
};

export const startMediaChange = (roomId: string, target: MediaChangeTarget): void =>
  write({ roomId, target, startedAt: Date.now() });

export const watchPathFor = ({ mediaType, mediaId, seasonNumber, episodeNumber }: MediaChangeTarget): string =>
  mediaType === 'movie'
    ? `/watch/movie/${encodeId(mediaId)}`
    : `/watch/tv/${encodeId(mediaId)}/s/${seasonNumber}/e/${episodeNumber}`;

// État de navigation que le salon pose sur la page de lecture où il envoie l'hôte.
export const FROM_ROOM_STATE_KEY = 'watchPartyRoomId';

/**
 * Retour au salon depuis la page de lecture. Si le salon y a mené, on recule
 * d'une page : l'historique redevient celui d'avant le changement. Aller vers le
 * salon ajouterait une entrée par changement, que « Retour » et « Quitter »
 * rouvriraient en coupant puis rouvrant la connexion de l'hôte.
 */
export const returnToRoom = (navigate: NavigateFunction, roomId: string, locationState: unknown): void => {
  const fromRoom = (locationState as Record<string, unknown> | null)?.[FROM_ROOM_STATE_KEY];
  if (fromRoom === roomId) navigate(-1);
  else navigate(`/watchparty/room/${roomId}`, { replace: true });
};

/** Salon dont l'hôte est parti choisir un contenu, tant qu'il ne l'a pas trouvé. */
export const pendingMediaChangeRoom = (): string | null => {
  const pending = read();
  return pending && !pending.media ? pending.roomId : null;
};

/** Salon qui attend le contenu en cours de lecture, si l'hôte est venu le chercher. */
export const mediaChangeRoomFor = (playing: {
  movieId?: string;
  tvShowId?: string;
  seasonNumber?: number;
  episodeNumber?: number;
}): string | null => {
  const pending = read();
  if (!pending || pending.media) return null;
  const { target } = pending;
  const matches = target.mediaType === 'movie'
    ? target.mediaId === playing.movieId
    : target.mediaId === playing.tvShowId
      && target.seasonNumber === playing.seasonNumber
      && target.episodeNumber === playing.episodeNumber;
  return matches ? pending.roomId : null;
};

export const completeMediaChange = (media: unknown): void => {
  const pending = read();
  if (pending) write({ ...pending, media });
};

/** L'hôte revient dans ce salon avec le contenu choisi, pas encore envoyé. */
export const hasChosenMedia = (roomId: string): boolean => {
  const pending = read();
  return !!pending && pending.roomId === roomId && pending.media !== undefined;
};

/** Retire le changement en cours de ce salon et rend le média choisi, s'il y en a un. */
export const takeMediaChange = (roomId: string): unknown => {
  const pending = read();
  if (!pending || pending.roomId !== roomId) return null;
  write(null);
  return pending.media ?? null;
};

export interface NextEpisode {
  seasonNumber: number;
  episodeNumber: number;
  name?: string;
  overview?: string;
  still_path?: string | null;
  vote_average?: number;
}

const fetchEpisode = async (showId: string, season: number, episode: number) => {
  // Liste TVmaze active : elle seule sait si l'épisode existe, comme sur la page de lecture.
  const tvmazeSeasons = await getTvmazeSeasonsOverride(showId);
  if (tvmazeSeasons) return tvmazeSeasons[season]?.find((item) => item.episode_number === episode) ?? null;
  try {
    const { data } = await axios.get(`${TMDB_API_URL}/tv/${showId}/season/${season}/episode/${episode}`, {
      params: { api_key: TMDB_API_KEY, language: getTmdbLanguage() },
    });
    return data;
  } catch {
    return null;
  }
};

/** Épisode suivant : le prochain de la saison, sinon le premier de la saison suivante. */
export const findNextEpisode = async (showId: string, season: number, episode: number): Promise<NextEpisode | null> => {
  for (const [seasonNumber, episodeNumber] of [[season, episode + 1], [season + 1, 1]]) {
    const found = await fetchEpisode(showId, seasonNumber, episodeNumber);
    if (found) {
      const { name, overview, still_path, vote_average } = found;
      return { seasonNumber, episodeNumber, name, overview, still_path, vote_average };
    }
  }
  return null;
};
