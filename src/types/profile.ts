export interface Profile {
  id: string;
  name: string;
  avatar: string;
  createdAt: string;
  isDefault?: boolean;
  ageRestriction?: number; // 0 = no restriction, 7, 12, 16, 18
}

export interface ProfileContextType {
  currentProfile: Profile | null;
  /** Limite d'âge en vigueur ; 0 : aucune ; `null` : pas encore connue. À lire par `useAgeLimit`. */
  ageLimit: number | null;
  profiles: Profile[];
  selectProfile: (profileId: string) => Promise<boolean>;
  /** Ces trois actions répondent `false` si le code parental a été demandé puis refusé. */
  createProfile: (name: string, avatar: string, ageRestriction?: number) => Promise<boolean>;
  updateProfile: (profileId: string, updates: Partial<Profile>) => Promise<boolean>;
  deleteProfile: (profileId: string) => Promise<boolean>;
  isLoading: boolean;
  /** Relit les profils après une panne. */
  reloadProfiles: () => void;
}
