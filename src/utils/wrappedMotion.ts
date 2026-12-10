import type { WrappedScene } from '../types/wrapped';

export const WRAPPED_EASE_OUT = [0.23, 1, 0.32, 1] as const;
export const WRAPPED_EASE_MORPH = [0.76, 0, 0.24, 1] as const;

/**
 * Framer Motion 11 annule son animation native avant de peindre les styles finaux :
 * transform, opacity et clipPath reprennent alors leur valeur initiale une image.
 * onUpdate maintient ces animations sur sa boucle de rendu JS (API publique),
 * où valeur et style sont mis à jour dans la même frame. Ne pas retirer ce callback
 * sans revérifier la fin des transitions dans un navigateur.
 */
export const WRAPPED_FRAME_ANIMATION = { onUpdate: () => undefined };
const camera = (x = 0, y = 0, scale = 1, rotate = 0) => `translateX(${x}%) translateY(${y}%) scale(${scale}) rotate(${rotate}deg)`;
// Framer 11 interpole « scale(...) → none » vers scale(0), pas vers scale(1).
export const WRAPPED_CAMERA_REST = camera();
export const WRAPPED_APERTURE_REST = 'inset(0% 0% 0% 0% round 0%)';

export type WrappedTransition = 'dolly' | 'gallery' | 'poster' | 'podium' | 'stamp' | 'print' | 'dim' | 'fade';

// La caméra avance d'une page à l'autre ; les raccords qui portent une affiche,
// la galerie du quiz et l'entrée dans la salle gardent leur mouvement. La salle
// du n°1 et la course commencent comme au cinéma : la lumière
// baisse d'abord.
const transitions: Record<WrappedScene, WrappedTransition> = {
    intro: 'dolly', time: 'dolly', timeline: 'dolly', genres: 'dolly', quiz: 'gallery',
    'top-five': 'podium', room: 'dim', rhythm: 'dolly', community: 'dolly', persona: 'stamp', closing: 'print', race: 'dim', eras: 'dolly', awards: 'podium',
};

export function wrappedTransition(from: string, to: string, direction = 1): WrappedTransition {
    if (from === 'details' || to === 'details') return 'fade';
    // Retour arrière : rembobiner la transition qui vient d'être franchie.
    const destination = direction < 0 ? from : to;
    return transitions[destination as WrappedScene] || 'fade';
}

/**
 * Petit écran tactile (téléphone) : la carte graphique n'y garde qu'une douzaine
 * d'écrans de calques. Deux pages vivantes pendant un raccord en demandent le
 * double, et Chrome Android se met à jeter puis repeindre ses tuiles (trous
 * noirs, scintillement). Sur ces écrans les pages se suivent : l'ancienne
 * s'éteint et s'en va, puis la nouvelle arrive.
 */
export function wrappedLeanScreen(screen: { coarse: boolean; width: number; height: number }): boolean {
    return screen.coarse && Math.min(screen.width, screen.height) <= 600;
}

/**
 * Raccord l'une après l'autre : durée de la sortie, puis de l'entrée (secondes).
 * La sortie ne dépend pas du raccord : la page qui part ne connaît que celui de
 * son arrivée, et c'est elle qui compte le temps avant de se retirer.
 */
export function wrappedLeanTiming(kind: WrappedTransition, reduced = false): { exit: number; enter: number } {
    if (reduced) return { exit: 0.08, enter: 0.12 };
    return { exit: 0.2, enter: kind === 'fade' ? 0.2 : 0.44 };
}

export function wrappedTransitionDuration(kind: WrappedTransition, reduced = false, lean = false): number {
    if (lean) {
        const timing = wrappedLeanTiming(kind, reduced);
        return timing.exit + timing.enter;
    }
    if (reduced) return 0.16;
    return kind === 'fade' ? 0.24 : kind === 'poster' || kind === 'podium' || kind === 'print' || kind === 'dim' ? 0.84 : 0.76;
}

export function wrappedScenePose(kind: WrappedTransition, direction: number, phase: 'enter' | 'exit', reduced: boolean, lean = false) {
    if (reduced) return { opacity: 0, transform: 'none' };
    const entering = phase === 'enter';
    // Pages l'une après l'autre : le même pas de caméra, sans clip-path (économise une passe GPU plein écran).
    if (lean) {
        const forward = direction > 0 === entering;
        return { opacity: 0, transform: kind === 'fade' ? camera() : camera(0, 0, forward ? 0.95 : 1.06) };
    }
    switch (kind) {
        // Travelling avant : la page suivante arrive de plus loin et se pose, la
        // précédente passe derrière la caméra ; en arrière, le mouvement s'inverse.
        case 'dolly': return entering
            ? { opacity: 0, transform: camera(0, 0, direction > 0 ? 0.9 : 1.12) }
            : { opacity: 1, transform: camera(0, 0, direction > 0 ? 1.12 : 0.9) };
        // Les parents restent immobiles : la projection effectue le trajet des affiches.
        case 'poster': case 'podium': case 'stamp': return { opacity: 1, transform: camera() };
        case 'print': return { opacity: 1, transform: camera(), clipPath: entering
            ? (direction > 0 ? 'inset(0% 0% 100% 0% round 0%)' : 'inset(100% 0% 0% 0% round 0%)') : WRAPPED_APERTURE_REST };
        // Le quiz est composé par ses trois affiches, pas par un masque de page.
        case 'gallery': return { opacity: 0, transform: camera() };
        // On entre dans la salle comme les lumières baissent : un fondu par le noir, à peine un pas en avant.
        case 'dim': return entering
            ? { opacity: 0, transform: camera(0, 0, 1.05) }
            : { opacity: 0, transform: camera(0, 0, 0.97) };
        default: return { opacity: 0, transform: camera() };
    }
}
