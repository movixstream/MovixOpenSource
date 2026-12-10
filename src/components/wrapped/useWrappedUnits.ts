import { useLayoutEffect, useRef, type RefObject } from 'react';

/**
 * Les tailles d'une page plein cadre sont des centièmes de sa boîte : `--iw`
 * (largeur), `--ih` (hauteur), `--imin` et `--imax`, posés en pixels avant la
 * première image puis à chaque changement de taille. Les unités de conteneur
 * (`cqh`) valent zéro ici : la hauteur de la scène vient d'une chaîne flex.
 *
 * La boîte se mesure hors transformation (`offsetWidth`) : pendant un raccord,
 * la scène est agrandie ou déplacée, et son rectangle à l'écran mentirait.
 */
export function useWrappedUnits<T extends HTMLElement>(): RefObject<T> {
    const ref = useRef<T>(null);
    useLayoutEffect(() => {
        const root = ref.current;
        if (!root) return undefined;
        const measure = () => {
            const width = root.offsetWidth, height = root.offsetHeight;
            if (!width || !height) return;
            for (const [name, value] of [['--iw', width], ['--ih', height], ['--imin', Math.min(width, height)], ['--imax', Math.max(width, height)]] as const) root.style.setProperty(name, `${value / 100}px`);
        };
        measure();
        if (typeof ResizeObserver === 'undefined') return undefined;
        const observer = new ResizeObserver(measure);
        observer.observe(root);
        return () => observer.disconnect();
    }, []);
    return ref;
}
