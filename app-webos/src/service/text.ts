import * as zlib from 'zlib';

// Caractères 0x80 à 0x9F de Windows-1252, absents de latin1.
const CP1252 = '\u20ac\x81\u201a\u0192\u201e\u2026\u2020\u2021\u02c6\u2030\u0160\u2039\u0152\x8d\u017d\x8f\x90\u2018\u2019\u201c\u201d\u2022\u2013\u2014\u02dc\u2122\u0161\u203a\u0153\x9d\u017e\u0178';

/** Texte d'un fichier de sous-titres : gzip, UTF-16, UTF-8 ou Windows-1252 (vieux SRT français). */
export function decodeSubtitles(raw: Buffer): string {
  let b = raw;
  if (b.length > 2 && b[0] === 0x1f && b[1] === 0x8b) {
    try {
      b = zlib.gunzipSync(b);
    } catch (e) {
      // Pas un vrai gzip : lu tel quel.
    }
  }
  if (b.length > 1 && b[0] === 0xff && b[1] === 0xfe) return b.toString('utf16le').replace(/^\uFEFF/, '');
  if (b.length > 1 && b[0] === 0xfe && b[1] === 0xff) return Buffer.from(b.slice(0, b.length & ~1)).swap16().toString('utf16le').replace(/^\uFEFF/, '');
  const utf8 = b.toString('utf8');
  if (Buffer.from(utf8, 'utf8').equals(b)) return utf8.replace(/^\uFEFF/, '');
  return b.toString('latin1').replace(/[\x80-\x9f]/g, (c) => CP1252.charAt(c.charCodeAt(0) - 0x80));
}
