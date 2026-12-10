/**
 * Moteur des effets d'ambiance dans un vrai navigateur, sur une page de
 * carrousels vue d'un téléphone : ce qu'il coûte à chaque image une fois la
 * neige posée. Sans serveur, compte ni réseau.
 * Run: node tests/ambientEngine.browser.mjs
 * Nécessite les dépendances npm et Playwright avec Chromium.
 * Optionnel : CHROMIUM_EXECUTABLE_PATH.
 */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { chromium } = createRequire(import.meta.url)('playwright');

const bundle = await build({
  stdin: {
    contents: `
      export { AmbientEngine } from './src/components/ambient/ambientEngine.ts';
      export { christmasSnowOptions, DEFAULT_AMBIENT_OPTIONS, isCompactDecor } from './src/components/ambient/ambientOptions.ts';
    `,
    resolveDir: repo,
    loader: 'ts',
  },
  // Les dessins d'Halloween ne sont chargés que si l'effet est coché : pas ici.
  external: ['@/assets/*'],
  bundle: true, format: 'iife', globalName: 'Ambient', write: false, logLevel: 'silent',
});

const rows = Array.from({ length: 24 }, (_, row) => `
  <section><h2>Rangée ${row}</h2><div class="viewport"><div class="track">${
    '<div class="slide"><div class="carousel-card"></div></div>'.repeat(12)
  }</div></div></section>`).join('');
const html = `<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1">
<style>
  html, body { margin: 0; background: #060a13; color: #fff; font: 14px system-ui; }
  header { position: fixed; inset: 0 0 auto; height: 64px; background: #000c; z-index: 11000; }
  .hero { height: 520px; }
  section { margin: 18px 0; }
  h2 { margin: 0 12px 8px; font-size: 16px; }
  .viewport { overflow: hidden; }
  .track { display: flex; gap: 12px; padding: 0 12px; }
  .slide { flex: none; width: 144px; height: 216px; }
  .carousel-card { height: 100%; border-radius: 12px; background: #ffffff10; }
</style>
<header data-site-header></header><div class="hero"></div>${rows}
<canvas id="snow" style="position:fixed;left:0;top:0;z-index:2147483647;pointer-events:none"></canvas>`;

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE_PATH || undefined });
const errors = [];
try {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true,
  });
  const page = await context.newPage();
  page.on('pageerror', (error) => errors.push(error.message));
  await page.setContent(html);
  await page.addScriptTag({ content: bundle.outputFiles[0].text });
  await page.evaluate(() => window.scrollTo(0, 600));

  // Le moteur tourne avec sa vraie boucle ; on compte ce qu'il demande à la page et au canvas.
  await page.evaluate(() => {
    const { AmbientEngine, christmasSnowOptions, DEFAULT_AMBIENT_OPTIONS, isCompactDecor } = window.Ambient;
    const canvas = document.getElementById('snow');
    const count = (window.count = { frames: 0, probes: 0, fills: 0, repaints: 0 });
    const ctx = canvas.getContext('2d');
    const fill = ctx.fill;
    ctx.fill = function (...args) { count.fills++; return fill.apply(this, args); };
    const probe = Document.prototype.elementFromPoint;
    Document.prototype.elementFromPoint = function (x, y) { count.probes++; return probe.call(this, x, y); };
    const engine = (window.engine = new AmbientEngine(canvas, christmasSnowOptions(DEFAULT_AMBIENT_OPTIONS, isCompactDecor())));
    const step = engine.step;
    engine.step = function (dt) { count.frames++; return step.call(this, dt); };
    const paint = engine.paintPile;
    engine.paintPile = function (...args) { count.repaints++; return paint.apply(this, args); };
    engine.start();
  });
  const reset = () => page.evaluate(() => {
    const seen = { ...window.count };
    for (const key of Object.keys(window.count)) window.count[key] = 0;
    return seen;
  });
  const piles = () => page.evaluate(() => {
    const engine = window.engine;
    return {
      compact: engine.compact,
      shown: engine.active.filter((s) => s.peak >= 0.15).length,
      withImage: engine.active.filter((s) => s.pile).length,
      alphas: engine.active.map((s) => s.alpha),
      occluded: engine.active.map((s) => s.occluded),
      ground: !!engine.ground.pile,
    };
  });

  // 1. Au repos, neige posée : les tas sont collés depuis leur image, pas retracés à chaque image.
  await page.waitForTimeout(4000);
  await reset();
  await page.waitForTimeout(3000);
  let seen = await reset();
  let state = await piles();
  assert.equal(state.compact, true, 'vue de téléphone');
  assert.ok(seen.frames > 100, `la boucle tourne (${seen.frames} images en 3 s)`);
  assert.ok(state.shown >= 6 && state.withImage === state.shown && state.ground, 'chaque tas visible a son image');
  assert.equal(seen.fills, 0, 'aucun contour rempli sur le canvas plein écran');
  assert.ok(seen.repaints <= seen.frames * 0.6, `tas rarement retracés (${seen.repaints} pour ${seen.frames} images)`);
  assert.ok(seen.probes <= seen.frames * 3, `une seule card testée par image au repos (${seen.probes} tests pour ${seen.frames} images)`);

  // 2. Écran 120 Hz : une image sur deux ; 90 Hz : toutes.
  const paced = await page.evaluate(() => {
    const engine = window.engine;
    cancelAnimationFrame(engine.raf);
    const request = window.requestAnimationFrame;
    window.requestAnimationFrame = () => 0;
    const run = (hz, from) => {
      const before = window.count.frames;
      engine.last = from;
      for (let i = 1; i <= hz; i++) engine.tick(from + (i * 1000) / hz);
      return window.count.frames - before;
    };
    const start = performance.now() + 1000;
    const result = { at120: run(120, start), at90: run(90, start + 2000), at60: run(60, start + 4000) };
    window.requestAnimationFrame = request;
    engine.last = 0;
    engine.raf = requestAnimationFrame(engine.tick);
    return result;
  });
  assert.deepEqual(paced, { at120: 60, at90: 90, at60: 60 });

  // 3. Pendant le défilement : tas cachés, aucun test ; à l'arrêt, tout est revu et revient.
  await reset();
  for (let i = 0; i < 40; i++) {
    await page.evaluate((y) => window.scrollTo(0, y), 600 + i * 12);
    await page.waitForTimeout(16);
  }
  seen = await reset();
  state = await piles();
  assert.ok(seen.probes <= 12, `pas de test pendant le défilement (${seen.probes})`);
  assert.ok(state.alphas.every((alpha) => alpha === 0), 'tas cachés pendant le défilement');
  await page.waitForTimeout(1200);
  seen = await reset();
  state = await piles();
  assert.ok(state.alphas.every((alpha) => alpha > 0.9), "tas revenus à l'arrêt");
  assert.ok(seen.probes >= state.alphas.length * 3, "toutes les cards revues à l'arrêt");

  // 4. Une fenêtre qui s'ouvre toute seule devant les cards est vue, sans aucun geste.
  await page.waitForTimeout(1500);
  await page.evaluate(() => {
    const veil = document.createElement('div');
    veil.id = 'veil';
    veil.style.cssText = 'position:fixed;inset:0;z-index:20000;background:#222';
    document.body.appendChild(veil);
  });
  await page.waitForTimeout(700);
  state = await piles();
  assert.ok(state.occluded.length > 0 && state.occluded.every(Boolean), 'cards cachées par la fenêtre');
  await page.evaluate(() => document.getElementById('veil').remove());
  await page.waitForTimeout(700);
  state = await piles();
  assert.ok(state.occluded.every((hidden) => !hidden), 'cards retrouvées une fois la fenêtre fermée');

  // 5. Un geste rapproche les tests le temps qu'un menu s'ouvre.
  await page.waitForTimeout(1200);
  await reset();
  await page.touchscreen.tap(200, 30);
  await page.waitForTimeout(300);
  seen = await reset();
  assert.ok(seen.probes > seen.frames * 6, `tests rapprochés après un geste (${seen.probes} pour ${seen.frames} images)`);

  // 6. Loin de là, seules les cards à l'écran gardent une image ; à l'arrêt du moteur, plus aucune.
  await page.evaluate(() => window.scrollTo(0, 4000));
  await page.waitForTimeout(1500);
  const kept = await page.evaluate(() => {
    const engine = window.engine;
    const surfaces = [...engine.surfaces.values()];
    return { offScreen: surfaces.filter((s) => !s.onScreen && s.pile).length, total: surfaces.length };
  });
  assert.equal(kept.offScreen, 0, "pas d'image gardée hors de l'écran");
  const left = await page.evaluate(() => {
    const engine = window.engine;
    engine.destroy();
    return { pool: engine.pilePool.length, ground: !!engine.ground.pile, surfaces: engine.surfaces.size };
  });
  assert.deepEqual(left, { pool: 0, ground: false, surfaces: 0 });
  assert.deepEqual(errors, []);
  console.log('ambientEngine.browser : OK');
} finally {
  await browser.close();
}
