import { useEffect, useState } from 'react';
import { settleStoredSeries } from '@/components/profile/seriesMarks';
import { applyValues, leaveWatchlist, seenEpisodes, unmarkEpisode, unmarkTitle } from '@/components/profile/watchMarks';
import type { DetailsStoredMedia } from '../storedLists';

export interface TvWatchStatus {
  watchlist: boolean;
  favorite: boolean;
  watched: boolean;
  /** Épisodes marqués, par clé `s1e1`. */
  episodeWatchlist: Record<string, boolean>;
  episodeWatched: Record<string, boolean>;
}

type SeriesStatus = 'watchlist' | 'favorite' | 'watched';
type EpisodeStatus = 'episodeWatchlist' | 'episodeWatched';

/** Listes locales de la série (les favoris s'écrivent `favorites_tv`). */
const SERIES_KEYS: Record<SeriesStatus, string> = {
  watchlist: 'watchlist_tv',
  favorite: 'favorites_tv',
  watched: 'watched_tv',
};

const EMPTY_STATUS: TvWatchStatus = { watchlist: false, favorite: false, watched: false, episodeWatchlist: {}, episodeWatched: {} };

const readLocal = (key: string) => localStorage.getItem(key);

/** Le stockage écrit les épisodes `S1E1`, la page les lit `s1e1`. */
const lowerCaseKeys = (episodes: Record<string, boolean>) => {
  const result: Record<string, boolean> = {};
  for (const key of Object.keys(episodes)) result[key.toLowerCase()] = episodes[key];
  return result;
};

function readTvWatchStatus(id: string): TvWatchStatus {
  const status: TvWatchStatus = { ...EMPTY_STATUS };
  try {
    const has = (key: string) => (JSON.parse(localStorage.getItem(key) || '[]') as DetailsStoredMedia[])
      .some((item) => item.id === Number(id));
    status.watchlist = has(SERIES_KEYS.watchlist);
    status.favorite = has(SERIES_KEYS.favorite);
    status.watched = has(SERIES_KEYS.watched);
    status.episodeWatchlist = lowerCaseKeys(JSON.parse(localStorage.getItem(`watchlist_episodes_tv_${id}`) || '{}'));
    status.episodeWatched = lowerCaseKeys(Object.fromEntries([...seenEpisodes(readLocal, Number(id))].map((name) => [name, true])));
  } catch (error) {
    console.error('Error loading watch status from localStorage:', error);
  }
  return status;
}

/** Marque ou démarque un épisode (`s1e1`) dans le stockage local. */
function persistEpisode(id: string, type: EpisodeStatus, episodeKey: string, value: boolean): boolean {
  const [season, episode] = episodeKey.replace('s', '').split('e');
  const storageEpisodeKey = `S${parseInt(season, 10)}E${parseInt(episode, 10)}`;
  const storageKey = `${type === 'episodeWatchlist' ? 'watchlist' : 'watched'}_episodes_tv_${id}`;
  try {
    if (type === 'episodeWatched' && !value) {
      applyValues(localStorage, unmarkEpisode(readLocal, Number(id), { season: parseInt(season, 10), episode: parseInt(episode, 10) }));
      return true;
    }
    const episodes = JSON.parse(localStorage.getItem(storageKey) || '{}');
    if (value) episodes[storageEpisodeKey] = true;
    else delete episodes[storageEpisodeKey];
    localStorage.setItem(storageKey, JSON.stringify(episodes));
    return true;
  } catch (error) {
    console.error(`Error updating ${type} in localStorage:`, error);
    return false;
  }
}

/** Une série vue ou commencée quitte « À voir » tout de suite, sans attendre la réponse du serveur. */
function dropFromWatchlist(id: string): Partial<TvWatchStatus> {
  applyValues(localStorage, leaveWatchlist(readLocal, 'tv', Number(id)));
  return { watchlist: false, episodeWatchlist: {} };
}

/** Ajoute ou retire la série d'une liste locale. */
function persistSeries(id: string, show: { name: string; poster_path: string }, type: SeriesStatus, value: boolean): boolean {
  const storageKey = SERIES_KEYS[type];
  try {
    if (type === 'watched' && !value) {
      applyValues(localStorage, unmarkTitle(readLocal, 'tv', Number(id))?.after ?? {});
      return true;
    }
    let list = JSON.parse(localStorage.getItem(storageKey) || '[]');
    if (!Array.isArray(list)) list = [];
    if (value) {
      if (!list.some((media: DetailsStoredMedia) => media.id === Number(id))) {
        list.push({ id: Number(id), type: 'tv', title: show.name, poster_path: show.poster_path, addedAt: new Date().toISOString() });
        localStorage.setItem(storageKey, JSON.stringify(list));
      }
    } else {
      localStorage.setItem(storageKey, JSON.stringify(list.filter((media: DetailsStoredMedia) => media.id !== Number(id))));
    }
    return true;
  } catch (error) {
    console.error(`Error updating ${type} in localStorage:`, error);
    return false;
  }
}

/** Listes locales de la série et de ses épisodes (à voir, favoris, vus). */
export function useTvWatchStatus(id: string | null, tvShow: { name: string; poster_path: string } | null) {
  const [watchStatus, setWatchStatus] = useState<TvWatchStatus>(EMPTY_STATUS);

  // Une série et ses épisodes restent d'accord, dans les deux sens.
  const settle = async () => {
    const changed = await settleStoredSeries({ id: Number(id), title: tvShow?.name ?? '', posterPath: tvShow?.poster_path ?? null });
    if (changed) window.dispatchEvent(new CustomEvent('sync_storage_updated'));
  };

  useEffect(() => {
    if (!id) return;
    const readStored = () => setWatchStatus(readTvWatchStatus(id));
    readStored();
    // Marque d'avant ses épisodes, ou épisode sorti depuis.
    if (readTvWatchStatus(id).watched) void settle();
    // « Vu » posé par le serveur après l'ouverture de la fiche.
    window.addEventListener('sync_storage_updated', readStored);
    return () => window.removeEventListener('sync_storage_updated', readStored);
  }, [id]);

  const toggleSeries = (type: SeriesStatus) => {
    const value = !watchStatus[type];
    // Fiche pas encore chargée : l'état seul change.
    if (id && tvShow && !persistSeries(id, tvShow, type, value)) return;
    const unmarked = type === 'watched' && !value;
    const left = id && type === 'watched' && value ? dropFromWatchlist(id) : {};
    setWatchStatus((previous) => ({ ...previous, ...left, [type]: value, ...(unmarked ? { episodeWatched: {} } : {}) }));
    if (type === 'watched') void settle();
  };

  const toggleEpisode = (type: EpisodeStatus, episodeKey: string) => {
    const value = !watchStatus[type][episodeKey];
    if (id && !persistEpisode(id, type, episodeKey, value)) return;
    const unmarked = type === 'episodeWatched' && !value;
    const left = id && type === 'episodeWatched' && value ? dropFromWatchlist(id) : {};
    setWatchStatus((previous) => ({
      ...previous,
      ...left,
      watched: previous.watched && !unmarked,
      [type]: { ...previous[type], [episodeKey]: value },
    }));
    if (type === 'episodeWatched') void settle();
  };

  return { watchStatus, toggleSeries, toggleEpisode };
}
