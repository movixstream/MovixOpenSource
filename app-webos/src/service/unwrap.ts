import { Transform } from 'stream';

/**
 * Déballage des segments vidéo déguisés (ports de `PngWrappedMpegTs.kt` et
 * `VodixBlocksDataSource.kt`).
 */
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const MAX_ENVELOPE = 4096;
const TS_PACKET = 188;
const TS_CHECKED = 3;
export const PNG_PROBE = MAX_ENVELOPE + TS_PACKET * TS_CHECKED;

export const BLOCK = 188;
export const CHUNK = 188 * 347;

export function startsLikePng(b: Buffer): boolean {
  return b.length >= 8 && b.slice(0, 8).equals(PNG);
}

/** Position du premier paquet TS après une petite image PNG, `null` si ce n'est pas une telle enveloppe. */
export function pngPayloadOffset(b: Buffer): number | null {
  if (!startsLikePng(b)) return null;
  let at = 8;
  let first = true;
  while (at + 12 <= b.length && at + 12 <= MAX_ENVELOPE) {
    const length = b.readUInt32BE(at);
    const end = at + 12 + length;
    if (end > b.length || end > MAX_ENVELOPE) return null;
    const type = b.toString('latin1', at + 4, at + 8);
    if (first && (type !== 'IHDR' || length !== 13)) return null;
    first = false;
    if (type === 'IEND') {
      if (length !== 0 || b.length - end < TS_PACKET * TS_CHECKED) return null;
      for (let i = 0; i < TS_CHECKED; i++) if (b[end + i * TS_PACKET] !== 0x47) return null;
      return end;
    }
    at = end;
  }
  return null;
}

/** Vrai si une plage Vodix de [range] octets porte un bloc de marqueur après sa première tranche. */
export function hasVodixBlocks(b: Buffer, range: number): boolean {
  if (b.length < CHUNK + BLOCK || b[CHUNK] !== 0xff || b[CHUNK + 1] !== 0xfe) return false;
  const chunk = b.readUInt16BE(CHUNK + 2) - (BLOCK - 2);
  if (chunk < 1 || chunk !== Math.min(CHUNK, range - CHUNK - BLOCK)) return false;
  for (let i = CHUNK + 4; i < CHUNK + BLOCK; i++) if (b[i] !== 0) return false;
  return true;
}

/** Attend [need] octets, laisse [decide] choisir le traitement, puis laisse couler la suite. */
class Probe extends Transform {
  private head: Buffer[] = [];
  private size = 0;
  private next: ((b: Buffer) => void) | null = null;

  constructor(private readonly need: (b: Buffer) => number, private readonly decide: (b: Buffer, push: (b: Buffer) => void) => (b: Buffer) => void) {
    super();
  }

  private start(b: Buffer): void {
    const push = (x: Buffer) => {
      if (x.length) this.push(x);
    };
    this.next = this.decide(b, push);
    this.next(b);
    this.head = [];
  }

  _transform(chunk: Buffer, _enc: string, done: (e?: Error) => void): void {
    if (this.next) this.next(chunk);
    else {
      this.head.push(chunk);
      this.size += chunk.length;
      const b = this.head.length === 1 ? chunk : Buffer.concat(this.head);
      this.head = [b];
      if (this.size >= this.need(b)) this.start(b);
    }
    done();
  }

  _flush(done: (e?: Error) => void): void {
    if (!this.next && this.size) this.start(Buffer.concat(this.head));
    done();
  }
}

/** Retire l'image PNG placée devant un segment MPEG-TS ; tout autre contenu passe tel quel. */
export function pngUnwrapper(): Transform {
  return new Probe(
    (b) => (b.length < 8 || startsLikePng(b) ? PNG_PROBE : 8),
    (head, push) => {
      let skip = pngPayloadOffset(head) || 0;
      return (b) => {
        const cut = Math.min(skip, b.length);
        skip -= cut;
        push(b.slice(cut));
      };
    },
  );
}

/** Saute les blocs de marqueur d'une plage Vodix de [range] octets ; les plages sans bloc passent telles quelles. */
export function vodixUnwrapper(range: number): Transform {
  return new Probe(
    () => CHUNK + BLOCK,
    (head, push) => {
      if (!hasVodixBlocks(head, range)) return push;
      let data = CHUNK;
      let skip = 0;
      return (b) => {
        let at = 0;
        while (at < b.length) {
          if (skip) {
            const n = Math.min(skip, b.length - at);
            skip -= n;
            at += n;
            if (!skip) data = CHUNK;
            continue;
          }
          const n = Math.min(data, b.length - at);
          push(b.slice(at, at + n));
          data -= n;
          at += n;
          if (!data) skip = BLOCK;
        }
      };
    },
  );
}
