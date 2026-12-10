/**
 * Ibdov — films, spectacles et documentaires (famille « Kepliz » de vStream).
 * Mount point: app.use('/api/ibdov', require('./routes/ibdov'))
 *
 *   GET /movie/:id   (id TMDB) -> { success, players: { vf: [...], vostfr: [...] } }
 *
 * Le site change souvent de nom (ibdov, liborv, domgrav…) mais garde la même
 * structure, celle que lit `kepliz_com.py` dans vStream :
 *   1. La page d'accueil n'est qu'un bouton « Entrer » : son premier lien
 *      relatif (`href='facaf3b'`) donne le dossier du vrai site.
 *   2. Recherche : POST {base}/{dossier}/home/{nom} avec `searchword`.
 *      La recherche est un LIKE SQL : pas d'accents (sinon rien ne sort),
 *      `%` entre les mots. Chaque carte donne titre, année, affiche TMDB et un
 *      badge VOSTFR éventuel.
 *   3. Page du film : une <iframe> vers le lecteur (sharecloudy -> dotrab…).
 *   4. Le lecteur JW Player porte `file: "<m3u8>"`, parfois derrière un
 *      `document.location.href="…"`. La m3u8 est stable et servie avec
 *      `Access-Control-Allow-Origin: *` : le navigateur la lit en direct.
 *
 * Cache disque : un résultat sert IBDOV_REFRESH_MS, puis il est servi périmé
 * pendant qu'un nouveau scrape tourne en fond. Un échec réseau n'est jamais
 * mis en cache et n'efface jamais un bon résultat.
 */

const express = require('express');
const router = express.Router();
const axios = require('axios');

const { fetchTmdbDetails } = require('../utils/tmdbCache');
const {
  CACHE_DIR,
  generateCacheKey,
  getFromCacheNoExpiration,
  saveToCache,
} = require('../utils/cacheManager');
const { calculateTitleSimilarity } = require('./coflix'); // fonction pure
const { createConcurrencyLimiter } = require('../utils/concurrency');

const TMDB_API_KEY = process.env.TMDB_API_KEY || '';
const TMDB_API_URL = 'https://api.themoviedb.org/3';

// Adresse d'entrée : à changer par variable d'environnement quand le site
// change de nom, sans toucher au code.
const ENTRY_URL = (process.env.IBDOV_BASE_URL || 'https://ibdov.com/').trim();
const SOURCE_ENABLED = !['false', '0', 'off'].includes(
  (process.env.IBDOV_ENABLED || 'true').trim().toLowerCase(),
);
const SIMILARITY_THRESHOLD = parseFloat(process.env.IBDOV_SIMILARITY || '0.8');
const REFRESH_MS = 3 * 60 * 60 * 1000;
const BASE_TTL_MS = 6 * 60 * 60 * 1000;
const COLD_WAIT_MS = 15000;
const MAX_QUERY_LENGTH = 40;
const MAX_FILM_PAGES = 3;
const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const limitScrape = createConcurrencyLimiter(4);
const inFlight = new Map();

const disabledResponse = (id) => ({ success: false, error: 'Source Ibdov désactivée', tmdb_id: id });

// Un échec qui ne dit rien du titre (site injoignable, page changée) : jamais
// mis en cache, la requête suivante réessaie.
const transient = (error, tmdbId, extra = {}) => ({
  success: false, error, tmdb_id: tmdbId, _transient: true, ...extra,
});

async function httpGet(url, { referer, timeout = 12000 } = {}) {
  const res = await axios.get(url, {
    timeout,
    maxRedirects: 5,
    responseType: 'text',
    headers: {
      'User-Agent': USER_AGENT,
      Accept: 'text/html,application/xhtml+xml,*/*;q=0.8',
      'Accept-Language': 'fr-FR,fr;q=0.9',
      ...(referer ? { Referer: referer } : {}),
    },
  });
  // URL finale après redirections (sharecloudy -> dotrab, par exemple).
  const finalUrl = res.request?.res?.responseUrl || url;
  return { body: String(res.data || ''), finalUrl };
}

const decodeEntities = (s) =>
  String(s || '')
    .replace(/&#0*39;|&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&amp;/g, '&')
    .trim();

// === Adresse du vrai site (mise en cache) ===
let cachedBase = null;
let cachedBaseAt = 0;
async function resolveBase() {
  if (cachedBase && Date.now() - cachedBaseAt < BASE_TTL_MS) return cachedBase;
  const { body, finalUrl } = await httpGet(ENTRY_URL);
  const entry = new URL(finalUrl);
  // Premier lien relatif de la page d'entrée, comme vStream.
  const m = body.match(/<a[^>]+href\s*=\s*["']\/*([0-9a-zA-Z]+)\/?["']/);
  if (!m) throw new Error('Lien d’entrée Ibdov introuvable');
  const siteName = entry.hostname.replace(/^www\./, '').split('.')[0];
  cachedBase = {
    origin: entry.origin,
    root: `${entry.origin}/${m[1]}/`,
    searchUrl: `${entry.origin}/${m[1]}/home/${siteName}`,
  };
  cachedBaseAt = Date.now();
  return cachedBase;
}

// La recherche du site ne trouve rien avec des accents : on les retire et on
// relie les mots par `%`.
function toSearchWord(title) {
  return String(title || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '%')
    .replace(/^%+|%+$/g, '')
    .slice(0, MAX_QUERY_LENGTH)
    .replace(/%+$/, '');
}

function parseCards(html) {
  const grid = html.indexOf('id="search-film-grid"');
  const scope = grid >= 0 ? html.slice(grid) : html;
  const cards = [];
  const re = /<a class="film-card" href="([^"]+)">([\s\S]*?)<\/a>/g;
  let m;
  while ((m = re.exec(scope)) !== null) {
    const inner = m[2];
    const img = inner.match(/<img[^>]+src="([^"]*)"[^>]*alt="([^"]*)"/);
    const year = inner.match(/trend-card-date">\s*(\d{4})/);
    const title = decodeEntities(img ? img[2] : (inner.match(/film-card-title">([^<]+)</) || [])[1]);
    if (!title) continue;
    cards.push({
      path: m[1],
      title,
      poster: img ? img[1] : '',
      year: year ? parseInt(year[1], 10) : null,
      vostfr: /film-card-vostfr/.test(inner),
    });
  }
  return cards;
}

async function searchIbdov(base, title) {
  const word = toSearchWord(title);
  if (!word) return [];
  const res = await axios.post(base.searchUrl, new URLSearchParams({ searchword: word }).toString(), {
    timeout: 12000,
    responseType: 'text',
    headers: {
      'User-Agent': USER_AGENT,
      'Content-Type': 'application/x-www-form-urlencoded',
      Referer: base.searchUrl,
      Cookie: 'g=true',
    },
  });
  return parseCards(String(res.data || ''));
}

const posterFile = (u) => {
  const m = String(u || '').match(/\/([A-Za-z0-9_-]+)\.(?:jpe?g|png|webp)(?:\?|$)/);
  return m ? m[1] : null;
};

// Classe les cartes : titre proche + même année. Une affiche TMDB identique
// suffit à elle seule (le site reprend les affiches de TMDB).
function rankCards(cards, titles, year, posters) {
  const ranked = [];
  for (const card of cards) {
    const samePoster = posters.size > 0 && posters.has(posterFile(card.poster));
    let score = 0;
    for (const t of titles) score = Math.max(score, calculateTitleSimilarity(t, card.title));
    const yearOk = !year || !card.year || Math.abs(card.year - year) <= 1;
    if (samePoster || (score >= SIMILARITY_THRESHOLD && yearOk)) {
      ranked.push({ card, score: (samePoster ? 2 : 0) + score + (card.year === year ? 0.2 : 0) });
    }
  }
  return ranked.sort((a, b) => b.score - a.score).map((r) => r.card);
}

// Page du film -> iframe -> m3u8.
async function resolveFilm(base, card) {
  const filmUrl = new URL(card.path, base.origin).href;
  const { body: filmHtml } = await httpGet(filmUrl, { referer: base.root });
  const iframe = filmHtml.match(/<iframe[^>]+src="([^"]+)"/i);
  if (!iframe) return { filmUrl, players: [] };
  const vostfr = card.vostfr || /class="[^"]*film-detail-badge-vostfr/.test(filmHtml);

  let embedUrl = new URL(decodeEntities(iframe[1]), filmUrl).href;
  let { body, finalUrl } = await httpGet(embedUrl, { referer: filmUrl });
  const hop = body.match(/document\.location\.href\s*=\s*["']([^"']+)/);
  if (hop) {
    ({ body, finalUrl } = await httpGet(new URL(hop[1], finalUrl).href, { referer: embedUrl }));
  }
  const files = [...body.matchAll(/file\s*:\s*["']([^"']+\.m3u8[^"']*)["']/g)].map((f) => f[1]);
  const host = new URL(finalUrl).hostname.replace(/^www\./, '');
  const players = [...new Set(files)].map((url, i) => ({
    name: files.length > 1 ? `Ibdov ${i + 1}` : 'Ibdov',
    url,
    embed: embedUrl,
    host,
    type: vostfr ? 'VOSTFR' : 'VF',
  }));
  return { filmUrl, players };
}

async function fetchMovie(tmdbId) {
  const tmdb = await fetchTmdbDetails(TMDB_API_URL, TMDB_API_KEY, tmdbId, 'movie', 'fr-FR');
  if (!tmdb) return transient('Film non trouvé sur TMDB', tmdbId);

  const titles = [tmdb.title, tmdb.original_title].filter((t, i, a) => t && a.indexOf(t) === i);
  const year = tmdb.release_date ? parseInt(String(tmdb.release_date).slice(0, 4), 10) : null;
  const posters = new Set([posterFile(tmdb.poster_path)].filter(Boolean));

  const base = await resolveBase();

  const seen = new Set();
  const candidates = [];
  let reached = false;
  for (const title of titles) {
    let cards;
    try {
      cards = await searchIbdov(base, title);
    } catch (err) {
      console.log(`[IBDOV SEARCH] "${title}": ${err.message}`);
      continue;
    }
    reached = true;
    for (const card of rankCards(cards, titles, year, posters)) {
      if (seen.has(card.path)) continue;
      seen.add(card.path);
      candidates.push(card);
    }
    if (candidates.length) break;
  }

  if (!candidates.length) {
    return reached
      ? { success: false, error: 'Film non trouvé sur Ibdov', tmdb_id: tmdbId }
      : transient('Recherche Ibdov injoignable', tmdbId);
  }

  // Plusieurs cartes pour un même film (une VF, une VOSTFR) : on les garde toutes.
  const vf = [];
  const vostfr = [];
  let filmUrl = null;
  let pageErrors = 0;
  for (const card of candidates.slice(0, MAX_FILM_PAGES)) {
    try {
      const film = await resolveFilm(base, card);
      filmUrl = filmUrl || film.filmUrl;
      for (const p of film.players) (p.type === 'VOSTFR' ? vostfr : vf).push(p);
    } catch (err) {
      pageErrors += 1;
      console.log(`[IBDOV FILM] ${card.path}: ${err.message}`);
    }
  }

  if (!vf.length && !vostfr.length) {
    return pageErrors > 0
      ? transient('Lecteur Ibdov injoignable', tmdbId, { ibdov_url: filmUrl })
      : { success: false, error: 'Aucun lecteur trouvé', tmdb_id: tmdbId, ibdov_url: filmUrl };
  }

  return {
    success: true,
    tmdb_id: tmdbId,
    title: tmdb.title,
    original_title: tmdb.original_title,
    source: 'ibdov',
    ibdov_url: filmUrl,
    players: { vf, vostfr },
    cache_timestamp: new Date().toISOString(),
  };
}

// === Cache ===
function startScrape(key, fetcher, cached) {
  if (inFlight.has(key)) return inFlight.get(key);
  const job = (async () => {
    try {
      const fresh = await limitScrape(fetcher);
      if (fresh._transient) {
        console.warn(`[IBDOV CACHE] ${key}: ${fresh.error} -> non mis en cache`);
        return cached || fresh;
      }
      if (fresh.success === false && cached && cached.success) {
        console.warn(`[IBDOV CACHE] ${key}: ${fresh.error} -> ancien résultat gardé`);
        return cached;
      }
      fresh._ts = Date.now();
      await saveToCache(CACHE_DIR.IBDOV, key, fresh);
      return fresh;
    } finally {
      inFlight.delete(key);
    }
  })();
  inFlight.set(key, job);
  job.catch(() => {});
  return job;
}

async function withCache(key, tmdbId, fetcher) {
  const cached = await getFromCacheNoExpiration(CACHE_DIR.IBDOV, key);
  if (cached && cached._ts && Date.now() - cached._ts < REFRESH_MS) return cached;

  const job = startScrape(key, fetcher, cached);
  if (cached) return cached; // périmé : servi tout de suite, rafraîchi en fond

  // À froid, on attend le scrape (quelques requêtes légères), sans dépasser
  // COLD_WAIT_MS.
  let timer;
  const timeout = new Promise((resolve) => {
    timer = setTimeout(() => resolve(transient('Ibdov trop lent', tmdbId)), COLD_WAIT_MS);
  });
  try {
    return await Promise.race([job, timeout]);
  } catch (err) {
    return transient(err.message || 'Erreur Ibdov', tmdbId);
  } finally {
    clearTimeout(timer);
  }
}

const publicView = (data) => {
  if (!data || typeof data !== 'object') return data;
  const { _ts, _transient, ...rest } = data;
  return rest;
};

router.get('/movie/:id', async (req, res) => {
  const { id } = req.params;
  if (!SOURCE_ENABLED) return res.status(200).json(disabledResponse(id));
  if (!/^\d+$/.test(String(id))) {
    return res.status(400).json({ success: false, error: 'Identifiant TMDB invalide' });
  }
  try {
    const key = generateCacheKey({ src: 'ibdov', t: 'movie', id });
    const data = await withCache(key, id, () => fetchMovie(id));
    res.status(200).json(publicView(data));
  } catch (err) {
    console.error(`[IBDOV MOVIE] ${id}: ${err.message}`);
    res.status(200).json({ success: false, error: 'Erreur Ibdov', tmdb_id: id });
  }
});

module.exports = router;
module.exports._internal = { toSearchWord, parseCards, rankCards, posterFile, fetchMovie, resolveBase };
