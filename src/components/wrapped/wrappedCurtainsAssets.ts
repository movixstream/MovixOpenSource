/**
 * Scène aux trois rideaux (page « Devine ton numéro 1 ») : un rendu 3D en
 * couches, que la page superpose. Le velours est gris clair, elle le
 * multiplie par la couleur de l'ambiance ; l'or des franges reste or.
 *
 * - `stage`  : cadre de scène (piliers, plancher, rampe, franges), troué là où est le velours ;
 * - `pelmet` : lambrequin de velours, où se pose le titre ;
 * - `closed`, `open` : une paire de rideaux, fermée puis ouverte (la même image sert aux trois travées) ;
 * - `sprite` : les images de l'ouverture, côte à côte (le film de fin les dessine une à une) ;
 * - `opening` : la même ouverture en vidéo à 60 images par seconde, sans son, que joue la page ;
 * - `glory`  : la lumière du gagnant, ajoutée par-dessus en mode « écran ».
 *
 * Deux mises en page : `lg` (paysage) et `sm` (écran haut : trois rideaux étroits).
 */
import { wrappedCurtainsMetaValid, type WrappedCurtainsLayout, type WrappedCurtainsMeta } from '@/utils/wrappedCurtains';

// Les mesures sont en ligne (quelques centaines d'octets) ; les images restent des fichiers.
const METAS = import.meta.glob<unknown>('../../assets/wrapped/curtains/*.json', { eager: true, import: 'default' });
const IMAGES = import.meta.glob<string>('../../assets/wrapped/curtains/*.webp', { eager: true, query: '?no-inline', import: 'default' });
const VIDEOS = import.meta.glob<string>('../../assets/wrapped/curtains/*.mp4', { eager: true, query: '?no-inline', import: 'default' });
const file = (name: string) => `../../assets/wrapped/curtains/${name}`;

const PARTS = ['stage', 'pelmet', 'closed', 'open', 'sprite', 'glory'] as const;
type Part = typeof PARTS[number];

/** `opening` : `null` si la vidéo manque ; la page ouvre alors ses rideaux par un fondu. */
export type WrappedCurtainsAsset = { meta: WrappedCurtainsMeta; opening: string | null } & Record<Part, string>;

/**
 * La scène pour cet écran (`tall` : écran haut ou presque carré). `null` tant
 * qu'elle n'est pas rendue, ou si son JSON ne tient pas le contrat : la page
 * garde alors sa mise en place et dessine ses rideaux en CSS.
 */
export function wrappedCurtainsAsset(tall: boolean): WrappedCurtainsAsset | null {
    const layout: WrappedCurtainsLayout = tall ? 'sm' : 'lg';
    const meta = METAS[file(`curtains-${layout}.json`)];
    if (!wrappedCurtainsMetaValid(meta) || meta.layout !== layout) return null;
    const images = {} as Record<Part, string>;
    for (const part of PARTS) {
        const url = IMAGES[file(`curtains-${layout}-${part}.webp`)];
        if (!url) return null;
        images[part] = url;
    }
    return { meta, opening: VIDEOS[file(`curtains-${layout}-opening.mp4`)] ?? null, ...images };
}

/** Les images de la scène, à charger d'avance pendant la page d'avant (la planche ne sert qu'au film de fin). */
export function wrappedCurtainsImages(tall: boolean): string[] {
    const asset = wrappedCurtainsAsset(tall);
    return asset ? PARTS.filter(part => part !== 'sprite').map(part => asset[part]) : [];
}
