// Liaison d'une télé (appli Movix TV) au compte connecté sur le site.
// Contrat : app-tv/docs/plans/2026-10-15-phase4-liaison-compte.md
// - GET  /api/tv/link/info?code=K7P2Q            → { deviceName, expiresIn }
// - POST /api/tv/link/confirm { userCode, profileId } → { ok, deviceName }
// Les deux routes demandent le JWT du site (Bearer), comme les autres appels
// authentifiés.

const MAIN_API = import.meta.env.VITE_MAIN_API;

/** Alphabet des codes télé : pas de 0/O ni de 1/I/L, pour éviter les confusions. */
export const TV_CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const TV_CODE_LENGTH = 5;

const TV_CODE_CHARS = new Set(TV_CODE_ALPHABET.split(''));

export type TvLinkErrorCode =
  | 'code_invalid'
  | 'profile_not_owned'
  | 'too_many_attempts'
  | 'unauthorized'
  | 'network'
  | 'unknown';

export class TvLinkError extends Error {
  code: TvLinkErrorCode;
  status?: number;

  constructor(code: TvLinkErrorCode, status?: number) {
    super(code);
    this.name = 'TvLinkError';
    this.code = code;
    this.status = status;
  }
}

export interface TvLinkInfo {
  deviceName: string;
  expiresIn: number;
}

export interface TvLinkConfirmResult {
  ok: true;
  deviceName: string;
}

/**
 * Garde seulement les caractères valides, en majuscules, coupés à 5.
 * Accepte aussi un lien complet collé (`…/tv?code=K7P2Q`).
 */
export function sanitizeTvCode(raw: string): string {
  if (!raw) return '';
  let source = raw;
  const fromUrl = raw.match(/[?&]code=([^&#\s]+)/i);
  if (fromUrl) source = fromUrl[1];
  let result = '';
  for (const char of source.toUpperCase()) {
    if (TV_CODE_CHARS.has(char)) {
      result += char;
      if (result.length === TV_CODE_LENGTH) break;
    }
  }
  return result;
}

export function isCompleteTvCode(code: string): boolean {
  return code.length === TV_CODE_LENGTH && sanitizeTvCode(code) === code;
}

function getAuthToken(): string | null {
  try {
    return localStorage.getItem('auth_token');
  } catch {
    return null;
  }
}

function toTvLinkError(status: number, payload: { error?: unknown } | null): TvLinkError {
  const apiError = typeof payload?.error === 'string' ? payload.error : '';
  if (status === 401) return new TvLinkError('unauthorized', status);
  if (status === 404 || apiError === 'code_invalid') return new TvLinkError('code_invalid', status);
  if (status === 403 || apiError === 'profile_not_owned') return new TvLinkError('profile_not_owned', status);
  if (status === 429) return new TvLinkError('too_many_attempts', status);
  return new TvLinkError('unknown', status);
}

async function requestTvLink<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = getAuthToken();
  if (!token) throw new TvLinkError('unauthorized');

  const headers = new Headers(init.headers);
  headers.set('Authorization', `Bearer ${token}`);

  let response: Response;
  try {
    response = await fetch(`${MAIN_API}${path}`, { ...init, headers });
  } catch {
    throw new TvLinkError('network');
  }

  const payload = await response.json().catch(() => null) as ({ error?: unknown } & Record<string, unknown>) | null;
  if (!response.ok) throw toTvLinkError(response.status, payload);
  return (payload ?? {}) as T;
}

export async function getTvLinkInfo(code: string, signal?: AbortSignal): Promise<TvLinkInfo> {
  const data = await requestTvLink<Partial<TvLinkInfo>>(
    `/api/tv/link/info?code=${encodeURIComponent(code)}`,
    { signal },
  );
  return {
    deviceName: typeof data.deviceName === 'string' && data.deviceName.trim() ? data.deviceName.trim() : '',
    expiresIn: typeof data.expiresIn === 'number' && Number.isFinite(data.expiresIn) ? data.expiresIn : 0,
  };
}

export async function confirmTvLink(userCode: string, profileId: string): Promise<TvLinkConfirmResult> {
  const data = await requestTvLink<Partial<TvLinkConfirmResult>>('/api/tv/link/confirm', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ userCode, profileId }),
  });
  if (!data.ok) throw new TvLinkError('unknown');
  return {
    ok: true,
    deviceName: typeof data.deviceName === 'string' ? data.deviceName : '',
  };
}

// ─── Côté télé : demande de liaison puis attente de confirmation ────────────
// Contrat : app-tv/docs/plans/2026-10-15-phase4-liaison-compte.md
// - POST /api/tv/link/start { deviceName?, clientId } → { deviceCode, userCode, ... }
// - POST /api/tv/link/poll  { deviceCode } → statut, puis le jeton une seule fois.
// Ces deux routes sont publiques (sans Bearer) : la télé n'a pas encore de compte.

export interface TvLinkStart {
  deviceCode: string;
  userCode: string;
  verificationUrl: string;
  expiresIn: number;
  interval: number;
}

export interface TvLinkProfile {
  id: string;
  name: string;
  avatar: string | null;
  ageRestriction: number;
}

export interface TvLinkVip {
  active: boolean;
  expiresAt: string | number | null;
  accessKey: string | null;
}

export type TvLinkPollResult =
  | { status: 'pending' | 'slow_down' | 'expired' }
  | {
      status: 'approved';
      token: string;
      userType: 'oauth' | 'bip39';
      userId: string;
      profileId: string;
      profile: TvLinkProfile | null;
      vip: TvLinkVip | null;
    };

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : null;
}

/** UUID v4 ; `crypto.randomUUID` n'existe pas dans Chromium 68. */
export function createTvLinkClientId(): string {
  const cryptoApi = typeof crypto !== 'undefined' ? crypto : null;
  if (cryptoApi && typeof cryptoApi.getRandomValues === 'function') {
    const bytes = new Uint8Array(16);
    cryptoApi.getRandomValues(bytes);
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (char) => {
    const rand = Math.floor(Math.random() * 16);
    const value = char === 'x' ? rand : (rand & 0x3) | 0x8;
    return value.toString(16);
  });
}

export async function startTvLink(deviceName = 'Movix TV'): Promise<TvLinkStart> {
  let response: Response;
  try {
    response = await fetch(`${MAIN_API}/api/tv/link/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ deviceName, clientId: createTvLinkClientId() }),
    });
  } catch {
    throw new TvLinkError('network');
  }

  const payload = asRecord(await response.json().catch(() => null));
  if (!response.ok) throw toTvLinkError(response.status, payload);

  const deviceCode = typeof payload?.deviceCode === 'string' ? payload.deviceCode : '';
  const rawUserCode = typeof payload?.userCode === 'string' ? payload.userCode : '';
  const userCode = sanitizeTvCode(rawUserCode);
  if (!deviceCode || !isCompleteTvCode(userCode)) throw new TvLinkError('unknown', response.status);

  const expiresIn = typeof payload?.expiresIn === 'number' && Number.isFinite(payload.expiresIn) && payload.expiresIn > 0
    ? payload.expiresIn
    : 600;
  const interval = typeof payload?.interval === 'number' && Number.isFinite(payload.interval) && payload.interval > 0
    ? payload.interval
    : 5;
  return {
    deviceCode,
    userCode,
    verificationUrl: typeof payload?.verificationUrl === 'string' ? payload.verificationUrl : '',
    expiresIn,
    interval,
  };
}

export async function pollTvLink(deviceCode: string): Promise<TvLinkPollResult> {
  let response: Response;
  try {
    response = await fetch(`${MAIN_API}/api/tv/link/poll`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ deviceCode }),
    });
  } catch {
    throw new TvLinkError('network');
  }

  const payload = asRecord(await response.json().catch(() => null));
  if (!response.ok) throw toTvLinkError(response.status, payload);

  const status = payload?.status;
  if (status === 'pending' || status === 'slow_down' || status === 'expired') {
    return { status };
  }
  if (status !== 'approved') throw new TvLinkError('unknown', response.status);

  const token = typeof payload?.token === 'string' ? payload.token : '';
  const userIdValue = payload?.userId;
  const userId = typeof userIdValue === 'string' || typeof userIdValue === 'number' ? String(userIdValue) : '';
  if (!token || !userId) throw new TvLinkError('unknown', response.status);

  const rawProfile = asRecord(payload?.profile);
  const profile: TvLinkProfile | null = rawProfile
    ? {
        id: typeof rawProfile.id === 'string' ? rawProfile.id : '',
        name: typeof rawProfile.name === 'string' ? rawProfile.name : '',
        avatar: typeof rawProfile.avatar === 'string' && rawProfile.avatar ? rawProfile.avatar : null,
        ageRestriction: typeof rawProfile.ageRestriction === 'number' && Number.isFinite(rawProfile.ageRestriction)
          ? rawProfile.ageRestriction
          : 0,
      }
    : null;

  const rawVip = asRecord(payload?.vip);
  const vip: TvLinkVip | null = rawVip
    ? {
        active: rawVip.active === true,
        expiresAt: typeof rawVip.expiresAt === 'string' || typeof rawVip.expiresAt === 'number' ? rawVip.expiresAt : null,
        accessKey: typeof rawVip.accessKey === 'string' && rawVip.accessKey ? rawVip.accessKey : null,
      }
    : null;

  const profileId = typeof payload?.profileId === 'string' ? payload.profileId : (profile?.id ?? '');
  return {
    status: 'approved',
    token,
    userType: payload?.userType === 'bip39' ? 'bip39' : 'oauth',
    userId,
    profileId,
    profile,
    vip,
  };
}
