import { useProfile } from '../context/ProfileContext';

/** Profil sans limite d'âge. Ce qui n'a pas d'âge connu, comme un salon avec des inconnus, lui est réservé. */
export const useAgeUnrestricted = (): boolean => !((useProfile().currentProfile?.ageRestriction ?? 0) > 0);
