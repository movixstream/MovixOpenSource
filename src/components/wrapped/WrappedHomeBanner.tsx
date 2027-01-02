import { DETAILS_GRID } from '@/components/details/layout';
import { useState, type CSSProperties } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowRight, X } from 'lucide-react';
import { PrefetchLink as Link } from '@/routing/PrefetchLink';
import { WRAPPED_HOME_BANNER_KEY } from '@/utils/wrappedPromo';
import cinemaRoom from '@/assets/wrapped/rooms/cinema-sm.webp?no-inline';
import '@fontsource/archivo-black/latin-400.css';

/*
 * Cadrage du panorama de la salle de ciné (3124 × 2000) sur une vignette 3:2 :
 * x de 920 à 2204, sans les affiches des murs ; y de 590 à 1446 sur ordinateur
 * (écran au centre), de 700 à 1556 sur téléphone (écran en haut, texte sur les
 * sièges). L'écran du rendu est blanc : le dessin posé dessus est multiplié
 * par sa lumière, comme dans la vraie salle du Wrapped.
 */
const CROP = { width: '243.3%', height: '233.64%', left: '-71.65%' } as const;
const SCREEN = { left: '24.14%', width: '51.71%', height: '32.46%' } as const;

/** Annonce du Wrapped sur l'accueil, en décembre ; fermée pour l'année par la croix. */
export default function WrappedHomeBanner({ year }: { year: number }) {
    const { t } = useTranslation();
    const [closed, setClosed] = useState(false);
    if (closed) return null;

    const close = () => {
        setClosed(true);
        try { localStorage.setItem(WRAPPED_HOME_BANNER_KEY, String(year)); } catch { /* Préférence facultative. */ }
    };

    return (
        <section aria-labelledby="wrapped-home-banner-title" className={`home-section ${DETAILS_GRID}`}>
            <div className="relative grid overflow-hidden rounded-2xl border border-white/10 bg-[#0b0d12] text-[#f4efe6] sm:grid-cols-[minmax(0,1fr)_auto] [--crop-top:-81.78%] [--screen-top:18.49%] sm:[--crop-top:-68.93%] sm:[--screen-top:31.34%]">
                <div aria-hidden="true" className="relative aspect-[3/2] w-full overflow-hidden [grid-area:1/1] sm:order-2 sm:h-[200px] sm:w-[300px] sm:[grid-area:auto] lg:h-[230px] lg:w-[345px]">
                    <img src={cinemaRoom} alt="" draggable={false} decoding="async" loading="lazy"
                        className="absolute max-w-none select-none" style={{ ...CROP, top: 'var(--crop-top)' } as CSSProperties} />
                    <div className="absolute flex flex-col items-center justify-center bg-[linear-gradient(135deg,#0b3fb3,#176bff_55%,#a9dfff)] mix-blend-multiply"
                        style={{ ...SCREEN, top: 'var(--screen-top)' } as CSSProperties}>
                        <span className="text-[9px] font-semibold uppercase tracking-[0.3em] text-white lg:text-[10px]">Movix Wrapped</span>
                        <span className="font-['Archivo_Black'] text-[34px] leading-none tracking-[-0.03em] text-white lg:text-[40px]">{year}</span>
                    </div>
                    {/* Téléphone : le texte se lit sur les sièges ; ordinateur : la vignette se fond dans la carte. */}
                    <div className="absolute inset-0 bg-gradient-to-t from-[#0b0d12] via-[#0b0d12]/60 to-transparent to-60% sm:bg-gradient-to-r sm:from-[#0b0d12] sm:via-transparent sm:to-transparent sm:to-40%" />
                </div>
                <div className="relative z-10 flex flex-col justify-end gap-2 self-end p-5 [grid-area:1/1] sm:order-1 sm:justify-center sm:gap-3 sm:self-center sm:p-7 sm:[grid-area:auto] lg:p-9">
                    <p className="text-xs font-semibold uppercase tracking-[0.14em] text-[#a9dfff]">{t('wrapped.homeBannerKicker', { year })}</p>
                    <h2 id="wrapped-home-banner-title" className="text-balance font-['Archivo_Black'] text-[1.35rem] leading-tight tracking-[-0.02em] sm:text-2xl lg:text-3xl">{t('wrapped.homeBannerTitle')}</h2>
                    <p className="hidden max-w-md text-pretty text-sm leading-relaxed text-white/65 sm:block">{t('wrapped.homeBannerCaption')}</p>
                    <Link to="/wrapped" className="mt-1 inline-flex min-h-11 w-fit items-center gap-2 rounded-full bg-[#a9dfff] px-5 text-sm font-bold text-[#0b0d12] transition-colors hover:bg-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-white">
                        {t('wrapped.homeBannerAction')}<ArrowRight className="h-4 w-4" aria-hidden="true" />
                    </Link>
                </div>
                <button type="button" onClick={close} aria-label={t('wrapped.homeBannerClose')}
                    className="absolute right-2 top-2 z-20 flex h-9 w-9 items-center justify-center rounded-full bg-black/50 text-white/85 transition-colors hover:bg-black/70 hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-white">
                    <X className="h-4 w-4" aria-hidden="true" />
                </button>
            </div>
        </section>
    );
}
