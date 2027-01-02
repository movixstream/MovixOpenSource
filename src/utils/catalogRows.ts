import catalog from '../data/rows.json';

/** Rangée de `src/data/rows.json`, la liste commune à toutes les applis. */
export interface RowSpec {
  fr: string;
  en: string;
  path?: string;
  type?: 'movie' | 'tv';
  params?: Record<string, string>;
  /** Top 10 : dix titres numérotés. */
  rank?: boolean;
  /** Catalogue des animés, par la Main API. */
  anime?: boolean;
  /** Rangée qui ne vient pas d'une demande TMDB. */
  kind?: string;
  month?: number;
  each?: { fr: string; en: string };
}

export type CatalogPage = keyof typeof catalog.pages;

// TypeScript lit les valeurs d'un JSON comme de simples textes.
export const ROWS = catalog.rows as Record<string, RowSpec | undefined>;
export const PAGES: Record<CatalogPage, string[]> = catalog.pages;
export const SAGA_IDS: number[] = catalog.sagas;

const DAY_MS = 24 * 60 * 60 * 1000;
/** Sous ce nombre de titres nouveaux, une rangée garde aussi ceux déjà vus plus haut. */
const MIN_NEW_TITLES = 8;

type Labels = { fr: string; en: string };
const labelOf = (labels: Labels, language: string) => (language.startsWith('en') ? labels.en : labels.fr);

/** Titre d'une rangée ; avec `name`, celui d'un de ses groupes (« Populaire en Drame »). */
export function rowTitle(id: string, language: string, name?: string): string {
  const spec = ROWS[id];
  if (!spec) return '';
  if (name === undefined || !spec.each) return labelOf(spec, language);
  // Fonction : un titre avec « $& » serait sinon interprété par `replace`.
  return labelOf(spec.each, language).replace('{{name}}', () => name);
}

/** « -120 » : la date d'il y a 120 jours. */
export const datedParams = (params: Record<string, string> = {}, now = Date.now()): Record<string, string> =>
  Object.fromEntries(Object.entries(params).map(([key, value]) => [
    key,
    /^-\d+$/.test(value) ? new Date(now + Number(value) * DAY_MS).toISOString().slice(0, 10) : value,
  ]));

/** Un titre ne se montre que dans la première rangée où il apparaît, sauf dans un Top 10. */
export function withoutRepeats<T extends { id: number; media_type?: string }>(
  ids: readonly string[],
  loaded: Record<string, T[] | undefined>,
): Record<string, T[] | undefined> {
  const seen = new Set<string>();
  const keyOf = (item: T) => `${item.media_type}:${item.id}`;
  return Object.fromEntries(ids.map((id) => {
    const items = loaded[id];
    if (!items || ROWS[id]?.rank) return [id, items];
    const fresh = items.filter((item) => !seen.has(keyOf(item)));
    const shown = fresh.length < MIN_NEW_TITLES ? items : fresh;
    shown.forEach((item) => seen.add(keyOf(item)));
    return [id, shown];
  }));
}
