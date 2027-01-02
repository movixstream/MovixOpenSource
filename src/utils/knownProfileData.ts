// Profils dont ce navigateur a déjà reçu les données du serveur. Sert à :
// - ne pas effacer l'appareil quand le serveur rend vide un profil qui avait des données ;
// - savoir si les choix du profil (vie privée) sont connus ici.
// Jamais synchronisé.
const KNOWN_PROFILE_DATA_KEY = '__movix_known_profile_data';

export function readKnownProfileData(): Record<string, number> {
  try {
    const parsed = JSON.parse(localStorage.getItem(KNOWN_PROFILE_DATA_KEY) || '{}');
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

export function markProfileHasData(profileId: string): void {
  try {
    localStorage.setItem(KNOWN_PROFILE_DATA_KEY, JSON.stringify({ ...readKnownProfileData(), [profileId]: Date.now() }));
  } catch { /* noop — markers are best-effort */ }
}

/**
 * Le temps de visionnage peut-il partir ? Même règle que les télés : oui sauf
 * refus, mais rien tant que les choix du profil n'ont pas été reçus.
 */
export function isViewingCollectionAllowed(): boolean {
  try {
    const choice = localStorage.getItem('privacy_data_collection');
    if (choice !== null) return choice !== 'false';
    return (localStorage.getItem('selected_profile_id') || '') in readKnownProfileData();
  } catch {
    // Préférence illisible : pas de collecte.
    return false;
  }
}
