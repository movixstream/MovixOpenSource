import test from 'node:test';
import assert from 'node:assert/strict';
import { wrappedHaptic, type WrappedHapticEnv } from '../src/utils/wrappedHaptics.ts';

function env(overrides: Partial<WrappedHapticEnv> = {}) {
    const calls: (number | number[])[] = [];
    const value: WrappedHapticEnv = {
        vibrate: pattern => { calls.push(pattern); return true; },
        reducedMotion: () => false,
        activated: () => true,
        ...overrides,
    };
    return { value, calls };
}

test('vibration courte au tic, franche à la révélation, double à la victoire', () => {
    const phone = env();
    assert.equal(wrappedHaptic('tick', phone.value), true);
    assert.equal(wrappedHaptic('reveal', phone.value), true);
    assert.equal(wrappedHaptic('success', phone.value), true);
    assert.deepEqual(phone.calls, [8, 18, [14, 70, 28]]);
});

test('pas de vibration sans moteur, avec moins d’animations ou avant le premier geste', () => {
    assert.equal(wrappedHaptic('reveal', env({ vibrate: null }).value), false);
    const calm = env({ reducedMotion: () => true });
    assert.equal(wrappedHaptic('reveal', calm.value), false);
    assert.deepEqual(calm.calls, []);
    const fresh = env({ activated: () => false });
    assert.equal(wrappedHaptic('tick', fresh.value), false);
    assert.deepEqual(fresh.calls, []);
    assert.equal(wrappedHaptic('tick', env({ vibrate: () => { throw new Error('refusé'); } }).value), false);
});
