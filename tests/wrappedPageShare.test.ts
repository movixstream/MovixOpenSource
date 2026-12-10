import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import i18next from 'i18next';
import { createWrappedTestData } from '../src/data/wrappedTestData.ts';
import type { WrappedScene } from '../src/types/wrapped.ts';
import { wrappedPageFacts, wrappedShareName } from '../src/utils/wrappedPageShare.ts';

const resources = Object.fromEntries(['fr', 'en'].map(lang => [lang, { translation: JSON.parse(readFileSync(new URL(`../src/i18n/locales/${lang}.json`, import.meta.url), 'utf8')) }]));
const fr = i18next.createInstance();
await fr.init({ lng: 'fr', resources });
const en = i18next.createInstance();
await en.init({ lng: 'en', resources });
const SCENES: (WrappedScene | 'details')[] = ['intro', 'time', 'timeline', 'genres', 'quiz', 'top-five', 'room', 'rhythm', 'community', 'persona', 'closing', 'race', 'eras', 'awards', 'details'];

test('pseudo de l’image : jamais le nom par défaut du profil ni un nom vide', () => {
    assert.equal(wrappedShareName('  Saba   la  Reine '), 'Saba la Reine');
    assert.equal(wrappedShareName('Profil'), null);
    assert.equal(wrappedShareName('PROFILE'), null);
    assert.equal(wrappedShareName('Perfil', ['Perfil']), null);
    assert.equal(wrappedShareName('   '), null);
    assert.equal(wrappedShareName(undefined), null);
});

test('chaque page donne un libellé, un résultat traduits, sans clé brute', () => {
    for (const [i18n, lang] of [[fr, 'fr'], [en, 'en']] as const) {
        const data = createWrappedTestData(2026, lang, i18n.t);
        for (const scene of SCENES) {
            const facts = wrappedPageFacts(scene, data, i18n.t, lang);
            for (const text of [facts.kicker, facts.value, facts.caption ?? '']) {
                assert.doesNotMatch(text, /wrappedStage\.|wrappedStory\.|\{\{/, `${lang}/${scene} : ${text}`);
            }
            assert.ok(facts.kicker.length > 0 && facts.value.length > 0, `${lang}/${scene}`);
        }
    }
});

test('les pages montrent leur propre résultat', () => {
    const data = createWrappedTestData(2026, 'fr', fr.t);
    const facts = (scene: WrappedScene) => wrappedPageFacts(scene, data, fr.t, 'fr');

    assert.equal(facts('time').kicker, 'Mon temps devant l’écran en 2026');
    // Classement à 88 : le membre est dans le top 12 %.
    assert.equal(facts('time').caption, 'Top 12 % des spectateurs de Movix');
    assert.equal(facts('room').value, data.topContent[0].title);
    assert.equal(facts('room').poster, `https://image.tmdb.org/t/p/w500${data.topContent[0].poster_path}`);
    assert.match(facts('top-five').caption ?? '', /^2\. .+ · 3\. /);
    assert.equal(facts('rhythm').value.replace(/\s/g, ' '), '21 h');
    assert.match(facts('rhythm').caption ?? '', /, c’est \d+ % de mon année\.$/);
    // Le commentaire phare fait l'affiche : il devient le résultat, les chiffres passent en précision.
    assert.equal(facts('community').kicker, 'Mon commentaire de l’année');
    assert.equal(facts('community').value, data.community!.highlight!.content);
    assert.equal(facts('community').caption, '48 commentaires · 27 réponses · 18 titres commentés');
    const quiet = wrappedPageFacts('community', { ...data, community: { ...data.community!, highlight: null } }, fr.t, 'fr');
    assert.equal(quiet.kicker, 'Ma communauté en 2026');
    assert.equal(quiet.value, '48 commentaires');
    assert.equal(quiet.caption, '27 réponses · 18 titres commentés');
    assert.equal(facts('genres').kicker, 'Mon genre n°1 de 2026');
    assert.match(facts('genres').caption ?? '', /^\d+ % de mon temps de visionnage$/);
    assert.match(facts('eras').value, / → /);
});

test('une page sans ses données retombe sur le résumé de l’année', () => {
    const full = createWrappedTestData(2026, 'fr', fr.t);
    const data = { ...full, community: null, topGenres: [], peakHour: undefined, listeningClock: [], recordDay: null, story: null };
    const overview = wrappedPageFacts('closing', data, fr.t, 'fr');
    assert.equal(overview.kicker, 'Mon année 2026');
    // Sans heure préférée, la façade tient sur le jour record : son enseigne porte la date.
    const record = wrappedPageFacts('rhythm', { ...data, recordDay: full.recordDay }, fr.t, 'fr');
    assert.equal(record.kicker, 'Mon jour record');
    assert.ok(record.visual?.kind === 'facade' && record.visual.peak === null && record.visual.sign[1] === record.value);
    for (const scene of ['community', 'genres', 'rhythm', 'eras'] as const) {
        assert.deepEqual(wrappedPageFacts(scene, data, fr.t, 'fr'), overview, scene);
    }
    const single = { ...data, stats: { ...data.stats, uniqueTitles: 1 } };
    assert.equal(wrappedPageFacts('closing', single, fr.t, 'fr').caption, '1 titre regardé');
    assert.equal(wrappedPageFacts('closing', single, en.t, 'en').caption, '1 title watched');
});

test('l’image reprend le dessin de la page, à la première personne', () => {
    const data = createWrappedTestData(2026, 'fr', fr.t);
    const facts = (scene: WrappedScene) => wrappedPageFacts(scene, data, fr.t, 'fr');

    // L'écran dit « Ton année » ; l'image partagée dit « Mon année », avec les affiches de l'ouverture.
    const intro = facts('intro');
    assert.equal(intro.kicker, 'Mon année');
    assert.equal(intro.value, '2026');
    assert.equal(wrappedPageFacts('intro', data, en.t, 'en').kicker, 'My year');
    assert.ok(intro.visual?.kind === 'fan' && intro.visual.posters.length === 5);
    assert.equal(facts('time').visual?.kind, 'flaps');

    const top = facts('top-five').visual;
    assert.ok(top?.kind === 'rank' && top.rows.length === 5);
    assert.equal(top.rows[0].title, data.topContent[0].title);
    const genres = facts('genres').visual;
    assert.ok(genres?.kind === 'meter' && genres.rows[0].share === 1 && genres.rows.every(row => (row.share ?? 0) <= 1));
    // Les mois : la vue du mois record sur la pellicule, et les douze mois dessous.
    const months = facts('timeline').visual;
    assert.ok(months?.kind === 'strip' && months.sun === true && months.frames.length === 1 && months.bars?.values.length === 12 && months.bars.peak === data.peakMonth.month - 1);
    // La vue porte le mois avec sa majuscule, comme sur la bande à l'écran.
    assert.equal(facts('timeline').value, 'décembre');
    assert.deepEqual(months.frames[0], { title: 'Décembre', detail: facts('timeline').caption });
    // L'heure préférée : la façade du cinéma, son enseigne, ses 24 ampoules et le ticket du jour record.
    const hours = facts('rhythm').visual;
    assert.ok(hours?.kind === 'facade' && hours.levels.length === 24 && hours.peak !== null && hours.levels[hours.peak] === Math.max(...hours.levels));
    assert.deepEqual(hours.sign.map(text => text.replace(/\s/g, ' ')), ['Séance de', '21 h']);
    assert.equal(hours.ticket?.kicker, 'Mon jour record');
    // La course : la piste à la photo-finish, le gagnant le plus avancé, chacun sur son couloir.
    const race = facts('race').visual;
    assert.ok(race?.kind === 'track' && race.runners.length >= 2 && race.runners[0].place === Math.max(...race.runners.map(runner => runner.place)));
    assert.equal(new Set(race.runners.map(runner => runner.lane)).size, race.runners.length);
    assert.match(race.board[1].replace(/\s/g, ' '), /^\d+ \/ \d+$/);
    assert.ok(race.verdict.includes(race.runners[0].title));

    // Aucun texte de l'image ne s'adresse au membre (« ton », « tes », « your »), dessin compris.
    // Seule la citation échappe au contrôle : ce sont les mots du membre.
    const words = (value: unknown): string[] => typeof value === 'string' ? [value] : value && typeof value === 'object' ? Object.entries(value).flatMap(([key, item]) => key === 'quote' ? [] : words(item)) : [];
    for (const scene of SCENES) for (const [i18n, lang] of [[fr, 'fr'], [en, 'en']] as const) {
        const card = wrappedPageFacts(scene, createWrappedTestData(2026, lang, i18n.t), i18n.t, lang);
        const texts = [card.kicker, card.caption ?? '', ...words(card.visual).filter(text => !text.startsWith('https://'))];
        assert.doesNotMatch(texts.join(' | '), /\b(ton|ta|tes|tu|your|you)\b|wrapped\w+\.|\{\{/i, `${lang}/${scene}`);
    }
});

test('les pages refaites ont leur dessin : pellicule, rideaux, affiche de la critique, statuette', () => {
    const data = createWrappedTestData(2026, 'fr', fr.t);
    const facts = (scene: WrappedScene, source = data) => wrappedPageFacts(scene, source, fr.t, 'fr');
    const tmdb = /^https:\/\/image\.tmdb\.org\/t\/p\/w500\//;

    // Époques : une vue par époque, dans l'ordre de l'année, avec sa période, sa part et l'affiche du titre en tête.
    const eras = facts('eras').visual;
    assert.ok(eras?.kind === 'strip' && eras.frames.length === 3 && !eras.bars && !eras.sun);
    assert.deepEqual(eras.frames.map(frame => frame.kicker), ['janvier – avril', 'mai – août', 'septembre – décembre']);
    assert.deepEqual(eras.frames.map(frame => frame.detail?.replace(/\s/g, ' ')), ['52 % de mon temps', '44 % de mon temps', '64 % de mon temps']);
    assert.ok(eras.frames.every(frame => frame.title.length > 0 && tmdb.test(frame.poster ?? '')));
    assert.equal(facts('eras').value, eras.frames.map(frame => frame.title).join(' → '));
    // Une bande de douze époques n'en garde que quatre : au-delà, l'image serait illisible.
    const era = data.story!.eras![0];
    const many = facts('eras', { ...data, story: { ...data.story!, eras: Array.from({ length: 12 }, (_, month) => ({ ...era, fromMonth: month + 1, toMonth: month + 1 })) } }).visual;
    assert.ok(many?.kind === 'strip' && many.frames.length === 4);
    assert.equal(many.frames[0].kicker, 'janvier');

    // Quiz : la scène, rideau ouvert sur le n°1. La page du n°1 garde son affiche seule.
    const quiz = facts('quiz');
    assert.ok(quiz.visual?.kind === 'curtains');
    assert.equal(quiz.visual.badge.replace(/\s/g, ' '), 'N° 1');
    assert.equal(quiz.value, data.topContent[0].title);
    assert.match(quiz.poster ?? '', tmdb);
    assert.equal(facts('room').visual, undefined);

    // Critique : la citation entre ses guillemets, signée autour du pseudo, sur l'image du titre commenté.
    const review = facts('community').visual;
    assert.ok(review?.kind === 'quote' && review.quote);
    assert.equal(review.crest, 'Mon commentaire de l’année');
    assert.equal(review.echo, '62 réactions reçues');
    assert.deepEqual(review.quote, { text: data.community!.highlight!.content, open: fr.t('wrappedReview.open'), close: fr.t('wrappedReview.close') });
    assert.deepEqual(review.signature, ['— ', ', critique Movix']);
    assert.equal(review.me, 'Moi');
    assert.equal(review.about, `à propos de ${data.topContent[0].title}`);
    assert.deepEqual(review.counts, [{ value: '48', label: 'commentaires publiés' }, { value: '27', label: 'réponses publiées' }, { value: '18', label: 'titres discutés' }]);
    assert.match(review.art?.tall ?? '', tmdb);
    assert.match(review.art?.wide ?? '', /^https:\/\/image\.tmdb\.org\/t\/p\/w1280\//);
    const english = wrappedPageFacts('community', createWrappedTestData(2026, 'en', en.t), en.t, 'en').visual;
    assert.ok(english?.kind === 'quote' && english.me === 'Me');
    assert.deepEqual(english.signature, ['— ', ', Movix critic']);
    // Un commentaire sur plusieurs lignes tient en un seul paragraphe.
    const lines = facts('community', { ...data, community: { ...data.community!, highlight: { ...data.community!.highlight!, content: 'Un.\n\nDeux.' } } });
    assert.equal(lines.value, 'Un. Deux.');

    // Un spoiler ne part jamais dans une image ; sans commentaire phare non plus, l'affiche montre les chiffres.
    for (const highlight of [null, { ...data.community!.highlight!, isSpoiler: true }]) {
        const card = facts('community', { ...data, community: { ...data.community!, highlight } });
        assert.equal(card.value, '48 commentaires');
        assert.ok(card.visual?.kind === 'quote' && card.visual.quote === null && card.visual.art === null);
        assert.equal(card.visual.crest, 'Ma communauté en 2026');
        assert.deepEqual(card.visual.lines.map(line => line.replace(/\s/g, ' ')), ['48 commentaires.', '27 réponses.', '18 titres discutés.']);
        assert.doesNotMatch(JSON.stringify(card), /dîner/);
    }
    // Rien publié du tout : pas d'affiche, le texte seul.
    assert.equal(facts('community', { ...data, community: { ...data.community!, highlight: null, commentsPosted: 0, repliesPosted: 0, discussedTitles: 0 } }).visual, undefined);

    // Profil : la statuette, et ce que sa plaque porte.
    assert.deepEqual(facts('persona').visual, { kind: 'statuette', plaque: 'Movix 2026', award: 'Prix du spectateur', persona: 'omnivore' });
});
