type UhdTarget = { kind: 'movie' | 'tv'; tmdb: number };

/** Titre TMDB, pour la limite d'âge du profil. */
export const uhdTitle = (item: UhdTarget) => ({ id: item.tmdb, media_type: item.kind });

/** Fiche du titre. */
export const uhdDetailsPath = (item: UhdTarget) => `/${item.kind}/${item.tmdb}`;

/** Lecture d'un film ; une série passe par sa fiche pour choisir l'épisode. */
export const uhdWatchPath = (item: UhdTarget) => (item.kind === 'movie' ? `/watch/movie/${item.tmdb}` : `/tv/${item.tmdb}`);
