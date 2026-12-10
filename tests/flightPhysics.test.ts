// Vent et vol des effets d'ambiance : un flocon doit toujours finir par
// descendre, rester à une vitesse raisonnable même en pleine rafale, et
// glisser du côté où il penche. Un vent qui s'emballe viderait l'écran.
import assert from 'node:assert/strict';
import test from 'node:test';
import { Air, fly, follow, glide, type Flyer, type Vec } from '../src/components/ambient/flightPhysics.ts';

const flyer = (over: Partial<Flyer> = {}): Flyer => ({
  x: 500, y: 0, vx: 0, vy: 0, fall: 40, edge: 1.4, windage: 0.8, tau: 0.2, ...over,
});

test('à plat la plaque descend droit, sur la tranche elle tombe plus vite', () => {
  const out: Vec = { x: 0, y: 0 };
  glide(50, 3, 0, out);
  assert.ok(Math.abs(out.x) < 1e-9);
  assert.ok(Math.abs(out.y - 50) < 1e-9);
  glide(50, 3, Math.PI / 2, out);
  assert.ok(Math.abs(out.x) < 1e-6);
  assert.ok(Math.abs(out.y - 150) < 1e-6);
});

test('penchée, elle glisse du côté qui penche, sans jamais remonter', () => {
  const out: Vec = { x: 0, y: 0 };
  glide(50, 3, 0.6, out);
  assert.ok(out.x > 10);
  const right = out.x;
  glide(50, 3, -0.6, out);
  assert.ok(Math.abs(out.x + right) < 1e-9);
  for (let tilt = -3.2; tilt <= 3.2; tilt += 0.05) {
    glide(50, 3, tilt, out);
    assert.ok(out.y >= 50 - 1e-9 && out.y <= 150 + 1e-9);
  }
});

test('le rattrapage reste entre 0 et 1, quel que soit le pas de temps', () => {
  assert.equal(follow(0.016, 0), 1);
  for (const dt of [0.001, 0.016, 0.05, 2]) {
    const k = follow(dt, 0.25);
    assert.ok(k > 0 && k <= 1);
  }
  assert.ok(follow(0.05, 0.25) > follow(0.016, 0.25));
});

test('le vent reste borné partout et à toute heure', () => {
  const air = new Air();
  const out: Vec = { x: 0, y: 0 };
  let maxX = 0;
  let maxY = 0;
  for (let t = 0; t < 900; t += 0.37) {
    air.frame(t);
    for (let x = -100; x <= 2700; x += 233) {
      for (let y = -50; y <= 1500; y += 211) {
        air.at(x, y, out);
        assert.ok(Number.isFinite(out.x) && Number.isFinite(out.y));
        maxX = Math.max(maxX, Math.abs(out.x));
        maxY = Math.max(maxY, Math.abs(out.y));
        assert.ok(Math.abs(air.flow(x, y)) <= 80);
      }
    }
  }
  assert.ok(maxX <= 105, `vent horizontal ${maxX}`);
  // La part verticale reste sous la chute du flocon le plus lent : rien ne s'envole vers le haut pour de bon.
  assert.ok(maxY <= 14, `vent vertical ${maxY}`);
  // Il y a bien du vent : des rafales, pas un souffle constant.
  assert.ok(maxX > 45);
});

test('les rafales ne soufflent pas pareil partout au même instant', () => {
  const air = new Air();
  let spread = 0;
  for (let t = 0; t < 300; t += 1.3) {
    air.frame(t);
    let min = Infinity;
    let max = -Infinity;
    for (let x = 0; x <= 1920; x += 120) {
      const v = air.flow(x, 400);
      min = Math.min(min, v);
      max = Math.max(max, v);
    }
    spread = Math.max(spread, max - min);
  }
  assert.ok(spread > 25);
});

test('un flocon descend toujours, même le plus lent, par tous les vents', () => {
  const air = new Air();
  const wind: Vec = { x: 0, y: 0 };
  // Flocon lointain, le plus lent du moteur : chute 22 × 0,85, prise au vent 0,45.
  const f = flyer({ fall: 18.7, edge: 1.1, windage: 0.45, tau: 0.1, vy: 18.7 });
  let phase = 0;
  let lowest = Infinity;
  for (let step = 0; step < 20000; step++) {
    const t = step / 60;
    air.frame(t);
    phase += 2 / 60;
    fly(f, 0.5 * Math.sin(phase), air.at(f.x, f.y % 1080, wind), 1 / 60);
    lowest = Math.min(lowest, f.vy);
    assert.ok(Math.abs(f.vx) < 120 && f.vy < 60);
    if (f.x < 0) f.x += 1920;
    else if (f.x > 1920) f.x -= 1920;
  }
  assert.ok(lowest > 5, `vitesse verticale minimale ${lowest}`);
});

test('une feuille se balance : elle part d’un côté puis de l’autre et ne dérive pas', () => {
  const still: Vec = { x: 0, y: 0 };
  const leaf = flyer({ x: 0, fall: 40, edge: 3.6, windage: 1, tau: 0.3, vy: 40 });
  let phase = 0;
  let turns = 0;
  let before = 0;
  let minX = 0;
  let maxX = 0;
  for (let step = 0; step < 60 * 20; step++) {
    phase += 1.6 / 60;
    fly(leaf, 0.8 * Math.sin(phase), still, 1 / 60);
    if (before !== 0 && Math.sign(leaf.vx) !== Math.sign(before)) turns++;
    before = leaf.vx || before;
    minX = Math.min(minX, leaf.x);
    maxX = Math.max(maxX, leaf.x);
  }
  assert.ok(turns >= 8, `demi-tours ${turns}`);
  assert.ok(maxX - minX > 30 && maxX - minX < 160, `amplitude ${maxX - minX}`);
  assert.ok(Math.abs(leaf.x) < 80);
  assert.ok(leaf.y > 40 * 20 * 0.9);
});

test('un élan reçu s’use : après un coup de vent, la chute redevient normale', () => {
  const still: Vec = { x: 0, y: 0 };
  const f = flyer({ vx: 450, vy: -300, fall: 60, edge: 1, tau: 0.3 });
  for (let step = 0; step < 180; step++) fly(f, 0, still, 1 / 60);
  assert.ok(Math.abs(f.vx) < 1);
  assert.ok(Math.abs(f.vy - 60) < 1);
});

test('en mouvements réduits tout va moins vite', () => {
  const windy: Vec = { x: 40, y: 0 };
  const a = flyer();
  const b = flyer();
  for (let step = 0; step < 120; step++) {
    fly(a, 0, windy, 1 / 60);
    fly(b, 0, windy, 1 / 60, 0.6);
  }
  assert.ok(Math.abs(b.vx - a.vx * 0.6) < 0.5);
  assert.ok(Math.abs(b.vy - a.vy * 0.6) < 0.5);
});
