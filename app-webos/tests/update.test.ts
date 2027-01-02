import './setup';
import { equal, ok, rejects } from 'node:assert/strict';
import { test } from 'node:test';
import pkg from '../package.json';
import published from '../version.json';
import * as store from '../src/app/lib/store';
import * as update from '../src/app/lib/update';

const answer = (body: any, status = 200) => ((globalThis as any).fetch = async () => new Response(JSON.stringify(body), { status }));
const H = 60 * 60 * 1000;

test('le fichier publié est valide et suit la version du paquet', () => {
  ok(update.parse(published));
  equal(published.versionName, pkg.version);
});
test('compare les versions nombre par nombre', () => {
  ok(update.newer('0.10.0', '0.9.9'));
  ok(!update.newer('0.1.0', '0.1'));
  ok(!update.newer('0.1.0', '0.2.0'));
});
test('refuse un champ manquant ou une autre adresse', () => {
  equal(update.parse(null), null);
  equal(update.parse({ ...published, versionName: 'demain' }), null);
  equal(update.parse({ ...published, notes: { fr: 'x' } }), null);
  equal(update.parse({ ...published, installUrl: 'https://github.com.exemple.invalid/' }), null);
});
test('une vérification par jour, et si l’horloge recule', () => {
  ok(update.due(0, 100 * H));
  ok(!update.due(100 * H, 123 * H));
  ok(update.due(100 * H, 124 * H));
  ok(update.due(100 * H, 50 * H));
});
test('« Plus tard » cache cette version, pas la suivante', async () => {
  answer({ ...published, versionName: '1.0.0' });
  await update.check();
  equal(update.pending()?.versionName, '1.0.0');
  update.later();
  equal(update.pending(), null);
  equal(update.available()?.versionName, '1.0.0');
  answer({ ...published, versionName: '1.0.1' });
  await update.check();
  equal(update.pending()?.versionName, '1.0.1');
});
test('une réponse en erreur garde ce qui était connu', async () => {
  answer({}, 404);
  await rejects(update.check());
  equal(update.available()?.versionName, '1.0.1');
});
