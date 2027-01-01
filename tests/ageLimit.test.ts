import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { isAgeFreePath, resolveAgeLimit } from '../src/utils/ageLimit.ts';
import { manageLocked } from '../src/utils/parentalCode.ts';

const kid = { id: 'p2', ageRestriction: 12 };

test('limite du profil ouvert ; sans compte, aucune', () => {
  assert.equal(resolveAgeLimit({ profile: kid, hasAccount: true, selectedId: 'p2', remembered: null }), 12);
  assert.equal(resolveAgeLimit({ profile: { id: 'p1' }, hasAccount: true, selectedId: 'p1', remembered: null }), 0);
  assert.equal(resolveAgeLimit({ profile: null, hasAccount: false, selectedId: null, remembered: null }), 0);
});

test('profil pas encore lu : dernière limite connue de ce profil, sinon inconnue', () => {
  const remembered = JSON.stringify({ id: 'p2', limit: 12 });
  assert.equal(resolveAgeLimit({ profile: null, hasAccount: true, selectedId: 'p2', remembered }), 12);
  assert.equal(resolveAgeLimit({ profile: null, hasAccount: true, selectedId: 'p1', remembered }), null);
  assert.equal(resolveAgeLimit({ profile: null, hasAccount: true, selectedId: 'p2', remembered: null }), null);
  for (const broken of ['{', 'null', '{"id":"p2"}', '{"id":"p2","limit":"0"}']) {
    assert.equal(resolveAgeLimit({ profile: null, hasAccount: true, selectedId: 'p2', remembered: broken }), null);
  }
});

test('limite inconnue : seules les pages sans titres restent ouvertes', () => {
  for (const path of ['/settings', '/auth', '/auth/google', '/login-bip39', '/profile-selection', '/profile-management', '/tv', '/tv-login', '/help/x', '/vip']) {
    assert.equal(isAgeFreePath(path), true, path);
  }
  for (const path of ['/', '/movies', '/tv/12', '/tv-shows', '/movie/1', '/watch/movie/1', '/profile', '/search', '/live-tv', '/vip-x']) {
    assert.equal(isAgeFreePath(path), false, path);
  }
});

test('aucun écran ne prend un profil inconnu pour un profil sans limite', async () => {
  for (const file of [
    'src/routing/WatchAgeGate.tsx', 'src/hooks/useAgeUnrestricted.ts', 'src/hooks/useAgeRestrictedContent.ts', 'src/hooks/useHeroPromos.ts',
    'src/pages/MovieDetails.tsx', 'src/pages/TVDetails.tsx', 'src/pages/RoulettePage.tsx', 'src/pages/SuggestionPage.tsx',
    'src/pages/legacy/MovieDetailsLegacy.tsx', 'src/pages/legacy/TVDetailsLegacy.tsx',
  ]) {
    const source = await readFile(new URL(`../${file}`, import.meta.url), 'utf8');
    assert.doesNotMatch(source, /currentProfile\?\.ageRestriction/, file);
    assert.match(source, /useAgeLimit/, file);
  }
});

test('commentaires montrés seulement sans limite, sur les fiches et leurs anciennes versions', async () => {
  for (const file of ['src/pages/MovieDetails.tsx', 'src/pages/TVDetails.tsx', 'src/pages/legacy/MovieDetailsLegacy.tsx', 'src/pages/legacy/TVDetailsLegacy.tsx']) {
    const source = await readFile(new URL(`../${file}`, import.meta.url), 'utf8');
    assert.match(source, /ageLimit === 0 && \(/, file);
  }
});

test('« Gérer les profils » demande le code dès son ouverture sous une limite', async () => {
  assert.equal(manageLocked(true, 12), true);
  assert.equal(manageLocked(true, null), true);
  assert.equal(manageLocked(true, 0), false);
  assert.equal(manageLocked(false, 12), false);
  const page = await readFile(new URL('../src/pages/ProfileManagement.tsx', import.meta.url), 'utf8');
  assert.match(page, /manageLocked\(hasCode, ageLimit\)/);
});

test('calendrier : les titres proposés pendant la saisie passent par le filtre d’âge', async () => {
  const field = await readFile(new URL('../src/components/calendar/CalendarTitleField.tsx', import.meta.url), 'utf8');
  assert.match(field, /= useAgeRestrictedContent\(results\)/);
  assert.doesNotMatch(field, /\bresults\.(map|length)/);
});
