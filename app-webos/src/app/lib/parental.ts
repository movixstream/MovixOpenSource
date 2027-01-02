import { account, parentalRequest } from './account';
import { limit } from './age';
import { HttpError } from './service';
import * as store from './store';

/**
 * Code parental. Télé reliée : celui du compte, gardé et vérifié par le serveur.
 * Télé sans compte : le sien. Il est demandé sous une limite d'âge pour la lever
 * ou en sortir. Même règle que `ParentalLock.swift` et `ParentalLock.kt`,
 * cas partagés : `tests/fixtures/parental.json`.
 */
export const LENGTH = 4;
const CODE = 'tv_parental_code';
const FAILURES = 'tv_parental_failures';
const BLOCKED = 'tv_parental_blocked_until';
/** Le compte relié a un code. */
const OF_ACCOUNT = 'tv_parental_account';
const MAX_FAILURES = 5;
const PAUSE_MS = 60000;
const FORGET_MS = 86400000;
const STRICTEST = 7;
export type Outcome = 'ok' | 'wrong' | 'wait' | 'offline';

export const isValid = (code: string) => /^[0-9]{4}$/.test(code);
/** Passer de [current] à [target] montre-t-il plus de titres ? `null` : limite inconnue ; 0 : aucune. */
export const loosens = (current: number | null, target: number) => current === null || (current > 0 && (target <= 0 || target > current));
/** Limite gardée sur la télé quand le compte disparaît : la plus stricte des deux. */
export function limitAfterSignOut(profile: number | null, local: number): number {
  const both = [profile === null ? STRICTEST : profile, local].filter((n) => n > 0);
  return both.length ? Math.min(...both) : 0;
}

export const ofAccount = () => store.get(OF_ACCOUNT) !== null;
export const hasCode = () => ofAccount() || store.get(CODE) !== null;
/** Profil limité : compte et profils sous code. */
export const locked = () => hasCode() && limit() !== 0;
export const guards = (target: number) => hasCode() && loosens(limit(), target);

async function digest(code: string, salt: string): Promise<string> {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(salt + code));
  return Array.from(new Uint8Array(hash)).map((b) => (b + 256).toString(16).slice(1)).join('');
}
function forgetFailures(): void {
  store.set(FAILURES, null);
  store.set(BLOCKED, null);
}
/** Change avec le code : une réponse demandée avant ([seen]) ne compte plus. */
let changes = 0;
export const version = () => changes;
/** Le serveur répond : le compte a-t-il un code ? Celui de la télé reste tant que le compte n'en a pas eu. */
export function noteAccountCode(has: boolean, seen = changes): void {
  if (seen !== changes) return;
  if (!has && ofAccount()) forgetCode();
  store.set(OF_ACCOUNT, has ? '1' : null);
}
/** Compte délié : le dernier code donné, s'il y en a un, reste celui de la télé. */
export const noteUnlinked = () => store.set(OF_ACCOUNT, null);

async function ask(method: string, body: any): Promise<Outcome> {
  try {
    await parentalRequest(method, body);
    return 'ok';
  } catch (e) {
    const reason = e instanceof HttpError ? e.reason : '';
    if (reason === 'PARENTAL_CODE_WAIT') return 'wait';
    return reason === 'PARENTAL_CODE_WRONG' || reason === 'PARENTAL_CODE_REQUIRED' ? 'wrong' : 'offline';
  }
}

/** Télé reliée : le code devient celui du compte, qui demande l'actuel ([current]) s'il en a un. */
export async function setCode(code: string, current?: string): Promise<Outcome> {
  if (!isValid(code)) throw new Error('code invalide');
  if (account()) {
    const outcome = await ask('PUT', { code, parentalCode: current });
    if (outcome !== 'ok') return outcome;
    changes++;
    store.set(OF_ACCOUNT, '1');
  }
  await keep(code);
  return 'ok';
}
/** Garde l'empreinte de [code] sur la télé. */
async function keep(code: string): Promise<void> {
  const salt = Array.from(crypto.getRandomValues(new Uint8Array(16))).map((b) => (b + 256).toString(16).slice(1)).join('');
  const hash = await digest(code, salt);
  store.set(CODE, `${salt}:${hash}`);
  forgetFailures();
}
export async function removeCode(current: string): Promise<Outcome> {
  const outcome = ofAccount() ? await ask('DELETE', { parentalCode: current }) : 'ok';
  if (outcome === 'ok') forgetCode();
  return outcome;
}
function forgetCode(): void {
  changes++;
  store.set(OF_ACCOUNT, null);
  store.set(CODE, null);
  forgetFailures();
}
/** Les erreurs sont gardées (« nombre:heure de la dernière ») et oubliées après 24 h, comme sur le serveur : relancer l'appli ne les remet pas à zéro. */
export async function check(code: string, now = Date.now()): Promise<Outcome> {
  if (ofAccount()) {
    const outcome = await ask('POST', { parentalCode: code });
    if (outcome === 'ok') await keep(code);
    return outcome;
  }
  const left = Number(store.get(BLOCKED)) - now;
  // Plus long que la pause : l'horloge a reculé, l'attente n'a plus de sens.
  if (left > 0 && left <= PAUSE_MS) return 'wait';
  const [salt, hash] = (store.get(CODE) || '').split(':');
  if (hash && (await digest(code, salt)) === hash) {
    forgetFailures();
    return 'ok';
  }
  const [past, last] = (store.get(FAILURES) || '').split(':').map(Number);
  const failures = (now - last >= FORGET_MS ? 0 : past || 0) + 1;
  store.set(FAILURES, `${failures}:${now}`);
  if (failures < MAX_FAILURES) return 'wrong';
  store.set(BLOCKED, String(now + PAUSE_MS));
  return 'wait';
}
