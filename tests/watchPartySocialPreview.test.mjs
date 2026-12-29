import assert from 'node:assert/strict';
import test from 'node:test';
import { buildSocialPreviewResponse } from '../functions/_lib/socialPreview.js';

// Aperçu social d'un lien d'invitation : le mode de synchro du salon porte le
// nom affiché par l'appli.
test('l’aperçu d’un salon donne le nom de son mode de synchro', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => Response.json({
    room: { syncMode: 'lossless', media: { title: 'Film', mediaType: 'movie' } },
  }));
  const response = await buildSocialPreviewResponse({
    request: new Request('https://movix.test/watchparty/join/abc123?lang=fr'),
    env: { WATCHPARTY_API: 'https://watchparty.test' },
    next: async () => new Response('<html><head></head><body></body></html>'),
  });
  assert.match(await response.text(), /• Sync : Synchro/);
});
