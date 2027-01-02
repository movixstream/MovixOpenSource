/**
 * Code parental du compte, gardé et vérifié par le serveur
 * (`API/Mainapi/utils/parentalCode.js`). Cas partagés : `tests/fixtures/parental.json`.
 */
export const PARENTAL_CODE_LENGTH = 4;

/** Passer de `current` à `target` montre-t-il plus de titres ? `null` : limite inconnue ; 0 : aucune. */
export function loosens(current: number | null, target: number): boolean {
  return current === null || (current > 0 && (target <= 0 || target > current));
}

/** « Gérer les profils » sous une limite : le code d'abord, comme sur les télés. */
export const manageLocked = (hasCode: boolean, limit: number | null): boolean => hasCode && limit !== 0;

/** Limite du profil ouvert ; aucun profil : inconnue (`null`). */
export const limitOf = (profile: { ageRestriction?: number } | null): number | null =>
  profile ? profile.ageRestriction ?? 0 : null;

const PROBLEMS: Record<string, string> = {
  PARENTAL_CODE_WRONG: 'parentalCode.wrong',
  PARENTAL_CODE_REQUIRED: 'parentalCode.wrong',
  PARENTAL_CODE_WAIT: 'parentalCode.wait',
  PARENTAL_RESET_OTHER_ACCOUNT: 'parentalCode.otherAccount',
};

/** Texte à montrer pour une réponse refusée du serveur. */
export function problemOf(error: unknown): string {
  const code = (error as { response?: { data?: { code?: string } } })?.response?.data?.code;
  return PROBLEMS[code ?? ''] ?? 'parentalCode.unavailable';
}

/** Preuve donnée par une nouvelle connexion, le temps de choisir un autre code. */
export type ResetProof =
  | { provider: 'discord' | 'google'; access_token: string }
  | { provider: 'bip39'; mnemonic: string };

const PROOF_KEY = 'movix_parental_reset';

/** Discord et Google quittent la page : la preuve attend le retour dans cet onglet. */
export function storeResetProof(proof: ResetProof): void {
  sessionStorage.setItem(PROOF_KEY, JSON.stringify(proof));
}

/** Rend la preuve une seule fois. */
export function takeResetProof(): ResetProof | null {
  try {
    const stored = sessionStorage.getItem(PROOF_KEY);
    sessionStorage.removeItem(PROOF_KEY);
    return stored ? JSON.parse(stored) as ResetProof : null;
  } catch {
    return null;
  }
}
