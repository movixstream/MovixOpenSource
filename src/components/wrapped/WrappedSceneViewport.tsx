import { useEffect, useLayoutEffect, useRef, type CSSProperties, type ReactNode } from 'react';
import type { WrappedStageVars } from '@/utils/wrappedStage';
import { motion, usePresence } from 'framer-motion';
import { WrappedRibbonSurface } from './WrappedRibbons';
import { wrappedLeanTiming, wrappedScenePose, wrappedTransitionDuration, WRAPPED_APERTURE_REST, WRAPPED_CAMERA_REST, WRAPPED_EASE_MORPH, WRAPPED_EASE_OUT, WRAPPED_FRAME_ANIMATION, type WrappedTransition } from '@/utils/wrappedMotion';

/**
 * Deux scènes coexistent pendant le glissement, chacune avec son propre défilement.
 * Sur téléphone (`lean`), elles se suivent : la sortante s'éteint et s'en va avant
 * que l'entrante ne soit montée, pour ne jamais payer deux pages de calques à la fois.
 */
export default function WrappedSceneViewport({ children, scene, direction, reducedMotion, colors, onViewport, onMeasure, transitionKind = 'fade', bleed = false, lean = false }: {
    children: ReactNode;
    scene: string;
    direction: number;
    transitionKind?: WrappedTransition;
    reducedMotion: boolean;
    /** Couleurs de l'ambiance pour cette scène : elles restent les siennes pendant le raccord. */
    colors: WrappedStageVars;
    /** Page plein cadre : pas de marges, son gabarit évite lui-même les barres. */
    bleed?: boolean;
    /** Petit écran tactile : pages l'une après l'autre (`AnimatePresence` en mode `wait`). */
    lean?: boolean;
    onViewport: (element: HTMLDivElement) => void;
    onMeasure: (element: HTMLDivElement, contentHeight: number) => void;
}) {
    const [present, safeToRemove] = usePresence();
    const viewportRef = useRef<HTMLDivElement>(null);
    const contentRef = useRef<HTMLDivElement>(null);
    const removeRef = useRef(safeToRemove);
    removeRef.current = safeToRemove;
    const removedRef = useRef(false);
    const finishExit = () => {
        if (removedRef.current) return;
        removedRef.current = true;
        removeRef.current?.();
    };
    const usesClip = !lean && !reducedMotion && transitionKind === 'print';

    useEffect(() => {
        if (present) {
            removedRef.current = false;
            return;
        }
        // Sur téléphone (`lean`), `onAnimationComplete` retire la page dès la fin réelle de son
        // fondu (jamais une coupure sèche en plein fondu) ; ce délai sert de filet si l'onglet dort.
        // Sur ordinateur (`sync`), une sortie immobile se termine aussitôt pour Framer : on garde
        // son image derrière le masque entrant le temps du raccord.
        const delay = lean ? wrappedLeanTiming(transitionKind, reducedMotion).exit * 1000 + 220 : reducedMotion ? 160 : 840;
        const timer = setTimeout(finishExit, delay);
        return () => clearTimeout(timer);
    }, [present, reducedMotion, lean, transitionKind]);

    useLayoutEffect(() => {
        const viewport = viewportRef.current;
        const content = contentRef.current;
        if (!viewport || !content) return;
        viewport.inert = !present;
        if (!present) return;
        onViewport(viewport);
        // Mesurer le contenu en flux, pas les ombres ni les transformations 3D.
        const measure = () => onMeasure(viewport, content.offsetHeight);
        const observer = new ResizeObserver(measure);
        observer.observe(viewport);
        observer.observe(content);
        viewport.addEventListener('scroll', measure, { passive: true });
        measure();
        return () => { observer.disconnect(); viewport.removeEventListener('scroll', measure); };
    }, [present, onViewport, onMeasure]);

    return <motion.div {...WRAPPED_FRAME_ANIMATION} ref={viewportRef} data-wrapped-scene={scene} data-lenis-prevent aria-hidden={!present || undefined}
        custom={{ direction, transitionKind, reducedMotion }} initial="enter" animate="center" exit="exit"
        onAnimationComplete={definition => { if (lean && !present && definition === 'exit') finishExit(); }}
        variants={{
            enter: () => wrappedScenePose(transitionKind, direction, 'enter', reducedMotion, lean),
            center: { opacity: 1, transform: reducedMotion ? 'none' : WRAPPED_CAMERA_REST, ...(usesClip ? { clipPath: WRAPPED_APERTURE_REST } : {}) },
            exit: (navigation: { direction: number; transitionKind: WrappedTransition; reducedMotion: boolean }) => ({
                ...wrappedScenePose(navigation.transitionKind, navigation.direction, 'exit', navigation.reducedMotion, lean),
                transition: lean ? { duration: wrappedLeanTiming(navigation.transitionKind, navigation.reducedMotion).exit, ease: 'easeIn' } : { duration: wrappedTransitionDuration(navigation.transitionKind, navigation.reducedMotion), ease: [...WRAPPED_EASE_MORPH], ...(navigation.transitionKind === 'gallery' && !navigation.reducedMotion ? { opacity: { duration: 0.24 } } : {}) },
            }),
        }}
        transition={lean ? { duration: wrappedLeanTiming(transitionKind, reducedMotion).enter, ease: [...WRAPPED_EASE_OUT] } : { duration: wrappedTransitionDuration(transitionKind, reducedMotion), ease: [...WRAPPED_EASE_MORPH], ...(transitionKind === 'gallery' && !reducedMotion ? { opacity: { duration: 0.24, delay: 0.12 } } : {}) }}
        className={`absolute inset-0 touch-pan-y ${bleed ? 'overflow-hidden' : 'overflow-x-hidden overflow-y-auto overscroll-contain'} ${scene === 'room' ? '' : 'wrapped-stage-ground'} ${present ? '' : 'pointer-events-none'}`}
        style={{ ...colors, backgroundColor: scene === 'room' ? colors['--wrapped-background'] : undefined, zIndex: present ? 1 : 0 } as CSSProperties}>
        <WrappedRibbonSurface scene={scene} />
        <div ref={contentRef} data-bleed={bleed} className={`wrapped-scene-content relative flex min-h-full flex-col ${bleed ? '' : 'justify-center px-5 sm:px-7 lg:px-12'}`}>{children}</div>
    </motion.div>;
}
