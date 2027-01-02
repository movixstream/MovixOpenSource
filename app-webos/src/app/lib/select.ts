import { Lang, Probe, Source, Variant } from '../../shared/types';
import { isOverLimit, MaxQuality, playedHeight, qualityKey, QualitySort } from '../../../../src/utils/qualityRule';

/** Ordre des sources (port de `SourceSelector.kt`). */
const LANGS: { [prefer: string]: Lang[] } = { VF: ['VF', 'VOSTFR', 'UNKNOWN', 'VO'], VOSTFR: ['VOSTFR', 'VO', 'UNKNOWN', 'VF'], VO: ['VO', 'VOSTFR', 'UNKNOWN', 'VF'] };
const PROVIDERS = ['VODIX', 'FSTREAM', 'SWIFTFLUX', 'VOLTAFLUX', 'WIFLIX', 'VIPER', 'J1F', 'OMEGA', 'LINKS', 'SWIFTFLOW', 'VOX', 'ANIME', 'PURSTREAM', 'KISSKH', 'COFLIX'];
const HOSTS = ['voe', 'vidmoly', 'vidzy', 'uqload', 'sibnet', 'veev', 'doodstream', 'lulustream', 'vidara', 'seekstreaming', 'smoothpre', 'minochinos', 'darkibox', 'supervideo', 'dropload', 'oneupload', 'fsvid'];

const at = (list: string[], v: any) => {
  const i = list.indexOf(v);
  return i < 0 ? list.length : i;
};
export const isPlayable = (s: Source) => !!s.streamUrl || !!s.onDemand;
function category(s: Source): number {
  if (s.provider === 'PURSTREAM') return 2;
  if (s.provider === 'KISSKH') return 4;
  if (s.provider === 'LINKS' && !s.embedUrl) return 3;
  return s.provider !== 'VOLTAFLUX' && s.kind === 'hls' ? 0 : 1;
}
/** Tri stable par une suite de critères. */
function sortBy<T>(list: T[], keys: (x: T) => number[]): T[] {
  return list
    .map((x, i) => ({ x, k: keys(x).concat(i) }))
    .sort((a, b) => {
      for (let i = 0; i < a.k.length; i++) if (a.k[i] !== b.k[i]) return a.k[i] - b.k[i];
      return 0;
    })
    .map((e) => e.x);
}
const base = (prefer: Lang) => (s: Source) => [at(LANGS[prefer], s.language), s.langTag ? 1 : 0, category(s), at(PROVIDERS, s.provider), at(HOSTS, s.host)];

export function playable(all: Source[], prefer: Lang): Source[] {
  const seen = new Set<string>();
  return sortBy(all.filter(isPlayable), base(prefer)).filter((s) => {
    const key = s.streamUrl || s.id;
    if (seen.has(key) || (s.embedUrl && seen.has(s.embedUrl))) return false;
    seen.add(key);
    if (s.embedUrl) seen.add(s.embedUrl);
    return true;
  });
}
/** Lecteurs à extraire sur la télé, sans ceux que le serveur a déjà résolus. */
export function toExtract(all: Source[], prefer: Lang): Source[] {
  const seen = new Set(all.filter(isPlayable).map((s) => s.embedUrl));
  return sortBy(all.filter((s) => !isPlayable(s) && s.embedUrl), base(prefer)).filter((s) => !seen.has(s.embedUrl) && seen.add(s.embedUrl));
}
const startable = (s: Source, tv: boolean) => s.provider !== 'COFLIX' && (tv || s.provider !== 'KISSKH');
export const pick = (list: Source[], tv: boolean): Source | undefined => list.filter((s) => startable(s, tv))[0] || list[0];

/**
 * Langue à extraire sur la télé avant de lancer la source du serveur : la préférée s'il ne l'a pas,
 * sinon la même si son image est trop grande. `null` : lancer le serveur. [device] : langues à extraire.
 */
export function extractFirst(first: Lang, over: boolean, prefer: Lang, device: Lang[]): Lang | null {
  if (first !== prefer && device.indexOf(prefer) >= 0) return prefer;
  return over && device.indexOf(first) >= 0 ? first : null;
}

/** Classe de qualité la plus proche : 972 → 1080p, 2160 → 4K. */
export function quality(h: number): string {
  const c = [2160, 1440, 1080, 720, 576, 480, 360, 240].reduce((a, b) => (Math.abs(b - h) < Math.abs(a - h) ? b : a));
  return c === 2160 ? '4K' : `${c}p`;
}
/** Nom courant d'un codec, pour les messages. */
export function codecName(codec: string): string {
  const names: Array<[RegExp, string]> = [[/^(hvc|hev)/, 'HEVC'], [/^avc/, 'H.264'], [/^(dvh|dva)/, 'Dolby Vision'], [/^av01/, 'AV1'], [/^vp0?9/, 'VP9'], [/^ac-3/, 'Dolby Digital'], [/^ec-3/, 'Dolby Digital Plus'], [/^dts/i, 'DTS'], [/^mp4a/, 'AAC']];
  const hit = names.filter(([re]) => re.test(codec))[0];
  return hit ? hit[1] : codec;
}
export const isAudio = (codec: string) => /^(mp4a|ac-3|ec-3|ac-4|dts|opus|flac)/i.test(codec);

export function declaredHeight(s: Source): number | null {
  const text = `${s.quality || ''} ${s.label}`;
  const m = /(?:^|\D)(2160|1440|1080|720|576|480|360|240)p/i.exec(text);
  if (m) return Number(m[1]);
  return /\b(4k|uhd)\b/i.test(text) ? 2160 : /\bfhd\b/i.test(text) ? 1080 : null;
}

const SAMPLE: { [fourcc: string]: string } = { avc1: 'avc1.640028', avc3: 'avc3.640028', hvc1: 'hvc1.1.6.L120.90', hev1: 'hev1.1.6.L120.90', mp4a: 'mp4a.40.2', av01: 'av01.0.08M.08', vp09: 'vp09.00.40.08' };
/** Vrai si la télé sait décoder ce codec. */
export function supports(codec: string): boolean {
  if (!(window as any).MediaSource) return true;
  return MediaSource.isTypeSupported(`${isAudio(codec) ? 'audio' : 'video'}/mp4; codecs="${SAMPLE[codec] || codec}"`);
}
export interface Rating {
  height: number | null;
  missing: string[];
  /** Le lien n'a pas répondu. */
  dead?: boolean;
}
const heightOf = (s: Source, ratings: { [id: string]: Rating }) => (ratings[s.id] && ratings[s.id].height) || declaredHeight(s);
/** Une hauteur inconnue ne dépasse pas la limite. */
export const overLimit = (s: Source, ratings: { [id: string]: Rating }, limit: MaxQuality): boolean => isOverLimit(heightOf(s, ratings), limit);
export function rate(p: Probe | undefined, ok: (codec: string) => boolean = supports, limit: MaxQuality = 0): Rating | null {
  if (!p || p.state !== 'found' || !p.variants.length) return null;
  const missing = (v: Variant) => v.codecs.filter((c) => !ok(c));
  const good = p.variants.filter((v) => !missing(v).length);
  const list = good.length ? good : p.variants;
  const heights = list.map((v) => v.height || 0).filter(Boolean);
  const height = heights.length ? playedHeight(heights, good.length ? limit : 0) : null;
  return { height, missing: good.length ? [] : missing(p.variants[0]) };
}
/**
 * Même langue : 720p et plus d'abord, qualité inconnue, basse qualité, puis ce que la télé ne sait pas lire.
 * `best` ou `lowest` rangent toutes les hauteurs connues ; au-dessus de [limit], la plus basse d'abord, après les autres.
 */
export function byQuality(list: Source[], ratings: { [id: string]: Rating }, prefer: Lang, quality: QualitySort = 'manual', limit: MaxQuality = 0): Source[] {
  return sortBy(list, (s) => {
    const r = ratings[s.id];
    const h = heightOf(s, ratings);
    const [rank, value] = qualityKey(h, !!r && (!!r.dead || r.missing.length > 0), quality, limit);
    // « Auto » des télés : 720p et plus à égalité, avant les inconnues, avant les plus basses.
    if (quality === 'manual' && rank === 1 && h !== null) return [at(LANGS[prefer], s.language), h >= 720 ? 0 : 1.5, h >= 720 ? 0 : -h];
    return [at(LANGS[prefer], s.language), rank, value];
  });
}
export function toProbe(list: Source[], tv: boolean): Source[] {
  const first = pick(list, tv);
  return first ? list.filter((s) => s.language === first.language && startable(s, tv) && s.streamUrl).slice(0, 12) : [];
}
