/**
 * Piste de nuit (page « La course ») : deux rendus 3D de la même scène
 * (`brand/wrapped-track/`), l'un en paysage pour l'ordinateur, l'autre en
 * portrait pour le téléphone, sans affiche ni texte. Le JSON de chacun donne
 * sa caméra : le site y pose les affiches debout sur leur couloir et écrit le
 * mois sur le tableau du portique.
 */
import { wrappedTrackLayout, wrappedTrackMetaValid, wrappedTrackSmall, wrappedTrackView, type WrappedTrackKind, type WrappedTrackMeta } from '@/utils/wrappedTrack';

// La caméra et l'aperçu sont en ligne (quelques kilo-octets) ; les images
// restent des fichiers, chargés seulement quand la course existe.
const METAS = import.meta.glob<WrappedTrackMeta>('../../assets/wrapped/track/*.json', { eager: true, import: 'default' });
const IMAGES = import.meta.glob<string>('../../assets/wrapped/track/*.webp', { eager: true, query: '?no-inline', import: 'default' });
const file = (name: string) => `../../assets/wrapped/track/${name}`;

export interface WrappedTrackAsset {
    kind: WrappedTrackKind;
    meta: WrappedTrackMeta;
    /** Le rendu entier, et sa version « sm » (la même image, moins de pixels). */
    image: string;
    small: string | null;
}

/**
 * Le rendu d'une caméra. `null` tant qu'il n'existe pas, ou si son JSON ne
 * tient pas le contrat (cinq couloirs, treize positions, matrice et coins du
 * même rendu) : la page court alors sans piste.
 */
export function wrappedTrackAsset(kind: WrappedTrackKind): WrappedTrackAsset | null {
    const meta = METAS[file(`track-${kind}.json`)];
    const image = IMAGES[file(`track-${kind}.webp`)];
    if (!wrappedTrackMetaValid(meta) || !image) return null;
    return { kind, meta, image, small: IMAGES[file(`track-${kind}-sm.webp`)] ?? null };
}

/**
 * L'image à la taille de cet écran : la version « sm » tant qu'elle reste
 * nette (largeur affichée du rendu × densité de pixels, 10 % de marge), le
 * rendu entier au-delà.
 */
export function wrappedTrackImage(asset: WrappedTrackAsset, displayWidth: number, pixelRatio: number): string {
    return asset.small && wrappedTrackSmall(asset.meta, displayWidth, pixelRatio) ? asset.small : asset.image;
}

/**
 * Ce que la page charge en plus des affiches du top, pour un écran donné : un
 * seul rendu, celui de la caméra et de la taille que la page choisira. La
 * place laissée à la piste n'est pas encore mesurée : toute la page lui est
 * comptée, ce qui donne la même caméra et, au pire, l'image la plus grande.
 * Le récit le demande une page avant la course.
 */
export function wrappedTrackImages(width: number, height: number, pixelRatio: number): string[] {
    const assets = { wide: wrappedTrackAsset('wide'), tall: wrappedTrackAsset('tall') };
    const view = wrappedTrackView({ wide: assets.wide?.meta, tall: assets.tall?.meta }, wrappedTrackLayout(width, height), { width, height }, { x: 0, y: 0, width, height });
    const asset = view && assets[view.kind];
    return asset && view ? [wrappedTrackImage(asset, view.stage.width, pixelRatio)] : [];
}
