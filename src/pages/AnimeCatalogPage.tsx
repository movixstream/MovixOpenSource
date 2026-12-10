import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router-dom';
import { ChevronDown, Film, RotateCw, Search, X } from 'lucide-react';
import SEO from '../components/SEO';
import { cn } from '@/lib/utils';
import { DETAILS_FOCUS, DETAILS_GRID, DETAILS_IMAGE_EDGE } from '@/components/details/layout';
import { DetailsButton } from '@/components/details/DetailsButton';
import { useImageQuality } from '@/hooks/useImageQuality';
import { getTmdbImageProps } from '@/utils/tmdbImages';
import { PrefetchLink as Link } from '@/routing/PrefetchLink';
import { useWrappedTracker } from '@/hooks/useWrappedTracker';
import {
  fetchAnimeCatalogue,
  fetchAnimeCatalogueGenres,
  type AnimeCatalogueItem,
  type AnimeCatalogueQuery,
} from '@/services/animeSamaService';
import {
  COMMON_GENRE_MIN,
  animeGenreLabel,
  cleanAnimeSamaGenres,
  foldGenre,
  type AnimeSamaGenre,
} from '@/utils/animeSamaGenres';

// Le serveur rend 60 œuvres au plus par page.
const PAGE_SIZE = 48;
// Genres trop rares pour être proposés, même dépliés.
const RARE_GENRE_MAX = 3;
const GENRES_CACHE_KEY = 'movix_anime_catalog_genres_v1';
const GENRES_CACHE_TTL_MS = 60 * 60 * 1000;
const SEARCH_DELAY_MS = 300;

const POSTER_GRID = 'grid grid-cols-3 gap-x-2.5 gap-y-4 md:grid-cols-4 md:gap-x-3.5 md:gap-y-5 lg:grid-cols-5 xl:grid-cols-6 2xl:grid-cols-7';

type Lang = '' | 'vf' | 'vostfr';
type Kind = '' | 'tv' | 'movie';
type Status = '' | 'ongoing' | 'finished';
type Sort = 'recent' | 'added' | 'name';

const pick = <T extends string>(value: string | null, allowed: readonly T[], fallback: T): T =>
  (allowed as readonly string[]).includes(value ?? '') ? (value as T) : fallback;

const readCachedGenres = (): AnimeSamaGenre[] | null => {
  try {
    const cached = JSON.parse(sessionStorage.getItem(GENRES_CACHE_KEY) || 'null') as { at: number; genres: AnimeSamaGenre[] } | null;
    if (cached && Date.now() - cached.at < GENRES_CACHE_TTL_MS && cached.genres.length > 0) return cached.genres;
  } catch {
    // Cache illisible : on recharge.
  }
  return null;
};

const detailsPath = (item: AnimeCatalogueItem) => (item.tmdb ? `/${item.tmdb.type}/${item.tmdb.id}` : '/anime');

function Poster({ item }: { item: AnimeCatalogueItem }) {
  const { effectiveImageQuality: quality } = useImageQuality();
  // Affiche TMDB d'abord, celle d'anime-sama ensuite, puis une case vide.
  const sources = useMemo(() => {
    const list: Array<React.ImgHTMLAttributes<HTMLImageElement>> = [];
    if (item.posterPath) {
      list.push(getTmdbImageProps(item.posterPath, {
        kind: 'poster', quality, role: 'card',
        sizes: '(min-width: 1536px) 13vw, (min-width: 1280px) 15vw, (min-width: 1024px) 18vw, (min-width: 768px) 23vw, 31vw',
      }));
    }
    if (item.image) list.push({ src: item.image });
    return list;
  }, [item.posterPath, item.image, quality]);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => { setAttempt(0); }, [sources]);

  const source = sources[attempt];
  if (!source) {
    return (
      <span aria-hidden="true" className="flex aspect-[2/3] items-center justify-center rounded-[10px] bg-white/[.06]">
        <Film className="size-5 text-white opacity-25" />
      </span>
    );
  }
  return (
    <img
      {...source}
      alt=""
      loading="lazy"
      decoding="async"
      onError={() => setAttempt((current) => current + 1)}
      className="block aspect-[2/3] w-full rounded-[10px] bg-white/[.06] object-cover transition-[filter] duration-200 group-hover:brightness-110 motion-reduce:transition-none"
    />
  );
}

function CatalogCard({ item }: { item: AnimeCatalogueItem }) {
  const { t } = useTranslation();
  const dubbed = item.languages.includes('vf');
  const kind = item.tmdb?.type === 'movie' ? t('animeCatalog.card.movie') : null;
  const meta = [item.year, kind].filter(Boolean).join(', ');
  return (
    <li>
      <Link to={detailsPath(item)} className={cn('group block rounded-[10px]', DETAILS_FOCUS)}>
        <span className={cn('relative block rounded-[10px]', DETAILS_IMAGE_EDGE)}>
          <Poster item={item} />
          {dubbed && (
            <span className="absolute left-1.5 top-1.5 rounded-md bg-black/70 px-1.5 py-0.5 text-[11px] font-semibold leading-none text-white backdrop-blur-sm">
              VF
            </span>
          )}
        </span>
        <span className="mt-2 block truncate text-[13px] font-medium text-white/90 md:text-sm">{item.name}</span>
        {meta && <span className="mt-0.5 block truncate text-xs text-white/45">{meta}</span>}
      </Link>
    </li>
  );
}

function GridSkeleton({ count }: { count: number }) {
  return (
    <ul className={POSTER_GRID} aria-hidden="true">
      {Array.from({ length: count }, (_, index) => (
        <li key={index}>
          <span className="block aspect-[2/3] animate-pulse-soft rounded-[10px] bg-white/[.06]" />
          <span className="mt-2 block h-3.5 w-3/4 animate-pulse-soft rounded bg-white/[.06]" />
        </li>
      ))}
    </ul>
  );
}

/** Groupe de choix exclusifs (langue, format, statut), en petites pastilles. */
function Segmented<T extends string>({
  label, value, options, onChange,
}: {
  label: string;
  value: T;
  options: Array<{ value: T; label: string }>;
  onChange: (value: T) => void;
}) {
  return (
    <div role="radiogroup" aria-label={label} className="flex items-center gap-0.5 rounded-full border border-white/[.1] bg-white/[.04] p-0.5">
      {options.map((option) => {
        const active = option.value === value;
        return (
          <button
            key={option.value || 'all'}
            type="button"
            role="radio"
            aria-checked={active}
            onClick={() => onChange(option.value)}
            className={cn(
              'h-8 whitespace-nowrap rounded-full px-3 text-[13px] font-medium transition-colors duration-150 motion-reduce:transition-none',
              active ? 'bg-white text-black' : 'text-white/65 hover:text-white',
              DETAILS_FOCUS,
            )}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

/**
 * Catalogue des animes, filtré comme sur anime-sama : genres du site, langue,
 * format, statut. Tout ce qui s'y trouve a une fiche et des épisodes sur
 * Movix (index du Main API, œuvres reliées à TMDB).
 */
const AnimeCatalogPage: React.FC = () => {
  const { t, i18n } = useTranslation();
  const language = i18n.resolvedLanguage ?? i18n.language ?? 'fr';
  const [params, setParams] = useSearchParams();

  useWrappedTracker({ mode: 'page', pageData: { pageName: 'anime' } });

  const genre = (params.get('genre') ?? '').trim();
  const lang = pick<Lang>(params.get('lang'), ['', 'vf', 'vostfr'], '');
  const kind = pick<Kind>(params.get('type'), ['', 'tv', 'movie'], '');
  const status = pick<Status>(params.get('status'), ['', 'ongoing', 'finished'], '');
  const sort = pick<Sort>(params.get('sort'), ['recent', 'added', 'name'], 'recent');
  const query = (params.get('q') ?? '').trim();

  const setParam = useCallback((key: string, value: string) => {
    setParams((current) => {
      const next = new URLSearchParams(current);
      if (value) next.set(key, value);
      else next.delete(key);
      return next;
    }, { replace: true });
  }, [setParams]);

  // Recherche : le champ suit la frappe, l'adresse suit après une courte pause.
  const [draft, setDraft] = useState(query);
  // L'espace tapé en fin de mot reste dans le champ : seule l'adresse est rognée.
  useEffect(() => { setDraft((current) => (current.trim() === query ? current : query)); }, [query]);
  useEffect(() => {
    const trimmed = draft.trim();
    if (trimmed === query) return undefined;
    const timer = window.setTimeout(() => setParam('q', trimmed), SEARCH_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [draft, query, setParam]);

  // Genres du site.
  const [genres, setGenres] = useState<AnimeSamaGenre[]>(() => readCachedGenres() ?? []);
  useEffect(() => {
    if (genres.length > 0) return;
    let cancelled = false;
    fetchAnimeCatalogueGenres().then((list) => {
      if (cancelled) return;
      const cleaned = cleanAnimeSamaGenres(list).filter((item) => item.count > RARE_GENRE_MAX);
      setGenres(cleaned);
      try {
        sessionStorage.setItem(GENRES_CACHE_KEY, JSON.stringify({ at: Date.now(), genres: cleaned }));
      } catch {
        // Ignore cache write failures.
      }
    });
    return () => { cancelled = true; };
  }, [genres.length]);

  const [showAllGenres, setShowAllGenres] = useState(false);
  const commonGenres = genres.filter((item) => item.count >= COMMON_GENRE_MIN);
  const selectedFold = foldGenre(genre);
  // Le genre choisi reste visible même quand il est rare et la liste repliée.
  const shownGenres = showAllGenres
    ? genres
    : [
      ...commonGenres,
      ...genres.filter((item) => item.count < COMMON_GENRE_MIN && foldGenre(item.name) === selectedFold),
    ];
  const hiddenGenreCount = genres.length - commonGenres.length;

  // Œuvres : une page à la fois, ajoutées à la suite.
  const filters = useMemo<AnimeCatalogueQuery>(() => ({
    linked: true,
    limit: PAGE_SIZE,
    sort,
    ...(genre ? { genre } : {}),
    ...(lang ? { lang } : {}),
    ...(kind ? { type: kind } : {}),
    ...(status ? { status } : {}),
    ...(query ? { q: query } : {}),
  }), [genre, kind, lang, query, sort, status]);

  const [items, setItems] = useState<AnimeCatalogueItem[]>([]);
  const [total, setTotal] = useState<number | null>(null);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(0);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const requestId = useRef(0);

  const load = useCallback(async (nextPage: number) => {
    const id = ++requestId.current;
    setLoading(true);
    setFailed(false);
    const result = await fetchAnimeCatalogue({ ...filters, page: nextPage });
    if (id !== requestId.current) return;
    // Le service rend une page de taille 0 quand l'appel échoue : c'est une
    // panne, pas une liste vide (le serveur rend toujours limit ≥ 1).
    if (result.limit === 0) {
      setFailed(true);
    }
    setItems((current) => {
      const merged = nextPage === 1 ? result.items : [...current, ...result.items];
      const seen = new Set<string>();
      return merged.filter((item) => (seen.has(item.slug) ? false : (seen.add(item.slug), true)));
    });
    setTotal(result.total);
    setTotalPages(result.totalPages);
    setPage(nextPage);
    setLoading(false);
  }, [filters]);

  useEffect(() => {
    setItems([]);
    setTotal(null);
    load(1);
  }, [load]);

  const hasMore = page < totalPages;
  const loadMore = useCallback(() => {
    if (!loading && hasMore) load(page + 1);
  }, [hasMore, load, loading, page]);

  // Charge la suite un peu avant d'arriver en bas.
  const sentinel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const node = sentinel.current;
    if (!node || !hasMore || typeof IntersectionObserver === 'undefined') return undefined;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) loadMore();
    }, { rootMargin: '900px 0px' });
    observer.observe(node);
    return () => observer.disconnect();
  }, [hasMore, loadMore]);

  const hasFilters = Boolean(genre || lang || kind || status || query);
  const clearFilters = () => {
    setDraft('');
    setParams(sort === 'recent' ? {} : { sort }, { replace: true });
  };

  const genreName = genre ? animeGenreLabel(genre, language) : '';
  const title = genreName || t('animeCatalog.title');

  useEffect(() => {
    document.title = `${title} - Movix`;
  }, [title]);

  const chip = (active: boolean) => cn(
    'h-9 whitespace-nowrap rounded-full border px-3.5 text-[13px] font-medium transition-colors duration-150 motion-reduce:transition-none md:text-sm',
    active
      ? 'border-red-600 bg-red-600 text-white'
      : 'border-white/[.12] bg-white/[.04] text-white/75 hover:border-white/25 hover:text-white',
    DETAILS_FOCUS,
  );

  return (
    <div className="min-h-screen bg-black pb-24 pt-24 text-white md:pt-28">
      <SEO title={`${title} - Movix`} description={t('animeCatalog.seoDescription')} />

      <div className={DETAILS_GRID}>
        <header className="flex flex-col gap-1.5">
          <h1 className="text-[34px] font-extrabold leading-[1.05] tracking-[-0.02em] md:text-5xl 2xl:text-6xl">{title}</h1>
          <p className="min-h-5 text-sm text-white/55 md:text-[15px]">
            {total !== null && !failed ? t('animeCatalog.count', { count: total }) : ' '}
          </p>
        </header>

        <div className="mt-6 flex flex-col gap-4 md:mt-8">
          <label className="relative flex w-full items-center md:max-w-md">
            <span className="sr-only">{t('animeCatalog.searchPlaceholder')}</span>
            <Search aria-hidden="true" className="pointer-events-none absolute left-3.5 size-4 text-white opacity-45" />
            <input
              type="search"
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              placeholder={t('animeCatalog.searchPlaceholder')}
              className="h-11 w-full rounded-full border border-white/[.12] bg-white/[.06] pl-10 pr-10 text-sm text-white outline-none transition-colors placeholder:text-white/40 focus:border-red-500/50 focus:bg-white/[.09] [&::-webkit-search-cancel-button]:hidden"
            />
            {draft && (
              <button
                type="button"
                onClick={() => { setDraft(''); setParam('q', ''); }}
                aria-label={t('animeCatalog.clearSearch')}
                className="absolute right-2 flex size-8 items-center justify-center rounded-full text-white opacity-50 transition-opacity hover:opacity-100"
              >
                <X className="size-4" />
              </button>
            )}
          </label>

          {genres.length > 0 && (
            <div role="group" aria-label={t('animeCatalog.genres')} className="flex flex-wrap gap-2">
              <button type="button" aria-pressed={!genre} onClick={() => setParam('genre', '')} className={chip(!genre)}>
                {t('animeCatalog.allGenres')}
              </button>
              {shownGenres.map((item) => {
                const active = foldGenre(item.name) === selectedFold;
                return (
                  <button
                    key={item.name}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setParam('genre', active ? '' : item.name)}
                    className={chip(active)}
                  >
                    {animeGenreLabel(item.name, language)}
                  </button>
                );
              })}
              {hiddenGenreCount > 0 && (
                <button
                  type="button"
                  aria-expanded={showAllGenres}
                  onClick={() => setShowAllGenres((open) => !open)}
                  className={cn(
                    'inline-flex h-9 items-center gap-1 whitespace-nowrap rounded-full px-3 text-[13px] font-medium text-white/60 transition-colors hover:text-white md:text-sm',
                    DETAILS_FOCUS,
                  )}
                >
                  {showAllGenres ? t('animeCatalog.fewerGenres') : t('animeCatalog.moreGenres', { count: hiddenGenreCount })}
                  <ChevronDown
                    aria-hidden="true"
                    className={cn('size-4 transition-transform duration-200 motion-reduce:transition-none', showAllGenres && 'rotate-180')}
                  />
                </button>
              )}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2.5">
            <Segmented<Lang>
              label={t('animeCatalog.language')}
              value={lang}
              onChange={(value) => setParam('lang', value)}
              options={[
                { value: '', label: t('animeCatalog.allLanguages') },
                { value: 'vf', label: 'VF' },
                { value: 'vostfr', label: 'VOSTFR' },
              ]}
            />
            <Segmented<Kind>
              label={t('animeCatalog.format')}
              value={kind}
              onChange={(value) => setParam('type', value)}
              options={[
                { value: '', label: t('animeCatalog.allFormats') },
                { value: 'tv', label: t('animeCatalog.series') },
                { value: 'movie', label: t('animeCatalog.movies') },
              ]}
            />
            <Segmented<Status>
              label={t('animeCatalog.status')}
              value={status}
              onChange={(value) => setParam('status', value)}
              options={[
                { value: '', label: t('animeCatalog.allStatuses') },
                { value: 'ongoing', label: t('animeCatalog.ongoing') },
                { value: 'finished', label: t('animeCatalog.finished') },
              ]}
            />
            <label className="relative flex items-center">
              <span className="sr-only">{t('animeCatalog.sort')}</span>
              <select
                value={sort}
                onChange={(event) => setParam('sort', event.target.value === 'recent' ? '' : event.target.value)}
                className={cn(
                  'h-9 appearance-none rounded-full border border-white/[.1] bg-white/[.04] pl-3.5 pr-9 text-[13px] font-medium text-white/80 outline-none transition-colors hover:text-white',
                  DETAILS_FOCUS,
                )}
              >
                <option value="recent" className="bg-neutral-900">{t('animeCatalog.sortRecent')}</option>
                <option value="added" className="bg-neutral-900">{t('animeCatalog.sortAdded')}</option>
                <option value="name" className="bg-neutral-900">{t('animeCatalog.sortName')}</option>
              </select>
              <ChevronDown aria-hidden="true" className="pointer-events-none absolute right-3 size-4 text-white opacity-50" />
            </label>
            {hasFilters && (
              <button
                type="button"
                onClick={clearFilters}
                className={cn('h-9 rounded-full px-2 text-[13px] font-medium text-white/55 underline-offset-4 hover:text-white hover:underline', DETAILS_FOCUS)}
              >
                {t('animeCatalog.clearFilters')}
              </button>
            )}
          </div>
        </div>

        <div className="mt-8 md:mt-10">
          {failed && items.length === 0 ? (
            <div className="flex flex-col items-start gap-4 py-10">
              <p className="text-white/70">{t('animeCatalog.error')}</p>
              <DetailsButton variant="glass" size="compact" icon={<RotateCw />} onClick={() => load(1)}>
                {t('animeCatalog.retry')}
              </DetailsButton>
            </div>
          ) : items.length === 0 && loading ? (
            <GridSkeleton count={18} />
          ) : items.length === 0 ? (
            <div className="flex flex-col items-start gap-4 py-10">
              <p className="text-white/70">{t('animeCatalog.empty')}</p>
              {hasFilters && (
                <DetailsButton variant="glass" size="compact" onClick={clearFilters}>
                  {t('animeCatalog.clearFilters')}
                </DetailsButton>
              )}
            </div>
          ) : (
            <>
              <ul className={POSTER_GRID}>
                {items.map((item) => <CatalogCard key={item.slug} item={item} />)}
              </ul>
              <div ref={sentinel} aria-hidden="true" />
              {hasMore && (
                <div className="mt-10 flex justify-center">
                  <DetailsButton variant="glass" size="compact" onClick={loadMore} disabled={loading}>
                    {loading ? t('animeCatalog.loading') : t('animeCatalog.loadMore')}
                  </DetailsButton>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
};

export default AnimeCatalogPage;
