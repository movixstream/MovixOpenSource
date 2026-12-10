/**
 * La piste qui défile (la course du film de fin et de la page « La course ») :
 * les rendus 3D de `brand/wrapped-run/`, sans affiche ni texte. Trois caméras
 * par cadrage ; le JSON de chacune donne sa matrice, pour que le site y pose
 * les affiches et écrive les mois sur les portiques.
 */
import { WRAPPED_RUN_CAMERAS, WRAPPED_RUN_STAGES, wrappedRunDensity, wrappedRunKind, wrappedRunMetaValid, type WrappedRunCamera, type WrappedRunKind, type WrappedRunMeta } from '@/utils/wrappedRun';

// Les caméras sont en ligne (quelques centaines d'octets) ; les images restent
// des fichiers, chargés seulement quand la course va se jouer.
const METAS = import.meta.glob<unknown>('../../assets/wrapped/run/*.json', { eager: true, import: 'default' });
const IMAGES = import.meta.glob<string>('../../assets/wrapped/run/*.webp', { eager: true, query: '?no-inline', import: 'default' });
const file = (name: string) => `../../assets/wrapped/run/${name}`;

export interface WrappedRunShot {
    meta: WrappedRunMeta;
    /** Une image pour la grille, la boucle entière pour la poursuite et le duel. */
    frames: string[];
}
export type WrappedRunAsset = Record<WrappedRunCamera, WrappedRunShot>;

/**
 * Les trois caméras d'un cadrage. `null` s'il manque une image ou si un JSON
 * ne tient pas le contrat : la course ne se joue alors pas.
 */
export function wrappedRunAsset(kind: WrappedRunKind): WrappedRunAsset | null {
    const shots = {} as WrappedRunAsset;
    for (const camera of WRAPPED_RUN_CAMERAS) {
        const meta = METAS[file(`run-${kind}-${camera}.json`)];
        if (!wrappedRunMetaValid(meta)) return null;
        const names = camera === 'grid' ? [`run-${kind}-grid.webp`]
            : Array.from({ length: meta.frames }, (_, index) => `run-${kind}-${camera}-${String(index + 1).padStart(2, '0')}.webp`);
        const frames = names.map(name => IMAGES[file(name)]);
        if (frames.some(src => !src)) return null;
        shots[camera] = { meta, frames };
    }
    return shots;
}

/** Tout ce qu'un cadrage charge, pour le demander d'avance : la grille d'abord, c'est elle qui ouvre la course. */
export function wrappedRunImages(kind: WrappedRunKind): string[] {
    const asset = wrappedRunAsset(kind);
    return asset ? WRAPPED_RUN_CAMERAS.flatMap(camera => asset[camera].frames) : [];
}

/**
 * Cadrage et finesse de la toile de la course pour cette fenêtre. Le récit
 * prépare la course pendant la page d'avant, la page la reprend : tous deux
 * passent par ici pour demander la même. L'échelle est celle d'une image qui
 * couvre la fenêtre : jamais moins fine que celle que la page montre.
 */
export function wrappedRunScreen(width = window.innerWidth, height = window.innerHeight): { kind: WrappedRunKind; density: number } {
    const kind = wrappedRunKind(width, height), { layout } = WRAPPED_RUN_STAGES[kind];
    const device = navigator as Navigator & { deviceMemory?: number };
    const density = wrappedRunDensity(Math.max(width / layout.width, height / layout.height) * (window.devicePixelRatio || 1), {
        memory: device.deviceMemory, cores: navigator.hardwareConcurrency || undefined, coarse: window.matchMedia('(pointer: coarse)').matches,
    });
    return { kind, density };
}
