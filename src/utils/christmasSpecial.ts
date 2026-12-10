/**
 * Rangée « Spécial Noël » de l'accueil : ambiances, requêtes TMDB et compte à
 * rebours. Sans dépendance au navigateur, pour être testé tel quel
 * (tests/christmasSpecial.test.ts). Les outils communs (mélange du jour,
 * règle des trois mois, mise en forme des films) viennent de la rangée
 * Halloween.
 */
// Extension écrite : ce module est aussi chargé tel quel par `node --test`.
import { releaseCutoff } from './halloweenSpecial.ts';

/** Ambiances proposées, de la plus familiale à la plus romantique. */
export const CHRISTMAS_MOODS = ['family', 'fun', 'love'] as const;
export type ChristmasMood = typeof CHRISTMAS_MOODS[number];
export const DEFAULT_CHRISTMAS_MOOD: ChristmasMood = 'family';

export const isChristmasMood = (value: unknown): value is ChristmasMood =>
  (CHRISTMAS_MOODS as readonly unknown[]).includes(value);

// Identifiants TMDB des mots-clés et des genres utilisés (vérifiés sur l'API).
const KEYWORDS = {
  christmas: 207317,
  santaClaus: 1991,
  christmasEve: 260365,
  northPole: 34154,
  reindeer: 10385,
};
const GENRES = { family: 10751, animation: 16, comedy: 35, romance: 10749, horror: 27 };

const anyOf = (...ids: number[]) => ids.join('|');

/**
 * Filtres TMDB (discover/movie) de chaque ambiance, réglés sur les résultats :
 * - en famille : films et dessins animés de Noël classés au plus PG aux
 *   États-Unis (Maman, j'ai raté l'avion, Le Pôle express, Klaus…) ;
 * - pour rire : comédies de Noël, sans les romances ni les dessins animés
 *   (Le Sapin a les boules, Elfe, Bad Santa…) ;
 * - romance : histoires d'amour à Noël (Love Actually, The Holiday…).
 */
const MOOD_FILTERS: Record<ChristmasMood, Record<string, string | number>> = {
  family: {
    with_keywords: anyOf(KEYWORDS.christmas, KEYWORDS.santaClaus, KEYWORDS.christmasEve, KEYWORDS.northPole, KEYWORDS.reindeer),
    with_genres: anyOf(GENRES.family, GENRES.animation),
    certification_country: 'US',
    'certification.lte': 'PG',
    'vote_count.gte': 150,
  },
  fun: {
    with_keywords: anyOf(KEYWORDS.christmas, KEYWORDS.santaClaus, KEYWORDS.christmasEve),
    with_genres: GENRES.comedy,
    without_genres: anyOf(GENRES.romance, GENRES.animation, GENRES.horror),
    'vote_count.gte': 300,
  },
  love: {
    with_keywords: anyOf(KEYWORDS.christmas, KEYWORDS.christmasEve),
    with_genres: GENRES.romance,
    without_genres: anyOf(GENRES.horror, GENRES.animation),
    'vote_count.gte': 150,
  },
};

/** Paramètres TMDB d'une page de l'ambiance (clé d'API à ajouter). */
export const christmasQuery = (mood: ChristmasMood, language: string, page: number, now = new Date()) => ({
  language,
  page,
  include_adult: 'false',
  sort_by: 'popularity.desc',
  'primary_release_date.lte': releaseCutoff(now),
  ...MOOD_FILTERS[mood],
});

/** Jours avant le 25 décembre de l'année en cours (négatif une fois passé). */
export const daysUntilChristmas = (now = new Date()): number => {
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((Date.UTC(now.getFullYear(), 11, 25) - today) / 86_400_000);
};
