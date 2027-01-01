import React, { useState, useEffect, useRef, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import HeroSlider from '../components/HeroSlider';
import EmblaCarousel from '../components/EmblaCarousel';
import CatalogSkeleton from '../components/skeletons/CatalogSkeleton';
import EmblaCarouselGenres from '../components/EmblaCarouselGenres';
import LazySection from '../components/LazySection';
import CarouselTitle from '../components/CarouselTitle';
import { Flame, Compass } from 'lucide-react';

import TelegramPromotion from '../components/TelegramPromotion';
import { useWrappedTracker } from '../hooks/useWrappedTracker';
import { getTmdbLanguage } from '../i18n';
import { readSessionStorage, writeSessionStorage } from '../utils/browserStorage';
import { getMinimumCarouselCategoryItems, makeExclusiveCategories } from '../utils/exclusiveCategories';
import { genreName } from '@/utils/genreNames';
import { genreSearchHref } from '@/utils/genreSearchLink';
import { pickGenrePosters } from '@/utils/genreTiles';
import { useAgeLimit } from '../hooks/useAgeUnrestricted';
import { ageCacheSuffix, getGenrePosterCandidates, getTmdbList } from '../utils/tmdbList';

// Nombre de sections à charger immédiatement
const IMMEDIATE_LOAD_COUNT = 2;

// CSS pour l'animation du hero slider
const heroSliderStyles = `
@keyframes fadeInOut {
  0% { opacity: 0; transform: scale(1.05) translateX(-10%); }
  10% { opacity: 1; transform: scale(1) translateX(-5%); }
  90% { opacity: 1; transform: scale(1) translateX(5%); }
  100% { opacity: 0; transform: scale(1.05) translateX(10%); }
}

@keyframes slideInFromRight {
  0% { transform: translateX(50px); opacity: 0; }
  100% { transform: translateX(0); opacity: 1; }
}

@keyframes slideInFromLeft {
  0% { transform: translateX(-50px); opacity: 0; }
  100% { transform: translateX(0); opacity: 1; }
}

.poster-row.no-scroll {
  overflow: hidden !important;
}

.slide-in-right {
  animation: slideInFromRight 0.7s ease-out forwards;
}

.slide-in-left {
  animation: slideInFromLeft 0.7s ease-out forwards;
}

.content-row-container {
  padding: 5px 0px 40px 0px;
  margin-top: -30px;
  overflow: visible !important;
  position: relative;
  z-index: 1;
}

.poster-row {
  display: flex;
  gap: 10px;
  transition: transform 0.4s cubic-bezier(0.25, 0.46, 0.45, 0.94);
  padding: 5rem 0.5rem;
  margin: -5rem -0.5rem;
  overflow-x: auto !important;
  overflow-y: visible !important;
  scrollbar-width: none;
  -ms-overflow-style: none;
  position: relative;
  z-index: 5;
}

.poster-row::-webkit-scrollbar {
  display: none;
}

.poster-container {
  position: relative;
  transition: transform 0.4s cubic-bezier(0.25, 0.46, 0.45, 0.94);
  margin: 0;
  flex-shrink: 0;
  z-index: 10;
  overflow: visible;
  padding: 0;
}

.poster-container:hover {
  z-index: 50;
  overflow: visible;
  transform: translateZ(0);
}

.poster-container:hover ~ .poster-container {
  transform: translateX(0);
}

.poster-card {
  position: relative;
  transition: all 0.4s cubic-bezier(0.25, 0.46, 0.45, 0.94);
  transform-origin: 0% 0%;
  border-radius: 8px;
  box-shadow: 0 2px 10px rgba(0, 0, 0, 0.3);
  overflow: visible;
  cursor: pointer;
  z-index: 10;
  margin-bottom: 3rem;
  margin-top: 1rem;
}

.poster-card:hover {
  transform: scale(1.5);
  box-shadow: 0 10px 25px rgba(0, 0, 0, 0.5);
  z-index: 100;
  overflow: visible;
  transform-style: preserve-3d;
  position: relative;
}

.poster-container:has(.poster-card:hover) ~ .poster-container {
  transform: translateX(100px);
}

.poster-container:hover ~ .poster-container {
  transition-delay: 0.12s;
  transform: translateX(100px);
}

.poster-card .hover-content {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  bottom: 0;
  background-color: #141414;
  opacity: 0;
  display: flex;
  flex-direction: column;
  border-radius: 8px;
  transition: opacity 0.3s ease;
  overflow: hidden;
}

.poster-card:hover .hover-content {
  opacity: 1;
}

.poster-card:hover img.poster {
  opacity: 0;
}

.card-buttons {
  display: flex;
  gap: 0.5rem;
  justify-content: center;
  align-items: center;
}

.card-buttons a {
  transition: transform 0.2s ease;
}

.card-buttons a:hover {
  transform: scale(1.2);
}

.top-content-row {
  margin-top: 10px;
  margin-bottom: 10px;
  padding-left: 64px;
  padding-right: 64px;
  gap: 15px;
}
`;

interface TVShow {
  id: number;
  name: string;
  poster_path: string;
  backdrop_path: string;
  overview: string;
  vote_average: number;
  first_air_date: string;
  genre_ids?: number[];
  media_type: 'tv';
}

interface Category {
  id: string;
  title: string;
  items: TVShow[];
}

const MAIN_API = import.meta.env.VITE_MAIN_API;
const BACKUP_API = import.meta.env.VITE_BACKUP_API;
const TMDB_API_KEY = import.meta.env.VITE_TMDB_API_KEY || '';
const ITEMS_PER_PAGE = 100;
const ITEMS_PER_BATCH = 20;


const normalizeTVItem = <T extends { poster_path?: string | null; backdrop_path?: string | null; overview?: string | null }>(
  item: T
) => ({
  ...item,
  media_type: 'tv' as const,
  poster_path: item.poster_path || '',
  backdrop_path: item.backdrop_path || '',
  overview: item.overview || '',
});

const normalizeTVCategory = (category: Category): Category => ({
  ...category,
  items: category.items.map((item) => normalizeTVItem(item)) as any,
});

const TVShows: React.FC = () => {
  const ageLimit = useAgeLimit();
  const { t } = useTranslation();
  const [tvShows, setTVShows] = useState<TVShow[]>([]);
  const [featuredShows, setFeaturedShows] = useState<TVShow[]>([]);
  const [topContent, setTopContent] = useState<TVShow[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isTop10CardHovered, setIsTop10CardHovered] = useState(false);
  const top10RowRef = useRef<HTMLDivElement>(null);
  const [hoveredCardIndex, setHoveredCardIndex] = useState<number | null>(null);
  const [genreItems, setGenreItems] = useState<{ id: number; route: string; posters?: string[] }[]>([
    { id: 10759, route: genreSearchHref('tv', 10759) },
    { id: 16, route: genreSearchHref('tv', 16) },
    { id: 35, route: genreSearchHref('tv', 35) },
    { id: 80, route: genreSearchHref('tv', 80) },
    { id: 99, route: genreSearchHref('tv', 99) },
    { id: 18, route: genreSearchHref('tv', 18) },
    { id: 10751, route: genreSearchHref('tv', 10751) },
    { id: 10762, route: genreSearchHref('tv', 10762) },
    { id: 9648, route: genreSearchHref('tv', 9648) },
    { id: 10763, route: genreSearchHref('tv', 10763) },
    { id: 10764, route: genreSearchHref('tv', 10764) },
    { id: 10765, route: genreSearchHref('tv', 10765) },
    { id: 10766, route: genreSearchHref('tv', 10766) },
    { id: 10767, route: genreSearchHref('tv', 10767) },
    { id: 10768, route: genreSearchHref('tv', 10768) },
  ]);

  // Track page visit for Movix Wrapped
  useWrappedTracker({
    mode: 'page',
    pageData: { pageName: 'tv-shows' },
  });

  // Organize content by genres
  const organizeContentByCategories = (items: TVShow[]) => {
    // Filter out items without overview or poster
    const filteredItems = items.filter(item => item.overview && item.poster_path);

    // Create genre-based categories
    const genreMap: Record<number, TVShow[]> = {};

    filteredItems.forEach(item => {
      if (item.genre_ids && item.genre_ids.length > 0) {
        item.genre_ids.forEach(genreId => {
          if (!genreMap[genreId]) {
            genreMap[genreId] = [];
          }
          // Only add if not already in the array
          if (!genreMap[genreId].some(show => show.id === item.id)) {
            genreMap[genreId].push(item);
          }
        });
      }
    });

    // Convert the genre map to categories array
    const genreCategories: Category[] = Object.entries(genreMap)
      .map(([genreId, items]) => ({
        id: genreId,
        title: genreName(t, genreId, `Category ${genreId}`),
        items: items.slice(0, 15) // Réduit de 100 à 15 pour de meilleures performances
      }))
      .filter(category => category.items.length >= 3) // Réduit le minimum requis à 3 items au lieu de 5
      .sort((a, b) => b.items.length - a.items.length) // Sort by number of items
      .slice(0, 10); // Réduit de 100 à 10 catégories pour de meilleures performances

    // Additional dynamic categories based on air date
    // First, deduplicate the items array by TV show ID
    const uniqueShows = filteredItems.reduce((unique: TVShow[], item) => {
      if (!unique.some(show => show.id === item.id)) {
        unique.push(item);
      }
      return unique;
    }, []);

    const recentShows = uniqueShows
      .filter(item => item.first_air_date)
      .sort((a, b) => {
        const dateA = a.first_air_date ? new Date(a.first_air_date).getTime() : 0;
        const dateB = b.first_air_date ? new Date(b.first_air_date).getTime() : 0;
        return dateB - dateA;
      })
      .slice(0, 15); // Réduit de 40 à 15 pour de meilleures performances

    const orderedCategories: Category[] = [];

    if (recentShows.length >= 5) {
      orderedCategories.push({
        id: 'recent-shows',
        title: t('home.recentShows'),
        items: recentShows
      });
    }

    orderedCategories.push(...genreCategories);

    setCategories((makeExclusiveCategories(orderedCategories, {
      minItems: getMinimumCarouselCategoryItems(),
      limit: 10,
      perCategoryLimit: 15
    })).map(normalizeTVCategory));
  };

  const fetchTVShows = async () => {
    try {
      setLoading(true);

      // Check for cached data first
      const cachedData = readSessionStorage(`movix_tvshows_data${ageCacheSuffix(ageLimit)}`);
      const cacheTimestamp = readSessionStorage(`movix_tvshows_data${ageCacheSuffix(ageLimit)}_timestamp`);

      // Use cache if it exists and is less than 15 minutes old
      if (cachedData && cacheTimestamp) {
        const isRecent = (Date.now() - parseInt(cacheTimestamp)) < 15 * 60 * 1000; // 15 minutes

        if (isRecent) {
          try {
            const parsedData = JSON.parse(cachedData);
            if (!Array.isArray(parsedData?.featuredShows)
              || !Array.isArray(parsedData?.topContent)
              || !Array.isArray(parsedData?.tvShows)) {
              throw new Error('Invalid TV shows cache');
            }
            setFeaturedShows(parsedData.featuredShows.map(normalizeTVItem) as any);
            setTopContent(parsedData.topContent.map(normalizeTVItem) as any);
            setTVShows(parsedData.tvShows);
            // Regenerate categories from cached TV shows
            if (parsedData.tvShows && parsedData.tvShows.length > 0) {
              organizeContentByCategories(parsedData.tvShows);
            }
            setLoading(false);
            return;
          } catch {
            // Cache illisible : les données réseau restent la source de repli.
          }
        }
      }

      // Obtenir les séries avec un focus sur celles avec production élevée / adaptations cinéma
      const tmdbResponse = await getTmdbList(`https://api.themoviedb.org/3/discover/tv`, {
        params: {
          api_key: TMDB_API_KEY,
          language: getTmdbLanguage(),
          page: 1,
          sort_by: 'popularity.desc',
          with_genres: '10759|18|10768', // Action & Adventure, Drama, War (genres souvent liés aux adaptations cinéma)
          'vote_average.gte': 7.0, // Filtre pour les séries mieux notées (souvent à plus grand budget)
          'vote_count.gte': 100, // Avoir un nombre minimum de votes
          include_adult: false
        }
      }, ageLimit);

      // Obtenir plus de variété pour les genres
      const genreRequests = [
        // Séries comédie (pages 1-3)
        ...Array.from({ length: 3 }, (_, i) =>
          getTmdbList(`https://api.themoviedb.org/3/discover/tv`, {
            params: {
              api_key: TMDB_API_KEY,
              language: getTmdbLanguage(),
              page: i + 1,
              sort_by: 'popularity.desc',
              with_genres: '35', // Comédie
              include_adult: false
            }
          }, ageLimit)
        ),
        // Séries science-fiction et fantastique (pages 1-3)
        ...Array.from({ length: 3 }, (_, i) =>
          getTmdbList(`https://api.themoviedb.org/3/discover/tv`, {
            params: {
              api_key: TMDB_API_KEY,
              language: getTmdbLanguage(),
              page: i + 1,
              sort_by: 'popularity.desc',
              with_genres: '10765', // Science-Fiction & Fantastique
              include_adult: false
            }
          }, ageLimit)
        ),
        // Séries crime (pages 1-3)
        ...Array.from({ length: 3 }, (_, i) =>
          getTmdbList(`https://api.themoviedb.org/3/discover/tv`, {
            params: {
              api_key: TMDB_API_KEY,
              language: getTmdbLanguage(),
              page: i + 1,
              sort_by: 'popularity.desc',
              with_genres: '80', // Crime
              include_adult: false
            }
          }, ageLimit)
        ),
        // Séries documentaires (pages 1-3)
        ...Array.from({ length: 3 }, (_, i) =>
          getTmdbList(`https://api.themoviedb.org/3/discover/tv`, {
            params: {
              api_key: TMDB_API_KEY,
              language: getTmdbLanguage(),
              page: i + 1,
              sort_by: 'popularity.desc',
              with_genres: '99', // Documentaire
              include_adult: false
            }
          }, ageLimit)
        ),
        // Séries dramatiques (pages 1-3)
        ...Array.from({ length: 3 }, (_, i) =>
          getTmdbList(`https://api.themoviedb.org/3/discover/tv`, {
            params: {
              api_key: TMDB_API_KEY,
              language: getTmdbLanguage(),
              page: i + 1,
              sort_by: 'popularity.desc',
              with_genres: '18', // Drame
              include_adult: false
            }
          }, ageLimit)
        ),
        // Séries mystère (pages 1-3)
        ...Array.from({ length: 3 }, (_, i) =>
          getTmdbList(`https://api.themoviedb.org/3/discover/tv`, {
            params: {
              api_key: TMDB_API_KEY,
              language: getTmdbLanguage(),
              page: i + 1,
              sort_by: 'popularity.desc',
              with_genres: '9648', // Mystère
              include_adult: false
            }
          }, ageLimit)
        ),
      ];

      const genreResponses = await Promise.all(genreRequests);

      // Filter out shows without poster_path or overview
      const validShows = tmdbResponse.data.results.filter((show: TVShow) =>
        show.poster_path && show.overview && show.overview.trim() !== '').map((show: TVShow) => ({
          ...show,
          media_type: 'tv'
        }));

      // Extraire et ajouter les séries supplémentaires
      const additionalShows = genreResponses.flatMap(response =>
        response.data.results
          .filter((show: TVShow) => show.poster_path && show.overview && show.overview.trim() !== '')
          .map((show: TVShow) => ({
            ...show,
            media_type: 'tv'
          }))
      );

      // Combiner toutes les séries en évitant les doublons
      const allShows = [...validShows];

      additionalShows.forEach(newShow => {
        if (!allShows.some(show => show.id === newShow.id)) {
          allShows.push(newShow);
        }
      });

      if (allShows.length > 0) {
        // Sélectionner plusieurs séries pour le slider
        const heroShows = allShows
          .filter((show: TVShow) => show.backdrop_path && show.overview)
          .slice(0, 8); // Augmenté: de 5 à 8 séries dans le slider
        setFeaturedShows(heroShows.map(normalizeTVItem) as any);

        // Get trending TV shows for today
        try {
          const trendingResponse = await getTmdbList(`https://api.themoviedb.org/3/trending/tv/day`, {
            params: {
              api_key: TMDB_API_KEY,
              language: getTmdbLanguage()
            }
          }, ageLimit);

          // Filtrer les séries pour exclure celles qui ne sont pas encore sorties et les séries chinoises
          const today = new Date();
          const trendingShows = trendingResponse.data.results
            .filter((show: TVShow) => {
              // Vérifier si la série est sortie
              if (!show.first_air_date) return false;
              const releaseDate = new Date(show.first_air_date);
              // Compare dates by setting time to midnight for accurate same-day comparison
              const releaseDateOnly = new Date(releaseDate.setHours(0, 0, 0, 0));
              const todayOnly = new Date(today.setHours(0, 0, 0, 0));
              if (releaseDateOnly > todayOnly) return false;

              // Vérifier si la série a une affiche et une description
              if (!show.poster_path || !show.overview) return false;

              // Vérifier si la série n'est pas chinoise (en excluant les séries avec des caractères chinois dans le titre)
              const hasChineseChars = /[\u4e00-\u9fff]/.test(show.name);
              if (hasChineseChars) return false;

              return true;
            })
            .slice(0, 10);

          setTopContent(trendingShows.map(normalizeTVItem) as any);
        } catch (error) {
          console.error('Error fetching trending TV shows:', error);
          // Fallback au tri par note moyenne si les séries tendances échouent
          const top10 = [...allShows]
            .sort((a, b) => b.vote_average - a.vote_average)
            .slice(0, 10);
          setTopContent(top10.map(normalizeTVItem) as any);
        }

        // Organize content by categories
        organizeContentByCategories(allShows);
      }

      setTVShows(allShows);

      // Cache the data
      const heroShows = allShows
        .filter((show: TVShow) => show.backdrop_path && show.overview)
        .slice(0, 8);

      // Get top content for cache
      let topContentCache: TVShow[] = [];
      try {
        const today = new Date();
        topContentCache = allShows
          .filter((show: TVShow) => {
            if (!show.first_air_date) return false;
            const releaseDate = new Date(show.first_air_date);
            const releaseDateOnly = new Date(releaseDate.setHours(0, 0, 0, 0));
            const todayOnly = new Date(new Date(today).setHours(0, 0, 0, 0));
            if (releaseDateOnly > todayOnly) return false;
            if (!show.poster_path || !show.overview) return false;
            const hasChineseChars = /[\u4e00-\u9fff]/.test(show.name);
            if (hasChineseChars) return false;
            return true;
          })
          .slice(0, 10);
      } catch {
        topContentCache = [...allShows]
          .sort((a, b) => b.vote_average - a.vote_average)
          .slice(0, 10);
      }

      const cacheData = {
        featuredShows: heroShows,
        topContent: topContentCache,
        tvShows: allShows,
        categories: [] // Categories will be regenerated from tvShows
      };

      if (writeSessionStorage(`movix_tvshows_data${ageCacheSuffix(ageLimit)}`, JSON.stringify(cacheData))) {
        writeSessionStorage(`movix_tvshows_data${ageCacheSuffix(ageLimit)}_timestamp`, Date.now().toString());
      }
    } catch (error) {
      console.error('Error fetching TV shows:', error);
      setError(t('home.errorLoadingData'));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchTVShows();
  }, [ageLimit]);

  // Affiches des tuiles de genre (deux par genre, sans doublon), gardées 24 h
  useEffect(() => {
    const cacheKey = `movix_tv_genre_posters${ageCacheSuffix(ageLimit)}`;
    const cacheTsKey = `movix_tv_genre_posters${ageCacheSuffix(ageLimit)}_ts`;
    const cached = readSessionStorage(cacheKey);
    const cachedTs = readSessionStorage(cacheTsKey);
    const oneDayMs = 24 * 60 * 60 * 1000;
    // Limite changée : ni les affiches de l'ancienne, ni un chargement resté en route.
    let cancelled = false;
    setGenreItems((items) => items.map((g) => ({ ...g, posters: undefined })));
    const load = async () => {
      if (cached && cachedTs && (Date.now() - parseInt(cachedTs)) < oneDayMs) {
        try {
          const parsed = JSON.parse(cached);
          if (!Array.isArray(parsed)) throw new Error('Invalid TV genre image cache');
          setGenreItems(parsed);
          return;
        } catch {
          // Cache illisible : récupérer de nouvelles images.
        }
      }

      try {
        const candidates = await Promise.all(genreItems.map(async (g) => {
          try {
            return await getGenrePosterCandidates('tv', {
              api_key: TMDB_API_KEY,
              language: getTmdbLanguage(),
              with_genres: g.id,
              sort_by: 'popularity.desc',
              include_adult: false,
              page: 1
            }, ageLimit);
          } catch (_) {
            return [];
          }
        }));
        if (cancelled) return;
        const posters = pickGenrePosters(candidates);
        const updated = genreItems.map((g, index) => ({ ...g, posters: posters[index] }));
        setGenreItems(updated);
        if (writeSessionStorage(cacheKey, JSON.stringify(updated))) {
          writeSessionStorage(cacheTsKey, Date.now().toString());
        }
      } catch (_) {
        // ignore
      }
    };
    load();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ageLimit]);

  useEffect(() => {
    // Simple title for TV Shows page
    document.title = `${t('tvShows.title')} - Movix`;
  }, []);

  useEffect(() => {
    const container = top10RowRef.current;
    if (!container) return;
    if (hoveredCardIndex === null) return;

    // Prevent horizontal scroll but allow vertical scroll
    const preventScroll = (e: Event) => {
      if (e instanceof WheelEvent && Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
        e.preventDefault();
        e.stopPropagation();
        return false;
      }
    };
    // Prevent keyboard scroll
    const preventKey = (e: KeyboardEvent) => {
      const keys = ['ArrowLeft', 'ArrowRight', ' ', 'PageUp', 'PageDown', 'Home', 'End'];
      if (keys.includes(e.key)) {
        e.preventDefault();
        e.stopPropagation();
        return false;
      }
    };
    container.addEventListener('wheel', preventScroll, { passive: false });
    container.addEventListener('keydown', preventKey, { passive: false });
    return () => {
      container.removeEventListener('wheel', preventScroll);
      container.removeEventListener('keydown', preventKey);
    };
  }, [hoveredCardIndex]);

  const trendingTitle = useMemo(
    () => <CarouselTitle icon={Flame} iconClass="text-red-600" label={t('home.trendingToday')} />,
    [t]
  );

  const categoryTitles = useMemo(
    () => categories.map((c) => <CarouselTitle label={typeof c.title === 'string' ? c.title : String(c.title)} />),
    [categories]
  );

  const genresTitle = useMemo(
    () => <CarouselTitle icon={Compass} iconClass="text-white" label={t('genres.findByGenre')} />,
    [t]
  );

  if (error) {
    return (
      <div className="flex items-center justify-center h-screen">
        <div className="bg-red-600/10 text-red-600 px-6 py-4 rounded-lg">
          {error}
        </div>
      </div>
    );
  }

  if (loading && tvShows.length === 0) {
    return (
      <CatalogSkeleton variant="tv" />
    );
  }

  return (
    <div className="min-h-screen bg-black text-white">
      <style>{heroSliderStyles}</style>

      {/* Hero Section */}
      <div className="relative w-full pt-16 md:pt-20 lg:pt-24">
        {featuredShows.length > 0 && (
          <HeroSlider items={featuredShows as any} promoPage="tv" />
        )}
      </div>

      {/* Section visuelle des genres */}
      <div className="w-full bg-black py-6 relative mt-8 z-[20] px-4 md:px-8">
        <EmblaCarouselGenres
          title={genresTitle}
          items={genreItems.map((genre) => ({ ...genre, name: genreName(t, genre.id) }))}
        />
      </div>

      {/* Content Sections */}
      <div className="pb-12 -mt-4 relative z-[20]">
        {/* Top 10 Section - Section prioritaire (index 0) */}
        {topContent.length > 0 && (
          <div className="px-4 md:px-8">
            <LazySection index={0} immediateLoadCount={IMMEDIATE_LOAD_COUNT}>
              <EmblaCarousel
                title={trendingTitle}
                items={topContent}
                mediaType="top10"
                showRanking={true}
              />
            </LazySection>
          </div>
        )}

        {/* Category Rows - Lazy loaded (index 1+) */}
        {categories.length > 0 && categories.map((category, catIndex) => (
          <div key={`wrap-${category.id}`} className="px-4 md:px-8">
            <LazySection key={`lazy-${category.id}`} index={1 + catIndex} immediateLoadCount={IMMEDIATE_LOAD_COUNT}>
              <EmblaCarousel
                key={category.id}
                title={categoryTitles[catIndex]}
                items={category.items}
                mediaType={category.id}
              />
            </LazySection>
          </div>
        ))}

        <TelegramPromotion />
      </div>

      {/* Spacer div to maintain structure */}
      <div></div>
    </div>
  );
};

export default TVShows;
