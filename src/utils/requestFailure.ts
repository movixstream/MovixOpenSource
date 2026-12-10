// Diagnostic d'une requête qui a échoué : cause probable, code, hôte et
// durée, pour dire à l'utilisateur ce qui se passe et lui donner une ligne
// à copier pour le staff. Partagé par l'onglet Historique et l'alerte
// globale « serveur injoignable » (services/apiUnreachableNotice.ts).

/**
 * Cause probable d'un échec :
 * - timeout : le serveur n'a pas répondu dans le délai ;
 * - offline : l'appareil se dit hors ligne (navigator.onLine) ;
 * - no_response : aucune réponse lisible (adresse bloquée par le FAI, un
 *   bloqueur ou un VPN, DNS, certificat, page Cloudflare sans CORS…) ;
 * - http : le serveur a répondu avec une erreur (status rempli) ;
 * - bad_response : réponse 200 mais illisible.
 */
export type RequestFailureCause = 'timeout' | 'offline' | 'no_response' | 'http' | 'bad_response';

export interface RequestFailureInfo {
  cause: RequestFailureCause;
  /** Code HTTP de la réponse, null sans réponse. */
  status: number | null;
  /** Code d'erreur axios (ERR_NETWORK, ECONNABORTED…) ou code JSON du serveur. */
  code: string | null;
  /** Hôte visé (sans chemin ni paramètres), null s'il est inconnu. */
  host: string | null;
  /** Temps écoulé avant l'échec en millisecondes, null s'il est inconnu. */
  elapsedMs: number | null;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/** Hôte d'une adresse (absolue, ou relative à la page), null si illisible. */
export function hostOf(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const base = typeof window !== 'undefined' ? window.location.href : 'http://localhost/';
    return new URL(url, base).host || null;
  } catch {
    return null;
  }
}

function deviceOffline(): boolean {
  return typeof navigator !== 'undefined' && navigator.onLine === false;
}

/** true si l'erreur n'a reçu aucune réponse HTTP (réseau, blocage, délai). */
export function isNoResponseError(error: unknown): boolean {
  return Boolean(error) && !(isObject(error) && isObject(error.response));
}

/**
 * Détail d'une erreur axios (ou d'une Error quelconque).
 * @param startedAt `Date.now()` au départ de la requête, si connu
 * @param host hôte visé, si connu
 */
export function describeRequestFailure(error: unknown, startedAt: number | null, host: string | null): RequestFailureInfo {
  const elapsedMs = startedAt === null ? null : Math.max(0, Math.round(Date.now() - startedAt));
  const axiosCode = isObject(error) && typeof error.code === 'string' && error.code ? error.code : null;
  const response = isObject(error) && isObject(error.response) ? error.response : null;
  if (response) {
    const status = typeof response.status === 'number' ? response.status : null;
    const serverCode = isObject(response.data) && typeof response.data.code === 'string' && response.data.code
      ? response.data.code
      : null;
    return { cause: 'http', status, code: serverCode ?? axiosCode, host, elapsedMs };
  }
  const message = error instanceof Error ? error.message : '';
  const timedOut = axiosCode === 'ECONNABORTED' || axiosCode === 'ETIMEDOUT' || /timeout/i.test(message);
  const cause: RequestFailureCause = timedOut ? 'timeout' : deviceOffline() ? 'offline' : 'no_response';
  return { cause, status: null, code: axiosCode, host, elapsedMs };
}

/** Ligne courte : « ERR_NETWORK · api.exemple · 5,0 s · 21:40 ». */
export function failureSummary(info: RequestFailureInfo, at: Date): string {
  const parts = [
    info.code ?? (info.status ? `HTTP ${info.status}` : info.cause),
    info.status && info.code ? `HTTP ${info.status}` : null,
    info.host,
    info.elapsedMs === null ? null : `${(info.elapsedMs / 1000).toFixed(1)} s`,
    at.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
  ];
  return parts.filter(Boolean).join(' · ');
}

/** Texte complet à copier pour le staff (heure exacte, état en ligne, navigateur). */
export function failureReport(info: RequestFailureInfo, at: Date, context: string): string {
  const lines = [
    `Movix · ${context} · ${info.cause}`,
    failureSummary(info, at),
    at.toISOString(),
    typeof navigator !== 'undefined' ? `online=${String(navigator.onLine)} · ${navigator.userAgent}` : '',
  ];
  return lines.filter(Boolean).join('\n');
}
