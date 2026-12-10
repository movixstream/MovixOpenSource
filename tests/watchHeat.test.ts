import assert from 'node:assert/strict';
import test from 'node:test';
import {
    HEAT_BUCKETS,
    HEAT_PATH_HEIGHT,
    createHeatRecorder,
    demoHeatCurve,
    getHeatTarget,
    heatAreaPath,
    heatLinePath,
    heatTopRange,
    heatCurveUrl,
    heatKey,
    noteHeatPlayback,
    parseHeatCurve,
    restoreHeatBuckets,
    setHeatTarget,
    subscribeHeatTarget,
    takeHeatBuckets,
    toHeatTarget,
} from '../src/utils/watchHeat.ts';

// Film de 2000 s : une tranche = 20 s, comptée après 10 s lues.
const FILM = 2000;

/** Lecture continue de `from` à `to`, un relevé toutes les 0,25 s (comme `timeupdate`). */
function play(recorder: ReturnType<typeof createHeatRecorder>, from: number, to: number, duration = FILM, rate = 1) {
    for (let time = from; time <= to + 1e-9; time += 0.25 * rate) recorder.note(time, duration, true, rate);
}

test('lecture continue : chaque tranche compte une fois, à mi-parcours', () => {
    const recorder = createHeatRecorder();
    play(recorder, 0, 9);
    assert.deepEqual(recorder.take(), []);
    play(recorder, 9.25, 55);
    assert.deepEqual(recorder.take(), [0, 1, 2]);
    // Finir les tranches déjà comptées ne les recompte pas.
    play(recorder, 55.25, 60);
    assert.deepEqual(recorder.take(), []);
    play(recorder, 60.25, 71);
    assert.deepEqual(recorder.take(), [3]);
});

test('glisser dans la barre, pause, reprise ailleurs : rien n’est compté', () => {
    const recorder = createHeatRecorder();
    // Sauts de 40 s : le rond traverse le film sans rien lire.
    for (let time = 0; time < FILM; time += 40) recorder.note(time, FILM, true);
    assert.deepEqual(recorder.take(), []);

    // Pause à 100 s, reprise à 900 s : le trou n'est pas de la lecture.
    play(recorder, 100, 104);
    recorder.note(104, FILM, false);
    recorder.note(900, FILM, true);
    play(recorder, 900.25, 904);
    assert.deepEqual(recorder.take(), []);

    // Retour en arrière : pas de temps négatif.
    recorder.note(50, FILM, true);
    recorder.note(49, FILM, true);
    assert.deepEqual(recorder.take(), []);
});

test('scène revue : la tranche compte de nouveau', () => {
    const recorder = createHeatRecorder();
    play(recorder, 400, 420);
    assert.deepEqual(recorder.take(), [20]);
    recorder.note(400, FILM, false);
    play(recorder, 400, 420);
    assert.deepEqual(recorder.take(), [20]);
});

test('vitesse ×2 : toujours une lecture ; vidéo courte ou direct : jamais', () => {
    const fast = createHeatRecorder();
    play(fast, 0, 45, FILM, 2);
    assert.deepEqual(fast.take(), [0, 1]);

    const short = createHeatRecorder();
    play(short, 0, 100, 120);
    assert.deepEqual(short.take(), []);

    const live = createHeatRecorder();
    play(live, 0, 100, Infinity);
    play(live, 0, 100, Number.NaN);
    assert.deepEqual(live.take(), []);
});

test('envoi raté : les tranches rendues repartent, sans valeur hors bornes', () => {
    const recorder = createHeatRecorder();
    play(recorder, 0, 35);
    const taken = recorder.take();
    assert.deepEqual(taken, [0, 1]);
    recorder.restore([...taken, 100, -1, 1.5]);
    assert.deepEqual(recorder.take(), [0, 1]);
    recorder.restore(taken);
    recorder.reset();
    assert.deepEqual(recorder.take(), []);
});

test('titre visé : film, ou épisode avec ses deux numéros', () => {
    assert.deepEqual(toHeatTarget({ contentType: 'movie', contentId: '603', seasonNumber: 3 }), { contentType: 'movie', contentId: '603' });
    assert.deepEqual(
        toHeatTarget({ contentType: 'anime', contentId: '37854', seasonNumber: 1, episodeNumber: 1100 }),
        { contentType: 'anime', contentId: '37854', seasonNumber: 1, episodeNumber: 1100 },
    );
    assert.equal(toHeatTarget({ contentType: 'tv', contentId: '1399', seasonNumber: 1 }), null);
    assert.equal(toHeatTarget({ contentType: 'tv', contentId: '1399', seasonNumber: Number.NaN, episodeNumber: 2 }), null);
    assert.equal(toHeatTarget({ contentType: 'live-tv', contentId: 'tf1.fr' }), null);
    assert.equal(toHeatTarget({ contentType: 'movie', contentId: 'abc' }), null);
    assert.equal(toHeatTarget(null), null);

    assert.equal(heatKey({ contentType: 'movie', contentId: '603' }), 'movie:603:0:0');
    assert.equal(heatKey({ contentType: 'tv', contentId: '1399', seasonNumber: 1, episodeNumber: 2 }), 'tv:1399:1:2');
});

test('titre en cours : les tranches ne partent qu’avec lui, et repartent de zéro au suivant', () => {
    const video = { currentTime: 0, duration: FILM, paused: false, seeking: false, playbackRate: 1 };
    const watch = (from: number, to: number) => {
        for (let time = from; time <= to; time += 0.25) noteHeatPlayback({ ...video, currentTime: time });
    };
    const film = { contentType: 'movie' as const, contentId: '603' };
    const episode = { contentType: 'tv' as const, contentId: '1399', seasonNumber: 1, episodeNumber: 2 };
    let changes = 0;
    const unsubscribe = subscribeHeatTarget(() => { changes += 1; });

    // Sans titre (watch party, direct) : le lecteur ne compte rien.
    setHeatTarget(null);
    watch(0, 30);
    setHeatTarget(film);
    assert.equal(getHeatTarget(), film);
    assert.deepEqual(takeHeatBuckets(heatKey(film)), []);

    watch(0, 30);
    // L'envoi d'un autre titre ne prend pas les tranches de celui-ci.
    assert.deepEqual(takeHeatBuckets(heatKey(episode)), []);
    assert.deepEqual(takeHeatBuckets(heatKey(film)), [0, 1]);
    restoreHeatBuckets(heatKey(episode), [5]);
    restoreHeatBuckets(heatKey(film), [0, 1]);

    // Même titre annoncé de nouveau : rien ne bouge. Autre titre : tout repart.
    setHeatTarget({ ...film });
    assert.equal(getHeatTarget(), film);
    setHeatTarget(episode);
    assert.deepEqual(takeHeatBuckets(heatKey(film)), []);
    assert.deepEqual(takeHeatBuckets(heatKey(episode)), []);

    // En pause ou en plein saut, la position ne compte pas.
    for (let time = 0; time <= 30; time += 0.25) noteHeatPlayback({ ...video, currentTime: time, paused: true });
    for (let time = 0; time <= 30; time += 0.25) noteHeatPlayback({ ...video, currentTime: time, seeking: true });
    assert.deepEqual(takeHeatBuckets(heatKey(episode)), []);

    setHeatTarget(null);
    unsubscribe();
    setHeatTarget(film);
    setHeatTarget(null);
    assert.equal(changes, 3);
});

test('adresse et réponse de la courbe', () => {
    assert.equal(heatCurveUrl('https://api.test', { contentType: 'movie', contentId: '603' }), 'https://api.test/api/watch-heat/movie/603');
    assert.equal(
        heatCurveUrl('https://api.test', { contentType: 'tv', contentId: '1399', seasonNumber: 1, episodeNumber: 2 }),
        'https://api.test/api/watch-heat/tv/1399?season=1&episode=2',
    );

    const curve = new Array(HEAT_BUCKETS).fill(0);
    curve[40] = 1;
    curve[41] = 7;
    curve[42] = -3;
    const parsed = parseHeatCurve(curve);
    assert.equal(parsed?.length, HEAT_BUCKETS);
    assert.deepEqual(parsed?.slice(40, 43), [1, 1, 0]);
    // Pas de courbe : absente, à plat, de la mauvaise taille ou mal formée.
    for (const bad of [null, undefined, 'x', [], new Array(HEAT_BUCKETS).fill(0), new Array(99).fill(1), new Array(HEAT_BUCKETS).fill('1')]) {
        assert.equal(parseHeatCurve(bad), null);
    }
});

test('tracé : un liseré au fond des creux, les sommets jusqu’en haut, fermé sur la piste', () => {
    assert.equal(heatAreaPath(null), null);
    assert.equal(heatAreaPath([0.5]), null);

    const flat = heatAreaPath(new Array(HEAT_BUCKETS).fill(0))!;
    assert.ok(flat.startsWith(`M0,${HEAT_PATH_HEIGHT} L0,9.4 `), flat.slice(0, 40));
    assert.ok(flat.endsWith(`L${HEAT_BUCKETS},9.4 L${HEAT_BUCKETS},${HEAT_PATH_HEIGHT} Z`), flat.slice(-40));
    // Tout le liseré à la même hauteur.
    assert.deepEqual([...new Set([...flat.matchAll(/,(\d+(?:\.\d+)?)(?= |$)/g)].map((match) => match[1]))].sort(), ['10', '9.4']);

    const curve = new Array(HEAT_BUCKETS).fill(0);
    curve[50] = 1;
    const peak = heatAreaPath(curve)!;
    assert.ok(peak.includes('Q50.5,0 '), 'le sommet touche le haut du dessin');
    assert.ok(!/NaN|Infinity|-\d/.test(peak), 'aucune coordonnée hors du dessin');
    assert.equal(heatAreaPath([...curve.slice(0, 99), Number.NaN])?.includes('NaN'), false);
});

test('crête : le même tracé que la surface, sans les bords ni le fond', () => {
    assert.equal(heatLinePath(null), null);
    assert.equal(heatLinePath([0.5]), null);

    const curve = demoHeatCurve();
    const area = heatAreaPath(curve)!;
    const line = heatLinePath(curve)!;
    assert.ok(line.startsWith('M0,'));
    assert.equal(area, `M0,${HEAT_PATH_HEIGHT} L${line.slice(1)} L${HEAT_BUCKETS},${HEAT_PATH_HEIGHT} Z`);
    assert.ok(!line.includes('Z'), 'trait ouvert : ni bords ni fond');
});

test('sommet : la portion de la barre où dire « le plus revu »', () => {
    assert.equal(heatTopRange(null), null);
    assert.equal(heatTopRange([1]), null);
    assert.equal(heatTopRange(new Array(HEAT_BUCKETS).fill(0)), null);

    // Une pointe d'une seule tranche : élargie à trois, pour rester visable.
    const spike = new Array(HEAT_BUCKETS).fill(0.25);
    spike[40] = 1;
    assert.deepEqual(heatTopRange(spike), { start: 0.39, end: 0.42 });

    // Un sommet large : tout ce qui dépasse 80 % du pic, d'un seul tenant.
    const wide = new Array(HEAT_BUCKETS).fill(0.25);
    for (const [index, height] of [[58, 0.7], [59, 0.85], [60, 1], [61, 0.9], [62, 0.82], [63, 0.5], [70, 0.95]] as const) wide[index] = height;
    assert.deepEqual(heatTopRange(wide), { start: 0.59, end: 0.63 });

    // Aux bords de la barre, la portion ne sort pas du film.
    const atStart = new Array(HEAT_BUCKETS).fill(0.25);
    atStart[0] = 1;
    assert.deepEqual(heatTopRange(atStart), { start: 0, end: 0.02 });
    const atEnd = new Array(HEAT_BUCKETS).fill(0.25);
    atEnd[HEAT_BUCKETS - 1] = 1;
    assert.deepEqual(heatTopRange(atEnd), { start: 0.98, end: 1 });
});

test('courbe d’exemple : même forme qu’une vraie, une vague avec un sommet net', () => {
    const demo = demoHeatCurve();
    assert.deepEqual(parseHeatCurve(demo), demo);
    assert.equal(Math.max(...demo), 1);
    assert.equal(demo.filter((height) => height === 1).length, 1);
    assert.equal(demo.indexOf(1), 47);
    // Ça monte et ça descend partout : des passages au-dessus et en dessous de la ligne.
    assert.ok(demo.filter((height) => height > 0.4).length >= 25);
    assert.ok(demo.filter((height) => height < 0.2).length >= 15);
    assert.ok(Math.min(...demo) >= 0);
    assert.deepEqual(heatTopRange(demo), { start: 0.45, end: 0.5 });
    assert.ok(heatAreaPath(demo));
});
