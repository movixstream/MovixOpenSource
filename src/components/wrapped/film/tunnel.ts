/**
 * Le tunnel de lumière de l'ambiance, celui de l'ouverture du récit et des images
 * partagées (`ground` et `scrim` dans `wrappedPageCard.ts`), mais qui avance :
 * `phase` compte les anneaux passés. Sert au compteur d'heures et au carton final.
 */
import type { WrappedThemeId } from '@/types/wrapped';
import { wrappedIntroColors } from '@/utils/wrappedIntro';
import { glow, rgba } from '@/utils/wrappedPageCardKit';
import { H, W, clamp, release, sheet, type Env } from './kit';

/** Les anneaux, du centre vers le bord : mêmes familles et même pas qu'à l'écran. */
const RING_KINDS = ['band', 'turn', 'thin', 'band', 'neon', 'turn', 'band'] as const;
type RingKind = typeof RING_KINDS[number];
const RING_STEP = 1.645;
/**
 * Rayon des anneaux dessinés d'avance, en pixels. Un dégradé de dix-huit
 * couleurs par anneau et par image coûte cher ; une image d'anneau qu'on
 * étire, presque rien. Au-delà de ce rayon l'anneau est agrandi : ses bords,
 * larges de 0,6 % du rayon, le supportent.
 */
const SPRITE_RADIUS = 512;
/** Le rayon qui convient à une toile : celui de la maquette pour 720 de large et plus, moins en dessous. */
const spriteRadius = (density: number) => Math.round(SPRITE_RADIUS * clamp(density * 1.5, 0.5, 1));

/** Les couleurs d'un anneau le long de son rayon (0 au centre, 1 au bord). */
function ringStops(kind: RingKind, theme: WrappedThemeId): [number, string][] {
    const colors = wrappedIntroColors(theme);
    const deep = colors['--intro-ring-deep'], vivid = colors['--intro-ring-vivid'], light = colors['--intro-ring-light'], core = colors['--intro-ring-core'], turn = colors['--intro-ring-turn'];
    const c = (rgb: string, value = 1) => `rgba(${rgb},${value})`;
    if (kind === 'band') return [
        [0.54, c(vivid, 0)], [0.714, c(vivid, 0.22)], [0.72, c(deep)], [0.756, c(deep)], [0.762, c(vivid)], [0.796, c(vivid)], [0.802, c(light)], [0.826, c(light)],
        [0.832, c(core)], [0.85, c(core)], [0.856, c(light)], [0.874, c(light)], [0.88, c(vivid)], [0.9, c(vivid)], [0.906, c(deep)], [0.924, c(deep)], [0.93, c(vivid, 0.22)], [1, c(vivid, 0)],
    ];
    if (kind === 'turn') return [
        [0.56, c(vivid, 0)], [0.734, c(vivid, 0.2)], [0.74, c(deep)], [0.77, c(deep)], [0.776, c(vivid)], [0.804, c(vivid)], [0.81, c(light)], [0.83, c(light)],
        [0.836, c(core)], [0.852, c(core)], [0.858, c(turn)], [0.894, c(turn)], [0.9, c(deep)], [0.92, c(deep)], [0.926, c(vivid, 0.2)], [1, c(vivid, 0)],
    ];
    if (kind === 'neon') return [[0.6, c(vivid, 0)], [0.73, c(deep)], [0.79, c(vivid)], [0.835, c(core)], [0.88, c(vivid)], [0.93, c(deep)], [1, c(vivid, 0)]];
    return [[0.876, c(core, 0)], [0.89, c(core, 0.95)], [0.904, c(core, 0.95)], [0.918, c(core, 0)]];
}

/** Un anneau de rayon `radius` autour de (x, y), peint dans le carré qui le contient. */
function paintRing(ctx: CanvasRenderingContext2D, stops: [number, string][], x: number, y: number, radius: number) {
    const ring = ctx.createRadialGradient(x, y, 0, x, y, radius);
    ring.addColorStop(0, stops[0][1]);
    for (const [at, color] of stops) ring.addColorStop(at, color);
    ctx.fillStyle = ring;
    ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
}

interface Rings { sprites: Record<RingKind, HTMLCanvasElement>; users: number }
const HELD = new Map<string, Rings>();
const heldKey = (theme: WrappedThemeId, density: number) => `${theme}:${spriteRadius(density)}`;

/**
 * Dessine d'avance les anneaux de l'ambiance, pour les plans qui montrent le
 * tunnel. Renvoie de quoi les rendre : les images partent quand plus aucun
 * plan ne les tient.
 */
export function holdTunnel(theme: WrappedThemeId, density = 1): () => void {
    const key = heldKey(theme, density);
    let rings = HELD.get(key);
    if (!rings) {
        const radius = spriteRadius(density);
        const sprite = (kind: RingKind) => {
            const layer = sheet(radius * 2, radius * 2);
            paintRing(layer.ctx, ringStops(kind, theme), radius, radius, radius);
            return layer.canvas;
        };
        rings = { sprites: { band: sprite('band'), turn: sprite('turn'), thin: sprite('thin'), neon: sprite('neon') }, users: 0 };
        HELD.set(key, rings);
    }
    const held = rings;
    held.users += 1;
    let done = false;
    return () => {
        if (done) return;
        done = true;
        held.users -= 1;
        if (held.users > 0) return;
        release(...Object.values(held.sprites));
        if (HELD.get(key) === held) HELD.delete(key);
    };
}

/**
 * L'encre, puis les anneaux autour du point (x, y). L'anneau de rang `k` a pour
 * rayon `base × pas^(k + phase)` : quand `phase` gagne 1, chacun a pris la place
 * du suivant, sans saut. Sans `holdTunnel`, chaque anneau est un dégradé : même
 * image, bien plus lente.
 */
export function tunnel(ctx: CanvasRenderingContext2D, env: Env, x: number, y: number, base: number, phase: number, alpha = 0.86) {
    const { tone } = env;
    ctx.fillStyle = tone.ink;
    ctx.fillRect(-W, -H, W * 3, H * 3);
    glow(ctx, x, y, Math.max(W, H) * 0.7, tone.deep, 0.3);

    const sprites = HELD.get(heldKey(env.theme, env.density))?.sprites;
    const far = Math.hypot(Math.max(x, W - x), Math.max(y, H - y));
    const whole = Math.floor(phase), part = phase - whole;
    ctx.save();
    ctx.globalAlpha = alpha;
    for (let rank = -7; rank < 40; rank += 1) {
        const radius = base * RING_STEP ** (rank + part);
        if (radius * 0.54 >= far) break;
        if (radius < 10) continue;
        const kind = RING_KINDS[(((rank - whole) % RING_KINDS.length) + RING_KINDS.length) % RING_KINDS.length];
        if (sprites) ctx.drawImage(sprites[kind], x - radius, y - radius, radius * 2, radius * 2);
        else paintRing(ctx, ringStops(kind, env.theme), x, y, radius);
    }
    ctx.restore();
}

/** Voile d'encre en ellipse sous le contenu : les anneaux restent sur les bords. */
export function scrim(ctx: CanvasRenderingContext2D, env: Env, x: number, y: number, rx: number, ry: number, strength = 1) {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(1, ry / rx);
    const shade = ctx.createRadialGradient(0, 0, 0, 0, 0, rx);
    shade.addColorStop(0, rgba(env.tone.ink, 0.92 * strength));
    shade.addColorStop(0.6, rgba(env.tone.ink, 0.74 * strength));
    shade.addColorStop(1, rgba(env.tone.ink, 0));
    ctx.fillStyle = shade;
    ctx.fillRect(-rx, -rx, rx * 2, rx * 2);
    ctx.restore();
}
