/**
 * Nom français de chaque genre TMDB, le même que sur le site et les télés
 * (cas partagés : tests/fixtures/genres.json). TMDB dit « Crime », « Familial »
 * ou « Kids ».
 */
const GENRE_NAMES = {
  28: 'Action', 12: 'Aventure', 35: 'Comédie', 18: 'Drame', 27: 'Horreur', 53: 'Thriller', 878: 'Science-fiction',
  10749: 'Romance', 16: 'Animation', 80: 'Policier', 14: 'Fantastique', 10751: 'Famille', 9648: 'Mystère',
  99: 'Documentaire', 10752: 'Guerre', 36: 'Histoire', 10402: 'Musique', 37: 'Western', 10759: 'Action et aventure',
  10765: 'SF et fantastique', 10762: 'Jeunesse', 10764: 'Téléréalité', 10766: 'Feuilleton', 10768: 'Guerre et politique',
  10763: 'Actualités', 10767: 'Talk-show', 10770: 'Téléfilm',
};

/** Nom d'un genre d'une réponse TMDB ; un genre absent de la table garde le sien. */
const genreName = (genre) => (typeof genre === 'string' ? genre : GENRE_NAMES[genre.id] || genre.name);

module.exports = { GENRE_NAMES, genreName };
