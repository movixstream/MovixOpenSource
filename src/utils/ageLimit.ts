/** Limite du profil pas encore connue : seuls les titres « tous publics » passent. */
export const UNKNOWN_AGE_LIMIT = 1;

/** Dernière limite lue, pour ne pas attendre le serveur à chaque ouverture. Propre à cet appareil. */
export const AGE_LIMIT_STORAGE_KEY = 'movix_profile_age_limit';

interface AgeLimitSource {
  profile: { ageRestriction?: number } | null;
  hasAccount: boolean;
  selectedId: string | null;
  /** Valeur gardée sous `AGE_LIMIT_STORAGE_KEY`. */
  remembered: string | null;
}

/** Limite d'âge en vigueur ; 0 : aucune ; `null` : compte dont le profil n'a pas pu être lu. */
export function resolveAgeLimit({ profile, hasAccount, selectedId, remembered }: AgeLimitSource): number | null {
  if (profile) return profile.ageRestriction ?? 0;
  if (!hasAccount) return 0;
  try {
    const last = JSON.parse(remembered ?? 'null') as { id?: unknown; limit?: unknown } | null;
    return selectedId && last?.id === selectedId && typeof last.limit === 'number' ? last.limit : null;
  } catch {
    return null;
  }
}

/** Compte, réglages, aide : aucun titre n'y est proposé. */
const AGE_FREE_PATHS = /^\/(settings|auth|oauth|login-bip39|create-account|link-bip39|tv|tv-login|profile-selection|profile-management|vip|about|help|privacy|terms|terms-of-service|frais|extension|app|app-tv|admin)(\/|$)/;
const TV_DETAILS = /^\/tv\/./;

export const isAgeFreePath = (path: string): boolean => AGE_FREE_PATHS.test(path) && !TV_DETAILS.test(path);
