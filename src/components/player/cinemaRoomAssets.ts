import { type CinemaRoomMeta } from '@/utils/playerCinemaRoom';
import type { WrappedRoomId } from '@/utils/wrappedRoom';

// Mesures en ligne (quelques kilo-octets par salle) ; modèles et textures restent
// des fichiers, chargés seulement pour la salle choisie.
const METAS = import.meta.glob<CinemaRoomMeta>('../../assets/wrapped/rooms3d/*.json', { eager: true, import: 'default' });
const MODELS = import.meta.glob<string>('../../assets/wrapped/rooms3d/*.glb', { eager: true, query: '?url', import: 'default' });
const LIGHTS = import.meta.glob<string>('../../assets/wrapped/rooms3d/*.webp', { eager: true, query: '?no-inline', import: 'default' });
const file = (name: string) => `../../assets/wrapped/rooms3d/${name}`;

export interface CinemaRoomAsset {
    meta: CinemaRoomMeta;
    model: string;
    /** Adresse d'une texture de lumière ; `small` : la demi-taille, pour les petites mémoires. */
    atlas: (layer: 'house' | 'screen' | 'far', small: boolean) => string;
}

/** Les fichiers d'une salle ; `null` si elle n'est pas dans le build. */
export function cinemaRoomAsset(room: WrappedRoomId): CinemaRoomAsset | null {
    const meta = METAS[file(`${room}.json`)];
    const model = MODELS[file(`${room}.glb`)];
    if (!meta || !model || !LIGHTS[file(`${room}-house.webp`)] || !LIGHTS[file(`${room}-screen.webp`)]) return null;
    return {
        meta,
        model,
        atlas: (layer, small) => (small && LIGHTS[file(`${room}-${layer}-sm.webp`)]) || LIGHTS[file(`${room}-${layer}.webp`)],
    };
}
