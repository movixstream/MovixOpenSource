// Invités seulement (pour un compte, le serveur le fait) : marque un film
// ou un épisode regardé à 95 % ou plus (en dessous, il reste dans l'onglet
// « En cours »), garde d'accord chaque série et ses épisodes, et retire
// d'« À voir » les titres commencés ou vus.
//
// Repris de l'ancienne page profil, avec deux différences voulues : la passe
// ne tourne qu'une fois par session de navigation (avant : à chaque montage,
// et à chaque ouverture de l'éditeur de nom), et les appels TMDB passent par
// fetchTmdb, mis en cache et lancés en parallèle.

import { getResolvedAccountContext } from '../../utils/accountAuth';
import { airedEpisodeCount } from '../../utils/tvSeasons';
import { settleStoredSeries } from './seriesMarks';
import { fetchTmdb, readJson, readStoredArray, readStoredRecord } from './storage';
import { applyValues, settleWatchlist } from './watchMarks';

const DONE_FLAG = 'profile_auto_mark_done';
// Seuil « fini » du serveur et des lecteurs.
const WATCHED_THRESHOLD = 95;

interface ProgressData {
  position?: number;
  duration?: number;
}

const percentOf = (key: string): number => {
  const progress = readJson<ProgressData | null>(key, null);
  if (!progress?.position || !progress?.duration) return 0;
  return (progress.position / progress.duration) * 100;
};

interface StoredItem {
  id?: unknown;
  type?: string;
  title?: string;
  poster_path?: string;
  addedAt?: string;
}

interface UnknownTitles {
  movie: string;
  series: string;
}

export async function autoMarkWatched(unknown: UnknownTitles, force = false): Promise<boolean> {
  if (['oauth', 'bip39'].includes(getResolvedAccountContext().userType ?? '')) return false;
  try {
    if (!force && sessionStorage.getItem(DONE_FLAG) === '1') return false;
    sessionStorage.setItem(DONE_FLAG, '1');
  } catch {
    // sessionStorage indisponible : on fait la passe quand même.
  }

  let changed = false;
  const watchedMovies = readStoredArray<StoredItem | null>('watched_movie');
  const continueWatching = readJson<{ movies?: unknown[] }>('continueWatching', {});

  // Films : continueWatching.movies contient des id (ancien format) ou des objets.
  const movieIds = (Array.isArray(continueWatching.movies) ? continueWatching.movies : [])
    .map((entry) => (typeof entry === 'object' && entry ? (entry as { id?: unknown }).id : entry))
    .filter((id): id is number => typeof id === 'number')
    .filter((id) => !watchedMovies.some((item) => item?.id === id) && percentOf(`progress_${id}`) >= WATCHED_THRESHOLD);

  const movies = await Promise.all(movieIds.map(async (id) => ({ id, data: await fetchTmdb(`/movie/${id}`) })));
  movies.forEach(({ id, data }) => {
    if (!data) return;
    watchedMovies.unshift({
      id,
      type: 'movie',
      title: data.title || unknown.movie,
      poster_path: data.poster_path || '',
      addedAt: new Date().toISOString(),
    });
    changed = true;
  });
  if (movies.some(({ data }) => data)) {
    localStorage.setItem('watched_movie', JSON.stringify(watchedMovies));
  }

  // Épisodes : toute clé progress_tv_{id}_s{s}_e{e} au-delà du seuil.
  const showsWithEpisodes = new Set<number>();
  const pendingEpisodes = new Map<number, Record<string, boolean>>();
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (!key) continue;
    const progressMatch = key.match(/^progress_tv_(\d+)_s(\d+)_e(\d+)$/);
    if (progressMatch) {
      const showId = Number(progressMatch[1]);
      showsWithEpisodes.add(showId);
      if (percentOf(key) >= WATCHED_THRESHOLD) {
        const episodeKey = `S${Number(progressMatch[2])}E${Number(progressMatch[3])}`;
        const episodes = pendingEpisodes.get(showId) ?? readStoredRecord(`watched_episodes_tv_${showId}`);
        if (!episodes[episodeKey]) {
          episodes[episodeKey] = true;
          pendingEpisodes.set(showId, episodes);
        }
      }
      continue;
    }
    const watchedMatch = key.match(/^watched_episodes_tv_(\d+)$/);
    if (watchedMatch) showsWithEpisodes.add(Number(watchedMatch[1]));
  }
  pendingEpisodes.forEach((episodes, showId) => {
    localStorage.setItem(`watched_episodes_tv_${showId}`, JSON.stringify(episodes));
    changed = true;
  });

  // Séries. Une fiche TMDB par série suffit à savoir s'il y a quelque chose à
  // changer ; ses épisodes ne sont lus que dans ce cas.
  const watchedTv = readStoredArray<StoredItem | null>('watched_tv');
  const markedAt = new Map(watchedTv.map((item) => [item?.id, item?.addedAt?.slice(0, 10) ?? '']));
  const candidates = [...new Set([...showsWithEpisodes, ...markedAt.keys()])].filter((id): id is number => typeof id === 'number');
  const settled = await Promise.all(candidates.map(async (id) => {
    const data = await fetchTmdb<{ name?: string; poster_path?: string } & Parameters<typeof airedEpisodeCount>[0]>(`/tv/${id}`);
    const seen = Object.keys(readStoredRecord(`watched_episodes_tv_${id}`)).length;
    const total = data ? airedEpisodeCount(data) : 0;
    const day = markedAt.get(id);
    const outdated = day === undefined
      ? total > 0 && seen >= total
      : seen === 0 || (data?.last_episode_to_air?.air_date ?? '') > day;
    if (!data || !outdated) return false;
    return settleStoredSeries({ id, title: data.name || unknown.series, posterPath: data.poster_path ?? null });
  }));

  const left = settleWatchlist(Object.keys(localStorage), (key) => localStorage.getItem(key));
  applyValues(localStorage, left);

  return changed || settled.includes(true) || Object.keys(left).length > 0;
}
