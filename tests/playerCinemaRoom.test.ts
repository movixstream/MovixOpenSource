import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync, readFileSync } from 'node:fs';
import { buildCinemaRayBvh } from '../src/utils/cinemaRayBvh.ts';
import {
    CINEMA_ROOM_DIM, CINEMA_VIDEO_HEIGHT, CINEMA_VIDEO_HIDDEN, PLAYER_CINEMA_ROOMS, cinemaCenter, cinemaLookAngles, cinemaLookView,
    cinemaNormal, cinemaQuad, cinemaSpotEye, cinemaStoredEye, cinemaVideoTransform, cinemaVideoWidth, cinemaWatchView, mixCinemaView,
    parseCinemaSpots, parsePlayerCinemaRoom, type CinemaRoomMeta, type CinemaVec3,
} from '../src/utils/playerCinemaRoom.ts';
import { applyWrappedRoomMatrix } from '../src/utils/wrappedRoom.ts';

const asset = (name: string) => new URL(`../src/assets/wrapped/rooms3d/${name}`, import.meta.url);
const room = (name: string): CinemaRoomMeta => JSON.parse(readFileSync(asset(`${name}.json`), 'utf8'));

test('les huit salles sont proposées, le choix inconnu vaut « off »', () => {
    assert.equal(PLAYER_CINEMA_ROOMS.length, 8);
    assert.equal(PLAYER_CINEMA_ROOMS[0], 'cinema');
    assert.equal(parsePlayerCinemaRoom('tokyo'), 'tokyo');
    assert.equal(parsePlayerCinemaRoom(null), 'off');
    assert.equal(parsePlayerCinemaRoom('salle-inconnue'), 'off');
});

const VIEWS: [number, number][] = [[1920, 1080], [1280, 960], [2560, 1080], [844, 390]];

for (const name of PLAYER_CINEMA_ROOMS) {
    test(`${name} : fichiers présents et mesures cohérentes`, () => {
        const meta = room(name);
        assert.equal(meta.room, name);
        for (const file of [`${name}.glb`, `${name}-house.webp`, `${name}-house-sm.webp`, `${name}-screen.webp`, `${name}-screen-sm.webp`]) {
            assert.ok(existsSync(asset(file)), `${file} manque`);
        }
        assert.equal(Boolean(meta.atlas.far), existsSync(asset(`${name}-far.webp`)));
        assert.ok(meta.span.house > 0 && meta.span.screen > 0);
        const [low, high] = meta.bounds;
        assert.ok(low.every((value, axis) => value < high[axis]), 'bornes dans le désordre');
        // La place d'origine est dans la salle, devant l'écran.
        assert.ok(meta.eye.every((value, axis) => value > low[axis] && value < high[axis]));
        const screen = meta.frames.screen;
        const away: CinemaVec3 = [meta.eye[0] - cinemaCenter(screen)[0], meta.eye[1] - cinemaCenter(screen)[1], meta.eye[2] - cinemaCenter(screen)[2]];
        const normal = cinemaNormal(screen);
        assert.ok(away[0] * normal[0] + away[1] * normal[1] + away[2] * normal[2] > 1, 'la place d\'origine est derrière l\'écran');
        assert.ok(CINEMA_ROOM_DIM[name] > 0 && CINEMA_ROOM_DIM[name] < 1);
    });

    test(`${name} : de la place d'origine, l'écran tient en entier dans l'image, à l'endroit, et la vidéo est posée dessus`, () => {
        const meta = room(name);
        for (const [width, height] of VIEWS) {
            const view = cinemaWatchView(meta, meta.eye, width / height);
            const quad = cinemaQuad(view, width, height, meta.frames.screen)!;
            assert.ok(quad, 'écran derrière l\'œil');
            for (const [x, y] of quad) assert.ok(x >= -0.5 && x <= width + 0.5 && y >= -0.5 && y <= height + 0.5, `coin hors de l'image (${x}, ${y})`);
            const [tl, tr, br, bl] = quad;
            assert.ok(tl[0] < tr[0] && bl[0] < br[0] && tl[1] < bl[1] && tr[1] < br[1], 'écran retourné');
            const xs = quad.map(corner => corner[0]), ys = quad.map(corner => corner[1]);
            const share = Math.max((Math.max(...xs) - Math.min(...xs)) / width, (Math.max(...ys) - Math.min(...ys)) / height);
            assert.ok(share > 0.4, `écran trop petit (${share.toFixed(2)}) en ${width}×${height}`);
            const matrix = /matrix3d\(([^)]+)\)/.exec(cinemaVideoTransform(meta, view, width, height))![1].split(',').map(Number);
            const corners: [number, number][] = [[0, 0], [cinemaVideoWidth(meta), 0], [cinemaVideoWidth(meta), CINEMA_VIDEO_HEIGHT], [0, CINEMA_VIDEO_HEIGHT]];
            corners.forEach(([x, y], index) => {
                const [px, py] = applyWrappedRoomMatrix(matrix, x, y);
                assert.ok(Math.abs(px - quad[index][0]) < 0.01 && Math.abs(py - quad[index][1]) < 0.01);
            });
        }
    });
}

test('regard libre : les angles se retrouvent, et dos à l\'écran la vidéo est cachée', () => {
    const meta = room('cinema');
    const center = cinemaCenter(meta.frames.screen);
    const { yaw, pitch } = cinemaLookAngles(meta.eye, center);
    const view = cinemaLookView(meta.eye, yaw, pitch);
    const back = cinemaLookAngles(view.eye, view.target);
    assert.ok(Math.abs(back.yaw - yaw) < 1e-9 && Math.abs(back.pitch - pitch) < 1e-9);
    // Face à l'écran, son centre tombe au milieu de l'image.
    const quad = cinemaQuad(view, 1600, 900, meta.frames.screen)!;
    const middle = [(quad[0][0] + quad[2][0]) / 2, (quad[0][1] + quad[2][1]) / 2];
    assert.ok(Math.abs(middle[0] - 800) < 40 && Math.abs(middle[1] - 450) < 40);
    // Tourner la tête à droite fait glisser l'écran vers la gauche.
    const right = cinemaQuad(cinemaLookView(meta.eye, yaw + 0.2, pitch), 1600, 900, meta.frames.screen)!;
    assert.ok(right[0][0] < quad[0][0]);
    assert.equal(cinemaVideoTransform(meta, cinemaLookView(meta.eye, yaw + Math.PI, pitch), 1600, 900), CINEMA_VIDEO_HIDDEN);
    // Le vol d'un regard à l'autre arrive exactement au but.
    const watch = cinemaWatchView(meta, meta.eye, 16 / 9);
    const end = mixCinemaView(view, watch, 1);
    assert.ok(Math.abs(end.fov - watch.fov) < 1e-9);
    assert.deepEqual(cinemaLookAngles(end.eye, end.target).yaw.toFixed(6), cinemaLookAngles(watch.eye, watch.target).yaw.toFixed(6));
});

test('où l\'on peut se mettre : une surface à plat, dans la salle, devant l\'écran ; assis ou debout pour 1,83 m', () => {
    const meta = room('cinema');
    const floor = meta.bounds[0][1];
    const up: CinemaVec3 = [0, 1, 0];
    const standing = cinemaSpotEye(meta, [0, floor + 0.1, 2], up)!;
    assert.ok(Math.abs(standing[1] - (floor + 0.1 + 1.71)) < 1e-9);
    const sitting = cinemaSpotEye(meta, [0, floor + 1.5, 3], up)!;
    assert.ok(Math.abs(sitting[1] - (floor + 1.5 + 0.81)) < 1e-9);
    assert.equal(cinemaSpotEye(meta, [0, floor + 0.1, 2], [1, 0, 0]), null, 'un mur');
    assert.equal(cinemaSpotEye(meta, [meta.bounds[1][0] + 1, floor + 0.1, 2], up), null, 'hors de la salle');
    const center = cinemaCenter(meta.frames.screen);
    assert.equal(cinemaSpotEye(meta, [center[0], floor + 0.1, center[2] + 0.3], up), null, 'collé à l\'écran');
    assert.equal(cinemaSpotEye(meta, [0, meta.bounds[1][1] - 0.3, 2], up), null, 'la tête dans le plafond');
});

test('places retenues : par salle, et seulement si elles sont encore dans la salle', () => {
    const meta = room('cinema');
    assert.deepEqual(parseCinemaSpots('{"cinema":[1,2,3],"tokyo":[1,"x",3],"autre":[1,2,3]}'), { cinema: [1, 2, 3] });
    assert.deepEqual(parseCinemaSpots('pas du json'), {});
    assert.deepEqual(parseCinemaSpots(null), {});
    assert.deepEqual(cinemaStoredEye(meta, undefined), meta.eye);
    assert.deepEqual(cinemaStoredEye(meta, [0, 2, 1]), [0, 2, 1]);
    assert.deepEqual(cinemaStoredEye(meta, [0, 2, 500]), meta.eye);
});

test('lancer de rayon : le premier triangle touché, des deux côtés, entre les bornes', () => {
    // Deux carrés face à +Z : l'un en z = 0, l'autre en z = -5.
    const square = (z: number) => [-1, -1, z, 1, -1, z, 1, 1, z, -1, -1, z, 1, 1, z, -1, 1, z];
    const bvh = buildCinemaRayBvh([...square(0), ...square(-5)]);
    assert.equal(bvh.triangles, 4);
    const hit = bvh.cast([0.2, 0.3, 4], [0, 0, -1])!;
    assert.ok(Math.abs(hit.distance - 4) < 1e-6 && Math.abs(hit.point[2]) < 1e-6 && Math.abs(Math.abs(hit.normal[2]) - 1) < 1e-6);
    assert.ok(Math.abs(bvh.cast([0.2, 0.3, -9], [0, 0, 1])!.distance - 4) < 1e-6, 'vu de dos');
    assert.ok(Math.abs(bvh.cast([0.2, 0.3, 4], [0, 0, -1], 4.5)!.distance - 9) < 1e-6, 'au-delà de `near`');
    assert.equal(bvh.cast([0.2, 0.3, 4], [0, 0, -1], 0, 3.9), null, 'en deçà de `far`');
    assert.equal(bvh.cast([3, 3, 4], [0, 0, -1]), null, 'à côté');
    assert.equal(buildCinemaRayBvh([]).cast([0, 0, 0], [0, 0, 1]), null);
    // Beaucoup de triangles : même réponse qu'en les testant tous.
    const many: number[] = [];
    let seed = 7;
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let i = 0; i < 3000; i++) {
        const x = random() * 20 - 10, y = random() * 20 - 10, z = random() * 20 - 10;
        many.push(x, y, z, x + random(), y + random(), z + random(), x + random(), y - random(), z + random());
    }
    const big = buildCinemaRayBvh(many);
    for (let i = 0; i < 60; i++) {
        const origin = [random() * 20 - 10, random() * 20 - 10, 14];
        const direction = [random() * 0.4 - 0.2, random() * 0.4 - 0.2, -1];
        const length = Math.hypot(...direction);
        const unit = direction.map(value => value / length);
        let best = Infinity;
        for (let t = 0; t < 3000; t++) {
            const one = buildCinemaRayBvh(many.slice(t * 9, t * 9 + 9)).cast(origin, unit);
            if (one && one.distance < best) best = one.distance;
        }
        const found = big.cast(origin, unit);
        assert.equal(found ? found.distance.toFixed(4) : 'rien', best === Infinity ? 'rien' : best.toFixed(4));
    }
});
