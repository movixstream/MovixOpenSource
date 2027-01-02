import {
  isOverLimit, MAX_QUALITIES, playedHeight as playedHeightUnder, qualityKey, type MaxQuality, type QualitySort,
} from './qualityRule';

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

/** Rang de langue. MULTI ou langue inconnue : rien ne dit qu'elle ne convient pas, rang 0. */
function languageRank(item: QualityItem, languages: readonly string[]): number {
  const text = [item.language, item.category, item.label].filter(Boolean).join(' ').toLowerCase();
  if (/multi/.test(text)) return 0;
  let language: string | undefined;
  if (item.isVostfr || /vostfr/.test(text)) language = 'vostfr';
  else if (/\b(vf[fqi]?|(true)?french|fran[cç]ais)\b/.test(text)) language = 'vf';
  else language = /\b(vo|vj|va|vkr|vcn)\b/.exec(text)?.[1];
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

/** En « Auto », seuls reculent les sources au-dessus de la limite et les liens illisibles. */
export function compareHeights(a: QualityItem, b: QualityItem, sort: QualitySort): number {
  if (!isQualityActive(sort)) return 0;
  const [[rankA, valueA], [rankB, valueB]] = [a, b].map((item) => (
    qualityKey(sourceHeight(item), measuredHeights.get(item.url ?? '') === 0, sort, getMaxQuality())
  ));
  return rankA - rankB || valueA - valueB;
}
