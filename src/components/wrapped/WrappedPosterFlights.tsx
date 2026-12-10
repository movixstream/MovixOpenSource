import { useLayoutEffect, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { wrappedTransitionDuration, WRAPPED_EASE_MORPH, WRAPPED_FRAME_ANIMATION, type WrappedTransition } from '@/utils/wrappedMotion';
import { wrappedPosterDissolve, WRAPPED_POSTER_DISSOLVE_AT, type WrappedPosterBox } from '@/utils/wrappedPosterGeometry';
import WrappedImage from './WrappedImage';

type Flight = { key: string; src: string | null; title: string; from: WrappedPosterBox; to: WrappedPosterBox; dissolve?: boolean };

const SHARED = '[data-wrapped-poster][data-wrapped-shared="true"]';

/** Une seule image suit le raccord, hors des masques et perspectives des deux scènes. */
export default function WrappedPosterFlights({ from, to, kind, reduced }: {
    from: string; to: string; kind: WrappedTransition; reduced: boolean;
}) {
    const root = useRef<HTMLDivElement>(null);
    const [flights, setFlights] = useState<Flight[]>([]);
    useLayoutEffect(() => {
        const layer = root.current;
        const stage = layer?.parentElement;
        // Du quiz à la salle, la page d'arrivée n'a pas d'affiche partagée : celle du gagnant avance vers l'écran
        // et se fond dans l'image du film, pendant que les lumières baissent.
        const dissolve = kind === 'dim' && from === 'quiz' && to === 'room';
        if (!layer || !stage || reduced || !(dissolve || ['poster', 'podium', 'stamp', 'print'].includes(kind))) return;
        const viewports = Array.from(stage.querySelectorAll<HTMLElement>('[data-wrapped-scene]'));
        const outgoing = viewports.find(element => element.dataset.wrappedScene === from && element.getAttribute('aria-hidden') === 'true');
        const incoming = viewports.find(element => element.dataset.wrappedScene === to && element.getAttribute('aria-hidden') !== 'true');
        if (!outgoing || !incoming) return;
        const origin = layer.getBoundingClientRect();
        const box = (element: HTMLElement): WrappedPosterBox => {
            const rect = element.getBoundingClientRect();
            return { x: rect.left - origin.left, y: rect.top - origin.top, width: rect.width, height: rect.height };
        };
        const targets = dissolve ? [] : Array.from(incoming.querySelectorAll<HTMLElement>(SHARED));
        const hidden: HTMLElement[] = [];
        const cards = new Set<HTMLElement>();
        const next: Flight[] = [];
        for (const source of outgoing.querySelectorAll<HTMLElement>(SHARED)) {
            const target = targets.find(element => element.dataset.wrappedPoster === source.dataset.wrappedPoster);
            if (!target && !dissolve) continue;
            const start = box(source);
            const image = source.querySelector('img');
            const src = image?.currentSrc || image?.src || null;
            // Sans image, rien à fondre dans le film : la page sort comme les autres.
            const end = target ? box(target) : src ? wrappedPosterDissolve(start, origin) : null;
            if (!end || !start.width || !end.width || start.y + start.height < 0 || start.y > origin.height) continue;
            next.push({ key: source.dataset.wrappedPoster!, from: start, to: end, src, title: image?.alt || source.textContent || '', dissolve: !target });
            for (const element of target ? [source, target] : [source]) {
                element.dataset.wrappedFlight = 'true'; hidden.push(element);
                const card = element.closest<HTMLElement>('[data-wrapped-card]');
                if (card) { card.dataset.wrappedFlight = 'true'; cards.add(card); }
            }
            if (dissolve) break;
        }
        setFlights(next);
        return () => {
            hidden.forEach(element => { delete element.dataset.wrappedFlight; });
            cards.forEach(element => { delete element.dataset.wrappedFlight; });
        };
    }, [from, to, kind, reduced]);

    const duration = wrappedTransitionDuration(kind);
    return <div ref={root} aria-hidden="true" className="pointer-events-none absolute inset-0 z-30 overflow-hidden" data-wrapped-flights>
        {flights.map(flight => <motion.div {...WRAPPED_FRAME_ANIMATION} key={flight.key} data-wrapped-flight-poster={flight.key}
            className="absolute left-0 top-0 origin-top-left" style={{ width: flight.from.width, height: flight.from.height }}
            initial={{ x: flight.from.x, y: flight.from.y, scaleX: 1, scaleY: 1, opacity: 1 }}
            animate={{ x: flight.to.x, y: flight.to.y, scaleX: flight.to.width / flight.from.width, scaleY: flight.to.height / flight.from.height, opacity: flight.dissolve ? 0 : 1 }}
            transition={{
                duration, ease: [...WRAPPED_EASE_MORPH],
                // L'affiche reste pleine tant qu'elle décolle, puis laisse voir le film à travers elle.
                ...(flight.dissolve ? { opacity: { duration: duration * (1 - WRAPPED_POSTER_DISSOLVE_AT), delay: duration * WRAPPED_POSTER_DISSOLVE_AT, ease: 'linear' } } : {}),
            }}>
            <WrappedImage src={flight.src} alt={flight.title} className="h-full w-full shadow-[0_16px_32px_rgba(0,0,0,0.24)]" />
        </motion.div>)}
    </div>;
}
