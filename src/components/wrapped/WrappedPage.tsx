import { forwardRef, useImperativeHandle, type HTMLAttributes } from 'react';
import { useWrappedUnits } from './useWrappedUnits';

/**
 * Socle d'une page plein cadre du Wrapped (`.wrapped-page` dans `wrapped.css`) :
 * elle couvre tout l'écran, sous les barres, et place elle-même ses blocs avec
 * des centièmes de sa boîte (`--iw`, `--ih`, `--imin`, `--imax`, voir
 * `useWrappedUnits`). La page doit être déclarée dans `WRAPPED_STAGE_SCENES`.
 * `name` devient `data-wrapped-page`, le crochet de sa feuille de style.
 */
const WrappedPage = forwardRef<HTMLElement, { name: string; label?: string } & HTMLAttributes<HTMLElement>>(function WrappedPage({ name, label, className, children, ...rest }, ref) {
    const root = useWrappedUnits<HTMLElement>();
    useImperativeHandle(ref, () => root.current as HTMLElement, [root]);
    return <section ref={root} aria-label={label} {...rest} data-wrapped-page={name} className={className ? `wrapped-page ${className}` : 'wrapped-page'}>{children}</section>;
});

export default WrappedPage;
