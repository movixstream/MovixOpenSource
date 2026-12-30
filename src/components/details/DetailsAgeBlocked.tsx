import { useTranslation } from 'react-i18next';
import { getClassificationLabel } from '@/utils/certificationUtils';
import { AgeBlocked } from '../AgeBlocked';

export interface DetailsAgeBlockedProps {
  /** Classification du contenu (`FR` ou `US`). */
  certification: string;
  /** Âge maximal autorisé par le profil courant. */
  ageRestriction: number;
}

/** Écran qui remplace la fiche quand le profil n'a pas l'âge du contenu. */
export function DetailsAgeBlocked({ certification, ageRestriction }: DetailsAgeBlockedProps): JSX.Element {
  const { t } = useTranslation();
  return (
    <AgeBlocked
      title={t('details.contentBlocked')}
      description={t('details.contentBlockedDesc', { rating: getClassificationLabel(certification, t), age: ageRestriction })}
    />
  );
}
