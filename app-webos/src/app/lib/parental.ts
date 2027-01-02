import { limit } from './age';
import * as store from './store';

/**
 * Code parental, propre à cette télé. Il est demandé sous une limite d'âge pour
 * la lever ou en sortir. Même règle que `ParentalLock.swift` et `ParentalLock.kt`,
 * cas partagés : `tests/fixtures/parental.json`.
 */
export const LENGTH = 4;
const CODE = 'tv_parental_code';
const FAILURES = 'tv_parental_failures';
const BLOCKED = 'tv_parental_blocked_until';
const MAX_FAILURES = 5;
const PAUSE_MS = 60000;
const STRICTEST = 7;
export type Outcome = 'ok' | 'wrong' | 'wait';

export const isValid = (code: string) => /^[0-9]{4}$/.test(code);
/** Passer de [current] à [target] montre-t-il plus de titres ? `null` : limite inconnue ; 0 : aucune. */
export const loosens = (current: number | null, target: number) => current === null || (current > 0 && (target <= 0 || target > current));
/** Limite gardée sur la télé quand le compte disparaît : la plus stricte des deux. */
export function limitAfterSignOut(profile: number | null, local: number): number {
  const both = [profile === null ? STRICTEST : profile, local].filter((n) => n > 0);
  return both.length ? Math.min(...both) : 0;
}

export const hasCode = () => store.get(CODE) !== null;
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
export async function setCode(code: string): Promise<void> {
  if (!isValid(code)) throw new Error('code invalide');
  const salt = Array.from(crypto.getRandomValues(new Uint8Array(16))).map((b) => (b + 256).toString(16).slice(1)).join('');
  const hash = await digest(code, salt);
  store.set(CODE, `${salt}:${hash}`);
  forgetFailures();
}
export function removeCode(): void {
  store.set(CODE, null);
  forgetFailures();
}
/** Les erreurs sont gardées : relancer l'appli ne les remet pas à zéro. */
export async function check(code: string, now = Date.now()): Promise<Outcome> {
  const left = Number(store.get(BLOCKED)) - now;
  // Plus long que la pause : l'horloge a reculé, l'attente n'a plus de sens.
  if (left > 0 && left <= PAUSE_MS) return 'wait';
  const [salt, hash] = (store.get(CODE) || '').split(':');
  if (hash && (await digest(code, salt)) === hash) {
    forgetFailures();
    return 'ok';
  }
  const failures = (Number(store.get(FAILURES)) || 0) + 1;
  store.set(FAILURES, String(failures));
  if (failures < MAX_FAILURES) return 'wrong';
  store.set(BLOCKED, String(now + PAUSE_MS));
  return 'wait';
}
