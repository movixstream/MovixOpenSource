// Emballe dist/app et dist/service en .ipk avec l'outil officiel de LG.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const cli = join(here, 'node_modules/@webos-tools/cli');
const tool = join(cli, JSON.parse(readFileSync(join(cli, 'package.json'), 'utf8')).bin['ares-package']);
// `--no-minify` : esbuild s'en est déjà chargé, avec la bonne cible.
const run = spawnSync(process.execPath, [tool, '--no-minify', '--outdir', join(here, 'dist'), join(here, 'dist/app'), join(here, 'dist/service')], { stdio: 'inherit' });
process.exit(run.status ?? 1);
