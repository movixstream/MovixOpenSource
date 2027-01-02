import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

// Les règles des deux modes existent deux fois : moteur Rust (WASM) et sa copie
// JavaScript, le repli. Les mêmes cas passent sur les deux, par leur interface
// publique.
const repo = fileURLToPath(new URL('..', import.meta.url));
const fixture = JSON.parse(readFileSync(join(repo, 'tests/fixtures/watchpartySyncPolicy.json'), 'utf8'));

const dir = mkdtempSync(join(tmpdir(), 'wp-sync-policy-'));
const transpile = (file) => ts.transpileModule(readFileSync(join(repo, file), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
}).outputText;
writeFileSync(join(dir, 'watchpartySync.mjs'), transpile('src/utils/watchpartySync.ts'));
writeFileSync(join(dir, 'watchpartySyncEngine.mjs'), transpile('src/utils/watchpartySyncEngine.ts')
  .replace("'./watchpartySync'", "'./watchpartySync.mjs'"));
const { medianRttMs } = await import(pathToFileURL(join(dir, 'watchpartySync.mjs')).href);
const js = await import(pathToFileURL(join(dir, 'watchpartySyncEngine.mjs')).href);
rmSync(dir, { recursive: true, force: true });

const wasm = await import(pathToFileURL(join(repo, 'public/wasm/watchparty-sync/watchparty_sync.js')).href);
await wasm.default({ module_or_path: readFileSync(join(repo, 'public/wasm/watchparty-sync/watchparty_sync_bg.wasm')) });

const engines = {
  wasm: () => new wasm.WatchPartySyncEngine(),
  js: () => new js.JsSyncEngine(),
};

const close = (actual, expected, message) => assert.ok(Math.abs(actual - expected) < 1e-9, `${message} : ${actual} au lieu de ${expected}`);

// Position du salon 0 et lecteur à -écart : l'écart calculé par le moteur est exact.
const verdictThroughEngine = (engine, c) => {
  const now = 1_000_000;
  engine.set_mode(c.mode);
  if (c.correcting) {
    // Une correction déjà en cours : un premier écart franc la lance.
    engine.ingest_master_state({ isPlaying: true, position: 0, updatedAt: now, updatedBy: null });
    engine.tick({ now, currentTime: -1, isPlaying: true, playbackRate: 1 });
  }
  engine.ingest_master_state({ isPlaying: c.roomPlaying, position: 0, updatedAt: now, updatedBy: null, playbackRate: c.roomRate });
  const outputs = engine.tick({ now, currentTime: -c.drift, isPlaying: c.localPlaying, playbackRate: 1 });
  return outputs.find((output) => output.type === 'drift');
};

test('Aller-retour typique donné au serveur', () => {
  for (const c of fixture.clock) assert.equal(medianRttMs(c.samples.slice(-8).map((s) => s.rttMs)), c.typicalRttMs, c.name);
});

for (const [name, create] of Object.entries(engines)) {
  test(`Moteur ${name} : mêmes règles, par son interface`, () => {
    for (const c of fixture.decide) {
      const engine = create();
      const verdict = verdictThroughEngine(engine, c);
      assert.equal(verdict.zone, c.zone, c.name);
      close(verdict.rate, c.rate, c.name);
      close(verdict.seconds, c.drift, c.name);
      if (c.mode === 'pro') {
        // Tour suivant à 0,3 s, en lecture : seule une correction encore en cours continue.
        engine.ingest_master_state({ isPlaying: true, position: 0, updatedAt: 1_000_000, updatedBy: null });
        const next = engine.tick({ now: 1_000_000, currentTime: -0.3, isPlaying: true, playbackRate: 1 })
          .find((output) => output.type === 'drift');
        assert.equal(next.zone, c.correctingAfter ? 'rate' : 'sync', `${c.name} : tour suivant`);
      }
    }
  });

  test(`Moteur ${name} : la position du salon avance à sa vitesse`, () => {
    const engine = create();
    engine.set_mode('lossless');
    engine.ingest_master_state({ isPlaying: true, position: 100, updatedAt: 0, updatedBy: null, playbackRate: 1.5 });
    const verdict = engine.tick({ now: 2000, currentTime: 103, isPlaying: true, playbackRate: 1.5 })
      .find((output) => output.type === 'drift');
    assert.deepEqual([verdict.expected, verdict.zone, verdict.rate], [103, 'sync', 1.5]);
  });

  test(`Moteur ${name} : même horloge, par ses mesures`, () => {
    for (const c of fixture.clock) {
      const engine = create();
      for (const { offsetMs, rttMs } of c.samples) {
        // Mesure qui donne exactement ce décalage et cet aller-retour.
        engine.update_clock_offset({
          probeId: 'p',
          clientSentAt: 1000,
          serverReceivedAt: 1000 + offsetMs + rttMs / 2,
          serverSentAt: 1000 + offsetMs + rttMs / 2,
          clientReceivedAt: 1000 + rttMs,
        });
      }
      assert.equal(engine.clock_offset_ms(), c.offsetMs, c.name);
    }
  });

  test(`Moteur ${name} : statuts selon la zone`, () => {
    const engine = create();
    assert.deepEqual(engine.set_mode('lossless'), [{ type: 'status', status: 'calibrating' }]);
    engine.ingest_master_state({ isPlaying: true, position: 0, updatedAt: 0, updatedBy: null });
    const status = (drift) => engine.tick({ now: 0, currentTime: -drift, isPlaying: true, playbackRate: 1 })
      .find((output) => output.type === 'status').status;
    assert.deepEqual([status(0.01), status(0.3), status(2)], ['perfect', 'adjusting', 'unstable']);
    assert.deepEqual(engine.set_mode('classic'), [{ type: 'status', status: 'classic' }]);
    assert.deepEqual(engine.tick({ now: 0, currentTime: 5, isPlaying: true, playbackRate: 1 }), [{ type: 'status', status: 'classic' }]);
  });
}
