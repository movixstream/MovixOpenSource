/* Thème Noël : sapin, ampoules, baies, neige et cadeaux, dessinés au canvas.
   Graines fixes : chaque image sort identique d'une génération à l'autre. */
const TAU = Math.PI * 2;
const DPR = Math.min(2, window.devicePixelRatio || 1);

function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const pick = (r, a) => a[(r() * a.length) | 0];
const lerp = (a, b, t) => a + (b - a) * t;
const clamp01 = (v) => Math.max(0, Math.min(1, v));

function makeCanvas(w, h, scale) {
  const k = scale || DPR;
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w * k));
  c.height = Math.max(1, Math.round(h * k));
  c.style.width = w + 'px';
  c.style.height = h + 'px';
  const g = c.getContext('2d');
  g.scale(k, k);
  g.lineCap = 'round';
  g.lineJoin = 'round';
  return [c, g];
}

/* ------------------------------------------------------------------ sapin */

const PINE = {
  deep: ['#04130c', '#071c12', '#0a2718', '#0c2f1d'],
  mid: ['#0f3d24', '#14502d', '#1a6136', '#1f6e3d'],
  lit: ['#1f6e3d', '#2a8348', '#369556', '#47a862'],
  tip: ['#6fc27c', '#93d596', '#bfe8b4'],
};
const TONE = {
  deep: { pal: PINE.deep, hi: PINE.mid, hp: 0.06, nl: 9.5, lw: 1.55, stem: '#090d08' },
  mid: { pal: PINE.mid, hi: PINE.lit, hp: 0.12, nl: 8.6, lw: 1.25, stem: '#1b170d' },
  lit: { pal: PINE.lit, hi: PINE.tip, hp: 0.2, nl: 8, lw: 1.1, stem: '#3a3018' },
};

function pathPts(x, y, ang, len, bend, steps) {
  const pts = [[x, y, ang]];
  let a = ang;
  let px = x;
  let py = y;
  const d = len / steps;
  const da = bend / steps;
  for (let i = 0; i < steps; i++) {
    a += da;
    px += Math.cos(a) * d;
    py += Math.sin(a) * d;
    pts.push([px, py, a]);
  }
  return pts;
}

/** Une brindille : tige fine + aiguilles des deux côtés, plus courtes au bout. */
function twig(g, r, x, y, ang, len, o) {
  const steps = Math.max(3, Math.round(len / 2.3));
  const bend = o.bend == null ? (r() - 0.5) * 0.6 : o.bend;
  const pts = pathPts(x, y, ang, len, bend, steps);
  g.strokeStyle = o.stem;
  g.lineWidth = 1.3;
  g.beginPath();
  g.moveTo(x, y);
  for (let i = 1; i < pts.length; i++) g.lineTo(pts[i][0], pts[i][1]);
  g.stroke();
  const nl = o.nl;
  for (let i = 1; i < pts.length; i++) {
    const t = i / steps;
    const q = pts[i];
    const taper = t > 0.8 ? lerp(1, 0.5, (t - 0.8) / 0.2) : 1;
    for (let s = -1; s <= 1; s += 2) {
      const l = nl * taper * (0.75 + r() * 0.5);
      const na = q[2] + s * (0.42 + r() * 0.5);
      g.strokeStyle = r() < o.hp ? pick(r, o.hi) : pick(r, o.pal);
      g.lineWidth = o.lw * (0.8 + r() * 0.5);
      g.beginPath();
      g.moveTo(q[0], q[1]);
      g.lineTo(q[0] + Math.cos(na) * l, q[1] + Math.sin(na) * l);
      g.stroke();
    }
  }
  const e = pts[pts.length - 1];
  for (let k = 0; k < 5; k++) {
    const na = e[2] + (r() - 0.5) * 1.1;
    const l = nl * 0.7 * (0.7 + r() * 0.5);
    g.strokeStyle = pick(r, o.pal);
    g.beginPath();
    g.moveTo(e[0], e[1]);
    g.lineTo(e[0] + Math.cos(na) * l, e[1] + Math.sin(na) * l);
    g.stroke();
  }
  return pts;
}

/** Une branche : une brindille maîtresse et ses rameaux en épi. */
function branch(g, r, x, y, ang, len, o) {
  const bend = o.bend == null ? (r() - 0.5) * 0.5 : o.bend;
  const steps = Math.max(3, Math.round(len / 2.3));
  const pts = pathPts(x, y, ang, len, bend, steps);
  const n = Math.floor(len / (o.gap || 10));
  for (let i = 1; i <= n; i++) {
    const t = i / (n + 1);
    if (t < 0.12) continue;
    const p = pts[Math.round(t * steps)];
    const side = i % 2 ? 1 : -1;
    const sl = len * (0.46 * (1 - t) + 0.14) * (0.8 + r() * 0.4);
    twig(g, r, p[0], p[1], p[2] + side * (0.62 + r() * 0.3), sl, {
      ...o,
      bend: side * 0.3 * (r() - 0.2),
      nl: o.nl * 0.9,
    });
  }
  twig(g, r, x, y, ang, len, { ...o, bend });
  return pts;
}

/** Échantillonneur le long d'une ligne brisée. */
function spine(pts) {
  const L = [0];
  for (let i = 1; i < pts.length; i++) {
    L.push(L[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y));
  }
  const total = L[L.length - 1];
  return {
    total,
    at(s) {
      const v = Math.max(0, Math.min(total, s));
      let i = 1;
      while (i < L.length - 1 && L[i] < v) i++;
      const a = pts[i - 1];
      const b = pts[i];
      const t = (v - L[i - 1]) / (L[i] - L[i - 1] || 1);
      return { x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t), ang: Math.atan2(b.y - a.y, b.x - a.x) };
    },
  };
}

function sagLine(x0, y0, x1, y1, sag, n) {
  const pts = [];
  const k = n || 40;
  for (let i = 0; i <= k; i++) {
    const t = i / k;
    pts.push({ x: lerp(x0, x1, t), y: lerp(y0, y1, t) + sag * 4 * t * (1 - t) });
  }
  return pts;
}

/**
 * Guirlande de sapin le long d'une ligne : trois épaisseurs, de la plus
 * sombre (derrière) à la plus claire (devant), pour donner du volume.
 */
function garland(g, r, sp, o) {
  const len = o.len || 46;
  const from = o.from || 0;
  const to = o.to == null ? sp.total : o.to;
  const layers = [
    ['deep', 6.5, 1.25],
    ['mid', 8, 1],
    ['lit', 14, 0.8],
  ];
  for (const [tone, gap, lf] of layers) {
    for (let s = from; s <= to; s += gap * (0.7 + r() * 0.6)) {
      const p = sp.at(s);
      const k = o.taper ? o.taper((s - from) / (to - from || 1)) : 1;
      let a;
      if (o.sym) {
        a = p.ang + (r() - 0.5) * 1.9;
      } else {
        const dev = -0.35 + r() * 1.15;
        a = r() < 0.5 ? p.ang + dev : p.ang + Math.PI - dev;
      }
      const l = len * lf * k * (0.6 + r() * 0.6);
      const ox = (r() - 0.5) * 6;
      const oy = (r() - 0.5) * 6;
      if (tone !== 'deep' && r() < 0.35) branch(g, r, p.x + ox, p.y + oy, a, l * 1.15, TONE[tone]);
      else twig(g, r, p.x + ox, p.y + oy, a, l, TONE[tone]);
    }
  }
}

/* ---------------------------------------------------------------- lumières */

function roundRect(g, x, y, w, h, rad) {
  g.beginPath();
  g.moveTo(x + rad, y);
  g.arcTo(x + w, y, x + w, y + h, rad);
  g.arcTo(x + w, y + h, x, y + h, rad);
  g.arcTo(x, y + h, x, y, rad);
  g.arcTo(x, y, x + w, y, rad);
  g.closePath();
}

/** Une ampoule qui pend : douille sombre, verre chaud, halo fixe sur le sapin. */
function bulb(g, x, y, ang, s) {
  g.save();
  g.translate(x, y);
  g.rotate(ang);
  const halo = g.createRadialGradient(0, 9 * s, 1, 0, 9 * s, 22 * s);
  halo.addColorStop(0, 'rgba(255,214,128,.42)');
  halo.addColorStop(0.45, 'rgba(255,186,84,.16)');
  halo.addColorStop(1, 'rgba(255,170,60,0)');
  g.fillStyle = halo;
  g.beginPath();
  g.arc(0, 9 * s, 22 * s, 0, TAU);
  g.fill();
  g.fillStyle = '#16231a';
  roundRect(g, -2.7 * s, -1.2 * s, 5.4 * s, 5.2 * s, 1.2 * s);
  g.fill();
  g.fillStyle = 'rgba(255,255,255,.18)';
  g.fillRect(-2.7 * s, 0.4 * s, 5.4 * s, 0.8 * s);
  const gr = g.createRadialGradient(-1.3 * s, 8 * s, 0.4 * s, 0, 9.4 * s, 7.6 * s);
  gr.addColorStop(0, '#fffef4');
  gr.addColorStop(0.32, '#ffeeb0');
  gr.addColorStop(0.72, '#ffc655');
  gr.addColorStop(1, '#d98712');
  g.fillStyle = gr;
  g.beginPath();
  g.moveTo(-2.6 * s, 3.6 * s);
  g.bezierCurveTo(-6.3 * s, 7 * s, -5.5 * s, 15 * s, 0, 15.8 * s);
  g.bezierCurveTo(5.5 * s, 15 * s, 6.3 * s, 7 * s, 2.6 * s, 3.6 * s);
  g.closePath();
  g.fill();
  g.restore();
}

/** Fil électrique qui serpente le long d'une ligne, avec ses ampoules. Rend leurs centres. */
function lightString(g, r, sp, o) {
  const bulbs = [];
  const amp = o.amp == null ? 7 : o.amp;
  const period = o.period || 64;
  const from = o.from || 0;
  const to = o.to == null ? sp.total : o.to;
  const phase = o.phase || 0;
  const pos = (s) => {
    const p = sp.at(s);
    const off = Math.sin((s / period) * TAU + phase) * amp + (o.dy || 0);
    return [p.x - Math.sin(p.ang) * off, p.y + Math.cos(p.ang) * off];
  };
  g.strokeStyle = o.wire || '#0a140e';
  g.lineWidth = o.wireWidth || 1.3;
  g.beginPath();
  for (let s = from; s <= to; s += 3) {
    const [x, y] = pos(s);
    if (s === from) g.moveTo(x, y);
    else g.lineTo(x, y);
  }
  g.stroke();
  const gap = o.gap || 44;
  for (let s = from + gap * 0.5; s <= to - 6; s += gap * (0.85 + r() * 0.3)) {
    const [x, y] = pos(s);
    const a = (r() - 0.5) * (o.swing == null ? 0.7 : o.swing);
    const sc = (o.scale || 1) * (0.9 + r() * 0.25);
    bulb(g, x, y, a, sc);
    bulbs.push({ x: x - Math.sin(a) * 9 * sc, y: y + Math.cos(a) * 9 * sc, s: sc });
  }
  return bulbs;
}

/* ------------------------------------------------------------ baies, neige */

function berry(g, x, y, rad) {
  const gr = g.createRadialGradient(x - rad * 0.35, y - rad * 0.4, rad * 0.1, x, y, rad);
  gr.addColorStop(0, '#ff9484');
  gr.addColorStop(0.32, '#e8222d');
  gr.addColorStop(1, '#6f0711');
  g.fillStyle = gr;
  g.beginPath();
  g.arc(x, y, rad, 0, TAU);
  g.fill();
  g.fillStyle = 'rgba(255,255,255,.88)';
  g.beginPath();
  g.ellipse(x - rad * 0.36, y - rad * 0.42, rad * 0.24, rad * 0.14, -0.6, 0, TAU);
  g.fill();
  g.fillStyle = 'rgba(40,8,8,.75)';
  g.beginPath();
  g.arc(x + rad * 0.42, y + rad * 0.48, rad * 0.12, 0, TAU);
  g.fill();
}

function berries(g, r, x, y, n, rad) {
  g.save();
  g.shadowColor = 'rgba(0,0,0,.55)';
  g.shadowBlur = 5 * DPR;
  g.shadowOffsetY = 2 * DPR;
  const a0 = r() * TAU;
  for (let i = 0; i < n; i++) {
    const a = a0 + (i / n) * TAU;
    const d = n === 1 ? 0 : rad * (0.85 + r() * 0.45);
    berry(g, x + Math.cos(a) * d, y + Math.sin(a) * d * 0.85, rad * (0.8 + r() * 0.35));
  }
  g.restore();
}

function blobPath(g, r, cx, cy, w, h) {
  const n = Math.max(3, Math.round(w / (h * 1.1)));
  g.beginPath();
  for (let i = 0; i < n; i++) {
    const t = n === 1 ? 0 : i / (n - 1) - 0.5;
    const rr = h * (0.75 + r() * 0.45) * (1 - Math.abs(t) * 0.75);
    const x = cx + t * w * 0.82;
    const y = cy - rr * 0.25;
    g.moveTo(x + rr * 1.3, y);
    g.ellipse(x, y, rr * 1.3, rr, 0, 0, TAU);
  }
}

/** Un paquet de neige posé : dessous bleuté, dessus blanc. */
function snowDab(g, r, x, y, w, ang) {
  g.save();
  g.translate(x, y);
  g.rotate(ang || 0);
  const h = Math.max(2.2, w * 0.2);
  const seed = (r() * 1e9) | 0;
  g.fillStyle = 'rgba(132,166,206,.9)';
  blobPath(g, rng(seed), 0, h * 0.42, w, h);
  g.fill();
  g.fillStyle = '#f6faff';
  g.shadowColor = 'rgba(200,225,255,.55)';
  g.shadowBlur = 5 * DPR;
  blobPath(g, rng(seed), 0, 0, w, h);
  g.fill();
  g.restore();
}

/** Tas de neige bosselé entre x0 et x1, posé sur baseY. */
function mound(g, r, x0, x1, baseY, hgt, env) {
  const n = 72;
  const ph = r() * 10;
  const top = (t) => {
    const e = env ? env(t) : Math.sin(Math.PI * t);
    return baseY - hgt * e * (0.78 + 0.15 * Math.sin(t * 9 + ph) + 0.07 * Math.sin(t * 23 + ph * 2));
  };
  g.save();
  g.beginPath();
  g.moveTo(x0, baseY + 60);
  for (let i = 0; i <= n; i++) g.lineTo(lerp(x0, x1, i / n), top(i / n));
  g.lineTo(x1, baseY + 60);
  g.closePath();
  const gr = g.createLinearGradient(0, baseY - hgt, 0, baseY + 8);
  gr.addColorStop(0, '#ffffff');
  gr.addColorStop(0.45, '#edf4fc');
  gr.addColorStop(1, '#b4c9e4');
  g.fillStyle = gr;
  g.shadowColor = 'rgba(190,215,255,.5)';
  g.shadowBlur = 16 * DPR;
  g.fill();
  g.shadowBlur = 0;
  g.clip();
  // Creux bleutés entre les bosses.
  for (let i = 0; i < 5; i++) {
    const t = 0.1 + r() * 0.8;
    const x = lerp(x0, x1, t);
    const y = top(t) + hgt * (0.35 + r() * 0.3);
    const rad = hgt * (0.5 + r() * 0.5);
    const sh = g.createRadialGradient(x, y, 0, x, y, rad);
    sh.addColorStop(0, 'rgba(150,180,220,.38)');
    sh.addColorStop(1, 'rgba(150,180,220,0)');
    g.fillStyle = sh;
    g.fillRect(x - rad, y - rad, rad * 2, rad * 2);
  }
  // Paillettes.
  g.fillStyle = '#ffffff';
  for (let i = 0; i < 26; i++) {
    const t = r();
    const x = lerp(x0, x1, t);
    const y = top(t) + 2 + r() * hgt * 0.6;
    g.globalAlpha = 0.5 + r() * 0.5;
    g.fillRect(x, y, 1.1, 1.1);
  }
  g.restore();
}

/* ----------------------------------------------------------------- cadeau */

const PAPER = {
  red: { c: ['#f0444a', '#cf1f2b', '#8d0d18'], pattern: 'stars', pc: 'rgba(255,224,150,.5)' },
  cream: { c: ['#fff6e2', '#f1dcb6', '#c9a877'], pattern: 'flakes', pc: 'rgba(200,36,46,.75)' },
  green: { c: ['#3fa864', '#1d7a40', '#0d4a25'], pattern: 'dots', pc: 'rgba(255,236,180,.55)' },
  kraft: { c: ['#e2b27c', '#c08a52', '#8a5a2e'], pattern: 'stripes', pc: 'rgba(255,255,255,.4)' },
};

function quad(g, a, b, c, d) {
  g.beginPath();
  g.moveTo(a[0], a[1]);
  g.lineTo(b[0], b[1]);
  g.lineTo(c[0], c[1]);
  g.lineTo(d[0], d[1]);
  g.closePath();
}

function paperPattern(g, r, kind, color, x, y, w, h) {
  g.fillStyle = color;
  g.strokeStyle = color;
  if (kind === 'stripes') {
    g.lineWidth = 3.4;
    for (let i = -h; i < w + h; i += 13) {
      g.beginPath();
      g.moveTo(x + i, y + h);
      g.lineTo(x + i + h, y);
      g.stroke();
    }
    return;
  }
  const step = kind === 'dots' ? 11 : 15;
  let row = 0;
  for (let yy = y + step * 0.5; yy < y + h; yy += step, row++) {
    for (let xx = x + (row % 2 ? step : step * 0.5); xx < x + w; xx += step) {
      if (kind === 'dots') {
        g.beginPath();
        g.arc(xx, yy, 1.5, 0, TAU);
        g.fill();
      } else {
        const arms = kind === 'stars' ? 4 : 6;
        const len = kind === 'stars' ? 3.2 : 3.6;
        g.lineWidth = 1.05;
        g.beginPath();
        for (let k = 0; k < arms; k++) {
          const a = (k / arms) * Math.PI + (kind === 'stars' ? Math.PI / 4 : 0);
          g.moveTo(xx - Math.cos(a) * len, yy - Math.sin(a) * len);
          g.lineTo(xx + Math.cos(a) * len, yy + Math.sin(a) * len);
        }
        g.stroke();
      }
    }
  }
}

/**
 * Paquet cadeau vu de trois quarts. (x, y) = coin bas-gauche de la face avant.
 * La profondeur fuit vers la droite et le haut.
 */
function gift(g, r, x, y, w, h, o) {
  const paper = PAPER[o.paper || 'red'];
  const rb = o.ribbon || GOLD_RIBBON;
  const dx = o.dx == null ? w * 0.3 : o.dx;
  const dy = o.dy == null ? w * 0.19 : o.dy;
  const lid = Math.min(h * 0.24, 16);
  const ov = 2.6;
  const [cHi, cBase, cDeep] = paper.c;
  const top = y - h;

  // Ombre portée sur la neige.
  g.save();
  const sh = g.createRadialGradient(x + w * 0.6, y + 2, 2, x + w * 0.6, y + 2, w * 0.85);
  sh.addColorStop(0, 'rgba(60,90,140,.45)');
  sh.addColorStop(1, 'rgba(60,90,140,0)');
  g.fillStyle = sh;
  g.scale(1, 0.25);
  g.fillRect(x - w * 0.4, (y + 2) / 0.25 - w, w * 2.2, w * 2);
  g.restore();

  // Côté droit (dans l'ombre).
  g.save();
  quad(g, [x + w, y], [x + w + dx, y - dy], [x + w + dx, top - dy + lid], [x + w, top + lid]);
  const gs = g.createLinearGradient(x + w, 0, x + w + dx, 0);
  gs.addColorStop(0, cDeep);
  gs.addColorStop(1, cBase);
  g.fillStyle = gs;
  g.fill();
  g.fillStyle = 'rgba(0,0,0,.22)';
  g.fill();
  g.restore();

  // Face avant.
  g.save();
  g.beginPath();
  g.rect(x, top + lid, w, h - lid);
  const gf = g.createLinearGradient(x, top, x + w, y);
  gf.addColorStop(0, cHi);
  gf.addColorStop(0.55, cBase);
  gf.addColorStop(1, cDeep);
  g.fillStyle = gf;
  g.fill();
  g.clip();
  paperPattern(g, r, paper.pattern, paper.pc, x, top + lid, w, h - lid);
  const ao = g.createLinearGradient(0, y - h * 0.35, 0, y);
  ao.addColorStop(0, 'rgba(0,0,0,0)');
  ao.addColorStop(1, 'rgba(0,0,0,.28)');
  g.fillStyle = ao;
  g.fillRect(x, top, w, h);
  g.fillStyle = 'rgba(0,0,0,.3)';
  g.fillRect(x, top + lid, w, 3.2);
  g.restore();

  // Couvercle : côté, face, dessus.
  quad(g, [x + w + ov, top + lid], [x + w + ov + dx, top + lid - dy], [x + w + ov + dx, top - dy], [x + w + ov, top]);
  g.fillStyle = cDeep;
  g.fill();
  g.save();
  g.beginPath();
  g.rect(x - ov, top, w + ov * 2, lid);
  const gl = g.createLinearGradient(x, top, x + w, top + lid);
  gl.addColorStop(0, cHi);
  gl.addColorStop(1, cBase);
  g.fillStyle = gl;
  g.fill();
  g.clip();
  paperPattern(g, r, paper.pattern, paper.pc, x - ov, top, w + ov * 2, lid);
  g.restore();
  quad(g, [x - ov, top], [x - ov + dx, top - dy], [x + w + ov + dx, top - dy], [x + w + ov, top]);
  const gt = g.createLinearGradient(x, top - dy, x + w, top);
  gt.addColorStop(0, '#ffffff');
  gt.addColorStop(0.12, cHi);
  gt.addColorStop(1, cBase);
  g.fillStyle = gt;
  g.fill();

  // Ruban : bande verticale devant, croix sur le dessus, retombée sur le côté.
  const rw = Math.max(7, w * 0.17);
  const satin = (x0, x1) => {
    const gr = g.createLinearGradient(x0, 0, x1, 0);
    gr.addColorStop(0, rb.mid);
    gr.addColorStop(0.3, rb.hi);
    gr.addColorStop(0.6, rb.base);
    gr.addColorStop(1, rb.deep);
    return gr;
  };
  const fx = x + w / 2 - rw / 2;
  g.fillStyle = satin(fx, fx + rw);
  g.fillRect(fx, top, rw, h);
  g.fillStyle = 'rgba(0,0,0,.28)';
  g.fillRect(fx, top + lid, rw, 3.2);
  const T = (t, u) => [x - ov + (w + ov * 2) * t + dx * u, top - dy * u];
  const ka = rw / 2 / (w + ov * 2);
  quad(g, T(0.5 - ka, 0), T(0.5 - ka, 1), T(0.5 + ka, 1), T(0.5 + ka, 0));
  g.fillStyle = satin(fx, fx + rw + dx);
  g.fill();
  const kb = 0.2;
  quad(g, T(0, 0.5 - kb), T(1, 0.5 - kb), T(1, 0.5 + kb), T(0, 0.5 + kb));
  g.fillStyle = rb.base;
  g.fill();
  const S = (u, v) => [x + w + ov + dx * u, top - dy * u + (h) * v];
  quad(g, S(0.5 - kb, 0), S(0.5 + kb, 0), S(0.5 + kb, 1), S(0.5 - kb, 1));
  g.fillStyle = rb.mid;
  g.fill();

  if (o.bow !== false) {
    const c = T(0.5, 0.5);
    drawBow(g, c[0], c[1] - 2, w / 250, rb === GOLD_RIBBON ? GOLD_RIBBON : rb, { squash: 0.82 });
  }
  if (o.snow) {
    snowDab(g, r, x + w * 0.3 + dx * 0.4, top - dy * 0.45, w * 0.5, -0.03);
    snowDab(g, r, x + w * 0.82 + dx * 0.6, top - dy * 0.6, w * 0.3, -0.03);
  }
}

/* ------------------------------------------------------ pièces assemblées */

/** Bouquet de sapin dans un coin du haut. `flip` = coin droit. */
function paintSpray(g, w, h, seed, flip) {
  const r = rng(seed || 3);
  g.save();
  if (flip) {
    g.translate(w, 0);
    g.scale(-1, 1);
  }
  const k = w / 250;
  const fans = [
    ['deep', 0.1, 150], ['deep', 0.42, 170], ['deep', 0.78, 150], ['deep', 1.12, 120], ['deep', 1.42, 96],
    ['mid', 0.02, 120], ['mid', 0.3, 150], ['mid', 0.62, 160], ['mid', 0.95, 130], ['mid', 1.3, 100],
    ['lit', 0.2, 110], ['lit', 0.52, 130], ['lit', 0.86, 110],
  ];
  for (const [tone, a, len] of fans) {
    branch(g, r, -8 + r() * 10, -8 + r() * 10, a + (r() - 0.5) * 0.12, len * k * (0.9 + r() * 0.2), { ...TONE[tone], gap: 9 });
  }
  const sp = spine(sagLine(-4, 34 * k, 150 * k, 10 * k, 30 * k, 24));
  const bulbs = lightString(g, r, sp, { amp: 4, period: 70, gap: 40 * k, from: 14, scale: 0.95 * Math.max(0.8, k), swing: 0.6 });
  berries(g, r, 58 * k, 40 * k, 3, 5 * Math.max(0.8, k));
  berries(g, r, 112 * k, 62 * k, 3, 4.4 * Math.max(0.8, k));
  snowDab(g, r, 40 * k, 12 * k, 44 * k, 0.1);
  snowDab(g, r, 96 * k, 30 * k, 34 * k, 0.2);
  snowDab(g, r, 138 * k, 56 * k, 22 * k, 0.28);
  snowDab(g, r, 30 * k, 60 * k, 20 * k, 0.3);
  g.restore();
  return bulbs.map((b) => (flip ? { ...b, x: w - b.x } : b));
}

/**
 * Coin du bas : neige, cadeaux, sucre d'orge, branches et baies. `flip` = coin droit.
 * `part` ne peint qu'un calque, pour l'animer à part sur le site :
 * 'back' (branches et ampoules, qui se balancent), 'mid' (sucre d'orge, neige,
 * grand cadeau), 'gift' (petit cadeau, qui sautille), 'front' (rameau, baies,
 * bourrelet de neige). Sans `part`, tout est peint. Le tirage au sort est le
 * même dans tous les cas : les calques se superposent au dessin complet.
 */
function paintCorner(g, w, h, seed, flip, part) {
  const r = rng(seed || 21);
  const scratch = part ? ghost() : null;
  const on = (p) => (!part || part === p ? g : scratch);
  g.save();
  if (flip) {
    g.translate(w, 0);
    g.scale(-1, 1);
  }
  const k = w / 310;
  const base = h - 6;
  // Branches qui montent du coin, derrière tout le reste.
  const fans = [
    ['deep', -1.5, 150], ['deep', -1.2, 170], ['deep', -0.86, 160], ['deep', -0.5, 150], ['deep', -0.2, 150],
    ['mid', -1.38, 130], ['mid', -1.02, 150], ['mid', -0.66, 140], ['mid', -0.32, 150],
    ['lit', -1.2, 110], ['lit', -0.8, 120], ['lit', -0.44, 120],
  ];
  for (const [tone, a, len] of fans) {
    branch(on('back'), r, -6 + r() * 16, base - 4 - r() * 24, a + (r() - 0.5) * 0.12, len * k * (0.9 + r() * 0.2), { ...TONE[tone], gap: 9 });
  }
  const sp = spine(sagLine(4 * k, base - 150 * k, 150 * k, base - 96 * k, 22 * k, 24));
  const bulbs = lightString(on('back'), r, sp, { amp: 5, period: 60, gap: 42 * k, scale: Math.max(0.8, k), swing: 0.7 });
  snowDab(on('back'), r, 24 * k, base - 132 * k, 34 * k, -0.3);
  snowDab(on('back'), r, 70 * k, base - 122 * k, 28 * k, -0.22);

  candyCane(on('mid'), 40 * k, base - 8, 170 * k, { lean: 0.1, w: 15 * k });
  mound(on('mid'), r, -20, w * 0.98, base, 30 * k, (t) => Math.pow(1 - t, 0.7) * 0.9 + 0.1 * Math.sin(Math.PI * t));
  gift(on('mid'), r, 62 * k, base - 10 * k, 96 * k, 78 * k, { paper: 'red', ribbon: GOLD_RIBBON, snow: true });
  gift(on('gift'), r, 176 * k, base - 4 * k, 66 * k, 58 * k, { paper: 'cream', ribbon: RED_RIBBON, snow: true });
  // Devant : rameau, baies et bourrelet de neige.
  branch(on('front'), r, 150 * k, base + 6, -0.5, 70 * k, { ...TONE.mid, gap: 8 });
  branch(on('front'), r, 250 * k, base + 8, -2.5, 60 * k, { ...TONE.lit, gap: 8 });
  berries(on('front'), r, 160 * k, base - 12 * k, 3, 5.2 * Math.max(0.8, k));
  berries(on('front'), r, 236 * k, base - 6 * k, 3, 4.6 * Math.max(0.8, k));
  mound(on('front'), r, -20, w * 0.9, base + 16 * k, 20 * k, (t) => 0.55 + 0.45 * Math.sin(Math.PI * (t * 0.9 + 0.05)));
  g.restore();
  return bulbs.map((b) => (flip ? { ...b, x: w - b.x } : b));
}

