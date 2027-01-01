import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { PrefetchLink as Link } from '@/routing/PrefetchLink';
import { ABOUT_CONTAINER } from './aboutLayout';

// Vodix, notre lecteur : un même film montré à trois étapes (reçu, encodage,
// en ligne). La ligne du milieu se termine d'un clic.

const INTERSTELLAR_ID = '157336';

const Poster: React.FC<{ src: string | null }> = ({ src }) => (
  src
    ? <img src={src} alt="" width={48} height={72} loading="lazy" decoding="async" className="h-[72px] w-12 rounded object-cover" />
    : <span className="block h-[72px] w-12 rounded bg-[#0b1020]" />
);

const Row: React.FC<{ poster: string | null; children: React.ReactNode; action: React.ReactNode }> = ({ poster, children, action }) => (
  <div className="grid grid-cols-[48px_minmax(0,1fr)_auto] items-center gap-3.5 rounded-xl border border-white/10 bg-[#141414] px-3.5 py-3 text-sm">
    <Poster src={poster} />
    <div className="min-w-0">
      <b className="text-base">Interstellar</b>
      {children}
    </div>
    {action}
  </div>
);

const Bar: React.FC<{ value: number; red?: boolean }> = ({ value, red }) => (
  <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-[#262626]">
    <div
      className={`h-full rounded-full transition-[width] duration-700 ease-out motion-reduce:transition-none ${red ? 'bg-red-600' : 'bg-zinc-400'}`}
      style={{ width: `${value}%` }}
    />
  </div>
);

const AboutVodix: React.FC<{ posterUrl: string | null }> = ({ posterUrl }) => {
  const { t } = useTranslation();
  const [finished, setFinished] = useState(false);

  const steps = [
    {
      label: t('whatIsMovix.vodix.steps.received'),
      on: false,
      row: (
        <Row poster={posterUrl} action={<span className="text-[13px] text-zinc-400">{t('whatIsMovix.vodix.queued')}</span>}>
          <p className="text-[13px] text-zinc-400">{t('whatIsMovix.vodix.receivedMeta')}</p>
          <Bar value={100} />
        </Row>
      ),
    },
    {
      label: finished ? t('whatIsMovix.vodix.steps.online') : t('whatIsMovix.vodix.steps.encoding'),
      on: finished,
      row: (
        <Row
          poster={posterUrl}
          action={(
            <button
              type="button"
              onClick={() => setFinished((value) => !value)}
              className="h-9 whitespace-nowrap rounded-full border border-white/15 px-3.5 text-sm font-medium transition-colors hover:bg-white/10 active:scale-[0.97]"
            >
              {finished ? t('whatIsMovix.vodix.replay') : t('whatIsMovix.vodix.finish')}
            </button>
          )}
        >
          <p className="text-[13px] text-zinc-400" aria-live="polite">
            {finished ? t('whatIsMovix.vodix.doneMeta') : t('whatIsMovix.vodix.encodingMeta', { percent: 72 })}
          </p>
          <Bar value={finished ? 100 : 72} red />
        </Row>
      ),
    },
    {
      label: t('whatIsMovix.vodix.steps.online'),
      on: true,
      row: (
        <Row
          poster={posterUrl}
          action={(
            <Link
              to={`/watch/movie/${INTERSTELLAR_ID}`}
              className="inline-flex h-9 items-center rounded-[14px] bg-red-600 px-4 text-sm font-semibold text-white transition-colors hover:bg-red-700 active:scale-[0.97]"
            >
              {t('whatIsMovix.radar.watch')}
            </Link>
          )}
        >
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            {['2160p', 'HDR', 'VF', 'VO', t('whatIsMovix.vodix.subtitles')].map((badge, index) => (
              <span
                key={badge}
                className={`rounded px-1.5 py-0.5 text-xs font-semibold ${index === 0 ? 'bg-white text-black' : 'bg-[#262626]'}`}
              >
                {badge}
              </span>
            ))}
          </div>
        </Row>
      ),
    },
  ];

  return (
    <section id="vodix" className="scroll-mt-24 py-20 md:py-28 lg:py-40">
      <div className={ABOUT_CONTAINER}>
        <div className="mx-auto mb-14 max-w-[640px] md:max-w-[852px] md:pl-[212px]">
          <h2 className="text-3xl font-bold leading-tight tracking-tight sm:text-4xl lg:text-[44px]">{t('whatIsMovix.vodix.title')}</h2>
          <p className="mt-3.5 text-lg leading-snug text-zinc-400 sm:text-xl lg:text-2xl">{t('whatIsMovix.vodix.text')}</p>
        </div>
        <div className="mx-auto grid max-w-[852px] gap-y-10 md:grid-cols-[180px_minmax(0,640px)] md:items-center md:gap-x-8 md:gap-y-14">
          {/* Téléphone : la ligne puis son étape dessous ; écran large : l'étape à gauche. */}
          {steps.map((step, index) => (
            <div key={index} className="flex flex-col-reverse gap-2.5 md:contents">
              <p className={`text-[17px] md:text-right md:text-[22px] ${step.on ? 'text-white' : 'text-zinc-400'}`}>
                {step.label}
              </p>
              <div>{step.row}</div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
};

export default AboutVodix;
