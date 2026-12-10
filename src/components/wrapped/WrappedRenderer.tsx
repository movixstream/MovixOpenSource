import { lazy, Suspense } from 'react';
import type { CSSProperties } from 'react';
import { X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { WrappedData } from '@/services/wrappedService';
import type { WrappedVersion } from '@/types/wrapped';
import { useProfile } from '@/context/ProfileContext';
import { wrappedIntroColors } from '@/utils/wrappedIntro';
import { wrappedShareName } from '@/utils/wrappedPageShare';
import { wrappedStageVars } from '@/utils/wrappedStage';
import WrappedTunnel from './WrappedTunnel';
import './wrapped.css';
import '@fontsource/archivo-black/latin-400.css';
import '@fontsource/inter/latin-400.css';
import '@fontsource/inter/latin-600.css';

const WrappedA = lazy(() => import('./legacy/WrappedPageA'));
const WrappedB = lazy(() => import('./WrappedExperience'));

/** L'ambiance n'est pas encore connue : celle par défaut, comme l'ouverture avant tout choix. */
const LOADING_VARS = { ...wrappedStageVars(null, 'intro'), ...wrappedIntroColors(null) } as CSSProperties;

/**
 * Chargement : déjà le début du film. Même fond plein écran que l'ouverture,
 * le tunnel assombri et la lampe qui chauffe ; quand le Wrapped est prêt,
 * l'écran « Commencer » arrive dans le même décor.
 */
export function WrappedLoading({ year, onClose }: { year: number; onClose: () => void }) {
    const { t } = useTranslation();
    return (
        <main data-wrapped-experience className="fixed inset-0 z-50 h-[100dvh] overflow-hidden bg-[var(--wrapped-ink)] font-[Inter,Arial,sans-serif] text-[#f4efe6]" style={LOADING_VARS} data-lenis-prevent>
            <div className="wrapped-intro" data-phase="load">
                <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
                    <div className="wrapped-intro-ground" />
                    <WrappedTunnel />
                    <div className="wrapped-intro-scrim" data-for="gate" />
                    <div className="wrapped-intro-lamp" />
                    <div className="wrapped-intro-grain" />
                </div>
                <div className="wrapped-intro-gate" role="status">
                    <p className="wrapped-intro-eyebrow">{t('wrappedIntro.presents')}</p>
                    <h1 className="wrapped-intro-gate-title">{t('wrapped.preparingWrapped')}</h1>
                    <p className="wrapped-intro-gate-caption">{t('wrapped.analyzingYear')}</p>
                </div>
            </div>
            <header className="absolute inset-x-0 top-0 flex items-center justify-between gap-2 px-3 pt-[max(0.5rem,env(safe-area-inset-top))] lg:px-7 lg:pt-5">
                <button type="button" onClick={onClose} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-white/90 transition-colors hover:bg-white/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white" aria-label={t('wrappedStory.close')}>
                    <X className="h-5 w-5 text-white opacity-90 transition-[color,opacity]" />
                </button>
                <p className="flex items-center gap-3 text-sm font-bold tracking-tight"><span className="font-['Archivo_Black']">MOVIX</span><span className="h-3 w-px bg-white/25" aria-hidden="true" /><span className="font-normal text-white/60">Wrapped {year}</span></p>
                <span className="w-11 shrink-0" aria-hidden="true" />
            </header>
        </main>
    );
}

export default function WrappedRenderer({ data, version, onClose }: { data: WrappedData; version: WrappedVersion; onClose: () => void }) {
    const { t } = useTranslation();
    const { currentProfile } = useProfile();
    // Le pseudo du profil signe les images partagées depuis chaque page.
    const profileName = wrappedShareName(currentProfile?.name, [t('nav.profile')]);
    return <div className="contents" data-wrapped-version={version}>
        <Suspense fallback={<WrappedLoading year={data.year} onClose={onClose} />}>
            {version === 'A' ? <WrappedA data={data} onClose={onClose} /> : <WrappedB data={data} onClose={onClose} profileName={profileName} />}
        </Suspense>
    </div>;
}
