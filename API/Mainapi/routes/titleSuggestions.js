'use strict';

/**
 * Titres proposés par la barre de recherche d'IMDb, qui complète le début d'un
 * mot (« inter » → Interstellar), ce que TMDB ne fait pas. Montage : app.use('/api', router).
 *
 *   GET /api/title-suggestions?q=inter
 *
 * Réponse : { ids: ['tt0816692', …] }, les plus connus d'abord ; vide si IMDb ne
 * répond pas. Les télés demandent à IMDb directement ; un navigateur ne le peut
 * pas (pas d'en-tête CORS).
 */

const express = require('express');
const axios = require('axios');
const rateLimit = require('express-rate-limit');
const { ipKeyGenerator } = require('express-rate-limit');

const { memoryCache } = require('../config/redis');
const { createRedisRateLimitStore } = require('../utils/redisRateLimitStore');

const router = express.Router();

const CACHE_TTL_SECONDS = 12 * 60 * 60;
// Même délai que les télés.
const TIMEOUT_MS = 3000;
const MAX_IDS = 8;
/** Films et séries ; pas les personnes, épisodes, courts métrages, jeux vidéo… */
const TITLE_KINDS = new Set(['movie', 'tvMovie', 'tvSeries', 'tvMiniSeries', 'tvSpecial']);

const suggestionsRateLimit = rateLimit({
  windowMs: 60 * 1000,
  max: 120,
  store: createRedisRateLimitStore({ prefix: 'rate-limit:title-suggestions:' }),
  passOnStoreError: true,
  standardHeaders: true,
  legacyHeaders: false,
  message: { ids: [], error: 'Trop de requêtes. Réessaie dans une minute.' },
  keyGenerator: (req) =>
    req.headers['cf-connecting-ip'] ||
    req.headers['x-forwarded-for']?.split(',')[0].trim() ||
    ipKeyGenerator(req.ip),
  validate: { xForwardedForHeader: false, ip: false },
});

router.get('/title-suggestions', suggestionsRateLimit, async (req, res) => {
  const { q } = req.query;
  const slug = typeof q === 'string' ? Array.from(q.trim().replace(/\s+/g, ' ').toLowerCase()).slice(0, 60).join('') : '';
  if (slug.length < 2) return res.status(400).json({ ids: [], error: 'Paramètres invalides' });

  const cacheKey = `title-suggestions:v1:${slug}`;
  try {
    let ids = await memoryCache.get(cacheKey);
    if (!ids) {
      const { data } = await axios.get(
        `https://v3.sg.media-imdb.com/suggestion/x/${encodeURIComponent(slug)}.json`,
        { params: { includeVideos: 0 }, timeout: TIMEOUT_MS, maxRedirects: 0, maxContentLength: 1024 * 1024 },
      );
      ids = (Array.isArray(data?.d) ? data.d : [])
        .filter((entry) => /^tt\d+$/.test(entry?.id) && TITLE_KINDS.has(entry.qid))
        .map((entry) => entry.id)
        .slice(0, MAX_IDS);
      await memoryCache.set(cacheKey, ids, CACHE_TTL_SECONDS);
    }
    res.set('Cache-Control', 'private, max-age=3600');
    return res.json({ ids });
  } catch (error) {
    // Un complément : la recherche se contente alors de TMDB.
    console.warn('[title-suggestions] IMDb ne répond pas :', error?.message || error);
    res.set('Cache-Control', 'no-store');
    return res.json({ ids: [] });
  }
});

module.exports = router;
