import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import i18next from 'i18next';
import { WRAPPED_TEST_PROFILES, createWrappedTestData } from '../src/data/wrappedTestData.ts';
import type { WrappedScene } from '../src/types/wrapped.ts';
import { wrappedTestProfileName } from '../src/utils/wrappedExperiment.ts';
import { wrappedPageFacts } from '../src/utils/wrappedPageShare.ts';
import { wrappedThemeFor } from '../src/utils/wrappedTheme.ts';

const resources = Object.fromEntries(['fr', 'en'].map(lang => [lang, { translation: JSON.parse(readFileSync(new URL(`../src/i18n/locales/${lang}.json`, import.meta.url), 'utf8')) }]));
const fr = i18next.createInstance();
await fr.init({ lng: 'fr', resources });
const en = i18next.createInstance();
await en.init({ lng: 'en', resources });
const SCENES: (WrappedScene | 'details')[] = ['intro', 'time', 'timeline', 'genres', 'quiz', 'top-five', 'room', 'rhythm', 'community', 'persona', 'closing', 'race', 'eras', 'awards', 'details'];

test('profils d’essai : un par ambiance, plus le petit nouveau', () => {
    const themes = Object.fromEntries(WRAPPED_TEST_PROFILES.map(name => [name, wrappedThemeFor(createWrappedTestData(2026, 'fr', fr.t, undefined, name))]));
    assert.deepEqual(themes, {
        frissons: 'thrill', action: 'rush', romance: 'heart', anime: 'neon', rire: 'sun', nuit: 'night', curieux: 'electric', petit: 'cosmos',
    });
    // Sans profil, ou avec un nom inconnu : les données d'origine.
    assert.deepEqual(createWrappedTestData(2026, 'fr', fr.t, undefined, 'inconnu'), createWrappedTestData(2026, 'fr', fr.t));
    assert.deepEqual(createWrappedTestData(2026, 'fr', fr.t, undefined, 'constructor'), createWrappedTestData(2026, 'fr', fr.t));
});

test('profils d’essai : des données cohérentes et des pages sans clé brute', () => {
    for (const name of WRAPPED_TEST_PROFILES) {
        for (const [i18n, lang] of [[fr, 'fr'], [en, 'en']] as const) {
            const data = createWrappedTestData(2026, lang, i18n.t, undefined, name);
            const where = `${name}/${lang}`;
            assert.ok(i18n.exists(`wrappedStory.personas.${data.persona.id}`), `${where} : profil ${data.persona.id}`);
            assert.equal(data.byType.reduce((sum, item) => sum + item.percent, 0), 100, `${where} : formats`);
            assert.equal(data.byType.reduce((sum, item) => sum + item.minutes, 0), data.stats.totalMinutes, `${where} : minutes des formats`);
            for (const item of data.topContent) {
                assert.ok(item.minutes <= data.stats.totalMinutes, `${where} : ${item.title}`);
                assert.match(item.poster_path ?? '', /^\/\w+\.jpg$/, `${where} : affiche de ${item.title}`);
                assert.match(item.backdrop_path ?? '', /^\/\w+\.jpg$/, `${where} : fond de ${item.title}`);
                for (const genre of item.genres ?? []) assert.doesNotMatch(genre, /wrappedStory\./, `${where} : genre de ${item.title}`);
            }
            // La course rend à chaque titre toutes ses minutes.
            const race = data.story!.race!;
            race.items.forEach((item, index) => assert.equal(race.months.reduce((sum, month) => sum + month.minutes[index], 0), item.minutes, `${where} : course de ${item.title}`));
            for (const era of data.story!.eras) assert.ok(era.title && era.fromMonth <= era.toMonth, `${where} : époque`);
            for (const scene of SCENES) {
                const facts = wrappedPageFacts(scene, data, i18n.t, lang);
                for (const text of [facts.kicker, facts.value, facts.caption ?? '']) {
                    assert.doesNotMatch(text, /wrappedStage\.|wrappedStory\.|\{\{|undefined|NaN/, `${where}/${scene} : ${text}`);
                }
            }
        }
    }
});

test('profil demandé dans l’adresse : un nom simple seulement', () => {
    assert.equal(wrappedTestProfileName('?test=true&profil=Anime'), 'anime');
    assert.equal(wrappedTestProfileName('?test=true'), null);
    assert.equal(wrappedTestProfileName('?profil=../x'), null);
});
