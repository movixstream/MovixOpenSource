import assert from 'node:assert/strict';
import test from 'node:test';
import { personInitials } from '../src/utils/personInitials.ts';

test('personne sans photo : deux initiales', () => {
  assert.equal(personInitials('Jean Dupont'), 'JD');
  assert.equal(personInitials(' zoé  de la Tour '), 'ZD');
  assert.equal(personInitials('Cher'), 'C');
  assert.equal(personInitials(''), '');
});
