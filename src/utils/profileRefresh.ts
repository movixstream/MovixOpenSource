/** Une limite d'âge changée ailleurs s'applique au plus tard après ce délai, comme sur les télés. */
export const PROFILE_REFRESH_MS = 5 * 60 * 1000;
/** Au retour sur la page : pas de seconde lecture juste après une autre. */
const RETURN_MIN_MS = 60 * 1000;

interface RefreshOptions {
  refresh: () => void;
  isVisible: () => boolean;
  now?: () => number;
}

/** Quand relire les profils : toutes les cinq minutes page visible, et au retour sur la page. */
export function createProfileRefresh({ refresh, isVisible, now = Date.now }: RefreshOptions) {
  let last = now();
  const read = (minimum: number) => {
    if (!isVisible() || now() - last < minimum) return;
    last = now();
    refresh();
  };
  return { tick: () => read(PROFILE_REFRESH_MS), onReturn: () => read(RETURN_MIN_MS) };
}

/** Profil ouvert, à jour de la liste du serveur ; le même objet si rien n'a changé, null s'il n'existe plus. */
export function refreshedProfile<T extends { id: string }>(current: T, profiles: readonly T[]): T | null {
  const found = profiles.find((profile) => profile.id === current.id);
  if (!found) return null;
  return JSON.stringify(found) === JSON.stringify(current) ? current : found;
}
