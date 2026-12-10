/**
 * Couleurs de la scène du Wrapped : la palette de l'ambiance devient des
 * variables CSS, lues par le décor, les lueurs et le texte de chaque page.
 */
import type { WrappedScene, WrappedThemeId } from '../types/wrapped';
import { wrappedRgb, wrappedThemePalette } from './wrappedTheme.ts';

export type WrappedStageVars = Record<`--wrapped-${string}`, string>;

/**
 * Pages plein cadre : leur gabarit (`WrappedStage` ou `WrappedPage`) pose
 * lui-même le texte hors des barres, la scène ne leur ajoute aucune marge.
 * Chaque page refaite s'inscrit ici.
 */
export const WRAPPED_STAGE_SCENES: ReadonlySet<WrappedScene> = new Set<WrappedScene>(['intro', 'time', 'genres', 'rhythm', 'eras', 'timeline', 'quiz', 'community', 'race', 'persona']);

/** Scènes dont l'accent est l'or du n°1 plutôt que la lumière de l'ambiance. */
const HIGHLIGHT_SCENES: ReadonlySet<WrappedScene> = new Set(['quiz', 'room', 'closing']);

export function wrappedStageVars(theme: WrappedThemeId | null | undefined, scene?: WrappedScene): WrappedStageVars {
    const palette = wrappedThemePalette(theme);
    const accent = scene && HIGHLIGHT_SCENES.has(scene) ? palette.highlight : palette.light;
    return {
        '--wrapped-ink': palette.ink,
        '--wrapped-night': palette.night,
        '--wrapped-paper': palette.paper,
        '--wrapped-primary': palette.primary,
        '--wrapped-primary-rgb': wrappedRgb(palette.primary),
        '--wrapped-deep': palette.deep,
        '--wrapped-light': palette.light,
        '--wrapped-light-rgb': wrappedRgb(palette.light),
        '--wrapped-highlight': palette.highlight,
        '--wrapped-highlight-rgb': wrappedRgb(palette.highlight),
        '--wrapped-stage': palette.stage,
        '--wrapped-muted': palette.muted,
        // Noms historiques, lus par les pages qui n'ont pas encore leur décor.
        '--wrapped-accent': accent,
        '--wrapped-background': scene === 'room' ? '#050506' : palette.ink,
    };
}
