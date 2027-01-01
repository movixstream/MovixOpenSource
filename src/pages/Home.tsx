import React, { useState, useEffect, useMemo, useCallback, lazy, Suspense, type ReactNode } from 'react';
import axios from 'axios';
import { PrefetchLink as Link } from '@/routing/PrefetchLink';
import { Info, Star } from 'lucide-react';
import { motion } from 'framer-motion';
import { useTranslation } from 'react-i18next';
import CatalogSkeleton from '../components/skeletons/CatalogSkeleton';

import TelegramPromotion from '../components/TelegramPromotion';
import HeroSlider from '../components/HeroSlider';
import CatalogRows from '../components/CatalogRows';
import EmblaCarousel from '../components/EmblaCarousel';
import EmblaCarouselPlatforms from '../components/EmblaCarouselPlatforms';
import { useWrappedTracker } from '../hooks/useWrappedTracker';
import LazySection from '../components/LazySection';
import { SquareBackground } from '../components/ui/square-background';
import { SITE_URL } from '../config/runtime';
import { getTmdbLanguage } from '../i18n';
import { encodeId } from '../utils/idEncoder';
import { getPersonalizedRecommendations, isRecommendationsEnabled, PersonalizedRecommendations } from '../services/recommendationService';
import { fetchContinueWatching, hideAllContinueWatching, hideContinueWatching, lastContinueRow, mergeRecentLocal, toHomeItem, type HomeContinueItem } from '../services/historyService';
import ConfirmDialog from '../components/ui/confirm-dialog';
import ContentRowSkeleton from '../components/skeletons/ContentRowSkeleton';
import { readLocalStorage } from '../utils/browserStorage';
import { isHalloweenSeason } from '../hooks/useHalloweenTheme';
import { isChristmasSeason } from '../hooks/useChristmasTheme';
import { isHiddenOnTv } from '../routing/registry';
import { useAgeUnrestricted } from '../hooks/useAgeUnrestricted';
import { WRAPPED_HOME_BANNER_KEY, wrappedHomeBannerYear } from '../utils/wrappedPromo';
import { useHeroTitles } from '../hooks/useHeroTitles';
import { ROWS, rowTitle } from '../utils/catalogRows';
import { useAgeRestrictedContent } from '../hooks/useAgeRestrictedContent';

// Rangée « Spécial Halloween » : téléchargée seulement quand elle s'affiche
// (en octobre, ou thème actif). Un échec réseau laisse simplement l'accueil
// sans elle.
const HalloweenSpecialRow = lazy(async () => {
  try {
    return await import('../components/halloween/HalloweenSpecialRow');
  } catch {
    return { default: (_props: { language: string }) => null };
  }
});

// Rangée « Spécial Noël » : même principe, en décembre.
const ChristmasSpecialRow = lazy(async () => {
  try {
    return await import('../components/christmas/ChristmasSpecialRow');
  } catch {
    return { default: (_props: { language: string }) => null };
  }
});

// Annonce du Wrapped : en décembre seulement, téléchargée quand elle s'affiche.
const WrappedHomeBanner = lazy(async () => {
  try {
    return await import('../components/wrapped/WrappedHomeBanner');
  } catch {
    return { default: (_props: { year: number }) => null };
  }
});

// Nombre de sections à charger immédiatement (les premières sont prioritaires)
const IMMEDIATE_LOAD_COUNT = 3;

const HOME_ROW = 'home-section px-4 md:px-8';

// Rechargement de « Reprendre » après une synchro : au plus une fois par 30 s.
const CONTINUE_WATCHING_RELOAD_MS = 30 * 1000;

// « La sélection de l'équipe » : Le Problème à 3 corps (TMDB tv/108545).
const FEATURED_SERIES_TMDB_ID = 108545;
const FEATURED_SERIES = [{ id: FEATURED_SERIES_TMDB_ID, media_type: 'tv' }];

type FeaturedSeriesDetails = {
  next_episode_to_air?: { air_date?: string; season_number?: number; episode_number?: number } | null;
  content_ratings?: { results?: Array<{ iso_3166_1: string; rating: string }> };
};

// Badges calculés depuis la fiche TMDB : prochaine sortie et âge conseillé (FR).
const getFeaturedSeriesBadges = (series: FeaturedSeriesDetails, language: string) => {
  const next = series.next_episode_to_air;
  const release = next?.air_date
    ? {
        date: new Date(`${next.air_date}T12:00:00`).toLocaleDateString(language, {
          day: 'numeric',
          month: 'long',
          year: 'numeric',
        }),
        season: next.episode_number === 1 ? next.season_number : undefined,
      }
    : null;
  const frRating = series.content_ratings?.results?.find((r) => r.iso_3166_1 === 'FR')?.rating;
  const age = frRating && /^\d+$/.test(frRating) ? `${frRating}+` : null;
  return { release, age };
};

const TMDB_API_KEY = import.meta.env.VITE_TMDB_API_KEY || '';

// Cache mémoire pour les détails TMDB (movie/tv par id) — persiste entre les navigations SPA,
// hydraté depuis sessionStorage pour survivre aux rechargements (F5) — perf
const tmdbDetailsCache = new Map<string, { data: any; ts: number }>();
const TMDB_CACHE_TTL = 15 * 60 * 1000; // 15 minutes
const TMDB_DETAILS_STORAGE_KEY = 'movix_tmdb_details_cache_v1';
const TMDB_DETAILS_MAX_ENTRIES = 300;
let tmdbCacheHydrated = false;
let tmdbCachePersistTimer: ReturnType<typeof setTimeout> | null = null;

const setTmdbDetailsCacheEntry = (key: string, value: { data: unknown; ts: number }) => {
  // Map sert de LRU : une fiche relue ou réécrite repasse en fin. La limite
  // doit s'appliquer au heap, pas uniquement au JSON persisté.
  tmdbDetailsCache.delete(key);
  tmdbDetailsCache.set(key, value);
  while (tmdbDetailsCache.size > TMDB_DETAILS_MAX_ENTRIES) {
    const oldestKey = tmdbDetailsCache.keys().next().value as string | undefined;
    if (oldestKey === undefined) break;
    tmdbDetailsCache.delete(oldestKey);
  }
};

const hydrateTmdbDetailsCache = () => {
  if (tmdbCacheHydrated) return;
  tmdbCacheHydrated = true;
  try {
    const raw = sessionStorage.getItem(TMDB_DETAILS_STORAGE_KEY);
    if (!raw) return;
    const entries: [string, { data: unknown; ts: number }][] = JSON.parse(raw);
    const now = Date.now();
    entries.slice(-TMDB_DETAILS_MAX_ENTRIES).forEach(([key, value]) => {
      if (value && now - value.ts < TMDB_CACHE_TTL) {
        setTmdbDetailsCacheEntry(key, value);
      }
    });
  } catch {
    // Cache best-effort : une entrée corrompue ne doit pas casser la Home
  }
};

// Persistance débouncée pour éviter un JSON.stringify complet à chaque entrée ajoutée
const scheduleTmdbCachePersist = () => {
  if (tmdbCachePersistTimer) clearTimeout(tmdbCachePersistTimer);
  tmdbCachePersistTimer = setTimeout(() => {
    tmdbCachePersistTimer = null;
    try {
      const entries = Array.from(tmdbDetailsCache.entries()).slice(-TMDB_DETAILS_MAX_ENTRIES);
      sessionStorage.setItem(TMDB_DETAILS_STORAGE_KEY, JSON.stringify(entries));
    } catch {
      // Quota plein : cache best-effort
    }
  }, 500);
};

const fetchTMDBDetails = async (
  mediaType: string,
  id: number,
  params?: any,
  language = getTmdbLanguage(),
): Promise<any> => {
  hydrateTmdbDetailsCache();
  const key = `${language}_${mediaType}_${id}`;
  const cached = tmdbDetailsCache.get(key);
  if (cached && Date.now() - cached.ts < TMDB_CACHE_TTL) {
    setTmdbDetailsCacheEntry(key, cached);
    return cached.data;
  }
  const endpoint = `https://api.themoviedb.org/3/${mediaType}/${id}`;
  const response = await axios.get(endpoint, {
    params: { api_key: TMDB_API_KEY, language, ...params }
  });
  setTmdbDetailsCacheEntry(key, { data: response.data, ts: Date.now() });
  scheduleTmdbCachePersist();
  return response.data;
};

// Styles nécessaires aux EmblaCarousel rendus dans Home
const homeStyles = `
/* ── Rythme vertical des rangées ────────────────────────────────────────────
   Un seul écart, défini une seule fois.

   Avant, chaque section empilait ses propres \`mt-16\` / \`mb-16\` par-dessus
   les marges de \`.content-row-container\` — comptées deux fois, la rangée
   interne d'EmblaCarousel portant la même classe que son conteneur — le tout
   rattrapé par une marge négative de -30px. Selon la section, l'écart réel
   allait de quelques pixels à plus de deux cents, d'où les séparations tantôt
   inexistantes tantôt énormes. Désormais \`.content-row-container\` n'a plus
   aucun espacement vertical : tout passe par \`.home-section\`.            */
.home-section {
  /* L'écart réel entre deux rangées vaut cette marge PLUS le \`mb-4\` (16px) de
     la rangée d'EmblaCarousel, soit 64px : les deux ne fusionnent pas, parce
     que LazySection pose \`contain: layout\` et coupe donc la fusion des marges
     entre la rangée et son conteneur. Les écarts allaient de 54 à 152px avant,
     64 reste dans cette fourchette sans rien resserrer brutalement. */
  margin-top: 3rem;
}

/* Un écart lu sur un écran de bureau et sur un téléphone n'a pas le même
   poids : 48px valent 4 % de la hauteur d'une fenêtre de 1080px, mais 7 % des
   ~670px utiles d'un mobile une fois les barres du navigateur déduites. Sur
   une page qui n'est qu'une pile de rangées, l'écart se paie donc en contenu
   visible. L'échelle descend par paliers plutôt que de garder la valeur du
   bureau.

   Rien que des \`@media (max-width)\` sur \`margin\` : ni \`clamp()\`, ni requêtes
   de conteneur, ni \`dvh\` — les anciens WebKit d'iOS et les WebView Android
   d'origine les interprètent tous. Un moteur qui ignorerait ces blocs
   retomberait simplement sur les 3rem du bureau, jamais sur une page cassée. */
@media (max-width: 900px) {
  .home-section {
    margin-top: 2.25rem;
  }
}

@media (max-width: 640px) {
  .home-section {
    margin-top: 1rem;
  }

  /* La rangée d'EmblaCarousel porte \`mb-4\` (16px) qui s'ajoute à la marge
     ci-dessus — \`contain: layout\` sur LazySection empêche les deux de
     fusionner. Les resserrer ensemble donne 24px d'écart réel au lieu de 48,
     soit la moitié, sans toucher au \`mb-4\` d'origine : la règle est portée
     par \`.home-section\`, donc Films, Animés et les pages fournisseur, qui
     réutilisent le même carrousel, gardent leur espacement.

     24px reste au-dessus des 16px qui séparent deux cartes voisines dans une
     rangée : en descendant plus bas, l'écart entre deux rangées deviendrait
     plus petit que l'écart à l'intérieur d'une rangée, et la page se lirait
     comme une grille continue plutôt que comme des sections. */
  .home-section .content-row-container {
    margin-bottom: 0.5rem;
  }
}

/* Ne reste ici que le rôle structurel : laisser les cartes déborder (ombres,
   agrandissement au survol) sans que le conteneur les rogne. */
.content-row-container {
  overflow: visible !important;
  position: relative;
  z-index: 1;
}

`;


interface Media {
  id: number;
  title?: string;
  name?: string;
  poster_path: string;
  backdrop_path: string;
  overview: string;
  vote_average: number;
  release_date?: string;
  first_air_date?: string;
  media_type: 'movie' | 'tv';
  genre_ids?: number[];
}

const SCHEDULED_HOME_MOVIE_ID = 1744462;
// Visible jusqu'au 28 août 2026 inclus, heure de Paris.
const SCHEDULED_HOME_MOVIE_END_AT = Date.parse('2026-08-29T00:00:00+02:00');

const getHomeHeroItems = (items: Media[], announcement: string): Media[] => {
  const regularItems = items.filter(
    item => !(item.id === SCHEDULED_HOME_MOVIE_ID && item.media_type === 'movie')
  );

  if (Date.now() >= SCHEDULED_HOME_MOVIE_END_AT) {
    return regularItems.slice(0, 5);
  }

  const scheduledMovie: Media = {
    id: SCHEDULED_HOME_MOVIE_ID,
    title: 'Grand Theft Auto VI: An Extended Look',
    poster_path: '/nNYOsrgnIuoZcxXprHJRh5l7y5g.jpg',
    backdrop_path: '/oDp9Yvvi2mRHXxPh6E2wi9ybhtK.jpg',
    overview: announcement,
    vote_average: 0,
    release_date: '2026-08-27',
    media_type: 'movie',
  };

  return [scheduledMovie, ...regularItems].slice(0, 5);
};

interface ContinueWatching {
  id: number;
  title?: string;
  name?: string;
  poster_path: string;
  media_type: 'movie' | 'tv';
  progress?: number;
  lastAccessed: string; // Changed from lastWatched to lastAccessed
  overview?: string;
  backdrop_path?: string;
  vote_average?: number;
  release_date?: string;
  first_air_date?: string;
  currentEpisode?: {
    season: number;
    episode: number;
  };
}

type ContinueWatchingRemoval =
  | { type: 'item'; itemId: number; mediaType: 'movie' | 'tv' }
  | { type: 'all' };

const inferHomeMediaType = (item: any): 'tv' | 'movie' =>
  item.media_type || item.mediaType || (item.first_air_date ? 'tv' : 'movie');

const normalizeHomeItem = (item: any) => ({
  ...item,
  media_type: inferHomeMediaType(item),
  poster_path: item.poster_path || item.posterPath || '',
  backdrop_path: item.backdrop_path || item.backdropPath || '',
  overview: item.overview || '',
  title: item.title || item.name || '',
});

const normalizePersonalizedReco = (reco: PersonalizedRecommendations | null): PersonalizedRecommendations | null => {
  if (!reco) return reco;
  return {
    ...reco,
    becauseYouWatched: (reco.becauseYouWatched || []).map((g: any) => ({
      ...g,
      items: (g.items || []).map(normalizeHomeItem),
    })),
    topGenres: (reco.topGenres || []).map((g: any) => ({
      ...g,
      items: (g.items || []).map(normalizeHomeItem),
    })),
    usersAlsoWatched: (reco.usersAlsoWatched || []).map(normalizeHomeItem),
  } as any;
};

const Home: React.FC = () => {
  const { t } = useTranslation();
  const tmdbLanguage = getTmdbLanguage();
  const ageUnrestricted = useAgeUnrestricted();
  // Bannière du Wrapped : décembre, compte connecté, collecte active, hors TV.
  const [wrappedBannerYear] = useState(() => wrappedHomeBannerYear({
    now: new Date(),
    token: readLocalStorage('auth_token'),
    collection: readLocalStorage('privacy_data_collection'),
    closedYear: readLocalStorage(WRAPPED_HOME_BANNER_KEY),
    tv: isHiddenOnTv('/wrapped'),
  }));
  const { titles: heroTitles } = useHeroTitles(ROWS.tendances!, tmdbLanguage);
  const [heroItems, setHeroItems] = useState<Media[] | null>(null);
  const [featuredSeries, setFeaturedSeries] = useState<any>(null);
  const featuredAllowed = useAgeRestrictedContent(FEATURED_SERIES).items.length > 0;
  const [streamingPlatformsHidden, setStreamingPlatformsHidden] = useState(() => {
    return readLocalStorage('settings_hide_streaming_platforms') === 'true';
  });

  const [continueWatching, setContinueWatching] = useState<ContinueWatching[]>([]);
  const [continueWatchingRemoval, setContinueWatchingRemoval] = useState<ContinueWatchingRemoval | null>(null);
  const [personalizedReco, setPersonalizedReco] = useState<PersonalizedRecommendations | null>(null);

  // Track page visit for Movix Wrapped
  useWrappedTracker({
    mode: 'page',
    pageData: { pageName: 'home' },
  });

  useEffect(() => {
    const syncStreamingPlatformsVisibility = () => {
      setStreamingPlatformsHidden(readLocalStorage('settings_hide_streaming_platforms') === 'true');
    };
    const handleStorageChange = (event: StorageEvent) => {
      if (event.key === 'settings_hide_streaming_platforms' || event.key === null) {
        syncStreamingPlatformsVisibility();
      }
    };

    window.addEventListener('streaming_platforms_visibility_changed', syncStreamingPlatformsVisibility);
    window.addEventListener('sync_storage_updated', syncStreamingPlatformsVisibility);
    window.addEventListener('storage', handleStorageChange);
    return () => {
      window.removeEventListener('streaming_platforms_visibility_changed', syncStreamingPlatformsVisibility);
      window.removeEventListener('sync_storage_updated', syncStreamingPlatformsVisibility);
      window.removeEventListener('storage', handleStorageChange);
    };
  }, []);

  const fetchRecommendations = async () => {
    const token = readLocalStorage('auth_token');
    const profileId = readLocalStorage('selected_profile_id');
    if (token && profileId && isRecommendationsEnabled()) {
      const lang = getTmdbLanguage();
      const reco = await getPersonalizedRecommendations(profileId, lang);
      const normalizedReco = normalizePersonalizedReco(reco);
      setPersonalizedReco(normalizedReco);
    } else {
      setPersonalizedReco(null);
    }
  };

  useEffect(() => {
    if (!heroTitles) {
      setHeroItems(null);
      return undefined;
    }
    const update = () => setHeroItems(getHomeHeroItems(heroTitles, t('home.hero.specialEventAnnouncement')));
    update();

    const remainingTime = SCHEDULED_HOME_MOVIE_END_AT - Date.now();
    if (remainingTime <= 0) return undefined;
    const expirationTimer = window.setTimeout(update, remainingTime);
    return () => window.clearTimeout(expirationTimer);
  }, [heroTitles, t]);

  // Fetch featured series (team selection) — différé via le LazySection de la section (perf)
  const fetchFeaturedSeries = useCallback(async () => {
    try {
      const data = await fetchTMDBDetails(
        'tv',
        FEATURED_SERIES_TMDB_ID,
        { append_to_response: 'content_ratings' },
        tmdbLanguage,
      );
      setFeaturedSeries(data);
    } catch (error) {
      console.error('Error fetching featured series:', error);
    }
  }, [tmdbLanguage]);

  const featuredBadges = useMemo(
    () => (featuredSeries ? getFeaturedSeriesBadges(featuredSeries, tmdbLanguage) : null),
    [featuredSeries, tmdbLanguage],
  );

  useEffect(() => {
    let cancelled = false;

    // Rangée lue sur le serveur, ou la dernière reçue s'il ne répond pas ;
    // null (invité, import pas fini, jamais reçue) → logique localStorage.
    const loadServerContinueWatching = async (): Promise<ContinueWatching[] | null> => {
      const serverItems = await fetchContinueWatching(tmdbLanguage);
      const lastRow = serverItems ? null : lastContinueRow(tmdbLanguage);
      const items = (serverItems ?? lastRow?.items)
        ?.map(toHomeItem)
        .filter((item): item is HomeContinueItem => item !== null);
      if (!items) return null;
      return lastRow
        ? mergeRecentLocal<ContinueWatching>(items, lastRow.askedAt, await loadLocalContinueWatching())
        : items;
    };

    const loadLocalContinueWatching = async (): Promise<ContinueWatching[]> => {
      try {
        const savedItems = readLocalStorage('continueWatching');
        if (savedItems) {
          // Check if we need to migrate from old format to new format
          let migratedData: { movies: any[], tv: any[] };

          try {
            const parsedData = JSON.parse(savedItems);

            // Check if old format (array) vs new format (object with movies/tv properties)
            if (Array.isArray(parsedData)) {
              migratedData = { movies: [], tv: [] };
              parsedData.forEach((item: any) => {
                if (item.media_type === 'movie') {
                  migratedData.movies.push({ id: item.id, lastAccessed: new Date().toISOString() });
                } else if (item.media_type === 'tv') {
                  migratedData.tv.push({ id: item.id, currentEpisode: item.currentEpisode, lastAccessed: new Date().toISOString() });
                }
              });
              localStorage.setItem('continueWatching', JSON.stringify(migratedData));
            } else {
              migratedData = parsedData;

              // Migrate old format movies to new format
              if (migratedData.movies && Array.isArray(migratedData.movies)) {
                let needsUpdate = false;
                const updatedMovies = migratedData.movies.map((movieItem: any, index: number) => {
                  if (typeof movieItem === 'number') {
                    needsUpdate = true;
                    const now = new Date();
                    const olderTime = new Date(now.getTime() - (index * 60000));
                    return { id: movieItem, lastAccessed: olderTime.toISOString() };
                  }
                  return movieItem;
                });

                if (needsUpdate) {
                  migratedData.movies = updatedMovies;
                  localStorage.setItem('continueWatching', JSON.stringify(migratedData));
                }
              }
            }
          } catch (error) {
            console.error('Error parsing continueWatching data:', error);
            migratedData = { movies: [], tv: [] };
            localStorage.setItem('continueWatching', JSON.stringify(migratedData));
          }

          // Process with the new data structure
          const data = migratedData;
          const allItems: any[] = [];

          if (data.movies && Array.isArray(data.movies)) {
            for (const movieItem of data.movies) {
              allItems.push({ id: movieItem.id, media_type: 'movie', lastAccessed: movieItem.lastAccessed });
            }
          }

          if (data.tv && Array.isArray(data.tv)) {
            for (const tvShow of data.tv) {
              const lastAccessed = tvShow.lastAccessed || '1970-01-01T00:00:00.000Z';
              allItems.push({ id: tvShow.id, media_type: 'tv', currentEpisode: tvShow.currentEpisode, lastAccessed });
            }
          }

          // Sort by lastAccessed timestamp (most recent first)
          const ts = (d: any) => {
            const t = Date.parse(d || '');
            return Number.isFinite(t) ? t : 0;
          };
          allItems.sort((a, b) => ts(b.lastAccessed) - ts(a.lastAccessed));

          // Fetch TMDB data for each item (uses in-memory cache)
          const enrichedItems = await Promise.all(
            allItems.map(async (item: any) => {
              try {
                const tmdbData = await fetchTMDBDetails(item.media_type, item.id);

                const enrichedItem: ContinueWatching = {
                  id: item.id,
                  media_type: item.media_type,
                  title: tmdbData.title || tmdbData.name || undefined,
                  name: tmdbData.name || undefined,
                  poster_path: tmdbData.poster_path || '',
                  backdrop_path: tmdbData.backdrop_path || undefined,
                  overview: tmdbData.overview || undefined,
                  vote_average: tmdbData.vote_average || undefined,
                  release_date: tmdbData.release_date || undefined,
                  first_air_date: tmdbData.first_air_date || undefined,
                  currentEpisode: item.currentEpisode,
                  lastAccessed: item.lastAccessed
                };
                return enrichedItem;
              } catch (error) {
                console.error(`Error fetching TMDB data for ${item.media_type} ${item.id}:`, error);
                return null;
              }
            })
          );

          // Sans affiche, la carte prend l'image de remplacement.
          return enrichedItems.filter((item): item is ContinueWatching => item !== null);
        }
        return [];
      } catch (error) {
        console.error('Error loading continue watching items:', error);
        return [];
      }
    };

    // Les recommandations ne sont demandées qu'au premier chargement : une
    // simple synchro ne doit pas les redemander.
    const loadContinueWatching = async (withRecommendations: boolean) => {
      const validItems = (await loadServerContinueWatching()) ?? (await loadLocalContinueWatching());
      if (cancelled) return;
      setContinueWatching(validItems.map(normalizeHomeItem) as any);

      if (withRecommendations) await fetchRecommendations();
    };

    loadContinueWatching(true);

    // Une synchro (autre appareil, changement de profil) peut changer la
    // rangée : rechargement au plus une fois toutes les 30 s, le dernier
    // évènement reçu pendant l'attente n'est pas perdu.
    let lastReloadAt = Date.now();
    let reloadTimer: ReturnType<typeof setTimeout> | null = null;
    const handleSyncStorageUpdated = () => {
      if (reloadTimer) return;
      const wait = Math.max(0, CONTINUE_WATCHING_RELOAD_MS - (Date.now() - lastReloadAt));
      reloadTimer = setTimeout(() => {
        reloadTimer = null;
        lastReloadAt = Date.now();
        void loadContinueWatching(false);
      }, wait);
    };
    window.addEventListener('sync_storage_updated', handleSyncStorageUpdated);

    return () => {
      cancelled = true;
      if (reloadTimer) clearTimeout(reloadTimer);
      window.removeEventListener('sync_storage_updated', handleSyncStorageUpdated);
    };
    // Home n'est monté que sur "/" : un changement de route le démonte de toute façon,
    // donc dépendre de location.pathname ne faisait que risquer des relances inutiles (perf)
  }, [tmdbLanguage]);

  // NOTE perf : l'ancien setInterval de rotation du hero a été supprimé — il pilotait un state
  // (currentHeroIndex) utilisé nulle part et re-rendait tout Home toutes les 6s.
  // HeroSlider gère déjà son propre autoplay en interne.

  const deleteContinueWatchingItem = useCallback((itemId: number, mediaType: 'movie' | 'tv') => {
    const storedContinueWatching = JSON.parse(localStorage.getItem('continueWatching') || '{"movies": [], "tv": []}');

    // Ensure structure exists
    if (!storedContinueWatching.movies) storedContinueWatching.movies = [];
    if (!storedContinueWatching.tv) storedContinueWatching.tv = [];

    if (mediaType === 'movie') {
      // Handle both old format (number) and new format (object)
      storedContinueWatching.movies = storedContinueWatching.movies.filter((item: any) => {
        const movieId = typeof item === 'number' ? item : item.id;
        return movieId !== itemId;
      });
    } else {
      storedContinueWatching.tv = storedContinueWatching.tv.filter((tvShow: any) => tvShow.id !== itemId);
    }

    localStorage.setItem('continueWatching', JSON.stringify(storedContinueWatching));
    setContinueWatching(prev => prev.filter(item => !(item.id === itemId && item.media_type === mediaType)));
    // Retrait aussi côté serveur, au mieux : un échec laisse le retrait local.
    void hideContinueWatching(mediaType, itemId);
  }, []);

  const removeFromContinueWatching = useCallback((itemId: number, mediaType: string) => {
    if (mediaType !== 'movie' && mediaType !== 'tv') return;
    setContinueWatchingRemoval({ type: 'item', itemId, mediaType });
  }, []);

  const removeAllContinueWatching = useCallback(() => {
    setContinueWatchingRemoval({ type: 'all' });
  }, []);

  const confirmContinueWatchingRemoval = useCallback(() => {
    if (!continueWatchingRemoval) return;

    if (continueWatchingRemoval.type === 'all') {
      localStorage.setItem('continueWatching', JSON.stringify({ movies: [], tv: [] }));
      // Vidage côté serveur en une seule requête, au mieux (un échec laisse
      // le vidage local) ; les cartes affichées restent filtrées des
      // lectures suivantes de la session.
      void hideAllContinueWatching(continueWatching.map((item) => ({ mediaType: item.media_type, id: item.id })));
      setContinueWatching([]);
    } else {
      deleteContinueWatchingItem(continueWatchingRemoval.itemId, continueWatchingRemoval.mediaType);
    }

    setContinueWatchingRemoval(null);
  }, [continueWatching, continueWatchingRemoval, deleteContinueWatchingItem]);

  useEffect(() => {
    // Simple title for homepage
    document.title = `${t('nav.home')} - Movix`;

    // Add or update structured data for a WebSite
    const structuredData = {
      "@context": "https://schema.org",
      "@type": "WebSite",
      "name": "Movix",
      "url": SITE_URL,
      "potentialAction": {
        "@type": "SearchAction",
        "target": `${SITE_URL}/search?q={search_term_string}`,
        "query-input": "required name=search_term_string"
      },
      "description": "Movix - Plateforme de streaming gratuite proposant des films et séries en français. Regardez en ligne sans inscription."
    };

    // Add structured data to head
    let scriptElement = document.querySelector('#home-structured-data');
    if (!scriptElement) {
      scriptElement = document.createElement('script');
      scriptElement.id = 'home-structured-data';
      (scriptElement as HTMLScriptElement).type = 'application/ld+json';
      document.head.appendChild(scriptElement);
    }
    scriptElement.textContent = JSON.stringify(structuredData);

    // Cleanup function
    return () => {
      const scriptElement = document.querySelector('#home-structured-data');
      if (scriptElement) {
        scriptElement.remove();
      }
    };
  }, []);

  // Removed the visibility change handler that was causing unnecessary logo refreshes

  // Memoized carousel titles — must be before any early return (Rules of Hooks)
  const platformsItems = useMemo(() => [
    { id: 8, src: "https://u.cubeupload.com/mystic/8df6ce62504c1ab31aab.png", video: "https://media.tenor.com/hd7jyV_dMS8AAAPo/netflix-media-services-provider.mp4", alt: "Netflix", route: "/provider/8", label: t('home.filmsAndSeries', { count: 2817 }) },
    { id: 119, src: "https://u.cubeupload.com/mystic/b222691607d658c2fa52.png", video: "https://media.tenor.com/T7L_NCdPIvAAAAPo/prime-video.mp4", alt: "Prime Video", route: "/provider/119", label: t('home.filmsAndSeries', { count: 2799 }) },
    { id: 531, src: "https://u.cubeupload.com/mystic/35734306149c1a6eb0a9.png", video: "https://media4.giphy.com/media/qCEXQzkScYOBIRusVA/giphy.mp4", alt: "Paramount+", route: "/provider/531", label: t('home.filmsAndSeries', { count: 502 }) },
    { id: 337, src: "https://u.cubeupload.com/mystic/c40fe782c450e170eea6.png", video: "https://media.tenor.com/h6-0yzk8pbAAAAPo/disney-disney-plus.mp4", alt: "Disney+", route: "/provider/337", label: t('home.filmsAndSeries', { count: 1152 }) },
    { id: 1899, src: "/platforms/hbo-max.svg", video: "/platforms/hbo-max-anim.svg", alt: "HBO Max", route: "/provider/1899", label: t('home.filmsAndSeries', { count: 2047 }) },
    { id: 338, src: "https://u.cubeupload.com/mystic/hUzeosd33nzE5MCNsZxC.png", video: "https://i.giphy.com/media/vBjLa5DQwwxbi/giphy.mp4", alt: "Marvel Studios", route: "/provider/338", label: t('home.filmsAndSeries', { count: 65 }) },
    { id: 350, src: "https://u.cubeupload.com/mystic/b2fb6956993e2ee5b4e3.png", video: "https://media.tenor.com/Oxl9xEn7kTEAAAPo/applo-tv.mp4", alt: "Apple TV+", route: "/provider/350", label: t('home.filmsAndSeries', { count: 138 }) },
    { id: 355, src: "https://u.cubeupload.com/mystic/ky0xOc5OrhzkZ1N6KyUx.png", video: "https://i.giphy.com/media/3o7TKt3pMpzozdUsus/giphy.mp4", alt: "Warner Bros", route: "/provider/355", label: t('home.filmsAndSeries', { count: 645 }) },
    { id: 356, src: "https://u.cubeupload.com/mystic/2Tc1P3Ac8M479naPp1kY.png", video: "https://media.tenor.com/ag74wyAzYkMAAAPo/dc-comics-dceu.mp4", alt: "DC Comics", route: "/provider/356", label: t('home.filmsAndSeries', { count: 98 }) },
  ], [t]);

  const personalRow = (key: string | number, title: string, items: Media[]) => (
    <div key={key} className={HOME_ROW}>
      <LazySection index={IMMEDIATE_LOAD_COUNT} immediateLoadCount={IMMEDIATE_LOAD_COUNT}>
        <EmblaCarousel title={title} items={items} mediaType="mixed" />
      </LazySection>
    </div>
  );
  const seasonRow = (row: ReactNode) => (
    <div className={HOME_ROW}>
      <LazySection index={IMMEDIATE_LOAD_COUNT} immediateLoadCount={IMMEDIATE_LOAD_COUNT}>
        <Suspense fallback={<ContentRowSkeleton />}>{row}</Suspense>
      </LazySection>
    </div>
  );

  // Rangées de la liste commune que la page dessine elle-même.
  const alsoWatched = (personalizedReco?.usersAlsoWatched ?? []) as Media[];
  const customRows = {
    plateformes: !streamingPlatformsHidden && (
      <div className="home-section w-full relative z-0 px-4 md:px-8">
        <div className="w-full overflow-hidden">
          <EmblaCarouselPlatforms title={rowTitle('plateformes', tmdbLanguage)} items={platformsItems} />
        </div>
      </div>
    ),
    'parce-que': personalizedReco?.becauseYouWatched?.map((group) =>
      personalRow(`${group.sourceType}-${group.sourceId}`, rowTitle('parce-que', tmdbLanguage, group.title), group.items as Media[])),
    'genre-prefere': personalizedReco?.topGenres?.map((group) =>
      personalRow(group.genreId, rowTitle('genre-prefere', tmdbLanguage, group.genreName), group.items as Media[])),
    'memes-gouts': alsoWatched.length > 0 && personalRow('memes-gouts', rowTitle('memes-gouts', tmdbLanguage), alsoWatched),
    noel: isChristmasSeason() && seasonRow(<ChristmasSpecialRow language={tmdbLanguage} />),
    halloween: isHalloweenSeason() && seasonRow(<HalloweenSpecialRow language={tmdbLanguage} />),
  };

  const teamSelection = (
    <LazySection
      key={`featured-${tmdbLanguage}`}
      index={5}
      immediateLoadCount={IMMEDIATE_LOAD_COUNT}
      onLoad={fetchFeaturedSeries}
      showLoadingDuringFetch={true}
    >
    {featuredSeries && featuredAllowed && (
      <motion.div
        initial={{ opacity: 0, y: 20 }}
        whileInView={{ opacity: 1, y: 0 }}
        viewport={{ once: true }}
        transition={{ duration: 0.6 }}
        className="home-section w-full relative px-4 md:px-6"
        style={{ zIndex: 11 }}
      >
        <div
          className="w-full min-h-[400px] h-[65svh] max-h-[700px] bg-cover bg-no-repeat relative rounded-3xl overflow-hidden border border-white/10 shadow-2xl"
          style={{
            backgroundImage: featuredSeries.backdrop_path
              ? `url("https://image.tmdb.org/t/p/w1280${featuredSeries.backdrop_path}")`
              : undefined,
            backgroundPosition: 'center 30%'
          }}
        >
          <div className="absolute inset-0 pointer-events-none z-10 bg-gradient-to-b from-black/60 via-transparent to-black/90"></div>
          <div
            className="absolute inset-0 z-[2] pointer-events-none"
            style={{
              backgroundImage: `linear-gradient(
                to right,
                rgba(15, 23, 42, 0.92) 0%,
                rgba(15, 23, 42, 0.58) 28%,
                rgba(15, 23, 42, 0.10) 56%,
                rgba(15, 23, 42, 0.40) 78%,
                rgba(15, 23, 42, 0.84) 100%
              )`,
            }}
          ></div>
          <div className="flex items-start justify-center flex-col h-full z-20 relative gap-5 px-6 md:px-12 py-10">
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-red-600/90 border border-red-500/40 text-white text-xs font-semibold uppercase tracking-wider">
              🔥 {t('home.teamSelection')}
            </span>
            <span className="text-white text-4xl sm:text-5xl font-bold leading-tight">
              {featuredSeries.name}
            </span>
            <div className="flex flex-row gap-2 items-center flex-wrap">
              {featuredBadges?.release && (
                <span className="inline-flex items-center px-3 py-1 rounded-full bg-red-600/20 border border-red-500/40 text-red-200 text-xs font-semibold">
                  {featuredBadges.release.season
                    ? t('home.featuredSpotlightRelease', { season: featuredBadges.release.season, date: featuredBadges.release.date })
                    : t('home.featuredSpotlightNextEpisode', { date: featuredBadges.release.date })}
                </span>
              )}
              {featuredBadges?.age && (
                <span className="inline-flex items-center px-3 py-1 rounded-full bg-white/10 border border-white/20 text-white/90 text-xs font-medium">
                  {featuredBadges.age}
                </span>
              )}
              {typeof featuredSeries.vote_average === 'number' && featuredSeries.vote_average > 0 && (
                <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-yellow-500/15 border border-yellow-500/30 text-yellow-300 text-xs font-semibold">
                  <Star className="w-3 h-3 fill-current" />
                  {featuredSeries.vote_average.toLocaleString(tmdbLanguage, { minimumFractionDigits: 1, maximumFractionDigits: 1 })}/10
                </span>
              )}
              {(featuredSeries.genres ?? []).slice(0, 3).map((genre: { id: number; name: string }) => (
                <span key={genre.id} className="inline-flex items-center px-3 py-1 rounded-full bg-white/10 border border-white/10 text-white/80 text-xs font-medium">
                  {genre.name}
                </span>
              ))}
            </div>
            {featuredSeries.overview && (
              <p className="text-white/80 my-0 w-full lg:w-2/3 xl:w-1/2 line-clamp-4 leading-relaxed">
                {featuredSeries.overview}
              </p>
            )}
            <motion.div whileHover={{ scale: 1.03 }} whileTap={{ scale: 0.97 }}>
              <Link
                to={`/tv/${encodeId(FEATURED_SERIES_TMDB_ID)}`}
                className="inline-flex items-center gap-2 bg-white hover:bg-white/90 text-black px-6 md:px-7 py-3 rounded-2xl font-semibold transition-colors shadow-lg"
              >
                <Info className="w-5 h-5" />
                {t('home.viewDetails')}
              </Link>
            </motion.div>
          </div>
        </div>
      </motion.div>
    )}
    </LazySection>
  );

  if (!heroItems) {
    return (
      <SquareBackground squareSize={48} borderColor="rgba(239, 68, 68, 0.10)" className="w-full min-h-screen bg-black text-white">
        <style dangerouslySetInnerHTML={{ __html: homeStyles }} />
        <CatalogSkeleton variant="home" showPlatforms={!streamingPlatformsHidden} />
      </SquareBackground>
    );
  }

  return (
    <SquareBackground squareSize={48} borderColor="rgba(239, 68, 68, 0.10)" className="w-full min-h-screen bg-black text-white">
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ duration: 0.5 }}
        className="w-full overflow-hidden content-wrapper relative z-10"
      >
        <style dangerouslySetInnerHTML={{ __html: homeStyles }} />
        {heroItems.length > 0 && (
          <div className="relative w-full pt-16 md:pt-20 lg:pt-24">
            <HeroSlider items={heroItems} promoPage="home" />
          </div>
        )}

        {wrappedBannerYear !== null && ageUnrestricted && (
          <Suspense fallback={null}>
            <WrappedHomeBanner year={wrappedBannerYear} />
          </Suspense>
        )}

        {continueWatching.length > 0 && (
          <div className="home-section content-row-container px-4 md:px-8">
            <LazySection index={0} immediateLoadCount={IMMEDIATE_LOAD_COUNT}>
              <EmblaCarousel
                title={t('home.yourHistory')}
                items={continueWatching as any[]}
                mediaType="history"
                isHistory={true}
                onRemoveItem={removeFromContinueWatching}
                onRemoveAll={removeAllContinueWatching}
              />
            </LazySection>
          </div>
        )}

        <div className="pb-16">
          <CatalogRows
            page="home"
            rowClassName={HOME_ROW}
            custom={customRows}
            after={{
              tendances: <div className="home-section"><TelegramPromotion /></div>,
              sagas: teamSelection,
            }}
          />
        </div>
      </motion.div>
      <ConfirmDialog
        isOpen={continueWatchingRemoval !== null}
        title={t('common.delete')}
        message={t(
          continueWatchingRemoval?.type === 'all'
            ? 'home.confirmRemoveAll'
            : 'home.confirmRemoveItem'
        )}
        confirmLabel={t('common.delete')}
        variant="destructive"
        onConfirm={confirmContinueWatchingRemoval}
        onCancel={() => setContinueWatchingRemoval(null)}
      />
    </SquareBackground>
  );
};

export default Home;
