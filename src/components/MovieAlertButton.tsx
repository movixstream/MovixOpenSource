import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Bell, BellRing, Film, type LucideIcon } from 'lucide-react';
import { toast } from 'sonner';
import { AlertService } from '@/services/alertService';
import type { MovieAlertRelease, NotifyBeforeDays } from '@/types/alerts';
import type { MovieReleaseCatalog } from '@/types/movieRelease';
import { awaitedReleases, formatMovieReleaseDate, movieReleaseDays } from '@/utils/movieRelease';
import AlertMenu, { AlertOption } from './AlertMenu';

const DELAYS: NotifyBeforeDays[] = [0, 1, 7];

interface MovieAlertButtonProps {
  movieId: number;
  title: string;
  releases: MovieReleaseCatalog;
  renderTrigger: (button: { icon: LucideIcon; label: string; active: boolean; onClick: () => void }) => ReactNode;
}

/** « M'alerter » pour un film pas encore sorti, comme pour un épisode. Rien s'il n'y a plus de sortie à attendre. */
export default function MovieAlertButton({ movieId, title, releases, renderTrigger }: MovieAlertButtonProps) {
  const { t, i18n } = useTranslation();
  const [active, setActive] = useState(() => AlertService.getMovieAlert(movieId) !== null);
  const [open, setOpen] = useState(false);
  const now = new Date();
  const today = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((part) => String(part).padStart(2, '0')).join('-');
  const days = movieReleaseDays(releases);
  const awaited = awaitedReleases(days, today);
  const [chosen, setChosen] = useState<MovieAlertRelease | null>(null);
  const release = chosen && awaited.includes(chosen) ? chosen : awaited[0];
  // Une alerte posée se retire toujours, même si plus rien n'est attendu.
  if (!release && !active) return null;

  const toggle = () => {
    if (!active) {
      setOpen(true);
      return;
    }
    if (AlertService.removeAlert(`movie_${movieId}`)) setActive(false);
  };

  const confirm = (delay: NotifyBeforeDays) => {
    if (release && AlertService.addMovieAlert(movieId, title, release, days[release], delay)) {
      setActive(true);
      toast.success(t('alerts.movie.created'));
    }
    setOpen(false);
  };

  return (
    <>
      {renderTrigger({
        icon: active ? BellRing : Bell,
        label: t(active ? 'alerts.movie.active' : 'alerts.movie.create'),
        active,
        onClick: toggle,
      })}
      {release && (
        <AlertMenu isOpen={open} onClose={() => setOpen(false)} onConfirm={confirm} title={title} airDate={days[release]} delays={DELAYS}>
          <fieldset className="mb-6">
            <legend className="text-white font-medium mb-4 flex items-center gap-2">
              <Film className="w-4 h-4" aria-hidden="true" />
              {t('alerts.movie.which')}
            </legend>
            <div className="space-y-3">
              {awaited.map((value) => (
                <AlertOption
                  key={value}
                  name="movieRelease"
                  selected={value === release}
                  onSelect={() => setChosen(value)}
                  label={t(`alerts.movie.${value}`)}
                  hint={formatMovieReleaseDate(days[value], i18n.language) ?? t('alerts.dateUnknown')}
                />
              ))}
            </div>
          </fieldset>
        </AlertMenu>
      )}
    </>
  );
}
