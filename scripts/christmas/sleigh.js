/* Traîneau du Père Noël peint au canvas : volumes, reflets, fourrure. Il regarde vers la droite. */
const RIG = { x: -14, y: -44, w: 672, h: 236, k: 2 };

/** Bande d'épaisseur variable autour d'une ligne lissée (patte, bois, bras). */
function ribbon(pts, widths) {
  const n = pts.length;
  const cr = (a, b, c, d, t) =>
    0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (-a + 3 * b - 3 * c + d) * t * t * t);
  const sm = [];
  for (let i = 0; i < n - 1; i++) {
    const p0 = pts[Math.max(0, i - 1)];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[Math.min(n - 1, i + 2)];
    for (let k = 0; k < 10; k++) {
      const t = k / 10;
      sm.push([cr(p0[0], p1[0], p2[0], p3[0], t), cr(p0[1], p1[1], p2[1], p3[1], t), lerp(widths[i], widths[i + 1], t)]);
    }
  }
  sm.push([pts[n - 1][0], pts[n - 1][1], widths[n - 1]]);
  const left = [];
  const right = [];
  for (let i = 0; i < sm.length; i++) {
    const a = sm[Math.max(0, i - 1)];
    const b = sm[Math.min(sm.length - 1, i + 1)];
    const ang = Math.atan2(b[1] - a[1], b[0] - a[0]);
    const hw = sm[i][2] / 2;
    left.push([sm[i][0] - Math.sin(ang) * hw, sm[i][1] + Math.cos(ang) * hw]);
    right.push([sm[i][0] + Math.sin(ang) * hw, sm[i][1] - Math.cos(ang) * hw]);
  }
  const p = new Path2D();
  p.moveTo(left[0][0], left[0][1]);
  for (const q of left) p.lineTo(q[0], q[1]);
  for (let i = right.length - 1; i >= 0; i--) p.lineTo(right[i][0], right[i][1]);
  p.closePath();
  return p;
}
function fillRibbon(g, pts, widths, fill) {
  g.fillStyle = fill;
  g.fill(ribbon(pts, widths));
  for (const [q, w] of [[pts[0], widths[0]], [pts[pts.length - 1], widths[widths.length - 1]]]) {
    g.beginPath();
    g.arc(q[0], q[1], w / 2, 0, TAU);
    g.fill();
  }
}
function vGrad(g, y0, y1, stops) {
  const gr = g.createLinearGradient(0, y0, 0, y1);
  stops.forEach((c, i) => gr.addColorStop(i / (stops.length - 1), c));
  return gr;
}
function rGrad(g, x, y, r0, r1, stops) {
  const gr = g.createRadialGradient(x, y, r0, x, y, r1);
  stops.forEach((c, i) => gr.addColorStop(i / (stops.length - 1), c));
  return gr;
}
function inside(g, path, fn) {
  g.save();
  g.clip(path);
  fn();
  g.restore();
}
/** Dorure en relief : dessous sombre, or dégradé, éclats clairs. */
function gold(g, path, w) {
  g.save();
  g.lineCap = 'round';
  g.lineJoin = 'round';
  g.strokeStyle = '#5a3a08';
  g.lineWidth = w + 1.5;
  g.stroke(path);
  const gr = g.createLinearGradient(0, 0, 250, 130);
  for (let i = 0; i <= 10; i++) gr.addColorStop(i / 10, i % 2 ? '#b47e1e' : '#f8d97e');
  g.strokeStyle = gr;
  g.lineWidth = w;
  g.stroke(path);
  g.translate(-0.4, -0.6);
  g.strokeStyle = 'rgba(255,251,226,.9)';
  g.lineWidth = Math.max(0.6, w * 0.26);
  g.setLineDash([w * 3.2, w * 5]);
  g.stroke(path);
  g.restore();
}
/** Fourrure blanche en boules le long d'une ligne (bord du manteau, bonnet, barbe). */
function fluff(g, seed, pts, rad) {
  const sp = spine(pts.map(([x, y]) => ({ x, y })));
  for (const [col, off, k] of [['#aebdd4', rad * 0.3, 1], ['#ffffff', 0, 0.9]]) {
    const r = rng(seed);
    g.fillStyle = col;
    for (let s = 0; s <= sp.total + 0.01; s += rad * 0.5) {
      const p = sp.at(s);
      const rr = rad * k * (0.78 + r() * 0.42);
      g.beginPath();
      g.arc(p.x + (r() - 0.5) * rad * 0.5 + off * 0.6, p.y + (r() - 0.5) * rad * 0.5 + off, rr, 0, TAU);
      g.fill();
    }
  }
}
function bell(g, x, y, rad) {
  g.fillStyle = rGrad(g, x - rad * 0.35, y - rad * 0.4, 0, rad * 1.5, ['#fffbe0', '#f6cf62', '#b17a17', '#6b470c']);
  g.beginPath();
  g.arc(x, y, rad, 0, TAU);
  g.fill();
  g.strokeStyle = 'rgba(60,36,4,.85)';
  g.lineWidth = rad * 0.22;
  g.beginPath();
  g.moveTo(x - rad * 0.55, y + rad * 0.3);
  g.lineTo(x + rad * 0.55, y + rad * 0.3);
  g.stroke();
}

/* ------------------------------------------------------------------ renne */

const COAT = {
  lit: '#c79660', base: '#9a6a3d', mid: '#774c29', deep: '#472b15',
  far: '#5b3a1e', farDeep: '#38220f', cream: '#eedab4', creamShade: '#c2a377',
};
/* Pattes articulées : chaque patte est en deux morceaux (haut, bas) que le
   site fait tourner autour de leur articulation pour le galop. Longueurs et
   épaisseurs dans les unités du dessin ; mêmes longueurs dans
   ChristmasSleighFlight.tsx. */
const DEER_LEG = {
  front: { upper: 16, lower: 21, widths: [9.4, 6.4, 4.3, 3.5] },
  hind: { upper: 16, lower: 25, widths: [13.5, 8.6, 4.8, 3.7] },
};
/** Boîte de chaque morceau et place de son articulation dedans. */
const DEER_LEG_SPRITE = {
  upper: { w: 22, h: 34, px: 11, py: 9 },
  lower: { w: 24, h: 44, px: 12, py: 7 },
};

/**
 * Un morceau de patte, dessiné pendant vers le bas depuis son articulation
 * en (0, 0). `far` : patte de l'autre flanc, plus sombre. Le haut d'une patte
 * du flanc visible s'efface en fondu pour se raccorder au corps.
 */
function paintDeerLegPart(g, kind, part, far) {
  const leg = DEER_LEG[kind];
  const [w0, w1, w2, w3] = leg.widths.map((w) => (far ? w * 0.92 : w));
  const shade = (pts, widths) => {
    if (far) return;
    inside(g, ribbon(pts, widths), () => {
      softStroke(g, ribbon(pts.map(([x, y]) => [x + widths[0] * 0.2, y]), widths.map((w) => w * 0.3)), 'rgba(255,224,170,.32)', 0.6, 1.2);
      softStroke(g, ribbon(pts.map(([x, y]) => [x - widths[0] * 0.24, y]), widths.map((w) => w * 0.34)), 'rgba(40,20,6,.38)', 0.6, 1.4);
    });
  };
  if (part === 'upper') {
    const pts = [[0, 0], [kind === 'hind' ? -0.8 : 0.5, leg.upper * 0.5], [0, leg.upper]];
    const widths = [w0, (w0 + w1) / 2 + (kind === 'hind' ? 0.8 : 0), w1];
    fillRibbon(g, pts, widths, far
      ? vGrad(g, -4, leg.upper + 4, [COAT.far, COAT.farDeep])
      : vGrad(g, -6, leg.upper + 4, [COAT.base, COAT.mid]));
    shade(pts, widths);
    if (!far) {
      g.save();
      g.globalCompositeOperation = 'destination-out';
      const fade = g.createLinearGradient(0, -w0 / 2 - 1, 0, 3.5);
      fade.addColorStop(0, 'rgba(0,0,0,1)');
      fade.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = fade;
      g.fillRect(-w0, -w0, w0 * 2, w0 + 3.5);
      g.restore();
    }
    return;
  }
  const pts = [[0, 0], [kind === 'hind' ? -1.4 : -0.6, leg.lower * 0.55], [0.3, leg.lower]];
  const widths = [w1, w2, w3];
  fillRibbon(g, pts, widths, far
    ? vGrad(g, 0, leg.lower, [COAT.farDeep, '#5e4a34'])
    : vGrad(g, 0, leg.lower, [COAT.mid, '#a9865c', '#c9ae86']));
  shade(pts, widths);
  // Sabot, dans l'axe du canon.
  g.save();
  g.translate(0.3, leg.lower);
  g.rotate(Math.PI / 2 - 0.12);
  g.fillStyle = far ? '#0e0906' : '#1c130d';
  g.beginPath();
  g.moveTo(-0.6, -w3 * 0.56);
  g.lineTo(5.4, -w3 * 0.72);
  g.quadraticCurveTo(7.4, 0, 5.4, w3 * 0.72);
  g.lineTo(-0.6, w3 * 0.56);
  g.closePath();
  g.fill();
  if (!far) {
    g.strokeStyle = 'rgba(255,240,220,.3)';
    g.lineWidth = 0.6;
    g.beginPath();
    g.moveTo(0.4, -w3 * 0.4);
    g.lineTo(5, -w3 * 0.52);
    g.stroke();
  }
  g.restore();
}

function antler(g, dx, dy, far) {
  const cols = far ? ['#a08a64', '#6c5a3d'] : ['#f6ead0', '#c9ad7d'];
  const beams = [
    [[[104, 3], [102, -9], [95, -20], [84, -27]], [3.4, 3, 2.3, 1.1]],
    [[[104.5, 1], [110, -4.5], [118, -7]], [2.5, 1.9, 0.9]],
    [[[102, -9], [105.5, -17], [108.5, -25]], [2.4, 1.8, 0.9]],
    [[[97.5, -17], [99, -25], [98, -33]], [2.2, 1.7, 0.8]],
    [[[91, -23], [86, -29], [79, -31]], [2, 1.5, 0.8]],
    [[[88, -25], [83, -22], [77, -17]], [1.7, 1.3, 0.7]],
  ];
  g.save();
  g.translate(dx, dy);
  const grad = vGrad(g, -34, 4, cols);
  for (const [pts, widths] of beams) fillRibbon(g, pts, widths, grad);
  if (!far) {
    for (const [pts, widths] of beams) {
      const lo = pts.map(([x, y]) => [x + 0.5, y + 0.8]);
      g.fillStyle = 'rgba(96,70,30,.4)';
      g.fill(ribbon(lo, widths.map((w) => w * 0.3)));
    }
  }
  g.restore();
}

/** Corps d'un renne, sans ses pattes (morceaux à part, voir plus haut). `lead` allume le nez rouge. */
function paintDeer(g, seed, lead) {
  const r = rng(seed);
  const BODY = new Path2D(
    'M 15 51 C 14 42 23 36 37 36 C 53 36.5 70 38 85 33.5 C 96 35 103 43 102 52 C 101 61 96 67 87 68 C 73 71 58 67.5 45 66 C 34 67 23 67 17 61 C 14.5 58 14.5 54 15 51 Z'
  );
  const NECK = new Path2D(
    'M 81 37 C 87 28 95 18 101 9.5 C 105 7 112 9 114.5 13.5 C 110.5 24 106.5 38 101.5 55 C 96 50.5 88 44.5 81 37 Z'
  );
  const HEAD = new Path2D(
    'M 99.5 8.5 C 101.5 1 110.5 -1.5 117 3.5 C 123 7.5 130.5 12.5 131.5 17.5 C 132.5 21.5 128.5 25 123.5 24.3 C 117.5 24.2 110 22.2 105 19.2 C 100.8 16.2 98.7 12.3 99.5 8.5 Z'
  );
  const coat = vGrad(g, 4, 72, [COAT.lit, COAT.lit, COAT.base, COAT.mid]);

  antler(g, 5, 1.5, true);
  g.fillStyle = COAT.farDeep;
  g.fill(new Path2D('M 106.5 5 C 101 -2 96.5 -4 93 -2 C 94.5 3 99.5 7 105.5 8 Z'));

  // Queue.
  g.fillStyle = vGrad(g, 34, 50, ['#fff6e2', COAT.creamShade]);
  g.fill(new Path2D('M 16.5 50 C 9.5 46 7 40 9 34 C 15 37 18.5 42 19.5 48 Z'));

  g.fillStyle = coat;
  g.fill(BODY);
  g.fill(NECK);
  inside(g, BODY, () => {
    softStroke(g, 'M 22 38 C 40 36 66 38 86 34', 'rgba(255,228,176,.4)', 5, 3);
    softStroke(g, 'M 18 63 C 40 71 70 73 96 64', 'rgba(36,18,5,.55)', 9, 4);
    softBlob(g, 32, 49, 15, 12, 0, 'rgba(255,222,172,.18)', 5);
    softStroke(g, 'M 47 40 C 44 50 45 58 49 65', 'rgba(36,18,5,.26)', 4, 3);
    softBlob(g, 89, 49, 10, 12, 0, 'rgba(255,222,172,.18)', 5);
    softStroke(g, 'M 80 38 C 77 48 78 58 82 67', 'rgba(36,18,5,.26)', 4, 3);
    softBlob(g, 13, 53, 6, 12, 0, 'rgba(36,18,5,.42)', 4);
    softBlob(g, 60, 68, 32, 4, 0, 'rgba(238,218,180,.5)', 2.4);
    // Poil : petits traits couchés vers l'arrière.
    g.lineWidth = 0.55;
    for (let i = 0; i < 620; i++) {
      const x = 14 + r() * 90;
      const y = 33 + r() * 38;
      const a = Math.PI + 0.12 + (r() - 0.5) * 0.6;
      g.strokeStyle = r() < 0.5 ? 'rgba(255,226,176,.24)' : 'rgba(46,24,8,.26)';
      g.beginPath();
      g.moveTo(x, y);
      g.lineTo(x + Math.cos(a) * 3.4, y + Math.sin(a) * 3.4);
      g.stroke();
    }
  });
  inside(g, NECK, () => {
    softStroke(g, 'M 84 34 C 90 26 96 17 102 9', 'rgba(255,228,176,.4)', 4, 2.4);
    softStroke(g, 'M 86 42 C 92 47 97 51 101 55', 'rgba(36,18,5,.3)', 5, 3);
    g.lineWidth = 0.55;
    for (let i = 0; i < 160; i++) {
      const x = 82 + r() * 32;
      const y = 8 + r() * 46;
      const a = Math.PI * 0.7 + (r() - 0.5) * 0.6;
      g.strokeStyle = r() < 0.5 ? 'rgba(255,226,176,.22)' : 'rgba(46,24,8,.24)';
      g.beginPath();
      g.moveTo(x, y);
      g.lineTo(x + Math.cos(a) * 3.4, y + Math.sin(a) * 3.4);
      g.stroke();
    }
  });
  // Plastron clair, poils qui tombent.
  const bib = new Path2D('M 104.5 19 C 109.5 32 108 46 100.5 59 C 95.5 51 96.5 34 104.5 19 Z');
  g.fillStyle = vGrad(g, 19, 59, ['#fbefd4', COAT.cream, COAT.creamShade]);
  g.fill(bib);
  inside(g, bib, () => {
    g.lineWidth = 0.6;
    for (let i = 0; i < 70; i++) {
      const x = 96 + r() * 13;
      const y = 20 + r() * 38;
      g.strokeStyle = r() < 0.5 ? 'rgba(255,255,255,.5)' : 'rgba(150,120,80,.4)';
      g.beginPath();
      g.moveTo(x, y);
      g.lineTo(x - 0.8 + r() * 0.6, y + 4.4);
      g.stroke();
    }
  });


  // Harnais : tapis rouge frangé d'or, sangle, collier à grelots.
  fillRibbon(g, [[63, 49], [63.6, 59], [66, 68.4]], [3.6, 3.4, 3.2], vGrad(g, 48, 69, ['#c21924', '#6c0911']));
  const cloth = new Path2D('M 49 36.8 C 58 36.3 68 36.6 78 35 L 79.6 49.4 C 69 52 58 52 50.4 50.4 Z');
  g.fillStyle = vGrad(g, 35, 52, ['#f04249', '#bd1722', '#7d0b14']);
  g.fill(cloth);
  inside(g, cloth, () => {
    softStroke(g, 'M 50 39 C 60 38 70 38.4 79 37', 'rgba(255,190,180,.5)', 2.4, 1.2);
    softStroke(g, 'M 51 50 C 60 51.6 70 51.4 80 48.6', 'rgba(40,0,6,.5)', 3, 1.4);
  });
  gold(g, cloth, 1.5);
  g.fillStyle = '#f6d67a';
  for (let i = 0; i <= 8; i++) {
    const t = i / 8;
    g.beginPath();
    g.ellipse(lerp(51.4, 79.4, t), lerp(51.8, 50.6, t) + Math.sin(t * Math.PI) * 1.4, 0.9, 1.7, 0, 0, TAU);
    g.fill();
  }
  g.beginPath();
  g.moveTo(64.4, 39.6);
  g.lineTo(67.4, 43.4);
  g.lineTo(64.4, 47.2);
  g.lineTo(61.4, 43.4);
  g.closePath();
  g.fill();
  const collarPts = [[84.5, 31.5], [92, 37.5], [98, 45.5], [101.6, 55.6]];
  fillRibbon(g, collarPts, [5.4, 5.8, 5.8, 5.2], vGrad(g, 30, 56, ['#f2464c', '#c41a25', '#7d0b14']));
  softStroke(g, ribbon(collarPts.map(([x, y]) => [x + 1.3, y - 1.3]), [0.9, 0.9, 0.9, 0.9]), 'rgba(255,200,190,.65)', 0.3, 0.4);
  g.strokeStyle = '#f6d67a';
  g.lineWidth = 0.7;
  g.setLineDash([1.2, 2.2]);
  g.stroke(new Path2D('M 83.4 33.6 C 89.8 38.6 95.6 46 99.2 56.4'));
  g.setLineDash([]);
  for (const [x, y] of [[84.6, 37.8], [89.6, 42.6], [93.6, 48.4], [96.4, 55]]) bell(g, x, y, 2.7);

  // Tête.
  g.fillStyle = COAT.mid;
  g.fill(new Path2D('M 102.5 6.5 C 97 -0.5 92.5 -2.5 89 -0.5 C 90.5 4.5 95.5 8.5 101.5 9.5 Z'));
  g.fillStyle = '#e9cfa9';
  g.fill(new Path2D('M 100.5 6.2 C 96.5 1.6 93.6 0.3 91.6 1 C 93 4.2 96.5 6.8 100.2 7.7 Z'));
  g.fillStyle = vGrad(g, 0, 25, [COAT.lit, COAT.base, COAT.mid]);
  g.fill(HEAD);
  inside(g, HEAD, () => {
    softBlob(g, 109, 6, 9, 4, 0.4, 'rgba(255,228,176,.42)', 2.4);
    softBlob(g, 110, 23, 12, 4, 0.15, 'rgba(36,18,5,.5)', 2.6);
    g.fillStyle = 'rgba(240,222,186,.92)';
    g.fill(new Path2D('M 117 13 C 123 14 129 16.5 131.6 18.5 C 131.9 22 128.5 25 123.5 24.3 C 120 22.5 117.5 18 117 13 Z'));
    softBlob(g, 126, 24, 7, 2.4, 0, 'rgba(120,90,56,.5)', 1.6);
  });
  g.fillStyle = 'rgba(238,218,180,.5)';
  g.beginPath();
  g.ellipse(113.6, 9.6, 3.3, 2.7, 0.3, 0, TAU);
  g.fill();
  g.fillStyle = '#150d08';
  g.beginPath();
  g.ellipse(113.7, 9.7, 2.1, 1.8, 0.3, 0, TAU);
  g.fill();
  g.fillStyle = '#ffffff';
  g.beginPath();
  g.arc(114.4, 9, 0.6, 0, TAU);
  g.fill();
  g.strokeStyle = 'rgba(40,20,8,.75)';
  g.lineWidth = 0.6;
  g.stroke(new Path2D('M 123.6 22.6 C 126.4 23.4 129 23 130.8 21.6'));
  if (lead) {
    g.fillStyle = rGrad(g, 131, 18.2, 0, 13, ['rgba(255,90,60,.8)', 'rgba(255,70,50,.25)', 'rgba(255,70,50,0)']);
    g.beginPath();
    g.arc(131, 18.2, 13, 0, TAU);
    g.fill();
    g.fillStyle = rGrad(g, 130, 17, 0, 4.4, ['#ffd9cf', '#ff4a38', '#b3130c']);
    g.beginPath();
    g.arc(131, 18.2, 3.5, 0, TAU);
    g.fill();
  } else {
    g.fillStyle = '#1b110b';
    g.beginPath();
    g.ellipse(130.8, 18.3, 2.6, 2.2, 0.2, 0, TAU);
    g.fill();
    g.fillStyle = 'rgba(255,255,255,.4)';
    g.beginPath();
    g.arc(130.2, 17.5, 0.7, 0, TAU);
    g.fill();
  }
  antler(g, 0, 0, false);

  // Liseré de lune sur le dessus.
  softStroke(g, 'M 20 37.2 C 40 34.8 68 36.8 85 32.4', 'rgba(215,232,255,.34)', 0.8, 0.5);
  softStroke(g, 'M 84 32.6 C 90 25.6 96 16.6 101 9.4', 'rgba(215,232,255,.34)', 0.8, 0.5);
  softStroke(g, 'M 100.4 6.6 C 104 0.6 111 -0.6 117 3.6 C 122 7 128 11 131 15.6', 'rgba(215,232,255,.36)', 0.8, 0.5);
}

/** Petit ours en peluche (il dépasse du sac). */
function teddy(g, x, y, s) {
  g.save();
  g.translate(x, y);
  g.scale(s, s);
  const furGrad = rGrad(g, -2, -3, 1, 12, ['#dcaa70', '#a9713c', '#6a421e']);
  g.fillStyle = furGrad;
  for (const ex of [-5.8, 5.8]) {
    g.beginPath();
    g.arc(ex, -6, 3.1, 0, TAU);
    g.fill();
  }
  g.fillStyle = '#ecd0a8';
  for (const ex of [-5.8, 5.8]) {
    g.beginPath();
    g.arc(ex, -6, 1.5, 0, TAU);
    g.fill();
  }
  g.fillStyle = furGrad;
  g.beginPath();
  g.arc(0, 0, 7.6, 0, TAU);
  g.fill();
  g.beginPath();
  g.ellipse(0, 12, 8.4, 7, 0, 0, TAU);
  g.fill();
  g.fillStyle = '#f2dab4';
  g.beginPath();
  g.ellipse(0.6, 2.7, 3.7, 3, 0, 0, TAU);
  g.fill();
  g.fillStyle = '#20140c';
  for (const [ex, ey, er] of [[-2.7, -1.4, 0.95], [3.5, -1.4, 0.95], [0.6, 1.5, 1.25]]) {
    g.beginPath();
    g.arc(ex, ey, er, 0, TAU);
    g.fill();
  }
  g.fillStyle = '#d91f2b';
  g.beginPath();
  g.ellipse(0.4, 6.8, 4.4, 1.6, 0, 0, TAU);
  g.fill();
  g.restore();
}

/** Feuille de houx piquante, pointe vers +x avant rotation. */
function hollyLeaf(g, x, y, len, ang) {
  g.save();
  g.translate(x, y);
  g.rotate(ang);
  const p = new Path2D();
  p.moveTo(0, 0);
  p.quadraticCurveTo(len * 0.18, -len * 0.3, len * 0.3, -len * 0.16);
  p.quadraticCurveTo(len * 0.42, -len * 0.36, len * 0.56, -len * 0.16);
  p.quadraticCurveTo(len * 0.72, -len * 0.3, len, 0);
  p.quadraticCurveTo(len * 0.72, len * 0.3, len * 0.56, len * 0.16);
  p.quadraticCurveTo(len * 0.42, len * 0.36, len * 0.3, len * 0.16);
  p.quadraticCurveTo(len * 0.18, len * 0.3, 0, 0);
  const gr = g.createLinearGradient(0, -len * 0.3, 0, len * 0.3);
  gr.addColorStop(0, '#3fae66');
  gr.addColorStop(1, '#0c5229');
  g.fillStyle = gr;
  g.fill(p);
  g.strokeStyle = 'rgba(200,245,210,.6)';
  g.lineWidth = 0.4;
  g.beginPath();
  g.moveTo(0.6, 0);
  g.lineTo(len * 0.94, 0);
  g.stroke();
  g.restore();
}

/* --------------------------------------------------------------- traîneau */

function paintSled(g) {
  // Patins : grande volute à l'avant, petite crosse à l'arrière, montants en S.
  const run = new Path2D(
    'M 13 122 C 8 119 3 124 6 129.6 C 8 135.6 12 140 18 140 L 176 140 C 206 140 226 124 221 103 C 218 91 202 89 199 100 C 197 108 206 113 211 107 C 213 104 211 100 208 100.6'
  );
  gold(g, new Path2D('M 46 140 C 40 132 52 130 48 122 M 100 140 C 94 132 106 130 102 122 M 154 140 C 148 132 160 130 156 122'), 3.3);
  gold(g, new Path2D('M 57 140 C 61 134 57 130 53 131.4 M 111 140 C 115 134 111 130 107 131.4 M 143 140 C 139 134 143 130 147 131.4'), 1.5);
  gold(g, run, 5);
  softStroke(g, 'M 20 141.6 L 176 141.6', 'rgba(60,36,4,.5)', 1.2, 0.6);

  // Sac de toile ouvert : on voit le fond sombre, les cadeaux en sortent, puis le bord de devant les recouvre.
  const mouth = new Path2D();
  mouth.ellipse(54, 4.2, 23.6, 6.6, -0.087, 0, TAU);
  g.fillStyle = vGrad(g, -3, 11, ['#2c1a0b', '#4a2f15']);
  g.fill(mouth);
  g.save();
  g.clip(new Path2D('M -30 -70 L 130 -70 L 130 2 L 77.4 2 C 66 11.6 40 13 30.6 6.2 L -30 6.2 Z'));
  const gr = rng(8);
  candyCane(g, 34, 12, 38, { lean: -0.3, w: 4.6 });
  teddy(g, 77, -10, 1.1);
  g.save();
  g.translate(48, 12);
  g.rotate(0.05);
  gift(g, gr, 0, 0, 20, 30, { paper: 'red', ribbon: GOLD_RIBBON, dx: 5, dy: 3.4 });
  g.restore();
  g.save();
  g.translate(33, 14);
  g.rotate(-0.2);
  gift(g, gr, 0, 0, 17, 22, { paper: 'green', ribbon: GOLD_RIBBON, bow: false, dx: 4.6, dy: 3 });
  g.restore();
  g.save();
  g.translate(61, 9);
  g.rotate(0.2);
  gift(g, gr, 0, 0, 16, 18, { paper: 'cream', ribbon: RED_RIBBON, bow: false, dx: 4.4, dy: 2.8 });
  g.restore();
  g.restore();
  const sack = new Path2D(
    'M 28 68 C 5 50 7 23 25 14.6 C 29 12.6 31 10 30.6 6.2 C 40 13 66 11.6 77.4 2 C 77.6 7 80.6 10.4 85 13.4 C 101 26 99 52 87 66 C 71 78 44 78 28 68 Z'
  );
  g.fillStyle = rGrad(g, 38, 26, 4, 66, ['#cf9c62', '#9a693b', '#583619']);
  g.fill(sack);
  inside(g, sack, () => {
    softStroke(g, 'M 44 18 C 38 32 34 48 34 66', 'rgba(40,20,6,.42)', 5, 3);
    softStroke(g, 'M 56 19 C 58 36 60 52 58 72', 'rgba(40,20,6,.36)', 5, 3);
    softStroke(g, 'M 69 17 C 78 30 82 46 80 64', 'rgba(40,20,6,.36)', 5, 3);
    softStroke(g, 'M 36 19 C 26 30 20 44 20 58', 'rgba(255,228,176,.32)', 6, 3);
    softStroke(g, 'M 50 19 C 49 34 49 50 47 68', 'rgba(255,228,176,.22)', 4, 3);
    softBlob(g, 78, 62, 26, 16, 0, 'rgba(30,14,4,.55)', 7);
    softStroke(g, 'M 27 14 C 40 21 68 19 85 11', 'rgba(30,14,4,.5)', 6, 2.6);
    g.strokeStyle = 'rgba(40,22,8,.1)';
    g.lineWidth = 0.4;
    for (let i = -80; i < 120; i += 3) {
      g.beginPath();
      g.moveTo(i, 0);
      g.lineTo(i + 80, 80);
      g.moveTo(i + 80, 0);
      g.lineTo(i, 80);
      g.stroke();
    }
  });
  // Bord roulé de l'ouverture, cordon desserré et son nœud.
  const lip = new Path2D('M 30.6 6.2 C 40 13 66 11.6 77.4 2');
  g.lineCap = 'round';
  g.strokeStyle = '#5c3a1c';
  g.lineWidth = 4;
  g.stroke(lip);
  g.strokeStyle = '#d8a76c';
  g.lineWidth = 2.6;
  g.stroke(lip);
  softStroke(g, 'M 31.6 5.4 C 41 11.8 66 10.4 76.6 1.4', 'rgba(255,238,200,.7)', 0.7, 0.3);
  for (const d of ['M 27 15.6 C 40 22.4 68 20.4 85 12.4', 'M 55 20.6 C 50 26 49 32 51.4 38', 'M 57 20.6 C 62 25 64.6 30 63.6 36']) {
    const rope = new Path2D(d);
    g.strokeStyle = '#4a2f12';
    g.lineWidth = 3;
    g.stroke(rope);
    g.strokeStyle = '#e4c68e';
    g.lineWidth = 1.8;
    g.stroke(rope);
    g.strokeStyle = 'rgba(96,64,26,.85)';
    g.lineWidth = 1.8;
    g.setLineDash([0.7, 2.2]);
    g.stroke(rope);
    g.setLineDash([]);
  }
  g.fillStyle = '#e4c68e';
  g.beginPath();
  g.arc(56, 20.8, 2.6, 0, TAU);
  g.fill();
  g.strokeStyle = '#4a2f12';
  g.lineWidth = 0.7;
  g.stroke();
  const patch = new Path2D('M 36 42 L 50 40.4 L 51.6 53.6 L 37.6 55 Z');
  g.fillStyle = '#7d5129';
  g.fill(patch);
  g.strokeStyle = 'rgba(240,214,170,.75)';
  g.lineWidth = 0.7;
  g.setLineDash([1.6, 1.6]);
  g.stroke(patch);
  g.setLineDash([]);

  // Père Noël, assis, de profil : il tient les rênes.
  const coatRed = (x, y, rad) => rGrad(g, x, y, 2, rad || 48, ['#ff6b66', '#d9212c', '#8a0c15']);
  const hatTail = new Path2D('M 117 2.4 C 106 -6 93 -4 87.6 9.6 C 87 11.6 88.4 13.6 90.6 13.6 C 96 8.6 104.4 9.6 112 15.6 Z');
  g.fillStyle = coatRed(102, -2, 30);
  g.fill(hatTail);
  inside(g, hatTail, () => {
    softStroke(g, 'M 90 13 C 97 8 106 10 113 16', 'rgba(40,0,6,.42)', 3.4, 1.8);
    softStroke(g, 'M 92 6 C 99 -1 108 -1 116 4', 'rgba(255,196,186,.4)', 2.4, 1.6);
  });
  fluff(g, 5, [[86.4, 13], [89.6, 16.6], [91.6, 12.6], [88.2, 11]], 4.4);

  const torso = new Path2D('M 90 98 C 83 72 91 46 114 42 C 124 40.4 134 42.4 142 48 C 153.6 58 157 78 153.6 98 Z');
  g.fillStyle = coatRed(112, 56, 52);
  g.fill(torso);
  inside(g, torso, () => {
    softStroke(g, 'M 99 58 C 94 72 94 86 96 98', 'rgba(40,0,6,.4)', 6, 3.4);
    softStroke(g, 'M 108 50 C 102 64 102 82 104 98', 'rgba(255,196,186,.24)', 7, 4);
    softBlob(g, 150, 80, 8, 22, 0, 'rgba(40,0,6,.3)', 5);
    softBlob(g, 124, 62, 14, 8, 0, 'rgba(40,0,6,.34)', 5);
  });
  fluff(g, 9, [[141, 49], [146.4, 62], [149, 78], [149, 96]], 4);
  const belt = new Path2D('M 88.4 79 C 108 85.4 132 85.4 154.6 78.6 L 154.8 88 C 132 94.6 108 94.6 89.4 88.4 Z');
  g.fillStyle = vGrad(g, 78, 95, ['#2a1c14', '#0e0906']);
  g.fill(belt);
  softStroke(g, 'M 90 80.8 C 108 87 132 87 153.6 80.4', 'rgba(255,255,255,.26)', 0.8, 0.4);
  const buckle = new Path2D();
  buckle.rect(138.6, 79.4, 12.4, 11.4);
  gold(g, buckle, 2.1);
  fluff(g, 11, [[105, 47], [109, 42.6], [115, 40.4]], 3.6);

  // Tête : cheveux, visage, grande barbe bouclée, moustache, bonnet.
  fluff(g, 12, [[112.4, 21], [110.4, 27], [110.6, 33]], 3.1);
  const face = new Path2D();
  face.ellipse(125, 27, 12.4, 12.8, 0, 0, TAU);
  g.fillStyle = rGrad(g, 121, 22, 1, 18, ['#ffe7d1', '#f6c8a5', '#d89a78']);
  g.fill(face);
  const beard = new Path2D(
    'M 112.5 22 C 108.5 34 109.5 49 118 58 C 126 65.5 138.6 63 142 52 C 143.6 46 142 40 137.6 36.4 C 133 41 124 41.6 117.4 34.6 C 115.4 31 113.6 26.4 112.5 22 Z'
  );
  g.fillStyle = vGrad(g, 30, 64, ['#ffffff', '#f5f8fc', '#c6d4e8']);
  g.fill(beard);
  fluff(g, 15, [[110.8, 37], [111.6, 47], [116.6, 56.6], [125, 62], [134, 61.2], [140.6, 54.6], [142.6, 46.4]], 3.2);
  inside(g, beard, () => {
    softBlob(g, 113, 46, 4.6, 14, 0, 'rgba(120,146,184,.5)', 3);
    softBlob(g, 128, 41.6, 10, 2.4, 0.08, 'rgba(110,136,176,.6)', 1.6);
  });
  g.strokeStyle = 'rgba(132,156,192,.62)';
  g.lineWidth = 0.75;
  for (const d of [
    'M 117.6 44 C 121 49 118.6 54 122.6 58.4',
    'M 124.6 45 C 128 50 125.6 55.4 129.6 60',
    'M 131.6 45 C 135 49.6 133 54 136.6 57.6',
    'M 113.6 38 C 115.6 42 114.2 46 116.4 50',
  ]) g.stroke(new Path2D(d));
  const moustache = new Path2D(
    'M 137.6 32 C 134 30.2 130 31.2 127 33.4 C 123 36.2 119.4 36.6 116.8 34.4 C 117.8 39.8 124 42.2 129.4 40 C 134 38.2 137.6 35.8 137.6 32 Z'
  );
  softBlob(g, 127, 39.6, 9, 2, 0.1, 'rgba(110,136,176,.5)', 1.4);
  g.fillStyle = vGrad(g, 30, 42, ['#ffffff', '#e4ecf6']);
  g.fill(moustache);
  softStroke(g, 'M 135.6 33 C 131 33 126 35.6 121 37.6', 'rgba(132,156,192,.6)', 0.6, 0.3);
  softBlob(g, 130.6, 30.6, 4.2, 3.4, 0, 'rgba(238,104,96,.6)', 1.7);
  g.fillStyle = rGrad(g, 136, 28, 0, 4.6, ['#ffd8c6', '#ef9f8a', '#cf7a68']);
  g.beginPath();
  g.arc(137, 29, 3.7, 0, TAU);
  g.fill();
  g.fillStyle = 'rgba(255,255,255,.75)';
  g.beginPath();
  g.arc(135.8, 27.8, 0.9, 0, TAU);
  g.fill();
  g.fillStyle = '#1b120c';
  g.beginPath();
  g.ellipse(130.6, 23.6, 1.5, 1.95, 0.1, 0, TAU);
  g.fill();
  g.fillStyle = '#ffffff';
  g.beginPath();
  g.arc(131.1, 22.9, 0.55, 0, TAU);
  g.fill();
  g.strokeStyle = 'rgba(150,92,70,.7)';
  g.lineWidth = 0.5;
  g.stroke(new Path2D('M 127.2 26.4 C 128.6 27.6 130.6 27.8 132.4 27'));
  fluff(g, 18, [[126.6, 19.8], [130, 18.8], [133.8, 19.9]], 1.5);
  const hat = new Path2D('M 111 20.6 C 107.6 4 122 -5.4 135.4 1.4 C 140 5 140.6 11.4 138 16.6 C 130 11.6 119 12.8 111 20.6 Z');
  g.fillStyle = coatRed(120, 2, 28);
  g.fill(hat);
  inside(g, hat, () => {
    softBlob(g, 120, 2.6, 9, 4.4, -0.5, 'rgba(255,196,186,.45)', 2.6);
    softStroke(g, 'M 128 -1 C 135 3 138.6 10 138 17', 'rgba(40,0,6,.4)', 4.6, 2.4);
    softStroke(g, 'M 112 20 C 119 12.6 130 11.6 138 16.4', 'rgba(40,0,6,.34)', 3, 1.6);
  });
  fluff(g, 21, [[110.6, 22.4], [114.6, 17], [121.6, 13.8], [129.6, 13.6], [137.6, 17.4]], 4.3);

  // Bras plié, poignet de fourrure, moufle qui serre les rênes.
  const arm = [[117, 53], [127, 63], [141, 66.6], [153, 66]];
  const armW = [15.4, 14.6, 12.8, 11.6];
  dropShadow(g, ribbon(arm, armW), '#8a0c15', 5, 2, 0.4);
  fillRibbon(g, arm, armW, coatRed(126, 54, 40));
  inside(g, ribbon(arm, armW), () => {
    softStroke(g, 'M 113 61 C 123 71.6 140 74 154 73', 'rgba(40,0,6,.5)', 6, 3);
    softStroke(g, 'M 121 49.6 C 130 57.6 142 60.4 153 59.6', 'rgba(255,196,186,.4)', 3.4, 2);
    softStroke(g, 'M 124.6 58 C 126.6 62 127 66 126 70', 'rgba(40,0,6,.3)', 2.4, 1.6);
  });
  const mitt = new Path2D('M 157 60.2 C 164.6 57.4 172.2 61 173 67.4 C 173.6 73.6 167 77.6 158.6 75.6 Z');
  g.fillStyle = rGrad(g, 163, 63.4, 1, 13, ['#48a06e', '#17512f', '#092a17']);
  g.fill(mitt);
  g.beginPath();
  g.arc(163, 59.6, 3.2, 0, TAU);
  g.fill();
  softStroke(g, 'M 160 62 C 164 60.4 168.6 61.6 171 65', 'rgba(190,255,214,.4)', 1, 0.6);
  fluff(g, 24, [[154.6, 59.4], [155.4, 66], [154.4, 72.8]], 3.9);

  // Caisse laquée : bandeau brillant, panneau sculpté plus sombre, rinceaux dorés, houx, grelots.
  const body = new Path2D(
    'M 24 122 C 6 106 2 68 16 42 C 23 30 39 27 44 39 C 46.6 46 41 51 38.4 57 C 33 74 45 91 66 92.6 L 138 92.6 C 154 92.6 163 82 167 67 C 169 55 181 49 189.4 57 C 199 74 191 112 166 122 Z'
  );
  dropShadow(g, body, '#5e070e', 9, 4, 0.55);
  g.fillStyle = vGrad(g, 34, 124, ['#f8626a', '#de2632', '#ab111c', '#62070f']);
  g.fill(body);
  inside(g, body, () => {
    softBlob(g, 29, 55, 9, 20, 0.15, 'rgba(40,0,6,.36)', 6);
    softStroke(g, 'M 11 78 C 13 98 23 114 40 120.6', 'rgba(255,255,255,.22)', 5, 3);
    softStroke(g, 'M 30 119 L 162 119', 'rgba(255,128,118,.34)', 3.6, 2.6);
    softBlob(g, 187, 72, 4.4, 15, 0.12, 'rgba(255,208,198,.42)', 3);
    softStroke(g, 'M 14 62 C 18 84 38 97 66 97.4 L 138 97.4 C 156 97.4 167 86 171.6 72', 'rgba(255,255,255,.2)', 5, 2.6);
  });
  const panel = new Path2D(
    'M 36 114 C 24 102 21 82 27 64 C 32 80 45 99 66 101.6 L 138 101.6 C 156 101.6 169 92 175 78 C 180 93 174 108 160 114 Z'
  );
  g.fillStyle = vGrad(g, 62, 115, ['#7d0a14', '#a8121d', '#6d0811']);
  g.fill(panel);
  inside(g, panel, () => {
    softStroke(g, 'M 27 64 C 32 80 45 99 66 101.6 L 138 101.6 C 156 101.6 169 92 175 78', 'rgba(24,0,3,.7)', 4.4, 2);
    softStroke(g, 'M 42 112.6 L 156 112.6', 'rgba(255,150,140,.28)', 2.6, 1.8);
  });
  gold(g, panel, 1.25);
  g.save();
  g.strokeStyle = 'rgba(255,242,238,.7)';
  g.lineWidth = 1.1;
  g.lineCap = 'round';
  g.setLineDash([42, 9, 16, 15]);
  g.stroke(new Path2D('M 16.6 66 C 21 86 40 95.6 66 96 L 138 96 C 155 96 165 85.6 169.6 73'));
  g.restore();
  gold(g, body, 3.8);
  // Volutes des deux crosses.
  gold(g, new Path2D('M 44 39 C 46 46 38 50 34 45 C 31 41 35 37 38 39.6 C 40 41 39 43 37.6 43'), 1.9);
  gold(g, new Path2D('M 189.4 57 C 183 49 173 56 176 63 C 178 68 184.6 67 185 62.6 C 185.2 60 183 59 181.6 60.4'), 1.9);
  // Rinceaux du panneau, de part et d'autre d'un médaillon étoilé.
  gold(g, new Path2D('M 91 107.6 C 80 101 64 102.6 56 108.6 C 50 112.6 44 110.6 45 105.6 C 46 101.6 51 101.6 52 104.6'), 1.9);
  gold(g, new Path2D('M 109 107.6 C 120 101 136 102.6 144 108.6 C 150 112.6 156 110.6 155 105.6 C 154 101.6 149 101.6 148 104.6'), 1.9);
  gold(g, new Path2D('M 74 104 C 71.6 99.4 75.6 97 79 99.4 M 126 104 C 128.4 99.4 124.4 97 121 99.4'), 1.3);
  gold(g, new Path2D('M 64 110.6 C 68 112.6 72 112 75 109.6 M 136 110.6 C 132 112.6 128 112 125 109.6'), 1.1);
  const medal = new Path2D();
  medal.arc(100, 107.4, 6.2, 0, TAU);
  g.fillStyle = rGrad(g, 98, 105, 0.5, 8, ['#c5202a', '#7d0a14']);
  g.fill(medal);
  gold(g, medal, 1.5);
  g.fillStyle = '#f8d97e';
  g.beginPath();
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    const rad = i % 2 ? 1.7 : 4.2;
    g.lineTo(100 + Math.cos(a) * rad, 107.4 + Math.sin(a) * rad);
  }
  g.closePath();
  g.fill();
  // Houx sur la crosse arrière.
  hollyLeaf(g, 25.4, 68, 10.6, -2.5);
  hollyLeaf(g, 25.4, 68, 10.6, -0.75);
  hollyLeaf(g, 25.4, 68, 9.6, 1.25);
  berry(g, 24.4, 67.6, 2.2);
  berry(g, 27.6, 69.4, 2.1);
  berry(g, 25, 71, 2);
  // Rangée de grelots sous la caisse.
  g.strokeStyle = '#8f0f19';
  g.lineWidth = 1.5;
  g.stroke(new Path2D('M 38 123.4 C 80 126.6 130 126.6 168 122.6'));
  for (const [bx, by] of [[58, 128], [78, 129.2], [122, 129.2], [142, 128]]) bell(g, bx, by, 3);

  // Lanterne à l'avant.
  g.save();
  g.translate(2.2, -3.6);
  g.strokeStyle = '#3a2408';
  g.lineWidth = 1.1;
  g.beginPath();
  g.moveTo(187.4, 65);
  g.lineTo(187.4, 70.4);
  g.stroke();
  g.fillStyle = rGrad(g, 187.4, 78, 2, 26, ['rgba(255,232,160,.95)', 'rgba(255,200,104,.42)', 'rgba(255,180,70,0)']);
  g.beginPath();
  g.arc(187.4, 78, 26, 0, TAU);
  g.fill();
  g.fillStyle = rGrad(g, 187.4, 77, 0.4, 7, ['#ffffff', '#ffe9a6', '#ffc050']);
  g.fillRect(183.2, 71.6, 8.4, 12);
  const frame = new Path2D('M 183 71.4 L 191.8 71.4 L 191.8 83.8 L 183 83.8 Z');
  gold(g, frame, 1);
  gold(g, new Path2D('M 181.6 71 L 187.4 67.4 L 193.2 71 Z'), 1.5);
  gold(g, new Path2D('M 182 84.4 L 192.8 84.4'), 2);
  g.restore();
}

/** Rênes et traits : dessinés une fois, derrière les rennes. */
function paintReins(g) {
  g.lineCap = 'round';
  const trace = new Path2D('M 192 102 C 240 94 280 84 336 68 C 370 74 420 70 458 60 C 494 66 540 60 580 52');
  g.strokeStyle = '#33200d';
  g.lineWidth = 3.2;
  g.stroke(trace);
  g.strokeStyle = '#9a6a34';
  g.lineWidth = 1.8;
  g.stroke(trace);
  g.strokeStyle = 'rgba(255,226,170,.55)';
  g.lineWidth = 0.5;
  g.stroke(trace);
  for (const d of [
    'M 169 105 C 222 92 282 74 338 66',
    'M 169 105 C 252 80 400 62 460 58',
    'M 169 105 C 300 70 520 50 582 50',
  ]) {
    const p = new Path2D(d);
    g.strokeStyle = '#22140a';
    g.lineWidth = 1.5;
    g.stroke(p);
    g.strokeStyle = 'rgba(200,150,90,.6)';
    g.lineWidth = 0.4;
    g.stroke(p);
  }
}
