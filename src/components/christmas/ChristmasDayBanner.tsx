import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { X } from 'lucide-react';
import { isChristmasDay } from '@/hooks/useChristmasTheme';
import { readSessionStorage } from '@/utils/browserStorage';
import { ChristmasBauble } from './ChristmasIcons';

const DISMISS_KEY = 'christmas_day_banner_closed';

/**
 * Bandeau « Joyeux Noël » posé au-dessus de la ligne de l'en-tête, le 24 et
 * le 25 décembre (heure locale), thème allumé ou non. Même conduite que celui
 * d'Halloween : visible seulement en haut de page, replié dès qu'on défile
 * ou qu'un menu de l'en-tête s'ouvre, fermé par la croix jusqu'à la fin de
 * la session.
 *
 * `data-christmas-day-banner` et `data-open` permettent au thème de
 * descendre le fil d'ampoules de l'en-tête sous le bandeau (christmas-ui.css).
 */
const ChristmasDayBanner = ({ hidden }: { hidden: boolean }) => {
  const { t } = useTranslation();
  const [closed, setClosed] = useState(() => readSessionStorage(DISMISS_KEY) === '1');
  const [atTop, setAtTop] = useState(() => typeof window === 'undefined' || window.scrollY < 8);

  useEffect(() => {
    const onScroll = () => setAtTop(window.scrollY < 8);
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  if (closed || !isChristmasDay()) return null;

  const open = atTop && !hidden;

  const close = () => {
    setClosed(true);
    try { sessionStorage.setItem(DISMISS_KEY, '1'); } catch { /* Préférence facultative. */ }
  };

  return (
    <div
      data-christmas-day-banner
      data-open={open}
      className={`relative z-20 grid transition-[grid-template-rows,opacity] duration-300 [transition-timing-function:cubic-bezier(0.23,1,0.32,1)] motion-reduce:transition-none ${open ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0 pointer-events-none'}`}
      aria-hidden={!open}
    >
      <div className="overflow-hidden">
        <div className="relative flex h-7 items-center justify-center gap-2 bg-[linear-gradient(90deg,#0c3a24,#9f1239_30%,#b91c1c_50%,#9f1239_70%,#0c3a24)] px-9 text-[13px] font-semibold text-[#fff4d6] shadow-[inset_0_-1px_0_rgba(245,205,107,0.45),0_1px_0_rgba(0,0,0,0.4)]">
          <ChristmasBauble className="h-[18px] w-[16px] shrink-0 -translate-y-px drop-shadow-[0_0_4px_rgba(245,205,107,0.6)]" />
          <span className="truncate [text-shadow:0_1px_2px_rgba(0,0,0,0.45)]">{t('header.christmasDayBanner')}</span>
          <ChristmasBauble tone="gold" className="h-[18px] w-[16px] shrink-0 -translate-y-px drop-shadow-[0_0_4px_rgba(245,205,107,0.6)]" />
          <button
            type="button"
            onClick={close}
            tabIndex={open ? 0 : -1}
            aria-label={t('header.christmasDayBannerClose')}
            className="absolute right-2 top-1/2 flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-full text-[#fff4d6] opacity-70 transition-opacity hover:opacity-100"
          >
            <X size={14} />
          </button>
        </div>
      </div>
    </div>
  );
};

export default ChristmasDayBanner;
