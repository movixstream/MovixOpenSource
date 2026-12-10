import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync, statSync } from 'node:fs';
import i18next from 'i18next';
import type { WrappedData } from '../src/services/wrappedService';
import { createWrappedTestData } from '../src/data/wrappedTestData.ts';
import { applyWrappedRoomMatrix, wrappedRoomMatrix } from '../src/utils/wrappedRoom.ts';
import { WRAPPED_STAGE_SCENES } from '../src/utils/wrappedStage.ts';
import { hasWrappedRace, wrappedRaceFrames } from '../src/utils/wrappedStory.ts';
import {
    WRAPPED_TRACK_FLASH_MS, WRAPPED_TRACK_LANES, WRAPPED_TRACK_SEEDS, WRAPPED_TRACK_START_MS, WRAPPED_TRACK_STEP_MS, WRAPPED_TRACK_STOPS,
    wrappedTrackApproach, wrappedTrackAt, wrappedTrackBannerQuad, wrappedTrackCamera, wrappedTrackCell, wrappedTrackCursor, wrappedTrackFinish, wrappedTrackGroundQuad,
    wrappedTrackLayout, wrappedTrackLines, wrappedTrackMatrix, wrappedTrackMetaValid, wrappedTrackMinutes, wrappedTrackMonth, wrappedTrackOrder, wrappedTrackPosterQuad, wrappedTrackPosterWidth,
    wrappedTrackProject, wrappedTrackRace, wrappedTrackSlopes, wrappedTrackSmall, wrappedTrackStage, wrappedTrackTiming, wrappedTrackView,
    type WrappedTrackKind, type WrappedTrackMeta,
} from '../src/utils/wrappedTrack.ts';

const ASSETS = '../src/assets/wrapped/track/';
const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
const locales = { fr: JSON.parse(read('../src/i18n/locales/fr.json')), en: JSON.parse(read('../src/i18n/locales/en.json')) };
const i18n = i18next.createInstance();
await i18n.init({ lng: 'fr', resources: { fr: { translation: locales.fr } } });
const fixture = (): WrappedData => createWrappedTestData(2026, 'fr', i18n.t);
const METAS: Record<WrappedTrackKind, WrappedTrackMeta> = { wide: JSON.parse(read(`${ASSETS}track-wide.json`)), tall: JSON.parse(read(`${ASSETS}track-tall.json`)) };
const KINDS: WrappedTrackKind[] = ['wide', 'tall'];
const steps = (count: number) => Array.from({ length: count + 1 }, (_, index) => index / count);

test('rendus : les deux JSON tiennent le contrat, et un JSON faussé est refusé', () => {
    for (const kind of KINDS) {
        const meta = METAS[kind];
        assert.ok(wrappedTrackMetaValid(meta), kind);
        assert.equal(meta.lanes.length, WRAPPED_TRACK_LANES);
        assert.ok(meta.stops.every(lane => lane.length === WRAPPED_TRACK_STOPS));
        // Une affiche est en 2:3 et tient dans son couloir.
        assert.ok(Math.abs(meta.poster[1] / meta.poster[0] - 1.5) < 1e-9);
        assert.ok(meta.poster[0] < meta.laneWidth);
        assert.ok(meta.placeholder?.startsWith('data:image/webp;base64,'));
        // Une matrice d'un autre rendu, un couloir en moins, des couloirs dans le désordre : refusés.
        assert.ok(!wrappedTrackMetaValid({ ...meta, matrix: meta.matrix.map((row, index) => (index === 0 ? row.map(value => value * 1.01) : row)) }));
        assert.ok(!wrappedTrackMetaValid({ ...meta, stops: meta.stops.slice(1) }));
        assert.ok(!wrappedTrackMetaValid({ ...meta, lanes: [...meta.lanes].reverse() }));
        assert.ok(!wrappedTrackMetaValid({ ...meta, focus: [10, 10, 5, 20] }));
        assert.ok(!wrappedTrackMetaValid({ ...meta, poster: [meta.laneWidth * 1.2, 2] }));
    }
    for (const value of [null, undefined, 3, 'piste', {}, { size: [2400, 1400] }]) assert.ok(!wrappedTrackMetaValid(value));
});

test('rendus : 400 Kio au plus pour le téléphone, 1 Mio au plus pour l’ordinateur', () => {
    const weight = (name: string) => statSync(new URL(`${ASSETS}${name}`, import.meta.url)).size;
    for (const name of ['track-tall.webp', 'track-tall-sm.webp']) assert.ok(weight(name) <= 400 * 1024, `${name} : ${weight(name)} octets`);
    for (const name of ['track-wide.webp', 'track-wide-sm.webp']) assert.ok(weight(name) <= 1024 * 1024, `${name} : ${weight(name)} octets`);
    // Un petit téléphone prend la caméra paysage en petit : elle tient aussi dans son budget.
    assert.ok(weight('track-wide-sm.webp') <= 400 * 1024);
});

test('projection : la matrice redonne les coins du JSON, puis suit le cadrage de la page', () => {
    for (const kind of KINDS) {
        const meta = METAS[kind];
        const camera = wrappedTrackCamera(meta);
        const stage = { scale: 0.4, x: -120, y: 35 };
        const framed = wrappedTrackCamera(meta, stage);
        for (let lane = 0; lane < WRAPPED_TRACK_LANES; lane++) {
            for (let stop = 0; stop < WRAPPED_TRACK_STOPS; stop++) {
                const p = stop / (WRAPPED_TRACK_STOPS - 1);
                const quad = wrappedTrackPosterQuad(camera, meta, lane, p);
                const moved = wrappedTrackPosterQuad(framed, meta, lane, p);
                meta.stops[lane][stop].forEach(([x, y], k) => {
                    assert.ok(Math.abs(quad[k][0] - x) <= 0.2 && Math.abs(quad[k][1] - y) <= 0.2, `${kind} couloir ${lane} position ${stop}`);
                    assert.ok(Math.abs(moved[k][0] - (stage.x + quad[k][0] * stage.scale)) < 1e-6 && Math.abs(moved[k][1] - (stage.y + quad[k][1] * stage.scale)) < 1e-6);
                });
            }
        }
        const banner = wrappedTrackBannerQuad(meta, stage);
        meta.banner.forEach(([x, y], k) => assert.deepEqual(banner[k], [stage.x + x * stage.scale, stage.y + y * stage.scale]));
    }
});

test('piste : à toute avancée, entre deux positions aussi, l’affiche reste debout dans son couloir', () => {
    for (const kind of KINDS) {
        const meta = METAS[kind];
        const camera = wrappedTrackCamera(meta);
        const [width, height] = meta.size;
        for (let lane = 0; lane < WRAPPED_TRACK_LANES; lane++) {
            let previous: ReturnType<typeof wrappedTrackPosterQuad> | null = null;
            for (const p of steps(200)) {
                const [tl, tr, br, bl] = wrappedTrackPosterQuad(camera, meta, lane, p);
                // Les lignes de son couloir, au sol puis à la hauteur de son bord haut.
                const s = meta.lanes[lane], half = meta.laneWidth / 2;
                const ground = [wrappedTrackProject(camera, s - half, p, 0)[0], wrappedTrackProject(camera, s + half, p, 0)[0]];
                const top = [wrappedTrackProject(camera, s - half, p, meta.poster[1])[0], wrappedTrackProject(camera, s + half, p, meta.poster[1])[0]];
                assert.ok(bl[0] > ground[0] && br[0] < ground[1] && tl[0] > top[0] && tr[0] < top[1], `${kind} couloir ${lane} à ${p}`);
                // Debout, pieds au sol, à l'endroit, entièrement dans l'image.
                assert.ok(Math.abs(tl[1] - tr[1]) < 0.01 && Math.abs(bl[1] - br[1]) < 0.01 && bl[1] > tl[1] && tr[0] > tl[0]);
                assert.ok(tl[0] >= 0 && tr[0] <= width && tl[1] >= 0 && bl[1] <= height);
                // Elle vient vers nous : elle descend dans l'image et grandit, sans à-coup.
                if (previous) {
                    assert.ok(bl[1] > previous[3][1] && tr[0] - tl[0] > previous[1][0] - previous[0][0]);
                    assert.ok(bl[1] - previous[3][1] < height * 0.012);
                }
                previous = [tl, tr, br, bl];
            }
        }
        // Rien du rendu ne passe devant une affiche : même au départ, elle reste sous le tableau du portique.
        const bannerBottom = Math.max(meta.banner[2][1], meta.banner[3][1]);
        for (let lane = 0; lane < WRAPPED_TRACK_LANES; lane++) assert.ok(wrappedTrackPosterQuad(camera, meta, lane, 0)[0][1] > bannerBottom + 4);
        // Plus près de la caméra, plus petit `w` : c'est lui qui range les affiches de l'arrière vers l'avant.
        assert.ok(wrappedTrackProject(camera, 0, 1, 0)[2] < wrappedTrackProject(camera, 0, 0.5, 0)[2]);
        assert.ok(wrappedTrackProject(camera, 0, 0.5, 0)[2] < wrappedTrackProject(camera, 0, 0, 0)[2]);
    }
});

test('piste : l’élément posé par matrix3d tombe sur les quatre coins, et son reflet sous ses pieds', () => {
    const meta = METAS.wide;
    const camera = wrappedTrackCamera(meta, { scale: 0.8333, x: 0, y: 0 });
    const quad = wrappedTrackPosterQuad(camera, meta, 3, 0.62);
    const matrix = wrappedRoomMatrix(160, 240, quad);
    [[0, 0], [160, 0], [160, 240], [0, 240]].forEach(([x, y], k) => {
        const [px, py] = applyWrappedRoomMatrix(matrix, x, y);
        assert.ok(Math.abs(px - quad[k][0]) < 1e-6 && Math.abs(py - quad[k][1]) < 1e-6);
    });
    // Le plan de l'affiche continue sous la piste : le bas d'un élément deux fois plus haut est le reflet du haut.
    const [mx, my] = applyWrappedRoomMatrix(matrix, 0, 480);
    const mirror = wrappedTrackProject(camera, meta.lanes[3] - meta.poster[0] / 2, 0.62, -meta.poster[1]);
    assert.ok(Math.abs(mx - mirror[0]) < 1e-6 && Math.abs(my - mirror[1]) < 1e-6);
    assert.match(wrappedTrackMatrix(160, 240, quad), /^matrix3d\((-?[\d.e-]+,){15}-?[\d.e-]+\)$/);
    // Une ombre couchée sur la piste : plus large devant que derrière, comme les couloirs.
    const [a, b, c, d] = wrappedTrackGroundQuad(camera, meta.lanes[3], 0.8, 0.6, 0.66);
    assert.ok(c[1] > b[1] && d[1] > a[1] && c[0] - d[0] > b[0] - a[0]);
});

test('course : l’ordre d’arrivée sur la piste est celui du classement actuel', () => {
    const data = fixture();
    assert.ok(hasWrappedRace(data));
    const frames = wrappedRaceFrames(data).filter(frame => frame.entries[0]?.minutes > 0);
    const race = wrappedTrackRace(data)!;
    const last = race.months.length;
    assert.deepEqual(race.months, frames.map(frame => frame.month));
    // Les titres sont rangés dans l'ordre d'arrivée, qui est celui de la dernière image de l'ancienne course.
    assert.deepEqual(race.runners.map(runner => runner.index), frames[frames.length - 1].entries.map(entry => entry.index));
    assert.deepEqual(race.runners.map(runner => runner.rank), [0, 1, 2, 3, 4]);
    // Sur la piste : trier les affiches par avancée à la fin de la course redonne ce classement.
    const finish = race.runners.map(runner => wrappedTrackAt(runner, last));
    assert.deepEqual([...race.runners].sort((a, b) => wrappedTrackAt(b, last) - wrappedTrackAt(a, last)).map(runner => runner.index), frames[frames.length - 1].entries.map(entry => entry.index));
    assert.deepEqual(wrappedTrackOrder(race, last), [0, 1, 2, 3, 4]);
    // Le vainqueur touche la ligne, les autres sont derrière lui, chacun derrière le précédent.
    assert.equal(finish[0], 1);
    finish.slice(1).forEach((value, index) => assert.ok(value < finish[index] && value > 0));
    assert.equal(wrappedTrackFinish(race)!.winner.item.title, data.topContent[0].title);
    assert.equal(wrappedTrackFinish(race)!.margin, Math.round(frames[frames.length - 1].entries[0].minutes - frames[frames.length - 1].entries[1].minutes));
});

test('course : à la fin de chaque mois, les affiches sont dans l’ordre du classement de ce mois', () => {
    const data = fixture();
    const frames = wrappedRaceFrames(data).filter(frame => frame.entries[0]?.minutes > 0);
    const race = wrappedTrackRace(data)!;
    const leaders = new Set<number>();
    frames.forEach((frame, month) => {
        const order = wrappedTrackOrder(race, month + 1).map(index => race.runners[index].index);
        assert.deepEqual(order, frame.entries.map(entry => entry.index), `mois ${frame.month}`);
        leaders.add(order[0]);
        // Les minutes affichées sont celles de l'ancienne course.
        for (const entry of frame.entries) assert.equal(race.runners.find(runner => runner.index === entry.index)!.minutes[month + 1], entry.minutes);
    });
    // La course d'essai change de meneur : on voit des dépassements.
    assert.ok(leaders.size > 1);
    // Sur la ligne de départ, tout le monde est à zéro.
    assert.ok(race.runners.every(runner => wrappedTrackAt(runner, 0) === 0 && runner.minutes[0] === 0));
});

test('course : personne ne recule, ne sort de la piste ni ne saute d’un mois à l’autre', () => {
    const race = wrappedTrackRace(fixture())!;
    const last = race.months.length;
    for (const runner of race.runners) {
        let previous = 0;
        for (const ratio of steps(last * 60)) {
            const value = wrappedTrackAt(runner, ratio * last);
            assert.ok(value >= previous - 1e-12 && value >= 0 && value <= 1, `${runner.item.title} à ${ratio * last}`);
            // Aucun à-coup : moins de 2 % de la piste entre deux images voisines.
            assert.ok(value - previous < 0.02);
            previous = value;
        }
        // La courbe passe exactement par les repères, et s'arrête à leurs bornes.
        runner.positions.forEach((value, stop) => assert.ok(Math.abs(wrappedTrackAt(runner, stop) - value) < 1e-12));
        assert.equal(wrappedTrackAt(runner, -3), runner.positions[0]);
        assert.equal(wrappedTrackAt(runner, last + 3), runner.positions[last]);
        assert.equal(wrappedTrackAt(runner, Number.NaN), runner.positions[0]);
    }
    // Départ arrêté, arrivée lancée : la photo-finish fige les affiches en pleine course.
    const slopes = wrappedTrackSlopes([0, 0.2, 0.5, 0.9]);
    assert.equal(slopes[0], 0);
    assert.ok(slopes[3] > 0);
    assert.deepEqual(wrappedTrackSlopes([0, 0, 0.4, 0.4]), [0, 0, 0, 0]);
    assert.deepEqual(wrappedTrackSlopes([0.3]), [0]);
});

test('course : couloirs comme en athlétisme, et couloirs libres quand il y a moins de cinq titres', () => {
    const data = fixture();
    const race = wrappedTrackRace(data)!;
    assert.deepEqual(race.runners.map(runner => runner.lane), [...WRAPPED_TRACK_SEEDS]);
    assert.deepEqual([...WRAPPED_TRACK_SEEDS].sort(), [0, 1, 2, 3, 4]);
    // Trois titres : le vainqueur au milieu, ses voisins de part et d'autre, les bords vides.
    const three = fixture();
    three.story!.race!.items = three.story!.race!.items.slice(0, 3);
    three.story!.race!.months = three.story!.race!.months.map(month => ({ ...month, minutes: month.minutes.slice(0, 3) }));
    const small = wrappedTrackRace(three)!;
    assert.deepEqual(small.runners.map(runner => runner.lane), [2, 3, 1]);
    assert.equal(wrappedTrackAt(small.runners[0], small.months.length), 1);
    // Six titres : la piste n'a que cinq couloirs, les cinq premiers à l'arrivée courent.
    const six = fixture();
    six.story!.race!.items = [...six.story!.race!.items, { ...six.story!.race!.items[4], title: 'Sixième', tmdbId: 999001 }];
    six.story!.race!.months = six.story!.race!.months.map(month => ({ ...month, minutes: [...month.minutes, 1] }));
    const crowded = wrappedTrackRace(six)!;
    assert.equal(crowded.runners.length, 5);
    assert.ok(!crowded.runners.some(runner => runner.item.title === 'Sixième'));
    // Pas de course : un seul titre, ou aucune donnée.
    const alone = fixture();
    alone.story!.race!.items = alone.story!.race!.items.slice(0, 1);
    assert.equal(wrappedTrackRace(alone), null);
    const none = fixture();
    none.story = null;
    assert.equal(wrappedTrackRace(none), null);
    assert.equal(wrappedTrackFinish({ months: [], runners: [] }), null);
});

test('course : mois vides, départ tardif et égalité gardent l’ordre du classement', () => {
    const data = fixture();
    const race = data.story!.race!;
    // Rien avant mars, rien en juin : la course commence en mars et juin ne change pas l'ordre.
    race.months = race.months.map(month => ({ ...month, minutes: month.month < 3 || month.month === 6 ? month.minutes.map(() => 0) : month.minutes }));
    const frames = wrappedRaceFrames(data).filter(frame => frame.entries[0]?.minutes > 0);
    const run = wrappedTrackRace(data)!;
    assert.equal(run.months[0], 3);
    assert.deepEqual(run.months, frames.map(frame => frame.month));
    frames.forEach((frame, month) => assert.deepEqual(wrappedTrackOrder(run, month + 1).map(index => run.runners[index].index), frame.entries.map(entry => entry.index)));
    const june = run.months.indexOf(6);
    assert.deepEqual(wrappedTrackOrder(run, june), wrappedTrackOrder(run, june + 1));
    // En juin les titres lancés avancent quand même un peu : le peloton ne s'arrête pas.
    const started = run.runners.filter(runner => runner.minutes[june] > 0);
    assert.ok(started.length > 0 && started.every(runner => runner.positions[june + 1] > runner.positions[june]));
    // Un titre pas encore regardé attend sur la ligne de départ.
    const late = run.runners.find(runner => runner.minutes[1] === 0 && runner.minutes[run.months.length] > 0)!;
    assert.equal(wrappedTrackAt(late, 1), 0);

    // Égalité parfaite entre les deux premiers : même avancée, départagés comme dans le classement.
    const tied = fixture();
    tied.story!.race!.months = tied.story!.race!.months.map(month => ({ ...month, minutes: month.minutes.map((value, index) => (index === 1 ? month.minutes[0] : value)) }));
    const draw = wrappedTrackRace(tied)!;
    const end = draw.months.length;
    assert.equal(wrappedTrackAt(draw.runners[0], end), 1);
    assert.equal(wrappedTrackAt(draw.runners[1], end), 1);
    assert.deepEqual(draw.runners.slice(0, 2).map(runner => runner.index), [0, 1]);
    assert.deepEqual(wrappedTrackOrder(draw, end).slice(0, 2), [0, 1]);
    assert.equal(wrappedTrackFinish(draw)!.margin, 0);
});

test('rythme : la course se joue en dix à onze secondes, un seul éclair très bref', () => {
    const year = wrappedTrackTiming(12);
    assert.equal(year.start, WRAPPED_TRACK_START_MS);
    assert.ok(year.finish >= 10000 && year.finish <= 11000, String(year.finish));
    assert.ok(WRAPPED_TRACK_FLASH_MS <= 120);
    // Peu de mois : chacun dure au plus 1,4 s ; l'arrivée tombe plus tôt, jamais plus tard.
    assert.equal(wrappedTrackTiming(3).step, WRAPPED_TRACK_STEP_MS[1]);
    assert.ok(wrappedTrackTiming(3).finish < year.finish);
    for (let months = 1; months <= 12; months++) assert.ok(wrappedTrackTiming(months).finish <= 11000);
    // Le curseur : sur la ligne jusqu'au départ, un mois par pas, arrêté à l'arrivée.
    assert.equal(wrappedTrackCursor(0, year, 12), 0);
    assert.equal(wrappedTrackCursor(year.start, year, 12), 0);
    assert.ok(Math.abs(wrappedTrackCursor(year.start + year.step * 2.5, year, 12) - 2.5) < 1e-9);
    assert.equal(wrappedTrackCursor(year.finish + 5000, year, 12), 12);
    // Le mois affiché est celui qui se court ; le dernier reste affiché à l'arrivée.
    const race = { months: [3, 4, 5, 6] };
    assert.deepEqual([0, 0.4, 1, 1.01, 2.5, 4, 9].map(cursor => wrappedTrackMonth(race, cursor)), [0, 0, 0, 1, 2, 3, 3]);
    assert.equal(wrappedTrackMonth({ months: [] }, 2), 0);
});

test('curseur des mois : les affiches rejoignent le mois choisi en douceur, puis s’y posent', () => {
    let cursor = 12;
    const seen: number[] = [];
    for (let frame = 0; frame < 120 && cursor !== 4; frame++) { cursor = wrappedTrackApproach(cursor, 4, 16); seen.push(cursor); }
    assert.equal(cursor, 4);
    assert.ok(seen.length > 10 && seen.length < 100);
    seen.forEach((value, index) => assert.ok(value >= 4 && (index === 0 || value <= seen[index - 1])));
    assert.equal(wrappedTrackApproach(4, 4, 16), 4);
    // Un temps nul ou négatif ne fait pas reculer.
    assert.equal(wrappedTrackApproach(7, 4, -50), 7);
});

test('cadrage : le rendu couvre l’écran du PC, du portable et du téléphone, la piste à sa place', () => {
    // PC 2000 × 1166 : la colonne de texte prend 30 % à gauche, les barres 94 px en haut et 74 px en bas.
    const pc = { width: 2000, height: 1166 };
    const wide = wrappedTrackView(METAS, wrappedTrackLayout(pc.width, pc.height), pc, { x: 600, y: 94, width: 1380, height: 998 })!;
    assert.equal(wide.kind, 'wide');
    assert.ok(!wide.stage.bleedX && !wide.stage.bleedY);
    assert.ok(Math.abs(wide.stage.scale - 2000 / 2400) < 1e-9 && Math.abs(wide.stage.x) < 0.5 && Math.abs(wide.stage.y) < 1);
    // Le tableau est sous la barre du haut, la ligne d'arrivée au-dessus de celle du bas, les couloirs à droite du texte.
    const banner = wrappedTrackBannerQuad(METAS.wide, wide.stage);
    const camera = wrappedTrackCamera(METAS.wide, wide.stage);
    assert.ok(banner[0][1] > 94 && wrappedTrackProject(camera, 0, 1, 0)[1] < 1166 - 74);
    assert.ok(wrappedTrackPosterQuad(camera, METAS.wide, 0, 1)[3][0] > 600);
    // Les affiches sont grandes : près de 190 px de large à l'arrivée.
    assert.ok(wrappedTrackPosterWidth(METAS.wide, wide.stage.scale) > 180);

    // Portable 1366 × 768 : même rendu, à peine rogné en hauteur (un dixième de tolérance), sans bord découvert.
    const laptop = { width: 1366, height: 768 };
    const small = wrappedTrackView(METAS, 'wide', laptop, { x: 410, y: 94, width: 936, height: 600 })!;
    assert.equal(small.kind, 'wide');
    assert.ok(!small.stage.bleedX && !small.stage.bleedY && small.stage.y <= 0 && small.stage.y > -40);
    assert.ok(wrappedTrackBannerQuad(METAS.wide, small.stage)[0][1] > 80);

    // Téléphone 390 × 844 : la caméra portrait, plein cadre.
    const phone = { width: 390, height: 844 };
    assert.equal(wrappedTrackLayout(phone.width, phone.height), 'tall');
    const tall = wrappedTrackView(METAS, 'tall', phone, { x: 0, y: 186, width: 390, height: 458 })!;
    assert.equal(tall.kind, 'tall');
    assert.ok(!tall.stage.bleedX && !tall.stage.bleedY);
    const phoneCamera = wrappedTrackCamera(METAS.tall, tall.stage);
    for (let lane = 0; lane < WRAPPED_TRACK_LANES; lane++) {
        for (const p of steps(24)) {
            const quad = wrappedTrackPosterQuad(phoneCamera, METAS.tall, lane, p);
            assert.ok(quad[0][0] >= 0 && quad[1][0] <= 390 && quad[0][1] >= 186 - 40 && quad[3][1] <= 644 + 40, `couloir ${lane} à ${p}`);
        }
    }
});

test('cadrage : sur un écran trop large ou trop court, le rendu rétrécit au lieu de couper la piste', () => {
    // Écran très large : toute la hauteur utile sert, les côtés découverts se fondent, la piste reste dans sa place.
    const ultra = { width: 2560, height: 1080 };
    const slot = { x: 768, y: 94, width: 1772, height: 912 };
    const { kind, stage } = wrappedTrackView(METAS, wrappedTrackLayout(ultra.width, ultra.height), ultra, slot)!;
    assert.equal(kind, 'wide');
    assert.ok(stage.bleedX && !stage.bleedY);
    assert.ok(stage.x >= 0 && stage.x + stage.width <= ultra.width);
    const [left, top, right, bottom] = METAS.wide.focus;
    assert.ok(stage.y + top * stage.scale >= slot.y - 0.5 && stage.y + bottom * stage.scale <= slot.y + slot.height + 0.5);
    assert.ok(stage.x + left * stage.scale >= slot.x - 0.5 && stage.x + right * stage.scale <= slot.x + slot.width + 0.5);

    // Petit téléphone (375 × 667) : la caméra portrait ne tient plus entre le titre et les commandes ;
    // la caméra paysage, en bandeau, montre de plus grandes affiches.
    const se = { width: 375, height: 667 };
    const band = wrappedTrackView(METAS, 'tall', se, { x: 0, y: 177, width: 375, height: 278 })!;
    assert.equal(band.kind, 'wide');
    assert.ok(band.stage.bleedY && !band.stage.bleedX);
    const portrait = wrappedTrackStage(METAS.tall, se, { x: 0, y: 177, width: 375, height: 278 });
    assert.ok(wrappedTrackPosterWidth(METAS.wide, band.stage.scale) > wrappedTrackPosterWidth(METAS.tall, portrait.scale));
    // Une seule caméra disponible : on la prend ; aucune : rien.
    assert.equal(wrappedTrackView({ tall: METAS.tall }, 'wide', ultra, slot)!.kind, 'tall');
    assert.equal(wrappedTrackView({}, 'wide', ultra, slot), null);
    // Une place vide (page pas encore mesurée) ne casse rien : le rendu couvre la page.
    const blank = wrappedTrackStage(METAS.wide, { width: 1000, height: 600 }, { x: 0, y: 0, width: 0, height: 0 });
    assert.ok(blank.scale > 0 && Number.isFinite(blank.x) && Number.isFinite(blank.y));
    assert.equal(wrappedTrackStage(METAS.wide, { width: 0, height: 0 }, { x: 0, y: 0, width: 0, height: 0 }).scale, 1);
    // Écran large au-delà de 6 / 5, empilé en dessous.
    assert.equal(wrappedTrackLayout(1200, 1000), 'tall');
    assert.equal(wrappedTrackLayout(1201, 1000), 'wide');
});

test('images : la version « sm » tant qu’elle reste nette', () => {
    // PC : le rendu entier ; portable : la petite version ; téléphone : selon la densité de pixels.
    assert.ok(!wrappedTrackSmall(METAS.wide, 2000, 1));
    assert.ok(wrappedTrackSmall(METAS.wide, 1366, 1));
    assert.ok(!wrappedTrackSmall(METAS.wide, 1366, 2));
    assert.ok(wrappedTrackSmall(METAS.tall, 390, 2));
    assert.ok(!wrappedTrackSmall(METAS.tall, 390, 3));
    assert.ok(wrappedTrackSmall({ size: [1000, 500] }, 500, 1));
});

test('récit : la page est déclarée plein cadre', () => {
    assert.ok(WRAPPED_STAGE_SCENES.has('race'));
});

test('cadrage : un rendu qui rétrécit reste un bandeau d’un bord à l’autre, sans liseré découvert', () => {
    // 1024 × 768 : la colonne du texte laisse 635 × 582 à la piste, mesurés sur la page.
    const page = { width: 1024, height: 768 };
    const view = wrappedTrackView(METAS, wrappedTrackLayout(page.width, page.height), page, { x: 338, y: 103, width: 635, height: 582 });
    assert.equal(view?.kind, 'wide');
    const stage = view!.stage;
    assert.ok(!stage.bleedX && stage.bleedY);
    assert.ok(stage.width >= page.width && stage.height < page.height);
    assert.ok(stage.x <= 0 && stage.x + stage.width >= page.width);
    // Bien plus étroit : le rendu rétrécit pour de bon, et se fond des quatre côtés.
    const narrow = wrappedTrackStage(METAS.wide, page, { x: 500, y: 103, width: 420, height: 582 });
    assert.ok(narrow.bleedX && narrow.bleedY);
    assert.ok(narrow.width < page.width);
});

test('cadrage : sur un écran large et bas, le rendu se cale à droite et ne découvre que le dessous du texte', () => {
    // 1366 × 650, la fenêtre d'un portable : le rendu tient toute la hauteur, pas toute la largeur.
    const page = { width: 1366, height: 650 };
    const slot = { x: 451, y: 102, width: 847, height: 466 };
    const view = wrappedTrackView(METAS, wrappedTrackLayout(page.width, page.height), page, slot);
    assert.equal(view?.kind, 'wide');
    const stage = view!.stage;
    assert.ok(stage.bleedX && !stage.bleedY);
    assert.ok(Math.abs(stage.x + stage.width - page.width) < 1e-6, 'le bord droit du rendu touche celui de la page');
    assert.ok(stage.x > 0 && stage.x <= slot.x, 'le vide reste sous la colonne de texte');
    // Ce qui doit rester visible ne sort pas de la page.
    const [left, , right] = METAS.wide.focus;
    assert.ok(stage.x + left * stage.scale >= slot.x && stage.x + right * stage.scale <= page.width);
    // Sans ancrage (écran haut), le même rendu resterait centré sur sa place, les deux bords découverts.
    const centered = wrappedTrackStage(METAS.wide, page, slot);
    assert.ok(centered.x < stage.x && centered.x + centered.width < page.width - 1);
    // Rendu trop étroit pour que le vide tienne sous le texte : il reste centré sur sa place.
    const small = { width: 844, height: 390 };
    const floating = wrappedTrackStage(METAS.wide, small, { x: 299, y: 81, width: 503, height: 242 }, 'right');
    assert.ok(floating.bleedX && floating.bleedY);
    assert.ok(floating.x + floating.width < small.width - 1);
    // Rendu qui couvre la page : l'ancrage ne change rien.
    const full = { width: 2000, height: 1166 };
    const wide = { x: 660, y: 108, width: 1240, height: 970 };
    assert.deepEqual(wrappedTrackStage(METAS.wide, full, wide, 'right'), wrappedTrackStage(METAS.wide, full, wide));
});

test('classement : les durées montent d’un pas régulier pendant chaque mois', () => {
    const race = wrappedTrackRace(fixture())!;
    for (const runner of race.runners) {
        runner.minutes.forEach((value, stop) => assert.equal(wrappedTrackMinutes(runner, stop), value));
        assert.equal(wrappedTrackMinutes(runner, -1), 0);
        assert.equal(wrappedTrackMinutes(runner, 99), runner.minutes[runner.minutes.length - 1]);
        for (let stop = 0; stop < runner.minutes.length - 1; stop += 1) {
            const middle = wrappedTrackMinutes(runner, stop + 0.5);
            assert.ok(Math.abs(middle - (runner.minutes[stop] + runner.minutes[stop + 1]) / 2) < 1e-9);
            assert.ok(wrappedTrackMinutes(runner, stop + 0.25) <= middle);
        }
    }
    assert.equal(wrappedTrackMinutes({ minutes: [] }, 1), 0);
});

test('classement étroit : le premier seul sur sa ligne, les suivants deux par deux, jamais deux titres dans la même case', () => {
    const expected: Record<number, number> = { 0: 0, 1: 1, 2: 2, 3: 2, 4: 3, 5: 3 };
    for (let count = 0; count <= WRAPPED_TRACK_LANES; count += 1) {
        const lines = wrappedTrackLines(count);
        assert.equal(lines, expected[count]);
        const cells = Array.from({ length: count }, (_, place) => wrappedTrackCell(place, count));
        // Le premier garde toute sa ligne, quel que soit le nombre de titres : c'est son titre et sa durée qu'on lit d'abord.
        if (count) assert.deepEqual(cells[0], { col: 0, line: 0, wide: true });
        const taken = new Set<string>();
        cells.forEach((cell, place) => {
            assert.ok(cell.col === 0 || cell.col === 1);
            assert.ok(cell.line >= 0 && cell.line < lines);
            // Une ligne entière occupe ses deux cases.
            for (const col of cell.wide ? [0, 1] : [cell.col]) {
                const key = `${cell.line}:${col}`;
                assert.ok(!taken.has(key), `${count} titres : la case ${key} sert deux fois`);
                taken.add(key);
            }
            assert.ok(!cell.wide || cell.col === 0);
            // Lecture de gauche à droite, puis de haut en bas : une place plus loin n'est jamais avant.
            if (place) {
                const before = cells[place - 1];
                assert.ok(cell.line > before.line || (cell.line === before.line && cell.col > before.col));
            }
        });
        // Aucune demi-ligne vide : un dernier sans voisin s'étale.
        assert.equal(taken.size, lines * 2);
    }
    assert.deepEqual(Array.from({ length: 5 }, (_, place) => wrappedTrackCell(place, 5)).map(cell => `${cell.line}${cell.col}${cell.wide ? 'w' : ''}`), ['00w', '10', '11', '20', '21']);
    assert.deepEqual(Array.from({ length: 4 }, (_, place) => wrappedTrackCell(place, 4)).map(cell => `${cell.line}${cell.col}${cell.wide ? 'w' : ''}`), ['00w', '10', '11', '20w']);
});

test('textes : toutes les clés de la page existent en français et en anglais', () => {
    const source = read('../src/components/wrapped/WrappedTrack.tsx');
    const keys = [...source.matchAll(/\bt\('([\w.]+)'/g)].map(match => match[1]);
    // Trois clés servent ailleurs : le mot de l’arrivée dans le film, le compteur et le vainqueur sur la carte partagée.
    const used = new Set([source, read('../src/components/wrapped/film/race.ts'), read('../src/utils/wrappedPageShare.ts')].flatMap(text => [...text.matchAll(/'wrappedTrack\.(\w+)'/g)].map(match => match[1])));
    assert.ok(keys.includes('wrappedTrack.title') && keys.includes('wrappedTrack.finish') && keys.includes('wrappedMotion.replayRace'));
    const lookup = (bundle: unknown, key: string) => key.split('.').reduce<unknown>((node, part) => (node && typeof node === 'object' ? (node as Record<string, unknown>)[part] : undefined), bundle);
    for (const key of keys) {
        for (const language of ['fr', 'en'] as const) {
            const value = lookup(locales[language], key);
            assert.ok(typeof value === 'string' && value.trim().length > 0, `${language} : ${key}`);
        }
    }
    const variables = (value: string) => [...value.matchAll(/\{\{(\w+)\}\}/g)].map(match => match[1]).sort().join(',');
    for (const key of Object.keys(locales.fr.wrappedTrack)) {
        assert.equal(variables(locales.fr.wrappedTrack[key]), variables(locales.en.wrappedTrack[key]), key);
        assert.ok(used.has(key), `clé inutilisée : ${key}`);
    }
    // Un titre court finit par un point ; « 12 / 12 » ne se coupe pas.
    for (const language of ['fr', 'en'] as const) {
        assert.ok(locales[language].wrappedTrack.title.endsWith('.'));
        assert.equal(locales[language].wrappedTrack.count, '{{current}}\u00a0/\u00a0{{total}}');
    }
});
