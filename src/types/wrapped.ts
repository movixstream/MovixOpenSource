import type { WrappedTopContent } from '@/services/wrappedService';
import type { WrappedRoomMeta } from '@/utils/wrappedRoom';

export type WrappedScene = 'intro' | 'time' | 'timeline' | 'genres' | 'quiz' | 'top-five' | 'room' | 'rhythm' | 'community' | 'persona' | 'closing' | 'race' | 'eras' | 'awards';
export type WrappedVersion = 'A' | 'B';
export type WrappedShareFormat = 'story' | 'top-five' | 'poster' | 'ticket' | 'room';
export type WrappedThemeId = 'electric' | 'thrill' | 'rush' | 'heart' | 'cosmos' | 'neon' | 'sun' | 'night';
/** Salle 3D de l'ambiance pour l'image « Ta salle » ; textes déjà localisés. */
export interface WrappedShareRoom {
    /** Panorama (petite version : l'image fait 1080 px de large). */
    src: string;
    meta: WrappedRoomMeta;
    name: string;
    kicker: string;
    /** Plaques gravées sous les affiches, du n°1 au n°5. */
    ranks: string[];
}

export interface WrappedShareCardData {
    year: number;
    domain: string;
    /** Ambiance du film et des images, d'après le profil ou choisie par l'utilisateur. */
    theme?: WrappedThemeId;
    /** Absente : le format « Ta salle » n'est pas proposé. */
    room?: WrappedShareRoom | null;
    backdropUrl?: string | null;
    period?: string;
    watchTime: string;
    watchTimeParts: string[];
    titleCount: string;
    persona: string;
    traits?: { label: string; evidence: string }[];
    signature: number[];
    signatureCaption: string;
    signatureFutureFrom: number | null;
    /** Initiales localisées des douze mois, dans l'ordre du calendrier. */
    monthLabels?: string[];
    items: Array<Pick<WrappedTopContent, 'title'> & { posterUrl: string | null; duration: string; minutes?: number }>;
    labels: {
        heading: string;
        favorite: string;
        watchTime: string;
        titles: string;
        persona: string;
        topFive: string;
        ticket: string;
        imageUnavailable: string;
        signature: string;
        presents?: string;
        admit?: string;
    };
}

/**
 * Images de la page de fin déjà lancées pour ces données, par format. Le récit
 * le garde : revenir de « Tous tes chiffres » retrouve les images sans les
 * redessiner.
 */
export interface WrappedShareCache {
    data: WrappedShareCardData;
    blobs: Map<WrappedShareFormat, Promise<Blob>>;
}

export interface WrappedSession {
    token: string | null;
    profileId: string | null;
    collectionEnabled: boolean;
}
