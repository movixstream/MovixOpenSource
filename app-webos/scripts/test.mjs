// Assemble chaque tests/*.test.ts, puis les confie au lanceur de tests de Node.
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
// Le client du service garde une minuterie : sortie forcée une fois les tests finis.
const run = spawnSync(process.execPath, ['--test', '--test-force-exit', ...files.map((f) => join(out, f.replace(/\.ts$/, '.cjs')))], { stdio: 'inherit' });
process.exit(run.status ?? 1);
