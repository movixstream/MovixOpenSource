import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createWrappedTracker, isWrappedSettled, wrappedPayload } from '../src/utils/wrappedTrackerCore.ts';

// Horloge à la main et envois enregistrés : [cible, secondes].
function setup({ enabled = true, failing = false } = {}) {
    const state = { now: 1_000_000, enabled, failing };
    const sent: [string, number][] = [];
    const tracker = createWrappedTracker<string>({
        now: () => state.now,
        collectionEnabled: () => state.enabled,
        send: async (target, seconds) => {
            if (state.failing) return false;
            sent.push([target, seconds]);
            return true;
        },
    });
    const wait = (seconds: number) => { state.now += seconds * 1000; };
    return { state, sent, tracker, wait };
}

test('lecture continue : 30 s envoyées toutes les 30 s', async () => {
    const { tracker, sent, wait } = setup();
    tracker.setActive(true);
    tracker.setTarget('film');
    for (let i = 0; i < 3; i += 1) {
        wait(30);
        await tracker.tick();
    }
    assert.deepEqual(sent, [['film', 30], ['film', 30], ['film', 30]]);
});

test('collecte coupée : rien ne part, ni à l’onglet masqué, ni au changement, ni au démontage', async () => {
    const { tracker, sent, wait } = setup({ enabled: false });
    tracker.setActive(true);
    tracker.setTarget('film');
    wait(20);
    tracker.setVisible(false);
    tracker.setVisible(true);
    wait(20);
    tracker.setTarget('autre film');
    wait(20);
    await tracker.tick();
    tracker.setTarget(null);
    await Promise.resolve();
    assert.deepEqual(sent, []);
    assert.equal(tracker.pendingSeconds(), 0);
});

test('collecte coupée en cours de route : le temps déjà cumulé est jeté', async () => {
    const { tracker, sent, wait, state } = setup();
    tracker.setActive(true);
    tracker.setTarget('film');
    wait(20);
    state.enabled = false;
    tracker.setTarget(null);
    await Promise.resolve();
    assert.deepEqual(sent, []);
});

test('suivi inactif ou onglet masqué : ce temps ne compte pas', async () => {
    const { tracker, sent, wait } = setup();
    tracker.setActive(true);
    tracker.setTarget('film');
    wait(10);
    tracker.setActive(false);
    wait(40);
    tracker.setActive(true);
    wait(10);
    tracker.setVisible(false);
    await Promise.resolve();
    wait(50);
    tracker.setVisible(true);
    wait(4);
    tracker.setTarget(null);
    await Promise.resolve();
    // 10 s + 10 s envoyées à l'onglet masqué, puis les 4 s restantes.
    assert.deepEqual(sent, [['film', 20], ['film', 4]]);
});

test('fermeture d’une chaîne (inactif puis plus de cible) : la fin est envoyée', async () => {
    const { tracker, sent, wait } = setup();
    tracker.setActive(true);
    tracker.setTarget('chaîne');
    wait(12);
    tracker.setActive(false);
    tracker.setTarget(null);
    await Promise.resolve();
    assert.deepEqual(sent, [['chaîne', 12]]);
});

test('changement de contenu : le reste part à l’ancien, pas au nouveau', async () => {
    const { tracker, sent, wait } = setup();
    tracker.setActive(true);
    tracker.setTarget('épisode 1');
    wait(25);
    tracker.setTarget('épisode 2');
    wait(30);
    await tracker.tick();
    assert.deepEqual(sent, [['épisode 1', 25], ['épisode 2', 30]]);
});

test('envoi raté : le temps est gardé et renvoyé, dans la limite de 60 s', async () => {
    const { tracker, sent, wait, state } = setup({ failing: true });
    tracker.setActive(true);
    tracker.setTarget('film');
    wait(30);
    assert.equal(await tracker.tick(), true);
    assert.deepEqual(sent, []);
    assert.equal(tracker.pendingSeconds(), 30);

    // Nouvel essai 4 s plus tard : tout le temps part d'un coup.
    state.failing = false;
    wait(4);
    assert.equal(await tracker.tick(), false);
    assert.deepEqual(sent, [['film', 34]]);

    state.failing = true;
    for (let i = 0; i < 4; i += 1) {
        wait(30);
        await tracker.tick();
    }
    assert.equal(tracker.pendingSeconds(), 60);
});

test('trou de plus d’une minute (appareil endormi) : rien n’est compté', async () => {
    const { tracker, sent, wait } = setup();
    tracker.setActive(true);
    tracker.setTarget('film');
    wait(600);
    await tracker.tick();
    assert.deepEqual(sent, []);
    wait(30);
    await tracker.tick();
    assert.deepEqual(sent, [['film', 30]]);
});

test('moins de 5 s : pas d’envoi périodique, mais envoyé au départ dès 1 s', async () => {
    const { tracker, sent, wait } = setup();
    tracker.setActive(true);
    tracker.setTarget('page');
    wait(3);
    await tracker.tick();
    assert.deepEqual(sent, []);
    tracker.setTarget(null);
    await Promise.resolve();
    assert.deepEqual(sent, [['page', 3]]);
});

// Mêmes cas que les télés (tests/fixtures/README.md).
type Step = { target?: string | null; active?: boolean; visible?: boolean; wait?: number; tick?: true; network?: boolean; collection?: boolean };
const shared: { tracker: { name: string; steps: Step[]; sent: [string, number][] }[] } =
    JSON.parse(readFileSync(new URL('./fixtures/temps-regarde.json', import.meta.url), 'utf8'));
for (const { name, steps, sent: expected } of shared.tracker) {
    test(`cas partagé : ${name}`, async () => {
        const { tracker, sent, wait, state } = setup();
        for (const step of steps) {
            if (step.target !== undefined) tracker.setTarget(step.target);
            if (step.active !== undefined) tracker.setActive(step.active);
            if (step.visible !== undefined) tracker.setVisible(step.visible);
            if (step.network !== undefined) state.failing = !step.network;
            if (step.collection !== undefined) state.enabled = step.collection;
            if (step.wait) wait(step.wait);
            if (step.tick) await tracker.tick();
            await new Promise(setImmediate);
        }
        assert.deepEqual(sent, expected);
    });
}

test('corps envoyé : champs du site, selon un visionnage ou une page', () => {
    const who = { userId: 'u', profileId: 'p' };
    const now = new Date(2026, 11, 5, 21, 30);
    const base = { userId: 'u', profileId: 'p', month: 12, year: 2026, duration: 30 };
    const data = { contentType: 'tv' as const, contentId: '1399', seasonNumber: 2, episodeNumber: 3 };
    assert.deepEqual(JSON.parse(JSON.stringify(wrappedPayload(who, { mode: 'viewing', data }, 30, now))),
        { ...base, type: 'viewing', ...data, hourOfDay: 21 });
    assert.deepEqual(JSON.parse(JSON.stringify(wrappedPayload(who, { mode: 'page', data: { pageName: 'home' } }, 30, now))),
        { ...base, type: 'page', pageName: 'home' });
});

test('réponse du serveur : seuls 429 et 5xx se retentent', () => {
    assert.deepEqual([200, 204, 400, 401, 403].map(isWrappedSettled), [true, true, true, true, true]);
    assert.deepEqual([302, 429, 500, 503].map(isWrappedSettled), [false, false, false, false]);
});
