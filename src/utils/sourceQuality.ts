import {
  isOverLimit, MAX_QUALITIES, playedHeight as playedHeightUnder, qualityKey, type MaxQuality, type QualitySort,
} from './qualityRule.ts';

export interface QualityItem {
  url?: string | null;
  label?: string | null;
  quality?: string | null;
  language?: string | null;
  category?: string | null;
  isVostfr?: boolean;
}

/** Propre à l'appareil : hors des préfixes que `syncStorage` envoie au compte. */
const MAX_QUALITY_KEY = 'movix_max_quality';

export function getMaxQuality(): MaxQuality {
  try {
    const stored = Number(localStorage.getItem(MAX_QUALITY_KEY));
    return MAX_QUALITIES.find((quality) => quality === stored) ?? 0;
  } catch {
    return 0;
  }
}

/** Hauteurs lues dans le flux lui-même : elles priment sur le libellé du site. */
const measuredHeights = new Map<string, number>();

export const isHeightMeasured = (url: string): boolean => measuredHeights.has(url);

export function setMaxQuality(quality: MaxQuality): void {
  if (quality) localStorage.setItem(MAX_QUALITY_KEY, String(quality));
  else localStorage.removeItem(MAX_QUALITY_KEY);
  // Un flux à plusieurs hauteurs est noté selon la limite.
  measuredHeights.clear();
}

/** Hauteur que le lecteur choisira dans un flux, sur cet appareil. */
export const playedHeight = (heights: number[]): number => playedHeightUnder(heights, getMaxQuality());

/** `0` = lien illisible ou muet : son libellé ne compte plus. */
export const rememberHeight = (url: string, height: number): void => {
  measuredHeights.set(url, height);
};

/** Hauteur annoncée par un texte (« 4K », « WEB-DL 1080p »), 0 si aucune. */
export function heightOf(quality: unknown): number {
  const text = String(quality ?? '').toLowerCase();
  if (/2160|4k|uhd/.test(text)) return 2160;
  const match = /(\d{3,4})p/.exec(text);
  return match ? Number(match[1]) : 0;
}

function sourceHeight(item: QualityItem): number {
  return measuredHeights.get(item.url ?? '')
    ?? (heightOf(item.quality) || heightOf(item.label));
}

const versionText = (item: QualityItem): string =>
  [item.language, item.category, item.label].filter(Boolean).join(' ').toLowerCase();

/** Version annoncée VOSTFR. MULTI n'en est pas une, même si son libellé cite les deux. */
export function isVostfrSource(item: QualityItem): boolean {
  const text = versionText(item);
  return !/multi/.test(text) && (!!item.isVostfr || /vostfr/.test(text));
}

/** Langue annoncée (`vf`, `vostfr`, `vo`…). `undefined` : MULTI ou inconnue. */
export function sourceLanguage(item: QualityItem): string | undefined {
  const text = versionText(item);
  if (/multi/.test(text)) return undefined;
  if (isVostfrSource(item)) return 'vostfr';
  if (/\b(vf[fqi]?|(true)?french|fran[cç]ais)\b/.test(text)) return 'vf';
  return /\b(vo|vj|va|vkr|vcn)\b/.exec(text)?.[1];
}

/** Rang de langue. MULTI : rang 0, rien ne dit que la langue voulue manque. */
function languageRank(item: QualityItem, languages: readonly string[]): number {
  if (/multi/.test(versionText(item))) return 0;
  const language = sourceLanguage(item);
  // Langue non annoncée : après les langues voulues, avant celles qui sont éteintes.
  if (!language) return languages.length;
  const rank = languages.indexOf(language);
  return rank === -1 ? languages.length + 1 : rank;
}

export const compareLanguages = (
  a: QualityItem, b: QualityItem, languages: readonly string[],
): number => languageRank(a, languages) - languageRank(b, languages);

/** Faut-il mesurer les sources avant d'en lancer une ? */
export const isQualityActive = (sort: QualitySort): boolean => sort !== 'manual' || getMaxQuality() !== 0;

export const isItemOverLimit = (item: QualityItem): boolean => isOverLimit(sourceHeight(item), getMaxQuality());

/**
 * En « Auto », seules reculent les sources sous 720p, au-dessus de la limite ou illisibles.
 * Le site n'y mesure rien : une hauteur non annoncée n'est pas un défaut, la source garde sa place.
 */
export function compareHeights(a: QualityItem, b: QualityItem, sort: QualitySort): number {
  const [[rankA, valueA], [rankB, valueB]] = [a, b].map((item) => {
    const dead = measuredHeights.get(item.url ?? '') === 0;
    if (sort === 'manual' && !dead && !sourceHeight(item)) return [0, 0];
    return qualityKey(sourceHeight(item), dead, sort, getMaxQuality());
  });
  return rankA - rankB || valueA - valueB;
}
