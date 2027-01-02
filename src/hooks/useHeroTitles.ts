import { useEffect, useState } from 'react';
import { loadTitles, type CatalogTitle } from '@/services/catalogRows';
import type { RowSpec } from '@/utils/catalogRows';
import { useAgeLimit } from './useAgeUnrestricted';

const HERO_SIZE = 8;

/** Titres du grand bandeau d'une page. `null` pendant le chargement. `spec` : une constante. */
export function useHeroTitles(spec: Pick<RowSpec, 'path' | 'type' | 'params'>, language: string) {
  const ageLimit = useAgeLimit();
  const [state, setState] = useState<{ titles: CatalogTitle[] | null; failed: boolean }>({ titles: null, failed: false });

  useEffect(() => {
    let cancelled = false;
    setState({ titles: null, failed: false });
    loadTitles(spec, ageLimit).then(
      (items) => {
        const titles = items.filter((item) => item.backdrop_path && item.overview.trim()).slice(0, HERO_SIZE);
        if (!cancelled) setState({ titles, failed: false });
      },
      () => { if (!cancelled) setState({ titles: [], failed: true }); },
    );
    return () => { cancelled = true; };
  }, [spec, ageLimit, language]);

  return state;
}
