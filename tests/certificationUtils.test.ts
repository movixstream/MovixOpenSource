import assert from 'node:assert/strict';
import test from 'node:test';
import { isContentAllowed, pickMovieCertification, pickTvCertification } from '../src/utils/certificationUtils.ts';

const film = (country: string, certification: string, type = 3) => ({ iso_3166_1: country, release_dates: [{ type, certification }] });
const serie = (country: string, rating: string) => ({ iso_3166_1: country, rating });

// Mêmes cas que `AgeRulesTest.kt` (Android TV) et `AgeRulesTests.swift` (Apple TV).
test('un titre classé seulement au Royaume-Uni garde sa classification', () => {
  for (const certification of [pickMovieCertification([film('GB', '15')]), pickTvCertification([serie('GB', '15')])]) {
    assert.equal(certification, '15');
    assert.equal(isContentAllowed(certification, 16), true);
    assert.equal(isContentAllowed(certification, 12), false);
  }
});

test('GB passe avant CA, et les deux avant l’Allemagne', () => {
  assert.equal(pickMovieCertification([film('DE', '16'), film('CA', '14A'), film('GB', '15')]), '15');
  assert.equal(pickTvCertification([serie('DE', '16'), serie('CA', '14+'), serie('GB', '15')]), '15');
});

test('une classification illisible laisse la place au pays suivant', () => {
  assert.equal(pickMovieCertification([film('FR', 'NR'), film('US', 'pg-13')]), 'PG-13');
});

test('dans un pays, la sortie en salle passe avant les autres', () => {
  assert.equal(pickMovieCertification([{ iso_3166_1: 'FR', release_dates: [{ type: 4, certification: '16' }, { type: 3, certification: '12' }] }]), '12');
});

test('sans classification : bloqué avant 18 ans, visible sinon', () => {
  const certification = pickMovieCertification([film('FR', '')]);
  assert.deepEqual([12, 16, 18, 0].map((age) => isContentAllowed(certification, age)), [false, false, true, true]);
});
