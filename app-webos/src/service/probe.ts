import { HeaderMap, Probe, StreamKind, Variant } from '../shared/types';
import { readBody } from './http';
import { mediaRequest, newSession } from './media';
import { Cancel } from './util';

/** Qualité et codecs réels d'un flux avant de le lancer (port de `StreamProbe.kt`). */
const PAGE = 64 * 1024;
export const equivalentHeight = (w: number, h: number) => Math.max(h, Math.floor((w * 9) / 16));

export function hlsVariants(text: string): Variant[] {
  return text
    .split('\n')
    .filter((l) => l.startsWith('#EXT-X-STREAM-INF:'))
    .map((l) => {
      const r = /RESOLUTION=(\d+)x(\d+)/.exec(l);
      const c = /CODECS="([^"]*)"/.exec(l);
      return { height: r ? equivalentHeight(Number(r[1]), Number(r[2])) : null, codecs: c ? c[1].split(',').map((x) => x.trim()).filter(Boolean) : [] };
    });
}

type Read = (offset: number, length: number) => Promise<Buffer | null>;

/** Taille d'image et codecs d'un MP4, sans jamais lire ses données. */
export async function mp4Variant(read: Read): Promise<Variant | null> {
  let at = 0;
  for (let i = 0; i < 12; i++) {
    const head = await read(at, 16);
    if (!head || head.length < 8) return null;
    const type = head.toString('latin1', 4, 8);
    if (i === 0 && type !== 'ftyp') return null;
    let size = head.readUInt32BE(0);
    if (size === 1 && head.length >= 16) size = head.readUInt32BE(8) * 4294967296 + head.readUInt32BE(12);
    if (type === 'moov') {
      const moov = await read(at + 8, Math.min(size - 8, 4 * 1024 * 1024));
      return moov && moovVariant(moov);
    }
    if (size < 8) return null;
    at += size;
  }
  return null;
}

function moovVariant(b: Buffer): Variant | null {
  let height: number | null = null;
  const codecs: string[] = [];
  const walk = (from: number, to: number) => {
    while (from + 8 <= to) {
      const size = b.readUInt32BE(from);
      const type = b.toString('latin1', from + 4, from + 8);
      const end = Math.min(to, from + size);
      if (size < 8) return;
      if (['trak', 'mdia', 'minf', 'stbl'].indexOf(type) >= 0) walk(from + 8, end);
      else if (type === 'tkhd' && end - from >= 16) {
        const w = b.readUInt16BE(end - 8);
        const h = b.readUInt16BE(end - 4);
        if (w && h) height = Math.max(height || 0, equivalentHeight(w, h));
      } else if (type === 'stsd' && end - from >= 24) codecs.push(b.toString('latin1', from + 20, from + 24));
      from += size;
    }
  };
  walk(0, b.length);
  return height === null && !codecs.length ? null : { height, codecs };
}

export async function probe(url: string, headers: HeaderMap, kind: StreamKind, timeoutMs: number): Promise<Probe> {
  const session = newSession(url, headers);
  const until = Date.now() + timeoutMs;
  const fetchPart = async (offset: number, length: number, ranged: boolean): Promise<Buffer | null> => {
    const left = until - Date.now();
    if (left <= 0) return null;
    const cancel = new Cancel();
    try {
      const res = await mediaRequest(session, url, ranged ? { Range: `bytes=${offset}-${offset + length - 1}` } : {}, ranged, cancel, left);
      if (res.status < 200 || res.status >= 300 || (offset > 0 && res.status !== 206)) return null;
      return await readBody(res.body, length, Math.max(200, until - Date.now()), true);
    } catch (e) {
      return null;
    } finally {
      cancel.cancel();
    }
  };
  const head = await fetchPart(0, PAGE, kind === 'file');
  if (!head) return { state: 'unreachable' };
  const text = head.toString('utf8').replace(/^\uFEFF/, '').trimLeft();
  if (text.startsWith('#EXTM3U')) {
    const variants = hlsVariants(text);
    return variants.length ? { state: 'found', variants } : { state: 'unknown' };
  }
  if (text.startsWith('<')) return { state: 'unreachable' };
  if (head.toString('latin1', 4, 8) === 'ftyp') {
    const v = await mp4Variant(async (o, n) => (o + n <= head.length ? head.slice(o, o + n) : fetchPart(o, n, true)));
    return v ? { state: 'found', variants: [v] } : { state: 'unknown' };
  }
  return kind === 'file' ? { state: 'unknown' } : { state: 'unreachable' };
}
