/* Liste des images du thème Noël : nom, taille (px CSS), échelle de rendu, qualité WebP, dessin.
   Lue par generate.html ; écrite sur le disque par ../generate-christmas-assets.mjs. */

const ASSETS = [];
const asset = (name, w, h, scale, quality, paint) => ASSETS.push({ name, w, h, scale, quality, paint });

/** Contexte jetable : sert à rejouer un tirage (positions des ampoules) sans rien peindre. */
const ghost = () => {
  const c = document.createElement('canvas');
  c.width = c.height = 4;
  return c.getContext('2d');
};

/** Lueurs seules, pour le calque qui scintille par-dessus les ampoules. */
function glowDots(g, bulbs) {
  for (const b of bulbs) {
    const rad = 29 * b.s;
    const gr = g.createRadialGradient(b.x, b.y, 0, b.x, b.y, rad);
    gr.addColorStop(0, 'rgba(255,232,170,.95)');
    gr.addColorStop(0.2, 'rgba(255,200,104,.46)');
    gr.addColorStop(0.66, 'rgba(255,176,70,0)');
    g.fillStyle = gr;
    g.fillRect(b.x - rad, b.y - rad, rad * 2, rad * 2);
  }
}

/* ---------------------------------------------- guirlande de la grande image */

const GARLAND = { w: 480, h: 150, top: 46 };

/**
 * Bande de guirlande qui se répète : le même tirage est dessiné trois fois,
 * décalé d'une largeur, pour que les branches qui dépassent d'un bord
 * reviennent par l'autre. `mode` : 'base' (sapin, fil, ampoules, baies, neige)
 * ou 0 / 1 (lueurs des ampoules paires ou impaires).
 */
function garlandTile(g, w, h, mode) {
  const line = () => spine([{ x: 0, y: GARLAND.top }, { x: w, y: GARLAND.top }]);
  const copies = [-w, 0, w];
  if (mode === 'base') {
    for (const dx of copies) {
      g.save();
      g.translate(dx, 0);
      garland(g, rng(11), line(), { len: 50 });
      g.restore();
    }
  }
  for (const dx of copies) {
    g.save();
    g.translate(dx, 0);
    const bulbs = lightString(mode === 'base' ? g : ghost(), rng(23), line(), { amp: 9, period: 80, gap: 60, dy: 6, scale: 1.12 });
    if (mode === 'base') {
      const rb = rng(31);
      for (let s = 70; s < w - 40; s += 150) {
        berries(g, rb, s + (rb() - 0.5) * 20, GARLAND.top + 6 + rb() * 12, 3 + ((rb() * 2) | 0), 5.2);
      }
      const rs = rng(37);
      for (let s = 30; s < w - 20; s += 56 + rs() * 50) {
        snowDab(g, rs, s, GARLAND.top - 15 - rs() * 6, 16 + rs() * 22, (rs() - 0.5) * 0.25);
      }
    } else {
      glowDots(g, bulbs.filter((_, i) => i % 2 === mode));
    }
    g.restore();
  }
}

/** Bout gauche de la guirlande : touffe du coin et retombée le long du cadre. */
function garlandEnd(g, w, h, glow) {
  const top = GARLAND.top;
  const tail = spine(sagLine(46, top - 6, 36, top + 176, 0, 16));
  if (!glow) {
    garland(g, rng(5), tail, { len: 47, sym: true, taper: (t) => 1 - t * 0.55 });
    const rc = rng(9);
    for (const [tone, a, len] of [
      ['deep', 2.4, 62], ['deep', 3.4, 58], ['deep', 0.4, 60], ['mid', 2.0, 54], ['mid', 2.9, 58],
      ['mid', 3.9, 50], ['mid', 0.1, 56], ['lit', 2.5, 46], ['lit', 3.3, 44], ['lit', 0.3, 46],
    ]) {
      branch(g, rc, 46 + (rc() - 0.5) * 8, top + (rc() - 0.5) * 8, a, len, TONE[tone]);
    }
  }
  const bulbs = lightString(glow ? ghost() : g, rng(13), tail, { amp: 5, period: 60, gap: 40, from: 26, scale: 1, swing: 0.4 });
  if (glow) {
    glowDots(g, bulbs);
    return;
  }
  berries(g, rng(15), 52, top + 14, 4, 5.2);
  berries(g, rng(16), 40, top + 104, 3, 4.6);
  snowDab(g, rng(17), 46, top - 22, 36, 0.06);
  snowDab(g, rng(19), 28, top + 58, 16, 0.12);
}

asset('garland-mid', GARLAND.w, GARLAND.h, 1.5, 0.74, (g, w, h) => garlandTile(g, w, h, 'base'));
asset('garland-mid-glow-a', GARLAND.w, GARLAND.h, 0.75, 0.8, (g, w, h) => garlandTile(g, w, h, 0));
asset('garland-mid-glow-b', GARLAND.w, GARLAND.h, 0.75, 0.8, (g, w, h) => garlandTile(g, w, h, 1));
asset('garland-end', 170, 250, 1.5, 0.74, (g, w, h) => garlandEnd(g, w, h, false));
asset('garland-end-glow', 170, 250, 0.75, 0.8, (g, w, h) => garlandEnd(g, w, h, true));
asset('bow', 200, 170, 1.5, 0.86, (g) => drawBow(g, 100, 58, 0.62));
// Nœud doré du bouton « Regarder » des fiches (rouge sur rouge ne se verrait pas).
asset('bow-gold', 200, 170, 1.5, 0.86, (g) => drawBow(g, 100, 58, 0.62, GOLD_RIBBON));

/* ----------------------------------------------------- fil d'ampoules du haut */

/** Un feston du fil tendu sous le haut de l'écran ; il se répète bord à bord. */
function stringTile(g, w, h, glow) {
  const sp = spine(sagLine(0, -3, w, -3, 18, 30));
  const r = rng(5);
  if (!glow) {
    g.strokeStyle = '#101a14';
    g.lineWidth = 1.5;
    g.beginPath();
    for (let s = 0; s <= sp.total; s += 3) {
      const p = sp.at(s);
      if (s === 0) g.moveTo(p.x, p.y);
      else g.lineTo(p.x, p.y);
    }
    g.lineTo(w, -3);
    g.stroke();
  }
  const bulbs = [];
  for (let i = 0; i < 6; i++) {
    const p = sp.at(((i + 0.5 + (r() - 0.5) * 0.3) / 6) * sp.total);
    const a = (r() - 0.5) * 0.5;
    const sc = 0.95 * (0.9 + r() * 0.25);
    if (!glow) bulb(g, p.x, p.y, a, sc);
    bulbs.push({ x: p.x - Math.sin(a) * 9 * sc, y: p.y + Math.cos(a) * 9 * sc, s: sc });
  }
  if (glow) glowDots(g, bulbs.filter((_, i) => i % 2 === 1));
}

asset('string', 240, 64, 1.5, 0.82, (g, w, h) => stringTile(g, w, h, false));
asset('string-glow', 240, 64, 0.75, 0.8, (g, w, h) => stringTile(g, w, h, true));
asset('spray-left', 190, 140, 1.5, 0.74, (g, w, h) => { paintSpray(g, w, h, 3, false); });
asset('spray-right', 190, 140, 1.5, 0.74, (g, w, h) => { paintSpray(g, w, h, 8, true); });

/* -------------------------------------------------------------- coins du bas */

/* Quatre calques par coin (voir paintCorner) : branches qui se balancent,
   décor fixe, petit cadeau qui sautille, premier plan. La lueur des ampoules
   suit les branches. */
for (const [name, seed, flip] of [['corner-left', 21, false], ['corner-right', 34, true]]) {
  for (const part of ['back', 'mid', 'gift', 'front']) {
    asset(`${name}-${part}`, 300, 276, 1.5, 0.78, (g, w, h) => { paintCorner(g, w, h, seed, flip, part); });
  }
  asset(`${name}-glow`, 300, 276, 0.75, 0.8, (g, w, h) => {
    const [, hidden] = makeCanvas(w, h, 0.5);
    glowDots(g, paintCorner(hidden, w, h, seed, flip));
  });
}

/* --------------------------------------------------------- fond et pied de page */

/* Sapins lointains : un rideau fixe par bord. Sapins proches : un par image,
   placés sur le site d'après window.christmasLayout (que le script de
   génération écrit dans src/components/christmas/christmasLayout.ts). */
const FIRS = { w: 380, h: 720 };
for (const [name, seed, side] of [['firs-left-far', 9, -1], ['firs-right-far', 12, 1]]) {
  asset(name, FIRS.w, FIRS.h, 1, 0.7, (g, w, h) => paintFirs(g, w, h, seed, side, true));
}
window.christmasLayout = { firs: { ...FIRS, left: [], right: [] } };
for (const [key, seed, side] of [['left', 4, -1], ['right', 6, 1]]) {
  for (const sprite of firSprites(seed, side, FIRS.w, FIRS.h)) {
    const name = `firs-${key}-near-${sprite.i}`;
    const { box } = sprite;
    asset(name, box.w, box.h, 1.5, 0.74, (g) => paintFirSprite(g, FIRS.w, FIRS.h, seed, side, sprite));
    window.christmasLayout.firs[key].push({ name, ...box, ox: Math.round(sprite.ox) });
  }
}

asset('village', 2400, 170, 1, 0.78, (g, w, h) => {
  paintVillage(g, w, h);
  // Le bas du dessin rejoint le noir du pied de page.
  const fade = g.createLinearGradient(0, h - 26, 0, h);
  fade.addColorStop(0, 'rgba(0,0,0,0)');
  fade.addColorStop(1, 'rgba(0,0,0,1)');
  g.fillStyle = fade;
  g.fillRect(0, h - 26, w, 26);
});

/* ------------------------------------------------------------------ traîneau */

const sleighLayer = (name, x, y, w, h, paint) => asset(name, w, h, 1.6, 0.86, (g) => {
  g.translate(-x, -y);
  paint(g);
});
sleighLayer('sleigh-reins', RIG.x, RIG.y, RIG.w, RIG.h, paintReins);
// Rennes : un corps (celui de tête a le nez rouge) et des pattes en morceaux,
// partagés par les trois rennes ; le site les assemble et les fait galoper.
[['sleigh-deer-lead', 40, true], ['sleigh-deer', 41, false]].forEach(([name, seed, lead]) => {
  sleighLayer(name, -14, -42, 162, 142, (g) => paintDeer(g, seed, lead));
});
for (const far of [false, true]) {
  for (const kind of ['front', 'hind']) {
    for (const part of ['upper', 'lower']) {
      const box = DEER_LEG_SPRITE[part];
      sleighLayer(`sleigh-leg-${far ? 'far-' : ''}${kind}-${part}`, -box.px, -box.py, box.w, box.h, (g) => {
        paintDeerLegPart(g, kind, part, far);
      });
    }
  }
}
sleighLayer('sleigh-sled', -8, 0, 244, 190, (g) => {
  g.translate(0, 38);
  paintSled(g);
});

/* Petits cadeaux qui tombent quand on attrape le traîneau. */
[['red', GOLD_RIBBON], ['cream', RED_RIBBON], ['green', GOLD_RIBBON]].forEach(([paper, ribbon], i) => {
  asset(`gift-${i + 1}`, 46, 44, 2, 0.86, (g) => gift(g, rng(3), 6, 38, 24, 22, { paper, ribbon, bow: false }));
});
