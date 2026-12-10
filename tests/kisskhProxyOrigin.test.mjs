// KissKH : l'API signe ses liens avec un seul domaine de proxy, le site en a un
// par domaine. Le lien doit être remis sur le proxy du site, pas rejeté.
import assert from 'node:assert/strict';
import test from 'node:test';
import { sourceFunction } from './helpers/sourceFunction.mjs';

class KisskhServiceError extends Error {}
const file = 'src/services/kisskhService.ts';
const requireString = sourceFunction(file, 'requireString', { KisskhServiceError });
const isLoopbackProxy = sourceFunction(file, 'isLoopbackProxy');
const validate = (proxyApi) => sourceFunction(file, 'validateTransportUrl', {
  KisskhServiceError,
  requireString,
  isLoopbackProxy,
  configuredProxyOrigin: () => new URL(proxyApi).origin,
});

const signed = 'url=https%3A%2F%2Fhls08.cdnvideo11.shop%2Fhls08%2F13880%2FEp18.v252_index.m3u8&exp=1796625608&sig=abc';

test('un lien signé pour un autre domaine passe sur le proxy du site', () => {
  const result = validate('https://proxiesembed.movix.paris')(`https://proxiesembed.movix.tokyo/kisskh-proxy?${signed}`);
  assert.equal(result, `https://proxiesembed.movix.paris/kisskh-proxy?${signed}`);
});

test('le lien du bon domaine reste tel quel', () => {
  const url = `https://proxiesembed.movix.paris/kisskh-proxy?${signed}`;
  assert.equal(validate('https://proxiesembed.movix.paris')(url), url);
});

test('le proxy local de développement reste tel quel', () => {
  const url = `http://localhost:25569/kisskh-proxy?${signed}`;
  assert.equal(validate('https://proxiesembed.movix.paris')(url), url);
});

test('un lien avec identifiants reste refusé', () => {
  assert.throws(
    () => validate('https://proxiesembed.movix.paris')(`https://user:pw@proxiesembed.movix.tokyo/kisskh-proxy?${signed}`),
    KisskhServiceError,
  );
});
