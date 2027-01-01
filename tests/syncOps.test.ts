import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import profileAlerts from '../API/Mainapi/utils/profileAlerts.js';
import { computeSyncOps } from '../src/utils/syncOps.ts';
import { sourceFunction } from './helpers/sourceFunction.mjs';

const { ops: cases } = JSON.parse(readFileSync(new URL('./fixtures/synchro.json', import.meta.url), 'utf8'));
// Les opérations passent dans le vrai code du serveur.
const applySyncOperation = sourceFunction('API/Mainapi/routes/sync.js', 'applySyncOperation', {
  ...profileAlerts,
  getArrayItemIdentity: sourceFunction('API/Mainapi/routes/sync.js', 'getArrayItemIdentity'),
  safeParseStoredValue: (raw: string | undefined, fallback: unknown) => (raw ? JSON.parse(raw) : fallback),
});

for (const c of cases) test(c.name, () => {
  const data = { [c.key]: JSON.stringify(c.server) };
  for (const op of computeSyncOps(c.key, c.base && JSON.stringify(c.base), JSON.stringify(c.value))) applySyncOperation(data, op);
  assert.deepEqual(JSON.parse(data[c.key]), c.after);
});
