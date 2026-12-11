import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { isFileLoadingAllowed, normalizePath, resolveConfig } from 'vite';

// Le serveur est ouvert au Wi-Fi : la vraie config doit refuser les secrets et
// le code des autres modules, tout en servant le site. Vite compare des chemins
// en « / », y compris sous Windows.
const repo = (relative) => normalizePath(fileURLToPath(new URL(`../../${relative}`, import.meta.url)));
const config = await resolveConfig({ configFile: repo('tools/mock/vite.config.ts'), logLevel: 'silent' }, 'serve');

test('le serveur refuse les secrets et le code hors du site', () => {
  const refused = [
    '.env', '.git/config', 'certs/server.key',
    'app/.secrets/ota.json', 'AuthKey_TEST.p8', 'release.keystore',
    'API/Mainapi/server.js', 'app/package.json', '.claude/settings.local.json',
  ];
  for (const file of refused) assert.equal(isFileLoadingAllowed(config, repo(file)), false, file);
});

test('le serveur sert toujours le site', () => {
  for (const file of ['index.html', 'src/main.tsx', 'public/sw.js', 'tools/mock/plugin.mjs', 'tools/mock/media/big-buck-bunny-360p-10s.mp4']) {
    assert.equal(isFileLoadingAllowed(config, repo(file)), true, file);
  }
});
