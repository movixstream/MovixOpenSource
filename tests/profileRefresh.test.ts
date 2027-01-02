import assert from 'node:assert/strict';
import test from 'node:test';
import { PROFILE_REFRESH_MS, createProfileRefresh, refreshedProfile } from '../src/utils/profileRefresh.ts';

test('page visible : relu toutes les cinq minutes, et au retour sur la page', () => {
  let now = 0;
  let visible = true;
  let reads = 0;
  const timer = createProfileRefresh({ refresh: () => { reads += 1; }, isVisible: () => visible, now: () => now });
  now = PROFILE_REFRESH_MS - 1;
  timer.tick();
  assert.equal(reads, 0);
  now += 1;
  timer.tick();
  assert.equal(reads, 1);
  visible = false;
  now += 3 * PROFILE_REFRESH_MS;
  timer.tick();
  assert.equal(reads, 1);
  visible = true;
  timer.onReturn();
  timer.onReturn();
  assert.equal(reads, 2);
});

test('limite changée ailleurs : le profil ouvert la prend ; sinon il reste le même objet', () => {
  const open = { id: 'a', name: 'A', ageRestriction: 0 };
  assert.equal(refreshedProfile(open, [{ id: 'a', name: 'A', ageRestriction: 12 }])?.ageRestriction, 12);
  assert.equal(refreshedProfile(open, [{ ...open }]), open);
  assert.equal(refreshedProfile(open, [{ id: 'b', name: 'B', ageRestriction: 0 }]), null);
});
