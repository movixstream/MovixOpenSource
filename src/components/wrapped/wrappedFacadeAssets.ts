/**
 * Façade du cinéma (page « Ton rythme ») rendue dans Blender par
 * `brand/wrapped-facade/` : la nuit sans la marquise (`base`, que la page
 * teinte à l'ambiance), puis deux passes de lumière seule à ajouter par-dessus,
 * le hall et les vitrines (`glow`) et la marquise allumée (`lights`). Une vue
 * large pour les écrans en paysage, une vue haute pour le téléphone ; le JSON
 * de chacune donne les coins du caisson, de l'enseigne verticale et des
 * vitrines, et la place des ampoules.
 */
import type { WrappedData } from '@/services/wrappedService';
import { wrappedImageUrl } from '@/utils/wrappedPresentation';
import { wrappedFacadeMetaValid, type WrappedFacadeMeta } from '@/utils/wrappedFacade';

// Les coins et l'aperçu sont en ligne (quelques kilo-octets) ; les images restent des fichiers, chargés avec la page.
const METAS = import.meta.glob<WrappedFacadeMeta>('../../assets/wrapped/facade/*.json', { eager: true, import: 'default' });
const IMAGES = import.meta.glob<string>('../../assets/wrapped/facade/*.webp', { eager: true, query: '?no-inline', import: 'default' });
const file = (name: string) => `../../assets/wrapped/facade/${name}`;

export type WrappedFacadeView = 'wide' | 'tall';

export interface WrappedFacadeAsset {
    view: WrappedFacadeView;
    meta: WrappedFacadeMeta;
    /** La nuit, marquise éteinte : à teinter. */
    base: string;
    /** Lumière du hall et des vitrines, à ajouter (`screen`) : allumée dès l'arrivée. */
    glow: string;
    /** Lumière de la marquise, à ajouter (`screen`) : elle s'allume pendant l'entrée. */
    lights: string;
}

/** Écran haut ou presque carré : la vue haute, comme `@media (max-aspect-ratio: 6 / 5)` dans les feuilles de style. */
export const wrappedFacadeView = (width: number, height: number): WrappedFacadeView => (width * 5 <= height * 6 ? 'tall' : 'wide');

const layers = (stem: string) => {
    const base = IMAGES[file(`${stem}-base.webp`)], glow = IMAGES[file(`${stem}-glow.webp`)], lights = IMAGES[file(`${stem}-lights.webp`)];
    return base && glow && lights ? { base, glow, lights } : null;
};

/**
 * La façade pour cet écran : la vue haute en portrait ; en paysage la vue
 * large, dans sa moitié « md » tant qu'elle reste nette (les lettres, elles,
 * sont du texte : toujours nettes). La densité de pixels compte pour 1,5 au
 * plus : un téléphone couché ne charge pas le grand rendu pour une scène de nuit.
 * `null` si le rendu manque ou si son JSON ne tient pas le contrat : la page
 * dresse alors son enseigne sur le fond de l'ambiance.
 */
export function wrappedFacadeAsset(width: number, height: number, pixelRatio: number): WrappedFacadeAsset | null {
    const view = wrappedFacadeView(width, height);
    const meta = METAS[file(view === 'tall' ? 'facade-sm.json' : 'facade.json')];
    if (!wrappedFacadeMetaValid(meta)) return null;
    if (view === 'tall') {
        const tall = layers('facade-sm');
        return tall && { view, meta, ...tall };
    }
    const full = layers('facade');
    const half = layers('facade-md');
    const halfWidth = meta.small?.[0] ?? meta.size[0] / 2;
    const small = half && width * Math.min(pixelRatio, 1.5) <= halfWidth * 1.1;
    const images = small ? half : full ?? half;
    return images && { view, meta, ...images };
}

/** Affiches des deux vitrines : les deux premiers titres du membre, quand ils ont une affiche. */
export function wrappedFacadePosters(data: Pick<WrappedData, 'topContent'>): (string | null)[] {
    return [0, 1].map(index => wrappedImageUrl(data.topContent[index]?.poster_path, 'w185'));
}

/**
 * Ce que la page charge en plus du reste du récit : les trois couches du rendu
 * à la taille de cet écran, et les deux affiches des vitrines. Le récit les
 * demande une page avant elle.
 */
export function wrappedFacadeImages(data: WrappedData): string[] {
    const asset = typeof window === 'undefined' ? null : wrappedFacadeAsset(window.innerWidth, window.innerHeight, window.devicePixelRatio || 1);
    const renders = asset ? [asset.base, asset.glow, asset.lights] : [];
    return [...renders, ...wrappedFacadePosters(data).filter((src): src is string => Boolean(src))];
}
