import { WifiOff } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { EmptyState } from '@/components/profile/ui';

/** Fiche qui n'a pas pu être chargée. */
export function DetailsLoadError({ message, onRetry }: { message: string; onRetry: () => void }) {
  const { t } = useTranslation();
  return (
    <div className="min-h-screen bg-black px-4 pt-32" role="alert">
      <div className="mx-auto max-w-4xl">
        <EmptyState
          icon={<WifiOff />}
          title={message}
          description={t('common.checkConnection')}
          action={{ label: t('common.retry'), onClick: onRetry }}
        />
      </div>
    </div>
  );
}
