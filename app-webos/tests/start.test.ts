import './setup';
import { strictEqual } from 'node:assert';
import { beforeEach, test } from 'node:test';
import * as nav from '../src/app/lib/nav';
import { start } from '../src/app/lib/start';
import * as store from '../src/app/lib/store';

// La pile d'écrans replace le focus après coup : une page vide suffit.
const page: any = { contains: () => false, querySelector: () => null, querySelectorAll: () => [] };
(globalThis as any).document = { ...page, activeElement: null, body: page, documentElement: page };
const film = { type: 'movie' as const, id: 7, title: 'Film', backdrop: null };
const top = () => nav.top()!.name;
beforeEach(() => {
  nav.root('search');
  nav.root('home');
});

test('film pas encore sorti : la question d’abord, puis la lecture si on continue', async () => {
  await start(film, '2999-01-13');
  strictEqual(top(), 'ask');
  strictEqual(nav.top()!.props.title.length > 0, true);
  nav.top()!.props.actions[1].onOk();
  strictEqual(top(), 'player');
});
test('« Annuler » revient à l’écran', async () => {
  await start(film, '2999-01-13');
  nav.top()!.props.actions[0].onOk();
  strictEqual(top(), 'home');
});
test('film sorti ou sans date : lecture directe', async () => {
  await start(film, '1985-07-03');
  strictEqual(top(), 'player');
  nav.close();
  await start(film, '');
  strictEqual(top(), 'player');
});
test('déjà commencé depuis « Reprendre » : ni question ni demande à TMDB', async () => {
  store.setJson('progress_7', { position: 60, duration: 6000, timestamp: '2026-12-31T10:00:00.000Z' });
  await start(film);
  strictEqual(top(), 'player');
});
