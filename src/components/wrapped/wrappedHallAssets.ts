/**
 * Salle du classement (page « Ton temps ») : un rendu 3D vu depuis la scène,
 * sièges éteints, et un atlas des mêmes sièges allumés, découpés un par un.
 * Le JSON donne la place de chaque siège dans le rendu et dans l'atlas.
 */
import { wrappedHallLayoutValid } from '@/utils/wrappedTime';

export interface WrappedHallSeat {
    /** Rang, 0 au pied de la scène. */
    row: number;
    /** Place, 0 à gauche de l'image ; l'allée passe entre 4 et 5. */
    column: number;
    /** Boîte du siège dans le rendu : x, y, largeur, hauteur (px du rendu). */
    box: [number, number, number, number];
    /** Coin haut gauche du même siège, allumé, dans l'atlas (px de l'atlas). */
    sprite: [number, number];
    /** Haut du dossier (px du rendu) ; l'étiquette « Toi » se pose au pied du siège, à la même abscisse. */
    anchor: [number, number];
}

export interface WrappedHallMeta {
    /** Taille du rendu (px). */
    size: [number, number];
    /** Taille de l'atlas des sièges allumés (px). */
    atlas: [number, number];
    /** Taille de hall-sm.webp (px) ; l'atlas « sm » est réduit à la même échelle. */
    small?: [number, number];
    rows: number;
    columns: number;
    /** Sièges rangée par rangée : l'indice vaut rang × colonnes + place. */
    seats: WrappedHallSeat[];
    /** Aperçu flou en ligne, montré le temps que le rendu arrive. */
    placeholder?: string;
}

// Les coins des sièges et l'aperçu sont en ligne (quelques kilo-octets) ; les
// images restent des fichiers, chargés seulement quand le classement existe.
const METAS = import.meta.glob<WrappedHallMeta>('../../assets/wrapped/hall/*.json', { eager: true, import: 'default' });
const IMAGES = import.meta.glob<string>('../../assets/wrapped/hall/*.webp', { eager: true, query: '?no-inline', import: 'default' });
const file = (name: string) => `../../assets/wrapped/hall/${name}`;

export interface WrappedHallAsset {
    meta: WrappedHallMeta;
    /** Salle éteinte et atlas des sièges allumés, à la taille qui convient à cet écran. */
    room: string;
    seats: string;
}

/**
 * Salle à la taille de cet écran : la version « sm » tant qu'elle reste nette
 * (largeur affichée × densité de pixels, 10 % de marge), le rendu entier au-delà.
 * `null` tant que la salle n'est pas rendue, ou si son JSON ne tient pas le
 * contrat (10 rangs de 10, rangée par rangée) : la page montre alors le classement seul.
 */
export function wrappedHallAsset(displayWidth: number, pixelRatio: number): WrappedHallAsset | null {
    const meta = METAS[file('hall.json')];
    const room = IMAGES[file('hall.webp')];
    const seats = IMAGES[file('hall-seats.webp')];
    if (!wrappedHallLayoutValid(meta) || !room || !seats) return null;
    const smallRoom = IMAGES[file('hall-sm.webp')];
    const smallSeats = IMAGES[file('hall-seats-sm.webp')];
    const smallWidth = meta.small?.[0] ?? meta.size[0] / 2;
    // Densité plafonnée à 2 : un téléphone 3x charge hall-sm (1080×1350) au lieu du rendu 1600×2000.
    const small = smallRoom && smallSeats && displayWidth * Math.min(pixelRatio, 2) <= smallWidth * 1.1;
    return small ? { meta, room: smallRoom, seats: smallSeats } : { meta, room, seats };
}

/**
 * Largeur maximale de la salle à l'écran (px CSS). Sur téléphone elle prend la
 * largeur de l'écran ; sur écran large, sa hauteur (`--hall-h` dans
 * `wrappedTime.css`), donc jamais plus que sa largeur. Seule borne : le rendu
 * lui-même, qui n'a plus de pixels à donner au-delà de 1600.
 */
export const WRAPPED_HALL_MAX_WIDTH = 1600;
