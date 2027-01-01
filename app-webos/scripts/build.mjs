// Construit l'interface et le service dans dist/.
//   node scripts/build.mjs             version de mise au point
//   node scripts/build.mjs --release   version à installer
//   node scripts/build.mjs --watch     reconstruit à chaque changement
import { build, context, transform } from 'esbuild';
import { createHash } from 'node:crypto';
import { cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import tls from 'node:tls';

const here = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const tv = resolve(here, '../app-tv');
const out = join(here, 'dist');
const release = process.argv.includes('--release');
const watch = process.argv.includes('--watch');
const pkg = JSON.parse(await readFile(join(here, 'package.json'), 'utf8'));
const APP_ID = 'com.movix.tv';
const SERVICE_ID = `${APP_ID}.service`;

// webOS 5 : Chromium 68 pour l'interface, Node 8 pour le service.
const APP_TARGET = 'chrome68';
const SERVICE_TARGET = 'node8.12';

async function tmdbKey() {
  if (process.env.MOVIX_TMDB_KEY) return process.env.MOVIX_TMDB_KEY.trim();
  const env = resolve(here, '../.env');
  const line = existsSync(env) && (await readFile(env, 'utf8')).split(/\r?\n/).find((l) => /^VITE_TMDB_API_KEY\s*=/.test(l));
  const key = line ? line.slice(line.indexOf('=') + 1).trim().replace(/^["']|["']$/g, '') : '';
  if (!key) console.warn('Clé TMDB absente (VITE_TMDB_API_KEY ou MOVIX_TMDB_KEY) : le catalogue restera vide.');
  return key;
}

/** Textes de l'appli Android TV, réutilisés tels quels (`res/values*`). */
async function strings(folder) {
  const all = {};
  for (const part of ['', '_age', '_catalog', '_cinegraph', '_explore', '_library', '_live', '_party', '_person', '_player', '_profiles', '_settings', '_shared', '_social', '_update']) {
    const file = join(tv, 'app/src/main/res', folder, `strings${part}.xml`);
    if (!existsSync(file)) continue;
    const xml = await readFile(file, 'utf8');
    for (const [, name, raw] of xml.matchAll(/<string name="([^"]+)"[^>]*>([\s\S]*?)<\/string>/g)) {
      all[name] = raw
        .replace(/^"([\s\S]*)"$/, '$1')
        .replace(/\\n/g, '\n').replace(/\\(['"@?])/g, '$1')
        .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
    }
  }
  return all;
}

/** Avatars du site, lus dans `AvatarCatalog.kt` : plateformes > séries > [chemin, vignette]. */
async function avatars() {
  const src = (await readFile(join(tv, 'app/src/main/kotlin/com/movix/tv/data/account/AvatarCatalog.kt'), 'utf8')).replace(/^\s*\/\/.*$/gm, '');
  const entry = (path) => [path, createHash('md5').update(path.normalize('NFC')).digest('hex')];
  const text = (s) => JSON.parse(`"${s}"`);
  const groups = [];
  // Le chemin d'une série suit toujours le nom de sa plateforme.
  const re = /AvatarGroup\(\s*(?:"((?:[^"\\]|\\.)*)"|CLASSICS)\s*,|\bcat\(\s*((?:"(?:[^"\\]|\\.)*"\s*,?\s*)+)\)|\bnumbered\("([^"]+)", "([^"]+)", "([^"]+)", (\d+)\.\.(\d+)(?:, skip = setOf\(([\d, ]+)\))?\)/g;
  for (const m of src.matchAll(re)) {
    if (m[2]) {
      const [name, folder, ...files] = [...m[2].matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((x) => text(x[1]));
      groups[groups.length - 1].series.push({ name, avatars: files.map((f) => entry(`/avatars/${folder}/${f}.png`)) });
    } else if (m[3]) {
      const skip = (m[8] || '').split(',').map(Number);
      const list = [];
      for (let n = Number(m[6]); n <= Number(m[7]); n++) if (!skip.includes(n) || !m[8]) list.push(entry(`/avatars/${m[4]}/${m[5]}_${n}.png`));
      groups[groups.length - 1].series.push({ name: m[3], avatars: list });
    } else groups.push({ name: m[1] ? text(m[1]) : '', series: [] });
  }
  return groups;
}

/** Scripts d'extraction d'app-tv, abaissés pour le moteur de webOS 5. */
async function extractorScripts() {
  const read = (p) => readFile(p, 'utf8');
  const resources = join(tv, 'extractor/src/main/resources/movix-extract');
  let userscript = await read(join(tv, 'app/src/main/assets/extract/movix.user.js'));
  // Même retouche que `UserscriptPatcher.kt` : QuickJS embarqué au lieu de celui de jsDelivr.
  const find = 'quickJsApi = await loadFsvidVidzyQuickJsFromCdn();';
  if (!userscript.includes(find)) console.warn('userscript : appel à QuickJS introuvable, Fsvid et Vidzy ne marcheront pas.');
  userscript = userscript.replace(find, `quickJsApi = globalThis.__movixNativeQJS || await loadFsvidVidzyQuickJsFromCdn();`);
  // Node 8 ne connaît pas l'écriture `7n`.
  userscript = userscript.replace(/(?<![\w.$"'])(\d+)n\b(?!["'])/g, 'BigInt($1)');
  const lower = async (code) => (await transform(code, { target: SERVICE_TARGET, minifyWhitespace: true, legalComments: 'none' })).code;
  return {
    compat: await read(join(here, 'src/service/compat.js')),
    polyfills: await lower(await read(join(resources, 'polyfills.js'))),
    host: await lower(await read(join(resources, 'host.js'))),
    userscript: await lower(userscript),
  };
}

const common = { bundle: true, minify: release, sourcemap: false, logLevel: 'warning', legalComments: 'none' };

const serviceDefine = {
  __EXTRACTOR__: JSON.stringify(await extractorScripts()),
  __CA_BUNDLE__: JSON.stringify(tls.rootCertificates),
  __SERVICE_ID__: JSON.stringify(SERVICE_ID),
  __DEBUG__: String(!release),
  'import.meta.url': '"file:///service.js"',
};
// Données volumineuses : dans un module, pour ne pas être recopiées à chaque usage.
const dataPlugin = {
  name: 'donnees',
  setup(b) {
    b.onResolve({ filter: /^virtual:/ }, (a) => ({ path: a.path, namespace: 'donnees' }));
    b.onLoad({ filter: /.*/, namespace: 'donnees' }, async (a) => {
      if (a.path === 'virtual:strings') return { contents: JSON.stringify({ fr: await strings('values'), en: await strings('values-en') }), loader: 'json' };
      if (a.path === 'virtual:avatars') return { contents: JSON.stringify(await avatars()), loader: 'json' };
      return null;
    });
  },
};

// Le chargeur de QuickJS demande `createRequire` et `fileURLToPath`, absents du Node 8 de webOS 5.
const quickjsPlugin = {
  name: 'quickjs-node8',
  setup(b) {
    b.onLoad({ filter: /quickjs-asmjs-mjs-release-sync[\\/]dist[\\/].*\.mjs$/ }, async (a) => {
      const code = await readFile(a.path, 'utf8');
      const shim = `({ createRequire: () => (n) => n === 'fs' ? require('fs') : n === 'path' ? require('path') : { fileURLToPath: () => '/' } })`;
      const contents = code.replace(/await import\(["']module["']\)/g, shim);
      if (/createRequire/.test(code) && contents === code) console.warn('QuickJS : chargeur inattendu, Fsvid et Vidzy risquent de ne pas marcher.');
      return { contents: `const { URL } = require('url');\nconst { TextDecoder, TextEncoder } = require('util');\n${contents}`, loader: 'js' };
    });
  },
};

// webOS force `font-weight: 400 !important` partout : chaque graisse est réécrite avec la même force.
const weightPlugin = {
  name: 'graisses',
  setup(b) {
    b.onLoad({ filter: /src[\\/]app[\\/].*\.css$/ }, async (a) => {
      const css = (await readFile(a.path, 'utf8')).replace(/(@font-face\s*\{[^}]*\})|font-weight:\s*(\w+)|font:\s*(\d+)([^;}]*)/g, (all, face, weight, short, rest) => {
        if (face) return face;
        return weight ? `font-weight: ${weight} !important` : `font: ${short}${rest}; font-weight: ${short} !important`;
      });
      return { contents: css, loader: 'css' };
    });
  },
};

const service = (entry, outfile) => ({
  ...common,
  entryPoints: [join(here, 'src/service', entry)],
  outfile,
  platform: 'node',
  format: 'cjs',
  target: SERVICE_TARGET,
  external: ['webos-service'],
  define: serviceDefine,
  plugins: [quickjsPlugin],
});
const app = {
  ...common,
  entryPoints: { app: join(here, 'src/app/main.tsx') },
  outdir: join(out, 'app'),
  platform: 'browser',
  format: 'iife',
  target: APP_TARGET,
  jsx: 'automatic',
  jsxImportSource: 'preact',
  loader: { '.ttf': 'file', '.otf': 'file', '.svg': 'dataurl' },
  assetNames: 'fonts/[name]',
  plugins: [dataPlugin, weightPlugin],
  define: {
    __TMDB_KEY__: JSON.stringify(await tmdbKey()),
    __VERSION__: JSON.stringify(pkg.version),
    __SERVICE_ID__: JSON.stringify(SERVICE_ID),
    'process.env.NODE_ENV': JSON.stringify(release ? 'production' : 'development'),
  },
};

// Le dossier n'est jamais vidé : le simulateur recharge la page dès qu'un fichier
// change, et resterait blanc s'il la relisait sans `app.js`.
await mkdir(join(out, 'service'), { recursive: true });
await cp(join(here, 'webos/app'), join(out, 'app'), { recursive: true });
// Vignettes des avatars, partagées avec l'appli Android TV.
await cp(join(tv, 'app/src/main/assets/avatar_thumbs'), join(out, 'app/avatars'), { recursive: true });
const info = JSON.parse(await readFile(join(here, 'webos/app/appinfo.json'), 'utf8'));
await writeFile(join(out, 'app/appinfo.json'), JSON.stringify({ ...info, id: APP_ID, version: pkg.version }, null, 2));
await writeFile(join(out, 'service/package.json'), JSON.stringify({ name: SERVICE_ID, version: pkg.version, main: 'service.js' }, null, 2));
await writeFile(
  join(out, 'service/services.json'),
  JSON.stringify({ id: SERVICE_ID, description: 'Movix', services: [{ name: SERVICE_ID, description: 'Movix' }] }, null, 2),
);

const jobs = [app, service('index.ts', join(out, 'service/service.js'))];
if (!release) {
  // Le paquet est en ESM, ce fichier en CommonJS.
  await mkdir(join(out, 'dev'), { recursive: true });
  await writeFile(join(out, 'dev/package.json'), JSON.stringify({ type: 'commonjs' }));
}
if (!release) jobs.push(service('dev.ts', join(out, 'dev/service.js')));
if (watch) for (const j of jobs) await (await context(j)).watch();
else await Promise.all(jobs.map((j) => build(j)));
// Page réécrite en dernier : son rechargement trouve tous les fichiers.
await writeFile(join(out, 'app/index.html'), await readFile(join(here, 'webos/app/index.html')));
console.log(`dist/ prêt (${release ? 'release' : 'mise au point'}, ${pkg.version})`);
