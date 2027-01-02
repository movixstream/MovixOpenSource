import { DETAILS_GRID } from '@/components/details/layout';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowLeft, Bell } from 'lucide-react';
import { PrefetchLink as Link } from '@/routing/PrefetchLink';
import AlertsTab from '@/components/profile/AlertsTab';
import SEO from '../components/SEO';

/** « Mes alertes » hors du profil : la même liste que son onglet. */
const AlertsPage = () => {
  const { t } = useTranslation();
  const [count, setCount] = useState(0);

  return (
    <div className="min-h-screen bg-black text-white">
      <SEO
        title={t('alerts.seoTitle')}
        description={t('alerts.seoDescription')}
      />

      <div className={`${DETAILS_GRID} py-8`}>
        <div className="flex items-center gap-4 mb-8">
          <Link
            to="/"
            aria-label={t('common.back')}
            className="p-2 hover:bg-white/10 rounded-lg transition-colors"
          >
            <ArrowLeft className="w-6 h-6" />
          </Link>
          <div className="flex items-center gap-3">
            <div className="p-3 bg-white/10 rounded-xl">
              <Bell className="w-8 h-8 text-red-400" />
            </div>
            <div>
              <h1 className="text-3xl font-bold">{t('alerts.myAlerts')}</h1>
              <p className="text-gray-400">
                {t('alerts.alertsConfigured', { count })}
              </p>
            </div>
          </div>
        </div>

        <AlertsTab onCountChange={setCount} />
      </div>
    </div>
  );
};

export default AlertsPage;
