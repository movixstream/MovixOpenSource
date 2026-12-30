import type { TFunction } from 'i18next';
import { ageMap, allAgesCerts } from '@/utils/certificationUtils';

/** Texte de la pastille d'âge (« Tous publics », « 12+ »…), ou `null`. */
export function detailsClassificationPill(cert: string, t: TFunction): string | null {
  if (!cert) return null;
  if (allAgesCerts.has(cert)) return t('details.allAges');
  return cert in ageMap ? `${ageMap[cert]}+` : cert;
}
