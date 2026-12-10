// Page 4K devenue catalogue : filtre lu dans l'adresse, badge de qualité, et
// textes « Tout » / « Autres » (contexte i18next) qui ne disent pas « en … ».
import assert from 'node:assert/strict';
import test from 'node:test';
import i18next, { type TFunction } from 'i18next';
import fr from '../src/i18n/locales/fr.json' with { type: 'json' };
import en from '../src/i18n/locales/en.json' with { type: 'json' };
import { bindUhdQuality, showsBest, uhdQualityFrom } from '../src/components/uhd/uhdQuality.ts';

async function translator(lng: 'fr' | 'en'): Promise<TFunction> {
  const i18n = i18next.createInstance();
  await i18n.init({ lng, resources: { fr: { translation: fr }, en: { translation: en } }, interpolation: { escapeValue: false } });
  return i18n.t;
}

test('uhdQualityFrom lit la liste de l’adresse, la 4K sinon', () => {
  assert.equal(uhdQualityFrom(null), '4k');
  assert.equal(uhdQualityFrom('all'), 'all');
  assert.equal(uhdQualityFrom('1080p'), '1080p');
  assert.equal(uhdQualityFrom('other'), 'other');
  assert.equal(uhdQualityFrom('720p'), '4k');
});

test('seules les listes qui mélangent les qualités montrent le badge', () => {
  assert.deepEqual((['all', '4k', '1080p', 'other'] as const).filter(showsBest), ['all', 'other']);
});

test('les textes de la 4K et de la 1080p gardent « en … », Tout et Autres ont les leurs', async () => {
  const t = await translator('fr');
  assert.equal(bindUhdQuality(t, '4k')('uhd.movies.title'), 'Films en 4K');
  assert.equal(bindUhdQuality(t, '1080p')('uhd.pill.ready'), 'Disponible en 1080p');
  assert.equal(bindUhdQuality(t, 'all')('uhd.movies.title'), 'Films');
  assert.equal(bindUhdQuality(t, 'all')('uhd.title'), 'Tout le catalogue');
  assert.equal(bindUhdQuality(t, 'other')('uhd.watch4k'), 'Regarder');
  assert.match(bindUhdQuality(t, 'other')('uhd.sourceNote.other'), /ni en 1080p/);
  // Clé sans variante : le texte de base, sans « en Tout ».
  assert.equal(bindUhdQuality(t, 'all')('uhd.retry'), 'Réessayer');
  // Pluriel et contexte ensemble.
  assert.equal(bindUhdQuality(t, 'all')('uhd.morePosters', { count: 240 }), 'Voir plus (240 restants)');
  assert.equal(bindUhdQuality(t, '4k')('uhd.morePosters', { count: 1 }), 'Voir le dernier titre');

  const english = await translator('en');
  assert.equal(bindUhdQuality(english, 'all')('uhd.filter.all'), 'All');
  assert.equal(bindUhdQuality(english, 'other')('uhd.empty'), 'No titles in another quality yet.');
  assert.equal(bindUhdQuality(english, '4k')('uhd.empty'), 'No titles in 4K yet.');
});
