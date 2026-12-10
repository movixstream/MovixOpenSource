/* Objets en volume : ruban de satin et sucre d'orge. Lumière en haut à gauche. */

const RED_RIBBON = {
  hi: '#ff7a70', light: '#f03a40', base: '#d01a26', mid: '#9d0d19', deep: '#4f040c',
  trim: '#f8d67e', trimDeep: '#b3812a', glow: '255,176,166', shade: '40,0,6',
};
const GOLD_RIBBON = {
  hi: '#fff6d0', light: '#f9d97f', base: '#e9b84a', mid: '#bb8526', deep: '#6f4a10',
  trim: '#fff8dc', trimDeep: '#a87a22', glow: '255,252,232', shade: '84,50,4',
};
const GREEN_RIBBON = {
  hi: '#7fd795', light: '#35a65c', base: '#1f8a45', mid: '#126131', deep: '#06301a',
  trim: '#f8d67e', trimDeep: '#b3812a', glow: '190,255,205', shade: '2,30,12',
};

/** Échelle réelle du repère courant : les flous du canvas sont en pixels de l'image. */
function unitScale(g) {
  const m = g.getTransform();
  return Math.hypot(m.a, m.b);
}
function withBlur(g, px, fn) {
  g.save();
  g.filter = `blur(${Math.max(0.01, px * unitScale(g)).toFixed(2)}px)`;
  fn();
  g.restore();
}
function softStroke(g, d, color, width, blur) {
  withBlur(g, blur || 0, () => {
    g.strokeStyle = color;
    g.lineWidth = width;
    g.stroke(typeof d === 'string' ? new Path2D(d) : d);
  });
}
function softBlob(g, x, y, rx, ry, rot, color, blur) {
  withBlur(g, blur, () => {
    g.fillStyle = color;
    g.beginPath();
    g.ellipse(x, y, rx, ry, rot, 0, TAU);
    g.fill();
  });
}
function dropShadow(g, path, color, blur, oy, alpha) {
  const k = unitScale(g);
  g.save();
  g.shadowColor = `rgba(0,0,0,${alpha == null ? 0.55 : alpha})`;
  g.shadowBlur = blur * k;
  g.shadowOffsetY = oy * k;
  g.fillStyle = color;
  g.fill(path);
  g.restore();
}

/** Gros nœud de satin : deux coques gonflées, deux pans, un nœud serré, liseré doré. */
function drawBow(g, cx, cy, s, pal, o) {
  const p = pal || RED_RIBBON;
  const opt = o || {};
  const glow = (a) => `rgba(${p.glow},${a})`;
  const shade = (a) => `rgba(${p.shade},${a})`;
  g.save();
  g.translate(cx, cy);
  g.scale(s, s * (opt.squash || 1));
  g.rotate(opt.rot || 0);

  const goldEdge = (path, w) => {
    const gr = g.createLinearGradient(-120, -70, 120, 120);
    gr.addColorStop(0, p.trim);
    gr.addColorStop(0.35, p.trimDeep);
    gr.addColorStop(0.6, p.trim);
    gr.addColorStop(1, p.trimDeep);
    g.strokeStyle = gr;
    g.lineWidth = w;
    g.stroke(path);
    g.save();
    g.strokeStyle = 'rgba(255,251,228,.9)';
    g.lineWidth = w * 0.36;
    g.setLineDash([9, 37]);
    g.lineDashOffset = 5;
    g.stroke(path);
    g.restore();
  };

  const tail = (side) => {
    g.save();
    g.scale(side, 1);
    g.rotate(side < 0 ? 0.05 : -0.03);
    const path = new Path2D(
      'M -10 4 C -24 28 -34 50 -56 78 C -66 90 -72 100 -78 114 L -51 105 L -43 134 C -35 112 -30 97 -22 82 C -9 58 3 34 11 8 Z'
    );
    dropShadow(g, path, p.deep, 10, 5);
    const gr = g.createLinearGradient(-62, 34, -4, 72);
    gr.addColorStop(0, p.mid);
    gr.addColorStop(0.28, p.base);
    gr.addColorStop(0.58, p.light);
    gr.addColorStop(0.84, p.base);
    gr.addColorStop(1, p.mid);
    g.fillStyle = gr;
    g.fill(path);
    g.save();
    g.clip(path);
    softBlob(g, 0, 8, 28, 24, 0, shade(0.62), 7);
    softStroke(g, 'M -60 54 C -44 62 -30 68 -10 70', shade(0.46), 13, 5);
    softStroke(g, 'M -46 40 C -34 46 -22 50 -4 50', glow(0.36), 8, 4);
    softStroke(g, 'M -72 92 C -58 96 -46 98 -32 96', glow(0.3), 9, 4);
    softStroke(g, 'M -62 112 C -52 116 -46 122 -42 134', shade(0.42), 8, 3);
    g.restore();
    goldEdge(path, 2.2);
    g.restore();
  };

  const loop = (side) => {
    g.save();
    g.scale(side, 1);
    g.rotate(side < 0 ? -0.03 : 0.05);
    const outer = new Path2D(
      'M -6 -10 C -28 -62 -96 -84 -126 -52 C -146 -30 -136 12 -106 18 C -72 24 -30 17 -6 10 Z'
    );
    const inner = new Path2D(
      'M -36 0 C -54 -19 -86 -28 -101 -18 C -109 -10 -105 3 -93 6 C -74 10 -54 7 -36 4 Z'
    );
    dropShadow(g, outer, p.deep, 11, 5);
    const gr = g.createLinearGradient(-70, -72, -60, 22);
    gr.addColorStop(0, p.light);
    gr.addColorStop(0.28, p.base);
    gr.addColorStop(0.62, p.mid);
    gr.addColorStop(1, p.deep);
    g.fillStyle = gr;
    g.fill(outer);
    g.save();
    g.clip(outer);
    softBlob(g, -84, -60, 44, 11, -0.12, glow(0.7), 6);
    softStroke(g, 'M -30 -22 C -56 -40 -86 -46 -114 -36', glow(0.2), 7, 4);
    softStroke(g, 'M -8 -10 C -34 -36 -62 -54 -96 -58', shade(0.36), 5, 2.4);
    softStroke(g, 'M -8 -6 C -38 -26 -70 -42 -108 -44', glow(0.36), 4, 2.2);
    softStroke(g, 'M -10 -14 C -24 -34 -44 -52 -66 -62', shade(0.3), 4, 2.2);
    softBlob(g, -138, -18, 16, 32, 0, shade(0.5), 8);
    softStroke(g, 'M -8 8 C -40 14 -72 18 -104 14', shade(0.5), 9, 3.5);
    softStroke(g, 'M -30 15 C -56 20 -80 20 -100 17', glow(0.24), 3, 2);
    g.restore();
    const gi = g.createLinearGradient(-106, -40, -30, 8);
    gi.addColorStop(0, p.deep);
    gi.addColorStop(1, p.mid);
    g.fillStyle = gi;
    g.fill(inner);
    g.save();
    g.clip(inner);
    softBlob(g, -70, -22, 34, 9, -0.16, shade(0.66), 5);
    softStroke(g, 'M -32 4 C -56 8 -82 8 -100 1', glow(0.32), 6, 2.5);
    g.restore();
    goldEdge(outer, 2.4);
    goldEdge(inner, 1.5);
    softStroke(g, 'M -10 -15 C -32 -62 -94 -82 -123 -54', glow(0.5), 1.2, 0.6);
    g.restore();
  };

  tail(-1);
  tail(1);
  loop(-1);
  loop(1);

  softBlob(g, 0, 3, 30, 28, 0, shade(0.6), 8);
  g.scale(1.2, 1.2);
  const knot = new Path2D(
    'M -15 -15 C -5 -19 6 -19 15 -14 C 19 -4 19 6 14 15 C 5 19 -6 19 -15 14 C -19 4 -19 -6 -15 -15 Z'
  );
  const gk = g.createRadialGradient(-5, -7, 2, 0, 0, 25);
  gk.addColorStop(0, p.hi);
  gk.addColorStop(0.4, p.light);
  gk.addColorStop(0.75, p.base);
  gk.addColorStop(1, p.mid);
  g.fillStyle = gk;
  g.fill(knot);
  g.save();
  g.clip(knot);
  softStroke(g, 'M -7 -19 C -11 -6 -11 6 -7 19', shade(0.45), 3.5, 1.6);
  softStroke(g, 'M 8 -19 C 12 -6 12 6 8 19', shade(0.5), 4, 1.8);
  softStroke(g, 'M -1 -17 C 2 -6 2 6 -1 17', glow(0.5), 3, 1.6);
  softBlob(g, 13, 11, 10, 10, 0, shade(0.42), 5);
  g.restore();
  goldEdge(knot, 1.8);
  g.restore();
}

/** Sucre d'orge : tube brillant, rayures en hélice. (x, y) = pied, h = hauteur. */
function candyCane(g, x, y, h, o) {
  const opt = o || {};
  const w = opt.w || h * 0.105;
  const R = h * 0.185;
  const shaft = h - R - w / 2;
  g.save();
  g.translate(x, y);
  g.rotate(opt.lean || 0);
  if (opt.flip) g.scale(-1, 1);

  const pts = [];
  for (let i = 0; i <= 40; i++) pts.push([0, (-shaft * i) / 40]);
  for (let i = 1; i <= 60; i++) {
    const a = Math.PI - (i / 60) * Math.PI * 1.2;
    pts.push([R + Math.cos(a) * R, -shaft - Math.sin(a) * R]);
  }
  const L = [0];
  for (let i = 1; i < pts.length; i++) L.push(L[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  const total = L[L.length - 1];
  const at = (s) => {
    const v = Math.max(0, Math.min(total, s));
    let i = 1;
    while (i < L.length - 1 && L[i] < v) i++;
    const a = pts[i - 1];
    const b = pts[i];
    const t = (v - L[i - 1]) / (L[i] - L[i - 1] || 1);
    const ang = Math.atan2(b[1] - a[1], b[0] - a[0]);
    return { x: lerp(a[0], b[0], t), y: lerp(a[1], b[1], t), nx: -Math.sin(ang), ny: Math.cos(ang) };
  };
  const offset = (k) => {
    const out = [];
    for (let s = 0; s < total; s += 2) {
      const q = at(s);
      out.push([q.x + q.nx * k, q.y + q.ny * k]);
    }
    const e = at(total);
    out.push([e.x + e.nx * k, e.y + e.ny * k]);
    return out;
  };
  const strokeLine = (line) => {
    g.beginPath();
    g.moveTo(line[0][0], line[0][1]);
    for (const q of line) g.lineTo(q[0], q[1]);
    g.stroke();
  };

  const tube = new Path2D();
  const left = offset(-w / 2);
  const right = offset(w / 2).reverse();
  tube.moveTo(left[0][0], left[0][1]);
  for (const q of left) tube.lineTo(q[0], q[1]);
  const end = at(total);
  tube.arc(end.x, end.y, w / 2, Math.atan2(-end.ny, -end.nx), Math.atan2(end.ny, end.nx), false);
  for (const q of right) tube.lineTo(q[0], q[1]);
  tube.arc(0, 0, w / 2, 0, Math.PI, false);
  tube.closePath();

  dropShadow(g, tube, '#f8f3ec', 8, 4, 0.5);

  g.save();
  g.clip(tube);
  const pitch = w * 2.15;
  const sw = w * 0.8;
  const slant = w * 1.15;
  const helix = (u) => Math.asin(Math.max(-1, Math.min(1, 2 * u - 1))) / Math.PI + 0.5;
  const stripe = (s0, s1, color) => {
    const n = 12;
    g.fillStyle = color;
    g.beginPath();
    for (let k = 0; k <= n; k++) {
      const u = k / n;
      const q = at(s0 + slant * helix(u));
      const px = q.x + q.nx * (u - 0.5) * (w + 2);
      const py = q.y + q.ny * (u - 0.5) * (w + 2);
      if (k === 0) g.moveTo(px, py);
      else g.lineTo(px, py);
    }
    for (let k = n; k >= 0; k--) {
      const u = k / n;
      const q = at(s1 + slant * helix(u));
      g.lineTo(q.x + q.nx * (u - 0.5) * (w + 2), q.y + q.ny * (u - 0.5) * (w + 2));
    }
    g.closePath();
    g.fill();
  };
  for (let s = -pitch * 2; s < total + pitch; s += pitch) {
    if (s + sw + slant < 0 || s > total) continue;
    stripe(s, s + sw, '#d3141f');
    stripe(s + sw + w * 0.2, s + sw + w * 0.36, '#e23f49');
  }
  // Volume du tube : les bords fuient dans l'ombre, surtout côté intérieur de la crosse.
  const N = 18;
  g.lineCap = 'butt';
  for (let i = 0; i <= N; i++) {
    const u = i / N;
    const e = Math.abs(2 * u - 1);
    const a = Math.pow(e, 2.3) * (u > 0.5 ? 0.66 : 0.4);
    if (a < 0.02) continue;
    g.strokeStyle = `rgba(86,14,26,${a.toFixed(3)})`;
    g.lineWidth = (w / N) * 1.6;
    strokeLine(offset((u - 0.5) * w));
  }
  g.lineCap = 'round';
  withBlur(g, w * 0.07, () => {
    g.strokeStyle = 'rgba(255,255,255,.5)';
    g.lineWidth = w * 0.26;
    strokeLine(offset(-w * 0.19));
  });
  g.save();
  g.strokeStyle = 'rgba(255,255,255,.95)';
  g.lineWidth = w * 0.07;
  g.setLineDash([h * 0.36, h * 0.035, h * 0.12, h * 0.05]);
  strokeLine(offset(-w * 0.25));
  g.restore();
  withBlur(g, w * 0.04, () => {
    g.strokeStyle = 'rgba(255,228,228,.32)';
    g.lineWidth = w * 0.07;
    strokeLine(offset(w * 0.37));
  });
  g.restore();
  g.strokeStyle = 'rgba(70,10,20,.4)';
  g.lineWidth = 0.8;
  g.stroke(tube);
  g.restore();
}
