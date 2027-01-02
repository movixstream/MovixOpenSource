import { useEffect, useRef, useState, type ReactNode } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Info, Play } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useMediaColor } from '@/hooks/useMediaColor';
import { DetailsHeroBackdrop } from '@/components/details/DetailsHeroBackdrop';
import { DetailsPill } from '@/components/details/DetailsPill';
import { DetailsTitle } from '@/components/details/DetailsTitle';
import { DetailsMetaLine } from '@/components/details/DetailsMetaLine';
import { DetailsSynopsis } from '@/components/details/DetailsSynopsis';
import { DetailsLinkButton } from '@/components/details/DetailsButton';
import { DETAILS_GRID } from '@/components/details/layout';
import { detailsHeroImages, useDetailsImageSizing } from '@/components/details/images';
import type { UhdAvailable, UhdUpcoming } from '@/services/uhdService';
import { UhdSoonProgress } from './UhdSoonProgress';
import type { UhdRates, UhdSteps } from './uhdProgress';
import { formatDuration } from '@/utils/duration';
import { episodesText } from './uhdText';
import { uhdDetailsPath, uhdWatchPath } from './uhdPaths';
import { showsBest, UHD_BEST_LABEL, useUhdTranslation } from './uhdQuality';

// « Nouveau » pendant une semaine ; après, le titre est simplement disponible.
const NEW_FOR_MS = 7 * 86_400_000;
// Au-delà, le titre suivant s'affiche même si son image n'est pas encore là.
const IMAGE_WAIT_MS = 1500;
// Changement de titre, comme le HeroSlider : l'image du nouveau titre se fond
// sur l'ancienne, puis le texte arrive de la gauche.
const IMAGE_FADE = { duration: 0.6, ease: [0.23, 1, 0.32, 1] } as const;
const TEXT_ENTER = { opacity: 0, x: -20 };
const TEXT_SHOWN = { opacity: 1, x: 0, transition: { duration: 0.5, delay: 0.1 } };
const TEXT_EXIT = { opacity: 0, transition: { duration: 0.2 } };

type UhdHeroItem = UhdUpcoming | UhdAvailable;
type UhdHeroSoon = { steps: UhdSteps; rates: UhdRates };

export interface UhdHeroProps {
  /** Titre à la une : le dernier arrivé, ou un titre qui arrive quand rien n'est encore prêt. */
  item: UhdHeroItem;
  /** Avancement d'un titre pas encore prêt ; absent pour un titre qui se regarde. */
  soon?: UhdHeroSoon | null;
  /** Heure de la liste, pour savoir si le titre est encore « nouveau ». */
  now: number;
  /** Au-dessus des pastilles (sélecteur de qualité). */
  toolbar?: ReactNode;
}

const heroKey = (item: UhdHeroItem) => `${item.kind}:${item.tmdb}`;

/** Un fond complet (image, teinte, voiles, coulure) : un par titre pendant le fondu. */
function UhdHeroBackdrop({ backdropUrl }: { backdropUrl: string | null }) {
  const palette = useMediaColor('hero', backdropUrl, Boolean(backdropUrl), true);
  return (
    <DetailsHeroBackdrop
      image={backdropUrl ? { src: backdropUrl } : null}
      phoneHeight="520px"
      positionClass="object-[50%_20%] md:object-[50%_22%]"
      phoneFadeClass="h-[72%]"
      drip="sectionNav"
      dripColor={palette?.color}
    >
      {palette && <div className="absolute inset-0" style={{ background: palette.heroGradient }} />}
      <div className="absolute inset-0 hidden bg-gradient-to-r from-black/85 via-black/50 via-60% to-black/30 md:block lg:from-black/[.92] lg:via-black/[.72] lg:via-30% lg:to-transparent lg:to-[68%]" />
    </DetailsHeroBackdrop>
  );
}

/**
 * Grande image de la page 4K, construite comme celle des fiches : image sous
 * l'en-tête, teinte de l'image, voile de gauche, coulure sous la barre de
 * sections, pastilles, logo, infos, résumé, bouton rouge. Elle montre le
 * dernier titre arrivé, prêt à regarder.
 *
 * Changer de liste (Tout, 4K, 1080p, Autres) change de titre : on attend que
 * la nouvelle image soit prête, elle se fond sur l'ancienne et le texte sort
 * puis revient de la gauche, comme dans le HeroSlider. Le sélecteur de qualité
 * reste en place.
 */
export function UhdHero({ item, soon, now, toolbar }: UhdHeroProps) {
  const { t, i18n, quality } = useUhdTranslation();
  const sizing = useDetailsImageSizing();
  const urlsOf = (entry: UhdHeroItem) => detailsHeroImages(sizing, { backdrop: entry.backdrop, poster: entry.poster, logo: entry.logo });

  // Fonds affichés, du plus ancien au plus récent ; le dernier est le titre
  // à l'écran. Les plus anciens partent quand le dernier a fini d'apparaître.
  // `id` unique par apparition : revenir à un titre encore sous le fondu en
  // refait un, au lieu de le remonter tel quel au premier plan.
  const nextId = useRef(1);
  const [layers, setLayers] = useState<{ id: number; key: string; item: UhdHeroItem; first: boolean }[]>(
    () => [{ id: 0, key: heroKey(item), item, first: true }],
  );
  const shown = layers[layers.length - 1];
  const wantedKey = heroKey(item);
  const wantedUrl = urlsOf(item).backdropUrl ?? null;

  // Toujours le dernier état du titre à l'écran (avancement, résumé à jour).
  if (shown.key === wantedKey && shown.item !== item) {
    setLayers((current) => current.map((layer, index) => (index === current.length - 1 ? { ...layer, item } : layer)));
  }

  // Avancement du titre à l'écran : celui reçu, ou le dernier connu pendant
  // qu'on attend l'image du suivant.
  const lastSoon = useRef<{ key: string; soon: UhdHeroSoon | null }>({ key: wantedKey, soon: soon ?? null });
  if (shown.key === wantedKey) lastSoon.current = { key: wantedKey, soon: soon ?? null };
  const shownSoon = shown.key === wantedKey ? soon ?? null : lastSoon.current.key === shown.key ? lastSoon.current.soon : null;

  useEffect(() => {
    if (layers[layers.length - 1].key === wantedKey) return;
    let done = false;
    const show = () => {
      if (done) return;
      done = true;
      const id = nextId.current++;
      // Deux fonds au plus sous le nouveau : un fondu coupé par un autre garde
      // encore son fond plein dessous.
      setLayers((current) => [...current.slice(-2), { id, key: wantedKey, item, first: false }]);
    };
    const timer = window.setTimeout(show, IMAGE_WAIT_MS);
    const image = new Image();
    if (wantedUrl) {
      image.decoding = 'async';
      image.onload = show;
      image.onerror = show;
      image.src = wantedUrl;
      if (typeof image.decode === 'function') void image.decode().then(show, show);
    } else {
      show();
    }
    return () => {
      done = true;
      window.clearTimeout(timer);
      image.onload = null;
      image.onerror = null;
    };
    // `item` suit `wantedKey` : seul le changement de titre relance l'attente.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wantedKey, wantedUrl]);

  const dropOlder = (id: number) => {
    setLayers((current) => {
      const index = current.findIndex((layer) => layer.id === id);
      return index > 0 && index === current.length - 1 ? current.slice(index) : current;
    });
  };

  const shownItem = shown.item;
  const { logoUrl } = urlsOf(shownItem);
  const addedAt = 'addedAt' in shownItem ? Date.parse(shownItem.addedAt) : NaN;
  const isNew = Number.isFinite(addedAt) && now - addedAt < NEW_FOR_MS;

  const meta = [
    shownItem.kind === 'movie' && shownItem.runtime ? { key: 'runtime', content: formatDuration(shownItem.runtime, i18n.language) } : null,
    shownItem.kind === 'tv' ? { key: 'episodes', content: episodesText(t, shownItem) } : null,
    shownItem.genres?.length ? { key: 'genres', content: shownItem.genres.join(', ') } : null,
  ];

  return (
    <section
      aria-label={t('uhd.heroLabel')}
      className="relative bg-black md:flex md:min-h-[560px] md:items-end xl:min-h-[680px] min-[1440px]:min-h-[760px] 2xl:min-h-[820px]"
    >
      {/* Un cadre par fond, de la taille de la section : la coulure qui en
          sort garde ses mesures (`DETAILS_HERO_DRIP`). Le plus récent est
          peint en dernier, donc par-dessus. */}
      {layers.map((layer) => (
        <motion.div
          key={layer.id}
          aria-hidden="true"
          className="pointer-events-none absolute inset-0"
          initial={layer.first ? false : { opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={IMAGE_FADE}
          onAnimationComplete={() => dropOlder(layer.id)}
        >
          <UhdHeroBackdrop backdropUrl={urlsOf(layer.item).backdropUrl ?? null} />
        </motion.div>
      ))}

      <div className={cn(DETAILS_GRID, 'relative flex w-full flex-col gap-4 pb-2 md:gap-[18px] md:pb-9 md:pt-[120px]')}>
        <div className="flex min-w-0 flex-col gap-4 md:gap-[18px] lg:max-w-[680px] 2xl:max-w-[720px]">
          <div className="flex min-h-[520px] flex-col justify-end gap-3 pt-20 md:min-h-0 md:gap-[18px] md:p-0">
            {toolbar}
            <AnimatePresence mode="wait" initial={false}>
              <motion.div
                key={shown.id}
                initial={TEXT_ENTER}
                animate={TEXT_SHOWN}
                exit={TEXT_EXIT}
                className="flex flex-col gap-3 md:gap-[18px]"
              >
                <div className="flex flex-wrap gap-1.5 md:gap-2">
                  <DetailsPill dot={shownSoon ? 'pending' : 'on'}>
                    {shownSoon ? t('uhd.pill.soon') : isNew ? t('uhd.pill.fresh') : t('uhd.pill.ready')}
                  </DetailsPill>
                  {/* Tout, Autres : la qualité du titre, que la liste ne dit pas. */}
                  {showsBest(quality) && shownItem.best && <DetailsPill>{UHD_BEST_LABEL[shownItem.best]}</DetailsPill>}
                  <DetailsPill uppercase>{t(`uhd.kind.${shownItem.kind}`)}</DetailsPill>
                  {shownItem.year && <DetailsPill>{shownItem.year}</DetailsPill>}
                </div>
                <DetailsTitle title={shownItem.title} logoUrl={logoUrl} />
                <DetailsMetaLine items={meta} />
              </motion.div>
            </AnimatePresence>
          </div>
          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={shown.id}
              initial={TEXT_ENTER}
              animate={TEXT_SHOWN}
              exit={TEXT_EXIT}
              className="flex flex-col gap-4 md:gap-[18px]"
            >
              {shownItem.overview && (
                <DetailsSynopsis text={shownItem.overview} moreLabel={t('details.readMore')} lessLabel={t('details.collapse')} />
              )}
              {shownSoon && <UhdSoonProgress steps={shownSoon.steps} rates={shownSoon.rates} className="max-w-[420px]" />}
              <div className="flex flex-wrap gap-3">
                {shownSoon ? (
                  <DetailsLinkButton to={uhdDetailsPath(shownItem)} variant="primary" size="hero" icon={<Info />}>
                    {t('uhd.details')}
                  </DetailsLinkButton>
                ) : (
                  <>
                    <DetailsLinkButton to={uhdWatchPath(shownItem)} variant="primary" size="hero" icon={<Play className="fill-current" />}>
                      {t('uhd.watch4k')}
                    </DetailsLinkButton>
                    <DetailsLinkButton to={uhdDetailsPath(shownItem)} variant="glass">{t('uhd.details')}</DetailsLinkButton>
                  </>
                )}
              </div>
              {/* D'où vient la qualité : la source Vodix, la seule à la proposer. */}
              <p className="text-[13px] text-white/60">{t(`uhd.sourceNote.${quality}`)}</p>
            </motion.div>
          </AnimatePresence>
        </div>
      </div>
    </section>
  );
}

export default UhdHero;
