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
  path: '/discover/tv',
  type: 'tv',
  params: { sort_by: 'popularity.desc', with_genres: '10759|18|10768', 'vote_average.gte': '7', 'vote_count.gte': '100' },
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

const TVShows = () => {
  const { t } = useTranslation();
  const ageLimit = useAgeLimit();
  const { titles: heroTitles, failed } = useHeroTitles(HERO, getTmdbLanguage());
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
    document.title = `${t('tvShows.title')} - Movix`;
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

  if (!heroTitles) return <CatalogSkeleton variant="tv" />;

  return (
    <div className="min-h-screen bg-black text-white">
      <style>{rowStyles}</style>

      <div className="relative w-full pt-16 md:pt-20 lg:pt-24">
        {heroTitles.length > 0 && <HeroSlider items={heroTitles} promoPage="tv" />}
      </div>

      <div className={`w-full bg-black py-6 relative mt-8 z-[20] ${DETAILS_GRID}`}>
        <EmblaCarouselGenres title={genresTitle} items={genreItems.map((genre) => ({ ...genre, name: genreName(t, genre.id) }))} />
      </div>

      <div className="pb-12 -mt-4 relative z-[20]">
        <CatalogRows page="series" rowClassName={DETAILS_GRID} />
        <TelegramPromotion />
      </div>
    </div>
  );
};

export default TVShows;
