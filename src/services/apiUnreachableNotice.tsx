import type { AxiosInstance, InternalAxiosRequestConfig } from 'axios';
import { toast } from 'sonner';
import i18n from '@/i18n';
import { MAIN_API } from '@/config/runtime';
import { MOVIX_ONLINE_URL } from '@/config/community';
import {
  describeRequestFailure,
  failureSummary,
  hostOf,
  isNoResponseError,
  type RequestFailureInfo,
} from '@/utils/requestFailure';

/**
 * Alerte globale « serveur injoignable » : quand les requêtes vers le
 * serveur Movix ne reçoivent plus de réponse (blocage FAI, bloqueur, VPN,
 * délai dépassé, hors ligne), un seul message dit pourquoi, avec la ligne
 * de détail, et renvoie vers movix.online (adresses à jour).
 *
 * Bruit évité :
 * - seulement le serveur Movix (pas TMDB ni les régies, souvent coupées
 *   par un bloqueur de pub sans gêner le site) ;
 * - au moins 2 échecs étalés sur 1 s (un seul raté isolé passe sous
 *   silence), sauf un délai dépassé qui compte tout de suite ;
 * - une réponse du serveur remet le compteur à zéro ;
 * - un message au plus toutes les 10 minutes.
 */

const THRESHOLD = 2;
const MIN_SPAN_MS = 1_000;
const RESET_MS = 30_000;
const COOLDOWN_MS = 10 * 60_000;
const TOAST_ID = 'movix-api-unreachable';

const startedAt = new WeakMap<object, number>();
let failures = 0;
let firstFailureAt = 0;
let lastFailureAt = 0;
let lastNoticeAt = 0;
const registered = new WeakSet<object>();

function apiHost(): string | null {
  return hostOf(MAIN_API);
}

function requestUrl(config: InternalAxiosRequestConfig | undefined): string | null {
  if (!config) return null;
  const url = config.url ?? '';
  if (/^https?:\/\//i.test(url)) return url;
  const base = config.baseURL ?? '';
  return base ? `${base.replace(/\/+$/, '')}/${url.replace(/^\/+/, '')}` : url || null;
}

function isLocalPage(): boolean {
  if (typeof window === 'undefined') return true;
  const h = window.location.hostname;
  return h === 'localhost' || h === '127.0.0.1' || h === '::1' || h.endsWith('.localhost');
}

function noticeTitle(info: RequestFailureInfo): string {
  if (info.cause === 'timeout') return i18n.t('requestFailure.timeoutTitle', 'Le serveur met trop de temps à répondre');
  if (info.cause === 'offline') return i18n.t('requestFailure.offlineTitle', 'Pas de connexion internet');
  return i18n.t('requestFailure.unreachableTitle', 'Serveur Movix injoignable');
}

function noticeText(info: RequestFailureInfo): string {
  if (info.cause === 'timeout') {
    return i18n.t('requestFailure.timeoutDesc', 'Le serveur est peut-être chargé, ou ta connexion est lente.');
  }
  if (info.cause === 'offline') {
    return i18n.t('requestFailure.offlineDesc', 'Ton appareil est hors ligne. Reconnecte-toi puis réessaie.');
  }
  return i18n.t('requestFailure.unreachableDesc', 'Aucune réponse de {{host}}. Souvent : ton fournisseur internet, un bloqueur de pub, un VPN ou un pare-feu bloque l’adresse.', {
    host: info.host ?? i18n.t('requestFailure.hostFallback', 'notre serveur'),
  });
}

function showNotice(info: RequestFailureInfo): void {
  const now = Date.now();
  if (now - lastNoticeAt < COOLDOWN_MS) return;
  lastNoticeAt = now;
  const site = MOVIX_ONLINE_URL.replace(/^https?:\/\//, '');
  toast.error(noticeTitle(info), {
    id: TOAST_ID,
    duration: 20_000,
    description: (
      <div className="space-y-1">
        <p>{noticeText(info)}</p>
        <p>{i18n.t('requestFailure.stillBlockedSite', 'Toujours bloqué ? Va sur {{site}}.', { site })}</p>
        <p className="break-all font-mono text-[11px] opacity-70">
          {i18n.t('requestFailure.detailLabel', 'Détail :')} {failureSummary(info, new Date())}
        </p>
      </div>
    ),
    action: {
      label: site,
      onClick: () => { window.open(MOVIX_ONLINE_URL, '_blank', 'noopener,noreferrer'); },
    },
  });
}

function onFailure(error: unknown): void {
  const err = error as { code?: unknown; config?: InternalAxiosRequestConfig } | null;
  if (!err || err.code === 'ERR_CANCELED' || !isNoResponseError(error)) return;
  const host = hostOf(requestUrl(err.config ?? undefined));
  const target = apiHost();
  if (!host || !target || host !== target) return;

  const begun = err.config ? startedAt.get(err.config) ?? null : null;
  const info = describeRequestFailure(error, begun, host);
  const now = Date.now();
  if (now - lastFailureAt > RESET_MS) {
    failures = 0;
  }
  if (failures === 0) firstFailureAt = now;
  failures += 1;
  lastFailureAt = now;

  const enough = info.cause === 'timeout' || info.cause === 'offline'
    || (failures >= THRESHOLD && now - firstFailureAt >= MIN_SPAN_MS);
  if (enough) showNotice(info);
}

/** Installe l'alerte sur une instance axios (une fois par instance). */
export function registerApiUnreachableNotice(instance: AxiosInstance): void {
  if (isLocalPage() || registered.has(instance)) return;
  registered.add(instance);
  instance.interceptors.request.use((config) => {
    startedAt.set(config, Date.now());
    return config;
  });
  instance.interceptors.response.use(
    (response) => {
      if (hostOf(requestUrl(response.config)) === apiHost()) failures = 0;
      return response;
    },
    (error) => {
      try {
        onFailure(error);
      } catch {
        // L'alerte ne doit jamais changer l'erreur reçue par l'appelant.
      }
      return Promise.reject(error);
    },
  );
}
