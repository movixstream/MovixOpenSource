import { useProfile } from '../context/ProfileContext';
import { UNKNOWN_AGE_LIMIT } from '../utils/ageLimit';

/** Limite d'âge à appliquer ; 0 : aucune. Pas encore connue : la plus stricte. */
export const useAgeLimit = (): number => useProfile().ageLimit ?? UNKNOWN_AGE_LIMIT;

/** Profil sans limite d'âge. Ce qui n'a pas d'âge connu, comme un salon avec des inconnus, lui est réservé. */
export const useAgeUnrestricted = (): boolean => useAgeLimit() === 0;
