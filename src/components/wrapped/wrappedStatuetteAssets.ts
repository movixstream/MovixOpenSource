/**
 * Statuette de la page « Ton profil » : un rendu 3D du socle (plaque vide), et
 * une planche des vues de la figure dorée qui tourne dessus. La figure lève
 * l'objet du profil de spectateur : une planche par profil. Le JSON donne la
 * place de chaque morceau dans la composition, la grille des planches et la
 * liste des trophées. Rendus et encodage : `brand/wrapped-statuette/`.
 */
import {
    wrappedStatuetteFiles, wrappedStatuetteMetaValid, wrappedStatuetteSmall, wrappedStatuetteTrophy, type WrappedStatuetteMeta, type WrappedStatuetteSheet,
} from '@/utils/wrappedStatuette';

// Les mesures et l'aperçu sont en ligne (deux kilo-octets) ; les images restent
// des fichiers : ici, seulement leurs adresses. Une seule planche est chargée,
// celle du profil, quand sa page approche.
const METAS = import.meta.glob<WrappedStatuetteMeta>('../../assets/wrapped/statuette/*.json', { eager: true, import: 'default' });
const IMAGES = import.meta.glob<string>('../../assets/wrapped/statuette/*.webp', { eager: true, query: '?no-inline', import: 'default' });
const file = (name: string) => `../../assets/wrapped/statuette/${name}`;

export interface WrappedStatuetteAsset {
    meta: WrappedStatuetteMeta;
    /** Le trophée montré : le nom du profil, ou celui du trophée par défaut. */
    trophy: string;
    /** La planche qui convient à cet écran, et sa grille. */
    figure: string;
    sheet: WrappedStatuetteSheet;
    /** Le socle, sa plaque vide et le pied doré. */
    base: string;
    /** Où teinter le socle : sa laque, pas son or. Absent : le socle garde ses reflets neutres. */
    mask: string | null;
}

/**
 * La statuette du profil `persona`, à la taille de cet écran : la planche des
 * téléphones tant que la figure y reste nette, celle des grands écrans au-delà.
 * Un profil sans trophée à lui, ou dont la planche manque, reçoit la bobine.
 * `null` tant que rien n'est rendu, ou si le JSON ne tient pas le contrat : la
 * page remet alors le prix sans image.
 */
export function wrappedStatuetteAsset(width: number, height: number, pixelRatio: number, persona?: string | null): WrappedStatuetteAsset | null {
    const meta = METAS[file('statuette.json')];
    const base = IMAGES[file('base.webp')];
    if (!wrappedStatuetteMetaValid(meta) || !base) return null;
    const mask = IMAGES[file('base-mask.webp')] ?? null;
    for (const trophy of new Set([wrappedStatuetteTrophy(persona, meta), meta.default])) {
        const names = wrappedStatuetteFiles(trophy);
        const full = IMAGES[file(names.sheet)], small = IMAGES[file(names.small)];
        if (!full) continue;
        return small && wrappedStatuetteSmall(width, height, pixelRatio, meta)
            ? { meta, trophy, figure: small, sheet: meta.small, base, mask }
            : { meta, trophy, figure: full, sheet: meta.sheet, base, mask };
    }
    return null;
}

type Decoded = ImageBitmap | HTMLImageElement;
const DECODED = new Map<string, Promise<Decoded>>();

/**
 * La planche prête à être dessinée : chargée et décodée hors du fil principal,
 * une seule fois (la page est remontée à chaque arrivée). Sans cela, la
 * première image dessinée décoderait neuf millions de pixels d'un coup.
 * Le récit l'appelle une page avant celle du profil : la planche pèse près
 * d'un mégaoctet sur grand écran.
 */
export function wrappedStatuetteDecoded(src: string): Promise<Decoded> {
    let ready = DECODED.get(src);
    if (!ready) {
        ready = new Promise<HTMLImageElement>((resolve, reject) => {
            const image = new Image();
            image.decoding = 'async';
            image.onload = () => resolve(image);
            image.onerror = () => reject(new Error('statuette : planche illisible'));
            image.src = src;
        }).then(async image => {
            if (typeof createImageBitmap === 'function') {
                try {
                    return await createImageBitmap(image);
                } catch {
                    // Navigateur sans décodage à part : l'image elle-même fera l'affaire.
                }
            }
            if (typeof image.decode === 'function') await image.decode().catch(() => undefined);
            return image;
        });
        // Un échec ne reste pas en mémoire : la prochaine arrivée sur la page réessaie.
        ready.catch(() => DECODED.delete(src));
        DECODED.set(src, ready);
    }
    return ready;
}

// ─── La statuette en vraie 3D (three.js) ─────────────────────────────────────
// Un modèle par trophée (`brand/wrapped-statuette/live.py`) ; seul celui du membre se télécharge.
const LIVE_INFOS = import.meta.glob<import('./wrappedStatuetteLive').WrappedStatuetteLiveInfo>('../../assets/wrapped/statuette/live/*.json', { eager: true, import: 'default' });
const LIVE_MODELS = import.meta.glob<string>('../../assets/wrapped/statuette/live/*.glb', { eager: true, query: '?url', import: 'default' });

/** Le modèle 3D d'un trophée, s'il a été exporté. */
export function wrappedStatuetteLiveAsset(trophy: string) {
    const info = LIVE_INFOS[`../../assets/wrapped/statuette/live/${trophy}.json`];
    const url = LIVE_MODELS[`../../assets/wrapped/statuette/live/${trophy}.glb`];
    return info && url ? { info, url } : null;
}

let liveWanted: boolean | null = null;
/**
 * La statuette se montre en 3D, sauf si l'appareil ne s'y prête pas : pas de
 * WebGL 2, ou deux gigaoctets de mémoire au plus. `?statuette=images` force
 * les images (pour comparer). Décidé une fois par visite.
 */
export function wrappedStatuetteLiveWanted(): boolean {
    if (liveWanted !== null) return liveWanted;
    const query = new URLSearchParams(window.location.search).get('statuette');
    const memory = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
    let gl = false;
    if (query !== 'images' && !(memory !== undefined && memory <= 2)) {
        try {
            const context = document.createElement('canvas').getContext('webgl2');
            gl = Boolean(context);
            context?.getExtension('WEBGL_lose_context')?.loseContext();
        } catch {
            gl = false;
        }
    }
    liveWanted = query === '3d' || gl;
    return liveWanted;
}

const LIVE_DATA = new Map<string, Promise<ArrayBuffer>>();
/** Le fichier du modèle, téléchargé une seule fois (le récit le demande une page avant celle du profil). */
export function wrappedStatuetteLiveModel(url: string): Promise<ArrayBuffer> {
    let ready = LIVE_DATA.get(url);
    if (!ready) {
        ready = fetch(url).then(response => {
            if (!response.ok) throw new Error(`modèle 3D : ${response.status}`);
            return response.arrayBuffer();
        });
        ready.catch(() => LIVE_DATA.delete(url));
        LIVE_DATA.set(url, ready);
    }
    return ready;
}

/** Une page avant celle du profil : le modèle et le moteur 3D se chargent, si la statuette sera en 3D. */
export function wrappedStatuetteLiveWarm(trophy: string): void {
    const live = wrappedStatuetteLiveAsset(trophy);
    if (!live || !wrappedStatuetteLiveWanted()) return;
    void wrappedStatuetteLiveModel(live.url).catch(() => undefined);
    void import('./wrappedStatuetteLive').catch(() => undefined);
}

/** Libère les planches décodées et modèles 3D mis en cache (fermeture du récit ou après la page sur téléphone). */
export function clearWrappedStatuetteCache(): void {
    for (const pending of DECODED.values()) {
        void pending.then(decoded => {
            if ('close' in decoded && typeof decoded.close === 'function') decoded.close();
        }).catch(() => undefined);
    }
    DECODED.clear();
    LIVE_DATA.clear();
}
