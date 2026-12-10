// Détail sous un message d'échec de requête : une ligne technique à copier
// pour le staff, puis le recours si ça continue (movix.online liste les
// adresses à jour de Movix).

import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { MOVIX_ONLINE_URL } from '@/config/community';
import { copyText } from '@/utils/clipboard';
import { failureReport, failureSummary, type RequestFailureInfo } from '@/utils/requestFailure';

const FOCUS_RING = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/40 focus-visible:ring-offset-2 focus-visible:ring-offset-black';

interface RequestFailureDetailProps {
  info: RequestFailureInfo;
  /** Écran concerné, repris dans le texte copié (« historique »…). */
  context: string;
}

export default function RequestFailureDetail({ info, context }: RequestFailureDetailProps) {
  const { t } = useTranslation();
  // Heure de l'échec, figée au premier affichage de ce détail.
  const [at] = useState(() => new Date());
  const copy = async () => {
    if (await copyText(failureReport(info, at, context))) {
      toast.success(t('requestFailure.detailCopied', 'Détail copié'));
    }
  };
  const site = MOVIX_ONLINE_URL.replace(/^https?:\/\//, '');

  return (
    <div className="mt-3 space-y-1.5 text-xs text-white/45">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span>{t('requestFailure.detailLabel', 'Détail :')}</span>
        <code className="break-all font-mono">{failureSummary(info, at)}</code>
        <button
          type="button"
          onClick={() => { void copy(); }}
          className={`rounded underline underline-offset-2 transition-colors hover:text-white/75 ${FOCUS_RING}`}
        >
          {t('requestFailure.copyDetail', 'Copier le détail')}
        </button>
      </div>
      <p className="text-[13px] text-white/60">
        {t('requestFailure.stillBlocked', 'Toujours bloqué ? Va sur')}{' '}
        <a
          href={MOVIX_ONLINE_URL}
          target="_blank"
          rel="noopener noreferrer"
          className={`rounded font-medium text-white underline underline-offset-2 hover:text-white/80 ${FOCUS_RING}`}
        >
          {site}
        </a>
      </p>
    </div>
  );
}
