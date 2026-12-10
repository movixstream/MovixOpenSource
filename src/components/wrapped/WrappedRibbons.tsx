import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, type ReactNode, type RefObject } from 'react';
import { useReducedMotion } from 'framer-motion';
import type { WrappedThemeId } from '@/types/wrapped';
import { wrappedRibbonShape } from '@/utils/wrappedRibbons';
import { createWrappedRibbonEngine, type WrappedRibbonEngine } from './wrappedRibbonEngine';
import { useWrappedSound } from './wrappedSoundContext';

type RibbonHub = {
    /** Les fonds des pages à l'écran. */
    surfaces: Set<HTMLCanvasElement>;
    /** Une surface vient d'arriver ou de partir : peint aussitôt avant le premier rendu ou endort le moteur. */
    refresh: () => void;
};

const RibbonContext = createContext<RibbonHub | null>(null);

/**
 * Le fond vivant du Wrapped : de larges rubans de lumière aux couleurs de
 * l'ambiance coulent derrière les pages, changent de forme à chaque page et
 * battent avec la musique. Ils répondent au toucher : le doigt qui glisse les
 * tire comme une gelée, un tap lance une onde, un appui long les enroule en
 * tourbillon, et ils viennent sous le doigt même au milieu de l'écran. Un
 * seul rendu pour tout le récit ; chaque page en montre la copie dans son
 * fond (`WrappedRibbonSurface`).
 */
export default function WrappedRibbons({ host, scene, theme, lean = false, children }: {
    /** L'élément dont on écoute les gestes : la scène du récit. */
    host: RefObject<HTMLElement | null>;
    /** Page affichée (ou « details ») : elle choisit la forme des rubans. */
    scene: string;
    theme: WrappedThemeId;
    /** Téléphone : libère le contexte WebGL hors des pages à rubans. */
    lean?: boolean;
    children: ReactNode;
}) {
    const reduced = Boolean(useReducedMotion());
    const sound = useWrappedSound();
    const soundRef = useRef(sound);
    soundRef.current = sound;
    const engineRef = useRef<WrappedRibbonEngine | null>(null);
    const latest = useRef({ scene, theme });
    latest.current = { scene, theme };
    const hub = useMemo<RibbonHub>(() => ({ surfaces: new Set(), refresh: () => engineRef.current?.refresh() }), []);

    useEffect(() => {
        const stage = host.current;
        if (!stage) return;
        const engine = createWrappedRibbonEngine({
            stage, surfaces: hub.surfaces, reduced, lean, scene: latest.current.scene, theme: latest.current.theme,
            nextBeat: () => soundRef.current.enabled ? soundRef.current.beatDelay(0) : null,
        });
        engineRef.current = engine;
        engine?.refresh();
        return () => {
            engine?.dispose();
            if (engineRef.current === engine) engineRef.current = null;
        };
    }, [host, hub, reduced, lean]);
    useEffect(() => { engineRef.current?.setScene(scene); }, [scene]);
    useEffect(() => { engineRef.current?.setTheme(theme); }, [theme]);

    return <RibbonContext.Provider value={hub}>{children}</RibbonContext.Provider>;
}

/** Le fond à rubans d'une page ; rien pour une page qui a déjà son décor. Il ne défile pas avec elle. */
export function WrappedRibbonSurface({ scene }: { scene: string }) {
    const hub = useContext(RibbonContext);
    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    const on = wrappedRibbonShape(scene) !== null;

    useLayoutEffect(() => {
        const canvas = canvasRef.current;
        if (!hub || !on || !canvas) return;
        hub.surfaces.add(canvas);
        hub.refresh();
        return () => {
            hub.surfaces.delete(canvas);
            canvas.width = canvas.height = 0;
            hub.refresh();
        };
    }, [hub, on]);

    if (!hub || !on) return null;
    return <div aria-hidden="true" className="wrapped-ribbons"><canvas ref={canvasRef} /></div>;
}
