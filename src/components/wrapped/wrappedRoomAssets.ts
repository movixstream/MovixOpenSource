import type { TFunction } from 'i18next';
import type { WrappedShareRoom, WrappedThemeId } from '@/types/wrapped';
import { WRAPPED_ROOM_BY_THEME, wrappedRoomNeedsFullSize, type WrappedRoomMeta } from '@/utils/wrappedRoom';

// Coins des cadres en ligne (un ou deux kilo-octets par salle) ; les panoramas
// restent des fichiers (`no-inline`), chargés seulement pour la salle du membre.
const METAS = import.meta.glob<WrappedRoomMeta>('../../assets/wrapped/rooms/*.json', { eager: true, import: 'default' });
const IMAGES = import.meta.glob<string>('../../assets/wrapped/rooms/*.webp', { eager: true, query: '?no-inline', import: 'default' });
const file = (name: string) => `../../assets/wrapped/rooms/${name}`;

export interface WrappedRoomAsset {
    meta: WrappedRoomMeta;
    full: string;
    small: string | null;
}

/** Salle de l'ambiance ; la salle de ciné si celle-ci n'est pas encore rendue. */
export function wrappedRoomAsset(theme: WrappedThemeId | null | undefined): WrappedRoomAsset | null {
    for (const room of [theme ? WRAPPED_ROOM_BY_THEME[theme] : undefined, 'cinema']) {
        const meta = room ? METAS[file(`${room}.json`)] : undefined;
        const full = room ? IMAGES[file(`${room}.webp`)] : undefined;
        if (meta && full) return { meta, full, small: IMAGES[file(`${room}-sm.webp`)] ?? null };
    }
    return null;
}

/** Une salle précise (mode « salle 3D » du lecteur) ; null si elle n'est pas dans le build. */
export function wrappedRoomAssetById(room: string): WrappedRoomAsset | null {
    const meta = METAS[file(`${room}.json`)];
    const full = IMAGES[file(`${room}.webp`)];
    return meta && full ? { meta, full, small: IMAGES[file(`${room}-sm.webp`)] ?? null } : null;
}

/** Salle de l'image « Ta salle » : la petite version suffit pour 1080 px de large. */
export function wrappedShareRoom(theme: WrappedThemeId | null | undefined, t: TFunction): WrappedShareRoom | null {
    const asset = wrappedRoomAsset(theme);
    if (!asset) return null;
    return {
        src: asset.small ?? asset.full,
        meta: asset.meta,
        name: t(`wrappedRoom.rooms.${asset.meta.room}`),
        kicker: t('wrappedRoom.kicker'),
        ranks: [1, 2, 3, 4, 5].map(rank => t('wrappedRoom.rank', { rank })),
    };
}

/** Panorama à charger pour une fenêtre de cette hauteur (pixels CSS). */
export function wrappedRoomImage(asset: WrappedRoomAsset, viewHeight: number, pixelRatio: number): string {
    return asset.small && !wrappedRoomNeedsFullSize(asset.meta, viewHeight, pixelRatio) ? asset.small : asset.full;
}
