import './setup';
import { deepStrictEqual as same } from 'node:assert';
import { test } from 'node:test';
import * as nav from '../src/app/lib/nav';

// La page change la sélection juste après : un écran vide suffit.
const body = { querySelector: () => null, querySelectorAll: () => [] };
(globalThis as any).document = { ...body, body, activeElement: null };

const names = () => nav.routes().map((r) => r.name);

test('page interdite en cours de route : elle se ferme avec celles ouvertes au-dessus', () => {
  nav.root('explore');
  nav.open('cinegraph');
  const closed = nav.top()!;
  nav.open('cinemap');
  nav.leave(closed.key);
  same(names(), ['explore']);
  // Déjà fermée, ou page du menu : rien ne bouge.
  nav.leave(closed.key);
  nav.leave(nav.top()!.key);
  same(names(), ['explore']);
});
