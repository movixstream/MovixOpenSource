import type { QualitySort } from '../types/sourcePriority';

export interface QualityItem {
  url?: string | null;
  label?: string | null;
  quality?: string | null;
  language?: string | null;
  category?: string | null;
  isVostfr?: boolean;
}

/** Hauteurs lues dans le flux lui-même : elles priment sur le libellé du site. */
const measuredHeights = new Map<string, number>();

export const isHeightMeasured = (url: string): boolean => measuredHeights.has(url);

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
  if (!language) return 0;
  const rank = languages.indexOf(language);
  return rank === -1 ? languages.length : rank;
}

export const compareLanguages = (
  a: QualityItem, b: QualityItem, languages: readonly string[],
): number => languageRank(a, languages) - languageRank(b, languages);

/** Une hauteur inconnue passe après les connues, dans les deux sens. */
export function compareHeights(a: QualityItem, b: QualityItem, sort: QualitySort): number {
  const heightA = sourceHeight(a);
  const heightB = sourceHeight(b);
  if (!heightA || !heightB) return Number(!heightA) - Number(!heightB);
  return sort === 'lowest' ? heightA - heightB : heightB - heightA;
}
