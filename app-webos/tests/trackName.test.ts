import './setup';
import { strictEqual as eq } from 'node:assert';
import { test } from 'node:test';
import { trackName } from '../src/app/player/controller';

test('piste : un nom utile reste, un code ou « Track 1 » laisse la langue', () => {
  for (const name of ['Track 1', 'piste', 'Audio #2', '3', 'fre', '', undefined]) eq(trackName(name), '', String(name));
  for (const name of ['Commentaire du réalisateur', 'Français (Canada)']) eq(trackName(name), name);
});
