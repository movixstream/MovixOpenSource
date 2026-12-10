/**
 * Pièces du vidéoclub (page « Ton vidéoclub ») rendues dans Blender par
 * `brand/wrapped-videoclub/` : le bout et le milieu d'une étagère, une bande
 * de cassettes rangées sur la tranche, un pan de mur. Toutes à la même
 * échelle ; le JSON donne leurs mesures. La page les assemble à la longueur
 * de chaque rayon.
 */
import type { WrappedData } from '@/services/wrappedService';
import { wrappedImageUrl } from '@/utils/wrappedPresentation';
import { wrappedShelfPreload, wrappedVideoclubMetaValid, type WrappedVideoclubMeta } from '@/utils/wrappedVideoclub';

// Le JSON est en ligne (quelques octets) ; les images restent des fichiers, chargés avec la page.
const METAS = import.meta.glob<WrappedVideoclubMeta>('../../assets/wrapped/videoclub/*.json', { eager: true, import: 'default' });
const IMAGES = import.meta.glob<string>('../../assets/wrapped/videoclub/*.webp', { eager: true, query: '?no-inline', import: 'default' });
const file = (name: string) => `../../assets/wrapped/videoclub/${name}`;

export interface WrappedVideoclubAsset {
    meta: WrappedVideoclubMeta;
    /** Étagère entière (on n'en prend que les bouts) et son milieu seul, qui se répète. */
    shelf: string;
    tile: string;
    /** Cassettes en gris, que la page teinte à la couleur de l'enseigne. */
    spines: string;
    /** Mur à rainures, neutre, qui se répète dans les deux sens. */
    wall: string;
}

/** `null` tant que les pièces ne sont pas rendues, ou si leur JSON ne tient pas le contrat : la page dessine alors ses rayons en CSS. */
export function wrappedVideoclubAsset(): WrappedVideoclubAsset | null {
    const meta = METAS[file('videoclub.json')];
    const shelf = IMAGES[file('shelf.webp')];
    const tile = IMAGES[file('shelf-tile.webp')];
    const spines = IMAGES[file('spines.webp')];
    const wall = IMAGES[file('wall.webp')];
    if (!wrappedVideoclubMetaValid(meta) || !shelf || !tile || !spines || !wall) return null;
    return { meta, shelf, tile, spines, wall };
}

/**
 * Ce que la page charge en plus des affiches du top : les rendus, puis les
 * petites jaquettes de ses rayons. Le récit les demande une page avant elle.
 */
export function wrappedVideoclubImages(data: WrappedData): string[] {
    const asset = wrappedVideoclubAsset();
    const renders = asset ? [asset.wall, asset.shelf, asset.tile, asset.spines] : [];
    const covers = wrappedShelfPreload(data).map(item => wrappedImageUrl(item.poster_path, 'w185'));
    return [...renders, ...covers.filter((src): src is string => Boolean(src))];
}
