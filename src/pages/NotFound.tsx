import { lazy, Suspense, useEffect, useState, type ComponentType } from 'react';
import { PrefetchLink as Link } from '@/routing/PrefetchLink';
import { ArrowLeft, Search, Clapperboard, Drama, RotateCcw, EyeOff, Ticket } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { motion } from 'framer-motion';
import { useLightMode } from '@/context/LightModeContext';
import { useHalloweenTheme } from '@/hooks/useHalloweenTheme';
import { useChristmasTheme } from '@/hooks/useChristmasTheme';
import { SquareBackground } from '../components/ui/square-background';
import ShinyText from '../components/ui/shiny-text';
import { Button } from '../components/ui/button';

const VARIANT_ICONS = [Clapperboard, Drama, RotateCcw, EyeOff, Ticket];

// Place du fantôme, à la taille du dessin : rien ne bouge quand il arrive.
const GhostSlot = () => <span className="inline-block w-[0.62em] h-[0.74em] mx-[0.03em] align-middle" />;

// Fantôme du thème Halloween, téléchargé seulement s'il doit s'afficher. Un
// échec réseau remet simplement le « 0 ».
const HalloweenGhost = lazy(async () => {
  try {
    return await import('../components/halloween/HalloweenGhost');
  } catch {
    return { default: (_props: { animated: boolean }) => <>0</> };
  }
});

// Thème Noël : boule suspendue à la place du « 0 » et renne perdu à la place
// de l'icône, téléchargés seulement s'ils doivent s'afficher. Un échec réseau
// remet le « 0 » et laisse la place du renne vide.
const loadChristmasNotFound = () => import('../components/christmas/ChristmasNotFound');
const ChristmasNotFoundBauble = lazy(async () => {
  try {
    return { default: (await loadChristmasNotFound()).ChristmasNotFoundBauble };
  } catch {
    return { default: (_props: { animated: boolean }) => <>0</> };
  }
});
const ChristmasLostReindeer = lazy<ComponentType<{ animated: boolean; label: string }>>(async () => {
  try {
    return { default: (await loadChristmasNotFound()).ChristmasLostReindeer };
  } catch {
    return { default: () => null };
  }
});

const NotFound = () => {
  const { t } = useTranslation();
  const { effectivePrefs } = useLightMode();
  const halloween = useHalloweenTheme();
  // Un seul thème à la fois (octobre ou décembre) ; Halloween d'abord si
  // les deux aperçus sont ouverts.
  const christmas = useChristmasTheme() && !halloween;
  const [variant] = useState(() => Math.floor(Math.random() * VARIANT_ICONS.length) + 1);
  const [bgMode] = useState<'combined' | 'static' | 'animated'>(() =>
    (localStorage.getItem('settings_bg_mode') as 'combined' | 'static' | 'animated') || 'combined'
  );
  const Icon = VARIANT_ICONS[variant - 1];

  useEffect(() => {
    document.title = '404 - Movix';
  }, []);

  return (
    <SquareBackground squareSize={48} borderColor="rgba(239, 68, 68, 0.12)" mode={bgMode} className="min-h-screen bg-black text-white">
      <div className="flex flex-col items-center justify-center min-h-screen px-4 pt-24 pb-16 relative z-10">
        <div className="text-center max-w-lg mx-auto">
          {/* 404 ; un petit fantôme (Halloween) ou une boule (Noël) remplace le 0. */}
          <motion.div
            initial={{ opacity: 0, scale: 0.8 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ duration: 0.5, ease: [0.4, 0, 0.2, 1] }}
          >
            {/* Avec le fantôme, de la place en dessous pour sa traîne. */}
            <h1 className={`text-[10rem] sm:text-[12rem] font-black leading-none tracking-tighter bg-gradient-to-b from-red-500 to-red-900/50 bg-clip-text text-transparent select-none ${halloween ? 'pb-[0.32em]' : ''}`}>
              {halloween ? (
                <>
                  4<span className="sr-only">0</span>
                  <Suspense fallback={<GhostSlot />}>
                    <HalloweenGhost animated={effectivePrefs.bgAnimations} />
                  </Suspense>
                  4
                </>
              ) : christmas ? (
                <>
                  4<span className="sr-only">0</span>
                  <Suspense fallback={<GhostSlot />}>
                    <ChristmasNotFoundBauble animated={effectivePrefs.bgAnimations} />
                  </Suspense>
                  4
                </>
              ) : '404'}
            </h1>
          </motion.div>

          {/* Titre avec ShinyText */}
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.2, duration: 0.5 }}
            className="mb-3"
          >
            <h2 className="text-2xl sm:text-3xl font-bold">
              <ShinyText
                text={t(halloween ? 'notFound.halloweenTitle' : christmas ? 'notFound.christmasTitle' : `notFound.v${variant}Title`)}
                speed={3}
                color="#ffffff"
                shineColor={halloween ? '#fb923c' : christmas ? '#f5cd6b' : '#ef4444'}
                className="inline"
              />
            </h2>
          </motion.div>

          {/* Description */}
          <motion.p
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.35, duration: 0.5 }}
            className="text-white/50 mb-10 text-sm sm:text-base"
          >
            {t(halloween ? 'notFound.halloweenDesc' : christmas ? 'notFound.christmasDesc' : `notFound.v${variant}Desc`)}
          </motion.p>

          {/* Renne perdu du thème Noël, à la place de l'icône. */}
          {christmas && (
            <motion.div
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.45, duration: 0.5 }}
              className="mb-8 h-[164px]"
            >
              <Suspense fallback={null}>
                <ChristmasLostReindeer animated={effectivePrefs.bgAnimations} label={t('notFound.christmasReindeer')} />
              </Suspense>
            </motion.div>
          )}

          {/* Icône (le fantôme ou le renne en tient lieu avec les thèmes) */}
          {!halloween && !christmas && (
            <motion.div
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.45, duration: 0.5 }}
              className="mb-10"
            >
              <div className="w-20 h-20 mx-auto bg-red-500/10 border border-red-500/20 rounded-2xl flex items-center justify-center">
                <Icon className="w-10 h-10 text-red-500 opacity-60" />
              </div>
            </motion.div>
          )}

          {/* Boutons */}
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.55, duration: 0.5 }}
            className="flex flex-col sm:flex-row justify-center gap-3"
          >
            <Link to="/">
              <Button className="bg-red-600 hover:bg-red-500 text-white h-11 px-6 gap-2 w-full sm:w-auto">
                <ArrowLeft className="w-4 h-4" />
                {t('notFound.backHome')}
              </Button>
            </Link>

            <Link to="/search">
              <Button variant="outline" className="border-white/20 hover:border-red-500/40 hover:bg-red-500/10 text-white h-11 px-6 gap-2 w-full sm:w-auto">
                <Search className="w-4 h-4" />
                {t('notFound.searchMovie')}
              </Button>
            </Link>
          </motion.div>
        </div>
      </div>
    </SquareBackground>
  );
};

export default NotFound;
