'use strict';

/**
 * « Moments les plus vus » du lecteur. Montage : app.use('/api', router).
 *
 *   GET /api/watch-heat/movie/:tmdbId
 *   GET /api/watch-heat/tv/:tmdbId?season=1&episode=3
 *   GET /api/watch-heat/anime/:tmdbId?season=1&episode=3
 *
 * Réponse : { curve: number[100] | null }. Les hauteurs vont de 0 à 1 ; `null`
 * tant que le titre n'a pas assez de lectures ou aucun moment qui ressort.
 * Public : la courbe ne dit rien d'un membre en particulier. Les compteurs,
 * eux, arrivent par POST /api/wrapped/track (voir utils/watchHeat.js).
 */

const express = require('express');
const rateLimit = require('express-rate-limit');
const { ipKeyGenerator } = require('express-rate-limit');

const { memoryCache } = require('../config/redis');
const { getPool } = require('../mysqlPool');
const { createRedisRateLimitStore } = require('../utils/redisRateLimitStore');
const { normalizeHeatTarget, readWatchHeatCounts, buildHeatCurve } = require('../utils/watchHeat');

const router = express.Router();

// La courbe d'un titre bouge lentement : un quart d'heure de cache partagé
// suffit, y compris pour « pas encore de courbe » (le cas le plus fréquent).
const CACHE_TTL_SECONDS = 15 * 60;
const BROWSER_CACHE_CONTROL = 'private, max-age=300';
const CACHE_PREFIX = 'watch-heat:v1:';

const watchHeatRateLimit = rateLimit({
  windowMs: 60 * 1000,
  max: 120,
  store: createRedisRateLimitStore({ prefix: 'rate-limit:watch-heat:' }),
  passOnStoreError: true,
  standardHeaders: true,
  legacyHeaders: false,
  message: { curve: null, error: 'Trop de requêtes. Réessayez dans une minute.' },
  keyGenerator: (req) =>
    req.headers['cf-connecting-ip'] ||
    req.headers['x-forwarded-for']?.split(',')[0].trim() ||
    ipKeyGenerator(req.ip),
  validate: { xForwardedForHeader: false, ip: false },
});

router.get('/watch-heat/:type/:tmdbId', watchHeatRateLimit, async (req, res) => {
  const target = normalizeHeatTarget({
    contentType: req.params.type,
    contentId: req.params.tmdbId,
    seasonNumber: req.query.season,
    episodeNumber: req.query.episode,
  });
  if (!target) {
    return res.status(400).json({ curve: null, error: 'Paramètres invalides' });
  }

  const cacheKey = `${CACHE_PREFIX}${target.contentType}:${target.tmdbId}:${target.season}:${target.episode}`;
  try {
    const cached = await memoryCache.get(cacheKey);
    if (cached && Object.prototype.hasOwnProperty.call(cached, 'curve')) {
      res.set('Cache-Control', BROWSER_CACHE_CONTROL);
      return res.json({ curve: cached.curve });
    }

    const pool = getPool();
    if (!pool) {
      res.set('Cache-Control', 'no-store');
      return res.json({ curve: null });
    }

    const counts = await readWatchHeatCounts(pool, target);
    const curve = counts ? buildHeatCurve(counts) : null;
    await memoryCache.set(cacheKey, { curve }, CACHE_TTL_SECONDS);
    res.set('Cache-Control', BROWSER_CACHE_CONTROL);
    return res.json({ curve });
  } catch (error) {
    // La courbe est un décor : une panne de la base ne doit rien casser côté
    // lecteur, et ne doit pas rester en cache.
    console.warn('[watch-heat] lecture impossible :', error?.message || error);
    res.set('Cache-Control', 'no-store');
    return res.json({ curve: null });
  }
});

module.exports = router;
