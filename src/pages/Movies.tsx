import { DETAILS_GRID } from '@/components/details/layout';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import HeroSlider from '../components/HeroSlider';
import CatalogRows from '../components/CatalogRows';
import CatalogSkeleton from '../components/skeletons/CatalogSkeleton';
import EmblaCarouselGenres from '../components/EmblaCarouselGenres';
import CarouselTitle from '../components/CarouselTitle';
import { Compass, WifiOff } from 'lucide-react';
import { EmptyState } from '../components/profile/ui';

import TelegramPromotion from '../components/TelegramPromotion';
import { useWrappedTracker } from '../hooks/useWrappedTracker';
import { useHeroTitles } from '../hooks/useHeroTitles';
import { getTmdbLanguage } from '../i18n';
import { readSessionStorage, writeSessionStorage } from '../utils/browserStorage';
import { genreName } from '@/utils/genreNames';
import { genreSearchHref } from '@/utils/genreSearchLink';
import { pickGenrePosters } from '@/utils/genreTiles';
import { useAgeLimit } from '../hooks/useAgeUnrestricted';
import { ageCacheSuffix, getGenrePosterCandidates } from '../utils/tmdbList';

const TMDB_API_KEY = import.meta.env.VITE_TMDB_API_KEY || '';

const HERO = {
  path: '/discover/movie',
  type: 'movie',
  params: { sort_by: 'popularity.desc', with_release_type: '2|3' },
} as const;

const rowStyles = `
.content-row-container {
  padding: 5px 0px 40px 0px;
  margin-top: -30px;
  overflow: visible !important;
  position: relative;
  z-index: 1;
}
`;

const Movies = () => {
  const { t } = useTranslation();
  const ageLimit = useAgeLimit();
  const { titles: heroTitles, failed } = useHeroTitles(HERO, getTmdbLanguage());
  const [genreItems, setGenreItems] = useState<{ id: number; route: string; posters?: string[] }[]>([
    { id: 28, route: genreSearchHref('movie', 28) },
    { id: 12, route: genreSearchHref('movie', 12) },
    { id: 16, route: genreSearchHref('movie', 16) },
    { id: 35, route: genreSearchHref('movie', 35) },
    { id: 80, route: genreSearchHref('movie', 80) },
    { id: 99, route: genreSearchHref('movie', 99) },
    { id: 18, route: genreSearchHref('movie', 18) },
    { id: 10751, route: genreSearchHref('movie', 10751) },
    { id: 14, route: genreSearchHref('movie', 14) },
    { id: 36, route: genreSearchHref('movie', 36) },
    { id: 27, route: genreSearchHref('movie', 27) },
    { id: 10402, route: genreSearchHref('movie', 10402) },
    { id: 9648, route: genreSearchHref('movie', 9648) },
    { id: 10749, route: genreSearchHref('movie', 10749) },
    { id: 878, route: genreSearchHref('movie', 878) },
    { id: 10770, route: genreSearchHref('movie', 10770) },
    { id: 53, route: genreSearchHref('movie', 53) },
    { id: 10752, route: genreSearchHref('movie', 10752) },
    { id: 37, route: genreSearchHref('movie', 37) },
  ]);

  // Track page visit for Movix Wrapped
  useWrappedTracker({
    mode: 'page',
    pageData: { pageName: 'movies' },
  });

  // Affiches des tuiles de genre (deux par genre, sans doublon), gardées 1 jour
  useEffect(() => {
    const cacheKey = `movix_movie_genre_posters${ageCacheSuffix(ageLimit)}`;
    const cacheTsKey = `movix_movie_genre_posters${ageCacheSuffix(ageLimit)}_ts`;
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
          if (!Array.isArray(parsed)) throw new Error('Invalid movie genre image cache');
          setGenreItems(parsed);
          return;
        } catch {
          // Cache illisible : récupérer de nouvelles images.
        }
      }

      try {
        const candidates = await Promise.all(genreItems.map(async (g) => {
          try {
            return await getGenrePosterCandidates('movie', {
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
    document.title = `${t('movies.title')} - Movix`;
  }, [t]);

  const genresTitle = useMemo(
    () => <CarouselTitle icon={Compass} iconClass="text-white" label={t('genres.findByGenre')} />,
    [t]
  );

  if (failed) {
    return (
      <div className="flex items-center justify-center h-screen">
        <EmptyState
          icon={<WifiOff />}
          title={t('home.errorLoadingData')}
          description={t('common.checkConnection')}
          action={{ label: t('common.retry'), onClick: () => window.location.reload() }}
        />
      </div>
    );
  }

  if (!heroTitles) return <CatalogSkeleton variant="movies" />;

  return (
    <div className="min-h-screen bg-black text-white">
      <style>{rowStyles}</style>

      <div className="relative w-full pt-16 md:pt-20 lg:pt-24">
        {heroTitles.length > 0 && <HeroSlider items={heroTitles} promoPage="movies" />}
      </div>

      <div className={`w-full bg-black py-6 relative mt-8 z-[20] ${DETAILS_GRID}`}>
        <EmblaCarouselGenres title={genresTitle} items={genreItems.map((genre) => ({ ...genre, name: genreName(t, genre.id) }))} />
      </div>

      <div className="pb-12 relative z-[20]">
        <CatalogRows page="movies" rowClassName={DETAILS_GRID} />
        <TelegramPromotion />
      </div>
    </div>
  );
};

export default Movies;
