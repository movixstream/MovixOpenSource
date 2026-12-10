import type { WrappedThemeId } from '@/types/wrapped';
import { isWrappedMusicMeta, WRAPPED_SCORE_MUSIC, type WrappedMusicMeta } from '@/utils/wrappedMusic';
import scoreUrl from '../../assets/wrapped/wrapped-score.mp3?url';

// Morceaux du commerce, gardés hors du dépôt public : là-bas le dossier n'existe
// pas, les deux listes sont vides et chaque ambiance reprend la musique CC0.
// Seule l'adresse est importée ici ; le fichier n'est téléchargé qu'à la lecture.
const METAS = import.meta.glob<unknown>('../../assets/wrapped/music/*.json', { eager: true, import: 'default' });
const FILES = import.meta.glob<string>('../../assets/wrapped/music/*.mp3', { eager: true, query: '?no-inline', import: 'default' });
const file = (name: string) => `../../assets/wrapped/music/${name}`;

export interface WrappedMusicAsset {
    url: string;
    meta: WrappedMusicMeta;
}

/** Musique de l'ambiance ; la musique CC0 si son fichier ou sa fiche manque. */
export function wrappedMusicAsset(theme: WrappedThemeId | null | undefined): WrappedMusicAsset {
    const meta = theme ? METAS[file(`${theme}.json`)] : undefined;
    const url = theme ? FILES[file(`${theme}.mp3`)] : undefined;
    return url && isWrappedMusicMeta(meta) ? { url, meta } : { url: scoreUrl, meta: WRAPPED_SCORE_MUSIC };
}
