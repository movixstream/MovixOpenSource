/** Comme sur les télés : IMDb a déjà trié, quelques votes TMDB suffisent à écarter ses inconnus. */
const MIN_VOTES = 10;

interface Title {
  id: number;
  media_type: string;
  vote_count?: number;
  poster_path?: string | null;
}

/** Les titres proposés par IMDb devant ceux de TMDB, sans doublon. */
export function popularFirst<T extends Title>(popular: T[], found: T[]): T[] {
  const known = popular.filter((title) => title.poster_path && (title.vote_count ?? 0) >= MIN_VOTES);
  const keys = new Set(known.map((title) => `${title.media_type}:${title.id}`));
  return [...known, ...found.filter((title) => !keys.has(`${title.media_type}:${title.id}`))];
}
