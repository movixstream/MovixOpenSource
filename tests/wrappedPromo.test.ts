import test from 'node:test';
import assert from 'node:assert/strict';
import { wrappedHeaderButtonYear, wrappedHomeBannerYear } from '../src/utils/wrappedPromo.ts';

const december = new Date(2026, 11, 3, 20, 0);
const banner = { now: december, token: 'jeton', collection: null, closedYear: null, tv: false };

test('bouton Wrapped de l’en-tête : décembre annonce l’année en cours, janvier l’année terminée', () => {
    assert.equal(wrappedHeaderButtonYear({ now: december, collection: null, tv: false }), 2026);
    assert.equal(wrappedHeaderButtonYear({ now: new Date(2027, 0, 20, 12, 0), collection: 'true', tv: false }), 2026);
});

test('bouton Wrapped de l’en-tête : absent hors campagne, sur TV ou collecte coupée', () => {
    assert.equal(wrappedHeaderButtonYear({ now: new Date(2026, 10, 30, 23, 59), collection: null, tv: false }), null);
    assert.equal(wrappedHeaderButtonYear({ now: new Date(2027, 1, 1, 0, 0), collection: null, tv: false }), null);
    assert.equal(wrappedHeaderButtonYear({ now: december, collection: null, tv: true }), null);
    assert.equal(wrappedHeaderButtonYear({ now: december, collection: 'false', tv: false }), null);
});

test('bannière du Wrapped : en décembre, pour un compte connecté', () => {
    assert.equal(wrappedHomeBannerYear(banner), 2026);
    assert.equal(wrappedHomeBannerYear({ ...banner, collection: 'true' }), 2026);
});

test('bannière du Wrapped : jamais hors décembre', () => {
    assert.equal(wrappedHomeBannerYear({ ...banner, now: new Date(2026, 10, 30, 23, 59) }), null);
    assert.equal(wrappedHomeBannerYear({ ...banner, now: new Date(2027, 0, 1, 0, 1) }), null);
});

test('bannière du Wrapped : cachée sans compte, collecte coupée ou sur TV', () => {
    assert.equal(wrappedHomeBannerYear({ ...banner, token: null }), null);
    assert.equal(wrappedHomeBannerYear({ ...banner, collection: 'false' }), null);
    assert.equal(wrappedHomeBannerYear({ ...banner, tv: true }), null);
});

test('bannière du Wrapped : fermée pour l’année, elle revient l’année suivante', () => {
    assert.equal(wrappedHomeBannerYear({ ...banner, closedYear: '2026' }), null);
    assert.equal(wrappedHomeBannerYear({ ...banner, closedYear: '2025' }), 2026);
});
