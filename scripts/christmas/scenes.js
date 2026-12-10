/* Paysages : sapins du fond et village du pied de page. */

/** Dessine dans un calque à part, puis le pose flouté d'un seul coup (un flou par trait serait très lent). */
function blurred(g, px, fn) {
  const c = document.createElement('canvas');
  c.width = g.canvas.width;
  c.height = g.canvas.height;
  const og = c.getContext('2d');
  og.setTransform(g.getTransform());
  og.lineCap = 'round';
  og.lineJoin = 'round';
  fn(og);
  const k = unitScale(g);
  g.save();
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.filter = `blur(${(px * k).toFixed(2)}px)`;
  g.drawImage(c, 0, 0);
  g.restore();
}

/** Place les sapins d'un bord, du plus petit (derrière) au plus grand. Rend aussi le tirage, pour la suite du dessin. */
function firPlacements(seed, side, far, w, h) {
  const r = rng(seed);
  const n = far ? 6 : 4;
  const list = [];
  for (let i = 0; i < n; i++) {
    const t = (i + r() * 0.7) / n;
    const x = side < 0 ? t * w * 0.86 : w - t * w * 0.86;
    const edge = 1 - t;
    const hh = h * (far ? 0.3 + edge * 0.34 : 0.4 + edge * 0.46) * (0.82 + r() * 0.28);
    list.push([x, hh]);
  }
  list.sort((a, b) => a[1] - b[1]);
  return { list, r };
}

/** Brume au pied et fondu vers le centre de l'écran, dans le repère du rideau entier. */
function firFinish(g, w, h, side, rect) {
  const [rx, ry, rw, rh] = rect || [0, 0, w, h];
  g.globalCompositeOperation = 'source-atop';
  const fog = g.createLinearGradient(0, h * 0.5, 0, h);
  fog.addColorStop(0, 'rgba(120,160,214,0)');
  fog.addColorStop(1, 'rgba(120,160,214,.22)');
  g.fillStyle = fog;
  g.fillRect(rx, ry, rw, rh);
  g.globalCompositeOperation = 'destination-out';
  const fade = g.createLinearGradient(side < 0 ? w * 0.45 : w * 0.55, 0, side < 0 ? w : 0, 0);
  fade.addColorStop(0, 'rgba(0,0,0,0)');
  fade.addColorStop(1, 'rgba(0,0,0,1)');
  g.fillStyle = fade;
  g.fillRect(rx, ry, rw, rh);
  g.globalCompositeOperation = 'source-over';
}

/** Rideau de sapins d'un bord de l'écran, d'un seul tenant. `side` = -1 gauche, 1 droite ; `far` = plan lointain, plus pâle. */
function paintFirs(g, w, h, seed, side, far) {
  const { list, r } = firPlacements(seed, side, far, w, h);
  const o = far ? FIR_TONE.far : FIR_TONE.near;
  if (far) {
    blurred(g, 1.4, (og) => {
      for (const [x, hh] of list) fir(og, r, x, h + 4, hh, o);
    });
  } else {
    for (const [x, hh] of list) fir(g, r, x, h + 4, hh, o);
  }
  firFinish(g, w, h, side);
}

/**
 * Sapins proches, un par image, pour qu'ils se balancent chacun à son rythme
 * sur le site. Chaque image est recadrée autour de son sapin ; `box` dit où
 * elle se pose dans le rideau (w × h) et `ox` où est le tronc.
 */
function firSprites(seed, side, w, h) {
  const { list } = firPlacements(seed, side, false, w, h);
  return list.map(([x, hh], i) => {
    const pad = hh * 0.28;
    const box = { x: Math.floor(x - pad), y: Math.floor(h - hh - 12), w: Math.ceil(pad * 2), h: 0 };
    box.h = h - box.y;
    return { x, hh, i, box, ox: x - box.x };
  });
}
function paintFirSprite(g, w, h, seed, side, sprite) {
  const { box } = sprite;
  g.translate(-box.x, -box.y);
  fir(g, rng(seed * 101 + sprite.i * 7), sprite.x, h + 4, sprite.hh, FIR_TONE.near);
  firFinish(g, w, h, side, [box.x, box.y, box.w, box.h]);
}

/** Pied de page : village sous la neige, fenêtres allumées, grand sapin décoré. */
function paintVillage(g, w, h) {
  const r = rng(404);
  const sky = g.createLinearGradient(0, 0, 0, h * 0.8);
  sky.addColorStop(0, 'rgba(10,22,42,0)');
  sky.addColorStop(1, 'rgba(22,48,84,.75)');
  g.fillStyle = sky;
  g.fillRect(0, 0, w, h);

  const hill = (baseY, amp, c0, c1, ph, k) => {
    g.beginPath();
    g.moveTo(0, h);
    for (let x = 0; x <= w; x += 6) g.lineTo(x, baseY - amp * (0.5 + 0.5 * Math.sin(x * k + ph)) - amp * 0.3 * Math.sin(x * k * 2.9 + ph * 2));
    g.lineTo(w, h);
    g.closePath();
    const gr = g.createLinearGradient(0, baseY - amp * 1.3, 0, h);
    gr.addColorStop(0, c0);
    gr.addColorStop(1, c1);
    g.fillStyle = gr;
    g.fill();
  };
  hill(h * 0.62, h * 0.22, '#1c3556', '#0e1c30', 1.2, 0.005);
  blurred(g, 0.7, (og) => {
    for (let i = 0; i < Math.round(w / 30); i++) {
      fir(og, r, r() * w, h * (0.62 + r() * 0.08), h * (0.2 + r() * 0.2), FIR_TONE.distant);
    }
  });
  hill(h * 0.8, h * 0.1, '#5f86b6', '#2a4a74', 3.1, 0.004);

  const house = (x, y, bw, bh, tall) => {
    const pool = g.createRadialGradient(x + bw / 2, y, 2, x + bw / 2, y, bw * 1.3);
    pool.addColorStop(0, 'rgba(255,196,104,.42)');
    pool.addColorStop(1, 'rgba(255,196,104,0)');
    g.save();
    g.translate(0, y);
    g.scale(1, 0.3);
    g.translate(0, -y);
    g.fillStyle = pool;
    g.fillRect(x - bw, y - bw * 1.4, bw * 3, bw * 2.8);
    g.restore();
    const wall = g.createLinearGradient(x, 0, x + bw, 0);
    wall.addColorStop(0, '#412a1b');
    wall.addColorStop(1, '#1c110b');
    g.fillStyle = wall;
    g.fillRect(x, y - bh, bw, bh + 2);
    const rh = bh * (tall ? 0.95 : 0.62);
    g.beginPath();
    g.moveTo(x - 4, y - bh + 1);
    g.lineTo(x + bw / 2, y - bh - rh);
    g.lineTo(x + bw + 4, y - bh + 1);
    g.closePath();
    g.fillStyle = '#22150d';
    g.fill();
    g.beginPath();
    g.moveTo(x - 7, y - bh + 3);
    g.lineTo(x + bw / 2, y - bh - rh - 4);
    g.lineTo(x + bw + 7, y - bh + 3);
    g.quadraticCurveTo(x + bw * 0.8, y - bh - rh * 0.22, x + bw / 2, y - bh - rh * 0.72);
    g.quadraticCurveTo(x + bw * 0.2, y - bh - rh * 0.22, x - 7, y - bh + 3);
    g.closePath();
    const sn = g.createLinearGradient(0, y - bh - rh, 0, y - bh);
    sn.addColorStop(0, '#ffffff');
    sn.addColorStop(1, '#b4cbea');
    g.fillStyle = sn;
    g.fill();
    if (tall) {
      g.fillStyle = '#22150d';
      g.fillRect(x + bw * 0.4, y - bh - rh - 26, bw * 0.2, 28);
      g.beginPath();
      g.moveTo(x + bw * 0.34, y - bh - rh - 25);
      g.lineTo(x + bw * 0.5, y - bh - rh - 52);
      g.lineTo(x + bw * 0.66, y - bh - rh - 25);
      g.closePath();
      g.fillStyle = '#eaf2fd';
      g.fill();
      g.fillStyle = '#ffdc90';
      g.fillRect(x + bw * 0.46, y - bh - rh - 18, bw * 0.08, 8);
    } else {
      g.fillStyle = '#22150d';
      g.fillRect(x + bw * 0.7, y - bh - rh * 0.72, 5, rh * 0.5);
      g.fillStyle = '#eaf2fd';
      g.fillRect(x + bw * 0.7 - 1, y - bh - rh * 0.72 - 2, 7, 3);
      g.save();
      g.filter = 'blur(4px)';
      g.fillStyle = 'rgba(206,222,246,.22)';
      for (let i = 0; i < 5; i++) {
        g.beginPath();
        g.arc(x + bw * 0.7 + 3 + i * 4, y - bh - rh * 0.72 - 8 - i * 8, 4 + i * 2, 0, TAU);
        g.fill();
      }
      g.restore();
    }
    const cols = Math.max(1, Math.round(bw / 17));
    for (let c = 0; c < cols; c++) {
      const wx = x + 6 + c * ((bw - 8) / cols);
      const wy = y - bh * 0.66;
      const lit = r() > 0.2;
      if (lit) {
        const gl = g.createRadialGradient(wx + 3.5, wy + 4.5, 0, wx + 3.5, wy + 4.5, 22);
        gl.addColorStop(0, 'rgba(255,200,104,.55)');
        gl.addColorStop(1, 'rgba(255,200,104,0)');
        g.fillStyle = gl;
        g.fillRect(wx - 20, wy - 18, 47, 45);
      }
      g.fillStyle = lit ? '#ffdc90' : '#3a4c66';
      g.fillRect(wx, wy, 7, 9);
      g.strokeStyle = '#2a1a10';
      g.lineWidth = 0.8;
      g.beginPath();
      g.moveTo(wx + 3.5, wy);
      g.lineTo(wx + 3.5, wy + 9);
      g.moveTo(wx, wy + 4.5);
      g.lineTo(wx + 7, wy + 4.5);
      g.stroke();
    }
  };
  const n = Math.max(4, Math.round(w / 128));
  const church = Math.floor(n * 0.62);
  for (let i = 0; i < n; i++) {
    const x = ((i + 0.15 + r() * 0.5) / n) * w;
    house(x, h * (0.8 + r() * 0.05), 36 + r() * 26, 22 + r() * 14, i === church);
  }

  // Grand sapin de la place, avec ses lumières et son étoile.
  const tx = w * 0.4;
  const ty = h * 0.86;
  const th = h * 0.62;
  fir(g, rng(9), tx, ty, th, FIR_TONE.village);
  const rl = rng(17);
  for (let i = 0; i < 26; i++) {
    const t = 0.16 + rl() * 0.8;
    const half = th * 0.2 * t;
    const lx = tx + (rl() * 2 - 1) * half;
    const ly = ty - th + th * 0.93 * t + rl() * 4;
    const col = ['255,214,120', '255,120,110', '150,220,255'][i % 3];
    const gl = g.createRadialGradient(lx, ly, 0, lx, ly, 6);
    gl.addColorStop(0, `rgba(${col},.9)`);
    gl.addColorStop(1, `rgba(${col},0)`);
    g.fillStyle = gl;
    g.fillRect(lx - 6, ly - 6, 12, 12);
    g.fillStyle = '#ffffff';
    g.fillRect(lx - 0.6, ly - 0.6, 1.2, 1.2);
  }
  const sg = g.createRadialGradient(tx, ty - th, 0, tx, ty - th, 14);
  sg.addColorStop(0, 'rgba(255,236,170,.95)');
  sg.addColorStop(1, 'rgba(255,220,130,0)');
  g.fillStyle = sg;
  g.fillRect(tx - 14, ty - th - 14, 28, 28);

  hill(h * 0.97, h * 0.1, '#f2f7fe', '#a9c2e4', 0.4, 0.006);
  g.fillStyle = '#ffffff';
  for (let i = 0; i < Math.round(w / 9); i++) {
    g.globalAlpha = 0.3 + r() * 0.6;
    g.fillRect(r() * w, h * (0.9 + r() * 0.1), 1, 1);
  }
  g.globalAlpha = 1;
}
