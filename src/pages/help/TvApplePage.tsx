import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { Tv2, WifiOff, TimerOff, LayoutList } from 'lucide-react';
import TutoLayout, { TutoSection } from '../../components/TutoLayout';
import TutoLink from '../../components/TutoLink';
import TutoExternalLink from '../../components/TutoExternalLink';
import { ATVLOADLY_URL, TV_APP_APPLE_URL } from '@/config/tvApp';

const TvApplePage: React.FC = () => {
  const { t } = useTranslation();

  useEffect(() => {
    document.title = `${t('help.tvApple.title')} — Movix`;
  }, [t]);

  const sections: TutoSection[] = [
    {
      kind: 'text',
      bodyKey: 'help.tvApple.introBody',
      components: {
        1: <TutoExternalLink href={ATVLOADLY_URL} />,
        2: <TutoLink to="/app-tv" />,
      },
    },
    { kind: 'text', titleKey: 'help.tvApple.beforeTitle', bodyKey: 'help.tvApple.beforeBody' },
    {
      kind: 'steps',
      titleKey: 'help.tvApple.installTitle',
      stepKeys: [
        'help.tvApple.step1',
        'help.tvApple.step2',
        'help.tvApple.step3',
        'help.tvApple.step4',
        'help.tvApple.step5',
        'help.tvApple.step6',
      ],
      components: {
        1: <TutoExternalLink href={ATVLOADLY_URL} />,
        2: <TutoLink to="/app-tv#relier" />,
        4: <TutoExternalLink href={TV_APP_APPLE_URL} />,
      },
    },
    { kind: 'text', titleKey: 'help.tvApple.keepTitle', bodyKey: 'help.tvApple.keepBody' },
    {
      kind: 'text',
      titleKey: 'help.tvApple.updateTitle',
      bodyKey: 'help.tvApple.updateBody',
      components: {
        4: <TutoExternalLink href={TV_APP_APPLE_URL} />,
      },
    },
    { kind: 'text', titleKey: 'help.tvApple.troubleTitle', bodyKey: 'help.tvApple.troubleIntro' },
    {
      kind: 'causes',
      causes: [
        {
          icon: <WifiOff className="w-5 h-5" />,
          titleKey: 'help.tvApple.causeFindTitle',
          bodyKey: 'help.tvApple.causeFindBody',
        },
        {
          icon: <TimerOff className="w-5 h-5" />,
          titleKey: 'help.tvApple.causeGoneTitle',
          bodyKey: 'help.tvApple.causeGoneBody',
        },
        {
          icon: <LayoutList className="w-5 h-5" />,
          titleKey: 'help.tvApple.causeTopTitle',
          bodyKey: 'help.tvApple.causeTopBody',
        },
      ],
    },
  ];

  return (
    <TutoLayout
      icon={<Tv2 className="w-10 h-10 text-blue-400" />}
      title={t('help.tvApple.title')}
      heroSub={t('help.tvApple.heroSub')}
      sections={sections}
    />
  );
};

export default TvApplePage;
