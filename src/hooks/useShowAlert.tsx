import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Bell, BellRing } from 'lucide-react';
import { toast } from 'sonner';
import AlertMenu from '@/components/AlertMenu';
import { AlertService } from '@/services/alertService';
import type { NotifyBeforeDays } from '@/types/alerts';
import { nextEpisodeOf, showAlertId } from '@/utils/releaseAlerts';

const DELAYS: NotifyBeforeDays[] = [0, 1, 7];

type Show = { name?: string; status?: string } & Parameters<typeof nextEpisodeOf>[0];

/**
 * « M'alerter » pour toute une série. Un seul état pour le bouton de la fiche et celui de la barre du haut.
 * `button` vaut null pour une série terminée ou annulée sans alerte ; une alerte posée se retire toujours.
 */
export function useShowAlert(showId: number, show: Show | null) {
  const { t } = useTranslation();
  const id = showAlertId(showId);
  const [active, setActive] = useState(false);
  const [open, setOpen] = useState(false);
  useEffect(() => setActive(id in AlertService.getShowAlerts()), [id]);

  if (!show || (!active && (show.status === 'Ended' || show.status === 'Canceled'))) return { button: null, menu: null };
  const next = nextEpisodeOf(show);
  const title = show.name || '';
  const detail = [t('alerts.show.all'), next && t('alerts.show.next', { season: next.season, episode: next.episode })].filter(Boolean).join(' · ');

  const confirm = (delay: NotifyBeforeDays) => {
    if (AlertService.addShowAlert(showId, title, next, delay)) {
      setActive(true);
      toast.success(t('alerts.movie.created'));
    }
    setOpen(false);
  };

  return {
    button: {
      icon: active ? BellRing : Bell,
      label: t(active ? 'alerts.movie.active' : 'alerts.movie.create'),
      active,
      'aria-pressed': active,
      onClick: () => {
        if (!active) setOpen(true);
        else if (AlertService.removeAlert(id)) setActive(false);
      },
    },
    menu: <AlertMenu isOpen={open} onClose={() => setOpen(false)} onConfirm={confirm} title={title} detail={detail} airDate={next?.airDate ?? null} delays={DELAYS} />,
  };
}
