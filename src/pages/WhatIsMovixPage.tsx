import React, { useEffect, useState } from 'react';
import axios from 'axios';
import { motion, useReducedMotion } from 'framer-motion';
import { Trans, useTranslation } from 'react-i18next';
import { getTmdbLanguage } from '@/i18n';
import { getTmdbImageUrl } from '@/utils/tmdbImages';
import { IX_MATRIX_URL } from '@/config/community';
import AboutRadar from '@/components/about/AboutRadar';
import AboutSources from '@/components/about/AboutSources';
import AboutVodix from '@/components/about/AboutVodix';
import AboutFeatures from '@/components/about/AboutFeatures';
import AboutContributors from '@/components/about/AboutContributors';
import AboutClosing from '@/components/about/AboutClosing';
import HintTip from '@/components/about/HintTip';
import { ABOUT_CONTAINER } from '@/components/about/aboutLayout';

// Page « C'est quoi Movix ? » (/about).
//
// L'idée : la page rejoue ce que Movix fait pour chaque titre. En haut, le
// radar interroge pour de vrai les sources sur un film ; plus bas, la liste
// des sources avec leur statut, Vodix, notre histoire et les fonctions.
// Toutes les sections suivent la même colonne centrée (ABOUT_CONTAINER).

const TMDB_API_KEY = import.meta.env.VITE_TMDB_API_KEY || '';
// Interstellar : le film d'exemple des sections Vodix et « Plus qu'un lecteur ».
const SAMPLE_MOVIE_ID = '157336';
const TELEGRAM_URL = 'https://t.me/annonces_ix';

function useSampleMovieImages() {
  const [images, setImages] = useState<{ poster: string | null; backdrop: string | null }>({ poster: null, backdrop: null });
  useEffect(() => {
    const controller = new AbortController();
    axios.get(`https://api.themoviedb.org/3/movie/${SAMPLE_MOVIE_ID}`, {
      params: { api_key: TMDB_API_KEY, language: getTmdbLanguage() },
      signal: controller.signal,
    }).then(({ data }) => {
      setImages({
        poster: data?.poster_path ? getTmdbImageUrl(data.poster_path, { kind: 'poster', quality: 'auto', width: 92 }) : null,
        backdrop: data?.backdrop_path ? getTmdbImageUrl(data.backdrop_path, { kind: 'backdrop', quality: 'auto', width: 780 }) : null,
      });
    }).catch(() => {
      // Sans images, les sections gardent un aplat sombre.
    });
    return () => controller.abort();
  }, []);
  return images;
}

/** Entrée d'une section : monte et apparaît une fois, rien sous « mouvement réduit ». */
const Reveal: React.FC<{ children: React.ReactNode; delay?: number; className?: string }> = ({ children, delay = 0, className }) => {
  const reduce = useReducedMotion();
  return (
    <motion.div
      className={className}
      initial={reduce ? false : { opacity: 0, y: 24 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, margin: '-60px' }}
      transition={{ duration: 0.5, delay, ease: [0.22, 1, 0.36, 1] }}
    >
      {children}
    </motion.div>
  );
};

const LINK_CLASS = 'text-white underline decoration-white/30 underline-offset-[3px] transition-colors hover:decoration-white';

const WhatIsMovixPage: React.FC = () => {
  const { t } = useTranslation();
  const images = useSampleMovieImages();
  const discordTip = <HintTip tip={t('whatIsMovix.discordTip')} />;

  return (
    <div className="min-h-screen overflow-x-clip bg-black text-white">
      {/* Premier écran : la phrase coupée en deux autour du radar */}
      <section className="pb-12 pt-24 xl:grid xl:min-h-[min(100svh,960px)] xl:items-center xl:pb-16">
        <div className={`${ABOUT_CONTAINER} grid gap-x-6 gap-y-7 xl:grid-cols-[minmax(0,1fr)_540px_minmax(0,1fr)] xl:items-center`}>
          <h1 className="contents">
            <span className="text-[clamp(40px,9vw,72px)] font-bold leading-none tracking-[-0.035em] xl:col-start-1 xl:row-start-1 xl:text-[48px]">
              {t('whatIsMovix.hero.left')}
            </span>
            <span className="justify-self-end text-right text-[clamp(40px,9vw,72px)] font-bold leading-none tracking-[-0.035em] xl:col-start-3 xl:row-start-1 xl:text-[48px]">
              {t('whatIsMovix.hero.right')}
            </span>
          </h1>
          <div className="row-start-2 mx-auto w-full max-w-[620px] xl:col-start-2 xl:row-start-1 xl:max-w-none">
            <AboutRadar />
          </div>
          <p className="max-w-[32em] text-lg xl:col-span-3 xl:row-start-2 xl:mx-auto xl:text-center">{t('whatIsMovix.hero.sub')}</p>
        </div>
      </section>

      {/* Ce qu'est Movix, en quatre questions */}
      <section className="py-20 md:py-28 lg:py-36">
        <div className={ABOUT_CONTAINER}>
          <Reveal>
            <p className="max-w-[46em] text-[22px] leading-tight tracking-[-0.01em] md:text-[clamp(22px,2.2vw,32px)]">{t('whatIsMovix.intro.lead')}</p>
          </Reveal>
          <div className="mt-16 grid gap-x-8 gap-y-9 text-[15px] leading-normal text-zinc-400 sm:grid-cols-2 lg:grid-cols-4">
            {(['who', 'what', 'where', 'follow'] as const).map((key, index) => (
              <Reveal key={key} delay={index * 0.07}>
                <p className="relative">
                  <b className="text-white">{t(`whatIsMovix.intro.${key}`)}</b>{' '}
                  {key === 'follow'
                    ? (
                      <Trans
                        i18nKey="whatIsMovix.intro.followText"
                        components={{
                          telegram: <a href={TELEGRAM_URL} target="_blank" rel="noopener noreferrer" className={LINK_CLASS} />,
                          matrix: <a href={IX_MATRIX_URL} target="_blank" rel="noopener noreferrer" className={LINK_CLASS} />,
                          discord: discordTip,
                        }}
                      />
                    )
                    : t(`whatIsMovix.intro.${key}Text`)}
                </p>
              </Reveal>
            ))}
          </div>
        </div>
      </section>

      <AboutSources />

      <AboutVodix posterUrl={images.poster} />

      {/* Notre histoire, en lettre */}
      <section id="histoire" className="scroll-mt-24 bg-[#111] py-24 md:py-32 lg:py-48">
        <div className={ABOUT_CONTAINER}>
          <Reveal className="mx-auto max-w-[560px]">
            <span className="grid h-11 w-11 place-items-center rounded-full bg-red-600 text-lg font-extrabold" aria-hidden="true">M</span>
            <div className="mt-2 space-y-5 text-[17px] leading-relaxed">
              <p className="mt-5">{t('whatIsMovix.letter.p1')}</p>
              <p>{t('whatIsMovix.letter.p2')}</p>
              <p className="relative">
                <Trans
                  i18nKey="whatIsMovix.letter.p3"
                  components={{ mark: <mark className="bg-red-600 px-1 text-white" />, discord: discordTip }}
                />
              </p>
              <p>{t('whatIsMovix.letter.p4')}</p>
              <p>{t('whatIsMovix.letter.p5')}</p>
            </div>
            <div className="mt-9">
              <b className="block text-[22px] font-medium italic">{t('whatIsMovix.letter.sign')}</b>
              <span className="text-[15px] text-zinc-400">{t('whatIsMovix.letter.role')}</span>
            </div>
          </Reveal>
        </div>
      </section>

      <AboutFeatures backdropUrl={images.backdrop} />

      <AboutContributors />

      <AboutClosing />
    </div>
  );
};

export default WhatIsMovixPage;
