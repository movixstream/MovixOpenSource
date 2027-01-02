import './setup';
import { deepStrictEqual as same } from 'node:assert';
import { test } from 'node:test';
import { cases } from '../../tests/fixtures/filmographie.json';
import { filmography, keyOf } from '../src/app/lib/tmdb';

for (const c of cases) test(`filmographie : ${c.name}`, () => {
  const f = filmography(c.person);
  same([f.played.map(keyOf), f.made.map(keyOf), f.madeFirst], [c.played, c.made, c.madeFirst]);
});
