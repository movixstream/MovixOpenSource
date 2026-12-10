/** Un même arrondi proportionnel suit l'affiche 2:3, du DOM au PNG de partage. */
export const WRAPPED_POSTER_RADIUS_RATIO = 0.06;
export const WRAPPED_POSTER_BORDER_RADIUS = `${WRAPPED_POSTER_RADIUS_RATIO * 100}% / ${WRAPPED_POSTER_RADIUS_RATIO * 100 / 1.5}%`;

/** Boîte d'une affiche à l'écran (px), dans le repère du calque qui porte les raccords. */
export interface WrappedPosterBox { x: number; y: number; width: number; height: number }

/** Du quiz au n°1 : part du raccord pendant laquelle l'affiche reste pleine, avant de se fondre dans le film. */
export const WRAPPED_POSTER_DISSOLVE_AT = 0.38;
/**
 * L'affiche finit nettement plus grande que l'écran : ses bords en sortent tant
 * qu'elle est encore presque pleine, et le fondu se joue sans cadre visible.
 */
const DISSOLVE_OVERSHOOT = 1.3;

/**
 * Raccord du quiz vers la page du n°1, qui n'a pas d'affiche où se poser :
 * celle du gagnant grandit jusqu'à couvrir l'écran, centrée, sans se déformer.
 * `null` si l'une des deux boîtes est vide.
 */
export function wrappedPosterDissolve(from: WrappedPosterBox, view: { width: number; height: number }): WrappedPosterBox | null {
    if (!(from.width > 0) || !(from.height > 0) || !(view.width > 0) || !(view.height > 0)) return null;
    const scale = Math.max(view.width / from.width, view.height / from.height) * DISSOLVE_OVERSHOOT;
    const width = from.width * scale, height = from.height * scale;
    return { x: (view.width - width) / 2, y: (view.height - height) / 2, width, height };
}
