/**
 * Dates de sortie à jour, pour les alertes : une sortie peut être repoussée
 * après la pose de l'alerte.
 *
 * GET /releases?items=movie:693134,tv:224377:1:3,tv:224377
 *   → { dates: { "movie:693134": { cinema, home }, "tv:224377:1:3": "2027-01-10",
 *                "tv:224377": { season, episode, airDate } } }
 *
 * `tv:id` : prochain épisode de la série ; null tant qu'aucun n'est daté.
 *
 * Jours au format AAAA-MM-JJ ; null : pas encore de date. Titre absent de la
 * réponse : TMDB ne répond pas ou ne le connaît pas, garder la date connue.
 * Sans compte : aucune donnée personnelle, et les invités ont aussi des alertes.
 */
const express = require('express');
const rateLimit = require('express-rate-limit');
const { ipKeyGenerator } = require('express-rate-limit');

const { createRedisRateLimitStore } = require('../utils/redisRateLimitStore');
const { fetchTmdbDetails, fetchTmdbMovieReleases, fetchTmdbSeason } = require('../utils/tmdbCache');
const { movieReleaseDays } = require('../utils/movieReleases');

const TMDB_API_URL = 'https://api.themoviedb.org/3';

const router = express.Router();
const MAX_ITEMS = 50;
const ITEM_RE = /^(?:movie:(\d{1,9})|tv:(\d{1,9})(?::(\d{1,4}):(\d{1,5}))?)$/;

const releasesRateLimit = rateLimit({
  windowMs: 60 * 1000,
  max: 30,
  store: createRedisRateLimitStore({ prefix: 'rate-limit:releases:' }),
  passOnStoreError: true,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, error: 'Trop de requêtes sur les dates de sortie. Réessaie dans une minute.' },
  keyGenerator: (req) => req.headers['cf-connecting-ip'] || req.headers['x-forwarded-for']?.split(',')[0].trim() || ipKeyGenerator(req.ip),
  validate: { xForwardedForHeader: false, ip: false },
});

router.get('/releases', releasesRateLimit, async (req, res) => {
  const raw = typeof req.query.items === 'string' ? req.query.items.split(',') : [];
  const items = [...new Set(raw)].map((item) => ITEM_RE.exec(item));
  if (items.length === 0 || items.length > MAX_ITEMS || items.includes(null)) {
    return res.status(400).json({ success: false, error: `Titres invalides (movie:id, tv:id ou tv:id:saison:épisode, ${MAX_ITEMS} au plus)` });
  }

  // Une seule lecture par saison, même avec une alerte par épisode.
  const seasons = new Map();
  const seasonOf = (id, season) => {
    const key = `${id}:${season}`;
    if (!seasons.has(key)) seasons.set(key, fetchTmdbSeason(TMDB_API_URL, process.env.TMDB_API_KEY, id, Number(season)));
    return seasons.get(key);
  };
  const dates = {};
  await Promise.all(items.map(async ([item, movieId, showId, season, episode]) => {
    try {
      if (movieId) {
        const movie = await fetchTmdbMovieReleases(TMDB_API_URL, process.env.TMDB_API_KEY, movieId);
        if (movie) dates[item] = movieReleaseDays(movie);
        return;
      }
      if (!season) {
        const show = await fetchTmdbDetails(TMDB_API_URL, process.env.TMDB_API_KEY, showId, 'tv');
        const next = show?.next_episode_to_air;
        if (show) dates[item] = next?.air_date ? { season: next.season_number, episode: next.episode_number, airDate: next.air_date } : null;
        return;
      }
      const found = (await seasonOf(showId, season))?.episodes?.find((entry) => entry.episode_number === Number(episode));
      if (found) dates[item] = found.air_date || null;
    } catch (error) {
      console.warn(`[RELEASES] ${item} illisible:`, error && error.message ? error.message : error);
    }
  }));
  return res.status(200).json({ dates });
});

module.exports = router;
