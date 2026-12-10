import type { FragmentLoaderConstructor, HlsConfig, LoaderCallbacks, LoaderConfiguration, LoaderContext } from 'hls.js';

// Retard de départ des pistes HLS en fMP4, ignoré par Chromium.
//
// Une piste qui commence après l'image (doublage français décalé de 2 s dans
// le fichier d'origine, cas de Game of Thrones sur Vodix) porte dans son
// segment d'initialisation une edit list à deux entrées : un vide
// (`media_time` = -1) puis le reste de la piste. Le lecteur MSE de Chromium
// (Chrome, navigateur Tesla…) ne lit que la première entrée et ignore un vide :
// le son passe alors 2 s en avance. Même correctif que l'app TV
// (EditListHlsExtractorFactory) : le décalage est lu dans le segment
// d'initialisation, ajouté à l'heure de début (`tfdt`) de chaque fragment de
// la piste, et l'edit list est neutralisée (`edts` → `free`) pour que les
// navigateurs qui l'appliquent ne décalent pas une seconde fois.

/** Au-delà, l'en-tête est jugé faux : rien n'est décalé. */
const MAX_OFFSET_SECONDS = 10;

interface Box { type: string; start: number; body: number; end: number }

export interface EditListShift {
  /** Décalage à ajouter aux heures de la piste, en unités de son `mdhd`. */
  ticks: number;
  timescale: number;
  /** Position de la boîte `edts` à neutraliser. */
  edtsAt: number;
}

const u32 = (b: Uint8Array, at: number) => ((b[at]! << 24) | (b[at + 1]! << 16) | (b[at + 2]! << 8) | b[at + 3]!) >>> 0;
const u64 = (b: Uint8Array, at: number) => u32(b, at) * 2 ** 32 + u32(b, at + 4);
const i32 = (b: Uint8Array, at: number) => u32(b, at) | 0;

function children(b: Uint8Array, from: number, to: number): Box[] {
  const out: Box[] = [];
  let off = from;
  while (off + 8 <= to) {
    let size = u32(b, off);
    let header = 8;
    if (size === 1) {
      if (off + 16 > to) break;
      size = u64(b, off + 8);
      header = 16;
    } else if (size === 0) {
      size = to - off;
    }
    if (size < header || off + size > to) break;
    out.push({ type: String.fromCharCode(b[off + 4]!, b[off + 5]!, b[off + 6]!, b[off + 7]!), start: off, body: off + header, end: off + size });
    off += size;
  }
  return out;
}

const child = (b: Uint8Array, box: Box | undefined, type: string) =>
  box ? children(b, box.body, box.end).find((c) => c.type === type) : undefined;

/** `timescale` d'un `mvhd` ou d'un `mdhd` (après version, drapeaux et dates). */
function timescale(b: Uint8Array, box: Box | undefined): number {
  if (!box) return 0;
  const at = box.body + 4 + (b[box.body] === 1 ? 16 : 8);
  return at + 4 <= box.end ? u32(b, at) : 0;
}

/**
 * Décalage d'un segment d'initialisation fMP4 : durée du vide de tête (unité
 * du `mvhd`) moins le début du média (`media_time` de l'entrée suivante, unité
 * du `mdhd`). `null` si l'edit list n'a pas cette forme, si le décalage est
 * nul, si le fichier a plusieurs pistes ou ne commence pas par un `moov`.
 */
export function editListShift(init: Uint8Array): EditListShift | null {
  const moov = children(init, 0, init.length).find((box) => box.type === 'moov');
  if (!moov) return null;
  const inMoov = children(init, moov.body, moov.end);
  const movieTimescale = timescale(init, inMoov.find((box) => box.type === 'mvhd'));
  const traks = inMoov.filter((box) => box.type === 'trak');
  if (traks.length !== 1) return null;
  const edts = child(init, traks[0], 'edts');
  const elst = child(init, edts, 'elst');
  const mediaTimescale = timescale(init, child(init, child(init, traks[0], 'mdia'), 'mdhd'));
  if (!edts || !elst || movieTimescale <= 0 || mediaTimescale <= 0) return null;

  const version = init[elst.body];
  const entrySize = version === 1 ? 20 : 12;
  if (u32(init, elst.body + 4) !== 2 || elst.body + 8 + 2 * entrySize > elst.end) return null;
  const entry = (i: number): [number, number] => {
    const p = elst.body + 8 + i * entrySize;
    if (version === 1) {
      const high = i32(init, p + 8);
      return [u64(init, p), high === -1 && u32(init, p + 12) === 0xffffffff ? -1 : high * 2 ** 32 + u32(init, p + 12)];
    }
    return [u32(init, p), i32(init, p + 4)];
  };
  const [emptyDuration, emptyMediaTime] = entry(0);
  const [, mediaTime] = entry(1);
  if (emptyMediaTime !== -1 || mediaTime < 0) return null;

  const offsetSeconds = emptyDuration / movieTimescale - mediaTime / mediaTimescale;
  const ticks = Math.round(offsetSeconds * mediaTimescale);
  if (ticks === 0 || Math.abs(offsetSeconds) > MAX_OFFSET_SECONDS) return null;
  return { ticks, timescale: mediaTimescale, edtsAt: edts.start };
}

/** Retire l'edit list du segment d'initialisation (la boîte devient `free`). */
export function neutralizeEditList(init: Uint8Array, shift: EditListShift): void {
  init.set([0x66, 0x72, 0x65, 0x65], shift.edtsAt + 4);
}

/**
 * Ajoute `ticks` à l'heure de début (`tfdt`) de chaque fragment d'un segment.
 * Rend `false` (segment intact) si un `tfdt` manque ou sortirait de sa plage.
 */
export function shiftFragmentTimes(segment: Uint8Array, ticks: number): boolean {
  const tfdts = children(segment, 0, segment.length)
    .filter((box) => box.type === 'moof')
    .flatMap((moof) => children(segment, moof.body, moof.end).filter((box) => box.type === 'traf'))
    .map((traf) => child(segment, traf, 'tfdt'));
  if (tfdts.length === 0) return false;
  const updates: Array<() => void> = [];
  for (const tfdt of tfdts) {
    if (!tfdt) return false;
    const at = tfdt.body + 4;
    const view = new DataView(segment.buffer, segment.byteOffset, segment.byteLength);
    if (segment[tfdt.body] === 1) {
      if (at + 8 > tfdt.end) return false;
      const next = u64(segment, at) + ticks;
      if (next < 0 || !Number.isSafeInteger(next)) return false;
      updates.push(() => view.setBigUint64(at, BigInt(next)));
    } else {
      if (at + 4 > tfdt.end) return false;
      const next = u32(segment, at) + ticks;
      if (next < 0 || next > 0xffffffff) return false;
      updates.push(() => view.setUint32(at, next));
    }
  }
  updates.forEach((update) => update());
  return true;
}

interface FragmentLike { sn?: number | string; url?: string; encrypted?: boolean; initSegment?: { url?: string } | null }

/**
 * Chargeur de fragments hls.js qui applique le retard de départ des pistes
 * fMP4 (voir en tête de fichier). Une classe par lecteur : les décalages lus
 * dans les segments d'initialisation sont gardés par adresse.
 */
export function createEditListFragmentLoader(BaseLoader: HlsConfig['loader']): FragmentLoaderConstructor {
  const shifts = new Map<string, number>();
  const Loader = class extends BaseLoader {
    load(context: LoaderContext, config: LoaderConfiguration, callbacks: LoaderCallbacks<LoaderContext>): void {
      const frag = (context as LoaderContext & { frag?: FragmentLike }).frag;
      if (!frag || frag.encrypted) {
        super.load(context, config, callbacks);
        return;
      }
      super.load(context, config, {
        ...callbacks,
        onSuccess(response, stats, loadedContext, networkDetails) {
          try {
            if (response.data instanceof ArrayBuffer) {
              const bytes = new Uint8Array(response.data);
              if (frag.sn === 'initSegment') {
                const shift = editListShift(bytes);
                if (frag.url && shift) {
                  shifts.set(frag.url, shift.ticks);
                  neutralizeEditList(bytes, shift);
                } else if (frag.url) {
                  shifts.delete(frag.url);
                }
              } else {
                const ticks = frag.initSegment?.url ? shifts.get(frag.initSegment.url) : undefined;
                if (ticks) shiftFragmentTimes(bytes, ticks);
              }
            }
          } catch {
            /* segment transmis tel quel */
          }
          callbacks.onSuccess(response, stats, loadedContext, networkDetails);
        },
      });
    }
  };
  return Loader as unknown as FragmentLoaderConstructor;
}
