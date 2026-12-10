// Air et vol des effets d'ambiance, sans DOM. Le vent n'est pas le même
// partout : une brise de fond, des rafales qui traversent l'écran comme des
// vagues, et des tourbillons qui emportent ensemble les flocons voisins. Ce
// qui tombe a sa propre vitesse, qui rattrape celle de l'air avec un temps de
// retard, et glisse de côté quand il penche. Vitesses en px/s, angles en
// radians, `y` vers le bas.

export interface Vec { x: number; y: number }

/** Ce qui vole : un flocon, une feuille, un pétale, un bonbon. */
export interface Flyer {
  x: number; y: number; vx: number; vy: number;
  /** Vitesse de chute à plat, dans un air calme. */
  fall: number;
  /** Sur la tranche, il tombe `edge` fois plus vite qu'à plat. */
  edge: number;
  /** Prise au vent : 0 = l'air ne le déplace pas, 1 = il suit l'air. */
  windage: number;
  /** Temps mis à rattraper un changement de vent (s) : court pour un flocon, long pour un bonbon. */
  tau: number;
}

/** Force d'une rafale à son plus fort (px/s). */
const GUST = 55;
/** Vitesse de l'air dans les grands et les petits tourbillons (px/s). */
const EDDY_LARGE = 15;
const EDDY_SMALL = 8;
/** Les tourbillons brassent surtout de côté : la part verticale reste sous la vitesse de chute. */
const EDDY_LIFT = 0.6;

export class Air {
  private t = 0;
  private base = 0;
  private right = 0;
  private left = 0;
  private warp = 0;

  /** À appeler une fois par image, avant de lire le vent. */
  frame(t: number): void {
    this.t = t;
    this.base = 16 * Math.sin(t * 0.11) + 8 * Math.sin(t * 0.37 + 1.3);
    // Les rafales montent et retombent, et viennent surtout du côté d'où souffle la brise.
    const swell = 0.5 + 0.5 * Math.sin(t * 0.17 + 0.6);
    const lean = Math.max(-1, Math.min(1, this.base / 18));
    this.right = swell * (0.5 + 0.5 * lean);
    this.left = swell * (0.5 - 0.5 * lean);
    this.warp = 1.9 * Math.sin(t * 0.09);
  }

  /**
   * Brise et rafales seules (px/s, positif vers la droite) : pour la pluie et
   * les grains, trop lourds pour tourner dans les tourbillons.
   */
  flow(x: number, y: number): number {
    const r = Math.max(0, Math.sin(x * 0.0026 + y * 0.0008 - this.t * 0.62 + this.warp));
    const l = Math.max(0, Math.sin(x * 0.0023 - y * 0.0008 + this.t * 0.5 + 2.4 - this.warp));
    return this.base + GUST * (this.right * r * r - this.left * l * l);
  }

  /** Vent complet au point (`x`, `y`), écrit dans `out`. */
  at(x: number, y: number, out: Vec): Vec {
    const t = this.t;
    // Deux tailles de tourbillons qui dérivent avec la neige : l'air tourne sans s'accumuler nulle part.
    const a1 = x * 0.0121 - t * 0.35;
    const b1 = y * 0.0121 - t * 0.5;
    const a2 = x * 0.031 + t * 0.8 + 1.7;
    const b2 = y * 0.029 - t * 1.1;
    out.x = this.flow(x, y) + EDDY_LARGE * Math.sin(a1) * Math.cos(b1) + EDDY_SMALL * Math.sin(a2) * Math.cos(b2);
    out.y = -EDDY_LIFT * (EDDY_LARGE * Math.cos(a1) * Math.sin(b1) + EDDY_SMALL * Math.cos(a2) * Math.sin(b2));
    return out;
  }
}

/** Part de l'écart comblée en `dt` par ce qui rattrape sa cible en un temps `tau`. */
export function follow(dt: number, tau: number): number {
  return tau <= 0 ? 1 : 1 - Math.exp(-dt / tau);
}

/**
 * Vitesse d'équilibre, dans un air calme, d'une plaque penchée de `tilt` : à
 * plat elle descend à `fall` ; penchée, l'air la freine moins et elle glisse
 * du côté qui penche ; sur la tranche elle tombe `edge` fois plus vite.
 */
export function glide(fall: number, edge: number, tilt: number, out: Vec): Vec {
  const s = Math.sin(tilt);
  const c = Math.cos(tilt);
  out.x = fall * (edge - 1) * s * c;
  out.y = fall * (c * c + edge * s * s);
  return out;
}

const GLIDE: Vec = { x: 0, y: 0 };

/**
 * Avance `p` de `dt` : sa vitesse rattrape celle de l'air, plus sa propre
 * glissade. `pace` ralentit le tout (mouvements réduits).
 */
export function fly(p: Flyer, tilt: number, wind: Vec, dt: number, pace = 1): void {
  glide(p.fall, p.edge, tilt, GLIDE);
  const k = follow(dt, p.tau);
  p.vx += ((wind.x * p.windage + GLIDE.x) * pace - p.vx) * k;
  p.vy += ((wind.y * p.windage + GLIDE.y) * pace - p.vy) * k;
  p.x += p.vx * dt;
  p.y += p.vy * dt;
}
