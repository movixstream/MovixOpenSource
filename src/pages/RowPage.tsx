import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Navigate, useParams } from 'react-router-dom';
import { Film, WifiOff } from 'lucide-react';
import SEO from '../components/SEO';
import { DetailsButton } from '@/components/details/DetailsButton';
import { DETAILS_GRID } from '@/components/details/layout';
import { POSTER_GRID, PosterGridCard, PosterGridSkeleton } from '@/components/PosterGrid';
import { EmptyState } from '@/components/profile/ui';
import { useAgeLimit } from '@/hooks/useAgeUnrestricted';
import { getResolvedAppLanguage } from '@/i18n';
import { loadRowPage, type CatalogTitle } from '@/services/catalogRows';
import { ROWS, hasMoreTitles, rowTitle, type RowSpec } from '@/utils/catalogRows';
import { encodeId } from '@/utils/idEncoder';

const keyOf = (item: CatalogTitle) => `${item.media_type}:${item.id}`;

const RowTitles = ({ spec, title, ageLimit }: { spec: RowSpec; title: string; ageLimit: number }) => {
  const { t } = useTranslation();
  const [items, setItems] = useState<CatalogTitle[]>([]);
  const [page, setPage] = useState(0);
  const [hasMore, setHasMore] = useState(true);
  const [failed, setFailed] = useState(false);
  const loading = useRef(false);

  const loadMore = useCallback(async () => {
    if (loading.current) return;
    loading.current = true;
    setFailed(false);
    try {
      const next = await loadRowPage(spec, page + 1, ageLimit);
      // D'une page à l'autre, TMDB peut redonner un titre.
      setItems((current) => [...new Map([...current, ...next.titles].map((item) => [keyOf(item), item])).values()]);
      setHasMore(next.hasMore);
      setPage(page + 1);
    } catch {
      setFailed(true);
    } finally {
      loading.current = false;
    }
  }, [spec, page, ageLimit]);

  // Charge la suite un peu avant d'arriver en bas ; en panne, « Réessayer » la relance.
  const sentinel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const node = sentinel.current;
    if (!node || !hasMore || failed) return undefined;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) void loadMore();
    }, { rootMargin: '900px 0px' });
    observer.observe(node);
    return () => observer.disconnect();
  }, [hasMore, failed, loadMore]);

  return (
    <div className="min-h-screen bg-black pb-24 pt-24 text-white md:pt-28">
      <SEO title={`${title} - Movix`} />
      <div className={DETAILS_GRID}>
        <h1 className="mb-8 text-3xl font-bold tracking-tight md:mb-10">{title}</h1>
        {items.length > 0 && (
          <ul className={POSTER_GRID}>
            {items.map((item) => (
              <PosterGridCard
                key={keyOf(item)}
                href={`/${item.media_type}/${encodeId(item.id)}`}
                title={item.title}
                meta={(item.release_date || item.first_air_date || '').slice(0, 4)}
                posterPath={item.poster_path}
              />
            ))}
          </ul>
        )}
        {items.length === 0 && hasMore && !failed && <PosterGridSkeleton count={18} />}
        {items.length === 0 && !hasMore && (
          <EmptyState icon={<Film />} title={t(ageLimit > 0 ? 'collections.emptyForProfile' : 'common.noResults')} />
        )}
        {items.length === 0 && failed && (
          <div role="alert">
            <EmptyState icon={<WifiOff />} title={t('home.errorLoadingData')} action={{ label: t('common.retry'), onClick: () => void loadMore() }} />
          </div>
        )}
        {items.length > 0 && failed && (
          <div className="mt-10 flex justify-center">
            <DetailsButton variant="glass" size="compact" onClick={() => void loadMore()}>{t('common.retry')}</DetailsButton>
          </div>
        )}
        <div ref={sentinel} aria-hidden="true" />
      </div>
    </div>
  );
};

/** « Voir tout » : la liste complète d'une rangée de `src/data/rows.json`, comme sur les télés. */
const RowPage: React.FC = () => {
  const { id = '' } = useParams<{ id: string }>();
  const { i18n } = useTranslation();
  const ageLimit = useAgeLimit();
  const spec = ROWS[id];
  if (!hasMoreTitles(spec)) return <Navigate to="/" replace />;
  return <RowTitles key={`${id}:${i18n.language}:${ageLimit}`} spec={spec} title={rowTitle(id, getResolvedAppLanguage())} ageLimit={ageLimit} />;
};

export default RowPage;
