import assert from 'node:assert/strict';
import test from 'node:test';
import { sourceFunction } from './helpers/sourceFunction.mjs';

test('les logos restent affichés lorsque le cache de session est plein', async () => {
  let logos: Record<string, string | null> = {};
  const fetchLogos = sourceFunction('src/components/HeroSlider.tsx', 'fetchLogos', {
    sessionStorage: { getItem: () => null, setItem() { throw new DOMException('Full', 'QuotaExceededError'); } },
    logoCache: { current: {} }, items: [{ media_type: 'movie', id: 42 }],
    axios: { get: async () => ({ data: { logos: [{ file_path: '/logo.png', iso_639_1: 'fr' }] } }) },
    TMDB_API_KEY: 'test', setLogoUrls: (value: typeof logos) => { logos = value; }, cancelled: false,
  });
  await assert.doesNotReject(fetchLogos());
  assert.equal(logos[42], 'https://image.tmdb.org/t/p/w500/logo.png');
});

test('un cache de logos invalide ne bloque pas leur chargement', async () => {
  const fetchLogos = sourceFunction('src/components/HeroSlider.tsx', 'fetchLogos', {
    sessionStorage: { getItem: (key: string) => key.endsWith('timestamp') ? String(Date.now()) : '{invalid', setItem() {} },
    logoCache: { current: {} }, items: [], setLogoUrls() {}, cancelled: false,
  });
  await assert.doesNotReject(fetchLogos());
});

test('Wrapped renonce à la collecte quand le stockage de confidentialité est fermé', () => {
  const bindings = {
    useCallback: (callback: unknown) => callback,
    localStorage: { getItem() { throw new DOMException('Closed', 'NS_ERROR_ABORT'); } },
  };
  const isEnabled = sourceFunction('src/utils/knownProfileData.ts', 'isViewingCollectionAllowed', bindings);
  const getUserInfo = sourceFunction('src/hooks/useWrappedTracker.ts', 'getUserInfo', bindings);
  assert.equal(isEnabled(), false);
  assert.deepEqual(getUserInfo(), { authToken: null, profileId: null, userId: null });
});
