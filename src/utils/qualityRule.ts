// Règle de qualité commune au site et à l'appli LG, sans dépendance. Android TV et
// Apple TV la réécrivent ; tests/fixtures/sources.json vérifie que toutes disent pareil.

/** `manual` = « Auto », l'ordre habituel dès 720p ; sinon la qualité des sources décide. */
export const QUALITY_SORTS = ['manual', 'best', 'lowest'] as const;
export type QualitySort = typeof QUALITY_SORTS[number];

/** Qualités maximales proposées, 0 = sans limite. */
export const MAX_QUALITIES = [0, 1080, 720, 480] as const;
export type MaxQuality = typeof MAX_QUALITIES[number];

/** Un « 1080p » peut mesurer 1088 : on coupe à mi-chemin de la classe au-dessus. */
const CEILINGS: Record<MaxQuality, number> = { 0: Infinity, 1080: 1259, 720: 899, 480: 527 };

export const isOverLimit = (height: number | null, limit: MaxQuality): boolean => (height ?? 0) > CEILINGS[limit];

/** Hauteur que le lecteur choisira dans un flux : la meilleure sous la limite, sinon la plus basse. */
export function playedHeight(heights: number[], limit: MaxQuality): number {
  const allowed = heights.filter((height) => !isOverLimit(height, limit));
  return allowed.length > 0 ? Math.max(...allowed) : Math.min(...heights);
}

/**
 * Clé de tri d'une source : sous la limite selon [sort], puis hauteur inconnue, puis
 * au-dessus de la limite (la plus basse d'abord), puis lien muet ou illisible.
 * En `manual`, 720p et plus sont à égalité ; les plus basses passent après les inconnues.
 */
export function qualityKey(
  height: number | null, dead: boolean, sort: QualitySort, limit: MaxQuality,
): [rank: number, value: number] {
  if (dead) return [3, 0];
  if (isOverLimit(height, limit)) return [2, height!];
  if (!height) return [1, 0];
  if (sort === 'manual') return height >= 720 ? [0, 0] : [1.5, -height];
  return [0, sort === 'lowest' ? height : -height];
}
