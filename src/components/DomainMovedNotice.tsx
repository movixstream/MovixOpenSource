import { useEffect, useState } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import { Globe } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { MOVIX_ONLINE_URL } from '@/config/community';

// Paramètre posé par la redirection d'un ancien domaine (ex. règle Cloudflare
// movix.paris → movix.ninja/?redirectfromblacklisteddomain=movix.paris).
// On prévient la personne que l'ancienne adresse est morte, on lui donne
// celle où elle est, et movix.online pour les prochaines.
export const DOMAIN_MOVED_PARAM = 'redirectfromblacklisteddomain';

const HOSTNAME_RE = /^(?=.{3,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

/** Lit l'ancien domaine dans l'URL ; null s'il est absent, invalide ou identique à l'actuel. */
export const readMovedFromDomain = (search: string, currentHost: string): string | null => {
  const raw = new URLSearchParams(search).get(DOMAIN_MOVED_PARAM);
  if (!raw) return null;
  const host = raw.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/[/?#].*$/, '').replace(/^www\./, '');
  if (!HOSTNAME_RE.test(host)) return null;
  if (host === currentHost.toLowerCase().replace(/^www\./, '')) return null;
  return host;
};

const strong = <strong className="font-semibold text-white" />;

const DomainMovedNotice: React.FC = () => {
  const { t } = useTranslation();
  const [oldDomain, setOldDomain] = useState<string | null>(null);
  // `open` séparé du domaine : fermer passe open à false sans démonter,
  // pour que Radix joue l'animation de sortie (fondu + zoom) du Dialog.
  const [open, setOpen] = useState(false);
  const currentDomain = typeof window !== 'undefined' ? window.location.hostname.replace(/^www\./, '') : '';

  useEffect(() => {
    const url = new URL(window.location.href);
    if (!url.searchParams.has(DOMAIN_MOVED_PARAM)) return;
    const moved = readMovedFromDomain(url.search, url.hostname);
    setOldDomain(moved);
    setOpen(!!moved);
    // Retire le paramètre pour qu'un favori ou un partage ne rouvre pas la fenêtre.
    url.searchParams.delete(DOMAIN_MOVED_PARAM);
    window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash);
  }, []);

  if (!oldDomain) return null;

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="max-w-md">
        <DialogTitle>{t('domainMoved.title')}</DialogTitle>
        <DialogDescription asChild>
          <div className="space-y-3 text-sm leading-relaxed text-white/75">
            <p>
              <Trans i18nKey="domainMoved.body" values={{ oldDomain }} components={{ 1: strong }} />
            </p>
            <p>
              <Trans i18nKey="domainMoved.useThis" values={{ currentDomain }} components={{ 1: strong }} />
            </p>
            <p>
              <Trans i18nKey="domainMoved.online" components={{ 1: strong }} />
            </p>
          </div>
        </DialogDescription>
        <div className="mt-2 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <a
            href={MOVIX_ONLINE_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center justify-center gap-2 rounded-[14px] border border-white/20 bg-white/10 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-white/20"
          >
            <Globe className="h-4 w-4" aria-hidden="true" />
            {t('domainMoved.openOnline')}
          </a>
          <button
            type="button"
            onClick={() => setOpen(false)}
            className="inline-flex items-center justify-center rounded-[14px] bg-red-600 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-red-700"
          >
            {t('domainMoved.ok')}
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
};

export default DomainMovedNotice;
