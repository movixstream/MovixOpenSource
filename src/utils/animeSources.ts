import type { QualitySort } from './qualityRule';
import { compareHeights } from './sourceQuality.ts';

/** Ce que l'ordre de lecture regarde dans une source d'anime. */
export interface AnimeSource {
  url: string;
  language: string;
  /** Lue par le lecteur de Movix, et non dans la page de l'hébergeur. */
  isM3u8?: boolean;
}

/**
 * Sources à essayer, la meilleure d'abord : la langue voulue, puis la VF, puis
 * le reste ; dans une langue, celles que Movix lit lui-même avant les pages
 * d'hébergeurs ; puis la hauteur, si la qualité décide. À égalité, l'ordre reçu
 * reste : c'est celui réglé par la personne.
 */
export function orderAnimeSources<T extends AnimeSource>(sources: T[], language: string, qualitySort: QualitySort = 'manual'): T[] {
  const wanted = language.toLowerCase();
  const rank = (source: T) => {
    const own = source.language?.toLowerCase();
    return (own === wanted ? 0 : own === 'vf' ? 2 : 4) + (source.isM3u8 ? 0 : 1);
  };
  return [...sources].sort((a, b) => rank(a) - rank(b)
    || (qualitySort === 'manual' ? 0 : compareHeights(a, b, qualitySort)));
}

/** Source suivante quand une source casse, sans revenir sur celles déjà en panne. */
export function nextAnimeSource<T extends AnimeSource>(
  sources: T[], language: string, failed: ReadonlySet<string>, qualitySort: QualitySort = 'manual',
): T | null {
  return orderAnimeSources(sources, language, qualitySort).find((source) => source.url && !failed.has(source.url)) ?? null;
}
