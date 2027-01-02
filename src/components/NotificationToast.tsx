import { useEffect } from 'react';
import { toast } from 'sonner';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/profile/ui';
import type { NotificationToastProps } from '../types/alerts';

const TOAST_ID = 'episode-alert';
const VISIBLE_MS = 15000;

/** Sortie d'un épisode ou d'un film : notification commune du site. La fermer ou la laisser partir vaut « Plus tard ». */
const NotificationToast = ({ notification, others, onDismiss, onGoToShow, onRemindLater }: NotificationToastProps) => {
  const { t, i18n } = useTranslation();

  useEffect(() => {
    const act = (action: () => void) => () => {
      action();
      toast.dismiss(TOAST_ID);
    };
    const date = new Date(notification.airDate).toLocaleDateString(i18n.language, {
      weekday: 'long', month: 'long', day: 'numeric',
    });
    toast.info([
      notification.message,
      others > 0 && t('alerts.notification.others', { count: others }),
    ].filter(Boolean).join(' '), {
      id: TOAST_ID,
      duration: VISIBLE_MS,
      onAutoClose: onRemindLater,
      onDismiss: onRemindLater,
      description: (
        <>
          <p>{t('alerts.airsOn', { date })}</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button variant="default" size="sm" onClick={act(onGoToShow)}>{t(notification.isMovie ? 'alerts.viewMovie' : 'alerts.viewShow')}</Button>
            <Button size="sm" onClick={act(onRemindLater)}>{t('common.later')}</Button>
            <Button size="sm" onClick={act(onDismiss)} title={t('notifications.ignorePermanently')}>{t('common.ignore')}</Button>
          </div>
        </>
      ),
    });
    // Une notification par sortie : le composant est remonté (`key`) quand elle change.
  }, []);

  return null;
};

export default NotificationToast;
