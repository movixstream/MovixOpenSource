import './setup';
import { deepStrictEqual as same } from 'node:assert';
import { test } from 'node:test';
import * as nav from '../src/app/lib/nav';
import { setPrefs } from '../src/app/lib/store';

// La page change la sélection juste après : un écran vide suffit.
const body = { querySelector: () => null, querySelectorAll: () => [] };
(globalThis as any).document = { ...body, body, activeElement: null };

const names = () => nav.routes().map((r) => r.name);

test('première page du menu : l’accueil, sinon la suivante que le profil peut ouvrir', () => {
  same(nav.first(), 'home');
  setPrefs({ railHidden: ['home', 'movies', 'series', 'anime', 'explore'] });
  same(nav.first(), 'live');
  same(nav.first(['live', 'party']), 'watchlist');
  setPrefs({ railHidden: [] });
});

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
