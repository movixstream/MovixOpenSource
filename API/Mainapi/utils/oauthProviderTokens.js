/**
 * Vérification des jetons d'accès Discord et Google reçus à la connexion.
 *
 * Demander le profil avec le jeton ne suffit pas : n'importe quel site qui
 * propose « Se connecter avec Discord/Google » obtient un jeton valide pour
 * ses propres visiteurs, et pouvait le rejouer ici pour ouvrir leur compte
 * Movix. On exige donc que le jeton ait été émis pour l'application Movix
 * (`application.id` chez Discord, `aud`/`azp` chez Google).
 */

const axios = require('axios');
const crypto = require('node:crypto');

const REQUEST_TIMEOUT_MS = 10000;

// Identifiants publics de l'application (les mêmes que src/config/discord.ts
// et src/config/google.ts). DISCORD_CLIENT_ID / GOOGLE_CLIENT_ID les
// remplacent ; plusieurs valeurs séparées par des virgules sont acceptées.
const DEFAULT_CLIENT_IDS = {
  discord: ['1517232036425895996'],
  google: ['803260771655-6uk6p477ec6im3th4qe9mh8emakes0ja.apps.googleusercontent.com'],
};

const CLIENT_ID_ENV = {
  discord: 'DISCORD_CLIENT_ID',
  google: 'GOOGLE_CLIENT_ID',
};

const APPLE_JWKS_URL = 'https://appleid.apple.com/auth/keys';
const APPLE_ISSUER = 'https://appleid.apple.com';
const APPLE_JWKS_CACHE_MS = 60 * 60 * 1000;
let appleJwksCache = { keys: [], expiresAt: 0 };

function getAllowedClientIds(provider, env = process.env) {
  const configured = String(env[CLIENT_ID_ENV[provider]] || '')
    .split(',')
    .map((value) => value.trim())
    // Un `.env` copié tel quel depuis `.env.example` garde ses `YOUR_…`.
    .filter((value) => value && !value.startsWith('YOUR_'));
  return configured.length > 0 ? configured : DEFAULT_CLIENT_IDS[provider];
}

function decodeBase64Url(value) {
  const normalized = String(value || '').replace(/-/g, '+').replace(/_/g, '/');
  return Buffer.from(normalized + '='.repeat((4 - normalized.length % 4) % 4), 'base64');
}

async function fetchAppleJwks(http, now = Date.now()) {
  if (appleJwksCache.expiresAt > now && appleJwksCache.keys.length) return appleJwksCache.keys;
  const response = await http.get(APPLE_JWKS_URL, { timeout: REQUEST_TIMEOUT_MS });
  if (!Array.isArray(response?.data?.keys)) throw new Error('Invalid Apple JWKS');
  appleJwksCache = { keys: response.data.keys, expiresAt: now + APPLE_JWKS_CACHE_MS };
  return appleJwksCache.keys;
}

async function verifyAppleIdentityToken(identityToken, { http = axios, env = process.env, nonce, now = Date.now() } = {}) {
  const token = String(identityToken || '');
  const parts = token.split('.');
  if (parts.length !== 3 || !nonce) throw new Error('Invalid Apple identity token');
  let header, claims;
  try {
    header = JSON.parse(decodeBase64Url(parts[0]).toString('utf8'));
    claims = JSON.parse(decodeBase64Url(parts[1]).toString('utf8'));
  } catch { throw new Error('Invalid Apple identity token'); }
  if (header.alg !== 'RS256' || !header.kid || typeof claims.sub !== 'string') throw new Error('Invalid Apple identity token');
  const allowed = String(env.APPLE_CLIENT_ID || '').split(',').map((v) => v.trim()).filter(Boolean);
  if (!allowed.length || !allowed.includes(claims.aud) || claims.iss !== APPLE_ISSUER) throw wrongApplicationError('Apple');
  const seconds = Math.floor(now / 1000);
  if (!Number.isFinite(Number(claims.exp)) || Number(claims.exp) <= seconds || Number(claims.iat) > seconds + 60) throw new Error('Expired Apple identity token');
  const actualNonce = crypto.createHash('sha256').update(String(nonce)).digest('hex');
  if (typeof claims.nonce !== 'string' || !crypto.timingSafeEqual(Buffer.from(claims.nonce), Buffer.from(actualNonce))) throw new Error('Apple nonce mismatch');
  const keys = await fetchAppleJwks(http, now);
  const jwk = keys.find((key) => key.kid === header.kid && key.kty === 'RSA' && key.use === 'sig' && key.alg === 'RS256');
  if (!jwk) { appleJwksCache.expiresAt = 0; throw new Error('Unknown Apple signing key'); }
  const key = crypto.createPublicKey({ key: jwk, format: 'jwk' });
  if (!crypto.verify('RSA-SHA256', Buffer.from(`${parts[0]}.${parts[1]}`), key, decodeBase64Url(parts[2]))) throw new Error('Invalid Apple token signature');
  if (claims.email && typeof claims.email !== 'string') throw new Error('Invalid Apple email');
  return { sub: claims.sub, email: claims.email || null, email_verified: claims.email_verified === true || claims.email_verified === 'true' };
}

function wrongApplicationError(provider) {
  const error = new Error(`Jeton ${provider} émis pour une autre application`);
  error.code = 'OAUTH_WRONG_APPLICATION';
  return error;
}

async function verifyDiscordAccessToken(accessToken, { http = axios, env = process.env } = {}) {
  const requestConfig = {
    headers: { Authorization: `Bearer ${accessToken}` },
    timeout: REQUEST_TIMEOUT_MS,
  };

  // L'application d'abord : aucun profil n'est lu pour un jeton étranger.
  const authorization = await http.get('https://discord.com/api/oauth2/@me', requestConfig);
  const applicationId = String(authorization.data?.application?.id || '');
  if (!applicationId || !getAllowedClientIds('discord', env).includes(applicationId)) {
    throw wrongApplicationError('Discord');
  }

  const resp = await http.get('https://discord.com/api/users/@me', requestConfig);
  const user = resp.data;
  if (!user || !user.id) {
    throw new Error('Token Discord invalide');
  }

  return user;
}

async function verifyGoogleAccessToken(accessToken, { http = axios, env = process.env } = {}) {
  const tokenInfo = await http.get('https://oauth2.googleapis.com/tokeninfo', {
    params: { access_token: accessToken },
    timeout: REQUEST_TIMEOUT_MS,
  });
  const allowed = getAllowedClientIds('google', env);
  const audience = String(tokenInfo.data?.aud || '');
  const authorizedParty = String(tokenInfo.data?.azp || '');
  if (!allowed.includes(audience) && !allowed.includes(authorizedParty)) {
    throw wrongApplicationError('Google');
  }

  const resp = await http.get('https://www.googleapis.com/oauth2/v3/userinfo', {
    headers: { Authorization: `Bearer ${accessToken}` },
    timeout: REQUEST_TIMEOUT_MS,
  });
  const user = resp.data;
  if (!user || !user.sub) {
    throw new Error('Token Google invalide');
  }

  return user;
}

module.exports = {
  getAllowedClientIds,
  verifyDiscordAccessToken,
  verifyGoogleAccessToken,
  verifyAppleIdentityToken,
  _resetAppleJwksCache: () => { appleJwksCache = { keys: [], expiresAt: 0 }; },
};
