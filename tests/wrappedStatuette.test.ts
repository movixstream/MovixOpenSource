import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync, statSync } from 'node:fs';
import i18next from 'i18next';
import type { WrappedData } from '../src/services/wrappedService';
import { createWrappedTestData } from '../src/data/wrappedTestData.ts';
import { wrappedPersona, wrappedTraits } from '../src/utils/wrappedPresentation.ts';
import { WRAPPED_STAGE_SCENES } from '../src/utils/wrappedStage.ts';
import {
    WRAPPED_STATUETTE_KEY_HOLD, WRAPPED_STATUETTE_KEY_STEP, WRAPPED_STATUETTE_MAX_SPEED, WRAPPED_STATUETTE_PLAQUE_FIT, WRAPPED_STATUETTE_PLAQUE_MIN,
    WRAPPED_STATUETTE_SPIN, WRAPPED_STATUETTE_WORD_EM, wrappedStatuetteAdvance, wrappedStatuetteCell, wrappedStatuetteDegrees, wrappedStatuetteDragRatio,
    wrappedStatuetteEngraving, wrappedStatuetteEvidence, wrappedStatuetteFiles, wrappedStatuetteFit, wrappedStatuetteFling, wrappedStatuetteFrame,
    wrappedStatuetteHeight, wrappedStatuetteHome, wrappedStatuetteKey, wrappedStatuetteMetaValid, wrappedStatuetteMoving, wrappedStatuetteRelease,
    wrappedStatuetteSmall, wrappedStatuetteStart, wrappedStatuetteTitle, wrappedStatuetteTrophy, type WrappedStatuetteMeta, type WrappedStatuetteTurn,
} from '../src/utils/wrappedStatuette.ts';

const ASSETS = '../src/assets/wrapped/statuette/';
const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
const locales = { fr: JSON.parse(read('../src/i18n/locales/fr.json')), en: JSON.parse(read('../src/i18n/locales/en.json')) };
const fr = i18next.createInstance();
await fr.init({ lng: 'fr', resources: { fr: { translation: locales.fr } }, interpolation: { escapeValue: false } });
const en = i18next.createInstance();
await en.init({ lng: 'en', resources: { en: { translation: locales.en } }, interpolation: { escapeValue: false } });

const META: WrappedStatuetteMeta = JSON.parse(read(`${ASSETS}statuette.json`));
const weight = (name: string) => statSync(new URL(`${ASSETS}${name}`, import.meta.url)).size;

/** Largeur et hauteur d'un WebP, lues dans son en-tête (formats étendu, avec perte, sans perte). */
function webpSize(name: string): [number, number] {
    const bytes = readFileSync(new URL(`${ASSETS}${name}`, import.meta.url));
    assert.equal(bytes.toString('latin1', 0, 4), 'RIFF');
    assert.equal(bytes.toString('latin1', 8, 12), 'WEBP');
    const kind = bytes.toString('latin1', 12, 16);
    if (kind === 'VP8X') return [bytes.readUIntLE(24, 3) + 1, bytes.readUIntLE(27, 3) + 1];
    if (kind === 'VP8 ') return [bytes.readUInt16LE(26) & 0x3fff, bytes.readUInt16LE(28) & 0x3fff];
    const bits = bytes.readUInt32LE(21);
    return [(bits & 0x3fff) + 1, ((bits >> 14) & 0x3fff) + 1];
}

/** Fait tourner la statuette `seconds` secondes, image par image (60 par seconde). */
function run(turn: WrappedStatuetteTurn, seconds: number, spin: number): WrappedStatuetteTurn {
    let state = turn;
    for (let frame = 0; frame < Math.round(seconds * 60); frame += 1) state = wrappedStatuetteAdvance(state, 1 / 60, spin);
    return state;
}

test('la page du profil est une page plein cadre du récit', () => {
    assert.ok(WRAPPED_STAGE_SCENES.has('persona'));
});

test('rendus : le JSON tient son contrat et les planches de chaque trophée ont la taille de leur grille', () => {
    assert.ok(wrappedStatuetteMetaValid(META));
    for (const sheet of [META.sheet, META.small]) {
        assert.ok(sheet.columns * sheet.rows >= sheet.frames);
        // La case garde les proportions de la figure dans la composition (à l'arrondi près).
        assert.ok(Math.abs(sheet.cell[0] / sheet.cell[1] - META.figure[2] / META.figure[3]) < 0.004);
    }
    // Tous les trophées partagent la grille : seul l'objet levé change d'une planche à l'autre.
    for (const trophy of META.trophies) {
        const files = wrappedStatuetteFiles(trophy);
        for (const [file, sheet] of [[files.sheet, META.sheet], [files.small, META.small]] as const) {
            assert.deepEqual(webpSize(file), [sheet.columns * sheet.cell[0], sheet.rows * sheet.cell[1]], file);
        }
    }
    assert.deepEqual(webpSize('base.webp'), [META.base[2], META.base[3]]);
    // La figure est identique à elle-même après un demi-tour : une planche couvre 180°.
    assert.equal(META.turn, 180);
    // La plaque est sur le socle, et le socle touche le sol au bas de la composition.
    assert.ok(META.plaque[1] > META.base[1] && META.plaque[1] + META.plaque[3] < META.ground);
    assert.ok(META.ground <= META.size[1] && META.ground > META.size[1] - 4);
    assert.ok(META.placeholder?.startsWith('data:image/webp;base64,'));
});

test('rendus : pour chaque trophée, moins de 400 Kio sur un téléphone, moins d’un mégaoctet sur un grand écran', () => {
    // Un membre ne charge que la planche de son profil, avec le socle, son masque et le JSON.
    const shared = weight('base.webp') + weight('base-mask.webp') + weight('statuette.json');
    for (const trophy of META.trophies) {
        const files = wrappedStatuetteFiles(trophy);
        assert.ok(weight(files.small) + shared <= 400 * 1024, `${trophy}, téléphone : ${weight(files.small) + shared} octets`);
        assert.ok(weight(files.sheet) + shared <= 1_000_000, `${trophy}, grand écran : ${weight(files.sheet) + shared} octets`);
    }
});

test('trophées : un par profil de spectateur, la bobine pour un profil sans objet à lui', () => {
    assert.equal(META.default, 'reel');
    assert.equal(new Set(META.trophies).size, META.trophies.length);
    // Chaque profil que le serveur peut attribuer (ils ont tous un intitulé) a sa statuette.
    for (const language of [locales.fr, locales.en]) {
        const personas = Object.keys(language.wrappedStory.personas).filter(id => id !== 'default');
        assert.equal(personas.length, 31);
        for (const id of personas) {
            assert.ok(META.trophies.includes(id), id);
            assert.equal(wrappedStatuetteTrophy(id, META), id);
        }
        // Aucun trophée sans profil, à part la bobine.
        assert.deepEqual([...META.trophies].sort(), [...personas, META.default].sort());
    }
    for (const unknown of [null, undefined, '', 'default', 'inconnu', 'Horror', '../reel']) {
        assert.equal(wrappedStatuetteTrophy(unknown, META), 'reel', String(unknown));
    }
    assert.deepEqual(wrappedStatuetteFiles('night-owl'), { sheet: 'trophy-night-owl.webp', small: 'trophy-night-owl-sm.webp' });
});

test('trophées : les données d’essai prennent le profil demandé, et son intitulé', () => {
    assert.equal(createWrappedTestData(2026, 'fr', fr.t).persona.id, 'omnivore');
    const horror = createWrappedTestData(2026, 'fr', fr.t, 'horror');
    assert.equal(horror.persona.id, 'horror');
    assert.equal(horror.persona.title, locales.fr.wrappedStory.personas.horror);
    assert.equal(wrappedPersona(horror, fr.t), locales.fr.wrappedStory.personas.horror);
    // Un profil inconnu garde l'intitulé par défaut, et sa statuette lève la bobine.
    const unknown = createWrappedTestData(2026, 'en', en.t, 'inconnu');
    assert.equal(unknown.persona.title, locales.en.wrappedStory.personas.default);
    assert.equal(wrappedStatuetteTrophy(unknown.persona.id, META), 'reel');
});

test('contrat du JSON : une boîte hors cadre, une grille trop courte ou un champ manquant sont refusés', () => {
    assert.equal(wrappedStatuetteMetaValid(null), false);
    assert.equal(wrappedStatuetteMetaValid({}), false);
    assert.equal(wrappedStatuetteMetaValid({ ...META, plaque: [0, 0, 0, 10] }), false);
    assert.equal(wrappedStatuetteMetaValid({ ...META, figure: [META.size[0] - 10, 0, META.figure[2], META.figure[3]] }), false);
    assert.equal(wrappedStatuetteMetaValid({ ...META, turn: 0 }), false);
    assert.equal(wrappedStatuetteMetaValid({ ...META, ground: 'bas' }), false);
    assert.equal(wrappedStatuetteMetaValid({ ...META, sheet: { ...META.sheet, rows: 3 } }), false);
    assert.equal(wrappedStatuetteMetaValid({ ...META, small: { ...META.small, cell: [182, 0] } }), false);
    assert.equal(wrappedStatuetteMetaValid({ ...META, small: undefined }), false);
    assert.equal(wrappedStatuetteMetaValid({ ...META, placeholder: undefined }), true);
    // La liste des trophées : des noms de fichiers sûrs, et le trophée par défaut dedans.
    assert.equal(wrappedStatuetteMetaValid({ ...META, trophies: undefined }), false);
    assert.equal(wrappedStatuetteMetaValid({ ...META, trophies: [] }), false);
    assert.equal(wrappedStatuetteMetaValid({ ...META, trophies: ['reel', '../secret'] }), false);
    assert.equal(wrappedStatuetteMetaValid({ ...META, trophies: ['reel', 'Night Owl'] }), false);
    assert.equal(wrappedStatuetteMetaValid({ ...META, default: 'absent' }), false);
    assert.equal(wrappedStatuetteMetaValid({ ...META, default: undefined }), false);
    assert.equal(wrappedStatuetteMetaValid({ ...META, trophies: ['reel'] }), true);
});

test('taille à l’écran : 80 % de la hauteur sur un grand écran, tant que les barres le permettent', () => {
    // 2000 × 1166 : les barres (94 et 74 px) et la marge de l'invite laissent un peu moins de 80 %.
    assert.ok(Math.abs(wrappedStatuetteHeight(2000, 1166) - 918.7) < 0.5);
    assert.ok(wrappedStatuetteHeight(2000, 1166) / 1166 > 0.78);
    assert.ok(Math.abs(wrappedStatuetteHeight(1366, 768) - 547.8) < 0.5);
    // Très haut pour sa largeur d'écran large : 80 % tout rond.
    assert.equal(wrappedStatuetteHeight(3000, 1500), 1200);
    // Téléphone : au plus 56 % de la hauteur, et jamais plus large que l'écran ne le permet.
    assert.ok(Math.abs(wrappedStatuetteHeight(390, 844) - 460.2) < 0.5);
    assert.ok(Math.abs(wrappedStatuetteHeight(768, 1024) - 573.4) < 0.5);
    assert.equal(wrappedStatuetteHeight(0, 844), 0);
    assert.equal(wrappedStatuetteHeight(Number.NaN, 844), 0);
});

test('planche : celle des téléphones tant qu’elle n’est pas agrandie, celle des grands écrans au-delà', () => {
    assert.equal(wrappedStatuetteSmall(390, 844, 3, META), true);
    assert.equal(wrappedStatuetteSmall(844, 390, 3, META), true);
    assert.equal(wrappedStatuetteSmall(1366, 768, 1, META), true);
    assert.equal(wrappedStatuetteSmall(1920, 1080, 1, META), true);
    assert.equal(wrappedStatuetteSmall(2000, 1166, 1, META), false);
    assert.equal(wrappedStatuetteSmall(1366, 768, 2, META), false);
    assert.equal(wrappedStatuetteSmall(768, 1024, 2, META), false);
    // Une densité de pixels absente ou farfelue vaut 1.
    assert.equal(wrappedStatuetteSmall(1366, 768, 0, META), true);
    assert.equal(wrappedStatuetteSmall(1366, 768, Number.NaN, META), true);
});

test('vue d’un angle : la vue, sa voisine et leur fondu ; la planche revient au début après un demi-tour', () => {
    assert.deepEqual(wrappedStatuetteFrame(0, 36, 180), { index: 0, next: 1, blend: 0 });
    assert.deepEqual(wrappedStatuetteFrame(5, 36, 180), { index: 1, next: 2, blend: 0 });
    assert.deepEqual(wrappedStatuetteFrame(2.5, 36, 180), { index: 0, next: 1, blend: 0.5 });
    assert.deepEqual(wrappedStatuetteFrame(180, 36, 180), { index: 0, next: 1, blend: 0 });
    assert.deepEqual(wrappedStatuetteFrame(177.5, 36, 180), { index: 35, next: 0, blend: 0.5 });
    assert.deepEqual(wrappedStatuetteFrame(-5, 36, 180), { index: 35, next: 0, blend: 0 });
    assert.deepEqual(wrappedStatuetteFrame(725, 36, 180), { index: 1, next: 2, blend: 0 });
    // À moins de 2 % d'une vue, elle est dessinée seule.
    assert.deepEqual(wrappedStatuetteFrame(4.95, 36, 180), { index: 1, next: 2, blend: 0 });
    assert.deepEqual(wrappedStatuetteFrame(5.05, 36, 180), { index: 1, next: 2, blend: 0 });
    assert.deepEqual(wrappedStatuetteFrame(179.96, 36, 180), { index: 0, next: 1, blend: 0 });
    // La planche des téléphones : une vue tous les 7,5°.
    assert.deepEqual(wrappedStatuetteFrame(15, 24, 180), { index: 2, next: 3, blend: 0 });
    const half = wrappedStatuetteFrame(18.75, 24, 180);
    assert.equal(half.index, 2);
    assert.ok(Math.abs(half.blend - 0.5) < 1e-9);
    assert.deepEqual(wrappedStatuetteFrame(Number.NaN, 36, 180), { index: 0, next: 0, blend: 0 });
    assert.deepEqual(wrappedStatuetteFrame(10, 0, 180), { index: 0, next: 0, blend: 0 });
});

test('case d’une vue dans sa planche', () => {
    const [width, height] = META.sheet.cell, [smallWidth, smallHeight] = META.small.cell;
    assert.deepEqual([META.sheet.frames, META.sheet.columns, META.small.frames, META.small.columns], [36, 9, 24, 6]);
    assert.deepEqual(wrappedStatuetteCell(0, META.sheet), [0, 0]);
    assert.deepEqual(wrappedStatuetteCell(8, META.sheet), [8 * width, 0]);
    assert.deepEqual(wrappedStatuetteCell(9, META.sheet), [0, height]);
    assert.deepEqual(wrappedStatuetteCell(35, META.sheet), [8 * width, 3 * height]);
    assert.deepEqual(wrappedStatuetteCell(36, META.sheet), [0, 0]);
    assert.deepEqual(wrappedStatuetteCell(-1, META.sheet), [8 * width, 3 * height]);
    assert.deepEqual(wrappedStatuetteCell(23, META.small), [5 * smallWidth, 3 * smallHeight]);
    // Toutes les cases tiennent dans leur planche.
    for (const sheet of [META.sheet, META.small]) {
        for (let index = 0; index < sheet.frames; index += 1) {
            const [x, y] = wrappedStatuetteCell(index, sheet);
            assert.ok(x + sheet.cell[0] <= sheet.columns * sheet.cell[0] && y + sheet.cell[1] <= sheet.rows * sheet.cell[1]);
        }
    }
});

test('rotation libre : elle part doucement, puis fait un tour en 16 secondes', () => {
    assert.equal(360 / WRAPPED_STATUETTE_SPIN, 16);
    const start = wrappedStatuetteStart(15);
    assert.deepEqual(start, { angle: 15, velocity: 0, direction: 1, hold: 0, target: null });
    const soon = run(start, 0.3, WRAPPED_STATUETTE_SPIN);
    assert.ok(soon.velocity > 5 && soon.velocity < WRAPPED_STATUETTE_SPIN);
    const later = run(start, 6, WRAPPED_STATUETTE_SPIN);
    assert.equal(later.velocity, WRAPPED_STATUETTE_SPIN);
    const more = run(later, 2, WRAPPED_STATUETTE_SPIN);
    assert.ok(Math.abs(more.angle - later.angle - 2 * WRAPPED_STATUETTE_SPIN) < 0.01);
    // Une image très en retard (onglet revenu au premier plan) ne la fait pas sauter.
    const jump = wrappedStatuetteAdvance(later, 4, WRAPPED_STATUETTE_SPIN);
    assert.ok(jump.angle - later.angle <= WRAPPED_STATUETTE_SPIN * 0.05 + 1e-9);
    assert.equal(wrappedStatuetteAdvance(later, -1, WRAPPED_STATUETTE_SPIN).angle, later.angle);
});

test('mouvement réduit : la statuette ne bouge que sous la main', () => {
    const still = wrappedStatuetteStart(15);
    assert.equal(wrappedStatuetteMoving(still, 0), false);
    assert.deepEqual(run(still, 3, 0), still);
    // Lâchée, même vite, elle s'arrête où elle est.
    const released = wrappedStatuetteRelease({ ...still, angle: 80 }, 500, 0);
    assert.deepEqual(released, { angle: 80, velocity: 0, direction: 1, hold: 0, target: null });
    assert.equal(wrappedStatuetteMoving(released, 0), false);
    // Au clavier, elle se pose d'un coup sur le cran suivant.
    const stepped = wrappedStatuetteKey(still, 1, true);
    assert.equal(stepped.angle, 30);
    assert.equal(stepped.target, null);
    assert.equal(wrappedStatuetteMoving(stepped, 0), false);
});

test('lâcher : lancée, elle garde son élan et son sens, puis retombe à sa vitesse de croisière', () => {
    const base = { ...wrappedStatuetteStart(40), velocity: WRAPPED_STATUETTE_SPIN };
    const flung = wrappedStatuetteRelease(base, -400, WRAPPED_STATUETTE_SPIN);
    assert.equal(flung.velocity, -400);
    assert.equal(flung.direction, -1);
    const coasting = run(flung, 1, WRAPPED_STATUETTE_SPIN);
    assert.ok(coasting.velocity < -WRAPPED_STATUETTE_SPIN && coasting.velocity > -400);
    assert.ok(coasting.angle < 40);
    const settled = run(flung, 12, WRAPPED_STATUETTE_SPIN);
    assert.equal(settled.velocity, -WRAPPED_STATUETTE_SPIN);
    // Un geste démesuré est plafonné à deux tours par seconde.
    assert.equal(wrappedStatuetteRelease(base, 5000, WRAPPED_STATUETTE_SPIN).velocity, WRAPPED_STATUETTE_MAX_SPEED);
    assert.equal(wrappedStatuetteRelease(base, -5000, WRAPPED_STATUETTE_SPIN).velocity, -WRAPPED_STATUETTE_MAX_SPEED);
});

test('lâcher : posée, elle reste un moment puis repart dans le même sens', () => {
    const base = { ...wrappedStatuetteStart(40), direction: -1 as const };
    const posed = wrappedStatuetteRelease(base, 3, WRAPPED_STATUETTE_SPIN);
    assert.equal(posed.velocity, 0);
    assert.ok(posed.hold > 1);
    assert.equal(posed.direction, -1);
    assert.equal(wrappedStatuetteRelease(base, Number.NaN, WRAPPED_STATUETTE_SPIN).velocity, 0);
    const waiting = run(posed, 1, WRAPPED_STATUETTE_SPIN);
    assert.equal(waiting.angle, 40);
    assert.ok(waiting.hold > 0);
    const again = run(posed, posed.hold + 4, WRAPPED_STATUETTE_SPIN);
    assert.equal(again.hold, 0);
    assert.equal(again.velocity, -WRAPPED_STATUETTE_SPIN);
    assert.ok(again.angle < 40);
});

test('clavier : chaque flèche avance d’un cran, les appuis rapprochés s’additionnent, puis elle repart', () => {
    assert.equal(WRAPPED_STATUETTE_KEY_STEP, 15);
    const turning = { ...wrappedStatuetteStart(22), velocity: WRAPPED_STATUETTE_SPIN };
    // Depuis 22°, le cran le plus proche est 15° : la flèche droite vise le suivant.
    const once = wrappedStatuetteKey(turning, 1, false);
    assert.equal(once.target, 30);
    assert.equal(once.velocity, 0);
    const twice = wrappedStatuetteKey(once, 1, false);
    assert.equal(twice.target, 45);
    const back = wrappedStatuetteKey(twice, -1, false);
    assert.equal(back.target, 30);
    assert.equal(back.direction, -1);
    assert.equal(wrappedStatuetteMoving(once, 0), true);
    // Elle glisse vers sa cible, s'y pose, et y reste le temps qu'on la regarde.
    const gliding = run(once, 0.1, WRAPPED_STATUETTE_SPIN);
    assert.ok(gliding.angle > 22 && gliding.angle < 30 && gliding.target === 30);
    const arrived = run(once, 1, WRAPPED_STATUETTE_SPIN);
    assert.equal(arrived.angle, 30);
    assert.equal(arrived.target, null);
    assert.ok(arrived.hold > 0 && arrived.hold <= WRAPPED_STATUETTE_KEY_HOLD);
    const resumed = run(once, 1 + WRAPPED_STATUETTE_KEY_HOLD + 4, WRAPPED_STATUETTE_SPIN);
    assert.equal(resumed.velocity, WRAPPED_STATUETTE_SPIN);
    assert.ok(resumed.angle > 30);
});

test('touche Début : retour à la vue de face la plus proche', () => {
    const turning = wrappedStatuetteStart(200);
    assert.equal(wrappedStatuetteHome(turning, 15, 180, false).target, 195);
    assert.equal(wrappedStatuetteHome({ ...turning, angle: 100 }, 15, 180, false).target, 15);
    assert.equal(wrappedStatuetteHome({ ...turning, angle: -60 }, 15, 180, false).target, 15);
    assert.equal(wrappedStatuetteHome({ ...turning, angle: -80 }, 15, 180, false).target, -165);
    const instant = wrappedStatuetteHome(turning, 15, 180, true);
    assert.equal(instant.angle, 195);
    assert.equal(instant.target, null);
});

test('geste : traverser la statuette lui fait faire un peu moins d’un demi-tour, quelle que soit sa taille', () => {
    assert.ok(Math.abs(wrappedStatuetteDragRatio(522) * 522 - 150) < 1e-9);
    assert.ok(Math.abs(wrappedStatuetteDragRatio(247) * 247 - 150) < 1e-9);
    assert.equal(wrappedStatuetteDragRatio(100), 0.9);
    assert.equal(wrappedStatuetteDragRatio(2000), 0.22);
    assert.equal(wrappedStatuetteDragRatio(0), 0.5);
});

test('élan : la vitesse des derniers instants du geste ; un doigt arrêté ne lance rien', () => {
    const samples = [{ x: 100, time: 1000 }, { x: 160, time: 1050 }, { x: 220, time: 1100 }];
    assert.ok(Math.abs(wrappedStatuetteFling(samples, 1110, 0.3) - 360) < 1e-9);
    assert.ok(Math.abs(wrappedStatuetteFling([...samples].map(sample => ({ ...sample, x: -sample.x })), 1110, 0.3) + 360) < 1e-9);
    assert.equal(wrappedStatuetteFling(samples, 1300, 0.3), 0);
    assert.equal(wrappedStatuetteFling(samples.slice(0, 1), 1010, 0.3), 0);
    assert.equal(wrappedStatuetteFling([{ x: 0, time: 1000 }, { x: 50, time: 1000 }], 1001, 0.3), 0);
    assert.equal(wrappedStatuetteFling([{ x: 0, time: 1000 }, { x: 900, time: 1016 }], 1020, 0.5), WRAPPED_STATUETTE_MAX_SPEED);
});

test('angle annoncé : des degrés entiers de 0 à 359', () => {
    assert.equal(wrappedStatuetteDegrees(15), 15);
    assert.equal(wrappedStatuetteDegrees(360), 0);
    assert.equal(wrappedStatuetteDegrees(374.6), 15);
    assert.equal(wrappedStatuetteDegrees(-15), 345);
    assert.equal(wrappedStatuetteDegrees(-0.2), 0);
    assert.equal(wrappedStatuetteDegrees(Number.POSITIVE_INFINITY), 0);
});

test('angle annoncé : celui de la vue, qui revient au même tous les demi-tours', () => {
    assert.equal(wrappedStatuetteDegrees(15, 180), 15);
    assert.equal(wrappedStatuetteDegrees(195, 180), 15);
    assert.equal(wrappedStatuetteDegrees(179.6, 180), 0);
    assert.equal(wrappedStatuetteDegrees(-15, 180), 165);
    assert.equal(wrappedStatuetteDegrees(-165, 180), 15);
    // La touche Début vise la vue de face la plus proche : l'angle annoncé est toujours celui du repos.
    for (const angle of [-400, -80, 0, 100, 200, 1000]) {
        const home = wrappedStatuetteHome(wrappedStatuetteStart(angle), 15, 180, true);
        assert.equal(wrappedStatuetteDegrees(home.angle, 180), 15);
    }
    // Une période absente ou fausse : le tour entier.
    assert.equal(wrappedStatuetteDegrees(200, 0), 200);
    assert.equal(wrappedStatuetteDegrees(200, Number.NaN), 200);
});

test('gravure : sans pseudo, la plaque ne grave rien de faux', () => {
    for (const empty of [null, undefined, '', '   ', '\n\t']) {
        assert.deepEqual(wrappedStatuetteEngraving(empty), { name: null, full: null, scale: 1 });
    }
});

test('gravure : un pseudo court à pleine taille, un long qui rétrécit, un très long coupé d’une ellipse', () => {
    assert.deepEqual(wrappedStatuetteEngraving('Saba'), { name: 'Saba', full: 'Saba', scale: 1 });
    assert.deepEqual(wrappedStatuetteEngraving('  Mystic   Saba '), { name: 'Mystic Saba', full: 'Mystic Saba', scale: WRAPPED_STATUETTE_PLAQUE_FIT / 11 });
    const long = wrappedStatuetteEngraving('LeSpectateurDuDimanche');
    assert.equal(long.name, 'LeSpectateurDuDimanche');
    assert.ok(long.scale < 0.5 && long.scale >= WRAPPED_STATUETTE_PLAQUE_MIN);
    const endless = wrappedStatuetteEngraving('x'.repeat(80));
    assert.equal(Array.from(endless.name ?? '').length, 32);
    assert.ok(endless.name?.endsWith('…'));
    assert.equal(endless.full, 'x'.repeat(80));
    assert.equal(endless.scale, WRAPPED_STATUETTE_PLAQUE_MIN);
    // Les émojis comptent pour une lettre et ne sont jamais coupés en deux.
    const emoji = wrappedStatuetteEngraving('🎬'.repeat(40));
    assert.equal(emoji.name, `${'🎬'.repeat(31)}…`);
    // Pas d'espace laissée devant l'ellipse.
    assert.equal(wrappedStatuetteEngraving(`${'a'.repeat(30)} suite et fin`).name, `${'a'.repeat(30)}…`);
});

test('gravure mesurée : la ligne rétrécit pour tenir, puis garde ce qui tient devant l’ellipse', () => {
    const ends = (count: number, width = 10) => Array.from({ length: count }, (_, index) => (index + 1) * width);
    // Elle tient : pleine taille, toutes les lettres.
    assert.deepEqual(wrappedStatuetteFit(ends(8), 8, 100, 0.5), { scale: 1, count: 8 });
    // Trop large : elle rétrécit juste ce qu'il faut.
    assert.deepEqual(wrappedStatuetteFit(ends(16), 8, 100, 0.5), { scale: 0.625, count: 16 });
    assert.deepEqual(wrappedStatuetteFit(ends(20), 8, 100, 0.5), { scale: 0.5, count: 20 });
    // Trop large même à sa plus petite taille : 19 lettres et l'ellipse tiennent (198 × 0,5 ≤ 100).
    assert.deepEqual(wrappedStatuetteFit(ends(30), 8, 100, 0.5), { scale: 0.5, count: 19 });
    const cut = wrappedStatuetteFit(ends(30), 8, 100, 0.5);
    assert.ok((ends(30)[cut.count - 1] + 8) * cut.scale <= 100);
    assert.ok((ends(30)[cut.count] + 8) * cut.scale > 100);
    // Toujours une lettre au moins, et rien d'absurde sans mesure.
    assert.deepEqual(wrappedStatuetteFit(ends(5, 400), 8, 100, 0.5), { scale: 0.5, count: 1 });
    assert.deepEqual(wrappedStatuetteFit([], 8, 100, 0.5), { scale: 1, count: 0 });
    assert.deepEqual(wrappedStatuetteFit(ends(5), 8, 0, 0.5), { scale: 1, count: 5 });
    assert.deepEqual(wrappedStatuetteFit([0, 0, 0], 8, 100, 0.5), { scale: 1, count: 3 });
    // Une taille plancher plus haute (petit écran) coupe plus tôt.
    assert.equal(wrappedStatuetteFit(ends(20), 8, 100, 0.7).scale, 0.7);
    assert.equal(wrappedStatuetteFit(ends(20), 8, 100, 0.7).count, 13);
});

test('titre du prix : mot par mot, et la longueur du plus long', () => {
    assert.deepEqual(wrappedStatuetteTitle('Le touche-à-tout.'), { words: ['Le', 'touche-à-tout.'], longest: 14 });
    assert.deepEqual(wrappedStatuetteTitle('  The   short-session fan. '), { words: ['The', 'short-session', 'fan.'], longest: 13 });
    assert.deepEqual(wrappedStatuetteTitle(''), { words: [], longest: 1 });
    assert.ok(WRAPPED_STATUETTE_WORD_EM > 0.5 && WRAPPED_STATUETTE_WORD_EM < 0.8);
});

test('titre du prix : chaque profil donne un titre court qui finit par un point, en français et en anglais', () => {
    for (const [i18n, language] of [[fr, locales.fr], [en, locales.en]] as const) {
        for (const id of Object.keys(language.wrappedStory.personas)) {
            const data = { ...createWrappedTestData(2026, i18n.language, i18n.t), persona: { id } } as unknown as WrappedData;
            const title = wrappedStatuetteTitle(i18n.t('wrappedStatuette.title', { persona: wrappedPersona(data, i18n.t) }));
            assert.ok(title.words.length >= 1 && title.words.length <= 4, `${i18n.language} ${id}`);
            assert.ok(title.words[title.words.length - 1].endsWith('.'), `${i18n.language} ${id}`);
            assert.ok(!title.words.join(' ').endsWith('..'), `${i18n.language} ${id}`);
            assert.ok(title.longest <= 16, `${i18n.language} ${id}`);
        }
    }
});

test('preuve d’un trait : son chiffre est détaché, avec son signe', () => {
    assert.deepEqual(wrappedStatuetteEvidence('38 % de ton temps enregistré entre 22 h et 5 h.'), { figure: '38 %', rest: 'de ton temps enregistré entre 22 h et 5 h.' });
    assert.deepEqual(wrappedStatuetteEvidence('38\u00a0% de ton temps'), { figure: '38\u00a0%', rest: 'de ton temps' });
    assert.deepEqual(wrappedStatuetteEvidence('38% of your recorded time between 10 pm and 5 am.'), { figure: '38%', rest: 'of your recorded time between 10 pm and 5 am.' });
    assert.deepEqual(wrappedStatuetteEvidence('96 titres différents dans ton année.'), { figure: '96', rest: 'titres différents dans ton année.' });
    assert.deepEqual(wrappedStatuetteEvidence('1\u202f204 titres regardés'), { figure: '1\u202f204', rest: 'titres regardés' });
    assert.deepEqual(wrappedStatuetteEvidence('1,204 titles watched'), { figure: '1,204', rest: 'titles watched' });
    assert.deepEqual(wrappedStatuetteEvidence('  75 commentaires et réponses publiés. '), { figure: '75', rest: 'commentaires et réponses publiés.' });
    // Une phrase qui ne commence pas par un nombre reste entière.
    assert.equal(wrappedStatuetteEvidence('Toujours un nouvel univers'), null);
    assert.equal(wrappedStatuetteEvidence('96'), null);
    assert.equal(wrappedStatuetteEvidence(''), null);
});

test('preuves réelles : chaque trait, dans les deux langues, met son chiffre en avant', () => {
    const night = Array.from({ length: 24 }, (_, hour) => ({ hour, minutes: hour >= 22 || hour < 5 ? 600 : 20 }));
    const early = Array.from({ length: 24 }, (_, hour) => ({ hour, minutes: hour >= 5 && hour < 10 ? 600 : 20 }));
    for (const i18n of [fr, en]) {
        const base = createWrappedTestData(2026, i18n.language, i18n.t);
        const seen = new Set<string>();
        const cases: WrappedData[] = [
            base,
            { ...base, listeningClock: night, stats: { ...base.stats, totalMinutes: night.reduce((sum, hour) => sum + hour.minutes, 0) } },
            { ...base, listeningClock: early, stats: { ...base.stats, totalMinutes: early.reduce((sum, hour) => sum + hour.minutes, 0) } },
            { ...base, community: null, byType: base.byType.map(item => ({ ...item, percent: Math.min(item.percent, 30) })) },
        ];
        for (const data of cases) {
            for (const trait of wrappedTraits(data, i18n.t)) {
                const parts = wrappedStatuetteEvidence(trait.evidence);
                assert.ok(parts, `${i18n.language} : ${trait.evidence}`);
                assert.match(parts.figure, /^\d/);
                assert.ok(parts.rest.length > 8, trait.evidence);
                assert.ok(trait.label.length > 0);
                seen.add(trait.label);
            }
        }
        // Les cinq traits sont passés : nuit, matin, format, voix, explorateur.
        assert.equal(seen.size, 5, `${i18n.language} : ${[...seen].join(' | ')}`);
        // Le nombre de titres, quand il ferme la liste.
        assert.deepEqual(wrappedStatuetteEvidence(i18n.t('wrappedCinema.registeredTitles', { count: 96 })), { figure: '96', rest: i18n.language === 'fr' ? 'titres regardés' : 'titles watched' });
        assert.ok(wrappedStatuetteEvidence(i18n.t('wrappedCinema.registeredTitles', { count: 1 })));
    }
});

test('textes : mêmes clés et mêmes variables en français et en anglais, sans tiret long ni espace oubliée', () => {
    const texts = [locales.fr.wrappedStatuette, locales.en.wrappedStatuette] as Record<string, string>[];
    assert.deepEqual(Object.keys(texts[0]).sort(), Object.keys(texts[1]).sort());
    for (const key of Object.keys(texts[0])) {
        const variables = (text: string) => (text.match(/\{\{\w+\}\}/g) || []).sort();
        assert.deepEqual(variables(texts[0][key]), variables(texts[1][key]), key);
        for (const text of [texts[0][key], texts[1][key]]) {
            assert.ok(text.trim() === text && text.length > 0, key);
            assert.ok(!/[—–]/.test(text), key);
        }
        // En français, une espace insécable devant « : ; ? ! » et à l'intérieur des guillemets.
        assert.ok(!/(?<![\u00a0\u202f])[:;?!»]/u.test(texts[0][key]), key);
        assert.ok(!/«(?![\u00a0\u202f])/u.test(texts[0][key]), key);
    }
    // Le titre du prix finit par un point ; la plaque porte l'année.
    assert.equal(fr.t('wrappedStatuette.title', { persona: 'Le cinéphile' }), 'Le cinéphile.');
    assert.equal(en.t('wrappedStatuette.plaqueYear', { year: 2026 }), 'Movix 2026');
    assert.match(fr.t('wrappedStatuette.statuette', { object: 'une fusée', engraving: 'MysticSaba, Movix 2026' }), /«\u00a0MysticSaba, Movix 2026\u00a0»/);
    assert.equal(fr.t('wrappedStatuette.angle', { degrees: 45 }), 'Tournée de 45°');
});

test('textes : la description lue nomme l’objet que lève la statuette du profil, dans les deux langues', () => {
    const names = [locales.fr.wrappedTrophy, locales.en.wrappedTrophy] as Record<string, string>[];
    // Un nom par trophée rendu, ni plus ni moins.
    for (const language of names) assert.deepEqual(Object.keys(language).sort(), [...META.trophies].sort());
    for (const trophy of META.trophies) {
        for (const [i18n, language] of [[fr, names[0]], [en, names[1]]] as const) {
            const name = language[trophy];
            assert.ok(name.trim() === name && name.length > 3 && !/[—–.:;?!«»]/.test(name), `${i18n.language} ${trophy}`);
            // Le nom vient avec son article (« une fusée », "a rocket") et se pose tel quel dans la phrase.
            assert.match(name, i18n.language === 'fr' ? /^(?:un|une|le|la|trois) / : /^(?:a|an|the|three) /, `${i18n.language} ${trophy}`);
            const label = i18n.t('wrappedStatuette.statuette', { object: i18n.t(`wrappedTrophy.${trophy}`), engraving: 'Saba, Movix 2026' });
            assert.ok(label.includes(`${name}, `) && !label.includes('{{'), `${i18n.language} ${trophy}`);
        }
    }
    assert.equal(new Set(Object.values(names[0])).size, META.trophies.length);
    assert.equal(new Set(Object.values(names[1])).size, META.trophies.length);
    assert.match(fr.t('wrappedStatuette.statuette', { object: fr.t('wrappedTrophy.scifi'), engraving: 'Saba' }), /une figure dorée qui lève une fusée, sur un socle noir/);
    assert.match(en.t('wrappedStatuette.statuette', { object: en.t('wrappedTrophy.night-owl'), engraving: 'Saba' }), /a golden figure lifting an owl, on a black pedestal/);
});
