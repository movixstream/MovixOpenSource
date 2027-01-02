import './setup';
import { strictEqual as eq } from 'node:assert';
import { test } from 'node:test';
import { newDraft } from '../src/app/lib/account';

test('nouveau profil : nom à remplir, avatar que les autres n’ont pas', () => {
  const first = newDraft([]);
  eq(first.name, '');
  eq(newDraft([{ avatar: first.avatar }]).avatar === first.avatar, false);
});
