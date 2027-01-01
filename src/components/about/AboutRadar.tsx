import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AnimatePresence, motion, useReducedMotion, type MotionProps } from 'framer-motion';
import { Search } from 'lucide-react';
import { PrefetchLink as Link } from '@/routing/PrefetchLink';
import { ABOUT_RADAR_SITES, runAboutRadar, type AboutRadarResult, type AboutRadarSiteId } from './radarSources';

// Le radar en direct du haut de la page : on choisit un film, chaque source
// répond pour de vrai, une à une.
//
// Au changement de film, rien ne clignote : la pastille blanche glisse vers le
// film choisi, le titre roule, et chaque ligne garde sa dernière réponse,
// grisée, le temps que la nouvelle arrive. « Recherche… » ne s'affiche que si
// la source tarde. Des réponses arrivées ensemble se dévoilent l'une après
// l'autre, et un trait sous le résumé suit l'avancée.

const FILMS = [
  { tmdbId: '157336', key: 'interstellar' },
  { tmdbId: '693134', key: 'dune2' },
  { tmdbId: '872585', key: 'oppenheimer' },
  { tmdbId: '27205', key: 'inception' },
] as const;

type Film = (typeof FILMS)[number];
type Results = Partial<Record<AboutRadarSiteId, AboutRadarResult>>;
type Tone = 'found' | 'muted' | 'searching';

/** Courbe « ease-out » marquée : la même pour tout ce qui bouge dans le radar. */
const EASE_OUT: [number, number, number, number] = [0.23, 1, 0.32, 1];
const EASE_OUT_CLASS = '[transition-timing-function:cubic-bezier(0.23,1,0.32,1)]';
/** Une source qui répond avant ce délai passe directement de l'ancienne réponse à la nouvelle. */
const SEARCHING_DELAY_MS = 200;
/** Écart entre deux réponses arrivées en même temps. */
const REVEAL_GAP_MS = 50;

/**
 * Un texte qui cède la place au suivant : l'ancien monte et s'efface, le
 * nouveau arrive d'en dessous ; un léger flou masque le moment où les deux se
 * croisent. Sous « mouvement réduit », un simple fondu.
 */
function swapMotion(reduce: boolean, shift: string, duration: number): Pick<MotionProps, 'initial' | 'animate' | 'exit' | 'transition'> {
  const transition = { duration, ease: EASE_OUT };
  if (reduce) {
    return { initial: { opacity: 0 }, animate: { opacity: 1 }, exit: { opacity: 0 }, transition };
  }
  return {
    initial: { opacity: 0, transform: `translateY(${shift})`, filter: 'blur(2px)' },
    animate: { opacity: 1, transform: 'translateY(0%)', filter: 'blur(0px)', transitionEnd: { filter: 'none' } },
    exit: { opacity: 0, transform: `translateY(-${shift})`, filter: 'blur(2px)' },
    transition,
  };
}

const AboutRadar: React.FC = () => {
  const { t } = useTranslation();
  const reduce = !!useReducedMotion();
  const [film, setFilm] = useState<Film>(FILMS[0]);
  const [results, setResults] = useState<Results>({});
  // Dernière réponse connue de chaque source, montrée grisée pendant la recherche suivante.
  const [stale, setStale] = useState<Results>({});
  const [searchingVisible, setSearchingVisible] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    const timers: number[] = [];
    const gap = reduce ? 0 : REVEAL_GAP_MS;
    let nextRevealAt = 0;

    timers.push(window.setTimeout(() => setSearchingVisible(true), SEARCHING_DELAY_MS));

    runAboutRadar(film.tmdbId, controller.signal, (site, result) => {
      const now = performance.now();
      const at = Math.max(now, nextRevealAt);
      nextRevealAt = at + gap;
      const reveal = () => setResults((previous) => ({ ...previous, [site]: result }));
      if (at === now) reveal();
      else timers.push(window.setTimeout(reveal, at - now));
    });

    return () => {
      controller.abort();
      timers.forEach((timer) => window.clearTimeout(timer));
    };
  }, [film.tmdbId, reduce]);

  const pickFilm = (entry: Film) => {
    if (entry.tmdbId === film.tmdbId) return;
    setStale((previous) => ({ ...previous, ...results }));
    setResults({});
    setSearchingVisible(false);
    setFilm(entry);
  };

  const total = ABOUT_RADAR_SITES.length;
  const answered = ABOUT_RADAR_SITES.filter((site) => results[site.id]).length;
  const found = ABOUT_RADAR_SITES.filter((site) => results[site.id]?.state === 'found').length;
  const done = answered === total;

  const describe = (result: AboutRadarResult): string => {
    if (result.state === 'locked') return t('whatIsMovix.radar.locked');
    if (result.state === 'error') return t('whatIsMovix.radar.error');
    if (result.state === 'none') return t('whatIsMovix.radar.none');
    return [
      t('whatIsMovix.radar.players', { count: result.players }),
      result.quality,
      result.languages.join(', ') || null,
    ].filter(Boolean).join(' · ');
  };

  const viewOf = (result: AboutRadarResult | undefined, previous: AboutRadarResult | undefined) => {
    const shown = result ?? (searchingVisible ? undefined : previous);
    if (!shown) return { text: t('whatIsMovix.radar.searching'), tone: 'searching' as Tone, dim: false };
    return { text: describe(shown), tone: (shown.state === 'found' ? 'found' : 'muted') as Tone, dim: !result };
  };

  const summary = !done
    ? t('whatIsMovix.radar.running', { count: total })
    : found > 0
      ? t('whatIsMovix.radar.summary', { count: found, total })
      : t('whatIsMovix.radar.summaryNone');

  return (
    <div className="rounded-2xl border border-white/10 bg-[#141414] p-3 text-sm sm:p-4" aria-label={t('whatIsMovix.radar.label')}>
      <div className="flex items-center gap-2.5 rounded-xl bg-[#1f1f1f] px-3 py-2.5">
        <Search className="h-4 w-4 flex-none text-zinc-400" aria-hidden="true" />
        <div className="grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)] overflow-hidden">
          <AnimatePresence initial={false}>
            <motion.span
              key={film.tmdbId}
              className="col-start-1 row-start-1 truncate text-[15px] font-semibold leading-6"
              {...swapMotion(reduce, '70%', 0.24)}
            >
              {t(`whatIsMovix.radar.films.${film.key}`)}
            </motion.span>
          </AnimatePresence>
        </div>
      </div>

      {/* La pastille blanche est un seul élément qui glisse d'un film à l'autre ;
          les noms s'inversent par-dessus (mix-blend-difference) pour rester lisibles. */}
      <div className="isolate flex flex-wrap gap-2 py-3" role="group" aria-label={t('whatIsMovix.radar.pick')}>
        {FILMS.map((entry) => {
          const active = entry.tmdbId === film.tmdbId;
          return (
            <button
              key={entry.tmdbId}
              type="button"
              aria-pressed={active}
              onClick={() => pickFilm(entry)}
              className={`group/chip relative rounded-full border border-white/15 px-3 py-1.5 text-[13px] font-medium transition-colors duration-200 ${EASE_OUT_CLASS} hover:border-white/40`}
            >
              {active && (
                <motion.span
                  layoutId="about-radar-chip"
                  aria-hidden="true"
                  className="absolute -inset-px z-0 bg-white"
                  // Arrondi en style : Motion le corrige pendant que la pastille s'étire d'un nom à l'autre.
                  style={{ borderRadius: 9999 }}
                  transition={reduce ? { duration: 0 } : { type: 'spring', duration: 0.35, bounce: 0 }}
                />
              )}
              <span
                className={`relative z-10 text-white mix-blend-difference transition-opacity duration-200 ${EASE_OUT_CLASS} ${
                  active ? 'opacity-100' : 'opacity-[0.62] group-hover/chip:opacity-100'
                }`}
              >
                {t(`whatIsMovix.radar.films.${entry.key}`)}
              </span>
            </button>
          );
        })}
      </div>

      <ul className="space-y-0.5">
        {ABOUT_RADAR_SITES.map((site) => {
          const result = results[site.id];
          const view = viewOf(result, stale[site.id]);
          return (
            <li key={site.id} className="grid h-9 grid-cols-[10px_auto_minmax(0,1fr)] items-center gap-2.5 rounded-md px-1">
              <span className="relative h-2 w-2">
                <span
                  className={`absolute inset-0 rounded-full transition-[background-color,opacity] duration-200 ${EASE_OUT_CLASS}`}
                  style={{ backgroundColor: view.tone === 'muted' ? '#3f3f46' : site.color, opacity: view.dim ? 0.35 : 1 }}
                />
                {result?.state === 'found' && !reduce && (
                  <motion.span
                    key={film.tmdbId}
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-0 rounded-full"
                    style={{ backgroundColor: site.color }}
                    initial={{ opacity: 0.6, transform: 'scale(1)' }}
                    animate={{ opacity: 0, transform: 'scale(2.8)' }}
                    transition={{ duration: 0.5, ease: EASE_OUT }}
                  />
                )}
              </span>
              <span className={`truncate transition-colors duration-200 ${EASE_OUT_CLASS} ${view.tone === 'muted' ? 'text-zinc-500' : 'text-white'}`}>
                {site.label}
              </span>
              <span
                className={`grid h-9 grid-cols-[minmax(0,1fr)] items-center justify-items-end overflow-hidden transition-opacity duration-200 ${EASE_OUT_CLASS} ${
                  view.dim ? 'opacity-[0.35]' : 'opacity-100'
                }`}
              >
                <AnimatePresence initial={false}>
                  <motion.span
                    key={view.text}
                    className={`col-start-1 row-start-1 max-w-full truncate tabular-nums ${view.tone === 'found' ? 'text-emerald-400' : 'text-zinc-500'}`}
                    {...swapMotion(reduce, '60%', 0.22)}
                  >
                    {view.tone === 'searching' ? <span className="animate-pulse-soft">{view.text}</span> : view.text}
                  </motion.span>
                </AnimatePresence>
              </span>
            </li>
          );
        })}
      </ul>

      <div className="relative mt-3 flex items-center justify-between gap-3 overflow-hidden rounded-xl bg-[#1f1f1f] p-3">
        <div aria-live="polite" className="grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)] text-zinc-300">
          <AnimatePresence initial={false}>
            <motion.span key={summary} className="col-start-1 row-start-1" {...swapMotion(reduce, '40%', 0.22)}>
              {summary}
            </motion.span>
          </AnimatePresence>
        </div>
        <Link
          to={`/watch/movie/${film.tmdbId}`}
          className={`inline-flex h-9 flex-none items-center rounded-[14px] bg-red-600 px-4 text-sm font-semibold text-white transition-[background-color,transform] duration-150 ${EASE_OUT_CLASS} hover:bg-red-700 active:scale-[0.97]`}
        >
          {t('whatIsMovix.radar.watch')}
        </Link>
        {/* Avancée de la recherche : se remplit à chaque réponse, s'efface une fois tout reçu. */}
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 bottom-0 h-0.5 origin-left bg-emerald-400/80"
          style={{
            transform: `scaleX(${answered / total})`,
            opacity: done ? 0 : 1,
            transition: answered === 0
              ? 'none'
              : `${reduce ? '' : 'transform 250ms linear, '}opacity 300ms cubic-bezier(0.23, 1, 0.32, 1) 200ms`,
          }}
        />
      </div>
    </div>
  );
};

export default AboutRadar;
