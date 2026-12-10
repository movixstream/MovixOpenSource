import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { wrappedStageVars } from '../src/utils/wrappedStage.ts';
import { WRAPPED_THEMES } from '../src/utils/wrappedTheme.ts';
import { wrappedLeanScreen, wrappedLeanTiming, wrappedScenePose, wrappedTransition, wrappedTransitionDuration } from '../src/utils/wrappedMotion.ts';

test('couleurs de scène : la palette de l’ambiance devient des variables CSS', () => {
    const vars = wrappedStageVars('sun', 'time');
    const palette = WRAPPED_THEMES.sun;
    assert.equal(vars['--wrapped-ink'], palette.ink);
    assert.equal(vars['--wrapped-primary'], palette.primary);
    assert.match(vars['--wrapped-primary-rgb'], /^\d{1,3},\d{1,3},\d{1,3}$/);
    assert.equal(vars['--wrapped-accent'], palette.light);
    assert.equal(vars['--wrapped-background'], palette.ink);
});

test('l’or du n°1 reste aux pages qui parlent de lui ; la salle garde son noir', () => {
    for (const scene of ['quiz', 'room', 'closing'] as const) {
        assert.equal(wrappedStageVars('cosmos', scene)['--wrapped-accent'], WRAPPED_THEMES.cosmos.highlight, scene);
    }
    assert.equal(wrappedStageVars('cosmos', 'room')['--wrapped-background'], '#050506');
    // Ambiance inconnue : la palette par défaut, jamais de variable vide.
    assert.equal(wrappedStageVars('inconnue' as never)['--wrapped-ink'], WRAPPED_THEMES.electric.ink);
});

test('gabarit plein cadre : la page grandit jusqu’en bas de l’écran', () => {
    // La scène n'a qu'une hauteur minimale : un `min-h-full` ne s'y résout pas et laissait le décor en haut.
    const source = readFileSync(new URL('../src/components/wrapped/WrappedStage.tsx', import.meta.url), 'utf8');
    const section = source.match(/<section[^>]*className="([^"]*)"/)?.[1] ?? '';
    assert.ok(section.split(' ').includes('flex-1'), section);
    assert.ok(!section.split(' ').includes('min-h-full'), section);
});

test('raccords : la caméra avance de page en page, et recule au retour', () => {
    assert.equal(wrappedTransition('intro', 'time', 1), 'dolly');
    assert.equal(wrappedTransition('time', 'quiz', 1), 'gallery');
    // En arrière, on rembobine le raccord qui vient d'être franchi.
    assert.equal(wrappedTransition('quiz', 'time', -1), 'gallery');
    assert.equal(wrappedTransition('time', 'details', 1), 'fade');

    const forwardIn = wrappedScenePose('dolly', 1, 'enter', false);
    const forwardOut = wrappedScenePose('dolly', 1, 'exit', false);
    assert.equal(forwardIn.opacity, 0);
    assert.match(String(forwardIn.transform), /scale\(0\.9\)/);
    assert.match(String(forwardOut.transform), /scale\(1\.12\)/);
    assert.match(String(wrappedScenePose('dolly', -1, 'enter', false).transform), /scale\(1\.12\)/);
    assert.deepEqual(wrappedScenePose('dolly', 1, 'enter', true), { opacity: 0, transform: 'none' });
    assert.equal(wrappedTransitionDuration('dolly'), 0.76);
    assert.equal(wrappedTransitionDuration('dolly', true), 0.16);
});

test('sur téléphone, les pages se suivent au lieu de se croiser', () => {
    assert.equal(wrappedLeanScreen({ coarse: true, width: 386, height: 836 }), true);
    assert.equal(wrappedLeanScreen({ coarse: true, width: 836, height: 386 }), true);
    // Tablette, ou petit écran à la souris : le raccord d'origine.
    assert.equal(wrappedLeanScreen({ coarse: true, width: 820, height: 1180 }), false);
    assert.equal(wrappedLeanScreen({ coarse: false, width: 386, height: 836 }), false);

    // Les deux pages sont éteintes au moment où elles se relaient : aucune n'a à rester derrière l'autre.
    for (const kind of ['dolly', 'gallery', 'poster', 'podium', 'stamp', 'print', 'dim', 'fade'] as const) {
        for (const direction of [1, -1]) {
            assert.equal(wrappedScenePose(kind, direction, 'enter', false, true).opacity, 0);
            assert.equal(wrappedScenePose(kind, direction, 'exit', false, true).opacity, 0);
        }
        // La page qui part ne connaît pas le raccord en cours : sa sortie dure toujours autant.
        assert.equal(wrappedLeanTiming(kind).exit, wrappedLeanTiming('fade').exit);
        const timing = wrappedLeanTiming(kind);
        assert.equal(wrappedTransitionDuration(kind, false, true), timing.exit + timing.enter);
    }
    // Même pas de caméra qu'ailleurs : on avance vers la page suivante, on recule vers la précédente.
    assert.match(String(wrappedScenePose('dolly', 1, 'enter', false, true).transform), /scale\(0\.95\)/);
    assert.match(String(wrappedScenePose('dolly', 1, 'exit', false, true).transform), /scale\(1\.06\)/);
    assert.match(String(wrappedScenePose('dolly', -1, 'enter', false, true).transform), /scale\(1\.06\)/);
    assert.deepEqual(wrappedScenePose('dolly', 1, 'enter', true, true), { opacity: 0, transform: 'none' });
    assert.ok(wrappedTransitionDuration('dolly', true, true) <= 0.2);
});
