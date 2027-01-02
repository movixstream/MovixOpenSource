/**
 * « Top X % » à afficher d'après le classement de l'API (part des membres qui
 * ont regardé moins, de 1 à 99). null quand le classement manque ou qu'il
 * place le membre dans la moitié basse : « top 80 % » ne se met pas en avant.
 */
export function wrappedTopPercent(percentile: number | null | undefined): number | null {
    if (typeof percentile !== 'number' || !Number.isFinite(percentile)) return null;
    const top = Math.max(1, Math.round(100 - percentile));
    return top <= 50 ? top : null;
}
