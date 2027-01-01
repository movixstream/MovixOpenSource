import React, { useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router-dom';
import { RotateCw, Search, X } from 'lucide-react';
import SEO from '../components/SEO';
import { cn } from '@/lib/utils';
import { DetailsSection, DetailsSectionHeader } from '@/components/details/DetailsSection';
import { DetailsSectionNav, type DetailsSectionLink } from '@/components/details/DetailsSectionNav';
import { DetailsButton } from '@/components/details/DetailsButton';
import { DETAILS_GRID } from '@/components/details/layout';
import { detailsHeroImages, useDetailsImageSizing } from '@/components/details/images';
import { UhdHero } from '@/components/uhd/UhdHero';
import { UhdSoonGrid } from '@/components/uhd/UhdSoonGrid';
import { UhdPosterGrid } from '@/components/uhd/UhdPosterGrid';
import { UhdSkeleton } from '@/components/uhd/UhdSkeleton';
import { useAgeRestrictedContent } from '@/hooks/useAgeRestrictedContent';
import { uhdTitle } from '@/components/uhd/uhdPaths';
import { useUhdBoard } from '@/components/uhd/useUhdBoard';
import { UhdQualitySwitch } from '@/components/uhd/UhdQualitySwitch';
import { bindUhdQuality, UhdQualityProvider, uhdQualityFrom } from '@/components/uhd/uhdQuality';
import type { UhdQuality } from '@/services/uhdService';

// La recherche n'apparaît qu'à partir de quelques rangées d'affiches.
const SEARCH_FROM = 13;
const HERO_CANDIDATES = 20;

// Sans accents ni majuscules : « pokemon » trouve « Pokémon ».
const fold = (text: string) => text.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();

const SECTION = { movies: 'uhd-movies', series: 'uhd-series', soon: 'uhd-soon' } as const;

/**
 * Page 4K, devenue le catalogue de la source Vodix : un filtre « Tout | 4K |
 * 1080p | Autres » (la 4K par défaut, comme le dit le menu). D'abord ce qui se
 * regarde : le dernier titre arrivé en grand, puis les films et les séries.
 * Ensuite seulement ce qui arrive, avec une barre d'avancement par titre.
 */
const UhdPage: React.FC = () => {
  const { t: translate, i18n } = useTranslation();
  const lang = (i18n.resolvedLanguage ?? i18n.language ?? 'fr').startsWith('en') ? 'en' : 'fr';
  // Liste dans l'adresse (`/4k?quality=all|1080p|other`) : la 4K par défaut.
  const [params, setParams] = useSearchParams();
  const quality = uhdQualityFrom(params.get('quality'));
  const { board, failed, reload, live, rates, qualities, prefetch } = useUhdBoard(lang, quality);
  // Textes « en 4K » / « en 1080p » : la qualité de la liste à l'écran.
  const shown: UhdQuality = board?.quality ?? quality;
  const t = useMemo(() => bindUhdQuality(translate, shown), [translate, shown]);
  const [query, setQuery] = useState('');
  const sizing = useDetailsImageSizing();

  const { items: upcoming, isFiltering: checkingSoon } = useAgeRestrictedContent(board?.upcoming, uhdTitle);
  const available = useMemo(() => board?.available ?? [], [board]);
  // La grande image : le premier des derniers arrivés permis à ce profil.
  const newest = useMemo(() => available.slice(0, HERO_CANDIDATES), [available]);
  const { items: heroes, isFiltering: checkingHero } = useAgeRestrictedContent(newest, uhdTitle);

  const setQuality = useCallback((next: UhdQuality) => {
    setParams((current) => {
      const updated = new URLSearchParams(current);
      if (next === '4k') updated.delete('quality');
      else updated.set('quality', next);
      return updated;
    }, { replace: true });
  }, [setParams]);

  const qualitySwitch = (
    <UhdQualitySwitch value={quality} options={qualities} onChange={setQuality} onIntent={prefetch} />
  );

  // Heure de la liste, pour savoir si le dernier arrivé est encore « nouveau ».
  const readAt = useMemo(() => (board?.updatedAt ? Date.parse(board.updatedAt) : NaN) || Date.now(), [board]);

  const needle = fold(query.trim());
  const matches = useCallback((item: { title: string }) => !needle || fold(item.title).includes(needle), [needle]);
  const movies = useMemo(() => available.filter((item) => item.kind === 'movie' && matches(item)), [available, matches]);
  const series = useMemo(() => available.filter((item) => item.kind === 'tv' && matches(item)), [available, matches]);
  const movieCount = available.filter((item) => item.kind === 'movie').length;
  const seriesCount = available.length - movieCount;

  const sectionList: Array<DetailsSectionLink | false> = [
    movieCount > 0 && { id: SECTION.movies, label: t('uhd.nav.movies'), count: movieCount },
    seriesCount > 0 && { id: SECTION.series, label: t('uhd.nav.series'), count: seriesCount },
    upcoming.length > 0 && { id: SECTION.soon, label: t('uhd.nav.soon'), count: upcoming.length },
  ];
  const sections = sectionList.filter((section): section is DetailsSectionLink => Boolean(section));

  const seo = <SEO title={t('uhd.seoTitle')} description={t('uhd.seoDescription')} />;

  // Pas encore de liste : la page de la grande image passe sous l'en-tête, le
  // chargement et l'erreur gardent donc eux-mêmes la marge du haut.
  const checking = checkingHero || checkingSoon;
  if (!board || (checking && !heroes.length)) {
    return (
      <div className="min-h-screen bg-black text-white">
        {seo}
        {failed && !board ? (
          <div className={cn(DETAILS_GRID, 'flex flex-col items-start gap-4 pt-32')}>
            {qualitySwitch}
            <h1 className="text-2xl font-bold md:text-3xl">{t('uhd.title')}</h1>
            <p className="text-white/70">{t('uhd.error')}</p>
            <DetailsButton variant="glass" size="compact" icon={<RotateCw />} onClick={reload}>{t('uhd.retry')}</DetailsButton>
          </div>
        ) : (
          <UhdSkeleton toolbar={qualitySwitch} />
        )}
      </div>
    );
  }

  // À la une : le dernier arrivé ; tant que rien n'est prêt, le titre le plus avancé.
  const latest = heroes[0] ?? null;
  const next = latest ? null : upcoming[0] ?? null;
  const hero = latest ?? next;

  if (!hero) {
    return (
      <div className="min-h-screen bg-black text-white">
        {seo}
        <div className={cn(DETAILS_GRID, 'flex flex-col items-start gap-4 pt-32')}>
          {qualitySwitch}
          <h1 className="text-2xl font-bold md:text-3xl">{t('uhd.title')}</h1>
          <p className="text-white/70">{t('uhd.empty')}</p>
        </div>
      </div>
    );
  }

  return (
    <UhdQualityProvider value={shown}>
      <div className="min-h-screen bg-black pb-24 text-white">
        {seo}
        <h1 className="sr-only">{t('uhd.title')}</h1>
        <UhdHero
          item={hero}
          soon={next ? { steps: live(next), rates: rates(next) } : null}
          now={readAt}
          toolbar={qualitySwitch}
        />

        {/* Même image que la grande image : la barre en prend la teinte, comme sur les fiches. */}
        <DetailsSectionNav
          sections={sections}
          ariaLabel={t('uhd.nav.label')}
          backdropUrl={detailsHeroImages(sizing, { backdrop: hero.backdrop, poster: hero.poster }).backdropUrl}
        />

        <div className={cn(DETAILS_GRID, 'relative')}>
          {available.length >= SEARCH_FROM && (
            <div className="mt-[34px] md:mt-16">
              <label className="relative flex w-full items-center md:max-w-sm">
                <span className="sr-only">{t('uhd.searchPlaceholder')}</span>
                <Search aria-hidden="true" className="pointer-events-none absolute left-3.5 size-4 text-white opacity-45" />
                <input
                  type="search"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder={t('uhd.searchPlaceholder')}
                  className="h-11 w-full rounded-full border border-white/[.12] bg-white/[.06] pl-10 pr-10 text-sm text-white outline-none transition-colors placeholder:text-white/40 focus:border-white/50 focus:bg-white/[.09] [&::-webkit-search-cancel-button]:hidden"
                />
                {query && (
                  <button
                    type="button"
                    onClick={() => setQuery('')}
                    aria-label={t('uhd.clearSearch')}
                    className="absolute right-2 flex size-8 items-center justify-center rounded-full text-white opacity-50 transition-opacity hover:opacity-100"
                  >
                    <X className="size-4" />
                  </button>
                )}
              </label>
            </div>
          )}

          {movieCount > 0 && (
            <DetailsSection id={SECTION.movies} className={cn(available.length >= SEARCH_FROM && 'md:pt-10')}>
              <DetailsSectionHeader title={t('uhd.movies.title')} count={movies.length} />
              {movies.length > 0
                ? <UhdPosterGrid key={`${shown}:${needle}`} items={movies} />
                : <p className="text-sm text-white/55">{t('uhd.noMatch', { query: query.trim() })}</p>}
            </DetailsSection>
          )}

          {seriesCount > 0 && (
            <DetailsSection id={SECTION.series}>
              <DetailsSectionHeader title={t('uhd.series.title')} count={series.length} />
              {series.length > 0
                ? <UhdPosterGrid key={`${shown}:${needle}`} items={series} />
                : <p className="text-sm text-white/55">{t('uhd.noMatch', { query: query.trim() })}</p>}
            </DetailsSection>
          )}

          {upcoming.length > 0 && (
            <DetailsSection id={SECTION.soon}>
              <DetailsSectionHeader title={t('uhd.soon.title')} count={upcoming.length} />
              <p className="-mt-1.5 mb-5 max-w-[62ch] text-sm text-white/55 md:-mt-3 md:mb-6">{t('uhd.soon.hint')}</p>
              <UhdSoonGrid items={upcoming} live={live} rates={rates} />
            </DetailsSection>
          )}
        </div>
      </div>
    </UhdQualityProvider>
  );
};

export default UhdPage;
