// Serveur de dev en données fictives : la config du dépôt, plus le plugin
// movixMock. Mode d'emploi dans tools/mock/README.md.
import { defineConfig, mergeConfig } from 'vite'
import { fileURLToPath } from 'node:url'
import repoConfig from '../../vite.config'
import { MOCK_ENV, MOCK_FS_DENY, movixMock } from './plugin.mjs'

// Vite lit l'environnement après avoir chargé ce fichier : ces valeurs passent
// donc devant un éventuel .env, qui ne doit jamais servir ici.
Object.assign(process.env, MOCK_ENV)

const fromHere = (relative: string) => fileURLToPath(new URL(relative, import.meta.url))

export default defineConfig((env) =>
  mergeConfig(repoConfig(env), {
    root: fromHere('../..'),
    server: { fs: { deny: MOCK_FS_DENY } },
    plugins: [movixMock({ srcDir: fromHere('../../src') })],
  }),
)
