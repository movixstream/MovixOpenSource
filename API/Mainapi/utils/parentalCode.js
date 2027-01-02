'use strict';

/**
 * Code parental du compte. Il est demandé pour lever une limite d'âge, ajouter
 * ou supprimer un profil. Mêmes règles que les télés sans compte, cas partagés :
 * `tests/fixtures/parental.json`.
 */
const crypto = require('crypto');
const { promisify } = require('util');
const { redis } = require('../config/redis');

const scrypt = promisify(crypto.scrypt);
const MAX_FAILURES = 5;
const PAUSE_SECONDS = 60;
const FAILURES_SECONDS = 24 * 60 * 60;

const REFUSALS = {
  required: [403, 'PARENTAL_CODE_REQUIRED', 'Code parental requis'],
  wrong: [403, 'PARENTAL_CODE_WRONG', 'Code parental incorrect'],
  wait: [429, 'PARENTAL_CODE_WAIT', 'Trop d’essais, réessayez dans une minute'],
  unavailable: [503, 'PARENTAL_CODE_UNAVAILABLE', 'Vérification du code parental indisponible'],
};

const isValid = (code) => typeof code === 'string' && /^[0-9]{4}$/.test(code);
/** Passer de `current` à `target` montre-t-il plus de titres ? `null` : limite inconnue ; 0 : aucune. */
const loosens = (current, target) => current === null || (current > 0 && (target <= 0 || target > current));
const hasCode = (userData) => Boolean(userData?.parentalCode);

const keysOf = ({ userType, userId }) => ['failures', 'blocked'].map((name) => `parental:${name}:${userType}:${userId}`);

/** Pose le code dans `userData` ; l'appelant l'enregistre. */
async function setCode(account, userData, code) {
  if (!isValid(code)) throw new Error('Code parental invalide');
  const salt = crypto.randomBytes(16).toString('hex');
  userData.parentalCode = { salt, hash: (await scrypt(code, salt, 32)).toString('hex') };
  await redis.del(...keysOf(account)).catch(() => {});
}

async function matches({ salt, hash }, code) {
  return isValid(code) && crypto.timingSafeEqual(await scrypt(code, salt, 32), Buffer.from(hash, 'hex'));
}

/** 'ok', 'wrong', 'wait' (trop d'erreurs) ou 'unavailable' (essais impossibles à compter). */
async function check(account, userData, code) {
  const [failuresKey, blockedKey] = keysOf(account);
  try {
    if (await redis.exists(blockedKey)) return 'wait';
    // L'essai est compté, et la pause posée, avant de vérifier : des essais
    // envoyés en même temps ne peuvent pas dépasser la limite.
    const failures = await redis.incr(failuresKey);
    await redis.expire(failuresKey, FAILURES_SECONDS);
    const last = failures >= MAX_FAILURES;
    if (last && !(await redis.set(blockedKey, '1', 'EX', PAUSE_SECONDS, 'NX'))) return 'wait';
    if (!(await matches(userData.parentalCode, code))) return last ? 'wait' : 'wrong';
    await redis.del(failuresKey, blockedKey);
    return 'ok';
  } catch (error) {
    console.error('[PARENTAL] Vérification impossible:', error.message);
    return 'unavailable';
  }
}

/** `null` si le compte n'a pas de code ou si `code` est bon ; sinon le refus à renvoyer. */
async function refusal(account, userData, code) {
  if (!hasCode(userData)) return null;
  const outcome = code === undefined || code === '' ? 'required' : await check(account, userData, code);
  if (outcome === 'ok') return null;
  const [status, reason, error] = REFUSALS[outcome];
  return { status, code: reason, error };
}

module.exports = { isValid, loosens, hasCode, setCode, check, refusal };
