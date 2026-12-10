import assert from 'node:assert/strict';
import test from 'node:test';
import {
    WRAPPED_RIBBON_RIPPLES, WRAPPED_RIBBON_RIPPLE_S, addWrappedRibbonRipple, blendWrappedRibbonShape, createWrappedRibbonTouch,
    stepWrappedRibbonTouch, wrappedFollow, wrappedRibbonColors, wrappedRibbonShape, wrappedRibbonSize, wrappedTilt,
    type WrappedRibbonInput, type WrappedRibbonTouch,
} from '../src/utils/wrappedRibbons.ts';
import { WRAPPED_THEME_IDS } from '../src/utils/wrappedTheme.ts';

const AWAY: WrappedRibbonInput = { x: 0, y: 0, vx: 0, vy: 0, inside: false, pressed: false, held: false };

function run(touch: WrappedRibbonTouch, seconds: number, input: Partial<WrappedRibbonInput> = {}) {
    for (let time = 0; time < seconds; time += 1 / 60) stepWrappedRibbonTouch(touch, { ...AWAY, ...input }, 1 / 60);
}

test('les pages qui ont déjà leur décor n’ont pas de rubans, les autres en ont', () => {
    for (const scene of ['intro', 'timeline', 'time', 'genres', 'quiz', 'rhythm', 'room', 'race', 'eras', 'persona']) assert.equal(wrappedRibbonShape(scene), null, scene);
    for (const scene of ['top-five', 'awards', 'community', 'closing', 'details']) {
        const shape = wrappedRibbonShape(scene);
        assert.ok(shape, scene);
        assert.ok(shape.freq > 0 && shape.duty > 0 && shape.duty < 1 && shape.reach > 0 && shape.reach < 0.5, scene);
    }
});

test('le milieu de l’écran reste sombre pour le texte', () => {
    for (const scene of ['top-five', 'community', 'closing']) assert.ok((wrappedRibbonShape(scene)?.reach ?? 1) < 0.5);
});

test('d’une page à l’autre, la forme glisse vers la suivante sans la dépasser', () => {
    const from = wrappedRibbonShape('top-five'), to = wrappedRibbonShape('details');
    assert.ok(from && to);
    const shape = { ...from };
    blendWrappedRibbonShape(shape, to, 0.5);
    assert.equal(shape.radial, 0.5);
    for (let i = 0; i < 60; i += 1) blendWrappedRibbonShape(shape, to, 0.2);
    assert.ok(Math.abs(shape.radial - to.radial) < 1e-4 && Math.abs(shape.angle - to.angle) < 1e-4);
});

test('chaque ambiance donne six couleurs valides, et le reflet irisé diffère de la couleur vive', () => {
    for (const theme of WRAPPED_THEME_IDS) {
        const colors = wrappedRibbonColors(theme);
        assert.equal(colors.length, 18, theme);
        for (const value of colors) assert.ok(value >= 0 && value <= 1, `${theme} : ${value}`);
        const vivid = colors.slice(3, 6), sheen = colors.slice(15, 18);
        assert.ok(vivid.some((value, index) => Math.abs(value - sheen[index]) > 0.08), theme);
    }
});

test('le rendu est deux fois plus petit que l’écran, et plafonné sur les grands écrans', () => {
    assert.deepEqual(wrappedRibbonSize(390, 844), [195, 422]);
    const [width, height] = wrappedRibbonSize(2560, 1440);
    assert.equal(width, 720);
    assert.equal(height, 405);
});

test('le doigt qui glisse tire les rubans, qui reviennent ensuite à leur place', () => {
    const touch = createWrappedRibbonTouch();
    run(touch, 0.3, { x: 0.1, y: 0.2, vx: 1.5, vy: 0, inside: true, pressed: true });
    assert.ok(touch.dragX > 0.05 && touch.dragX <= 0.2, `tiré : ${touch.dragX}`);
    assert.ok(touch.reveal > 0.8);
    run(touch, 3);
    assert.ok(Math.abs(touch.dragX) < 0.002 && touch.reveal < 0.01);
});

test('le toucher se pose sous le doigt quand il se rallume', () => {
    const touch = createWrappedRibbonTouch();
    stepWrappedRibbonTouch(touch, { ...AWAY, x: 0.2, y: -0.3, inside: true, pressed: true }, 1 / 60);
    assert.equal(touch.x, 0.2);
    assert.equal(touch.y, -0.3);
});

test('l’appui long enroule un tourbillon borné, qui se défait au relâchement', () => {
    const touch = createWrappedRibbonTouch();
    run(touch, 4, { inside: true, pressed: true, held: true });
    assert.ok(touch.twist > 2 && touch.twist < 3.2, `enroulé : ${touch.twist}`);
    run(touch, 0.25);
    assert.ok(touch.twist < 2.6, 'il commence à se défaire');
    run(touch, 5);
    assert.ok(Math.abs(touch.twist) < 0.01);
});

test('la souris qui survole montre les rubans, moins fort qu’un appui', () => {
    const touch = createWrappedRibbonTouch();
    run(touch, 2, { inside: true });
    assert.ok(touch.reveal > 0.5 && touch.reveal < 0.6);
});

test('quatre ondes au plus, et chacune s’éteint', () => {
    const touch = createWrappedRibbonTouch();
    for (let i = 0; i < 6; i += 1) addWrappedRibbonRipple(touch, i, 0);
    assert.equal(touch.ripples.length, WRAPPED_RIBBON_RIPPLES);
    assert.equal(touch.ripples[0].x, 2);
    run(touch, WRAPPED_RIBBON_RIPPLE_S + 0.1);
    assert.equal(touch.ripples.length, 0);
});

test('un long gel de l’onglet ne fait pas partir les ressorts en vrille', () => {
    const touch = createWrappedRibbonTouch();
    stepWrappedRibbonTouch(touch, { ...AWAY, vx: 3, inside: true, pressed: true, held: true }, 5);
    for (const value of [touch.dragX, touch.dragY, touch.twist, touch.reveal]) assert.ok(Number.isFinite(value) && Math.abs(value) < 3);
});

test('le suivi rejoint sa cible sans la dépasser', () => {
    let value = 0;
    for (let i = 0; i < 120; i += 1) {
        const next = wrappedFollow(value, 100, 16, 1 / 60);
        assert.ok(next >= value && next <= 100);
        value = next;
    }
    assert.ok(value > 99.9);
});

test('l’inclinaison est bornée, et nulle sans capteur', () => {
    assert.deepEqual(wrappedTilt(null, null), { x: 0, y: 0 });
    assert.deepEqual(wrappedTilt(45, 0), { x: 0, y: 0 });
    assert.deepEqual(wrappedTilt(180, -90), { x: -1, y: 1 });
});
