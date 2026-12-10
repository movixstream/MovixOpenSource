import { forwardRef, useImperativeHandle, useLayoutEffect, useRef } from 'react';
import { wrappedTunnelStops, type WrappedTunnelColors, type WrappedTunnelKind } from '@/utils/wrappedIntro';
import { wrappedLeanScreen } from '@/utils/wrappedMotion';
import './wrappedIntro.css';

/** Les sept anneaux du tunnel : famille, durée d'un tour (s), sens, écrasement en ellipse (%). */
const RINGS: readonly { kind: WrappedTunnelKind; spin: number; back?: boolean; squash?: number }[] = [
    { kind: 'band', spin: 70 },
    { kind: 'turn', spin: 95, back: true, squash: 3 },
    { kind: 'thin', spin: 70 },
    { kind: 'band', spin: 58 },
    { kind: 'neon', spin: 120, back: true, squash: 4 },
    { kind: 'turn', spin: 82 },
    { kind: 'band', spin: 66, back: true, squash: 2 },
];
/** Un anneau met 16 s à sortir de l'écran ; ils partent l'un après l'autre. */
const CYCLE = 16;
const GAP = CYCLE / RINGS.length;
/** Rayon d'un anneau à sa plus grande taille, en centièmes du grand côté : il a quitté les coins. */
const REACH = 97.2;
const SMALLEST = 0.0306;
/** Grossissement à vitesse constante, comme les parois d'un tunnel qu'on traverse (points également espacés). */
const GROWTH = [0, 0.0132, 0.0318, 0.0583, 0.0958, 0.1489, 0.2242, 0.3309, 0.4823, 0.6965, 1];
/**
 * Pixels du dessin, au plus : un écran de téléphone en 1,5x. Le tunnel était fait de
 * quatorze calques CSS de deux écrans de large ; sur téléphone, la carte graphique
 * n'avait plus de mémoire et laissait des trous partout (titre, boutons, anneaux).
 */
const MAX_PIXELS = 2_400_000;
/** Sur téléphone, des anneaux flous restent nets en 1x et réduisent d'un facteur 4 la mémoire GPU du tunnel. */
const LEAN_MAX_PIXELS = 650_000;

const rates = new WeakMap<HTMLElement, number>();
/** L'allure du tunnel (1 = normale) : calme en attendant, vive pendant l'amorce. */
export function setWrappedTunnelRate(tunnel: HTMLElement, rate: number) {
    rates.set(tunnel, rate);
}

const growth = (progress: number) => {
    const at = Math.min(0.999999, Math.max(0, progress)) * (GROWTH.length - 1), index = Math.floor(at);
    return GROWTH[index] + (GROWTH[index + 1] - GROWTH[index]) * (at - index);
};
const fade = (progress: number) => (progress < 0.07 ? progress / 0.07 : progress > 0.92 ? (1 - progress) / 0.08 : 1);
const frac = (value: number) => value - Math.floor(value);

function readColors(element: HTMLElement): WrappedTunnelColors {
    const style = getComputedStyle(element);
    const read = (name: string) => style.getPropertyValue(name).trim() || '255,255,255';
    return { deep: read('--intro-ring-deep'), vivid: read('--intro-ring-vivid'), light: read('--intro-ring-light'), core: read('--intro-ring-core'), turn: read('--intro-ring-turn') };
}

/**
 * Le tunnel de lumière de l'ouverture : des anneaux aux couleurs de l'ambiance
 * qui grossissent depuis la lampe jusqu'à sortir de l'écran. Un seul canvas,
 * dessiné à chaque image. L'écran de chargement montre le même, calé sur
 * l'horloge de la page pour que le passage de l'un à l'autre ne se voie pas.
 */
const WrappedTunnel = forwardRef<HTMLDivElement>(function WrappedTunnel(_, ref) {
    const node = useRef<HTMLDivElement>(null);
    const canvasRef = useRef<HTMLCanvasElement>(null);
    useImperativeHandle(ref, () => node.current as HTMLDivElement, []);

    useLayoutEffect(() => {
        const tunnel = node.current, canvas = canvasRef.current;
        const ctx = canvas?.getContext('2d', { alpha: true });
        if (!tunnel || !canvas || !ctx) return undefined;
        const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
        const lean = wrappedLeanScreen({ coarse: window.matchMedia?.('(pointer: coarse)').matches ?? false, width: window.innerWidth, height: window.innerHeight });

        // La lampe respire sur la même horloge que les anneaux (voir plus bas).
        const lamp = tunnel.parentElement?.querySelector<HTMLElement>(':scope > .wrapped-intro-lamp');
        if (!reduced && lamp && typeof lamp.getAnimations === 'function') {
            const now = performance.now();
            for (const animation of lamp.getAnimations()) animation.currentTime = now;
        }

        let scale = 1, cx = 0, cy = 0, reach = 0, colors = readColors(tunnel), frames = 0;
        let ringStops = RINGS.map(ring => wrappedTunnelStops(ring.kind, colors));
        // Horloge de la page : l'écran de chargement et l'ouverture tombent sur la même image.
        let clock = reduced ? 0 : performance.now() / 1000, last = performance.now(), frame = 0;

        const resize = () => {
            const box = canvas.getBoundingClientRect(), page = tunnel.getBoundingClientRect();
            const cap = lean ? 1 : 1.5;
            const maxPixels = lean ? LEAN_MAX_PIXELS : MAX_PIXELS;
            scale = Math.min(window.devicePixelRatio || 1, cap, Math.sqrt(maxPixels / Math.max(1, box.width * box.height)));
            const w = Math.max(1, Math.round(box.width * scale)), h = Math.max(1, Math.round(box.height * scale));
            // Le canvas déborde un peu de la page (pour le regard) : le centre et la taille sont ceux de la page.
            cx = (page.left + page.width / 2 - box.left) * scale;
            cy = (page.top + page.height / 2 - box.top) * scale;
            reach = REACH / 100 * Math.max(page.width, page.height) * scale;
            if (canvas.width !== w) canvas.width = w;
            if (canvas.height !== h) canvas.height = h;
        };

        const draw = (spinClock: number) => {
            ctx.setTransform(1, 0, 0, 1, 0, 0);
            ctx.clearRect(0, 0, canvas.width, canvas.height);
            const far = Math.hypot(canvas.width, canvas.height);
            RINGS.forEach((ring, index) => {
                const progress = frac((clock + index * GAP) / CYCLE);
                const alpha = fade(progress);
                const radius = reach * (SMALLEST + (1 - SMALLEST) * growth(progress));
                if (alpha <= 0 || radius < 1) return;
                const stops = ringStops[index];
                // Tout ce qui est en dehors de l'écran n'est pas dessiné.
                if (radius * stops[0][0] > far) return;
                const gradient = ctx.createRadialGradient(0, 0, 0, 0, 0, radius);
                gradient.addColorStop(0, stops[0][1]);
                for (const [at, color] of stops) gradient.addColorStop(at, color);
                const turn = (ring.back ? -1 : 1) * frac(spinClock / ring.spin) * Math.PI * 2;
                ctx.setTransform(1, 0, 0, 1, cx, cy);
                ctx.rotate(turn);
                ctx.scale(1 - 2 * (ring.squash ?? 0) / 100, 1);
                ctx.globalAlpha = alpha;
                ctx.fillStyle = gradient;
                // Seul l'anneau : le creux, transparent, n'est pas peint.
                ctx.beginPath();
                ctx.arc(0, 0, radius, 0, Math.PI * 2);
                ctx.arc(0, 0, radius * stops[0][0], 0, Math.PI * 2, true);
                ctx.fill();
            });
            ctx.globalAlpha = 1;
        };

        const tick = (now: number) => {
            frame = window.requestAnimationFrame(tick);
            const dt = Math.min(0.1, Math.max(0, (now - last) / 1000));
            last = now;
            if (document.hidden) return;
            // La page s'en va en plein compte : le tunnel s'arrête net, comme le reste.
            if (tunnel.closest('[data-leaving=true]')) return;
            clock += dt * (rates.get(tunnel) ?? 1);
            // L'ambiance peut changer : ses couleurs sont relues de temps en temps.
            if (++frames % 30 === 0) {
                const next = readColors(tunnel);
                if (next.deep !== colors.deep || next.vivid !== colors.vivid || next.light !== colors.light || next.core !== colors.core || next.turn !== colors.turn) {
                    colors = next;
                    ringStops = RINGS.map(ring => wrappedTunnelStops(ring.kind, colors));
                }
            }
            draw(now / 1000);
        };

        resize();
        const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => {
            resize();
            if (reduced) draw(0);
        });
        observer?.observe(canvas);
        if (reduced) draw(0);
        else frame = window.requestAnimationFrame(tick);
        return () => {
            window.cancelAnimationFrame(frame);
            observer?.disconnect();
            canvas.width = 0;
            canvas.height = 0;
        };
    }, []);

    return <div ref={node} className="wrapped-intro-tunnel"><canvas ref={canvasRef} className="wrapped-intro-tunnel-canvas" /></div>;
});

export default WrappedTunnel;
