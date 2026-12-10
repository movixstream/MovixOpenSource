import type { ReactNode } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { WRAPPED_EASE_OUT, WRAPPED_FRAME_ANIMATION } from '@/utils/wrappedMotion';
import { useWrappedBeatDelay } from './wrappedSoundContext';

/**
 * Entrée du contenu après le départ caméra ; ne pas englober une affiche
 * partagée. Avec la musique, l'entrée attend le temps suivant.
 */
export default function WrappedReveal({ children, className, delay = 0.2, axis = 'y', distance = 26 }: {
    children: ReactNode; className?: string; delay?: number; axis?: 'x' | 'y'; distance?: number;
}) {
    const reduced = useReducedMotion();
    const onBeat = useWrappedBeatDelay(delay);
    return <motion.div {...WRAPPED_FRAME_ANIMATION} className={className}
        initial={reduced ? false : { opacity: 0, transform: `translate${axis.toUpperCase()}(${distance}px)` }}
        animate={{ opacity: 1, transform: 'none' }}
        transition={{ duration: reduced ? 0 : 0.52, delay: reduced ? 0 : onBeat, ease: [...WRAPPED_EASE_OUT] }}>
        {children}
    </motion.div>;
}
