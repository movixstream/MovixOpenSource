import { useEffect, useMemo, useState } from 'react';
import { useTitleHistory } from '@/hooks/useTitleHistory';
import { isTitleInProgress } from '@/components/profile/watchMarks';
import { latestLocalEpisode, serverEpisodeMap, seriesResume } from '@/utils/titleHistoryMerge';
import type { TvAvailableEpisode } from './useTvEpisodeLists';

interface LocalResume {
  seasonNumber: number;
  episodeNumber: number;
  position: number;
  duration: number;
  hasProgress: boolean;
  updatedAt: number;
}

/**
 * Épisode à reprendre : le plus récent du stockage local et de l'historique
 * serveur (autre appareil, lecteurs web), ou le suivant s'il est
 * fini. Une saison locale absente de la liste affichée ramène à la saison de
 * départ.
 */
export function useTvResume(
  id: string | null,
  { animeMode, availableSeasons, availableEpisodes, defaultStartSeason }: {
    animeMode: boolean; availableSeasons: number[]; availableEpisodes: TvAvailableEpisode[]; defaultStartSeason: number;
  },
) {
  const [local, setLocal] = useState<LocalResume>({
    seasonNumber: 1, episodeNumber: 1, position: 0, duration: 0, hasProgress: false, updatedAt: 0,
  });

  useEffect(() => {
    if (!id) return;
    try {
      const latest = latestLocalEpisode(id, localStorage);
      if (!latest) {
        setLocal({ seasonNumber: defaultStartSeason, episodeNumber: 1, position: 0, duration: 0, hasProgress: false, updatedAt: 0 });
        return;
      }
      const excluded = !animeMode && availableSeasons.length > 0 && !availableSeasons.includes(latest.season);
      setLocal({
        seasonNumber: excluded ? defaultStartSeason : latest.season,
        episodeNumber: excluded ? 1 : latest.episode,
        // Position d'un autre épisode : elle ne vaut pas pour celui-ci.
        position: excluded ? 0 : latest.position,
        duration: excluded ? 0 : latest.duration,
        hasProgress: true,
        updatedAt: latest.timestamp,
      });
    } catch (error) {
      console.error('Error parsing continue watching data:', error);
    }
  }, [id, animeMode, availableSeasons, defaultStartSeason]);

  const titleHistory = useTitleHistory('tv', id);
  const serverEpisodes = useMemo(() => serverEpisodeMap(titleHistory), [titleHistory]);
  const resumeData = seriesResume(local, titleHistory, {
    pageAnimeMode: animeMode,
    availableEpisodes,
    defaultStartSeason,
  });

  // Commencée et pas retirée d'« En cours » : « À voir » ne se propose plus.
  const inProgress = useMemo(() => isTitleInProgress(titleHistory, Object.keys(localStorage), (key) => localStorage.getItem(key), 'tv', Number(id)), [id, titleHistory]);

  return { resumeData, serverEpisodes, inProgress };
}
