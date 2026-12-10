/**
 * Genres d'anime-sama, tels que l'index du Main API les range
 * (`/anime/catalogue/genres`). Le site les écrit en français, parfois en
 * double (« Erotique » / « Érotique ») ou avec un retour à la ligne collé :
 * on les nettoie avant de les montrer.
 */

export interface AnimeSamaGenre {
  /** Nom exact envoyé au filtre `genre` du catalogue. */
  name: string;
  count: number;
}

// Sans accents ni majuscules, pour comparer deux écritures du même genre.
export const foldGenre = (text: string) =>
  text.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().trim();

// Genres pour adultes : jamais proposés dans les filtres.
const HIDDEN_GENRES = new Set(['erotique', 'hentai']);

/** Genres sans doublons ni genres pour adultes, du plus fourni au moins fourni. */
export const cleanAnimeSamaGenres = (genres: AnimeSamaGenre[]): AnimeSamaGenre[] => {
  const byKey = new Map<string, AnimeSamaGenre>();
  for (const genre of genres) {
    // Le site laisse parfois un retour à la ligne écrit en toutes lettres
    // (une barre oblique inverse puis « r » ou « n ») après le nom.
    const name = genre.name.replace(/\\[rn]/g, '').trim();
    const key = foldGenre(name);
    if (!name || HIDDEN_GENRES.has(key)) continue;
    const known = byKey.get(key);
    if (!known) {
      byKey.set(key, { name, count: genre.count });
    } else {
      // La forme la plus fournie sert de nom ; l'autre ajoute ses œuvres.
      const main = known.count >= genre.count ? known.name : name;
      byKey.set(key, { name: main, count: known.count + genre.count });
    }
  }
  return [...byKey.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'fr'));
};

/** Un genre est « courant » à partir de ce nombre d'œuvres ; les autres se déplient. */
export const COMMON_GENRE_MIN = 20;

/**
 * Tuiles « Parcourir par genre » de la page Animes, dans l'ordre de la rangée,
 * avec la couleur de chaque tuile (assez sombre pour un nom blanc lisible).
 */
export const ANIME_GENRE_TILES: ReadonlyArray<{ name: string; color: string }> = [
  { name: 'Action', color: '#b3261e' },
  { name: 'Shônen', color: '#c2410c' },
  { name: 'Isekai', color: '#4338ca' },
  { name: 'Romance', color: '#be123c' },
  { name: 'Comédie', color: '#b45309' },
  { name: 'Fantasy', color: '#6d28d9' },
  { name: 'Slice of Life', color: '#0f766e' },
  { name: 'Surnaturel', color: '#1e3a8a' },
  { name: 'Psychologique', color: '#7f1d1d' },
  { name: 'Mystère', color: '#334155' },
  { name: 'Sport', color: '#4d7c0f' },
  { name: 'Seinen', color: '#5b6236' },
  { name: 'Horreur', color: '#166534' },
  { name: 'Mechas', color: '#1d4ed8' },
  { name: 'School Life', color: '#a21caf' },
  { name: 'Drame', color: '#9d174d' },
];

const TILE_COLORS = new Map(ANIME_GENRE_TILES.map((tile) => [foldGenre(tile.name), tile.color]));

/** Couleur de tuile d'un genre d'anime-sama, s'il a la sienne. */
export const animeGenreTileColor = (name: string): string | undefined => TILE_COLORS.get(foldGenre(name));

// Noms anglais des genres courants ; les autres gardent le nom du site.
const ENGLISH_NAMES: Record<string, string> = {
  comedie: 'Comedy',
  drame: 'Drama',
  'science-fiction': 'Sci-Fi',
  fantastique: 'Fantastic',
  aventure: 'Adventure',
  surnaturel: 'Supernatural',
  mystere: 'Mystery',
  psychologique: 'Psychological',
  ecole: 'School',
  magie: 'Magic',
  horreur: 'Horror',
  combats: 'Fighting',
  'autre monde': 'Other world',
  famille: 'Family',
  quotidien: 'Everyday life',
  musique: 'Music',
  historique: 'Historical',
  amour: 'Love',
  tournois: 'Tournaments',
  amitie: 'Friendship',
  'reincarnation / transmigration': 'Reincarnation',
  demons: 'Demons',
  guerre: 'War',
  monstres: 'Monsters',
  'super pouvoirs': 'Superpowers',
  'arts martiaux': 'Martial arts',
  enfants: 'Kids',
  assassinat: 'Assassination',
  gastronomie: 'Food',
  travail: 'Work',
  'voyage temporel': 'Time travel',
  adolescence: 'Coming of age',
  mort: 'Death',
  royaute: 'Royalty',
  voyage: 'Travel',
  'aliens / extra-terrestres': 'Aliens',
  mariage: 'Marriage',
  politique: 'Politics',
  'post-apocalyptique': 'Post-apocalyptic',
  samourais: 'Samurai',
  vengeance: 'Revenge',
  animaux: 'Animals',
  jeux: 'Games',
  detective: 'Detective',
  'dieux / deesses': 'Gods',
  militaire: 'Military',
  'jeux video': 'Video games',
  'triangle amoureux': 'Love triangle',
  histoire: 'History',
  sorcellerie: 'Witchcraft',
  espace: 'Space',
  police: 'Police',
  survie: 'Survival',
};

/** Nom affiché d'un genre : anglais quand la langue du site l'est et qu'on le connaît. */
export const animeGenreLabel = (name: string, language: string): string =>
  (language.startsWith('en') ? ENGLISH_NAMES[foldGenre(name)] : undefined) ?? name;

/** Page du catalogue, filtrée sur un genre (ou sans filtre). */
export const animeCatalogHref = (genre?: string): string =>
  (genre ? `/anime/catalogue?genre=${encodeURIComponent(genre)}` : '/anime/catalogue');
