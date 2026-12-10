import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync, readFileSync, statSync } from 'node:fs';
import {
    WRAPPED_RACE_TIMES, WRAPPED_RUN_CAMERAS, WRAPPED_RUN_COVER_SLACK, WRAPPED_RUN_DENSITIES, WRAPPED_RUN_FRAMES, WRAPPED_RUN_GANTRIES, WRAPPED_RUN_STAGES, WRAPPED_RUN_TALL, WRAPPED_RUN_TOP_GAP,
    wrappedRunCursor, wrappedRunDensity, wrappedRunFrame, wrappedRunKind, wrappedRunMarks, wrappedRunMetaValid, wrappedRunPanel, type WrappedRunKind, type WrappedRunMeta,
} from '../src/utils/wrappedRun.ts';
import { wrappedTransition } from '../src/utils/wrappedMotion.ts';

const asset = (name: string) => new URL(`../src/assets/wrapped/run/${name}`, import.meta.url);
const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
const metaOf = (camera: string, kind: WrappedRunKind = 'tall') => JSON.parse(readFileSync(asset(`run-${kind}-${camera}.json`), 'utf8')) as WrappedRunMeta;
const KINDS: WrappedRunKind[] = ['tall', 'wide'];
/** Barres du récit (px) : téléphone, puis écran d'au moins 1024 px de large. */
const barsOf = (width: number) => (width >= 1024 ? { top: 94, bottom: 74 } : { top: 76, bottom: 62 });
const sideOf = (width: number) => Math.max(16, width * 0.05);

test('les rendus de la piste tiennent le contrat, images comprises', () => {
    // Portrait : tout en 720 × 1280. Paysage : la grille, immobile deux secondes, en 1920 × 1080 ; les boucles en 1280 × 720.
    const sizes: Record<WrappedRunKind, { grid: [number, number]; loop: [number, number] }> = { tall: { grid: [720, 1280], loop: [720, 1280] }, wide: { grid: [1920, 1080], loop: [1280, 720] } };
    for (const kind of KINDS) {
        const { layout } = WRAPPED_RUN_STAGES[kind];
        let weight = 0;
        for (const camera of WRAPPED_RUN_CAMERAS) {
            const meta = metaOf(camera, kind);
            assert.ok(wrappedRunMetaValid(meta), `run-${kind}-${camera}.json`);
            assert.deepEqual(meta.image, camera === 'grid' ? sizes[kind].grid : sizes[kind].loop);
            // Même proportion que le cadrage : la piste couvre toute l'image.
            assert.ok(Math.abs(meta.image[0] / meta.image[1] - layout.width / layout.height) < 1e-3);
            assert.ok(Math.abs(meta.size[0] / meta.size[1] - layout.width / layout.height) < 1e-3);
            const names = camera === 'grid' ? [`run-${kind}-grid.webp`]
                : Array.from({ length: WRAPPED_RUN_FRAMES }, (_, index) => `run-${kind}-${camera}-${String(index + 1).padStart(2, '0')}.webp`);
            for (const name of names) {
                assert.ok(existsSync(asset(name)), name);
                weight += statSync(asset(name)).size;
            }
        }
        // Trente et une images par cadrage : le budget de `brand/wrapped-run/encode.py`.
        assert.ok(weight <= 3 * 1024 * 1024, `${kind} : ${Math.round(weight / 1024)} Kio`);
    }
});

test('un JSON abîmé est refusé', () => {
    const good = metaOf('lead');
    assert.equal(wrappedRunMetaValid(null), false);
    assert.equal(wrappedRunMetaValid({}), false);
    assert.equal(wrappedRunMetaValid({ ...good, lanes: good.lanes.slice(0, 4) }), false);
    assert.equal(wrappedRunMetaValid({ ...good, lanes: [...good.lanes].reverse() }), false);
    assert.equal(wrappedRunMetaValid({ ...good, matrix: good.matrix.slice(0, 2) }), false);
    assert.equal(wrappedRunMetaValid({ ...good, frames: WRAPPED_RUN_FRAMES + 1 }), false);
    assert.equal(wrappedRunMetaValid({ ...good, period: 0 }), false);
    assert.equal(wrappedRunMetaValid({ ...good, image: [0, 1280] }), false);
});

test('douze mois : un portique par mois', () => {
    assert.deepEqual(wrappedRunMarks(12), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    const marks = wrappedRunMarks(12);
    for (const gantry of [1, 1.25, 4, 7.5, 11.99, 12]) assert.ok(Math.abs(wrappedRunCursor(marks, gantry) - gantry) < 1e-9, String(gantry));
});

test('moins de douze mois : ils se partagent les douze portiques, le dernier sur la ligne', () => {
    for (let months = 2; months <= 12; months += 1) {
        const marks = wrappedRunMarks(months);
        assert.equal(marks.length, months);
        assert.equal(marks[0], 1);
        assert.equal(marks[months - 1], WRAPPED_RUN_GANTRIES);
        for (let index = 1; index < months; index += 1) assert.ok(marks[index] > marks[index - 1], `${months} mois : portiques croissants`);
    }
    assert.deepEqual(wrappedRunMarks(2), [1, 12]);
    assert.deepEqual(wrappedRunMarks(3), [1, 7, 12]);
    assert.deepEqual(wrappedRunMarks(4), [1, 5, 8, 12]);
    // Un seul mois, ou un nombre qui n'a pas de sens : la course ne bouge pas du premier portique.
    assert.deepEqual(wrappedRunMarks(1), [1]);
    assert.deepEqual(wrappedRunMarks(0), [1]);
    assert.deepEqual(wrappedRunMarks(Number.NaN), [1]);
    assert.equal(wrappedRunMarks(40).length, WRAPPED_RUN_GANTRIES);
});

test('le curseur des mois suit le premier, sans jamais reculer', () => {
    for (let months = 2; months <= 12; months += 1) {
        const marks = wrappedRunMarks(months);
        // Avant le premier portique, le premier mois ; sur la ligne et après, le dernier.
        assert.equal(wrappedRunCursor(marks, 0), 1);
        assert.equal(wrappedRunCursor(marks, 1), 1);
        assert.equal(wrappedRunCursor(marks, WRAPPED_RUN_GANTRIES), months);
        assert.equal(wrappedRunCursor(marks, WRAPPED_RUN_GANTRIES + 3), months);
        // Sous le portique où finit un mois, le curseur vaut ce mois.
        marks.forEach((gantry, index) => assert.ok(Math.abs(wrappedRunCursor(marks, gantry) - (index + 1)) < 1e-9, `${months} mois, portique ${gantry}`));
        let before = 1;
        for (let gantry = 0.5; gantry <= WRAPPED_RUN_GANTRIES + 0.5; gantry += 0.05) {
            const cursor = wrappedRunCursor(marks, gantry);
            assert.ok(cursor >= before - 1e-9 && cursor >= 1 && cursor <= months, `${months} mois, portique ${gantry.toFixed(2)}`);
            before = cursor;
        }
    }
    // Trois mois : à mi-chemin entre le portique 1 et le 7, la moitié du deuxième mois est courue.
    assert.ok(Math.abs(wrappedRunCursor([1, 7, 12], 4) - 1.5) < 1e-9);
    assert.equal(wrappedRunCursor([1], 6), 1);
});

test('le cadrage du film garde ses textes hors des boutons des applis de partage', () => {
    const { width, height, words, counter, verdict, chip, boards, calm, veil } = WRAPPED_RUN_TALL;
    assert.deepEqual([width, height], [1080, 1920]);
    assert.ok(counter >= 220 && verdict[0] >= 220 && words.y >= 220);
    assert.ok(chip.top + 108 <= 1620);
    assert.ok(chip.left >= 0 && chip.right <= width && chip.left < chip.right);
    assert.ok(words.width <= width);
    assert.ok(boards[0] < boards[1] && calm < veil);
});

test('les instants de la course : deux secondes de grille, puis la poursuite, le duel, la photo', () => {
    const { from, go, lead, duel, finish, to } = WRAPPED_RACE_TIMES;
    assert.ok(from < go && go < lead && lead < duel && duel < finish && finish < to);
    assert.equal(go - from, 2);
});

test('la page : un cadrage par forme d’écran, et ses textes dans le cadre sûr', () => {
    assert.equal(wrappedRunKind(2000, 1100), 'wide');
    assert.equal(wrappedRunKind(1366, 768), 'wide');
    assert.equal(wrappedRunKind(390, 844), 'tall');
    assert.equal(wrappedRunKind(768, 1024), 'tall');
    // Même seuil que la mise en page des pages : 6 / 5.
    assert.equal(wrappedRunKind(1200, 1000), 'tall');
    assert.equal(wrappedRunKind(1201, 1000), 'wide');
    for (const kind of KINDS) {
        const { layout, safe, board } = WRAPPED_RUN_STAGES[kind];
        assert.equal(layout.kind, kind);
        assert.ok(safe.left >= 0 && safe.top >= 0 && safe.right <= layout.width && safe.bottom <= layout.height && safe.left < safe.right && safe.top < safe.bottom);
        // Les mots, le compteur, « Photo-finish » et la pastille du premier restent dans le cadre sûr.
        const shift = layout.aside?.x ?? 0, verdictWidth = layout.aside?.width ?? layout.words.width;
        assert.ok(layout.width / 2 - layout.words.width / 2 >= safe.left && layout.width / 2 + layout.words.width / 2 <= safe.right);
        assert.ok(layout.width / 2 + shift - verdictWidth / 2 >= safe.left && layout.width / 2 + shift + verdictWidth / 2 <= safe.right);
        assert.ok(layout.counter >= safe.top && layout.verdict[0] > safe.top && layout.verdict[0] < layout.verdict[1]);
        assert.ok(layout.chip.left >= safe.left && layout.chip.right <= safe.right && layout.chip.top + 108 <= safe.bottom);
        assert.ok(layout.boards[0] < layout.boards[1] && layout.calm < layout.veil);
        // Le classement commence après les mots de la photo-finish (paysage) ou sous eux (portrait).
        if (kind === 'wide') assert.ok(board > layout.width / 2 + shift + verdictWidth / 2 && board < safe.right - 300);
        else assert.ok(board > layout.verdict[1] && board > layout.pivot.finish && board < safe.bottom - 250);
    }
    // Le téléphone garde le cadrage du film, la même image, les mêmes rendus.
    assert.deepEqual([WRAPPED_RUN_STAGES.tall.layout.width, WRAPPED_RUN_STAGES.tall.layout.height], [WRAPPED_RUN_TALL.width, WRAPPED_RUN_TALL.height]);
});

test('la page : l’image couvre l’écran, et ne rétrécit que si le cadre sûr n’y tient pas', () => {
    // PC, téléphone et tablette debout : l'image couvre tout, sans bord découvert.
    for (const [width, height] of [[2000, 1100], [1920, 1080], [1366, 768], [2560, 1440], [390, 844], [360, 640], [430, 932]]) {
        const kind = wrappedRunKind(width, height), stage = WRAPPED_RUN_STAGES[kind];
        const frame = wrappedRunFrame(stage, { width, height }, barsOf(width));
        assert.ok(Math.abs(frame.scale - Math.max(width / stage.layout.width, height / stage.layout.height)) < 1e-9, `${width}×${height} : couvre`);
        assert.ok(!frame.bleedX && !frame.bleedY, `${width}×${height} : aucun bord découvert`);
        assert.ok(frame.x <= 1e-9 && frame.y <= 1e-9 && frame.x + frame.width >= width - 1e-6 && frame.y + frame.height >= height - 1e-6, `${width}×${height} : bord à bord`);
    }
    // Tablette couchée, fenêtre presque carrée, téléphone couché, écran très large : le cadre sûr tient entre les barres, les bords découverts se fondent.
    for (const [width, height] of [[1024, 768], [768, 1024], [1445, 1322], [844, 390], [1000, 1000], [1300, 1000], [2560, 1080], [3440, 900]]) {
        const kind = wrappedRunKind(width, height), stage = WRAPPED_RUN_STAGES[kind], bars = barsOf(width);
        const frame = wrappedRunFrame(stage, { width, height }, bars);
        assert.ok(frame.bleedX || frame.bleedY, `${width}×${height} : l'image rétrécit`);
        assert.equal(frame.bleedX, frame.width < width - 0.5);
        assert.equal(frame.bleedY, frame.height < height - 0.5);
        // Plus étroite que la page, elle est centrée ; plus large, elle ne découvre aucun bord.
        if (frame.bleedX) assert.ok(Math.abs(frame.x - (width - frame.width) / 2) < 1e-6);
        else assert.ok(frame.x <= 1e-9 && frame.x + frame.width >= width - 1e-6);
        if (frame.bleedY) assert.ok(Math.abs(frame.y - (height - frame.height) / 2) < 1e-6);
        else assert.ok(frame.y <= 1e-9 && frame.y + frame.height >= height - 1e-6);
    }
    // Le haut du cadre sûr (compteur, « Photo-finish ») ne passe jamais sous les traits de progression de la barre du haut.
    for (const [width, height] of [[1445, 1322], [1000, 1000], [768, 1024], [1300, 1000], [2000, 1100], [1024, 768]]) {
        const stage = WRAPPED_RUN_STAGES[wrappedRunKind(width, height)], bars = barsOf(width);
        const frame = wrappedRunFrame(stage, { width, height }, bars);
        assert.ok(frame.y + stage.safe.top * frame.scale >= bars.top - 1e-6, `${width}×${height} : haut sous la barre`);
    }
    // Partout : le cadre sûr ne dépasse jamais la place libre de plus que la marge tolérée.
    for (let width = 320; width <= 3840; width += 173) {
        for (let height = 320; height <= 2160; height += 131) {
            const stage = WRAPPED_RUN_STAGES[wrappedRunKind(width, height)], bars = barsOf(width);
            const frame = wrappedRunFrame(stage, { width, height }, bars);
            const { safe } = stage, room = height - bars.top - WRAPPED_RUN_TOP_GAP - 0.75 * bars.bottom;
            assert.ok((safe.right - safe.left) * frame.scale <= width / WRAPPED_RUN_COVER_SLACK + 1e-6, `${width}×${height} : largeur`);
            assert.ok((safe.bottom - safe.top) * frame.scale <= room / WRAPPED_RUN_COVER_SLACK + 1e-6, `${width}×${height} : hauteur`);
            assert.ok(frame.scale > 0 && Number.isFinite(frame.x) && Number.isFinite(frame.y));
        }
    }
});

test('la page : le classement a sa place, à droite des deux premiers ou sous leurs pieds', () => {
    // Paysage : une colonne à droite, entre les barres et dans la marge.
    for (const [width, height, least] of [[2000, 1100, 480], [1920, 1080, 460], [1366, 768, 330], [1024, 768, 240]] as const) {
        const stage = WRAPPED_RUN_STAGES.wide, bars = barsOf(width), side = sideOf(width);
        const frame = wrappedRunFrame(stage, { width, height }, bars), panel = wrappedRunPanel(stage, frame, { width, height }, bars, side);
        assert.ok(panel.width >= least, `${width}×${height} : ${Math.round(panel.width)} px de large`);
        assert.ok(panel.height >= 400, `${width}×${height} : ${Math.round(panel.height)} px de haut`);
        assert.ok(panel.x >= frame.x + stage.board * frame.scale - 1e-6 && panel.x + panel.width <= width - side + 1e-6);
        assert.ok(panel.y >= bars.top - 1e-6 && panel.y + panel.height <= height - bars.bottom + 1e-6);
    }
    // Portrait : sous les pieds des deux premiers, d'une marge à l'autre, jusqu'à la barre du bas.
    for (const [width, height, least] of [[390, 844, 220], [360, 640, 150], [430, 932, 250], [768, 1024, 200]] as const) {
        const stage = WRAPPED_RUN_STAGES.tall, bars = barsOf(width), side = sideOf(width);
        const frame = wrappedRunFrame(stage, { width, height }, bars), panel = wrappedRunPanel(stage, frame, { width, height }, bars, side);
        assert.ok(panel.height >= least, `${width}×${height} : ${Math.round(panel.height)} px de haut`);
        assert.ok(Math.abs(panel.y - (frame.y + stage.board * frame.scale)) < 1e-6);
        assert.ok(Math.abs(panel.y + panel.height - (height - bars.bottom)) < 1e-6);
        assert.ok(panel.x >= side - 1e-6 && panel.x + panel.width <= width - side + 1e-6 && panel.width >= width * 0.7);
    }
    // Une page écrasée ne donne jamais de taille négative.
    const flat = wrappedRunPanel(WRAPPED_RUN_STAGES.tall, wrappedRunFrame(WRAPPED_RUN_STAGES.tall, { width: 300, height: 120 }, { top: 76, bottom: 62 }), { width: 300, height: 120 }, { top: 76, bottom: 62 }, 16);
    assert.ok(flat.width >= 0 && flat.height >= 0);
});

test('la page : la finesse de la toile suit l’écran et l’appareil', () => {
    assert.deepEqual([...WRAPPED_RUN_DENSITIES], [1 / 2, 2 / 3, 1]);
    // PC en 2000 px : toute la finesse ; portable en 1366 px : les deux tiers suffisent.
    assert.equal(wrappedRunDensity(2000 / 1920), 1);
    assert.equal(wrappedRunDensity(1366 / 1920), 2 / 3);
    assert.equal(wrappedRunDensity(0.4), 1 / 2);
    // Téléphone : jamais plus des deux tiers, même avec un écran très dense ; petit appareil : la moitié.
    assert.equal(wrappedRunDensity(844 / 1920 * 3, { coarse: true }), 2 / 3);
    assert.equal(wrappedRunDensity(844 / 1920 * 3, { coarse: true, memory: 2 }), 1 / 2);
    assert.equal(wrappedRunDensity(2, { cores: 2 }), 1 / 2);
    assert.equal(wrappedRunDensity(2, { memory: 4 }), 2 / 3);
    assert.equal(wrappedRunDensity(2, { memory: 8, cores: 12 }), 1);
    for (let shown = 0.1; shown < 4; shown += 0.07) assert.ok(WRAPPED_RUN_DENSITIES.includes(wrappedRunDensity(shown)));
});

test('la page : elle joue la course du film, préparée une page avant', () => {
    const page = read('../src/components/wrapped/WrappedTrack.tsx');
    // Le moteur du film ne vient qu'avec la course : la page n'en importe que les types.
    assert.match(page, /import type \{ WrappedRaceShot \} from '\.\/film';/);
    assert.ok(!/import \{[^}]*\} from '\.\/film/.test(page), 'aucun import direct du film');
    assert.match(page, /const film = await import\('\.\/film'\);/);
    // La page reprend la course que le récit a préparée, à la même finesse que lui.
    assert.match(page, /const \{ density \} = wrappedRunScreen\(\);/);
    assert.match(page, /film\.holdWrappedRace\(\{[^}]*density \}, layout\)/);
    // « Partez ! » tombe sur un temps de la musique, après le carton du titre.
    assert.match(page, /const goDelay = useWrappedBeatDelay\(INTRO_S \+ GRID_S\);/);
    // Images en retard : le récit attend le départ. Course rejouée : il attend la nouvelle arrivée.
    assert.match(page, /if \(state\.shot\) begin\(\);\r?\n\s+else if \(!live\.current\.failed\) explore\(true\);/);
    assert.match(page, /state\.rest = window\.setTimeout\(\(\) => \{ state\.rest = 0; explore\(false\); \}, REPLAY_REST\);/);
    // Une toile vidée rend sa mémoire, et la page rend sa part de la course.
    const cleanup = page.slice(page.indexOf('controller.abort();'), page.indexOf('}, [race, data, tone, i18n.language, kind, halt]);'));
    assert.ok(cleanup.includes('release?.();') && cleanup.includes('canvas.width = canvas.height = 0;'), cleanup);
    assert.ok(!page.includes('.dispose()'), 'la course partagée ne se jette pas depuis la page');
    // Le récit précharge les images du bon cadrage et le moteur une page avant ; la course s'ouvre par le noir.
    const experience = read('../src/components/wrapped/WrappedExperience.tsx');
    assert.match(experience, /trackSoon \? wrappedRunImages\(wrappedRunKind\(window\.innerWidth, window\.innerHeight\)\) : NO_IMAGES/);
    // Une page avant, le récit prépare la course elle-même, au calme, et la rend en quittant les parages.
    const preload = experience.slice(experience.indexOf('if (!trackSoon) return undefined;'), experience.indexOf('}, [trackSoon, data, roomTheme, i18n.language, t]);'));
    assert.ok(preload.includes('requestIdleCallback') && preload.includes("import('./film')") && preload.includes('release?.();'), preload);
    assert.match(preload, /const \{ kind, density \} = wrappedRunScreen\(\);/);
    assert.match(preload, /film\.holdWrappedRace\(\{ data, theme: roomTheme, language: i18n\.language, t, name: null, domain: '', density \}, WRAPPED_RUN_STAGES\[kind\]\.layout\)/);
    // Le moteur : une seule préparation par course, gardée un moment après sa dernière part.
    const film = read('../src/components/wrapped/film/index.ts');
    assert.match(film, /export function holdWrappedRace\(/);
    assert.match(film, /const RACE_KEEP = 15_000;/);
    // L'échauffement : une image de course par image de la page, mots du départ compris.
    assert.match(film, /async warm\(ctx, stop, rest = nextFrame\) \{\r?\n\s+for \(const at of warmAt\)/);
    assert.match(film, /const warmAt = \[from \+ 0\.6, go - 0\.6, go \+ 0\.1, \.\.\.loop\(lead\), lead \+ 0\.45, \.\.\.loop\(duel\), finish \+ 0\.4\];/);
    assert.equal(wrappedTransition('room', 'race', 1), 'dim');
    assert.equal(wrappedTransition('race', 'room', -1), 'dim');
    const scenes = read('../src/components/wrapped/WrappedScenes.tsx');
    assert.match(scenes, /<WrappedTrack data=\{data\} onExplore=\{onExplore\} theme=\{theme\} suspended=\{suspended\} \/>/);
});
