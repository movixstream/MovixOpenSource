import type { ReactNode } from 'react';

/**
 * Gabarit plein écran d'une page du Wrapped. Le décor (image, rendu 3D, vidéo,
 * ou à défaut le dégradé à grain de l'ambiance peint par la scène) couvre tout
 * l'écran, sous les barres ; le texte se pose dans une colonne qui évite la
 * barre du haut, celle du bas et l'encoche. La page doit être déclarée plein
 * cadre (`WRAPPED_STAGE_SCENES`) pour que la scène retire ses marges.
 *
 * `flex-1` et non `min-h-full` : la scène n'a qu'une hauteur minimale, où un
 * pourcentage ne se résout pas. Le décor ne couvrirait alors que le haut de
 * l'écran, et le texte resterait en haut.
 */
export default function WrappedStage({ backdrop, children, align = 'end', className = '', label }: {
    backdrop?: ReactNode;
    children: ReactNode;
    /** Place du texte : en bas comme un générique (par défaut), au centre ou en haut. */
    align?: 'start' | 'center' | 'end';
    className?: string;
    label?: string;
}) {
    const justify = align === 'start' ? 'justify-start' : align === 'center' ? 'justify-center' : 'justify-end';
    return <section aria-label={label} className="relative isolate flex w-full flex-1 flex-col">
        {backdrop && <div aria-hidden="true" className="pointer-events-none absolute inset-0 -z-10 overflow-hidden">{backdrop}</div>}
        <div className={`wrapped-stage-column relative mx-auto flex w-full max-w-[36rem] flex-1 flex-col ${justify} ${className}`}>{children}</div>
    </section>;
}

/** Lueur à grain sous un texte : couleur vive de l'ambiance, ou or du n°1. */
export function WrappedGlow({ children, tone = 'primary', className = '' }: {
    children: ReactNode;
    tone?: 'primary' | 'highlight';
    className?: string;
}) {
    return <div className={`relative ${className}`}>
        <div aria-hidden="true" className="wrapped-glow" data-tone={tone} />
        <div className="relative">{children}</div>
    </div>;
}
