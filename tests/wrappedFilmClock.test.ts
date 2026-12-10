import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { WRAPPED_FILM_BAR, wrappedFilmBeatsPerBar, wrappedFilmClock } from '../src/utils/wrappedFilmClock.ts';
import { WRAPPED_SCORE_MUSIC, wrappedMusicBeats, wrappedMusicLoopEnd, type WrappedMusicMeta } from '../src/utils/wrappedMusic.ts';
import { WRAPPED_THEME_IDS } from '../src/utils/wrappedTheme.ts';

const MUSIC_DIR = join(import.meta.dirname, '..', 'src', 'assets', 'wrapped', 'music');
/** Un film de neuf mesures, pour éprouver l'horloge. */
const FILM = 9 * WRAPPED_FILM_BAR;
/** Le vrai film : façade, compteur, rideau (deux mesures chacun), trophée (trois), carton final (deux). */
const REAL_FILM = 11 * WRAPPED_FILM_BAR;
/** Instant écrit où commence le carton final du vrai film. */
const ENDCARD_AT = 18;
const near = (actual: number, expected: number, tolerance = 0.002) =>
    assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} au lieu de ${expected}`);

/** Une musique régulière : `bars` mesures de quatre temps à ce tempo, la première à 12 ms. */
function steady(bpm: number, bars = 32): WrappedMusicMeta {
    const bar = (4 * 60) / bpm;
    return { title: 'Essai', author: 'Movix', bpm, beatsPerBar: 4, duration: bars * bar, downbeats: Array.from({ length: bars }, (_, index) => 0.012 + index * bar) };
}

/** Tout instant de la boucle où tombe un temps, à une milliseconde près. */
function onBeat(meta: WrappedMusicMeta, position: number): boolean {
    const loop = wrappedMusicLoopEnd(meta);
    const inLoop = ((position % loop) + loop) % loop;
    return wrappedMusicBeats(meta).some(beat => Math.abs(beat - inLoop) <= 0.0015 || Math.abs(beat + loop - inLoop) <= 0.0015);
}

test('sans musique, le film va à son pas d\'origine', () => {
    const clock = wrappedFilmClock(null, FILM);
    assert.equal(clock.duration, FILM);
    assert.equal(clock.written, FILM);
    assert.equal(clock.beats, 0);
    assert.equal(clock.start, 0);
    for (const time of [0, 0.4, 7.25, 18, 21]) {
        assert.equal(clock.filmTime(time), time);
        assert.equal(clock.realTime(time), time);
    }
    assert.equal(clock.filmTime(-3), 0);
});

test('à 120 battements par minute, la musique et le film vont du même pas', () => {
    const meta = steady(120);
    const clock = wrappedFilmClock(meta, FILM);
    assert.equal(clock.beats, 4);
    near(clock.start, 0.012);
    near(clock.duration, 18);
    assert.equal(clock.written, FILM);
    for (const time of [0, 0.5, 1.37, 9, 17.9]) {
        near(clock.filmTime(time), time);
        near(clock.realTime(time), time);
    }
});

test('temps de musique par mesure : quatre au pas du film, trois quand la musique est lente', () => {
    for (const [bpm, beats] of [[84, 3], [91, 3], [96, 3], [97.2, 3], [114, 4], [120, 4], [138, 4], [157.3, 4], [160, 4]] as const) {
        assert.equal(wrappedFilmBeatsPerBar({ bpm }), beats, `${bpm} BPM`);
        const bar = beats * 60 / bpm;
        assert.ok(bar >= 1.45 && bar <= 2.2, `${bpm} BPM : mesure de ${bar.toFixed(3)} s`);
    }
    // Bien plus vite ou bien plus lentement : six temps, ou deux.
    assert.equal(wrappedFilmBeatsPerBar({ bpm: 180 }), 6);
    assert.equal(wrappedFilmBeatsPerBar({ bpm: 60 }), 2);
    // Aucun compte ne convient : celui qui approche le plus les deux secondes.
    assert.equal(wrappedFilmBeatsPerBar({ bpm: 25 }), 1);
});

test('une musique rapide presse le film, et le carton final garde une mesure de plus', () => {
    const meta = steady(160);
    const clock = wrappedFilmClock(meta, FILM);
    assert.equal(clock.beats, 4);
    // Une mesure du film dure une mesure de la musique : 1,5 s. Le carton final seul durerait 1,5 s.
    assert.equal(clock.written, FILM + WRAPPED_FILM_BAR);
    near(clock.duration, 15);
    near(clock.realTime(16), 12);
    near(clock.filmTime(12), 16);
    near(clock.filmTime(0.75), 1);
});

test('une musique lente : trois temps par mesure, chaque changement de plan sur un temps', () => {
    const meta = steady(90);
    const clock = wrappedFilmClock(meta, FILM);
    assert.equal(clock.beats, 3);
    assert.equal(clock.written, FILM);
    near(clock.duration, 9 * 2);
    for (let bar = 0; bar <= 9; bar += 1) assert.ok(onBeat(meta, clock.start + clock.realTime(bar * WRAPPED_FILM_BAR)), `mesure ${bar}`);
});

test('une boucle plus courte que le film : l\'horloge passe au tour suivant', () => {
    const clock = wrappedFilmClock(WRAPPED_SCORE_MUSIC, FILM);
    const loop = wrappedMusicLoopEnd(WRAPPED_SCORE_MUSIC);
    assert.equal(clock.beats, 4);
    assert.ok(clock.duration > loop);
    // La neuvième mesure du film est la première du deuxième tour.
    near(clock.realTime(16), loop);
    near(clock.realTime(18), loop + (4 * 60) / 114);
    near(clock.filmTime(loop), 16);
});

test('une musique jouée librement emmène le film avec elle', () => {
    // Quatre mesures de quatre temps : 2 s, 2,4 s, 1,6 s, 2 s.
    const meta: WrappedMusicMeta = { title: 'Libre', author: 'Movix', bpm: 120, beatsPerBar: 4, duration: 8, downbeats: [0, 2, 4.4, 6] };
    const clock = wrappedFilmClock(meta, 4 * WRAPPED_FILM_BAR);
    near(clock.realTime(2), 2);
    near(clock.realTime(4), 4.4);
    near(clock.realTime(3), 3.2);
    near(clock.realTime(5), 5.2);
    near(clock.filmTime(3.2), 3);
    near(clock.filmTime(5.2), 5);
    near(clock.duration, 8);
});

test('l\'horloge ne recule jamais, et ses deux sens se répondent', () => {
    for (const meta of [steady(84), steady(97.2), steady(138), steady(157.3), WRAPPED_SCORE_MUSIC]) {
        for (const written of [6, 12, 14, FILM]) {
            const clock = wrappedFilmClock(meta, written);
            let before = -1;
            for (let real = 0; real <= clock.duration + 3; real += 1 / 60) {
                const time = clock.filmTime(real);
                assert.ok(time >= before, `${meta.bpm} BPM, ${real.toFixed(3)} s`);
                before = time;
            }
            for (let time = 0; time <= clock.written; time += 0.37) near(clock.filmTime(clock.realTime(time)), time, 1e-6);
            near(clock.filmTime(clock.duration), clock.written, 1e-6);
            // Après la fin, le carton final continue au même pas.
            assert.ok(clock.filmTime(clock.duration + 1) > clock.written + 0.5);
            assert.equal(clock.filmTime(-1), 0);
        }
    }
});

test('une durée qui n\'est pas un nombre entier de mesures est arrondie', () => {
    assert.equal(wrappedFilmClock(null, 17.2).written, 18);
    assert.equal(wrappedFilmClock(null, 0).written, WRAPPED_FILM_BAR);
    assert.equal(wrappedFilmClock(steady(120), 12.4).written, 12);
});

// Les morceaux restent dans le dépôt privé : dans le dépôt public, ce test est sauté.
test('chaque ambiance : un film lisible, monté sur les temps de sa musique', { skip: !existsSync(MUSIC_DIR) && 'musiques absentes (dépôt public)' }, () => {
    const expected: Record<string, { beats: number; written: number }> = {
        electric: { beats: 4, written: 22 }, neon: { beats: 4, written: 24 }, rush: { beats: 4, written: 24 }, sun: { beats: 4, written: 24 },
        thrill: { beats: 3, written: 22 }, night: { beats: 3, written: 22 }, heart: { beats: 3, written: 24 }, cosmos: { beats: 3, written: 22 },
    };
    for (const theme of WRAPPED_THEME_IDS) {
        const meta = JSON.parse(readFileSync(join(MUSIC_DIR, `${theme}.json`), 'utf8')) as WrappedMusicMeta;
        const clock = wrappedFilmClock(meta, REAL_FILM);
        assert.deepEqual({ beats: clock.beats, written: clock.written }, expected[theme], theme);
        near(clock.start, meta.downbeats[0]);
        // Une bande-annonce : le temps de lire chaque plan, sans traîner.
        assert.ok(clock.duration >= 17 && clock.duration <= 25, `${theme} : ${clock.duration.toFixed(2)} s`);
        const bars = clock.written / WRAPPED_FILM_BAR;
        for (let bar = 0; bar <= bars; bar += 1) {
            assert.ok(onBeat(meta, clock.start + clock.realTime(bar * WRAPPED_FILM_BAR)), `${theme}, mesure ${bar}`);
            if (!bar) continue;
            const length = clock.realTime(bar * WRAPPED_FILM_BAR) - clock.realTime((bar - 1) * WRAPPED_FILM_BAR);
            assert.ok(length >= 1.4 && length <= 2.3, `${theme}, mesure ${bar} : ${length.toFixed(3)} s`);
        }
        // Le carton final reste lisible.
        assert.ok(clock.duration - clock.realTime(ENDCARD_AT) >= 1.8, `${theme} : carton final de ${(clock.duration - clock.realTime(ENDCARD_AT)).toFixed(2)} s`);
        // La boucle est plus longue que le film : la musique ne revient pas au début pendant qu'il joue.
        assert.ok(clock.start + clock.duration < wrappedMusicLoopEnd(meta), `${theme} : boucle`);
    }
});
