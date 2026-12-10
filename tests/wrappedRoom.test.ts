import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import {
    WRAPPED_ROOM_BY_THEME, WRAPPED_ROOM_LEFT_TO_RIGHT, WRAPPED_ROOM_SCENE_MS, WRAPPED_ROOM_SLOTS, WRAPPED_ROOM_TOUR,
    applyWrappedRoomMatrix, clampWrappedRoomCamera, growWrappedRoomQuad, nearestWrappedRoomSlot, neighbourWrappedRoomSlot,
    wrappedRoomBaseScale, wrappedRoomBounds, wrappedRoomBox, wrappedRoomMatrix, wrappedRoomMatrixCss, wrappedRoomNeedsFullSize,
    wrappedRoomCrop, wrappedRoomMesh, wrappedRoomRank, wrappedRoomShot, wrappedRoomSlot, wrappedRoomTourAt, wrappedTriangleTransform,
    type WrappedRoomMeta, type WrappedRoomPoint, type WrappedRoomQuad,
} from '../src/utils/wrappedRoom.ts';
import { WRAPPED_THEME_IDS } from '../src/utils/wrappedTheme.ts';

const close = (actual: readonly number[], expected: readonly number[], tolerance = 1e-6) =>
    actual.forEach((value, index) => assert.ok(Math.abs(value - expected[index]) <= tolerance, `${actual} ≠ ${expected}`));

// Salle de ciné rendue en 936 × 600 : un écran de face, des affiches vues de biais sur les murs.
const meta: WrappedRoomMeta = {
    room: 'cinema', theme: 'electric', size: [936, 600], smallWidth: 936,
    frames: {
        screen: [[368.5, 257.5], [567.5, 257.5], [567.5, 340.8], [368.5, 340.8]],
        poster2: [[106.8, 227.1], [159.0, 234.9], [159.0, 320.5], [106.8, 321.0]],
        plate2: [[108.9, 330.2], [154.7, 329.1], [154.7, 339.5], [108.9, 341.5]],
        poster3: [[246.2, 252.8], [272.1, 259.1], [272.1, 319.1], [246.2, 319.5]],
        poster4: [[664.0, 259.1], [689.9, 252.8], [689.9, 319.5], [664.0, 319.1]],
        poster5: [[777.0, 234.9], [829.2, 227.1], [829.2, 321.0], [777.0, 320.5]],
    },
    bulge: { screen: 3, poster2: 0.1 },
    aspect: { screen: 2.35, poster2: 2 / 3, plate2: 4.8182 },
};
const phone = { width: 390, height: 700 };

test('la matrice pose chaque coin de l’image exactement sur le coin du cadre, perspective comprise', () => {
    for (const quad of [meta.frames.screen, meta.frames.poster2, meta.frames.poster4] as WrappedRoomQuad[]) {
        const matrix = wrappedRoomMatrix(300, 450, quad);
        close(applyWrappedRoomMatrix(matrix, 0, 0), quad[0]);
        close(applyWrappedRoomMatrix(matrix, 300, 0), quad[1]);
        close(applyWrappedRoomMatrix(matrix, 300, 450), quad[2]);
        close(applyWrappedRoomMatrix(matrix, 0, 450), quad[3]);
    }
    // Un trapèze vu de biais : le milieu de l'image n'est pas le milieu des coins (fuite).
    const matrix = wrappedRoomMatrix(300, 450, meta.frames.poster2);
    const [x] = applyWrappedRoomMatrix(matrix, 150, 225);
    assert.ok(Math.abs(x - (106.8 + 159.0) / 2) > 0.05);
});

test('la matrice CSS est une matrix3d lisible, sans notation scientifique', () => {
    const css = wrappedRoomMatrixCss(300, 450, meta.frames.poster2);
    assert.match(css, /^matrix3d\((-?\d+(\.\d+)?,){15}-?\d+(\.\d+)?\)$/);
    assert.ok(!css.includes('e-'));
});

test('agrandir un cadre déborde sur les bords sans le déplacer', () => {
    const grown = growWrappedRoomQuad(meta.frames.screen, 1, 4);
    assert.deepEqual(grown, [[367.5, 253.5], [568.5, 253.5], [568.5, 344.8], [367.5, 344.8]]);
    assert.equal(wrappedRoomBox(grown).x, wrappedRoomBox(meta.frames.screen).x);
});

test('la caméra ne montre jamais le bord du panorama', () => {
    const scale = wrappedRoomBaseScale(phone, meta.size);
    assert.equal(scale, 700 / 600);
    for (const camera of [{ x: -500, y: -500, zoom: 1 }, { x: 5000, y: 5000, zoom: 1.7 }, { x: 468, y: 300, zoom: 0.5 }]) {
        const clamped = clampWrappedRoomCamera(camera, phone, meta.size);
        const visible = scale * clamped.zoom;
        assert.ok(clamped.zoom >= 1);
        assert.ok(clamped.x - phone.width / visible / 2 >= -1e-9 && clamped.x + phone.width / visible / 2 <= 936 + 1e-9);
        assert.ok(clamped.y - phone.height / visible / 2 >= -1e-9 && clamped.y + phone.height / visible / 2 <= 600 + 1e-9);
    }
    // Plein cadre en hauteur : la vue ne peut pas monter ni descendre.
    const bounds = wrappedRoomBounds(phone, meta.size, 1);
    assert.equal(bounds.minY, 300);
    assert.equal(bounds.maxY, 300);
});

test('chaque plan centre son cadre et le rend plus lisible sans dépasser le zoom prévu', () => {
    for (const slot of WRAPPED_ROOM_SLOTS) {
        const shot = wrappedRoomShot(meta, slot, phone);
        const box = wrappedRoomBox(meta.frames[slot]);
        assert.ok(shot.zoom >= 1 && shot.zoom <= (slot === 'screen' ? 1.35 : 2), `${slot} ${shot.zoom}`);
        const scale = wrappedRoomBaseScale(phone, meta.size) * shot.zoom;
        // Le cadre entier reste dans la fenêtre.
        assert.ok((box.left - shot.x) * scale >= -phone.width / 2 && (box.right - shot.x) * scale <= phone.width / 2, slot);
        assert.ok((box.top - shot.y) * scale >= -phone.height / 2 && (box.bottom - shot.y) * scale <= phone.height / 2, slot);
    }
    // L'affiche n°2 et sa plaque : la vue vise entre le haut de l'affiche et le bas de la plaque.
    const shot = wrappedRoomShot(meta, 'poster2', phone);
    assert.ok(shot.y > wrappedRoomBox(meta.frames.poster2).y);
});

test('la visite passe par l’écran puis les n°2 à n°5 et finit sur l’écran, dans le temps de la scène', () => {
    assert.deepEqual(WRAPPED_ROOM_TOUR.map(step => step.slot), ['screen', 'poster2', 'poster3', 'poster4', 'poster5', 'screen']);
    const end = WRAPPED_ROOM_TOUR.at(-1)!;
    assert.ok(end.at + end.duration + 600 < WRAPPED_ROOM_SCENE_MS, 'la caméra se pose avant la fin de la scène');
    for (let index = 1; index < WRAPPED_ROOM_TOUR.length; index++) {
        const previous = WRAPPED_ROOM_TOUR[index - 1];
        assert.ok(WRAPPED_ROOM_TOUR[index].at >= previous.at + previous.duration + 300, 'un temps d’arrêt sur chaque cadre');
    }
    const seen = new Set<string>();
    for (let time = -600; time <= 14000; time += 50) {
        const { camera, slot } = wrappedRoomTourAt(meta, phone, time);
        seen.add(slot);
        assert.deepEqual(clampWrappedRoomCamera(camera, phone, meta.size), camera, `caméra hors champ à ${time} ms`);
    }
    assert.deepEqual([...seen].sort(), [...WRAPPED_ROOM_SLOTS].sort());
    assert.equal(wrappedRoomTourAt(meta, phone, 14000).done, true);
    assert.deepEqual(wrappedRoomTourAt(meta, phone, 14000).camera, wrappedRoomShot(meta, 'screen', phone));
});

test('mouvement réduit : la visite coupe d’un plan à l’autre, sans trajet', () => {
    for (const step of WRAPPED_ROOM_TOUR) {
        const midway = wrappedRoomTourAt(meta, phone, step.at + step.duration / 2, true);
        assert.equal(midway.slot, step.slot);
        assert.deepEqual(midway.camera, wrappedRoomShot(meta, step.slot, phone));
    }
    assert.deepEqual(wrappedRoomTourAt(meta, phone, -100, true).camera, wrappedRoomShot(meta, 'screen', phone));
});

test('rangs, voisins et cadre le plus proche suivent l’ordre de gauche à droite', () => {
    assert.deepEqual([1, 2, 3, 4, 5].map(wrappedRoomSlot), ['screen', 'poster2', 'poster3', 'poster4', 'poster5']);
    assert.deepEqual(WRAPPED_ROOM_SLOTS.map(wrappedRoomRank), [1, 2, 3, 4, 5]);
    const xs = WRAPPED_ROOM_LEFT_TO_RIGHT.map(slot => wrappedRoomBox(meta.frames[slot]).x);
    assert.deepEqual(xs, [...xs].sort((a, b) => a - b));
    assert.equal(neighbourWrappedRoomSlot('poster3', 1), 'screen');
    assert.equal(neighbourWrappedRoomSlot('screen', -1), 'poster3');
    assert.equal(neighbourWrappedRoomSlot('poster2', -1), 'poster2');
    assert.equal(neighbourWrappedRoomSlot('poster5', 1), 'poster5');
    assert.equal(nearestWrappedRoomSlot(meta, 0), 'poster2');
    assert.equal(nearestWrappedRoomSlot(meta, 470), 'screen');
    assert.equal(nearestWrappedRoomSlot(meta, 936), 'poster5');
});

test('chaque ambiance a sa salle, et chaque salle un titre en français et en anglais', () => {
    assert.deepEqual(Object.keys(WRAPPED_ROOM_BY_THEME).sort(), [...WRAPPED_THEME_IDS].sort());
    assert.equal(new Set(Object.values(WRAPPED_ROOM_BY_THEME)).size, WRAPPED_THEME_IDS.length);
    for (const locale of ['fr', 'en']) {
        const strings = JSON.parse(readFileSync(new URL(`../src/i18n/locales/${locale}.json`, import.meta.url), 'utf8'));
        for (const room of Object.values(WRAPPED_ROOM_BY_THEME)) assert.ok(strings.wrappedRoom.rooms[room], `${locale} ${room}`);
        assert.ok(strings.wrappedStory.scenes.room);
    }
});

test('un triangle de l’image tombe exactement sur son triangle du cadre', () => {
    const to = [[106.8, 227.1], [159, 234.9], [159, 320.5]] as const;
    const transform = wrappedTriangleTransform([[0, 0], [300, 0], [300, 450]], to);
    assert.ok(transform);
    // Coefficients d'un setTransform du Canvas : x' = a·x + c·y + e, y' = b·x + d·y + f.
    const [a, b, c, d, e, f] = transform;
    const map = ([x, y]: WrappedRoomPoint) => [a * x + c * y + e, b * x + d * y + f];
    close(map([0, 0]), to[0]);
    close(map([300, 0]), to[1]);
    close(map([300, 450]), to[2]);
    // Un triangle plat ne se transforme pas : rien n'est dessiné plutôt qu'une image écrasée.
    assert.equal(wrappedTriangleTransform([[0, 0], [1, 1], [2, 2]], to), null);
});

test('le maillage suit la perspective du cadre à chaque nœud, sans trou ni recouvrement', () => {
    const quad = meta.frames.poster4;
    const matrix = wrappedRoomMatrix(300, 450, quad);
    const area = (triangle: readonly WrappedRoomPoint[]) => Math.abs((triangle[1][0] - triangle[0][0]) * (triangle[2][1] - triangle[0][1]) - (triangle[2][0] - triangle[0][0]) * (triangle[1][1] - triangle[0][1])) / 2;
    for (const steps of [1, 3, 6]) {
        const mesh = wrappedRoomMesh(300, 450, quad, steps);
        assert.equal(mesh.length, steps * steps * 2);
        // Chaque nœud est projeté par la même homographie que le matrix3d de l'app.
        for (const { from, to } of mesh) from.forEach((point, index) => close(to[index], applyWrappedRoomMatrix(matrix, point[0], point[1])));
        close([mesh.reduce((sum, { from }) => sum + area(from), 0)], [300 * 450]);
        // Les coins de l'image sont des nœuds posés sur les coins du cadre.
        const nodes = mesh.flatMap(({ from, to }) => from.map((point, index) => [point, to[index]] as const));
        ([[0, 0], [300, 0], [300, 450], [0, 450]] as const).forEach((corner, index) => {
            const node = nodes.find(([source]) => source[0] === corner[0] && source[1] === corner[1]);
            assert.ok(node, String(corner));
            close(node[1], quad[index]);
        });
    }
});

test('le cadrage de « Ta salle » garde tous les cadres et plaques de chaque salle, dans le panorama', () => {
    for (const room of new Set(Object.values(WRAPPED_ROOM_BY_THEME))) {
        const real = JSON.parse(readFileSync(new URL(`../src/assets/wrapped/rooms/${room}.json`, import.meta.url), 'utf8')) as WrappedRoomMeta;
        const crop = wrappedRoomCrop(real, 1080, 800);
        assert.ok(crop.x >= 0 && crop.y >= 0 && crop.x + crop.width <= real.size[0] + 1e-6 && crop.y + crop.height <= real.size[1] + 1e-6, room);
        assert.ok(crop.outputHeight > 400 && crop.outputHeight <= 800, room);
        close([crop.width * crop.scale, crop.height * crop.scale], [1080, crop.outputHeight]);
        for (const [name, quad] of Object.entries(real.frames)) {
            const box = wrappedRoomBox(quad);
            assert.ok(box.left >= crop.x && box.right <= crop.x + crop.width && box.top >= crop.y && box.bottom <= crop.y + crop.height, `${room} ${name}`);
        }
    }
});

test('la petite image suffit aux écrans simples, la grande aux écrans denses', () => {
    const big = { ...meta, size: [3122, 2000] as const, smallWidth: 1873 };
    assert.equal(wrappedRoomNeedsFullSize(big, 680, 1), false);
    assert.equal(wrappedRoomNeedsFullSize(big, 650, 3), true);
    assert.equal(wrappedRoomNeedsFullSize({ ...big, smallWidth: undefined }, 300, 1), true);
});
