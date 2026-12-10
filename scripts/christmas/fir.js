/* Sapin enneigé en volume, dessiné au canvas.

   Chaque sapin est un petit modèle 3D vu de face : des étages de branches
   tout autour du tronc, chaque branche portant ses rameaux à plat. On peint
   d'abord les branches de derrière, puis celles de devant, pour que le
   sapin ait de l'épaisseur. La lune éclaire par la gauche et par le haut :
   les rameaux tournés vers elle sont plus clairs, l'intérieur reste sombre.
   La neige se pose en paquets sur le dessus des rameaux, d'autant plus
   épaisse qu'ils sont à plat. */

/** Teintes : `ramp` va du cœur sombre aux pointes éclairées. */
const FIR_TONE = {
  far: {
    ramp: ['#101d30', '#142338', '#182a40', '#1c3048', '#223852', '#2a425d', '#344d69'],
    trunk: '#0f1a29',
    needle: 0.8,
    snow: { amount: 0.75, hi: 'rgba(170,192,224,.7)', body: 'rgba(122,146,184,.65)', shade: 'rgba(80,102,140,.6)', under: 'rgba(8,14,26,.35)' },
  },
  near: {
    ramp: ['#03080f', '#060e18', '#0a1521', '#0e1d2b', '#132636', '#193042', '#213b4f', '#2c4a5f', '#3c5c72', '#527590'],
    trunk: '#0b131d',
    needle: 1,
    snow: { amount: 1, hi: '#eef4fd', body: '#b4c5dd', shade: '#5f7699', under: 'rgba(1,4,10,.55)' },
  },
  distant: {
    ramp: ['#08121f', '#0b1727', '#0e1c2f', '#122238', '#172a42'],
    trunk: '#0a1524',
    needle: 1.2,
    snow: { amount: 0.8, hi: 'rgba(196,216,244,.6)', body: 'rgba(150,176,214,.45)', shade: 'rgba(96,120,160,.4)', under: 'rgba(4,8,16,.3)' },
  },
  village: {
    ramp: ['#030d08', '#06160e', '#0a2014', '#0e2a1b', '#143623', '#1b432c', '#255338', '#336649'],
    trunk: '#1a120c',
    needle: 1,
    snow: { amount: 0.9, hi: '#f4f8ff', body: '#d2def0', shade: '#8ca2c4', under: 'rgba(2,6,10,.45)' },
  },
};

/** Sapin enneigé : pied en (x, base), hauteur h. Teintes : FIR_TONE.*. */
function fir(g, r, x, base, h, o) {
  const top = base - h;
  const crownBottom = base - h * 0.07;
  const reach = h * 0.205;
  const ramp = o.ramp;
  const color = (v) => ramp[Math.max(0, Math.min(ramp.length - 1, Math.round(v * (ramp.length - 1))))];

  g.save();
  g.lineCap = 'round';
  g.lineJoin = 'round';

  // Tronc, éclairé à gauche.
  const tw = h * 0.024;
  const bark = g.createLinearGradient(x - tw, 0, x + tw, 0);
  bark.addColorStop(0, ramp[Math.min(3, ramp.length - 1)]);
  bark.addColorStop(0.45, o.trunk);
  bark.addColorStop(1, '#000000');
  g.fillStyle = bark;
  g.beginPath();
  g.moveTo(x - tw, base + 2);
  g.lineTo(x - tw * 0.15, top + h * 0.08);
  g.lineTo(x + tw * 0.15, top + h * 0.08);
  g.lineTo(x + tw, base + 2);
  g.closePath();
  g.fill();

  // Cœur sombre : entre les branches, on voit l'ombre du sapin, pas le ciel.
  g.fillStyle = ramp[0];
  g.beginPath();
  g.moveTo(x, top + h * 0.06);
  g.quadraticCurveTo(x + reach * 0.3, lerp(top, crownBottom, 0.55), x + reach * 0.52, crownBottom - h * 0.05);
  g.lineTo(x - reach * 0.52, crownBottom - h * 0.05);
  g.quadraticCurveTo(x - reach * 0.3, lerp(top, crownBottom, 0.55), x, top + h * 0.06);
  g.fill();

  // Étages de branches, du haut (t = 0) au bas (t = 1).
  const boughs = [];
  const tiers = Math.max(7, Math.round(h / 10.5));
  for (let i = 0; i < tiers; i++) {
    const t = clamp01((i + 0.55 + (r() - 0.5) * 0.45) / tiers);
    const y = lerp(top + h * 0.045, crownBottom, t);
    const span = reach * (0.1 + 0.9 * Math.pow(t, 0.9));
    const n = 4 + Math.round(t * 4) + (r() < 0.5 ? 1 : 0);
    const az0 = r() * TAU;
    for (let k = 0; k < n; k++) {
      const az = az0 + ((k + (r() - 0.5) * 0.55) * TAU) / n;
      const len = span * (0.7 + r() * 0.42);
      boughs.push({ t, y: y + (r() - 0.5) * h * 0.012, az, len, seed: (r() * 4294967296) >>> 0 });
    }
  }
  // Derrière d'abord : profondeur du milieu de la branche.
  boughs.sort((a, b) => Math.cos(a.az) * a.len - Math.cos(b.az) * b.len);
  for (const b of boughs) firBough(g, rng(b.seed), x, b, h, o, color);

  firLeader(g, r, x, top, h, o, color);
  g.restore();
}

/**
 * Une branche du sapin : axe qui monte un peu puis retombe (le bout se
 * relève sur les branches du bas), rameaux en épi de chaque côté, aiguilles,
 * puis la neige posée dessus. Repère 3D : X à droite, Y en haut, Z vers nous.
 */
function firBough(g, r, x, b, h, o, color) {
  const sx = Math.sin(b.az);
  const cz = Math.cos(b.az);
  const L = b.len;
  const rise = 0.3 - 0.22 * b.t;
  const droop = 0.3 + 0.36 * b.t;
  const curl = 0.28 * b.t;
  const tilt = 0.07; // on lève un peu les yeux : ce qui est devant remonte

  const project = (X, Y, Z) => [x + X, b.y - Y - Z * tilt];
  const axisY = (u) => L * (rise * u - droop * u * u + curl * Math.pow(u, 4));
  // Lumière de lune : gauche, un peu de face, plus forte en haut du sapin.
  const light = (dx, dz, along) =>
    clamp01(0.04 + 0.34 * -dx + 0.16 * dz + 0.12 * (1 - b.t) + 0.3 * along + (r() - 0.5) * 0.14);

  // Chaque rameau : une ligne en 3D, projetée, avec sa direction à plat.
  const sprays = [];
  const axis = [];
  const steps = Math.max(4, Math.round(L / 4));
  for (let i = 0; i <= steps; i++) {
    const u = i / steps;
    axis.push({ p: project(sx * L * u, axisY(u), cz * L * u), v: u, flat: 1 - Math.min(1, Math.abs(rise - 2 * droop * u) * 0.9) });
  }
  sprays.push({ pts: axis, dx: sx, dz: cz, base: 0, len: L });

  const gap = h * 0.017;
  const count = Math.floor(L / gap);
  for (let i = 1; i <= count; i++) {
    const u0 = (i - 0.3 + r() * 0.5) / (count + 0.6);
    if (u0 < 0.1) continue;
    for (let side = -1; side <= 1; side += 2) {
      if (r() < 0.12) continue;
      const beta = 0.85 + r() * 0.3;
      const dx = sx * Math.cos(beta) + side * cz * Math.sin(beta);
      const dz = cz * Math.cos(beta) - side * sx * Math.sin(beta);
      const len = L * (0.36 * Math.pow(1 - u0, 0.8) + 0.09) * (0.75 + r() * 0.45);
      const X0 = sx * L * u0;
      const Z0 = cz * L * u0;
      const Y0 = axisY(u0);
      const sag = 0.12 + r() * 0.14;
      const n = Math.max(3, Math.round(len / 3.2));
      const pts = [];
      for (let k = 0; k <= n; k++) {
        const v = k / n;
        const d = len * v;
        pts.push({ p: project(X0 + dx * d, Y0 - len * sag * v * v, Z0 + dz * d), v, flat: 1 - Math.min(1, sag * 2 * v * 1.6) });
      }
      sprays.push({ pts, dx, dz, base: u0, len });
    }
  }

  // Tiges sombres sous les aiguilles.
  g.strokeStyle = color(0.02);
  for (const s of sprays) {
    g.lineWidth = Math.max(0.5, h * (s.base === 0 && s.len === L ? 0.004 : 0.0022));
    g.beginPath();
    s.pts.forEach(({ p }, k) => (k ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1])));
    g.stroke();
  }

  // Aiguilles, groupées par teinte (un trait par teinte au lieu d'un par aiguille).
  const nl = h * 0.0125 * o.needle;
  const lw = Math.max(0.55, h * 0.0021);
  const buckets = new Map();
  const add = (c, x0, y0, x1, y1) => {
    let path = buckets.get(c);
    if (!path) buckets.set(c, (path = new Path2D()));
    path.moveTo(x0, y0);
    path.lineTo(x1, y1);
  };
  for (const s of sprays) {
    const pts = s.pts;
    for (let k = 1; k < pts.length; k++) {
      const [ax, ay] = pts[k - 1].p;
      const [bx, by] = pts[k].p;
      const dir = Math.atan2(by - ay, bx - ax);
      const short = Math.hypot(bx - ax, by - ay) < 0.6;
      const v = pts[k].v;
      const along = s.base + (1 - s.base) * v;
      const taper = v > 0.75 ? lerp(1, 0.55, (v - 0.75) / 0.25) : 1;
      for (let side = -1; side <= 1; side += 2) {
        const a = short ? r() * TAU : dir + side * (0.5 + r() * 0.55);
        const l = nl * taper * (0.7 + r() * 0.55);
        // Une aiguille tournée vers le haut prend la lune.
        const up = Math.sin(a) < -0.3 ? 0.1 : 0;
        add(color(light(s.dx, s.dz, along) + up), bx, by, bx + Math.cos(a) * l, by + Math.sin(a) * l);
      }
    }
    // Bout du rameau : un petit pinceau d'aiguilles, plus clair.
    const e = pts[pts.length - 1].p;
    const p0 = pts[Math.max(0, pts.length - 2)].p;
    const ea = Math.atan2(e[1] - p0[1], e[0] - p0[0]);
    for (let k = 0; k < 3; k++) {
      const a = ea + (r() - 0.5) * 1.2;
      const l = nl * 0.7 * (0.7 + r() * 0.5);
      add(color(light(s.dx, s.dz, 1) + 0.08), e[0], e[1], e[0] + Math.cos(a) * l, e[1] + Math.sin(a) * l);
    }
  }
  g.lineWidth = lw;
  for (const [c, path] of buckets) {
    g.strokeStyle = c;
    g.stroke(path);
  }

  // Neige : pas sur les branches de derrière, qu'on ne voit presque pas.
  if (cz < -0.55 || !o.snow) return;
  const sn = o.snow;
  const lit = clamp01(0.5 + 0.42 * -sx + 0.2 * cz);
  const body = lit > 0.62 ? sn.body : lit > 0.3 ? mixSnow(sn) : sn.shade;
  const depth = clamp01(0.55 + cz * 0.45);
  const thick = h * 0.0085 * sn.amount * (0.55 + 0.45 * (1 - b.t * 0.4));
  for (const s of sprays) {
    if (r() < 0.22 + 0.25 * (1 - lit)) continue;
    const load = 0.45 + r() * 0.9;
    const from = 0.08 + r() * 0.3;
    const to = from + 0.3 + r() * 0.45;
    const pts = s.pts;
    const lumps = [];
    for (let k = 0; k < pts.length; k++) {
      const { p, v, flat } = pts[k];
      if (v < from || v > Math.min(0.92, to)) continue;
      // Vu à l'écran, un rameau qui pend ne garde pas la neige.
      const q = pts[Math.max(0, k - 1)].p;
      const steep = Math.abs(p[1] - q[1]) / (Math.abs(p[0] - q[0]) + 0.01);
      if (steep > 0.9) {
        lumps.push(null);
        continue;
      }
      const w = thick * load * (1 - steep * 0.5) * depth * Math.max(0, flat) * Math.pow(Math.sin((Math.PI * (v - from)) / (to - from)), 0.5) * (0.5 + r() * 0.8);
      if (w < 0.45) {
        lumps.push(null);
        continue;
      }
      lumps.push([p[0], p[1] - w * 0.45, w]);
    }
    if (lumps.length < 2) continue;
    // Ombre de la neige sur les aiguilles, puis la neige, puis son reflet.
    snowRun(g, lumps, sn.under, 1.25, 0.55);
    snowRun(g, lumps, body, 1, 0);
    if (lit > 0.3) snowRun(g, lumps, sn.hi, 0.48, -0.32);
  }
}

/** Couleur de neige entre le côté éclairé et le côté à l'ombre. */
function mixSnow(sn) {
  return sn.mid || (sn.mid = sn.body.startsWith('#') ? blendHex(sn.body, sn.shade, 0.5) : sn.body);
}
function blendHex(a, b, t) {
  const pa = [1, 3, 5].map((i) => parseInt(a.slice(i, i + 2), 16));
  const pb = [1, 3, 5].map((i) => parseInt(b.slice(i, i + 2), 16));
  return `rgb(${pa.map((v, i) => Math.round(lerp(v, pb[i], t))).join(',')})`;
}

/** Bourrelet de neige le long d'un rameau : segments d'épaisseur changeante, bouts ronds. `null` coupe le bourrelet. */
function snowRun(g, lumps, color, scale, dy) {
  g.strokeStyle = color;
  for (let k = 1; k < lumps.length; k++) {
    if (!lumps[k - 1] || !lumps[k]) continue;
    const [ax, ay, aw] = lumps[k - 1];
    const [bx, by, bw] = lumps[k];
    g.lineWidth = ((aw + bw) / 2) * scale;
    g.beginPath();
    g.moveTo(ax, ay + aw * dy);
    g.lineTo(bx, by + bw * dy);
    g.stroke();
  }
}

/** Pousse de la cime : une tige droite, ses aiguilles et un petit chapeau de neige. */
function firLeader(g, r, x, top, h, o, color) {
  const nl = h * 0.01 * o.needle;
  g.strokeStyle = color(0.1);
  g.lineWidth = Math.max(0.6, h * 0.003);
  g.beginPath();
  g.moveTo(x, top + h * 0.07);
  g.lineTo(x + h * 0.002, top - h * 0.008);
  g.stroke();
  g.lineWidth = Math.max(0.55, h * 0.002);
  for (let y = top + h * 0.065; y > top; y -= h * 0.004) {
    for (let side = -1; side <= 1; side += 2) {
      const a = -Math.PI / 2 + side * (0.7 + r() * 0.5);
      const l = nl * (0.6 + r() * 0.5) * (0.4 + 0.6 * ((y - top) / (h * 0.065)));
      g.strokeStyle = color(0.45 + (side < 0 ? 0.25 : 0) + r() * 0.15);
      g.beginPath();
      g.moveTo(x, y);
      g.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l);
      g.stroke();
    }
  }
  /* (cime sans chapeau de neige) */
  if (true) return;
  const s = h * 0.012 * o.snow.amount;
  g.fillStyle = o.snow.body;
  g.beginPath();
  g.ellipse(x, top + h * 0.02, s * 1.1, s * 0.6, 0, Math.PI, TAU);
  g.fill();
  g.fillStyle = o.snow.hi;
  g.beginPath();
  g.ellipse(x - s * 0.25, top + h * 0.018, s * 0.6, s * 0.32, 0, Math.PI, TAU);
  g.fill();
}
