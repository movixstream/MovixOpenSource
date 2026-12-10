/**
 * Ouverture du Wrapped (page 3.1) : au centre d'un tunnel de lumière, l'amorce
 * d'un vieux film compte de 5 à 1 ; puis l'éclair, les affiches de l'année qui
 * traversent l'écran, le mur des cinq premières et le titre. Les mêmes temps
 * règlent le CSS (variables) et les vibrations.
 */
import type { WrappedData } from '../services/wrappedService';
import type { WrappedThemeId } from '../types/wrapped';
import { wrappedImageUrl } from './wrappedPresentation.ts';
import { wrappedRibbonColors } from './wrappedRibbons.ts';
import { wrappedRgb, wrappedThemePalette } from './wrappedTheme.ts';

/** Chiffres de l'amorce, un par tour de balayage. */
export const WRAPPED_COUNTDOWN_DIGITS = [5, 4, 3, 2, 1] as const;

/** Durée d'un chiffre, en secondes : l'amorce entière dure 2,8 s, sous les 3 s promises. */
export const WRAPPED_COUNTDOWN_STEP = 0.56;

export const WRAPPED_COUNTDOWN_SECONDS = WRAPPED_COUNTDOWN_DIGITS.length * WRAPPED_COUNTDOWN_STEP;

/** Mouvement réduit : l'amorce reste une image fixe pendant ce temps, puis fond vers l'écran allumé. */
export const WRAPPED_COUNTDOWN_STILL = 1;

/**
 * Après « Commencer », l'écran allumé reste ce temps (ms) avant que le récit ne
 * passe seul à la suite : les affiches ont traversé la lumière, le mur s'est
 * posé et le titre a claqué (1,9 s), puis il se lit. Le récit attend ensuite
 * le prochain début de mesure.
 */
export const WRAPPED_INTRO_HOLD_MS = 3800;

const seconds = (value: number) => Math.round(value * 1000) / 1000;

/** Moment où chaque chiffre apparaît (en secondes), pour une amorce qui démarre à `start`. */
export function wrappedCountdownTicks(start = 0): number[] {
    return WRAPPED_COUNTDOWN_DIGITS.map((_, index) => seconds(start + index * WRAPPED_COUNTDOWN_STEP));
}

/** Moment de l'éclair : après le dernier chiffre, ou après l'image fixe. */
export function wrappedCountdownEnd(start: number, reduced: boolean): number {
    return seconds(start + (reduced ? WRAPPED_COUNTDOWN_STILL : WRAPPED_COUNTDOWN_SECONDS));
}

export interface WrappedIntroSlot {
    /** Rang dans le top de l'année (0 = n°1). */
    rank: number;
    /** Place sur le mur : 0 au centre, négatif à gauche, positif à droite. */
    offset: number;
}

/**
 * Mur d'affiches de l'ouverture : le n°1 au centre, puis à gauche et à droite
 * tour à tour. Il reste symétrique : 5 affiches, sinon 3, sinon le n°1 seul.
 */
export function wrappedIntroFan(available: number): WrappedIntroSlot[] {
    const count = available >= 5 ? 5 : available >= 3 ? 3 : available >= 1 ? 1 : 0;
    return Array.from({ length: count }, (_, rank) => ({
        rank,
        offset: rank === 0 ? 0 : (rank % 2 ? -1 : 1) * Math.ceil(rank / 2),
    }));
}

/** Nombre d'affiches qui traversent la lumière à l'allumage. */
export const WRAPPED_INTRO_FLYERS = 16;

/** Sous ce nombre d'images différentes, les affiches du mur passent aussi. */
const FLYBY_VARIETY = 8;

export interface WrappedIntroFlyer {
    /** Adresse de l'image. */
    src: string;
    /** Place autour de la lampe, en centièmes du petit côté de l'écran. */
    x: number;
    y: number;
    /** Inclinaison, en degrés. */
    tilt: number;
    /** Départ après l'éclair, en millisecondes. */
    delay: number;
}

/**
 * Les affiches qui traversent la lumière à l'allumage : les autres titres de
 * l'année (suite du top, course des mois, époques, gagnants par format, titres
 * commentés, puis le reste de l'année), rangés en spirale autour de la lampe. Une image ne suit jamais
 * la même ; quand il y en a peu, celles du mur passent aussi, et le défilé
 * raccourcit plutôt que de montrer dix fois la même affiche.
 */
export function wrappedIntroFlyby(data: WrappedData, count = WRAPPED_INTRO_FLYERS): WrappedIntroFlyer[] {
    const urls = (items: readonly ({ poster_path?: string | null } | null | undefined)[]) => [
        ...new Set(items.map(item => wrappedImageUrl(item?.poster_path)).filter((src): src is string => Boolean(src))),
    ];
    const shown = wrappedIntroFan(data.topContent.length).length;
    const wall = urls(data.topContent.slice(0, shown));
    const pool = urls([
        ...data.topContent.slice(shown),
        ...(data.story?.race?.items ?? []),
        ...(data.story?.eras ?? []).map(era => era.title),
        ...(data.story?.formatWinners ?? []),
        ...(data.community?.topTitles ?? []),
        data.community?.highlight,
        ...(data.story?.others ?? []),
    ]).filter(src => !wall.includes(src));
    if (pool.length < FLYBY_VARIETY) pool.push(...wall);
    const round = (value: number) => Math.round(value * 10) / 10;
    return Array.from({ length: Math.min(Math.max(0, count), pool.length * 3) }, (_, index) => {
        // Angle d'or : chaque affiche part loin de la précédente, sans dessiner de rangée.
        const angle = index * 2.39996, radius = 30 + (index * 37 % 28);
        return {
            src: pool[index % pool.length],
            x: round(Math.cos(angle) * radius * 1.25),
            y: round(Math.sin(angle) * radius * 0.8),
            tilt: (index * 53 % 31) - 15,
            delay: index * 24,
        };
    });
}

export type WrappedIntroVars = Record<`--intro-${string}`, string>;

/**
 * Couleurs du tunnel, en « r,g,b » pour les fondus : celles des rubans de la
 * même ambiance (profonde, vive, lumière, cœur clair, reflet tourné d'un
 * cran), plus l'encre, le papier et le bas du dégradé de l'année.
 */
export function wrappedIntroColors(theme: WrappedThemeId | null | undefined): WrappedIntroVars {
    const palette = wrappedThemePalette(theme);
    const ribbon = wrappedRibbonColors(theme);
    const ring = (at: number) => [0, 1, 2].map(channel => Math.round(Math.min(1, Math.max(0, ribbon[at * 3 + channel])) * 255)).join(',');
    const paper = wrappedRgb(palette.paper).split(',').map(Number), light = wrappedRgb(palette.light).split(',').map(Number);
    return {
        '--intro-ink-rgb': wrappedRgb(palette.ink),
        '--intro-paper-rgb': paper.join(','),
        '--intro-deep-rgb': wrappedRgb(palette.deep),
        '--intro-ring-deep': ring(0),
        '--intro-ring-vivid': ring(1),
        '--intro-ring-light': ring(2),
        '--intro-ring-core': ring(3),
        '--intro-ring-turn': ring(5),
        // Bas du dégradé de l'année : la lumière de l'ambiance, adoucie d'un tiers de papier.
        '--intro-year-rgb': paper.map((value, channel) => Math.round(value + (light[channel] - value) * 0.7)).join(','),
    };
}

/** Les familles d'anneaux du tunnel : ruban large, ruban au reflet tourné, néon, filet clair. */
export type WrappedTunnelKind = 'band' | 'turn' | 'neon' | 'thin';
export type WrappedTunnelColors = { deep: string; vivid: string; light: string; core: string; turn: string };

/**
 * Le dégradé d'un anneau, du centre (0) au bord (1), en couleurs « r,g,b ».
 * Le même pour l'écran (`WrappedTunnel`) et pour les images de partage.
 */
export function wrappedTunnelStops(kind: WrappedTunnelKind, { deep, vivid, light, core, turn }: WrappedTunnelColors): [number, string][] {
    const c = (rgb: string, alpha = 1) => `rgba(${rgb},${alpha})`;
    if (kind === 'band') return [
        [0.54, c(vivid, 0)], [0.714, c(vivid, 0.22)], [0.72, c(deep)], [0.756, c(deep)], [0.762, c(vivid)], [0.796, c(vivid)], [0.802, c(light)], [0.826, c(light)],
        [0.832, c(core)], [0.85, c(core)], [0.856, c(light)], [0.874, c(light)], [0.88, c(vivid)], [0.9, c(vivid)], [0.906, c(deep)], [0.924, c(deep)], [0.93, c(vivid, 0.22)], [1, c(vivid, 0)],
    ];
    if (kind === 'turn') return [
        [0.56, c(vivid, 0)], [0.734, c(vivid, 0.2)], [0.74, c(deep)], [0.77, c(deep)], [0.776, c(vivid)], [0.804, c(vivid)], [0.81, c(light)], [0.83, c(light)],
        [0.836, c(core)], [0.852, c(core)], [0.858, c(turn)], [0.894, c(turn)], [0.9, c(deep)], [0.92, c(deep)], [0.926, c(vivid, 0.2)], [1, c(vivid, 0)],
    ];
    if (kind === 'neon') return [
        [0.6, c(vivid, 0)], [0.73, c(deep)], [0.79, c(vivid)], [0.835, c(core)], [0.88, c(vivid)], [0.93, c(deep)], [1, c(vivid, 0)],
    ];
    return [[0.876, c(core, 0)], [0.89, c(core, 0.95)], [0.904, c(core, 0.95)], [0.918, c(core, 0)]];
}
