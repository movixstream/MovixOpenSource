import test from 'node:test';
import assert from 'node:assert/strict';
import {
    readWrappedSoundEnabled,
    WRAPPED_MUSIC_VOLUME,
    WRAPPED_SOUND_STORAGE_KEY,
    WrappedSoundEngine,
    writeWrappedSoundEnabled,
    type WrappedAudioTrack,
} from '../src/utils/wrappedSound.ts';

// Faux contexte audio : il enregistre les ordres, sans jamais produire de son.
class FakeParam {
    value = 0;
    target: number | null = null;
    /** Chaque rampe demandée : [valeur, instant]. */
    ramps: [number, number][] = [];
    setValueAtTime(value: number) { this.value = value; }
    linearRampToValueAtTime(value: number, time = 0) { this.target = value; this.ramps.push([value, time]); }
    cancelScheduledValues() { this.target = null; }
}
class FakeGain {
    gain = new FakeParam();
    connect() {}
    disconnect() {}
}
class FakeDelay {
    delayTime = { value: 0 };
    connect() {}
    disconnect() {}
}
class FakeStream {
    stopped = false;
    getTracks() { return [{ stop: () => { this.stopped = true; } }]; }
}
class FakeSource {
    buffer: unknown = null;
    loop = false;
    loopStart = 0;
    loopEnd = 0;
    started: [number, number] | null = null;
    stopped = false;
    connect() {}
    disconnect() {}
    start(when: number, offset: number) { this.started = [when, offset]; }
    stop() { this.stopped = true; }
}
class FakeContext {
    currentTime = 0;
    state = 'running';
    destination = {};
    outputLatency = 0;
    gains: FakeGain[] = [];
    sources: FakeSource[] = [];
    delays: FakeDelay[] = [];
    streams: FakeStream[] = [];
    /** Un navigateur qui refuse de lancer le son hors d'un geste : `resume()` ne réveille rien. */
    locked = false;
    createGain() { const gain = new FakeGain(); this.gains.push(gain); return gain; }
    createBufferSource() { const source = new FakeSource(); this.sources.push(source); return source; }
    createDelay() { const delay = new FakeDelay(); this.delays.push(delay); return delay; }
    createMediaStreamDestination() { const stream = new FakeStream(); this.streams.push(stream); return { stream }; }
    async resume() { if (!this.locked) this.state = 'running'; }
    async suspend() { this.state = 'suspended'; }
    async close() { this.state = 'closed'; }
}

function setup(enabled: boolean, options: { silent?: boolean } = {}) {
    const contexts: FakeContext[] = [];
    const silents: FakeContext[] = [];
    const loads: string[] = [];
    const timers: (() => void)[] = [];
    const engine = new WrappedSoundEngine({
        createContext: () => { const context = new FakeContext(); contexts.push(context); return context as never; },
        createSilentContext: options.silent ? () => { const context = new FakeContext(); silents.push(context); return context as never; } : undefined,
        loadBuffer: async url => { loads.push(url); return { duration: 64 } as AudioBuffer; },
        now: () => 0,
        setTimeout: callback => { timers.push(callback); return timers.length; },
        // Une minuterie annulée ne fait plus rien quand le test les déroule.
        clearTimeout: handle => { timers[(handle as number) - 1] = () => undefined; },
    }, enabled);
    const master = () => contexts[0].gains[0];
    return { engine, contexts, silents, loads, timers, master };
}

const meta = { title: 'Essai', author: 'Movix', bpm: 120, beatsPerBar: 4, duration: 8, downbeats: [0, 2, 4, 6] };
const track = (url: string): WrappedAudioTrack => ({ url, meta });
const settle = () => new Promise(resolve => setImmediate(resolve));

test('son coupé par défaut ; le choix du membre est gardé', () => {
    const store = new Map<string, string>();
    const storage = { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => { store.set(key, value); } };
    assert.equal(readWrappedSoundEnabled(storage), false);
    assert.equal(readWrappedSoundEnabled(null), false);
    writeWrappedSoundEnabled(storage, true);
    assert.equal(store.get(WRAPPED_SOUND_STORAGE_KEY), 'on');
    assert.equal(readWrappedSoundEnabled(storage), true);
    writeWrappedSoundEnabled(storage, false);
    assert.equal(readWrappedSoundEnabled(storage), false);
    const refusing = { getItem: () => { throw new Error('refusé'); }, setItem: () => { throw new Error('refusé'); } };
    assert.equal(readWrappedSoundEnabled(refusing), false);
    assert.doesNotThrow(() => writeWrappedSoundEnabled(refusing, true));
});

test('pas de lecture sans geste, et aucun contexte audio quand le son est coupé', async () => {
    const off = setup(false);
    off.engine.setTrack(track('a.mp3'));
    off.engine.unlock();
    await settle();
    assert.equal(off.contexts.length, 0);
    assert.equal(off.loads.length, 0);

    const waiting = setup(true);
    waiting.engine.setTrack(track('a.mp3'));
    await settle();
    assert.equal(waiting.contexts.length, 0, 'aucun contexte avant le geste');
    assert.equal(waiting.engine.position(), null);
});

test('le geste lance la boucle en fondu, sur toute la boucle de la fiche', async () => {
    const { engine, contexts, loads, master } = setup(true);
    engine.setTrack(track('a.mp3'));
    engine.unlock();
    await settle();
    assert.deepEqual(loads, ['a.mp3']);
    const source = contexts[0].sources[0];
    assert.equal(source.loop, true);
    assert.equal(source.loopEnd, 8);
    assert.deepEqual(source.started, [0.05, 0]);
    assert.equal(master().gain.target, WRAPPED_MUSIC_VOLUME);
    assert.equal(engine.audible, true);
});

test('bouton son : couper puis rouvrir ; la page cachée coupe aussi', async () => {
    const { engine, master, timers, contexts } = setup(true);
    engine.setTrack(track('a.mp3'));
    engine.unlock();
    await settle();
    engine.setEnabled(false);
    assert.equal(master().gain.target, 0);
    assert.equal(engine.audible, false);
    timers.forEach(run => run());
    await settle();
    assert.equal(contexts[0].state, 'suspended');
    engine.setEnabled(true);
    engine.unlock();
    await settle();
    assert.equal(contexts[0].state, 'running');
    assert.equal(master().gain.target, WRAPPED_MUSIC_VOLUME);
    engine.setHidden(true);
    assert.equal(master().gain.target, 0);
    engine.setHidden(false);
    assert.equal(master().gain.target, WRAPPED_MUSIC_VOLUME);
});

test('la bande-annonce coupe la musique, qui revient après', async () => {
    const { engine, master } = setup(true);
    engine.setTrack(track('a.mp3'));
    engine.unlock();
    await settle();
    engine.setDuck('trailer', true);
    engine.setDuck('film', true);
    assert.equal(master().gain.target, 0);
    engine.setDuck('trailer', false);
    assert.equal(master().gain.target, 0, 'le film coupe encore');
    engine.setDuck('film', false);
    assert.equal(master().gain.target, WRAPPED_MUSIC_VOLUME);
});

test('bande-annonce avec son : la musique se met en pause et reprend là où elle était', async () => {
    const { engine, contexts, timers, master } = setup(true);
    engine.setTrack(track('a.mp3'));
    engine.unlock();
    await settle();
    const context = contexts[0];
    engine.setDuck('trailer', true);
    // Après le fondu, le contexte s'endort : son horloge, et la boucle, s'arrêtent.
    timers.forEach(run => run());
    await settle();
    assert.equal(context.state, 'suspended');
    // On passe à la page suivante : le contexte se réveille, la boucle repart en fondu d'où elle s'était tue.
    engine.setDuck('trailer', false);
    await settle();
    assert.equal(context.state, 'running');
    assert.equal(master().gain.target, WRAPPED_MUSIC_VOLUME);
    assert.equal(context.sources.length, 1, 'pas de nouvelle boucle');
    assert.equal(context.sources[0].stopped, false);
    // Un film en cours d'enregistrement garde le contexte éveillé, bande-annonce ou non.
    engine.setDuck('trailer', true);
    const film = await engine.film({ duration: 18 });
    timers.forEach(run => run());
    await settle();
    assert.equal(context.state, 'running');
    film!.end();
});

test('changer d’ambiance enchaîne les deux boucles, l’ancienne s’arrête après le fondu', async () => {
    const { engine, contexts, timers } = setup(true);
    engine.setTrack(track('a.mp3'));
    engine.unlock();
    await settle();
    engine.setTrack(track('b.mp3'));
    await settle();
    const [first, second] = contexts[0].sources;
    assert.ok(second.started);
    assert.equal(first.stopped, false);
    timers.forEach(run => run());
    assert.equal(first.stopped, true);
});

test('révélations en rythme : attente jusqu’au prochain temps, rien à caler sans musique', async () => {
    const { engine, contexts } = setup(true);
    assert.equal(engine.beatDelay(0.3), 0.3);
    engine.setTrack(track('a.mp3'));
    engine.unlock();
    await settle();
    contexts[0].currentTime = 1.25; // 1,2 s de musique entendue
    const near = (actual: number, expected: number) => assert.ok(Math.abs(actual - expected) < 1e-6, `${actual} au lieu de ${expected}`);
    near(engine.beatDelay(0), 0.3); // prochain temps à 1,5 s
    near(engine.beatDelay(0.4), 0.8); // pas avant 1,6 s : temps de 2 s
    near(engine.beatDelay(0, { bar: true }), 0.8); // prochaine mesure à 2 s
    engine.setDuck('trailer', true);
    assert.equal(engine.beatDelay(0.4), 0.4);
});

test('fermer le Wrapped éteint la musique et ferme le contexte', async () => {
    const { engine, contexts, timers, master } = setup(true);
    engine.setTrack(track('a.mp3'));
    engine.unlock();
    await settle();
    engine.dispose();
    assert.equal(master().gain.target, 0);
    timers.forEach(run => run());
    await settle();
    assert.equal(contexts[0].state, 'closed');
    assert.equal(contexts[0].sources[0].stopped, true);
    engine.unlock();
    assert.equal(contexts.length, 1);
});

const close = (actual: number, expected: number) => assert.ok(Math.abs(actual - expected) < 1e-6, `${actual} au lieu de ${expected}`);

test('film, son ouvert : la boucle repart à son début sur une mesure, et le fichier en reçoit une copie', async () => {
    const { engine, contexts, loads, timers } = setup(true);
    engine.setTrack(track('a.mp3'));
    engine.unlock();
    await settle();
    const context = contexts[0];
    context.outputLatency = 0.04;
    context.currentTime = 1.25; // la boucle, partie à 0,05 s, en est à 1,2 s
    const film = await engine.film({ duration: 18 });
    assert.ok(film);
    assert.equal(film.audible, true);
    assert.equal(film.meta, meta);
    assert.ok(film.stream);
    assert.deepEqual(loads, ['a.mp3'], 'la musique déjà chargée ressert');
    assert.equal(film.time(), -1);

    // Prochaine mesure de la boucle en cours à 2 s : dans 0,8 s.
    close(film.start(true), 0.8);
    const [loop, restarted] = context.sources;
    assert.deepEqual(restarted.started, [2.05, 0]);
    assert.equal(restarted.loop, true);
    assert.equal(restarted.loopEnd, 8);
    // La copie part avec le retard des haut-parleurs, et l'horloge du film le compte aussi.
    assert.equal(context.delays[0].delayTime.value, 0.04);
    close(film.time(), 1.25 - 2.05 - 0.04);
    context.currentTime = 5.09;
    close(film.time(), 3);
    // Fin du fichier : la copie s'éteint en fondu, 18 s de musique après le départ.
    const feed = context.gains.find(gain => gain.gain.ramps.some(([value, time]) => value === 0 && Math.abs(time - (2.05 + 0.04 + 18)) < 1e-6));
    assert.ok(feed, 'fondu de fin du fichier');
    // L'ancienne boucle s'efface au moment de la coupe, puis s'arrête.
    assert.equal(loop.stopped, false);
    timers.forEach(run => run());
    assert.equal(loop.stopped, true);
    assert.equal(restarted.stopped, false);
    // La musique de la page est maintenant celle du film : même position entendue.
    close(engine.position()!, 3);

    assert.equal(film.start(true), 0, 'un seul départ');
    film.end();
    assert.equal(context.streams[0].stopped, true);
    assert.equal(restarted.stopped, false, 'la musique continue après le film');
    assert.equal(engine.audible, true);
});

test('film arrêté avant sa coupe (page quittée) : la musique ne repart pas à son début', async () => {
    const { engine, contexts, timers } = setup(true);
    engine.setTrack(track('a.mp3'));
    engine.unlock();
    await settle();
    const context = contexts[0];
    context.currentTime = 1.25;
    const film = await engine.film({ duration: 18 });
    close(film!.start(true), 0.8); // coupe prévue à 2,05 s
    const [loop, restarted] = context.sources;
    context.currentTime = 1.6; // le membre revient à la page d'avant avant la coupe
    film!.end();
    assert.equal(restarted.stopped, true, 'la relance prévue ne part pas');
    assert.equal(loop.stopped, false);
    timers.forEach(run => run());
    assert.equal(loop.stopped, false, 'l\'ancienne boucle n\'est plus arrêtée par la minuterie de la coupe');
    // La boucle reprend son volume et sa position : 1,55 s jouées depuis son départ à 0,05 s.
    assert.equal(engine.audible, true);
    close(engine.position()!, 1.55);

    // Après la coupe, rien n'est défait : la musique du film continue sur la page d'avant.
    const after = await engine.film({ duration: 18 });
    after!.start();
    const third = context.sources[2];
    context.currentTime = 3;
    after!.end();
    assert.equal(third.stopped, false);
    close(engine.position()!, 3 - 1.65);
});

test('film, son ouvert : sans attente demandée, ou mesure trop loin, la coupe ne traîne pas', async () => {
    const { engine, contexts } = setup(true);
    const slow = { ...meta, bpm: 60, duration: 16, downbeats: [0, 4, 8, 12] };
    engine.setTrack({ url: 'lent.mp3', meta: slow });
    engine.unlock();
    await settle();
    contexts[0].currentTime = 0.35; // 0,3 s de boucle : la mesure suivante est à 3,7 s, le temps suivant à 0,7 s
    const far = await engine.film({ duration: 18 });
    close(far!.start(true), 0.7);
    far!.end();
    const direct = await engine.film({ duration: 18 });
    close(direct!.start(), 0.05);
    direct!.end();
});

test('film : un élan demandé laisse à l\'enregistrement le temps de partir avant la musique', async () => {
    const { engine, contexts } = setup(true);
    engine.setTrack(track('a.mp3'));
    engine.unlock();
    await settle();
    contexts[0].currentTime = 1.95; // 1,9 s de boucle : la mesure suivante est dans 0,1 s
    const film = await engine.film({ duration: 18 });
    // Trop près pour 0,25 s d'élan : la coupe prend la mesure d'après, à 4 s.
    close(film!.start(true, 0.25), 2.1);
    assert.deepEqual(contexts[0].sources[1].started, [4.05, 0]);
    film!.end();
    // Sans mesure à attendre : l'élan seul.
    const direct = await engine.film({ duration: 18 });
    close(direct!.start(false, 0.25), 0.25);
    direct!.end();

    // Son coupé : le contexte sans haut-parleur attend lui aussi.
    const quiet = setup(false, { silent: true });
    quiet.engine.setTrack(track('a.mp3'));
    const silent = await quiet.engine.film({ duration: 15 });
    close(silent!.start(true, 0.3), 0.3);
    assert.deepEqual(quiet.silents[0].sources[0].started, [0.3, 0]);
    assert.ok(quiet.silents[0].gains[0].gain.ramps.some(([value, time]) => value === 0 && Math.abs(time - 15.3) < 1e-6));
    silent!.end();
});

test('film, son coupé : la musique joue dans un contexte sans haut-parleur, pour le fichier seul', async () => {
    const { engine, contexts, silents, loads } = setup(false, { silent: true });
    engine.setTrack(track('a.mp3'));
    const film = await engine.film({ duration: 15 });
    assert.ok(film);
    assert.equal(film.audible, false);
    assert.equal(contexts.length, 0, 'aucun contexte qui s’entend');
    assert.equal(silents.length, 1);
    assert.deepEqual(loads, ['a.mp3']);
    assert.ok(film.stream);
    close(film.start(true), 0.05);
    const source = silents[0].sources[0];
    assert.deepEqual(source.started, [0.05, 0]);
    assert.equal(silents[0].delays.length, 0, 'personne n’entend : pas de retard à rattraper');
    silents[0].currentTime = 4.05;
    close(film.time(), 4);
    assert.ok(silents[0].gains[0].gain.ramps.some(([value, time]) => value === 0 && Math.abs(time - 15.05) < 1e-6));
    film.end();
    await settle();
    assert.equal(source.stopped, true);
    assert.equal(silents[0].state, 'closed');
    assert.equal(engine.audible, false);
});

test('film, son coupé puis rouvert en route : la musique de la page rejoint le film là où il en est', async () => {
    const { engine, contexts, silents } = setup(false, { silent: true });
    engine.setTrack(track('a.mp3'));
    const film = await engine.film({ duration: 18 });
    film!.start();
    silents[0].currentTime = 5.05; // le film en est à 5 s de musique
    engine.setEnabled(true);
    engine.unlock();
    await settle();
    // La boucle de la page part à 5,05 s de musique, dans 0,05 s : elle tombe en face du film.
    assert.deepEqual(contexts[0].sources[0].started, [0.05, 5.05]);
    contexts[0].currentTime = 1.05;
    close(engine.position()!, 6.05);
    film!.end();
    await settle();
    // Le film fini, un changement d'ambiance repart du début.
    engine.setTrack(track('b.mp3'));
    await settle();
    assert.deepEqual(contexts[0].sources[1].started, [1.1, 0]);
});

test('film, son coupé sans contexte muet : il faut un geste, et rien ne s’entend', async () => {
    const { engine, contexts, timers, master, loads } = setup(false);
    engine.setTrack(track('a.mp3'));
    assert.equal(await engine.film({ duration: 18 }), null, 'sans geste, pas de musique');
    assert.equal(contexts.length, 0);

    const film = await engine.film({ duration: 18, gesture: true });
    assert.ok(film);
    assert.equal(film.audible, false);
    assert.deepEqual(loads, ['a.mp3']);
    assert.equal(master().gain.value, 0);
    assert.notEqual(master().gain.target, WRAPPED_MUSIC_VOLUME);
    close(film.start(true), 0.05);
    assert.equal(contexts[0].delays.length, 0);
    // Le contexte reste éveillé tant que le film s'enregistre, puis s'endort.
    timers.splice(0).forEach(run => run());
    await settle();
    assert.equal(contexts[0].state, 'running');
    film.end();
    timers.splice(0).forEach(run => run());
    await settle();
    assert.equal(contexts[0].state, 'suspended');
    assert.equal(engine.audible, false);
});

test('film : pas de musique si la page est cachée, si le contexte reste endormi ou si le Wrapped se ferme', async () => {
    const hidden = setup(true, { silent: true });
    hidden.engine.setTrack(track('a.mp3'));
    hidden.engine.setHidden(true);
    assert.equal(await hidden.engine.film({ duration: 18 }), null);

    // Le navigateur refuse de lancer le son : le film ne reste pas bloqué à l'attendre.
    const asleep = setup(true);
    asleep.engine.setTrack(track('a.mp3'));
    asleep.engine.unlock();
    await settle();
    asleep.contexts[0].state = 'suspended';
    asleep.contexts[0].locked = true;
    const pending = asleep.engine.film({ duration: 18 });
    await settle();
    asleep.timers.splice(0).forEach(run => run());
    assert.equal(await pending, null);

    const closing = setup(false, { silent: true });
    closing.engine.setTrack(track('a.mp3'));
    const film = await closing.engine.film({ duration: 18 });
    film!.start();
    closing.engine.dispose();
    await settle();
    assert.equal(closing.silents[0].state, 'closed');
    assert.equal(await closing.engine.film({ duration: 18 }), null);
});

test('film : une ambiance changée pendant le chargement annule ce passage', async () => {
    const { engine, silents } = setup(false, { silent: true });
    engine.setTrack(track('a.mp3'));
    const pending = engine.film({ duration: 18 });
    engine.setTrack(track('b.mp3'));
    assert.equal(await pending, null);
    await settle();
    assert.equal(silents[0].state, 'closed');
});
