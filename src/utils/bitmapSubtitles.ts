// Sous-titres en images (Blu-ray, DVD) publiés par Vodix.
//
// Vodix ne peut pas les donner en texte : chaque réplique est une image PNG de
// la taille de la vidéo, transparente autour du texte. Sa liste (sub-N.json)
// donne le début, la fin et l'adresse de l'image de chaque réplique.
//
// Le lecteur ne connaît que des pistes WebVTT : la liste devient donc un
// WebVTT dont le texte de chaque réplique est une marque suivie de l'adresse
// de l'image. Le rendu des sous-titres reconnaît la marque et pose l'image sur
// la vidéo au lieu d'écrire le texte. Le choix de la piste, le décalage et le
// reste du lecteur marchent ainsi sans rien savoir des images.

/** Marque d'une réplique en image dans le texte d'un cue. */
export const BITMAP_CUE_PREFIX = '[movix-image]';

const FRAME_NAME = /^sub-\d{1,3}-frame-\d+\.png$/;
const MAX_CUES = 20000;

// Image qui suit chaque image d'une piste, pour la charger d'avance : la
// première demande d'une image passe par le serveur Vodix, qui la lit au loin.
const nextFrames = new Map<string, string>();
const MAX_NEXT_FRAMES = 60000;

// Dossiers des listes lues. Un sous-titre en texte, trouvé en ligne, peut imiter
// la marque : sans ce contrôle, il ferait charger une image de son choix.
const knownFolders = new Set<string>();

function vttTime(seconds: number): string {
  const total = Math.max(0, Math.round(seconds * 1000));
  const pad = (value: number, size: number) => String(value).padStart(size, '0');
  return `${pad(Math.floor(total / 3600000), 2)}:${pad(Math.floor(total / 60000) % 60, 2)}:${pad(Math.floor(total / 1000) % 60, 2)}.${pad(total % 1000, 3)}`;
}

/**
 * Liste de répliques en images (JSON de Vodix) → WebVTT à marques.
 * `base` est l'adresse de la liste : seules les images rangées à côté d'elle
 * sont gardées. Rend null si la liste est illisible ou vide.
 */
export function bitmapCuesToWebVtt(json: string, base: string): string | null {
  let list: unknown;
  let origin: string;
  let folder: string;
  try {
    list = JSON.parse(json);
    const parsed = new URL(base);
    origin = parsed.origin;
    folder = parsed.pathname.slice(0, parsed.pathname.lastIndexOf('/') + 1);
  } catch {
    return null;
  }
  if (!Array.isArray(list)) return null;
  const blocks: string[] = [];
  let previous: string | null = null;
  for (const item of list.slice(0, MAX_CUES)) {
    if (!item || typeof item !== 'object') continue;
    const { start, end, url } = item as { start?: unknown; end?: unknown; url?: unknown };
    if (typeof start !== 'number' || typeof end !== 'number' || typeof url !== 'string') continue;
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start || !FRAME_NAME.test(url)) continue;
    const image = `${origin}${folder}${url}`;
    blocks.push(`${vttTime(start)} --> ${vttTime(end)}\n${BITMAP_CUE_PREFIX}${image}`);
    if (previous) {
      if (nextFrames.size >= MAX_NEXT_FRAMES) nextFrames.clear();
      nextFrames.set(previous, image);
    }
    previous = image;
  }
  if (blocks.length) knownFolders.add(`${origin}${folder}`);
  return blocks.length ? `WEBVTT\n\n${blocks.join('\n\n')}\n` : null;
}

/** Adresse de l'image d'une réplique, ou null pour une réplique en texte. */
export function bitmapCueUrl(text: string | undefined | null): string | null {
  if (!text || !text.startsWith(BITMAP_CUE_PREFIX)) return null;
  const url = text.slice(BITMAP_CUE_PREFIX.length).trim();
  if (!/^https:\/\/[^\s"'<>]+\/sub-\d{1,3}-frame-\d+\.png$/.test(url)) return null;
  return knownFolders.has(url.slice(0, url.lastIndexOf('/') + 1)) ? url : null;
}

/** Image de la réplique suivante de la même piste, à charger d'avance. */
export function nextBitmapFrame(url: string): string | null {
  return nextFrames.get(url) ?? null;
}
