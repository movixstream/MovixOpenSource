import { useTranslation } from 'react-i18next';
import { PrefetchLink as Link } from '@/routing/PrefetchLink';

/*
 * Bouton du Wrapped dans l'en-tête, pendant la campagne : un billet de cinéma
 * aux couleurs de Movix. Corps papier (#F4F4F0, le fond des logos) avec
 * « WRAPPED » à l'encre, talon rouge du [M] (#DC2626) avec l'année, séparés
 * par une perforation comme les crochets du logo. Sur l'en-tête sombre, le
 * papier clair se voit plus qu'un dégradé. Au survol le billet se soulève à
 * peine ; aucun mouvement en continu, rien avec le mouvement réduit.
 */
export default function WrappedHeaderButton({ year, variant, className = '' }: {
    year: number;
    /** `pill` : dans la ligne de l'en-tête ; `chip` : sous le logo, sur téléphone. */
    variant: 'pill' | 'chip';
    className?: string;
}) {
    const { t } = useTranslation();
    const pill = variant === 'pill';
    return (
        // Le billet du téléphone mesure 18 px : le lien autour garde une zone de 24 px.
        <Link to="/wrapped" aria-label={t('nav.wrappedOpen', { year })} title={t('nav.wrappedDesc')} data-wrapped-header-button={variant}
            className={`group inline-flex shrink-0 rounded-[5px] outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-black ${pill ? '' : 'py-[3px]'} ${className}`}>
            <span className="inline-flex drop-shadow-[0_6px_12px_rgba(220,38,38,0.28)] transition-transform duration-150 ease-out group-hover:-translate-y-px group-hover:-rotate-[1.5deg] group-active:translate-y-0 group-active:rotate-0 group-active:scale-[0.97] motion-reduce:transition-none motion-reduce:group-hover:transform-none">
                <span data-size={variant} aria-hidden="true"
                    className={`wrapped-ticket inline-flex items-stretch overflow-hidden font-extrabold leading-none ${pill ? 'h-8 rounded-[5px] text-[13px] [--stub:3.35rem]' : 'h-[18px] rounded-[3px] text-[10px] [--stub:2.2rem]'}`}>
                    <span className={`wrapped-ticket-body flex items-center bg-[#f4f4f0] uppercase tracking-[0.08em] text-[#141414] ${pill ? 'pl-3 pr-2.5' : 'pl-1.5 pr-1.5'}`}>Wrapped</span>
                    <span className={`flex w-[var(--stub)] items-center justify-center border-dotted border-[#f4f4f0]/80 bg-[#dc2626] tabular-nums text-white ${pill ? 'border-l-2 tracking-[0.02em]' : 'border-l'}`}>{year}</span>
                </span>
            </span>
        </Link>
    );
}
