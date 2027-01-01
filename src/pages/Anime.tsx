import { DETAILS_GRID } from '@/components/details/layout';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import axios from 'axios';
import { useTranslation } from 'react-i18next';
import { WifiOff } from 'lucide-react';
import { EmptyState } from '../components/profile/ui';
import HeroSlider from '../components/HeroSlider';
import CatalogRows from '../components/CatalogRows';
import CatalogSkeleton from '../components/skeletons/CatalogSkeleton';
import EmblaCarouselGenres from '../components/EmblaCarouselGenres';
import TelegramPromotion from '../components/TelegramPromotion';
import { useWrappedTracker } from '../hooks/useWrappedTracker';
import { getTmdbLanguage } from '../i18n';
import { getNumericAge } from '../utils/certificationUtils';
import { resolveTmdbKeywordId } from '../utils/tmdbKeywords';
import {
  fetchAnimeCatalogue,
  fetchAnimeHome,
  type AnimeHomePayload,
  type AnimeHomeShow,
} from '../services/animeSamaService';
import { pickGenrePosters } from '@/utils/genreTiles';
import { ANIME_GENRE_TILES, animeCatalogHref, animeGenreLabel } from '@/utils/animeSamaGenres';

const TMDB_API_KEY = import.meta.env.VITE_TMDB_API_KEY || '';
const DATA_CACHE_TTL_MS = 15 * 60 * 1000;
const MATURE_ANIME_AGE_THRESHOLD = 17;
const CONTENT_RATING_REGION_PRIORITY = ['FR', 'US', 'JP', 'GB', 'CA'] as const;
const CONTENT_RATING_CACHE_PREFIX = 'movix_anime_content_rating_';
const CONTENT_RATING_CONCURRENCY = 12;

type AnimeShow = AnimeHomeShow;

// Genres TMDB du repli (`loadAnimeShowsFromTmdb`) : listes et rangées par genre.
const ANIME_GENRE_CONFIG = [
  { id: 16, discoverGenres: '16' },
  { id: 10759, discoverGenres: '16,10759' },
  { id: 10765, discoverGenres: '16,10765' },
  { id: 35, discoverGenres: '16,35' },
  { id: 18, discoverGenres: '16,18' },
  { id: 9648, discoverGenres: '16,9648' },
  { id: 10751, discoverGenres: '16,10751' },
  { id: 10762, discoverGenres: '16,10762' },
] as const;

// Tuiles « Parcourir par genre » : genres d'anime-sama, vers le catalogue.
const TILE_POSTERS_CACHE_KEY = 'movix_anime_genre_tiles_v1';
const TILE_POSTER_FETCH_LIMIT = 8;
// Tuile « Tous les animes » : affiches du genre Animation de la page.
const ALL_ANIME_TILE = { id: 'all', color: '#0e7490' } as const;

const uniqueById = (items: AnimeShow[]) =>
  items.filter((item, index, self) => index === self.findIndex((candidate) => candidate.id === item.id));

const isValidAnimeShow = (show: AnimeShow) =>
  Boolean(show?.id && show?.name && show?.poster_path && show?.overview?.trim());

const compareAnimeTitles = (left: AnimeShow, right: AnimeShow) =>
  left.name.localeCompare(right.name, undefined, { sensitivity: 'base', numeric: true });

const compareAnimeByPopularity = (left: AnimeShow, right: AnimeShow) => {
  const popularityDiff = (right.popularity ?? 0) - (left.popularity ?? 0);
  if (popularityDiff !== 0) {
    return popularityDiff;
  }

  const voteCountDiff = (right.vote_count ?? 0) - (left.vote_count ?? 0);
  if (voteCountDiff !== 0) {
    return voteCountDiff;
  }

  const ratingDiff = (right.vote_average ?? 0) - (left.vote_average ?? 0);
  if (ratingDiff !== 0) {
    return ratingDiff;
  }

  return compareAnimeTitles(left, right);
};

const buildAnimeDiscoverParams = (
  language: string,
  keywordId: number | null,
  overrides: Record<string, string | number | boolean> = {},
) => ({
  api_key: TMDB_API_KEY,
  language,
  include_adult: false,
  with_genres: '16',
  sort_by: 'popularity.desc',
  'vote_count.gte': 25,
  ...(keywordId ? { with_keywords: String(keywordId) } : {}),
  ...overrides,
});

const getPreferredContentCertification = (contentRatings: Array<{ iso_3166_1?: string; rating?: string }>) => {
  for (const region of CONTENT_RATING_REGION_PRIORITY) {
    const match = contentRatings.find((item) => item.iso_3166_1 === region && item.rating);
    if (match?.rating) {
      return match.rating;
    }
  }

  const fallback = contentRatings.find((item) => item.rating);
  return fallback?.rating || '';
};

const getCachedContentAge = (showId: number) => {
  try {
    const cachedValue = sessionStorage.getItem(`${CONTENT_RATING_CACHE_PREFIX}${showId}`);
    if (!cachedValue) {
      return null;
    }

    const parsedValue = JSON.parse(cachedValue) as { age?: number };
    return typeof parsedValue.age === 'number' ? parsedValue.age : null;
  } catch {
    return null;
  }
};

const setCachedContentAge = (showId: number, age: number) => {
  try {
    sessionStorage.setItem(`${CONTENT_RATING_CACHE_PREFIX}${showId}`, JSON.stringify({ age }));
  } catch {
    // Ignore cache write failures.
  }
};

const getAnimeContentAge = async (showId: number) => {
  const cachedAge = getCachedContentAge(showId);
  if (cachedAge !== null) {
    return cachedAge;
  }

  try {
    const response = await axios.get(`https://api.themoviedb.org/3/tv/${showId}/content_ratings`, {
      params: {
        api_key: TMDB_API_KEY,
      },
    });

    const contentRatings = Array.isArray(response.data?.results) ? response.data.results : [];
    const certification = getPreferredContentCertification(contentRatings);
    const age = certification ? getNumericAge(certification) : 0;
    setCachedContentAge(showId, age);
    return age;
  } catch {
    setCachedContentAge(showId, 0);
    return 0;
  }
};

const filterMatureAnime = async (items: AnimeShow[]) => {
  const results: AnimeShow[] = [];

  for (let index = 0; index < items.length; index += CONTENT_RATING_CONCURRENCY) {
    const chunk = items.slice(index, index + CONTENT_RATING_CONCURRENCY);
    const ages = await Promise.all(chunk.map((item) => getAnimeContentAge(item.id)));

    chunk.forEach((item, chunkIndex) => {
      if (ages[chunkIndex] < MATURE_ANIME_AGE_THRESHOLD) {
        results.push(item);
      }
    });
  }

  return results;
};

/**
 * Repli quand le serveur n'a pas la page (premier calcul en cours, panne) : le
 * navigateur interroge TMDB lui-même, comme le fait le serveur
 * (API/Mainapi/utils/animeHome.js). Les tuiles de genre reprennent les mêmes
 * listes que les rangées, sans nouvelle demande.
 */
const loadAnimeShowsFromTmdb = async (language: string) => {
  const animeKeywordId = await resolveTmdbKeywordId('anime', language);
  const requests: Array<{ genreId: number | null; params: ReturnType<typeof buildAnimeDiscoverParams> }> = [
    ...Array.from({ length: 3 }, (_, index) => ({
      genreId: index === 0 ? 16 : null,
      params: buildAnimeDiscoverParams(language, animeKeywordId, { page: index + 1 }),
    })),
    ...ANIME_GENRE_CONFIG.filter((genre) => genre.id !== 16).map((genre) => ({
      genreId: genre.id,
      params: buildAnimeDiscoverParams(language, animeKeywordId, { page: 1, with_genres: genre.discoverGenres }),
    })),
  ];

  const responses = await Promise.all(
    requests.map(({ params }) => axios.get('https://api.themoviedb.org/3/discover/tv', { params })),
  );
  const resultsOf = responses.map((response) =>
    (Array.isArray(response.data?.results) ? (response.data.results as AnimeShow[]) : [])
      .filter((show) => show?.id && show.poster_path)
      .map((show) => ({ ...show, media_type: 'tv' as const })),
  );

  const candidates = uniqueById(resultsOf.flat());
  const safeIds = new Set((await filterMatureAnime(candidates)).map((show) => show.id));
  const shows = candidates
    .filter((show) => isValidAnimeShow(show) && safeIds.has(show.id))
    .sort(compareAnimeByPopularity);

  const posters = pickGenrePosters(ANIME_GENRE_CONFIG.map((genre) =>
    (resultsOf[requests.findIndex((request) => request.genreId === genre.id)] ?? [])
      .filter((show) => safeIds.has(show.id)),
  ));
  const genrePosters = Object.fromEntries(ANIME_GENRE_CONFIG.map((genre, index) => [genre.id, posters[index]]));

  return { shows, genrePosters };
};

/**
 * Deux affiches par tuile de genre, tirées du catalogue (œuvres reliées à
 * TMDB), sans reprendre une œuvre déjà montrée par une tuile précédente.
 */
const loadGenreTilePosters = async (): Promise<Record<string, string[]>> => {
  try {
    const cached = JSON.parse(sessionStorage.getItem(TILE_POSTERS_CACHE_KEY) || 'null') as
      { at: number; posters: Record<string, string[]> } | null;
    if (cached && Date.now() - cached.at < DATA_CACHE_TTL_MS) return cached.posters;
  } catch {
    // Cache illisible : on recharge.
  }

  const pages = await Promise.all(ANIME_GENRE_TILES.map((tile) =>
    fetchAnimeCatalogue({ genre: tile.name, type: 'tv', linked: true, limit: TILE_POSTER_FETCH_LIMIT })));
  const picked = pickGenrePosters(pages.map((page) =>
    page.items.flatMap((item) => (item.tmdb && item.posterPath ? [{ id: item.tmdb.id, poster_path: item.posterPath }] : []))));
  const posters = Object.fromEntries(ANIME_GENRE_TILES.map((tile, index) => [tile.name, picked[index]]));
  if (pages.some((page) => page.items.length > 0)) {
    try {
      sessionStorage.setItem(TILE_POSTERS_CACHE_KEY, JSON.stringify({ at: Date.now(), posters }));
    } catch {
      // Ignore cache write failures.
    }
  }
  return posters;
};

const readHomeCache = (key: string): AnimeHomePayload | null => {
  try {
    const cached = JSON.parse(sessionStorage.getItem(key) || 'null') as (AnimeHomePayload & { at?: number }) | null;
    if (cached && Date.now() - Number(cached.at) < DATA_CACHE_TTL_MS
      && Array.isArray(cached.shows) && cached.shows.length > 0) {
      return cached;
    }
  } catch {
    // Cache illisible : on recharge.
  }
  return null;
};

const writeHomeCache = (key: string, home: AnimeHomePayload) => {
  try {
    sessionStorage.setItem(key, JSON.stringify({ ...home, at: Date.now() }));
  } catch {
    // Ignore cache write failures.
  }
};

const Anime: React.FC = () => {
  const { t, i18n } = useTranslation();
  const tmdbLanguage = getTmdbLanguage();
  const [featuredShows, setFeaturedShows] = useState<AnimeShow[]>([]);
  const [genreImages, setGenreImages] = useState<Record<number, string[] | undefined>>({});
  const [tilePosters, setTilePosters] = useState<Record<string, string[] | undefined>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const homeCacheKey = `movix_anime_home_v1_${tmdbLanguage}`;

  useWrappedTracker({
    mode: 'page',
    pageData: { pageName: 'anime' },
  });

  const genreItems = useMemo(() => [
    {
      ...ALL_ANIME_TILE,
      name: t('animeCatalog.allAnime'),
      route: animeCatalogHref(),
      posters: genreImages[16],
    },
    ...ANIME_GENRE_TILES.map((tile) => ({
      id: tile.name,
      name: animeGenreLabel(tile.name, i18n.resolvedLanguage ?? i18n.language ?? 'fr'),
      route: animeCatalogHref(tile.name),
      color: tile.color,
      posters: tilePosters[tile.name],
    })),
  ], [genreImages, i18n.language, i18n.resolvedLanguage, t, tilePosters]);

  // Affiches des tuiles : après le reste de la page, elles ne la retardent pas.
  useEffect(() => {
    if (loading) return undefined;
    let cancelled = false;
    loadGenreTilePosters().then((posters) => {
      if (!cancelled) setTilePosters(posters);
    });
    return () => {
      cancelled = true;
    };
  }, [loading]);

  const applyShows = useCallback((shows: AnimeShow[]) => {
    setFeaturedShows(shows.filter((show) => show.backdrop_path && show.overview).slice(0, 8));
  }, []);

  // Une seule demande au serveur, qui a déjà interrogé TMDB pour tout le monde.
  // S'il n'a pas encore la page, elle est construite ici depuis TMDB.
  useEffect(() => {
    let cancelled = false;

    const applyHome = (home: AnimeHomePayload) => {
      applyShows(home.shows);
      setGenreImages(home.genrePosters);
    };

    const load = async () => {
      setLoading(true);
      setError(null);

      const cached = readHomeCache(homeCacheKey);
      if (cached) {
        applyHome(cached);
        setLoading(false);
        return;
      }

      const home = await fetchAnimeHome(tmdbLanguage);
      if (cancelled) {
        return;
      }
      if (home) {
        applyHome(home);
        writeHomeCache(homeCacheKey, home);
        setLoading(false);
        return;
      }

      try {
        const { shows, genrePosters } = await loadAnimeShowsFromTmdb(tmdbLanguage);
        if (cancelled) {
          return;
        }
        applyShows(shows);
        setGenreImages(genrePosters);
        setLoading(false);

        writeHomeCache(homeCacheKey, { language: tmdbLanguage, updatedAt: Date.now(), shows, genrePosters });
      } catch (fetchError) {
        if (cancelled) {
          return;
        }
        console.error('Error fetching anime shows:', fetchError);
        setError(t('home.errorLoadingData'));
        setLoading(false);
      }
    };

    load();
    return () => {
      cancelled = true;
    };
  }, [applyShows, homeCacheKey, t, tmdbLanguage]);

  useEffect(() => {
    document.title = `${t('animePage.title')} - Movix`;
  }, [i18n.language, t]);

  if (error) {
    return (
      <div className="flex items-center justify-center h-screen">
        <EmptyState
          icon={<WifiOff />}
          title={error}
          description={t('common.checkConnection')}
          action={{ label: t('common.retry'), onClick: () => window.location.reload() }}
        />
      </div>
    );
  }

  if (loading) {
    return (
      <CatalogSkeleton variant="anime" />
    );
  }

  return (
    <div className="min-h-screen bg-black text-white">
      <div className="relative w-full pt-16 md:pt-20 lg:pt-24">
        {featuredShows.length > 0 && (
          <HeroSlider
            items={featuredShows.map((show) => ({ ...show, media_type: 'tv' }))}
            promoPage="anime"
          />
        )}
      </div>

      <div className={`w-full bg-black py-6 relative mt-8 z-[20] ${DETAILS_GRID}`}>
        <EmblaCarouselGenres
          title={<span><span className="text-white mr-2">🧭</span><span>{t('genres.findByGenre')}</span></span>}
          items={genreItems}
        />
      </div>

      <div className="pb-12 -mt-4 relative z-[20]">
        <CatalogRows page="anime" rowClassName={DETAILS_GRID} />

        <TelegramPromotion />
      </div>
    </div>
  );
};

export default Anime;
