import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import {
    isWrappedMusicMeta,
    nextWrappedBeat,
    WRAPPED_SCORE_MUSIC,
    wrappedMusicBeats,
    wrappedMusicLoopEnd,
    type WrappedMusicMeta,
} from '../src/utils/wrappedMusic.ts';
import { WRAPPED_THEME_IDS } from '../src/utils/wrappedTheme.ts';

const MUSIC_DIR = join(import.meta.dirname, '..', 'src', 'assets', 'wrapped', 'music');
const near = (actual: number, expected: number, tolerance = 0.002) =>
    assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} au lieu de ${expected}`);

const steady: WrappedMusicMeta = { title: 'Essai', author: 'Movix', bpm: 120, beatsPerBar: 4, duration: 8, downbeats: [0.01, 2.01, 4.01, 6.01] };

test('musique CC0 : huit mesures de quatre temps à 114 BPM, bouclées avant la fin', () => {
    assert.ok(isWrappedMusicMeta(WRAPPED_SCORE_MUSIC));
    near(wrappedMusicLoopEnd(WRAPPED_SCORE_MUSIC), 16.842);
    const beats = wrappedMusicBeats(WRAPPED_SCORE_MUSIC);
    assert.equal(beats.length, 32);
    beats.slice(1).forEach((time, index) => near(time - beats[index], 60 / 114));
});

test('temps : chaque mesure partagée en parts égales, la dernière rejoint le tour suivant', () => {
    assert.deepEqual(wrappedMusicBeats(steady).slice(0, 5), [0.01, 0.51, 1.01, 1.51, 2.01]);
    assert.deepEqual(wrappedMusicBeats(steady).slice(-2), [7.01, 7.51]);

    // Tempo libre : la mesure longue a des temps plus longs.
    const loose: WrappedMusicMeta = { ...steady, duration: 7, downbeats: [0, 2, 5] };
    assert.deepEqual(wrappedMusicBeats(loose), [0, 0.5, 1, 1.5, 2, 2.75, 3.5, 4.25, 5, 5.5, 6, 6.5]);
});

test('prochain temps : pile sur un temps, entre deux temps, puis au tour suivant', () => {
    near(nextWrappedBeat(steady, 0), 0.01);
    near(nextWrappedBeat(steady, 0.51), 0.51);
    near(nextWrappedBeat(steady, 0.6), 1.01);
    near(nextWrappedBeat(steady, 7.6), 8.01);
    near(nextWrappedBeat(steady, 8.6), 9.01);
    near(nextWrappedBeat(steady, 19.9), 20.01);
    // Seulement les débuts de mesure.
    near(nextWrappedBeat(steady, 2.2, steady.downbeats), 4.01);
    near(nextWrappedBeat(steady, 6.5, steady.downbeats), 8.01);
});

test('fiche refusée si le tempo, la durée ou les mesures sont faux', () => {
    assert.ok(isWrappedMusicMeta(steady));
    for (const broken of [
        null,
        { ...steady, title: 1 },
        { ...steady, bpm: 0 },
        { ...steady, beatsPerBar: 2.5 },
        { ...steady, duration: Number.NaN },
        { ...steady, loopEnd: 9 },
        { ...steady, downbeats: [] },
        { ...steady, downbeats: [0, 4, 2] },
        { ...steady, downbeats: [0, 8] },
        { ...steady, downbeats: [0, '2'] },
    ]) assert.equal(isWrappedMusicMeta(broken), false, JSON.stringify(broken));
});

// Les morceaux restent dans le dépôt privé : dans le dépôt public, ce test est sauté.
test('musiques des ambiances : un fichier et une fiche cohérente par ambiance', { skip: !existsSync(MUSIC_DIR) && 'musiques absentes (dépôt public)' }, () => {
    const credits = readFileSync(join(MUSIC_DIR, 'CREDITS.md'), 'utf8');
    for (const theme of WRAPPED_THEME_IDS) {
        const meta: unknown = JSON.parse(readFileSync(join(MUSIC_DIR, `${theme}.json`), 'utf8'));
        assert.ok(isWrappedMusicMeta(meta), `${theme}.json`);
        assert.ok(statSync(join(MUSIC_DIR, `${theme}.mp3`)).size > 200_000, `${theme}.mp3`);
        assert.ok(credits.includes(`\`${theme}.mp3\``), `crédits de ${theme}`);

        // Mesure moyenne fidèle au tempo annoncé, et tous les temps dans la boucle.
        const bars = meta.downbeats;
        const meanBar = (bars[bars.length - 1] - bars[0]) / (bars.length - 1);
        const expectedBar = (meta.beatsPerBar * 60) / meta.bpm;
        assert.ok(Math.abs(meanBar - expectedBar) / expectedBar < 0.05, `${theme} : mesure de ${meanBar.toFixed(3)} s`);
        assert.equal(wrappedMusicBeats(meta).length, bars.length * meta.beatsPerBar, `${theme} : temps`);
    }
});
