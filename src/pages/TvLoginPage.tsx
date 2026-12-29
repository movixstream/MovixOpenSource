import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { CheckCircle2, Loader2, RefreshCw, Smartphone, XCircle } from 'lucide-react';
import { broadcastAuthChange, persistTvLinkedSession } from '@/utils/accountAuth';
import { pollTvLink, startTvLink, type TvLinkStart } from '@/services/tvLinkService';

/**
 * Écran de connexion côté TV : affiche un QR code et un code à 5 caractères,
 * puis interroge /api/tv/link/poll jusqu'à ce qu'un téléphone déjà connecté
 * valide la liaison sur la page /tv du site.
 *
 * Remplace les identifiants OAuth et la phrase BIP39, inutilisables à la
 * télécommande. Contrat : app-tv/docs/plans/2026-10-15-phase4-liaison-compte.md.
 */

type Phase = 'loading' | 'waiting' | 'success' | 'expired' | 'error';

type QrCodeModule = {
  default: {
    toDataURL: (
      text: string,
      options: {
        width: number;
        margin: number;
        errorCorrectionLevel?: string;
        color: { dark: string; light: string };
      }
    ) => Promise<string>;
  };
};

// Un code expiré est renouvelé de lui-même, mais pas indéfiniment : une TV
// oubliée sur cet écran épuiserait la limite de débit de /start (10 / 10 min).
const MAX_AUTO_RENEWALS = 3;
// RFC 8623 §3.5 : sur slow_down, le client rallonge son intervalle de 5 s.
const SLOW_DOWN_STEP_MS = 5000;
const REDIRECT_DELAY_MS = 1200;

function formatCountdown(seconds: number): string {
  const safe = Math.max(0, seconds);
  const minutes = Math.floor(safe / 60);
  const rest = safe % 60;
  return `${minutes}:${rest.toString().padStart(2, '0')}`;
}

/** Lien à ouvrir sur le téléphone : celui du serveur, sinon l'origine courante. */
function verificationUrlFor(pairing: TvLinkStart): string {
  if (/^https?:\/\//i.test(pairing.verificationUrl)) return pairing.verificationUrl;
  return `${window.location.origin}/tv?code=${encodeURIComponent(pairing.userCode)}`;
}

function verificationDisplay(url: string): string {
  try {
    const parsed = new URL(url);
    return `${parsed.host}${parsed.pathname}`;
  } catch {
    return url;
  }
}

const TvLoginPage = () => {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [phase, setPhase] = useState<Phase>('loading');
  const [pairing, setPairing] = useState<TvLinkStart | null>(null);
  const [qrCodeUrl, setQrCodeUrl] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [secondsLeft, setSecondsLeft] = useState<number | null>(null);
  const renewals = useRef(0);

  const verificationUrl = pairing ? verificationUrlFor(pairing) : '';
  const verificationHost = verificationUrl ? verificationDisplay(verificationUrl) : '';

  useEffect(() => {
    let cancelled = false;
    let timer: number | undefined;

    const run = async () => {
      setPhase('loading');
      setPairing(null);
      setQrCodeUrl('');
      setSecondsLeft(null);

      let started: TvLinkStart;
      try {
        started = await startTvLink();
      } catch {
        if (!cancelled) setPhase('error');
        return;
      }
      if (cancelled) return;
      setPairing(started);
      setSecondsLeft(Math.max(0, Math.round(started.expiresIn)));
      setPhase('waiting');

      let intervalMs = Math.max(1, started.interval) * 1000;
      const tick = async () => {
        if (cancelled) return;
        try {
          const result = await pollTvLink(started.deviceCode);
          if (cancelled) return;

          if (result.status === 'approved') {
            try {
              persistTvLinkedSession(result);
            } catch (error) {
              console.error('[Movix TV] session persist failed', error);
              setPhase('error');
              return;
            }
            setPhase('success');
            // Ne pas diffuser l'événement d'auth avant la redirection : ProfileGate
            // passerait par son écran de chargement, démonterait cette page et
            // annulerait le minuteur. Le rechargement de `/` relira localStorage.
            // Minuteur non suivi par le nettoyage de l'effet, exprès.
            // replace : la touche Retour ne doit pas ramener sur cet écran.
            window.setTimeout(() => {
              broadcastAuthChange();
              window.location.replace('/');
            }, REDIRECT_DELAY_MS);
            return;
          }
          if (result.status === 'expired') {
            if (renewals.current < MAX_AUTO_RENEWALS) {
              renewals.current += 1;
              setAttempt((value) => value + 1);
            } else {
              setPhase('expired');
            }
            return;
          }
          if (result.status === 'slow_down') intervalMs += SLOW_DOWN_STEP_MS;
        } catch {
          // Réseau instable ou limite de débit : on retente au prochain tick.
        }
        timer = window.setTimeout(tick, intervalMs);
      };
      timer = window.setTimeout(tick, intervalMs);
    };

    void run();
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [attempt]);

  // Compte à rebours affiché à côté du code (le serveur reste la référence
  // pour l'expiration réelle : /poll renvoie `expired`).
  useEffect(() => {
    if (phase !== 'waiting' || !pairing) return undefined;
    const interval = window.setInterval(() => {
      setSecondsLeft((value) => (value !== null && value > 0 ? value - 1 : value));
    }, 1000);
    return () => window.clearInterval(interval);
  }, [phase, pairing]);

  // QR : lien direct vers la page de confirmation du site, code prérempli.
  useEffect(() => {
    if (!pairing) return undefined;
    let cancelled = false;
    (async () => {
      try {
        // @ts-expect-error -- qrcode est publié sans types et @types/qrcode n'est pas installé.
        const { default: QRCode } = (await import('qrcode')) as QrCodeModule;
        const url = await QRCode.toDataURL(verificationUrlFor(pairing), {
          width: 360,
          margin: 1,
          errorCorrectionLevel: 'M',
          color: { dark: '#0a0a0a', light: '#ffffff' },
        });
        if (!cancelled) setQrCodeUrl(url);
      } catch {
        // Sans QR, le code et l'adresse restent affichés.
      }
    })();
    return () => { cancelled = true; };
  }, [pairing]);

  const restart = () => {
    renewals.current = 0;
    setAttempt((value) => value + 1);
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-black px-8 py-16 text-white">
      <div className="w-full max-w-5xl rounded-3xl border border-white/10 bg-zinc-950/80 p-10 shadow-2xl lg:p-14">
        <div className="text-center">
          <h1 className="text-4xl font-bold tracking-tight">{t('tvLink.tv.title')}</h1>
          <p className="mt-3 text-lg text-zinc-400">{t('tvLink.tv.subtitle')}</p>
        </div>

        {phase === 'loading' && (
          <div className="mt-14 flex flex-col items-center gap-4 text-zinc-400" role="status">
            <Loader2 className="h-12 w-12 animate-spin" aria-hidden="true" />
            <p>{t('tvLink.tv.loading')}</p>
          </div>
        )}

        {phase === 'waiting' && pairing && (
          <div className="mt-12 flex flex-col items-center justify-center gap-10 lg:flex-row lg:items-center">
            <div className="flex h-72 w-72 shrink-0 items-center justify-center rounded-3xl bg-white p-5">
              {qrCodeUrl
                ? <img src={qrCodeUrl} alt={t('tvLink.tv.qrAlt')} className="h-full w-full" />
                : <Loader2 className="h-10 w-10 animate-spin text-zinc-400" aria-hidden="true" />}
            </div>

            <div className="text-center lg:text-left">
              <p className="flex items-center justify-center gap-3 text-xl text-zinc-200 lg:justify-start">
                <Smartphone className="h-7 w-7 shrink-0 text-purple-400" aria-hidden="true" />
                <span>{t('tvLink.tv.scanQr')}</span>
              </p>
              <p className="mt-4 text-base text-zinc-400">
                {t('tvLink.tv.orVisit')}{' '}
                <span className="font-mono text-base font-semibold text-white">{verificationHost}</span>
              </p>

              <div className="mt-6 flex items-center justify-center gap-3 lg:justify-start" aria-live="polite">
                {pairing.userCode.split('').map((char, index) => (
                  <span
                    key={`${pairing.userCode}-${index}`}
                    className="flex h-20 w-14 items-center justify-center rounded-xl border border-white/10 bg-white/[0.06] font-mono text-4xl font-bold text-white"
                  >
                    {char}
                  </span>
                ))}
              </div>

              {secondsLeft !== null && (
                <p className="mt-4 font-mono text-base text-zinc-400">
                  {t('tvLink.tv.expiresIn', { time: formatCountdown(secondsLeft) })}
                </p>
              )}

              <p className="mt-5 flex items-center justify-center gap-2 text-base text-zinc-400 lg:justify-start">
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                {t('tvLink.tv.waiting')}
              </p>
            </div>
          </div>
        )}

        {phase === 'success' && (
          <div role="status" className="mt-14 flex flex-col items-center gap-4">
            <CheckCircle2 className="h-16 w-16 text-emerald-400" aria-hidden="true" />
            <p className="text-2xl font-semibold">{t('tvLink.tv.success')}</p>
          </div>
        )}

        {(phase === 'expired' || phase === 'error') && (
          <div role="alert" className="mt-14 flex flex-col items-center gap-5">
            <XCircle className="h-16 w-16 text-red-400" aria-hidden="true" />
            <p className="text-2xl">
              {phase === 'expired' ? t('tvLink.tv.expired') : t('tvLink.tv.error')}
            </p>
            <div className="flex flex-wrap items-center justify-center gap-4">
              <button
                type="button"
                autoFocus
                onClick={restart}
                className="inline-flex items-center gap-2 rounded-xl bg-purple-600 px-6 py-3 text-base font-semibold text-white transition-colors hover:bg-purple-500"
              >
                <RefreshCw className="h-5 w-5" aria-hidden="true" />
                {t('tvLink.tv.newCode')}
              </button>
              <button
                type="button"
                onClick={() => navigate('/')}
                className="rounded-xl border border-white/15 px-6 py-3 text-base font-medium text-zinc-200 transition-colors hover:bg-white/5"
              >
                {t('tvLink.tv.backHome')}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export default TvLoginPage;
