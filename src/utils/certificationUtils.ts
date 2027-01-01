/**
 * Shared certification utilities for TMDB age classifications.
 * Used by MovieDetails, TVDetails, and profile age restriction checks.
 */

export const allAgesCerts = new Set([
  'TP', 'TP+', 'G', 'PG', 'TV-Y', 'TV-G', 'TV-PG', 'U', '0', 'T', 'ALL', 'L', 'AA', 'A', 'ATP'
]);

export const ageMap: Record<string, number> = {
  '6': 6, '6+': 6,
  '7': 7, 'TV-Y7': 7,
  '10': 10,
  '12': 12, '12A': 12, 'PG12': 12, 'IIB': 12,
  'PG-13': 13, 'R13': 13, 'R-13': 13, '+13': 13,
  '14': 14, '14A': 14, '14+': 14, 'TV-14': 14,
  '15': 15, 'MA 15+': 15, 'M': 15, 'R15+': 15, 'K15': 15, 'B': 15, 'B-15': 15,
  '16': 16, '+16': 16, 'NC16': 16, 'K-16': 16, 'N-16': 16, '16+': 16,
  'R': 17, 'TV-MA': 17, 'NC-17': 17,
  '18': 18, '18+': 18, '18A': 18, 'R18+': 18, 'M18': 18, 'III': 18, 'R-18': 18, '18SG': 18, 'N-18': 18, 'C': 18, 'D': 18,
  '19': 19, '21+': 21,
};

export const getClassificationLabel = (certification: string, t: (key: string, options?: Record<string, unknown>) => string): string => {
  if (allAgesCerts.has(certification)) {
    return t('details.allAges');
  }
  if (certification in ageMap) {
    return t('details.ageAndAbove', { age: ageMap[certification] });
  }
  return certification;
};

const normalizeCertification = (certification: string | undefined): string => {
  const normalized = certification?.trim().toUpperCase() ?? '';
  return allAgesCerts.has(normalized) || normalized in ageMap ? normalized : '';
};

/** Pays lus en premier, dans cet ordre, comme sur les télés (`AgeRules`) ; les autres suivent dans l'ordre de TMDB. */
const orderByCountry = <T extends { iso_3166_1?: string }>(entries: T[], countries: string[]): T[] => [
  ...countries.flatMap((country) => entries.filter((entry) => entry.iso_3166_1 === country)),
  ...entries.filter((entry) => !countries.includes(entry.iso_3166_1 ?? '')),
];

export interface TmdbReleaseRegion {
  iso_3166_1?: string;
  release_dates?: Array<{ type?: number; certification?: string }>;
}

/** Film (`/release_dates`) : première classification qui se lit, sortie en salle d'abord ; vide si aucune. */
export const pickMovieCertification = (regions: TmdbReleaseRegion[] = []): string => {
  for (const { release_dates: releases = [] } of orderByCountry(regions, ['FR', 'US', 'GB', 'CA'])) {
    const release = releases.find(({ type, certification }) => (type === 3 || type === 2) && certification?.trim())
      ?? releases.find(({ certification }) => certification?.trim());
    const certification = normalizeCertification(release?.certification);
    if (certification) return certification;
  }
  return '';
};

/** Série (`/content_ratings`) : première classification qui se lit ; vide si aucune. */
export const pickTvCertification = (ratings: Array<{ iso_3166_1?: string; rating?: string }> = []): string => {
  for (const { rating } of orderByCountry(ratings, ['FR', 'US', 'GB', 'CA', 'JP'])) {
    const certification = normalizeCertification(rating);
    if (certification) return certification;
  }
  return '';
};

/** Classification qui compte pour l'âge : un titre marqué « pour adultes » vaut 18 ans, même classé plus bas. */
export const ageCertification = (certification: string, adult: boolean | undefined): string => (adult === true ? '18' : certification);

/** Texte de l'écran « Contenu restreint », pour un titre classé ou non. */
export const getBlockedMessage = (certification: string, age: number, t: (key: string, options?: Record<string, unknown>) => string): string =>
  certification
    ? t('details.contentBlockedDesc', { rating: getClassificationLabel(certification, t), age })
    : t('details.contentUnratedDesc', { age });

/** Get the numeric minimum age for a TMDB certification string. Returns 0 for all-ages or unknown. */
export const getNumericAge = (certification: string): number => {
  if (allAgesCerts.has(certification)) return 0;
  return ageMap[certification] ?? 0;
};

/**
 * Check if content is allowed for a profile's age restriction.
 * @param contentCert - TMDB certification string (e.g. "PG-13", "R", "18+")
 * @param profileAgeRestriction - Profile age restriction (0 = no restriction, 7, 12, 16, 18)
 * @returns true if content is allowed
 */
export const isContentAllowed = (contentCert: string, profileAgeRestriction: number): boolean => {
  if (!profileAgeRestriction || profileAgeRestriction === 0) return true;
  const normalizedCert = contentCert?.trim().toUpperCase();
  // A missing/unrecognised classification must not expose a title to a minor
  // profile while the app cannot establish that it is suitable. Adults (18+)
  // retain access to these unrated titles.
  if (!normalizedCert || (!allAgesCerts.has(normalizedCert) && !(normalizedCert in ageMap))) {
    return profileAgeRestriction >= 18;
  }
  const contentAge = getNumericAge(normalizedCert);
  return contentAge <= profileAgeRestriction;
};
