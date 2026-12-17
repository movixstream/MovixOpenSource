import React from 'react';
import { Gauge, HelpCircle, Pause, Radio, ShieldAlert, Users, Zap } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import ReusableModal from './ui/reusable-modal';

interface WatchPartySyncInfoModalProps {
  isOpen: boolean;
  onClose: () => void;
}

const WatchPartySyncInfoModal: React.FC<WatchPartySyncInfoModalProps> = ({
  isOpen,
  onClose
}) => {
  const { t } = useTranslation();

  // Ce qui distingue les modes : ce qui se passe quand quelqu'un rame. Chaque
  // carte répond à une question, Fluide puis Synchro.
  const sections = [
    {
      icon: Zap,
      title: t('watchParty.syncHelpWhatChangesTitle'),
      items: [
        t('watchParty.syncHelpWhatChangesPro'),
        t('watchParty.syncHelpWhatChangesLossless'),
        t('watchParty.syncHelpWhatChangesClassic')
      ]
    },
    {
      icon: Gauge,
      title: t('watchParty.syncHelpLagTitle'),
      items: [
        t('watchParty.syncHelpLagPro'),
        t('watchParty.syncHelpLagLossless')
      ]
    },
    {
      icon: Pause,
      title: t('watchParty.syncHelpPersonalTitle'),
      items: [
        t('watchParty.syncHelpPersonalPro'),
        t('watchParty.syncHelpPersonalLossless')
      ]
    },
    {
      icon: Users,
      title: t('watchParty.syncHelpControlTitle'),
      items: [
        t('watchParty.syncHelpControlHostOnly'),
        t('watchParty.syncHelpControlDemocratic')
      ]
    },
    {
      icon: Radio,
      title: t('watchParty.syncHelpHostTitle'),
      items: [
        t('watchParty.syncHelpHostPanel'),
        t('watchParty.syncHelpHostSkip')
      ]
    },
    {
      icon: ShieldAlert,
      title: t('watchParty.syncHelpLimitsTitle'),
      items: [
        t('watchParty.syncHelpLimitsNetwork'),
        t('watchParty.syncHelpLimitsSource')
      ]
    }
  ];

  return (
    <ReusableModal
      isOpen={isOpen}
      onClose={onClose}
      title={t('watchParty.syncModeHelpTitle')}
      className="max-w-3xl"
    >
      <div className="space-y-6 text-white">
        <div className="rounded-2xl border border-red-500/20 bg-red-500/10 p-5">
          <div className="mb-2 flex items-center gap-2 text-red-200">
            <HelpCircle className="h-5 w-5" />
            <p className="text-sm font-semibold">{t('watchParty.syncModeHelpIntroTitle')}</p>
          </div>
          <p className="text-sm leading-6 text-red-100/85">
            {t('watchParty.syncModeHelpIntroBody')}
          </p>
        </div>

        <div className="grid gap-4 md:grid-cols-2">
          {sections.map(({ icon: Icon, title, items }) => (
            <div key={title} className="rounded-2xl border border-white/10 bg-white/5 p-5">
              <div className="mb-3 flex items-center gap-2 text-white">
                <Icon className="h-5 w-5 text-red-400" />
                <h4 className="font-semibold">{title}</h4>
              </div>
              <div className="space-y-2 text-sm leading-6 text-white/75">
                {items.map((item) => (
                  <p key={item}>{item}</p>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>
    </ReusableModal>
  );
};

export default WatchPartySyncInfoModal;
