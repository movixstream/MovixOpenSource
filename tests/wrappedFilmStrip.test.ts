import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import i18next from 'i18next';
import type { WrappedData, WrappedTopContent } from '../src/services/wrappedService';
import { createWrappedTestData } from '../src/data/wrappedTestData.ts';
import { WRAPPED_STAGE_SCENES } from '../src/utils/wrappedStage.ts';
import { wrappedEras } from '../src/utils/wrappedStory.ts';
import {
    WRAPPED_FILM_BEND, WRAPPED_FILM_ENTRY, WRAPPED_FILM_ERAS_MAX, WRAPPED_FILM_HOLD, WRAPPED_FILM_PAGE, WRAPPED_FILM_ROLL,
    wrappedFilmAuto, wrappedFilmBend, wrappedFilmChain, wrappedFilmCues, wrappedFilmDrag, wrappedFilmEase, wrappedFilmEras, wrappedFilmFit,
    wrappedFilmGrab, wrappedFilmKey, wrappedFilmLayout, wrappedFilmLeaders, wrappedFilmMonths, wrappedFilmPreload, wrappedFilmSeat, wrappedFilmShade,
    wrappedFilmShots, wrappedFilmSpring, wrappedFilmThrow, wrappedFilmWheel, wrappedFilmWidth, type WrappedFilmCue,
} from '../src/utils/wrappedFilmStrip.ts';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
const i18n = i18next.createInstance();
await i18n.init({ lng: 'fr', resources: { fr: { translation: JSON.parse(read('../src/i18n/locales/fr.json')) } } });

type Era = NonNullable<NonNullable<WrappedData['story']>['eras']>[number];
const film = (name: string, extra: Partial<WrappedTopContent> = {}): WrappedTopContent => ({
    rank: 1, title: name, type: 'movie', minutes: 600, hours: 10, tmdbId: 1, poster_path: `/${name}.jpg`, backdrop_path: `/${name}-large.jpg`, genres: [], ...extra,
});
const era = (fromMonth: number, toMonth: number, extra: Partial<Era> = {}): Era => ({
    fromMonth, toMonth, kind: 'genre', label: 'Drame', share: 55, coverage: 90, title: film(`Titre ${fromMonth}`), ...extra,
} as Era);
const story = (eras: Era[]) => ({ story: { eras } }) as unknown as WrappedData;
const year = (minutes: number[], extra: Partial<WrappedData> = {}) => ({
    year: 2026, isDemo: true, monthlyGraph: minutes.map((value, index) => ({ month: index + 1, minutes: value })), ...extra,
}) as unknown as WrappedData;
const DEMO = [1295, 1128, 1624, 1876, 1512, 2077, 2318, 1789, 1486, 1935, 2542, 2828];
/** Zones de la bande mesurées au banc : grand écran, portable, téléphone. */
const DESKTOP = { width: 2000, height: 847 };
const LAPTOP = { width: 1366, height: 500 };
const PHONE = { width: 390, height: 461 };

/** Temps passé calée devant la fenêtre par chaque vue, d'après les repères (la dernière jusqu'à la fin de la page). */
function holds(cues: WrappedFilmCue[], page = WRAPPED_FILM_PAGE) {
    const stops: number[] = [];
    for (let index = 0; index < cues.length; index += 1) {
        const cue = cues[index], next = cues[index + 1];
        stops.push((next ? next.at : page) - (cue.at + cue.duration));
    }
    return stops;
}

test('époques : le même tri que le récit, dans l’ordre de l’année, sans la coupe à trois', () => {
    const eras = [
        era(9, 12), era(1, 2), era(5, 6, { kind: 'format', label: 'tv', share: 64 }), era(3, 4), era(7, 8),
        // Écartées : part trop faible (genre sous 40 %, format sous 60 %), période mal couverte, mois impossibles.
        era(1, 3, { share: 39 }), era(2, 3, { kind: 'format', share: 59 }), era(4, 6, { coverage: 69 }), era(0, 2), era(11, 13), era(8, 6),
    ];
    const strip = wrappedFilmEras(story(eras));
    assert.deepEqual(strip.map(item => [item.fromMonth, item.toMonth]), [[1, 2], [3, 4], [5, 6], [7, 8], [9, 12]]);
    assert.deepEqual(strip[2], { kind: 'format', label: 'tv', fromMonth: 5, toMonth: 6, share: 64, title: eras[2].title });
    // Les trois premières sont celles que le récit compte pour faire entrer la page.
    assert.deepEqual(wrappedEras(story(eras)).map(item => item.fromMonth), [1, 3, 5]);
    assert.deepEqual(wrappedFilmEras({ story: null }), []);
    assert.deepEqual(wrappedFilmEras({} as WrappedData), []);
});

test('époques : douze au plus, un titre sans nom ne compte pas, une part folle est bornée', () => {
    const many = Array.from({ length: 12 }, (_, index) => era(index + 1, index + 1));
    assert.equal(wrappedFilmEras(story([...many, era(12, 12, { label: 'En trop' })])).length, WRAPPED_FILM_ERAS_MAX);
    const [blank, none, wild] = wrappedFilmEras(story([era(1, 2, { title: film('   ') }), era(3, 4, { title: null }), era(5, 6, { share: 140, label: '  Action  ' })]));
    assert.equal(blank.title, null);
    assert.equal(none.title, null);
    assert.equal(wild.share, 100);
    assert.equal(wild.label, 'Action');
});

test('mois : douze vues, la lumière suit les minutes, le record à pleine lumière', () => {
    const months = wrappedFilmMonths(year(DEMO, { peakMonth: { month: 12 } } as Partial<WrappedData>));
    assert.equal(months.length, 12);
    assert.deepEqual(months.map(month => month.month), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    assert.deepEqual(months.filter(month => month.record).map(month => month.month), [12]);
    assert.equal(months[11].exposure, 1);
    // Plus de minutes, plus de lumière ; et les écarts se creusent (février, à 40 % du record, est bien plus sombre).
    const sorted = [...months].sort((a, b) => a.minutes - b.minutes);
    for (let index = 1; index < sorted.length; index += 1) assert.ok(sorted[index].exposure > sorted[index - 1].exposure);
    assert.ok(months[1].exposure < months[1].minutes / months[11].minutes);
    assert.ok(months.every(month => month.exposure >= 0.14 && month.exposure <= 1));
    assert.ok(Math.abs(months.reduce((sum, month) => sum + month.share, 0) - 1) < 1e-9);
    assert.ok(months.every(month => !month.current && !month.future));
});

test('mois : un mois vide n’a pas de lumière mais reste une vue, le record annoncé n’est cru que s’il est au sommet', () => {
    const sparse = wrappedFilmMonths(year([0, 300, 0, 0, 900, 0, 0, 900, 0, 0, 20, 0], { peakMonth: { month: 8 } } as Partial<WrappedData>));
    assert.equal(sparse.length, 12);
    assert.equal(sparse[0].exposure, 0);
    // Vingt minutes : peu, mais la vue se distingue encore d'une vue vide.
    assert.ok(sparse[10].exposure >= 0.14 && sparse[10].exposure < 0.16);
    // Deux mois à égalité : celui que l'API annonce.
    assert.deepEqual(sparse.filter(month => month.record).map(month => month.month), [8]);
    // Annonce fausse ou absente : le premier des plus regardés.
    for (const peakMonth of [{ month: 2 }, null, undefined]) {
        assert.deepEqual(wrappedFilmMonths(year([0, 300, 0, 0, 900, 0, 0, 900, 0, 0, 20, 0], { peakMonth } as Partial<WrappedData>)).filter(month => month.record).map(month => month.month), [5]);
    }
    // Rien de regardé, données absentes ou cassées : douze vues sombres, aucun record.
    for (const data of [year(Array(12).fill(0)), { year: 2026, isDemo: true } as unknown as WrappedData, year([Number.NaN, -5, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0])]) {
        const empty = wrappedFilmMonths(data);
        assert.equal(empty.length, 12);
        assert.ok(empty.every(month => month.exposure === 0 && month.share === 0 && !month.record && month.minutes === 0));
    }
});

test('mois : année en cours, le mois entamé et les mois à venir sont signalés', () => {
    const now = new Date(2026, 8, 15);
    const months = wrappedFilmMonths(year([100, 200, 300, 400, 500, 600, 700, 800, 90, 0, 0, 0], { isDemo: false }), now);
    assert.deepEqual(months.filter(month => month.current).map(month => month.month), [9]);
    assert.deepEqual(months.filter(month => month.future).map(month => month.month), [10, 11, 12]);
    assert.deepEqual(months.filter(month => month.record).map(month => month.month), [8]);
    // Une année passée n'a ni mois en cours ni mois à venir, même vides.
    const past = wrappedFilmMonths(year([100, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], { isDemo: false, year: 2025 }), now);
    assert.ok(past.every(month => !month.current && !month.future));
});

test('images : l’image large d’abord dans une vue en largeur, l’affiche d’abord dans une vue en hauteur', () => {
    const dune = film('Dune');
    assert.deepEqual(wrappedFilmShots(dune, false), [
        { src: 'https://image.tmdb.org/t/p/w1280/Dune-large.jpg', kind: 'backdrop' },
        { src: 'https://image.tmdb.org/t/p/w500/Dune.jpg', kind: 'poster' },
    ]);
    assert.deepEqual(wrappedFilmShots(dune, true).map(shot => shot.kind), ['poster', 'backdrop']);
    assert.deepEqual(wrappedFilmShots(film('Dune', { backdrop_path: null }), false).map(shot => shot.kind), ['poster']);
    // Rien à montrer : la vue garde son carton de titre.
    assert.deepEqual(wrappedFilmShots(film('Dune', { backdrop_path: null, poster_path: '  ' }), false), []);
    assert.deepEqual(wrappedFilmShots(film('Dune', { backdrop_path: 'https://exemple.test/a.jpg', poster_path: null }), true), []);
    assert.deepEqual(wrappedFilmShots(null, false), []);
});

test('préchargement : la première image de chaque époque, sans doublon', () => {
    const same = film('Dune');
    const data = story([era(1, 4, { title: same }), era(5, 8, { title: same }), era(9, 12, { title: film('Frieren', { backdrop_path: null }) }), era(3, 3, { title: null })]);
    assert.deepEqual(wrappedFilmPreload(data, false), ['https://image.tmdb.org/t/p/w1280/Dune-large.jpg', 'https://image.tmdb.org/t/p/w500/Frieren.jpg']);
    assert.deepEqual(wrappedFilmPreload(data, true), ['https://image.tmdb.org/t/p/w500/Dune.jpg', 'https://image.tmdb.org/t/p/w500/Frieren.jpg']);
    assert.deepEqual(wrappedFilmPreload({ story: null }, false), []);
});

test('noms : la largeur se compte sur les chasses de la police, pas sur le nombre de lettres', () => {
    // Largeurs mesurées dans le navigateur, en corps, sans approche (banc, Archivo Black chargée).
    for (const [name, measured] of [['Romance', 5.087], ['Décembre', 5.573], ['Septembre', 5.961], ['Science-fiction', 8.168]] as const) {
        const width = wrappedFilmWidth(name, 0);
        assert.ok(Math.abs(width - measured) < measured * 0.01, `${name} : ${width} au lieu de ${measured}`);
    }
    // Un « m » chasse comme trois « i » : sept lettres ne font pas toujours la même largeur.
    assert.ok(Math.abs(wrappedFilmWidth('m', 0) - wrappedFilmWidth('iii', 0)) < 0.01);
    assert.ok(wrappedFilmWidth('Romance', 0) > wrappedFilmWidth('Mystère', 0) + 0.3);
    // Les accents ne changent pas la chasse ; l'approche des noms les resserre un peu.
    assert.equal(wrappedFilmWidth('Comédie', 0), wrappedFilmWidth('Comedie', 0));
    assert.ok(wrappedFilmWidth('Drame') < wrappedFilmWidth('Drame', 0));
    assert.equal(wrappedFilmWidth('', 0), 0);
    assert.equal(wrappedFilmWidth('映画', 0), 2);
});

test('noms : un long nom se réduit pour tenir, jamais sous la moitié', () => {
    assert.equal(wrappedFilmFit('Drame', 96, 840), 96);
    assert.equal(wrappedFilmFit('  Drame  ', 96, 840), 96);
    // Il s'en faut de peu : le nom reste sur une ligne, un peu plus petit, au demi-pixel.
    const long = wrappedFilmFit('Science-fiction', 110, 840);
    assert.ok(long < 110 && long > 110 * 0.72, `${long}`);
    assert.ok(wrappedFilmWidth('Science-fiction') * long <= 840);
    assert.equal(long * 2, Math.floor(long * 2));
    // Trop long pour une ligne : deux lignes, coupées au mieux (« Science-fiction » / « et fantastique »).
    assert.equal(wrappedFilmFit('Science-fiction et fantastique', 110, 840), long);
    // À l'étroit, à côté d'une affiche : coupé après le trait d'union, chaque morceau tient au plein corps.
    assert.equal(wrappedFilmFit('Science-fiction', 96, 455), 96);
    assert.ok(wrappedFilmWidth('Science-') * 96 <= 455);
    // Vu au banc : « Romance » a un « m », compté comme sept lettres moyennes il débordait et se coupait en « Romanc / e ».
    const romance = wrappedFilmFit('Romance', 97.8, 450);
    assert.ok(romance < 97.8 && romance > 97.8 * 0.72 && wrappedFilmWidth('Romance') * romance <= 450, `${romance}`);
    // Un seul mot trop long : réduit jusqu'à la moitié, pas plus.
    assert.equal(wrappedFilmFit('Documentaire', 96, 420), 55);
    assert.equal(wrappedFilmFit('Documentaire', 96, 200), 48);
    assert.equal(wrappedFilmFit('', 96, 840), 96);
    assert.equal(wrappedFilmFit('Drame', 96, 0), 96);
});

test('noms : aucun genre ni aucun mois ne se coupe en plein mot, à côté d’une affiche comme sur un téléphone', () => {
    const names = ['Action', 'Aventure', 'Animation', 'Comédie', 'Crime', 'Documentaire', 'Drame', 'Familial', 'Fantastique', 'Histoire', 'Horreur', 'Musique', 'Mystère', 'Romance',
        'Science-Fiction', 'Téléfilm', 'Thriller', 'Guerre', 'Western', 'Action & Adventure', 'Science-Fiction & Fantastique', 'War & Politics', 'Kids', 'Reality', 'Soap', 'Talk',
        'Film', 'Série', 'Anime', 'Science-fiction et fantastique', 'Action et aventure', 'Guerre et politique',
        'Janvier', 'Février', 'Septembre', 'Novembre', 'Décembre', 'September', 'November', 'December'];
    // Vue en largeur (nom sur toute la vue, puis à côté d'une affiche), vue en hauteur d'un téléphone : corps de base et place.
    for (const [base, room] of [[97.8, 841], [97.8, 450], [33, 215], [38, 215]] as const) {
        for (const name of names) {
            const size = wrappedFilmFit(name, base, room);
            assert.ok(size >= base / 2 && size <= base, `${name} : ${size}`);
            // Chaque morceau insécable (entre deux espaces, ou jusqu'au trait d'union) tient dans la largeur.
            for (const piece of name.split(/ |(?<=-)/)) assert.ok(wrappedFilmWidth(piece) * size <= room, `« ${piece} » de « ${name} » à ${size} px dans ${room} px`);
        }
    }
});

test('mise en place : sur un grand écran, la vue fait plus de la moitié de la hauteur et la bande tient dans sa zone', () => {
    const layout = wrappedFilmLayout(DESKTOP, false);
    assert.equal(layout.portrait, false);
    // Vue au format 3:2, de 55 à 60 % de la hauteur d'un écran de 1166.
    assert.ok(layout.frameHeight / 1166 >= 0.55 && layout.frameHeight / 1166 <= 0.6, `${layout.frameHeight}`);
    assert.ok(Math.abs(layout.frameWidth / layout.frameHeight - 1.5) < 0.02);
    // La pellicule entière, et ce que son roulis fait monter d'un coin, tiennent dans la zone.
    const lean = Math.sin(Math.abs(WRAPPED_FILM_ROLL) * Math.PI / 180);
    for (const [stage, portrait] of [[DESKTOP, false], [LAPTOP, false], [PHONE, true], [{ width: 1024, height: 700 }, true], [{ width: 3440, height: 1000 }, false]] as const) {
        const item = wrappedFilmLayout(stage, portrait);
        assert.ok(item.height + item.pitch * lean <= stage.height + 1.5, `${stage.width} × ${stage.height} : ${item.height + item.pitch * lean}`);
        assert.equal(item.height, item.frameHeight + 2 * item.band);
        // Les voisines se voient : la vue ne prend jamais toute la largeur.
        assert.ok(item.frameWidth <= stage.width * (portrait ? 0.72 : 0.62), `${stage.width} : ${item.frameWidth}`);
    }
});

test('mise en place : les perforations tombent juste d’une vue à l’autre', () => {
    for (const [stage, portrait] of [[DESKTOP, false], [LAPTOP, false], [PHONE, true], [{ width: 771, height: 333 }, false], [{ width: 320, height: 280 }, true]] as const) {
        const layout = wrappedFilmLayout(stage, portrait);
        assert.ok(Number.isInteger(layout.step) && Number.isInteger(layout.pitch) && Number.isInteger(layout.gap));
        assert.equal(layout.pitch, layout.step * layout.perforations);
        assert.equal(layout.frameWidth + layout.gap, layout.pitch);
        assert.ok(layout.perforations >= 4);
        // Une perforation à peu près aussi large que la bande est haute, comme sur du 35 mm.
        assert.ok(layout.step / layout.band > 0.75 && layout.step / layout.band < 1.35, `${layout.step} / ${layout.band}`);
        assert.ok(layout.perspective > layout.pitch * 2);
    }
});

test('mise en place : en écran haut les vues passent en hauteur, une zone minuscule garde une vue lisible', () => {
    const phone = wrappedFilmLayout(PHONE, true);
    assert.equal(phone.portrait, true);
    assert.ok(Math.abs(phone.frameWidth / phone.frameHeight - 0.75) < 0.03);
    assert.ok(phone.frameWidth <= 390 * 0.72);
    const tiny = wrappedFilmLayout({ width: 200, height: 60 }, false);
    assert.equal(tiny.frameHeight, 96);
    const none = wrappedFilmLayout({ width: Number.NaN, height: -4 }, false);
    assert.equal(none.frameHeight, 96);
    assert.ok(none.pitch > 0);
});

test('courbe : à plat devant la fenêtre, tournée des deux côtés, sans jamais dépasser son angle', () => {
    assert.equal(wrappedFilmBend(0), 0);
    assert.equal(wrappedFilmBend(WRAPPED_FILM_BEND.flat), 0);
    assert.equal(wrappedFilmBend(-0.2), 0);
    assert.equal(wrappedFilmBend(WRAPPED_FILM_BEND.full), WRAPPED_FILM_BEND.angle);
    assert.equal(wrappedFilmBend(7), WRAPPED_FILM_BEND.angle);
    assert.equal(wrappedFilmBend(-7), -WRAPPED_FILM_BEND.angle);
    assert.ok(wrappedFilmBend(1) > 0 && wrappedFilmBend(1) < WRAPPED_FILM_BEND.angle);
    assert.equal(wrappedFilmBend(-1), -wrappedFilmBend(1));
});

test('lumière : la vue du centre est éclairée, ses voisines dans l’ombre, et la lampe baisse entre deux vues', () => {
    assert.equal(wrappedFilmShade(0), 0);
    assert.ok(wrappedFilmShade(1) > 0.6 && wrappedFilmShade(1) < 0.74);
    assert.equal(wrappedFilmShade(2), 0.74);
    assert.equal(wrappedFilmShade(-1), wrappedFilmShade(1));
    assert.ok(wrappedFilmShade(0.5) < wrappedFilmShade(1));
    assert.equal(wrappedFilmSeat(3), 1);
    assert.equal(wrappedFilmSeat(3.5), 0);
    assert.equal(wrappedFilmSeat(-1.5), 0);
    assert.ok(wrappedFilmSeat(3.1) > wrappedFilmSeat(3.3));
});

test('chaîne : la vue calée est centrée et de face, ses voisines y sont accrochées bord à bord', () => {
    const pitch = 1000;
    const poses = wrappedFilmChain(2, 0, 5, pitch);
    assert.equal(poses.length, 6);
    // La vue 2 : centrée sur la fenêtre, à plat.
    assert.deepEqual([poses[2].x, poses[2].z, poses[2].angle, poses[2].shade], [-500, 0, 0, 0]);
    // Chaque panneau commence où finit le précédent.
    for (let index = 1; index < poses.length; index += 1) {
        const before = poses[index - 1], radians = before.angle * Math.PI / 180;
        assert.ok(Math.abs(before.x + pitch * Math.cos(radians) - poses[index].x) < 1e-6, `x de la vue ${index}`);
        assert.ok(Math.abs(before.z - pitch * Math.sin(radians) - poses[index].z) < 1e-6, `z de la vue ${index}`);
    }
    // À droite la bande part vers le fond ; à gauche aussi, en miroir.
    assert.ok(poses[3].angle > 0 && poses[4].z < 0 && poses[5].z < poses[4].z);
    assert.ok(poses[1].angle < 0 && poses[0].z < 0);
    const right = poses[3], left = poses[1];
    const leftEnd = { x: left.x + pitch * Math.cos(left.angle * Math.PI / 180), z: left.z - pitch * Math.sin(left.angle * Math.PI / 180) };
    assert.ok(Math.abs(leftEnd.x - poses[2].x) < 1e-6 && Math.abs(leftEnd.z) < 1e-6);
    assert.ok(Math.abs(right.angle + left.angle) < 1e-9);
    assert.ok(poses[0].shade > poses[1].shade && poses[5].shade === 0.74);
});

test('chaîne : pendant un déplacement, le point de la bande devant la fenêtre reste au centre', () => {
    const pitch = 800;
    for (const position of [-1.35, -0.5, 0, 0.3, 0.5, 0.75, 2.49, 2.51, 4, 4.4]) {
        const first = -2, poses = wrappedFilmChain(position, first, 6, pitch);
        const anchor = Math.min(6, Math.max(first, Math.round(position)));
        const pose = poses[anchor - first], radians = pose.angle * Math.PI / 180;
        const along = (position - (anchor - 0.5)) * pitch;
        assert.ok(Math.abs(pose.x + along * Math.cos(radians)) < 1e-6, `x à ${position}`);
        assert.ok(Math.abs(pose.z - along * Math.sin(radians)) < 1e-6, `z à ${position}`);
        // La vue devant la fenêtre est de face, ou presque : jamais plus de quelques degrés.
        assert.ok(Math.abs(pose.angle) < 9, `${pose.angle}° à ${position}`);
    }
    // Aucun saut quand la vue d'ancrage change, à mi-chemin entre deux vues.
    const before = wrappedFilmChain(2.4999, 0, 5, pitch).map(pose => ({ ...pose })), after = wrappedFilmChain(2.5001, 0, 5, pitch);
    for (let index = 0; index < before.length; index += 1) {
        assert.ok(Math.abs(before[index].x - after[index].x) < 1 && Math.abs(before[index].z - after[index].z) < 1, `vue ${index}`);
    }
});

test('chaîne : seules les vues qui touchent l’écran sont peintes, et le tableau est réutilisé', () => {
    const layout = wrappedFilmLayout(DESKTOP, false);
    const view = { half: DESKTOP.width / 2, perspective: layout.perspective };
    const poses = wrappedFilmChain(5, -2, 13, layout.pitch, view);
    const shown = poses.map((pose, index) => pose.shown ? index - 2 : null).filter(index => index !== null);
    assert.ok(shown.includes(4) && shown.includes(5) && shown.includes(6));
    assert.ok(shown.length >= 3 && shown.length <= 7, shown.join());
    assert.ok(!poses[0].shown && !poses[poses.length - 1].shown);
    // Les vues peintes se suivent : pas de trou au milieu de la bande.
    assert.deepEqual(shown, Array.from({ length: shown.length }, (_, index) => (shown[0] as number) + index));
    const again = wrappedFilmChain(6, -2, 13, layout.pitch, view, poses);
    assert.equal(again, poses);
    assert.equal(wrappedFilmChain(0, 0, 2, 500, undefined, poses).length, 3);
    assert.deepEqual(wrappedFilmChain(0, 3, 2, 500), []);
});

test('amorces : la bande sort de l’écran des deux côtés, même tirée au-delà d’un bout', () => {
    for (const stage of [DESKTOP, LAPTOP, { width: 3440, height: 1000 }, { width: 5120, height: 1000 }]) {
        const layout = wrappedFilmLayout(stage, false);
        const leaders = wrappedFilmLeaders(stage.width, layout.pitch, layout.perspective);
        assert.ok(leaders >= 2 && leaders <= 8, `${stage.width} : ${leaders}`);
        // Tirée d'une demi-vue avant la première : le bord gauche de la première amorce est hors de l'écran.
        const pose = wrappedFilmChain(-0.5, -leaders, 3, layout.pitch)[0];
        const seen = -pose.x * layout.perspective / (layout.perspective - pose.z);
        if (leaders < 8) assert.ok(seen >= stage.width / 2, `${stage.width} : ${seen}`);
    }
    const phone = wrappedFilmLayout(PHONE, true);
    assert.equal(wrappedFilmLeaders(PHONE.width, phone.pitch, phone.perspective), 2);
    assert.ok(wrappedFilmLeaders(5120, 1032, 2477) > wrappedFilmLeaders(2000, 1032, 2477));
});

test('courbes du socle : celle d’arrivée part vite, celle de déplacement démarre et finit en douceur', () => {
    const arrive = wrappedFilmEase(0.23, 1, 0.32, 1), move = wrappedFilmEase(0.77, 0, 0.175, 1), linear = wrappedFilmEase(0.25, 0.25, 0.75, 0.75);
    for (const ease of [arrive, move, linear]) {
        assert.equal(ease(0), 0);
        assert.equal(ease(1), 1);
        assert.equal(ease(-1), 0);
        assert.equal(ease(2), 1);
        let last = 0;
        for (let time = 0; time <= 1.0001; time += 0.02) {
            const value = ease(time);
            assert.ok(value >= last - 1e-6 && value >= 0 && value <= 1 + 1e-9);
            last = value;
        }
    }
    for (const time of [0.1, 0.37, 0.5, 0.9]) assert.ok(Math.abs(linear(time) - time) < 1e-3);
    // cubic-bezier(.23, 1, .32, 1) : les trois quarts du chemin au quart du temps.
    assert.ok(arrive(0.25) > 0.74 && arrive(0.25) < 0.81, `${arrive(0.25)}`);
    assert.ok(arrive(0.5) > 0.93);
    // cubic-bezier(.77, 0, .175, 1) : presque rien au quart, presque tout aux trois quarts.
    assert.ok(move(0.25) < 0.08 && move(0.75) > 0.92);
    assert.ok(Math.abs(move(0.5) - 0.5) < 0.12);
});

test('lecture automatique : toutes les vues passent avant la fin de la page, quel que soit leur nombre', () => {
    for (let count = 1; count <= 12; count += 1) {
        const cues = wrappedFilmCues(count, { start: 0.3 });
        assert.equal(cues.length, count, `${count} vues`);
        assert.deepEqual([cues[0].kind, cues[0].from, cues[0].to], ['enter', WRAPPED_FILM_ENTRY.from, 0]);
        // Une vue après l'autre, dans l'ordre, sans en sauter.
        for (let index = 1; index < cues.length; index += 1) {
            assert.deepEqual([cues[index].kind, cues[index].from, cues[index].to], ['step', index - 1, index]);
            assert.ok(cues[index].at >= cues[index - 1].at + cues[index - 1].duration - 1e-9, `${count} vues : le pas ${index} part avant la fin du précédent`);
        }
        const last = cues[cues.length - 1];
        assert.ok(last.at + last.duration <= WRAPPED_FILM_PAGE - WRAPPED_FILM_HOLD + 1e-9, `${count} vues : la dernière arrive à ${last.at + last.duration}`);
        // Chaque vue reste devant la fenêtre : assez pour être lue, et autant que ses voisines.
        const stops = holds(cues);
        assert.ok(stops.every(stop => stop >= 0.3), `${count} vues : ${stops.map(stop => stop.toFixed(2))}`);
        const between = stops.slice(0, -1);
        if (between.length > 1) assert.ok(Math.max(...between) - Math.min(...between) < 1e-9);
        const end = wrappedFilmAuto(WRAPPED_FILM_PAGE, cues);
        assert.deepEqual(end, { position: count - 1, done: true });
    }
});

test('lecture automatique : peu de vues se partagent la page à parts égales, beaucoup gardent la dernière assez longtemps', () => {
    // Trois époques : chacune reste à peu près le même temps, la dernière comprise.
    const three = holds(wrappedFilmCues(3, { start: 0.3 }));
    assert.ok(Math.max(...three) - Math.min(...three) < 0.4, three.map(stop => stop.toFixed(2)).join());
    assert.ok(three.every(stop => stop > 2.2));
    const two = holds(wrappedFilmCues(2, { start: 0.3 }));
    assert.ok(Math.abs(two[0] - two[1]) < 0.4 && two[0] > 3.5, two.join());
    // Douze vues : le dernier arrêt est le plus long, au moins le temps de lire.
    const twelve = holds(wrappedFilmCues(12, { start: 0.3 }));
    assert.ok(twelve[11] >= WRAPPED_FILM_HOLD - 1e-9);
    assert.ok(twelve[0] >= 0.3 && twelve[0] < twelve[11]);
    // Une seule vue : elle arrive et reste.
    assert.deepEqual(wrappedFilmCues(1, { start: 0.3 }).map(cue => cue.kind), ['enter']);
    assert.deepEqual(wrappedFilmCues(0, { start: 0.3 }).map(cue => cue.kind), ['enter']);
});

test('lecture automatique : les douze mois défilent, puis la bande revient se poser sur le mois record', () => {
    for (const record of [0, 5, 10]) {
        const cues = wrappedFilmCues(12, { start: 0.3, finish: record });
        assert.equal(cues.length, 13);
        const rewind = cues[12];
        assert.deepEqual([rewind.kind, rewind.from, rewind.to], ['rewind', 11, record]);
        // Un court arrêt sur décembre avant de revenir, puis le temps de regarder le record.
        assert.ok(rewind.at - (cues[11].at + cues[11].duration) >= 0.4);
        assert.ok(rewind.duration >= 0.5 && rewind.duration <= 1);
        assert.ok(WRAPPED_FILM_PAGE - (rewind.at + rewind.duration) >= WRAPPED_FILM_HOLD - 1e-9, `record ${record}`);
        assert.deepEqual(wrappedFilmAuto(WRAPPED_FILM_PAGE, cues), { position: record, done: true });
        // Toutes les vues ont bien été calées devant la fenêtre avant le retour.
        for (let view = 0; view < 12; view += 1) {
            const cue = cues[view];
            assert.equal(wrappedFilmAuto(cue.at + cue.duration + 0.01, cues).position, view);
        }
    }
    // Plus le record est loin, plus le retour prend de temps, sans traîner.
    assert.ok(wrappedFilmCues(12, { start: 0.3, finish: 0 })[12].duration > wrappedFilmCues(12, { start: 0.3, finish: 9 })[12].duration);
    // Record en décembre, ou valeur impossible : pas de retour.
    for (const finish of [11, 12, -1, 2.5, null, undefined]) assert.equal(wrappedFilmCues(12, { start: 0.3, finish }).length, 12, `${finish}`);
});

test('lecture automatique : sur la musique, chaque vue se pose sur un temps et la page finit quand même', () => {
    const start = 0.37, landing = start + WRAPPED_FILM_ENTRY.duration;
    /** Les vues se posent-elles toutes sur un multiple de `unit` après la première ? */
    const onGrid = (cues: WrappedFilmCue[], unit: number) => cues.filter(cue => cue.kind === 'step').every(cue => {
        const units = (cue.at + cue.duration - landing) / unit;
        return Math.abs(units - Math.round(units)) < 1e-6;
    });
    const slotOf = (cues: WrappedFilmCue[]) => cues[2].at - cues[1].at;
    for (const bpm of [60, 72, 84, 96, 114, 128, 140, 174]) {
        const beat = 60 / bpm;
        for (const [count, finish] of [[2, null], [3, null], [5, null], [12, null], [12, 4], [12, 0]] as const) {
            const cues = wrappedFilmCues(count, { start, beat, finish });
            const silent = wrappedFilmCues(count, { start, finish });
            assert.equal(cues.length, silent.length);
            // Sur un temps ou un contretemps quand cela tient dans la page ; sinon la cadence du silence.
            assert.ok(onGrid(cues, beat / 2) || JSON.stringify(cues) === JSON.stringify(silent), `${bpm} BPM, ${count} vues`);
            const last = cues[cues.length - 1];
            // Même retardée pour tomber sur un temps, la vue de la fin reste plus d'une seconde.
            assert.ok(WRAPPED_FILM_PAGE - (last.at + last.duration) >= 1, `${bpm} BPM, ${count} vues : ${WRAPPED_FILM_PAGE - (last.at + last.duration)}`);
            // La musique ne presse jamais la bande : au plus un quart plus vite que sans elle, et chaque vue marque l'arrêt.
            if (count > 2) assert.ok(slotOf(cues) >= slotOf(silent) * 0.72 - 1e-9, `${bpm} BPM, ${count} vues : ${slotOf(cues)} contre ${slotOf(silent)}`);
            assert.ok(holds(cues).every(stop => stop >= 0.15), `${bpm} BPM, ${count} vues : ${holds(cues).map(stop => stop.toFixed(2))}`);
            assert.equal(wrappedFilmAuto(WRAPPED_FILM_PAGE, cues).done, true);
        }
    }
    // Peu de vues : toujours sur les temps eux-mêmes.
    for (const bpm of [72, 96, 114, 128, 140]) assert.ok(onGrid(wrappedFilmCues(3, { start, beat: 60 / bpm }), 60 / bpm), `${bpm} BPM, trois vues`);
    // Douze vues aux tempos courants : sur la grille des demi-temps, avec ou sans retour au record.
    for (const bpm of [96, 114, 128, 140]) {
        const beat = 60 / bpm;
        for (const finish of [null, 4]) {
            const cues = wrappedFilmCues(12, { start, beat, finish });
            assert.ok(onGrid(cues, beat / 2), `${bpm} BPM, douze vues`);
            assert.notDeepEqual(cues, wrappedFilmCues(12, { start, finish }));
        }
    }
    // Sans temps exploitable (pas de musique, tempo absurde), la cadence est celle du silence.
    const plain = wrappedFilmCues(12, { start: 0.3 });
    assert.deepEqual(wrappedFilmCues(12, { start: 0.3, beat: 0 }), plain);
    assert.deepEqual(wrappedFilmCues(12, { start: 0.3, beat: 0.1 }), plain);
    assert.deepEqual(wrappedFilmCues(12, { start: 0.3, beat: Number.NaN }), plain);
});

test('lecture automatique : la bande arrive depuis son amorce, puis ne recule jamais avant le retour', () => {
    const cues = wrappedFilmCues(12, { start: 0.3, finish: 6 });
    assert.deepEqual(wrappedFilmAuto(0, cues), { position: WRAPPED_FILM_ENTRY.from, done: false });
    assert.deepEqual(wrappedFilmAuto(0.3, cues), { position: WRAPPED_FILM_ENTRY.from, done: false });
    // L'arrivée part vite et se pose en douceur : aux trois quarts du chemin après un quart du temps.
    const quarter = wrappedFilmAuto(0.3 + WRAPPED_FILM_ENTRY.duration / 4, cues).position;
    assert.ok(quarter > WRAPPED_FILM_ENTRY.from * 0.3 && quarter < 0, `${quarter}`);
    assert.equal(wrappedFilmAuto(0.3 + WRAPPED_FILM_ENTRY.duration + 0.01, cues).position, 0);
    const rewind = cues[cues.length - 1];
    let last = WRAPPED_FILM_ENTRY.from;
    for (let time = 0; time < rewind.at; time += 1 / 60) {
        const { position, done } = wrappedFilmAuto(time, cues);
        assert.ok(position >= last - 1e-9 && position <= 11 + 1e-9 && !done);
        last = position;
    }
    assert.equal(last, 11);
    for (let time = rewind.at; time < rewind.at + rewind.duration; time += 1 / 60) {
        const { position } = wrappedFilmAuto(time, cues);
        assert.ok(position <= last + 1e-9 && position >= 6 - 1e-9);
        last = position;
    }
    assert.deepEqual(wrappedFilmAuto(99, cues), { position: 6, done: true });
    assert.deepEqual(wrappedFilmAuto(5, []), { position: 0, done: true });
});

test('ressort : la bande se cale net sur la vue visée, sans rebond visible', () => {
    for (const [from, target, velocity] of [[0, 1, 0], [3.4, 3, 0], [2, 5, 6], [1.2, 1, -3]] as const) {
        let motion = { position: from as number, velocity: velocity as number }, time = 0, settled = false, beyond = 0;
        while (!settled && time < 3) {
            const next = wrappedFilmSpring(motion, target, 1 / 60);
            motion = next;
            settled = next.settled;
            time += 1 / 60;
            beyond = Math.max(beyond, Math.sign(target - from) * (motion.position - target));
        }
        assert.ok(settled, `${from} → ${target}`);
        assert.equal(motion.position, target);
        assert.equal(motion.velocity, 0);
        assert.ok(time < 1.2, `${from} → ${target} : ${time} s`);
        // Un dépassement de quelques centièmes de vue au plus, sauf lancée à pleine vitesse.
        assert.ok(beyond < (velocity ? 0.2 : 0.02), `${from} → ${target} : dépasse de ${beyond}`);
    }
    // Une image en retard (onglet ralenti) ne fait pas diverger le ressort.
    const late = wrappedFilmSpring({ position: 0, velocity: 0 }, 1, 0.25);
    assert.ok(late.position > 0.5 && late.position < 1.1);
    assert.deepEqual(wrappedFilmSpring({ position: 2, velocity: 0 }, 2, 0), { position: 2, velocity: 0, settled: true });
});

test('glisser : libre entre la première et la dernière vue, retenu au-delà, et repris sans saut', () => {
    assert.equal(wrappedFilmDrag(0, 12), 0);
    assert.equal(wrappedFilmDrag(4.3, 12), 4.3);
    assert.equal(wrappedFilmDrag(11, 12), 11);
    // Au-delà d'un bout : de plus en plus dur, jamais plus de 0,45 vue.
    const little = wrappedFilmDrag(-0.5, 12), far = wrappedFilmDrag(-5, 12);
    assert.ok(little < 0 && little > -0.5);
    assert.ok(far < little && far > -0.45);
    assert.ok(wrappedFilmDrag(11.5, 12) > 11 && wrappedFilmDrag(11.5, 12) < 11.5);
    assert.ok(Math.abs(wrappedFilmDrag(11.5, 12) - 11 + little) < 1e-12);
    assert.ok(wrappedFilmDrag(40, 12) < 11.45);
    // La prise est l'inverse du glisser : reprendre une bande déjà tirée ne la fait pas sauter.
    for (const raw of [-1.2, -0.3, 0, 2.7, 11, 11.4, 12.5]) assert.ok(Math.abs(wrappedFilmGrab(wrappedFilmDrag(raw, 12), 12) - raw) < 1e-9, `${raw}`);
    assert.ok(Number.isFinite(wrappedFilmGrab(-0.45, 12)) && Number.isFinite(wrappedFilmGrab(-3, 12)));
    // Une seule vue : tout geste est élastique.
    assert.ok(wrappedFilmDrag(0.6, 1) > 0 && wrappedFilmDrag(0.6, 1) < 0.45);
});

test('lâcher : la bande s’arrête sur une vue, la voisine suffit d’un geste net', () => {
    // À peine bougée, sans élan : elle revient.
    assert.equal(wrappedFilmThrow(3.1, 0, 12, 3), 3);
    assert.equal(wrappedFilmThrow(2.9, 0, 12, 3), 3);
    // Un bon cinquième de vue suffit, dans les deux sens.
    assert.equal(wrappedFilmThrow(3.2, 0, 12, 3), 4);
    assert.equal(wrappedFilmThrow(2.8, 0, 12, 3), 2);
    // Un geste court mais vif aussi.
    assert.equal(wrappedFilmThrow(3.05, 0.6, 12, 3), 4);
    assert.equal(wrappedFilmThrow(2.97, -0.6, 12, 3), 2);
    assert.equal(wrappedFilmThrow(3.05, 0.2, 12, 3), 3);
    // Lancée : elle file sur son élan, quatre vues au plus.
    assert.equal(wrappedFilmThrow(3.4, 6, 12, 3), 5);
    assert.equal(wrappedFilmThrow(3.4, 40, 12, 3), 7);
    assert.equal(wrappedFilmThrow(3.4, -40, 12, 3), 0);
    // Jamais au-delà des bouts, même tirée dans l'élastique.
    assert.equal(wrappedFilmThrow(-0.3, -5, 12, 0), 0);
    assert.equal(wrappedFilmThrow(11.3, 5, 12, 11), 11);
    assert.equal(wrappedFilmThrow(0.4, 3, 1, 0), 0);
    // Le seuil du geste vif suit la taille des vues (px/s rapportés au pas).
    assert.equal(wrappedFilmThrow(3.05, 0.6, 12, 3, 1.4), 3);
});

test('clavier : les flèches passent d’une vue à l’autre, puis à la page voisine au bout de la bande', () => {
    assert.deepEqual(wrappedFilmKey('ArrowRight', 0, 3), { target: 1 });
    assert.deepEqual(wrappedFilmKey('ArrowRight', 2, 3), { leave: 1 });
    assert.deepEqual(wrappedFilmKey('ArrowLeft', 2, 3), { target: 1 });
    assert.deepEqual(wrappedFilmKey('ArrowLeft', 0, 3), { leave: -1 });
    assert.deepEqual(wrappedFilmKey('Home', 7, 12), { target: 0 });
    assert.deepEqual(wrappedFilmKey('End', 7, 12), { target: 11 });
    assert.deepEqual(wrappedFilmKey('ArrowRight', 0, 1), { leave: 1 });
    // Le reste (Espace, Entrée, haut et bas) est laissé au récit et au navigateur.
    for (const key of [' ', 'Enter', 'ArrowUp', 'ArrowDown', 'Tab', 'a']) assert.equal(wrappedFilmKey(key, 1, 3), null, key);
});

test('molette : un cran de souris avance d’une vue, le pavé tactile fait suivre la bande à l’horizontale seulement', () => {
    // Souris : crans de 120, ou défilement compté en lignes.
    assert.deepEqual(wrappedFilmWheel({ deltaX: 0, deltaY: 100, deltaMode: 0, wheelDelta: -120 }), { step: 1 });
    assert.deepEqual(wrappedFilmWheel({ deltaX: 0, deltaY: -100, deltaMode: 0, wheelDelta: 120 }), { step: -1 });
    assert.deepEqual(wrappedFilmWheel({ deltaX: 0, deltaY: 3, deltaMode: 1 }), { step: 1 });
    assert.deepEqual(wrappedFilmWheel({ deltaX: -3, deltaY: 0, deltaMode: 1 }), { step: -1 });
    // Pavé tactile : pixels quelconques. À l'horizontale la bande suit ; à la verticale, ce n'est pas pour elle.
    assert.deepEqual(wrappedFilmWheel({ deltaX: 14, deltaY: 2, deltaMode: 0, wheelDelta: -42 }), { pan: 14 });
    assert.deepEqual(wrappedFilmWheel({ deltaX: -9.5, deltaY: 1, deltaMode: 0 }), { pan: -9.5 });
    assert.equal(wrappedFilmWheel({ deltaX: 2, deltaY: 14, deltaMode: 0, wheelDelta: -42 }), null);
    assert.equal(wrappedFilmWheel({ deltaX: 0, deltaY: 0, deltaMode: 0 }), null);
});

test('vraie démo : trois époques avec leur image, douze mois, décembre en record', () => {
    const demo = createWrappedTestData(2026, 'fr', i18n.t);
    const eras = wrappedFilmEras(demo);
    assert.equal(eras.length, 3);
    assert.deepEqual(eras.map(item => item.fromMonth), [1, 5, 9]);
    for (const item of eras) assert.ok(item.title && wrappedFilmShots(item.title, false).length >= 1, item.label);
    assert.equal(wrappedFilmPreload(demo, false).length, 3);
    const months = wrappedFilmMonths(demo);
    assert.deepEqual(months.map(month => month.minutes), DEMO);
    assert.deepEqual(months.filter(month => month.record).map(month => month.month), [12]);
});

test('récit : les deux pages sont plein cadre et passent par la bande de pellicule', () => {
    assert.ok(WRAPPED_STAGE_SCENES.has('eras'));
    assert.ok(WRAPPED_STAGE_SCENES.has('timeline'));
    const scenes = read('../src/components/wrapped/WrappedScenes.tsx');
    assert.match(scenes, /if \(scene === 'eras'\) return <WrappedFilmStrip data=\{data\} mode="eras" onExplore=\{onExplore\} onNext=\{onNext\} onPrevious=\{onPrevious\} \/>;/);
    assert.match(scenes, /if \(scene === 'timeline'\) return <WrappedFilmStrip data=\{data\} mode="months" onExplore=\{onExplore\} onNext=\{onNext\} onPrevious=\{onPrevious\} \/>;/);
    // Les anciennes pages restent pour la page « détails », mais la bande ne s'en sert plus.
    const component = read('../src/components/wrapped/WrappedFilmStrip.tsx');
    for (const old of ['WrappedEras', 'WrappedTimeline', 'WrappedLegacyScenes']) assert.ok(!component.includes(old), old);
    assert.match(component, /import '\.\/wrappedFilmStrip\.css';/);
});

test('page : chaque texte lu existe en français et en anglais, chaque classe et chaque variable a son pendant', () => {
    const component = read('../src/components/wrapped/WrappedFilmStrip.tsx');
    const css = read('../src/components/wrapped/wrappedFilmStrip.css');
    const locales = [JSON.parse(read('../src/i18n/locales/fr.json')), JSON.parse(read('../src/i18n/locales/en.json'))];
    const [fr, en] = locales.map(locale => locale.wrappedFilmStrip);
    assert.deepEqual(Object.keys(en).sort(), Object.keys(fr).sort());
    const keys = [...component.matchAll(/'wrappedFilmStrip\.(\w+)'/g)].map(match => match[1]);
    assert.ok(keys.length >= 30, keys.join());
    for (const key of keys) assert.ok(key in fr || `${key}_one` in fr, key);
    // Rien d'écrit pour rien : chaque texte du fichier de langue est lu par la page.
    for (const key of Object.keys(fr)) assert.ok(keys.includes(key.replace(/_(one|other)$/, '')), key);
    // Les textes repris d'autres pages existent aussi dans les deux langues.
    for (const [, key] of component.matchAll(/'wrappedCinema\.(\w+)'/g)) assert.ok(locales.every(locale => key in locale.wrappedCinema), key);
    for (const [, key] of component.matchAll(/'wrappedStory\.scenes\.(\w+)'/g)) assert.ok(locales.every(locale => key in locale.wrappedStory.scenes), key);
    // Les classes posées par le composant ont leur style, et le CSS n'en garde pas de mortes.
    const used = new Set([...component.matchAll(/wrapped-film(?:-[a-z]+)*/g)].map(match => match[0]));
    const styled = new Set([...css.matchAll(/\.(wrapped-film(?:-[a-z]+)*)/g)].map(match => match[1]));
    assert.deepEqual([...used].sort(), [...styled].sort());
    // Chaque variable lue par le CSS est posée par le composant ou par le CSS lui-même.
    const set = new Set([...component.matchAll(/'(--film-[a-z-]+)'/g), ...css.matchAll(/(--film-[a-z-]+):/g)].map(match => match[1]));
    for (const [, name] of css.matchAll(/var\((--film-[a-z-]+)[,)]/g)) assert.ok(set.has(name), name);
    for (const [, name] of component.matchAll(/'(--film-[a-z-]+)'/g)) assert.ok(css.includes(`var(${name}`), name);
});

test('lecteurs d’écran : la bande est une liste, et chaque vue garde sa phrase même sortie de l’écran', () => {
    const component = read('../src/components/wrapped/WrappedFilmStrip.tsx');
    // Un vrai titre, une liste, une annonce ; la zone qu'on saisit est nommée et atteignable au clavier.
    assert.match(component, /<h2 className="wrapped-page-title/);
    assert.match(component, /<ol ref=\{stripRef\} className="wrapped-film-strip" role="list">/);
    assert.match(component, /<p className="sr-only" role="status">/);
    assert.match(component, /className="wrapped-film-stage" role="group" aria-label=\{stageLabel\} tabIndex=\{0\} data-wrapped-interactive/);
    // Le dessin de chaque vue est muet, sa phrase est lue à sa place ; les amorces ne disent rien.
    assert.equal([...component.matchAll(/<div className="wrapped-film-body" aria-hidden="true">/g)].length, 2);
    assert.equal([...component.matchAll(/<p className="sr-only">\{spoken\}<\/p>/g)].length, 2);
    assert.match(component, /<li className="wrapped-film-cell" aria-hidden="true">/);
    // Hors de l'écran, c'est le dessin qu'on cesse de peindre, jamais l'élément de liste : son texte disparaîtrait avec lui.
    assert.match(component, /body\.style\.visibility = /);
    assert.ok(!/node\.style\.visibility/.test(component));
    // Le décor ne se lit pas.
    for (const name of ['backdrop', 'lamp', 'bloom', 'vignette', 'gate', 'ruler', 'hint']) {
        assert.match(component, new RegExp(`className="[^"]*wrapped-film-${name}"[^>]*aria-hidden="true"`), name);
    }
});

test('textes : titres courts finis par un point, espaces insécables, pas de variable perdue d’une langue à l’autre', () => {
    const fr = JSON.parse(read('../src/i18n/locales/fr.json')).wrappedFilmStrip as Record<string, string>;
    const en = JSON.parse(read('../src/i18n/locales/en.json')).wrappedFilmStrip as Record<string, string>;
    for (const texts of [fr, en]) {
        for (const [key, text] of Object.entries(texts)) {
            if (/Title/.test(key)) assert.match(text, /^[^.]{3,24}\.$/u, key);
            assert.ok(text.trim() === text && text.length > 0, key);
            assert.ok(!/\p{Extended_Pictographic}/u.test(text), key);
        }
    }
    // Les douze titres en toutes lettres, tous différents.
    for (const texts of [fr, en]) assert.equal(new Set(Array.from({ length: 12 }, (_, index) => texts[`erasTitle${index + 1}`])).size, 12);
    // En français, jamais d'espace ordinaire avant « : ; ? ! % ».
    for (const [key, text] of Object.entries(fr)) assert.ok(!/ [:;?!%]/.test(text), key);
    assert.ok(fr.monthsRecord.includes(' :') && fr.status.includes(' :'));
    // L'annonce d'une vue ne porte qu'un deux-points : « Vue 2 sur 12 : Février, 0 min ».
    assert.ok(!fr.monthLine.includes(':') && !en.monthLine.includes(':') && !fr.eraLine.includes(':'));
    // L'indice visible ne promet pas les flèches : elles ne conduisent la bande qu'une fois celle-ci prise, et c'est son nom accessible qui le dit.
    for (const texts of [fr, en]) assert.ok(!/fl[eè]ches|arrow/i.test(texts.hintPointer + texts.hintTouch) && /fl[eè]ches|arrow/i.test(texts.keys));
    // Mêmes variables dans les deux langues.
    const slots = (text: string) => [...text.matchAll(/\{\{(\w+)\}\}/g)].map(match => match[1]).sort();
    for (const key of Object.keys(fr)) assert.deepEqual(slots(en[key]), slots(fr[key]), key);
});

test('feuille de style : couleurs de l’ambiance, mouvement en transform et opacity, rien d’interdit', () => {
    const css = read('../src/components/wrapped/wrappedFilmStrip.css');
    assert.ok(!/transition:\s*all/.test(css));
    assert.ok(!/ease-in\b/.test(css), 'jamais d’ease-in');
    assert.ok(!/scale\(0\)/.test(css));
    // Chaque sélecteur vit sous le récit et sous le préfixe de la page.
    for (const [, selector] of css.matchAll(/^\s*([^@/{}\n][^{}\n]*)\{/gm)) {
        if (/^(\d+%|from|to)[\s,\d%]*$/.test(selector.trim())) continue;
        for (const part of selector.split(/,\s*(?![^()]*\))/)) assert.match(part.trim(), /^\[data-wrapped-experience\] \.wrapped-(page\.wrapped-)?film/, part);
    }
    // Transitions et animations : seulement la transformation et l'opacité.
    for (const [, value] of css.matchAll(/transition:\s*([^;]+);/g)) assert.match(value, /^(transform|opacity|none)\b/, value);
    for (const [, body] of css.matchAll(/@keyframes\s+[\w-]+\s*\{((?:[^{}]*\{[^{}]*\})+)\s*\}/g)) {
        for (const [, name] of body.matchAll(/([a-z-]+)\s*:/g)) assert.ok(['transform', 'opacity'].includes(name), name);
    }
    for (const [, name] of css.matchAll(/@keyframes\s+([\w-]+)/g)) assert.match(name, /^wrapped-film-/);
    // Mouvement réduit et écran haut ont leur bloc ; le survol, s'il y en a, est protégé.
    assert.match(css, /@media \(prefers-reduced-motion: reduce\)/);
    assert.match(css, /@media \(max-aspect-ratio: 6 \/ 5\)/);
    for (const [index] of [...css.matchAll(/:hover/g)].map(match => [match.index] as const)) {
        assert.ok(css.lastIndexOf('@media (hover: hover) and (pointer: fine)', index) > css.lastIndexOf('\n}\n', index), 'survol hors de sa requête');
    }
});
