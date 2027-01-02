import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { MonitorPlay, WifiOff, TimerOff } from 'lucide-react';
import TutoLayout, { TutoSection } from '../../components/TutoLayout';
import TutoLink from '../../components/TutoLink';
import TutoExternalLink from '../../components/TutoExternalLink';
import { DEV_MANAGER_URL, LG_DEVELOPER_URL, TV_APP_LG_URL } from '@/config/tvApp';

const TvLgPage: React.FC = () => {
  const { t } = useTranslation();

  useEffect(() => {
    document.title = `${t('help.tvLg.title')} — Movix`;
  }, [t]);

  const sections: TutoSection[] = [
    {
      kind: 'text',
      bodyKey: 'help.tvLg.introBody',
      components: {
        1: <TutoExternalLink href={DEV_MANAGER_URL} />,
        2: <TutoLink to="/app-tv" />,
      },
    },
    { kind: 'text', titleKey: 'help.tvLg.beforeTitle', bodyKey: 'help.tvLg.beforeBody' },
    {
      kind: 'steps',
      titleKey: 'help.tvLg.installTitle',
      stepKeys: [
        'help.tvLg.step1',
        'help.tvLg.step2',
        'help.tvLg.step3',
        'help.tvLg.step4',
        'help.tvLg.step5',
        'help.tvLg.step6',
        'help.tvLg.step7',
        'help.tvLg.step8',
      ],
      components: {
        1: <TutoExternalLink href={DEV_MANAGER_URL} />,
        2: <TutoLink to="/app-tv#relier" />,
        3: <TutoExternalLink href={LG_DEVELOPER_URL} />,
        4: <TutoExternalLink href={TV_APP_LG_URL} />,
      },
    },
    { kind: 'text', titleKey: 'help.tvLg.keepTitle', bodyKey: 'help.tvLg.keepBody' },
    {
      kind: 'text',
      titleKey: 'help.tvLg.updateTitle',
      bodyKey: 'help.tvLg.updateBody',
      components: {
        4: <TutoExternalLink href={TV_APP_LG_URL} />,
      },
    },
    { kind: 'text', titleKey: 'help.tvLg.troubleTitle', bodyKey: 'help.tvLg.troubleIntro' },
    {
      kind: 'causes',
      causes: [
        {
          icon: <WifiOff className="w-5 h-5" />,
          titleKey: 'help.tvLg.causeConnectTitle',
          bodyKey: 'help.tvLg.causeConnectBody',
        },
        {
          icon: <TimerOff className="w-5 h-5" />,
          titleKey: 'help.tvLg.causeGoneTitle',
          bodyKey: 'help.tvLg.causeGoneBody',
        },
      ],
    },
  ];

  return (
    <TutoLayout
      icon={<MonitorPlay className="w-10 h-10 text-red-400" />}
      title={t('help.tvLg.title')}
      heroSub={t('help.tvLg.heroSub')}
      sections={sections}
    />
  );
};

export default TvLgPage;
