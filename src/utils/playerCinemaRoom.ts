/**
 * Mode « salle 3D » du lecteur : la vidéo passe sur l'écran d'une des salles
 * du Wrapped, en vraie 3D (modèles exportés de Blender, lumière cuite dans
 * une texture : `brand/wrapped-rooms/live.py`). On peut regarder autour de
 * soi et choisir où se mettre. La lumière est cuite en deux couches (la salle,
 * l'écran seul), mélangées en direct : la salle s'éteint pendant le film.
 *
 * Ce fichier ne contient que les mesures et les calculs, sans three.js : les
 * points de vue, la place de l'écran dans l'image, la règle qui dit où l'on
 * peut se mettre. La vidéo reste un élément du DOM (hls.js y reste attaché,
 * les vidéos protégées marchent) : on la pose sur l'écran par une
 * transformation CSS, et la salle est peinte par-dessus avec un trou à la
 * place de l'écran.
 */
import { WRAPPED_ROOM_BY_THEME, wrappedRoomMatrixCss, type WrappedRoomId, type WrappedRoomQuad } from './wrappedRoom.ts';

export type PlayerCinemaRoom = 'off' | WrappedRoomId;

/** Les salles dans l'ordre du menu : le ciné d'abord. */
export const PLAYER_CINEMA_ROOMS: readonly WrappedRoomId[] = [...new Set(Object.values(WRAPPED_ROOM_BY_THEME))];

export const PLAYER_CINEMA_ROOM_STORAGE_KEY = 'playerCinemaRoom';
export const PLAYER_CINEMA_SPOTS_STORAGE_KEY = 'playerCinemaSpots';

/** Valeur lue dans le stockage local ; tout ce qui n'est pas une salle connue vaut « off ». */
export function parsePlayerCinemaRoom(value: string | null | undefined): PlayerCinemaRoom {
    return value && (PLAYER_CINEMA_ROOMS as readonly string[]).includes(value) ? value as WrappedRoomId : 'off';
}

/** Point de la salle, en mètres. Repère glTF : Y vers le haut. */
export type CinemaVec3 = readonly [number, number, number];
/** Coins d'un cadre : haut gauche, haut droit, bas droit, bas gauche. */
export type CinemaCorners = readonly [CinemaVec3, CinemaVec3, CinemaVec3, CinemaVec3];

/** `<salle>.json`, écrit par `brand/wrapped-rooms/live.py`. */
export interface CinemaRoomMeta {
    room: WrappedRoomId;
    /** Place d'origine : l'œil de la caméra du rendu. */
    eye: CinemaVec3;
    /** `screen`, `poster2` … `poster5`, et parfois `plate2` … `plate5`. */
    frames: Record<string, CinemaCorners>;
    /** Rapport largeur / hauteur de chaque cadre. */
    aspect: Record<string, number>;
    /** Boîte de la salle (sans le décor lointain) : coin bas, coin haut. */
    bounds: readonly [CinemaVec3, CinemaVec3];
    /** Côté de chaque texture de lumière, en pixels : la salle, l'écran seul, le décor lointain. */
    atlas: { house: number; screen: number; far?: number };
    /** Plage de chaque texture : la lumière la plus forte qu'elle range. */
    span: { house: number; screen: number; far?: number };
    /**
     * Échelle des textures : lumière = plage × (2^(stops × (pixel − 1)) − 2^−stops), pixel de 0 à 1.
     * Absent dans les anciens fichiers : lumière = (pixel)³ × plage.
     */
    stops?: number;
    /** Exposition du rendu d'origine, en diaphragmes. */
    exposure: number;
    /** Couleur du ciel, en lumière linéaire : ce qu'on voit par les fenêtres là où il n'y a pas de décor. */
    world: CinemaVec3;
}

/**
 * Ce qu'il reste de la lumière de la salle pendant le film (1 = tout allumé).
 * Une salle de ciné s'éteint presque ; un salon en plein jour ne peut pas faire nuit.
 */
export const CINEMA_ROOM_DIM: Readonly<Record<WrappedRoomId, number>> = {
    cinema: 0.05, basement: 0.12, garage: 0.16, bedroom: 0.2, spaceship: 0.22, tokyo: 0.25, latenight: 0.35, livingroom: 0.45,
};

/** Point de vue : l'œil, le point regardé, l'angle vertical en degrés. */
export interface CinemaView { eye: CinemaVec3; target: CinemaVec3; fov: number }

const MIN_FOV = 34;
const MAX_FOV = 100;

const sub = (a: CinemaVec3, b: CinemaVec3): CinemaVec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: CinemaVec3, b: CinemaVec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: CinemaVec3, b: CinemaVec3): CinemaVec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const length = (a: CinemaVec3): number => Math.hypot(a[0], a[1], a[2]);
const unit = (a: CinemaVec3): CinemaVec3 => { const l = length(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

export const cinemaCenter = (corners: CinemaCorners): CinemaVec3 => [
    (corners[0][0] + corners[1][0] + corners[2][0] + corners[3][0]) / 4,
    (corners[0][1] + corners[1][1] + corners[2][1] + corners[3][1]) / 4,
    (corners[0][2] + corners[1][2] + corners[2][2] + corners[3][2]) / 4,
];

/** Direction vers laquelle un cadre est tourné (vers qui le regarde de face). */
export const cinemaNormal = (corners: CinemaCorners): CinemaVec3 => unit(cross(sub(corners[1], corners[0]), sub(corners[0], corners[3])));

/** Coordonnées d'un point dans le repère de l'œil : à droite, en haut, devant. Même repère que la caméra three.js. */
function inView(view: Pick<CinemaView, 'eye' | 'target'>, point: CinemaVec3): CinemaVec3 {
    const f = unit(sub(view.target, view.eye));
    // droite = devant × haut du monde ; haut = droite × devant
    const r = unit(cross(f, [0, 1, 0]));
    const u = cross(r, f);
    const d = sub(point, view.eye);
    return [dot(d, r), dot(d, u), dot(d, f)];
}

/** Angle vertical qui fait tenir tous les points dans l'image, avec `margin` de marge autour. */
export function cinemaFitFov(view: Pick<CinemaView, 'eye' | 'target'>, points: readonly CinemaVec3[], aspect: number, margin: number): number {
    let need = 0;
    for (const point of points) {
        const [x, y, z] = inView(view, point);
        if (z <= 0.01) return MAX_FOV;
        need = Math.max(need, Math.abs(y) / z, Math.abs(x) / z / aspect);
    }
    const fov = 2 * Math.atan(need * margin) * 180 / Math.PI;
    return Math.min(MAX_FOV, Math.max(MIN_FOV, fov));
}

/** Part de salle laissée autour de l'écran quand on regarde le film. */
const WATCH_MARGIN = 1.3;

/** Ce qu'on voit depuis cet endroit en regardant le film : le centre de l'écran, qui tient en entier dans l'image. */
export function cinemaWatchView(meta: CinemaRoomMeta, eye: CinemaVec3, aspect: number): CinemaView {
    const base = { eye, target: cinemaCenter(meta.frames.screen) };
    return { ...base, fov: cinemaFitFov(base, meta.frames.screen, aspect, WATCH_MARGIN) };
}

/** Angle vertical quand on regarde autour de soi. */
export const CINEMA_LOOK_FOV = 68;
const MAX_PITCH = 1.25;

/** Regard libre : `yaw` tourne autour de la verticale (0 = vers −Z, positif vers la droite), `pitch` lève les yeux. Radians. */
export function cinemaLookView(eye: CinemaVec3, yaw: number, pitch: number, fov = CINEMA_LOOK_FOV): CinemaView {
    const p = Math.min(MAX_PITCH, Math.max(-MAX_PITCH, pitch));
    return { eye, target: [eye[0] + Math.sin(yaw) * Math.cos(p), eye[1] + Math.sin(p), eye[2] - Math.cos(yaw) * Math.cos(p)], fov };
}

/** Les angles du regard qui va de l'œil au point : l'inverse de `cinemaLookView`. */
export function cinemaLookAngles(eye: CinemaVec3, target: CinemaVec3): { yaw: number; pitch: number } {
    const d = unit(sub(target, eye));
    return { yaw: Math.atan2(d[0], -d[2]), pitch: Math.asin(Math.min(1, Math.max(-1, d[1]))) };
}

/** Point de vue entre deux autres. */
export function mixCinemaView(from: CinemaView, to: CinemaView, progress: number): CinemaView {
    const t = Math.min(1, Math.max(0, progress));
    const mix = (a: number, b: number) => a + (b - a) * t;
    // On mélange les directions du regard, pas les points regardés : ils sont à des distances très différentes.
    const a = unit(sub(from.target, from.eye)), b = unit(sub(to.target, to.eye));
    const direction = unit([mix(a[0], b[0]), mix(a[1], b[1]), mix(a[2], b[2])]);
    const eye: CinemaVec3 = [mix(from.eye[0], to.eye[0]), mix(from.eye[1], to.eye[1]), mix(from.eye[2], to.eye[2])];
    return { eye, target: [eye[0] + direction[0], eye[1] + direction[1], eye[2] + direction[2]], fov: mix(from.fov, to.fov) };
}

/** Place d'un point de la salle dans une image de `width` × `height` px ; `null` s'il est derrière l'œil. */
export function projectCinemaPoint(view: CinemaView, width: number, height: number, point: CinemaVec3): [number, number] | null {
    const [x, y, z] = inView(view, point);
    if (z <= 0.05) return null;
    const tan = Math.tan(view.fov * Math.PI / 360);
    return [(x / (z * tan * (width / height)) + 1) / 2 * width, (1 - y / (z * tan)) / 2 * height];
}

/** Les quatre coins d'un cadre dans l'image ; `null` dès qu'un coin passe derrière l'œil. */
export function cinemaQuad(view: CinemaView, width: number, height: number, corners: CinemaCorners): WrappedRoomQuad | null {
    if (width <= 0 || height <= 0) return null;
    const points = corners.map(corner => projectCinemaPoint(view, width, height, corner));
    if (points.some(point => !point)) return null;
    return points as unknown as WrappedRoomQuad;
}

/** Hauteur de la vidéo avant sa pose ; sa largeur suit le format de l'écran de la salle. */
export const CINEMA_VIDEO_HEIGHT = 1080;
export const cinemaVideoWidth = (meta: CinemaRoomMeta): number => Math.round(CINEMA_VIDEO_HEIGHT * meta.aspect.screen);

/** Quand l'écran n'est pas devant soi : la vidéo est réduite à rien (la salle la cache de toute façon). */
export const CINEMA_VIDEO_HIDDEN = 'scale(0)';

/** Transformation CSS (origine en haut à gauche) qui pose la vidéo sur l'écran vu de ce point de vue. */
export function cinemaVideoTransform(meta: CinemaRoomMeta, view: CinemaView, width: number, height: number): string {
    const quad = cinemaQuad(view, width, height, meta.frames.screen);
    return quad ? wrappedRoomMatrixCss(cinemaVideoWidth(meta), CINEMA_VIDEO_HEIGHT, quad) : CINEMA_VIDEO_HIDDEN;
}

/**
 * Le spectateur mesure 1,83 m. Assis, ses yeux sont à 44 % de sa taille au-dessus de l'assise ;
 * debout, 12 cm sous le sommet du crâne.
 */
export const CINEMA_VIEWER_HEIGHT = 1.83;
const SIT_EYE = Math.round(CINEMA_VIEWER_HEIGHT * 0.44 * 100) / 100;
const STAND_EYE = CINEMA_VIEWER_HEIGHT - 0.12;
/** On ne se colle pas à l'écran. */
const MIN_SCREEN_DISTANCE = 1.4;

/**
 * L'œil de quelqu'un qui se met à cet endroit ; `null` si l'on ne peut pas s'y mettre.
 * `point` est l'endroit visé sur une surface, `normal` vers où cette surface est tournée.
 * Il faut une surface à peu près horizontale, dans la salle, devant l'écran. Que rien ne
 * cache l'écran depuis là se vérifie à part, contre le modèle.
 */
export function cinemaSpotEye(meta: CinemaRoomMeta, point: CinemaVec3, normal: CinemaVec3): CinemaVec3 | null {
    if (normal[1] < 0.7) return null;
    const [low, high] = meta.bounds;
    if (point[0] < low[0] || point[0] > high[0] || point[2] < low[2] || point[2] > high[2] || point[1] > high[1]) return null;
    // Par terre, on est debout ; sur un siège, un lit, une caisse, on est assis.
    const onFloor = point[1] - low[1] < 0.25;
    const eye: CinemaVec3 = [point[0], point[1] + (onFloor ? STAND_EYE : SIT_EYE), point[2]];
    if (eye[1] > high[1] - 0.15) return null;
    const screen = meta.frames.screen;
    const away = sub(eye, cinemaCenter(screen));
    if (dot(away, cinemaNormal(screen)) < MIN_SCREEN_DISTANCE * 0.6 || length(away) < MIN_SCREEN_DISTANCE) return null;
    return eye;
}

const isVec3 = (value: unknown): value is CinemaVec3 =>
    Array.isArray(value) && value.length === 3 && value.every(item => typeof item === 'number' && Number.isFinite(item));

/** Places choisies, par salle, lues dans le stockage local. */
export function parseCinemaSpots(value: string | null | undefined): Partial<Record<WrappedRoomId, CinemaVec3>> {
    if (!value) return {};
    try {
        const parsed: unknown = JSON.parse(value);
        if (!parsed || typeof parsed !== 'object') return {};
        const spots: Partial<Record<WrappedRoomId, CinemaVec3>> = {};
        for (const room of PLAYER_CINEMA_ROOMS) {
            const spot = (parsed as Record<string, unknown>)[room];
            if (isVec3(spot)) spots[room] = [spot[0], spot[1], spot[2]];
        }
        return spots;
    } catch {
        return {};
    }
}

/** Une place retenue ne vaut que si elle est encore dans la salle (le modèle peut changer). */
export function cinemaStoredEye(meta: CinemaRoomMeta, spot: CinemaVec3 | undefined): CinemaVec3 {
    if (!spot) return meta.eye;
    const [low, high] = meta.bounds;
    const inside = spot.every((value, axis) => value >= low[axis] && value <= high[axis]);
    return inside ? spot : meta.eye;
}
