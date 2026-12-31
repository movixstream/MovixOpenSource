import type { TFunction } from 'i18next';

/** Noms lisibles : « A et B », « A, B et C ». */
export function joinNames(t: TFunction, names: string[]): string {
  if (names.length <= 1) return names[0] ?? '';
  return t('cinegraph.and', { first: names.slice(0, -1).join(', '), last: names[names.length - 1] });
}
