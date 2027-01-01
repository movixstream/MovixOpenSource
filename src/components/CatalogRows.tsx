import { Fragment, useMemo, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { getResolvedAppLanguage } from '@/i18n';
import { useAgeLimit } from '@/hooks/useAgeUnrestricted';
import { loadRow, type CatalogItem } from '@/services/catalogRows';
import { PAGES, ROWS, rowTitle, withoutRepeats, type CatalogPage } from '@/utils/catalogRows';
import EmblaCarousel from './EmblaCarousel';
import LazySection from './LazySection';

const IMMEDIATE_LOAD_COUNT = 2;

interface CatalogRowsProps {
  page: CatalogPage;
  /** Classe du conteneur de chaque rangée. */
  rowClassName: string;
  /** Rangées dessinées par la page (plateformes, recommandations, Noël) ; `null` : rien. */
  custom?: Record<string, ReactNode>;
  /** Contenu glissé juste après une rangée. */
  after?: Record<string, ReactNode>;
}

const Rows = ({ page, rowClassName, custom = {}, after = {}, ageLimit }: CatalogRowsProps & { ageLimit: number }) => {
  const [loaded, setLoaded] = useState<Record<string, CatalogItem[] | undefined>>({});
  const ids = PAGES[page];
  const shown = useMemo(() => withoutRepeats(ids, loaded), [ids, loaded]);
  const loadable = ids.filter((id) => !(id in custom));

  const load = async (id: string) => {
    // En panne, il manque seulement cette rangée.
    const items = await loadRow(id, ageLimit).catch(() => []);
    setLoaded((previous) => ({ ...previous, [id]: items }));
  };

  return <>{ids.map((id) => {
    const items = shown[id];
    const row = id in custom ? custom[id] : items?.length !== 0 && (
      <div className={rowClassName}>
        <LazySection
          index={loadable.indexOf(id)}
          immediateLoadCount={IMMEDIATE_LOAD_COUNT}
          onLoad={() => load(id)}
          showLoadingDuringFetch
        >
          {items && (
            <EmblaCarousel title={rowTitle(id, getResolvedAppLanguage())} items={items} mediaType={id} showRanking={ROWS[id]?.rank} ageChecked />
          )}
        </LazySection>
      </div>
    );
    return <Fragment key={id}>{row}{after[id]}</Fragment>;
  })}</>;
};

/** Rangées d'une page, d'après la liste commune `src/data/rows.json`. */
const CatalogRows = (props: CatalogRowsProps) => {
  const { i18n } = useTranslation();
  const ageLimit = useAgeLimit();
  // Autre langue ou autre limite d'âge : on repart de zéro.
  return <Rows key={`${i18n.language}:${ageLimit}`} {...props} ageLimit={ageLimit} />;
};

export default CatalogRows;
