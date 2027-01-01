// Durées affichées, les mêmes que sur les télés. Module sans import : testé par node --test.

/**
 * « 45 min », « 2 h », « 2 h 05 » ; anglais : « 45 min », « 2h », « 2h 5m ».
 * Une durée inconnue ou négative compte pour zéro.
 */
export function formatDuration(minutes: number, language = 'fr'): string {
  const total = Number.isFinite(minutes) && minutes > 0 ? Math.floor(minutes) : 0;
  const hours = Math.floor(total / 60);
  const rest = total % 60;
  if (hours === 0) return `${rest} min`;
  if (language.toLowerCase().startsWith('en')) return rest > 0 ? `${hours}h ${rest}m` : `${hours}h`;
  return rest > 0 ? `${hours} h ${String(rest).padStart(2, '0')}` : `${hours} h`;
}
