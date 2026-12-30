// Assemble chaque tests/*.test.ts, puis le joue avec le lanceur de tests de Node.
import { build } from 'esbuild';
import { spawnSync } from 'node:child_process';
import { readdirSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(here, 'dist/tests');
const files = readdirSync(join(here, 'tests')).filter((f) => f.endsWith('.test.ts'));
rmSync(out, { recursive: true, force: true });
await build({
  entryPoints: files.map((f) => join(here, 'tests', f)),
  outdir: out,
  outExtension: { '.js': '.cjs' },
  bundle: true,
  platform: 'node',
  format: 'cjs',
  logLevel: 'warning',
  define: { __TMDB_KEY__: '""', __VERSION__: '"0"', __SERVICE_ID__: '"test"', __DEBUG__: 'false', __CA_BUNDLE__: '[]', __EXTRACTOR__: '{}' },
  plugins: [
    {
      name: 'textes',
      setup(b) {
        b.onResolve({ filter: /^virtual:/ }, (a) => ({ path: a.path, namespace: 'textes' }));
        b.onLoad({ filter: /.*/, namespace: 'textes' }, () => ({ contents: '{"fr":{},"en":{}}', loader: 'json' }));
      },
    },
  ],
});
let failed = false;
for (const f of files) {
  const run = spawnSync(process.execPath, ['--test-reporter=tap', join(out, f.replace(/\.ts$/, '.cjs'))], { encoding: 'utf8', stdio: ['inherit', 'pipe', 'inherit'] });
  process.stdout.write(run.stdout);
  // Un fichier arrêté en route n'écrit pas son bilan.
  if (run.status === 0 && /^# tests [1-9]/m.test(run.stdout)) continue;
  console.error(`${f} : échec, ou résultats incomplets`);
  failed = true;
}
process.exit(failed ? 1 : 0);
