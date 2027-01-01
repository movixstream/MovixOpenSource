/** Traduction d'une clé ; les valeurs suivent l'ordre du texte français. L'appli LG fournit la sienne. */
export type Translate = (key: string, values?: Record<string, string | number>) => string;

/** Noms lisibles : « A et B », « A, B et C ». */
export function joinNames(t: Translate, names: string[]): string {
  if (names.length <= 1) return names[0] ?? '';
  return t('cinegraph.and', { first: names.slice(0, -1).join(', '), last: names[names.length - 1] });
}
