/**
 * Moteur des rubans du Wrapped : il écoute les gestes sur la scène, fait
 * avancer les formes et les ressorts du toucher, dessine une image par
 * rafraîchissement et la recopie dans le fond de chaque page à l'écran (deux
 * pendant un raccord : elles montrent le même fond, qui se transforme d'une
 * forme à l'autre). Sans React : `WrappedRibbons.tsx` le branche au récit.
 */
import type { WrappedThemeId } from '@/types/wrapped';
import { wrappedHaptic } from '@/utils/wrappedHaptics';
import {
    WRAPPED_RIBBON_TAP_MS, WRAPPED_RIBBON_TAP_SLOP, addWrappedRibbonRipple, blendWrappedRibbonShape, createWrappedRibbonTouch,
    stepWrappedRibbonTouch, wrappedFollow, wrappedRibbonColors, wrappedRibbonShape, wrappedRibbonSize, wrappedTilt, type WrappedRibbonShape,
} from '@/utils/wrappedRibbons';
import { createWrappedRibbonGl, type WrappedRibbonGl } from './wrappedRibbonGl';

/** Un appui sur une commande (bouton, lien, champ) reste à la commande : ni onde ni tourbillon. */
const CONTROLS = 'button,a,input,select,textarea,summary,[role="button"]';

export type WrappedRibbonEngine = {
    setScene: (scene: string) => void;
    setTheme: (theme: WrappedThemeId) => void;
    /** Signale qu'une surface vient d'arriver ou de partir : peint aussitôt, ou met le moteur en veille. */
    refresh: () => void;
    dispose: () => void;
};

export type WrappedRibbonOptions = {
    /** L'élément dont on écoute les gestes et dont on prend la taille : la scène du récit. */
    stage: HTMLElement;
    /** Les fonds des pages à l'écran ; l'ensemble change au fil des raccords. */
    surfaces: Set<HTMLCanvasElement>;
    scene: string;
    theme: WrappedThemeId;
    /** « Moins d'animations » : une image fixe par page, sans geste ni mouvement. */
    reduced: boolean;
    /** Petit écran tactile : libère le contexte WebGL dès qu'aucune page à rubans n'est à l'écran. */
    lean?: boolean;
    /** Attente (s) jusqu'au prochain temps de la musique, ou `null` sans musique : les rubans battent avec elle. */
    nextBeat?: () => number | null;
};

/** @returns `null` sans rendu graphique dans ce navigateur : le fond reste tel qu'il était. */
export function createWrappedRibbonEngine({ stage, surfaces, scene, theme, reduced, lean = false, nextBeat }: WrappedRibbonOptions): WrappedRibbonEngine | null {
    // Le contexte WebGL n'est créé qu'au moment où une page à rubans se monte : sur les
    // scènes à décor opaque (ouverture, salle, rideaux, statuette 3D…), zéro contexte GPU.
    let gl: WrappedRibbonGl | null = null;
    let unavailable = false;

    let target: WrappedRibbonShape | null = wrappedRibbonShape(scene);
    const shape: WrappedRibbonShape = { ...(target ?? wrappedRibbonShape('details') as WrappedRibbonShape) };
    let colors = wrappedRibbonColors(theme);
    const touch = createWrappedRibbonTouch();
    const pointer = { x: 0, y: 0, vx: 0, vy: 0, at: 0, inside: false, mouse: false };
    let press: { id: number; x: number; y: number; at: number; moved: boolean; plain: boolean; held: boolean } | null = null;
    const tilt = { x: 0, y: 0 };
    let tiltTarget = { x: 0, y: 0 };
    let time = 0, phase = 0, rush = 0, pulse = 0, beatWait: number | null = null;
    let left = 0, top = 0, width = 1, height = 1;
    let frame = 0, last = 0, disposed = false;

    const ensureGl = (): WrappedRibbonGl | null => {
        if (disposed || unavailable) return null;
        if (!gl) {
            gl = createWrappedRibbonGl();
            if (!gl) { unavailable = true; return null; }
            const [w, h] = wrappedRibbonSize(width, height);
            gl.resize(w, h);
        }
        return gl;
    };

    const releaseGl = () => {
        if (!gl) return;
        gl.dispose();
        gl = null;
    };

    const stopLoop = () => {
        if (!frame) return;
        cancelAnimationFrame(frame);
        frame = 0;
    };

    const measure = () => {
        const bounds = stage.getBoundingClientRect();
        left = bounds.left; top = bounds.top;
        width = Math.max(1, bounds.width); height = Math.max(1, bounds.height);
        if (gl) {
            const [w, h] = wrappedRibbonSize(width, height);
            gl.resize(w, h);
        }
        if (reduced && surfaces.size) paint();
    };

    /** Dessine l'image courante et la recopie dans chaque fond de page. */
    const paint = () => {
        if (!surfaces.size) return;
        const renderer = ensureGl();
        if (!renderer) return;
        if (!renderer.draw({ time, phase, shape, colors, touch, pulse, tilt })) return;
        for (const surface of surfaces) {
            if (surface.width !== renderer.canvas.width) surface.width = renderer.canvas.width;
            if (surface.height !== renderer.canvas.height) surface.height = renderer.canvas.height;
            const context = surface.getContext('2d');
            if (!context) continue;
            context.clearRect(0, 0, surface.width, surface.height);
            context.drawImage(renderer.canvas, 0, 0);
        }
    };

    const startLoop = () => {
        if (reduced || disposed || frame || !surfaces.size || document.visibilityState === 'hidden') return;
        last = performance.now();
        frame = requestAnimationFrame(tick);
    };

    const place = (event: PointerEvent) => {
        // Même repère que le rendu : centre de l'écran, hauteur de 1.
        const x = ((event.clientX - left) / width - 0.5) * width / height, y = (event.clientY - top) / height - 0.5;
        // Même horloge que la boucle de dessin.
        const stamp = performance.now();
        const elapsed = stamp - pointer.at;
        if (pointer.inside && elapsed > 0 && elapsed < 120) {
            // Vitesse lissée : un seul événement brusque ne déchire pas les rubans.
            pointer.vx += ((x - pointer.x) / elapsed * 1000 - pointer.vx) * 0.5;
            pointer.vy += ((y - pointer.y) / elapsed * 1000 - pointer.vy) * 0.5;
        } else {
            pointer.vx = 0; pointer.vy = 0;
        }
        pointer.x = x; pointer.y = y; pointer.at = stamp;
        pointer.mouse = event.pointerType === 'mouse';
        pointer.inside = true;
    };
    const down = (event: PointerEvent) => {
        if (!surfaces.size || !event.isPrimary || event.button !== 0) return;
        pointer.inside = false;
        place(event);
        const plain = !(event.target instanceof Element && event.target.closest(CONTROLS));
        press = { id: event.pointerId, x: event.clientX, y: event.clientY, at: performance.now(), moved: false, plain, held: false };
    };
    const move = (event: PointerEvent) => {
        if (!surfaces.size || !event.isPrimary) return;
        // Un doigt ne compte que posé ; la souris agit dès qu'elle survole.
        if (event.pointerType !== 'mouse' && !press) return;
        place(event);
        if (press && !press.moved && Math.hypot(event.clientX - press.x, event.clientY - press.y) > WRAPPED_RIBBON_TAP_SLOP) press.moved = true;
    };
    const release = (event: PointerEvent, cancelled: boolean) => {
        if (!press || press.id !== event.pointerId) return;
        const ended = press;
        press = null;
        if (!pointer.mouse) pointer.inside = false;
        if (cancelled || !ended.plain) return;
        // Fin d'un appui long : le tourbillon se défait et une grande onde part. Un tap : une onde.
        if (ended.held) addWrappedRibbonRipple(touch, pointer.x, pointer.y, 1.5);
        else if (!ended.moved && performance.now() - ended.at < WRAPPED_RIBBON_TAP_MS) addWrappedRibbonRipple(touch, pointer.x, pointer.y, 1);
    };
    const up = (event: PointerEvent) => release(event, false);
    const cancel = (event: PointerEvent) => release(event, true);
    const away = () => { pointer.inside = false; press = null; };
    const leave = (event: PointerEvent) => { if (event.pointerType === 'mouse') pointer.inside = false; };
    const orient = (event: DeviceOrientationEvent) => { if (surfaces.size) tiltTarget = wrappedTilt(event.beta, event.gamma); };
    const visibility = () => {
        if (document.visibilityState === 'hidden') stopLoop();
        else startLoop();
    };

    const tick = (now: number) => {
        frame = 0;
        // Aucune page à rubans à l'écran : la boucle s'endort jusqu'à la prochaine.
        if (disposed || !surfaces.size || document.visibilityState === 'hidden') return;
        // Onglet revenu au premier plan : un pas borné, pas un bond de plusieurs secondes.
        const dt = Math.min(0.05, Math.max(0, (now - last) / 1000));
        last = now;
        time += dt;
        if (press && press.plain && !press.held && now - press.at >= WRAPPED_RIBBON_TAP_MS) {
            press.held = true;
            wrappedHaptic('tick');
        }
        // Sans nouvel événement, le doigt est immobile : sa vitesse retombe.
        if (now - pointer.at > 60) { pointer.vx = wrappedFollow(pointer.vx, 0, 12, dt); pointer.vy = wrappedFollow(pointer.vy, 0, 12, dt); }
        tilt.x = wrappedFollow(tilt.x, tiltTarget.x, 3, dt);
        tilt.y = wrappedFollow(tilt.y, tiltTarget.y, 3, dt);
        stepWrappedRibbonTouch(touch, { x: pointer.x, y: pointer.y, vx: pointer.vx, vy: pointer.vy, inside: pointer.inside, pressed: Boolean(press), held: Boolean(press?.held) }, dt);
        // D'une page à l'autre, la forme glisse vers la suivante et les rubans filent un instant.
        if (target) blendWrappedRibbonShape(shape, target, 1 - Math.exp(-dt * 3.2));
        rush = wrappedFollow(rush, 0, 2.5, dt);
        phase += dt * shape.speed * (1 + rush * 5);
        // La musique : à chaque temps, l'attente du prochain remonte d'un coup ; les rubans gonflent.
        const wait = nextBeat?.() ?? null;
        if (wait !== null && beatWait !== null && wait > beatWait + 0.08) pulse = 1;
        beatWait = wait;
        pulse = wrappedFollow(pulse, 0, 5, dt);
        paint();
        if (!disposed && surfaces.size && document.visibilityState !== 'hidden') frame = requestAnimationFrame(tick);
    };

    const observer = new ResizeObserver(measure);
    observer.observe(stage);
    measure();
    const passive = { capture: true, passive: true } as const;
    // Là où le navigateur demande une permission pour le mouvement (iPhone), on s'en passe : pas de fenêtre de plus.
    const motion = !reduced && typeof DeviceOrientationEvent !== 'undefined' && typeof (DeviceOrientationEvent as unknown as { requestPermission?: unknown }).requestPermission !== 'function';
    if (!reduced) {
        stage.addEventListener('pointerdown', down, passive);
        stage.addEventListener('pointermove', move, passive);
        stage.addEventListener('pointerleave', leave, { passive: true });
        // Fin du geste écoutée sur la fenêtre : un doigt relevé hors de la scène relâche quand même les rubans.
        window.addEventListener('pointerup', up, passive);
        window.addEventListener('pointercancel', cancel, passive);
        window.addEventListener('blur', away);
        document.addEventListener('visibilitychange', visibility);
        if (motion) window.addEventListener('deviceorientation', orient, { passive: true });
        startLoop();
    }

    return {
        setScene(next) {
            const wanted = wrappedRibbonShape(next);
            // Une page sans rubans garde la forme en cours : ils reprendront de là.
            if (!wanted || wanted === target) { target = wanted ?? target; return; }
            target = wanted;
            rush = 1;
            if (reduced) { Object.assign(shape, wanted); paint(); }
        },
        setTheme(next) {
            colors = wrappedRibbonColors(next);
            if (surfaces.size) paint();
        },
        refresh() {
            if (disposed) return;
            if (!surfaces.size) {
                stopLoop();
                // Sur téléphone, libère immédiatement le contexte WebGL (évite deux WebGL avec la statuette 3D).
                if (lean) releaseGl();
                return;
            }
            // Peint tout de suite avant le premier affichage : la nouvelle page ne clignote jamais à vide.
            paint();
            startLoop();
        },
        dispose() {
            disposed = true;
            stopLoop();
            observer.disconnect();
            stage.removeEventListener('pointerdown', down, { capture: true });
            stage.removeEventListener('pointermove', move, { capture: true });
            stage.removeEventListener('pointerleave', leave);
            window.removeEventListener('pointerup', up, { capture: true });
            window.removeEventListener('pointercancel', cancel, { capture: true });
            window.removeEventListener('blur', away);
            document.removeEventListener('visibilitychange', visibility);
            if (motion) window.removeEventListener('deviceorientation', orient);
            releaseGl();
        },
    };
}
