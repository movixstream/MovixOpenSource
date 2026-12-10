/** Clé qui garde l'année dont la bannière d'accueil du Wrapped a été fermée. */
export const WRAPPED_HOME_BANNER_KEY = 'wrapped_home_banner_closed';

export interface WrappedPromoState {
    now: Date;
    /** Réglage de collecte ; `'false'` = coupé, donc plus de Wrapped. */
    collection: string | null;
    /** Sur TV, `/wrapped` est hors périmètre. */
    tv: boolean;
}

/**
 * Année du bouton Wrapped de l'en-tête, ou null. Pendant la campagne :
 * décembre (année en cours) et janvier (année terminée, comme `/wrapped`).
 * Visible même sans compte : la page invite alors à se connecter.
 */
export function wrappedHeaderButtonYear({ now, collection, tv }: WrappedPromoState): number | null {
    if (tv || collection === 'false') return null;
    const month = now.getMonth();
    if (month === 11) return now.getFullYear();
    if (month === 0) return now.getFullYear() - 1;
    return null;
}

/**
 * Année annoncée par la bannière d'accueil, ou null. Seulement en décembre,
 * pour un compte connecté qui n'a pas coupé la collecte, hors TV, et tant que
 * la bannière de cette année n'a pas été fermée.
 */
export function wrappedHomeBannerYear({ now, collection, tv, token, closedYear }: WrappedPromoState & {
    /** Jeton de session : le Wrapped demande un compte. */
    token: string | null;
    /** Année dont la bannière a déjà été fermée. */
    closedYear: string | null;
}): number | null {
    if (tv || !token || collection === 'false' || now.getMonth() !== 11) return null;
    const year = now.getFullYear();
    return closedYear === String(year) ? null : year;
}
